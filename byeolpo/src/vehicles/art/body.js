// 별포 BYEOLPO — vehicles/art/body.js
// 차체 로프트 모델러. 측면 실루엣(닫힌 곡선)·평면도(반쪽 외곽선)·어깨선으로 길이 방향 스테이션마다 둥근 단면을 만들고
// 이어 붙인다. 하부 차체(lower)와 벨트라인 위 온실(greenhouse) 두 개의 로프트로 이루어진다.
//   - 하부: 바닥 → 하단 모서리(턱) → 아래 옆면(안으로 말림) → 최대폭선 → 위 옆면(텀블홈) → 어깨 모서리 → 윗면(보닛·트렁크, 크라운)
//   - 휠 아치: 바퀴 원 안쪽 옆면 정점을 아치 곡선까지 들어 올리고(접힘), 들린 면은 검은 라이너로 보낸다. 주변은 펜더 볼륨만큼 부풀린다.
//   - 온실: 기울어진 옆면(텀블홈) → 지붕 모서리(필러) → 지붕/앞유리/뒷유리. 창 영역은 도장 면에서 빠지고 유리 버킷으로 간다.
// 결과 곡면은 재질 버킷(paint·trim·glass)으로 나뉘어 들어가며, 부품 배치를 위해 축 방향 레이캐스트(hit)를 제공한다.

import { emitGrid, v3, clamp, lerp, smooth } from './geo.js';

// ---------------------------------------------------------------------------------------------
// 곡선 도우미
// ---------------------------------------------------------------------------------------------

/** 구심 Catmull-Rom(닫힘 또는 열림)으로 점열을 촘촘한 폴리라인으로 만든다. */
export function catmull(points, closed, per = 24) {
  const n = points.length;
  const out = [];
  const get = (i) => (closed ? points[(i + n) % n] : points[clamp(i, 0, n - 1)]);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const d = (a, b) => Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6, 0.5);
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    for (let k = 0; k < per; k++) {
      const t = t1 + (t2 - t1) * (k / per);
      const A1 = lerp2(p0, p1, (t - t0) / (t1 - t0)), A2 = lerp2(p1, p2, (t - t1) / (t2 - t1)), A3 = lerp2(p2, p3, (t - t2) / (t3 - t2));
      const B1 = lerp2(A1, A2, (t - t0) / (t2 - t0)), B2 = lerp2(A2, A3, (t - t1) / (t3 - t1));
      out.push(lerp2(B1, B2, (t - t1) / (t2 - t1)));
    }
  }
  if (!closed) out.push(points[n - 1].slice());
  return out;
}
function lerp2(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }

/**
 * 닫힌 측면 실루엣 [[z, y], ...] → 위·아래 경계 함수. 수직선 z와 만나는 교점의 최댓값/최솟값.
 * @returns {{top:(z:number)=>number, bot:(z:number)=>number, zMin:number, zMax:number}}
 */
export function outline(points) {
  const poly = catmull(points, true, 28);
  let zMin = Infinity, zMax = -Infinity;
  for (const p of poly) { zMin = Math.min(zMin, p[0]); zMax = Math.max(zMax, p[0]); }
  const hits = (z) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a[0] <= z && b[0] >= z) || (a[0] >= z && b[0] <= z)) {
        const dz = b[0] - a[0];
        const y = Math.abs(dz) < 1e-9 ? (a[1] + b[1]) / 2 : a[1] + (b[1] - a[1]) * ((z - a[0]) / dz);
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
    }
    return [lo, hi];
  };
  return {
    zMin, zMax,
    top: (z) => { const h = hits(clamp(z, zMin + 1e-6, zMax - 1e-6)); return h[1]; },
    bot: (z) => { const h = hits(clamp(z, zMin + 1e-6, zMax - 1e-6)); return h[0]; },
  };
}

/** 평면도 반쪽 외곽선 [[z, x≥0], ...](뒤 중앙 → 앞 중앙, 열린 곡선) → 반폭 함수 hw(z). */
export function planform(points) {
  const poly = catmull(points, false, 28);
  return (z) => {
    let best = 0;
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i], b = poly[i + 1];
      if ((a[0] <= z && b[0] >= z) || (a[0] >= z && b[0] <= z)) {
        const dz = b[0] - a[0];
        const x = Math.abs(dz) < 1e-9 ? Math.max(a[1], b[1]) : a[1] + (b[1] - a[1]) * ((z - a[0]) / dz);
        if (x > best) best = x;
      }
    }
    return best;
  };
}

/** 단조 보간(조각 3차 Hermite, Fritsch–Carlson) z → y. 범위 밖은 끝값. */
export function mono(points) {
  const n = points.length;
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

/** [a, b] 구간에 양끝이 촘촘한(코사인) n개 점. */
function cosSpace(a, b, n) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * i / n)));
  return out;
}

/** 정렬 + 너무 가까운 값 제거(필수 값은 유지). */
function mergeStations(list, keep, minGap) {
  const all = [...list.map((z) => ({ z, k: false })), ...keep.map((z) => ({ z, k: true }))].sort((a, b) => a.z - b.z);
  const out = [];
  for (const s of all) {
    const last = out[out.length - 1];
    if (last && s.z - last.z < minGap) {
      if (s.k && !last.k) out[out.length - 1] = s;
      else if (s.k && last.k && s.z - last.z > 1e-4) out.push(s);
      continue;
    }
    out.push(s);
  }
  return out.map((s) => s.z);
}

// ---------------------------------------------------------------------------------------------
// 축 방향 레이캐스트(부품을 곡면에 붙일 때)
// ---------------------------------------------------------------------------------------------
export class Hitter {
  constructor() { this.tris = []; this.grids = {}; }
  add(a, b, c) { this.tris.push(a, b, c); }
  /** 축 ax(0=x,1=y,2=z)를 따라 가는 광선용 격자 */
  grid(ax) {
    if (this.grids[ax]) return this.grids[ax];
    const u = ax === 0 ? 1 : 0, w = ax === 2 ? 1 : 2;
    const cell = 0.06, map = new Map();
    for (let t = 0; t < this.tris.length; t += 3) {
      const A = this.tris[t], B = this.tris[t + 1], C = this.tris[t + 2];
      const u0 = Math.floor(Math.min(A[u], B[u], C[u]) / cell), u1 = Math.floor(Math.max(A[u], B[u], C[u]) / cell);
      const w0 = Math.floor(Math.min(A[w], B[w], C[w]) / cell), w1 = Math.floor(Math.max(A[w], B[w], C[w]) / cell);
      for (let i = u0; i <= u1; i++) for (let j = w0; j <= w1; j++) {
        const k = i * 100003 + j;
        let l = map.get(k);
        if (!l) { l = []; map.set(k, l); }
        l.push(t);
      }
    }
    return (this.grids[ax] = { u, w, cell, map });
  }
  /**
   * 원점 o에서 축 ax 방향(sign ±1)으로 쏜 광선의 첫 교점.
   * @returns {{p:number[], n:number[], t:number}|null}  n은 광선 쪽을 향한 면 법선
   */
  cast(o, ax, sign) {
    const G = this.grid(ax);
    const k = Math.floor(o[G.u] / G.cell) * 100003 + Math.floor(o[G.w] / G.cell);
    const list = G.map.get(k);
    if (!list) return null;
    const dir = [0, 0, 0]; dir[ax] = sign;
    let best = null;
    for (const t of list) {
      const A = this.tris[t], B = this.tris[t + 1], C = this.tris[t + 2];
      const e1 = v3.sub(B, A), e2 = v3.sub(C, A);
      const pv = v3.cross(dir, e2);
      const det = v3.dot(e1, pv);
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const tv = v3.sub(o, A);
      const uu = v3.dot(tv, pv) * inv;
      if (uu < -1e-6 || uu > 1 + 1e-6) continue;
      const qv = v3.cross(tv, e1);
      const vv = v3.dot(dir, qv) * inv;
      if (vv < -1e-6 || uu + vv > 1 + 1e-6) continue;
      const tt = v3.dot(e2, qv) * inv;
      if (tt <= 0) continue;
      if (!best || tt < best.t) {
        let n = v3.norm(v3.cross(e1, e2));
        if (v3.dot(n, dir) > 0) n = v3.scale(n, -1);
        best = { t: tt, p: v3.madd(o, dir, tt), n };
      }
    }
    return best;
  }
}

// ---------------------------------------------------------------------------------------------
// 하부 차체
// ---------------------------------------------------------------------------------------------
const HALF = 18;            // 반쪽 단면 행 수
const RING = HALF * 2 - 2;  // 닫힌 링

/** 링 열 c → [반쪽 행, 부호] */
function ringRow(c) { return c <= HALF - 1 ? [c, 1] : [RING - c, -1]; }
/** 사각형 (c, c+1)의 아래쪽 행(구간 번호) */
function quadSeg(c) { return c < HALF - 1 ? c : RING - 1 - c; }

/**
 * 하부 차체 반쪽 단면.
 * @returns {number[][]} [x, y] HALF 개 (바닥 중앙 → 윗면 중앙)
 */
function lowerSection(S, D) {
  const { yb, yS, yT, hw } = S;
  const H = Math.max(0, yS - yb);
  const tuck = Math.min(D.tuck, H * 0.35, hw * 0.2);
  const sIn = Math.min(D.sIn, H * 0.3, hw * 0.25);
  const rB = Math.min(D.rB, H * 0.42, Math.max(0, hw - tuck) * 0.45);
  const rT = Math.min(D.rT, H * 0.42, Math.max(0, hw - sIn) * 0.45);
  const yM = clamp(S.yM, yb + rB + H * 0.05, yS - rT - H * 0.05);
  const xb = Math.max(0, hw - tuck - rB);
  const pts = [];
  // A: 바닥(중앙 → 안쪽 벽 → 바닥 끝)
  const xI = D.xInner;
  pts.push([0, yb]);
  if (xI < xb - 0.03) { pts.push([xI - 0.003, yb]); pts.push([xI, yb]); }
  else { pts.push([xb * 0.55, yb]); pts.push([xb * 0.8, yb]); }
  pts.push([xb, yb]);
  // B: 하단 모서리(사분원) -60°, -30°, 0°
  for (const a of [-60, -30, 0]) {
    const r = (a * Math.PI) / 180;
    pts.push([xb + rB * Math.cos(r), yb + rB + rB * Math.sin(r)]);
  }
  // C: 아래 옆면 S 곡선 (hw - tuck, yb + rB) → (hw, yM)
  const yc0 = yb + rB;
  for (const s of [0.5, 1]) {
    const e = s * s * (3 - 2 * s);
    pts.push([hw - tuck + tuck * e, yc0 + (yM - yc0) * s]);
  }
  // D: 위 옆면: x = hw - sIn * s^1.7 → 어깨 모서리 시작
  const yd1 = yS - rT;
  for (const s of [0.5, 1]) pts.push([hw - sIn * Math.pow(s, 1.7), yM + (yd1 - yM) * s]);
  // E: 어깨 모서리 원호(기울기 이어짐)
  const dy = Math.max(1e-4, yd1 - yM);
  const alpha = Math.atan2(1.7 * sIn, dy);
  const d2 = pts[pts.length - 1];
  const cx = d2[0] - rT * Math.cos(alpha), cy = d2[1] - rT * Math.sin(alpha);
  for (const f of [1 / 3, 2 / 3, 1]) {
    const a = alpha + (Math.PI / 2 - alpha) * f;
    pts.push([cx + rT * Math.cos(a), cy + rT * Math.sin(a)]);
  }
  // F: 윗면 f0(이미 넣음) → f1..f3 → 중앙
  const f0 = pts[pts.length - 1];
  const xF0 = Math.max(0, f0[0]);
  const yTop = (x) => {
    const s = 1 - x / Math.max(1e-6, xF0);
    const e = s * s * (3 - 2 * s);
    return f0[1] + (yT + D.crown * (H > 0.05 ? 1 : H / 0.05) - f0[1]) * e;
  };
  const f1x = S.hole !== null && S.hole < xF0 - 0.02 && S.hole > 0.05 ? S.hole : xF0 * 0.72;
  for (const x of [f1x, Math.min(f1x * 0.62, xF0 * 0.45), Math.min(f1x * 0.28, xF0 * 0.2), 0]) pts.push([x, yTop(x)]);
  return pts;
}

/**
 * 하부 차체를 만든다.
 * @param {any} D   해석된 디자인(designs.js)
 * @param {{paint: import('./geo.js').Buf, trim: import('./geo.js').Buf}} B
 * @param {Hitter} hit
 * @param {{lod: number}} o
 */
export function buildLower(D, B, hit, o = { lod: 0 }) {
  const sil = outline(D.side);
  const hwF = planform(D.plan);
  const yS0 = mono(D.shoulder);
  const zR = Math.max(sil.zMin, D.zR), zF = Math.min(sil.zMax, D.zF);
  // 스테이션
  const lod = o.lod || 0;
  const lenK = Math.max(1, D.dims.length / 5.2);       // 긴 차(버스)는 가운데를 성기게
  const step = [0.13, 0.3, 0.7][lod] * lenK;
  const keep = [];
  let st = [];
  for (let z = zR + 0.3; z < zF - 0.3; z += step) st.push(z);
  const tipN = [9, 4, 2][lod];
  st.push(...cosSpace(zF - 0.36, zF - 0.004, tipN), ...cosSpace(zR + 0.004, zR + 0.36, tipN));
  if (lod < 2) {
    for (const A of D.arches) {
      const n = lod === 0 ? 14 : 6;
      for (let i = 0; i <= n; i++) st.push(A.z + A.r * Math.cos(Math.PI * i / n));
      keep.push(A.z - A.r - 0.006, A.z + A.r + 0.006, A.z - A.r, A.z + A.r);
    }
  }
  if (D.cabin && lod < 2) keep.push(D.cabin.holeR, D.cabin.holeF);
  st = mergeStations(st.filter((z) => z > zR && z < zF), keep, lod === 0 ? 0.02 : 0.06);
  const NS = st.length;
  const params = (z) => {
    const yb = sil.bot(z), yt = sil.top(z);
    // 어깨(펜더)는 보닛 중앙보다 fenderRise 까지 높을 수 있다(바퀴 위 펜더 볼륨) — 끝으로 갈수록 0
    const yS = Math.min(yS0(z), yt + Math.min(D.fenderRise || 0, Math.max(0, yt - yb) * 0.3));
    return { z, yb, yT: yt, yS, hw: Math.max(0.001, hwF(z) - D.flare), yM: lerp(yb, yS, D.mwFrac), hole: null };
  };
  // 온실 밑동 반폭 = 하부 윗면이 시작하는 x(f0) - 턱 폭
  const ghSil = D.gh ? outline(D.gh.side) : null;
  const ghBase = (z) => {
    if (!ghSil || z <= ghSil.zMin || z >= ghSil.zMax) return 0;
    return lowerSection(params(z), D)[13][0] - D.gh.inset;
  };
  // 단면
  const P = [];
  const meta = [];
  for (let r = 0; r < NS; r++) {
    const z = st[r];
    const S = params(z);
    const inHole = D.cabin && z > D.cabin.holeR + 1e-4 && z < D.cabin.holeF - 1e-4;
    const g = ghBase(z);
    if (g > 0) S.hole = g - 0.035;
    const half = lowerSection(S, D);
    const ring = [];
    const lifted = [];
    for (let c = 0; c < RING; c++) {
      const [row, sg] = ringRow(c);
      let [x, y] = half[row];
      let lift = false;
      // 휠 아치: 바깥쪽(안쪽 벽 바깥) 정점이 아치 원 안이면 아치 곡선까지 들어 올림
      for (const A of D.arches) {
        const dz = z - A.z;
        if (Math.abs(dz) <= A.r + 1e-6 && x >= D.xInner - 1e-6 && row <= 12) {
          const ay = A.y + Math.sqrt(Math.max(0, A.r * A.r - dz * dz));
          if (y < ay) { y = ay; lift = true; }
        }
      }
      // 펜더 볼륨: 아치 둘레 옆면을 바깥으로
      if (D.flare > 0 && row >= 5 && row <= 12) {
        let bump = 0;
        for (const A of D.arches) {
          const dd = Math.hypot(z - A.z, y - A.y) / A.r;
          bump = Math.max(bump, smooth(0.85, 1.02, dd) * (1 - smooth(1.12, 1.75, dd)));
        }
        x += D.flare * bump * (row >= 10 ? 1 - (row - 10) * 0.3 : 1);
      }
      ring.push([sg * x, y, z]);
      lifted.push(lift);
    }
    P.push(ring);
    meta.push({ z, inHole, lifted, S });
  }
  // 앞뒤 끝 뚜껑을 위한 링 보관
  const aF = D.arches.length ? D.arches[0] : { z: zF, r: 0 }, aR = D.arches.length > 1 ? D.arches[D.arches.length - 1] : { z: zR, r: 0 };
  const overhang = (z) => z > aF.z + aF.r + 0.01 || z < aR.z - aR.r - 0.01;
  const black = D.colors.blackPlastic, liner = D.colors.liner, under = D.colors.under;
  const paintCol = [1, 1, 1];
  const lowerCol = D.lowerColor || null;
  // 검은 하부(언더바디·범퍼 하단·SUV 클래딩): 사각형 평균 높이가 기준보다 낮으면 무광 검정
  const underY = D.underY ?? D.dims.groundClearance + 0.06;
  const lowY = D.lowY ?? D.dims.groundClearance + 0.12;
  const blackY = (zm) => (D.claddingY ? D.claddingY : overhang(zm) ? lowY : underY);
  const route = (r, c) => {
    const seg = quadSeg(c);
    const m0 = meta[r], m1 = meta[r + 1];
    const c1 = (c + 1) % RING;
    const L = [m0.lifted[c], m0.lifted[c1], m1.lifted[c], m1.lifted[c1]].filter(Boolean).length;
    if (L >= 3) return { buf: B.trim, col: liner, mr: [0, 0.9], key: 1 };
    // 아치 양 끝의 세로 벽(한 스테이션만 들린 면) → 라이너
    if (L === 2 && ((m0.lifted[c] && m0.lifted[c1]) || (m1.lifted[c] && m1.lifted[c1]))) return { buf: B.trim, col: liner, mr: [0, 0.9], key: 1 };
    const zm = (m0.z + m1.z) / 2;
    const avgY = (P[r][c][1] + P[r][c1][1] + P[r + 1][c][1] + P[r + 1][c1][1]) / 4;
    if (seg <= 2 && avgY < underY + 0.02) return { buf: B.trim, col: under, mr: [0, 0.85], key: 1 };
    if (seg <= 8 && avgY < blackY(zm)) return { buf: B.trim, col: black, mr: [0, 0.62], key: 2 };
    if (seg >= 14 && m0.inHole && m1.inHole) return null;
    if (lowerCol && seg <= 7) return { buf: B.paint, col: lowerCol, key: 3 };
    return { buf: B.paint, col: paintCol, key: 0 };
  };
  // 정점 AO: 바닥에 가까울수록, 바퀴 둘레일수록 어둡게
  const colorAt = (r, c, col) => {
    if (col !== paintCol && col !== lowerCol) return col;
    const p = P[r][c], m = meta[r];
    let ao = lerp(0.62, 1, smooth(m.S.yb - 0.02, m.S.yb + 0.28, p[1]));
    for (const A of D.arches) {
      const dd = Math.hypot(p[2] - A.z, p[1] - A.y) - A.r;
      ao *= lerp(0.72, 1, smooth(0, 0.07, dd));
    }
    return [col[0] * ao, col[1] * ao, col[2] * ao];
  };
  // UV: 길이(z) × 둘레 호길이, 1 단위 = 0.5 m
  const arc = P.map((ring) => {
    const a = [0];
    for (let c = 1; c < RING; c++) a.push(a[c - 1] + v3.len(v3.sub(ring[c], ring[c - 1])));
    return a;
  });
  emitGrid(P, { closedC: true, route, colorAt, uv: (r, c) => [P[r][c][2] * 2, arc[r][c] * 2] });
  // 끝 뚜껑(평면 부채꼴) — 마지막 링의 면적이 남아 있을 때
  for (const [r, sgn] of [[0, -1], [NS - 1, 1]]) {
    const ring = P[r];
    let cx = 0, cy = 0;
    for (const p of ring) { cx += p[0]; cy += p[1]; }
    cx /= RING; cy /= RING;
    const z = ring[0][2];
    const buf = B.paint;
    const n = [0, 0, sgn];
    const cc = [0.92, 0.92, 0.92];
    const c0 = buf.vert([cx, cy, z], n, 0, 0, cc);
    const base = buf.count;
    for (const p of ring) buf.vert(p, n, p[0] * 2, p[1] * 2, cc);
    for (let c = 0; c < RING; c++) {
      const c1 = (c + 1) % RING;
      // 링은 앞에서 보면 반시계(왼쪽 = +X 가 보는 사람 오른쪽) → 앞 뚜껑 (c, c+1), 뒤 뚜껑 (c+1, c)
      if (sgn > 0) buf.tri(c0, base + c, base + c1); else buf.tri(c0, base + c1, base + c);
      if (hit) hit.add([cx, cy, z], ring[c], ring[c1]);
    }
  }
  // 레이캐스트용 삼각형(구멍 제외 전부)
  if (hit) {
    for (let r = 0; r < NS - 1; r++) {
      for (let c = 0; c < RING; c++) {
        const q = route(r, c);
        if (!q) continue;
        const c1 = (c + 1) % RING;
        hit.add(P[r][c], P[r][c1], P[r + 1][c1]);
        hit.add(P[r][c], P[r + 1][c1], P[r + 1][c]);
      }
    }
  }
  return { sil, hwF, yS: yS0, stations: st, P, meta, zF, zR, ghBase, params };
}

// ---------------------------------------------------------------------------------------------
// 온실(벨트라인 위)
// ---------------------------------------------------------------------------------------------
const GH = 15;               // 반쪽 행 수
const GCOLS = GH * 2 - 1;     // 열린 링 열 수
function ghRow(c) { return c <= GH - 1 ? [c, 1] : [GCOLS - 1 - c, -1]; }
function ghSeg(c) { return c < GH - 1 ? c : GCOLS - 2 - c; }

/**
 * @param {any} D @param {{paint:any, trim:any, glass:any}} B @param {Hitter} hit
 * @param {{lod:number, lower: ReturnType<typeof buildLower>}} o
 */
export function buildGreenhouse(D, B, hit, o) {
  const G = D.gh;
  const sil = outline(G.side);
  const lower = o.lower;
  const lod = o.lod || 0;
  const zR = sil.zMin, zF = sil.zMax;
  let st = [];
  const step = [0.1, 0.25, 0.6][lod] * Math.max(1, D.dims.length / 5.2);
  for (let z = zR + 0.15; z < zF - 0.15; z += step) st.push(z);
  st.push(...cosSpace(zF - 0.3, zF - 0.002, [8, 3, 2][lod]), ...cosSpace(zR + 0.002, zR + 0.3, [8, 3, 2][lod]));
  // 실루엣 양 끝(높이가 0으로 모이는 곳) 스테이션은 반드시 남긴다: 창 경계 스테이션이 끝 가까이 있으면(버스 뒷유리 등)
  // 병합에서 끝 스테이션이 빠져 끝 링이 높이를 가진 채 열려 있었다(LOD1/2 버스 뒤·앞, 밴·봄 뒤가 뚫려 보임).
  const keep = [zR + 0.002, zF - 0.002];
  for (const w of G.windows) if (lod < 2 || w.kind !== 'side') keep.push(w.z0, w.z1);
  if (lod < 2) for (const p of G.pillars || []) keep.push(p[0], p[1]);
  st = mergeStations(st.filter((z) => z > zR && z < zF), keep, lod === 0 ? 0.018 : 0.05);
  const NS = st.length;
  // 하부 차체 스테이션 범위. 온실 실루엣이 그 밖으로 나가는 차(버스 앞뒤·트럭 캡·밴 뒤: 캣멀롬 넘침으로 2–6 cm)는
  // 밖의 링에서 폭·벨트 높이를 하부 끝 스테이션 값으로 쓰고 끝 링을 뚜껑으로 막는다. 예전엔 하부 밖에서 폭이
  // 0.05 m로 줄고 치마가 내려가 앞면 가운데에 좁은 '부리'가 튀어나오고 끝이 뚫려 있었다.
  const ls = lower.stations || [];
  const zl0 = ls.length ? ls[0] : -Infinity, zl1 = ls.length ? ls[ls.length - 1] : Infinity;
  const P = [], meta = [];
  for (let r = 0; r < NS; r++) {
    const z = st[r];
    const zc = clamp(z, zl0, zl1);
    const top = sil.top(z), bot = sil.bot(z);
    const yS = lower.meta ? Math.min(lower.yS(zc), lower.sil.top(zc)) : bot;
    const gb = Math.max(0.05, lower.ghBase(zc));
    const y0 = Math.min(bot, yS - 0.04);
    const yE = Math.max(y0 + 0.001, Math.min(yS + 0.003, top - 0.002));  // 벨트(차체 위로 나오는 선)
    const h = Math.max(0, top - yE);
    const rr = Math.min(G.rr, h * 0.42);
    const ySideTop = top - rr;
    const g2 = Math.min(yE + G.molding, ySideTop);
    const g6 = Math.max(g2, ySideTop - G.frameGap);
    const xAt = (y) => {
      const f = h > 1e-4 ? clamp((y - yE) / Math.max(1e-4, ySideTop - yE), 0, 1) : 0;
      return gb - G.tumble * (y - yE) + G.bow * Math.sin(Math.PI * f) * Math.min(1, h / 0.3);
    };
    const half = [];
    half.push([gb + G.tumble * (yE - y0), y0]);
    half.push([xAt(yE), yE]);
    half.push([xAt(g2), g2]);
    for (const f of [0.25, 0.5, 0.75]) { const y = lerp(g2, g6, f); half.push([xAt(y), y]); }
    half.push([xAt(g6), g6]);
    const gt = xAt(ySideTop);
    half.push([gt, ySideTop]);
    // 모서리 원호 (옆면 기울기 → 수평)
    const alpha = Math.atan(G.tumble);
    const cx = gt - rr * Math.cos(alpha), cy = ySideTop - rr * Math.sin(alpha);
    for (const f of [1 / 3, 2 / 3, 1]) {
      const a = alpha + (Math.PI / 2 - alpha) * f;
      half.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
    }
    const xT = Math.max(0.01, half[half.length - 1][0]);
    const yT0 = half[half.length - 1][1];
    const crown = G.crown * Math.min(1, h / 0.25);
    const yTop = (x) => { const s = 1 - x / xT; return yT0 + crown * (1 - Math.pow(1 - s, 2)); };
    const fx = Math.max(0, xT - G.frit);
    for (const x of [fx, fx * 0.66, fx * 0.33, 0]) half.push([x, yTop(x)]);
    // 링(왼쪽 0..15, 오른쪽 14..0)
    const ring = [];
    for (let c = 0; c < GCOLS; c++) {
      const [row, sg] = ghRow(c);
      const [x, y] = half[row];
      // 평면도 감싸기(앞유리·뒷유리 모서리를 뒤/앞으로)
      const wF = smooth(G.wrapF0, G.wrapF1, z), wR = 1 - smooth(G.wrapR0, G.wrapR1, z);
      const zz = z - G.warpF * x * x * wF + G.warpR * x * x * wR;
      ring.push([sg * x, y, zz]);
    }
    P.push(ring);
    meta.push({ z, h, top });
  }
  const winAt = (zm, seg, side) => {
    for (const w of G.windows) {
      if (zm < w.z0 || zm > w.z1) continue;
      if (w.kind === 'side') {
        if (w.side && w.side !== side) continue;
        if (seg >= 2 && seg <= 5) return w;
      } else if (seg >= 10) return w;
    }
    return null;
  };
  const glassCol = G.tint, frit = [0.012, 0.012, 0.014, 1];
  const route = (r, c) => {
    const seg = ghSeg(c);
    const zm = (meta[r].z + meta[r + 1].z) / 2;
    if (meta[r].h < 0.004 && meta[r + 1].h < 0.004) return null;
    const side = c < GH - 1 ? 'L' : 'R';
    if (seg === 0) return { buf: B.paint, col: [0.85, 0.85, 0.85], key: 0 };
    const w = winAt(zm, seg, side);
    if (w) {
      if (w.kind === 'side') {
        for (const p of G.pillars || []) if (zm > p[0] && zm < p[1]) return { buf: B.trim, col: D.colors.pillar, mr: [0, 0.18], key: 2 };
        return { buf: B.glass, col: w.tint || glassCol.side, key: 4 };
      }
      // 앞·뒤 유리: 가장자리 한 칸은 검은 세라믹 띠
      const edge = seg === 10 || r === w.r0 || r + 1 === w.r1;
      return { buf: B.glass, col: edge ? frit : (w.kind === 'ws' ? glassCol.ws : glassCol.bl), key: edge ? 5 : 6 };
    }
    // 창 둘레 몰딩: 벨트 몰딩(seg 1)과 창틀(seg 6)
    const sideWin = G.windows.some((w2) => w2.kind === 'side' && zm >= w2.z0 && zm <= w2.z1 && (!w2.side || w2.side === side));
    if (sideWin && seg === 1) return { buf: B.trim, col: D.colors.belt, mr: D.colors.beltMR, key: 2 };
    if (sideWin && seg === 6) return { buf: B.trim, col: D.colors.frame, mr: [0, 0.3], key: 2 };
    if (G.roofBlack && seg >= 10 && zm > G.roofBlack[0] && zm < G.roofBlack[1]) return { buf: B.trim, col: [0.01, 0.01, 0.012], mr: [0, 0.08], key: 2 };
    return { buf: B.paint, col: [1, 1, 1], key: 0 };
  };
  // 창 경계 스테이션 번호
  for (const w of G.windows) {
    w.r0 = st.findIndex((z) => z >= w.z0 - 1e-6);
    let r1 = st.length - 1;
    for (let i = st.length - 1; i >= 0; i--) if (st[i] <= w.z1 + 1e-6) { r1 = i; break; }
    w.r1 = r1;
  }
  const arc = P.map((ring) => {
    const a = [0];
    for (let c = 1; c < GCOLS; c++) a.push(a[c - 1] + v3.len(v3.sub(ring[c], ring[c - 1])));
    return a;
  });
  emitGrid(P, { closedC: false, route, uv: (r, c) => [P[r][c][2] * 2, arc[r][c] * 2] });
  if (hit) {
    for (let r = 0; r < NS - 1; r++) for (let c = 0; c < GCOLS - 1; c++) {
      if (!route(r, c)) continue;
      hit.add(P[r][c], P[r][c + 1], P[r + 1][c + 1]);
      hit.add(P[r][c], P[r + 1][c + 1], P[r + 1][c]);
    }
  }
  // 끝 뚜껑: 하부 차체 밖에 있는 끝 링에 높이가 남아 있으면 부채꼴로 막는다(하부 안의 끝은 차체 속에 묻힌다).
  // 열린 링(왼쪽 아래 → 지붕 → 오른쪽 아래)을 앞에서 보면 반시계 → 앞 뚜껑 (c, c+1), 뒤 뚜껑 (c+1, c). 마지막 삼각형이 바닥 변.
  for (const [r, sgn] of [[0, -1], [NS - 1, 1]]) {
    if (NS < 2 || (st[r] >= zl0 && st[r] <= zl1)) continue;
    const ring = P[r];
    let ymin = Infinity, ymax = -Infinity, cx = 0, cy = 0, cz = 0;
    for (const p of ring) { ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); cx += p[0]; cy += p[1]; cz += p[2]; }
    if (ymax - ymin < 0.004) continue;
    cx /= ring.length; cy /= ring.length; cz /= ring.length;
    const n = [0, 0, sgn], col = [0.92, 0.92, 0.92];
    const c0 = B.paint.vert([cx, cy, cz], n, 0, 0, col);
    const base = B.paint.count;
    for (const p of ring) B.paint.vert(p, n, p[0] * 2, p[1] * 2, col);
    for (let c = 0; c < GCOLS; c++) {
      const c1 = (c + 1) % GCOLS;
      if (sgn > 0) B.paint.tri(c0, base + c, base + c1); else B.paint.tri(c0, base + c1, base + c);
      if (hit) hit.add([cx, cy, cz], ring[c], ring[c1]);
    }
  }
  // 실내 껍질: 온실 안쪽(헤드라이너·필러 안쪽)을 안으로 띄워 뒤집은 면 — 창 너머로 반대편이 비치지 않게
  if (B.interior && lod === 0) {
    // 성긴 격자(스테이션·열 모두 하나 건너)로 충분하다
    const rows = [], cols = [];
    for (let r = 0; r < NS; r += 2) rows.push(r);
    if (rows[rows.length - 1] !== NS - 1) rows.push(NS - 1);
    for (let c = 0; c < GCOLS; c += 2) cols.push(c);
    const Pi = rows.map((r) => cols.map((c) => P[r][c]));
    const mi = rows.map((r) => meta[r]);
    const inner = Pi.map((ring, r) => ring.map((p, ci) => {
      const c = cols[ci];
      const [row] = ghRow(c);
      const sg = c < GH ? 1 : -1;
      const inset = 0.035;
      const ny = row >= 10 ? 1 : row >= 7 ? 0.6 : 0.15;
      const nx = row >= 10 ? 0 : 1;
      const l = Math.hypot(nx, ny);
      return [p[0] - sg * inset * nx / l, p[1] - inset * ny / l, p[2]];
    }));
    const icol = D.colors.headliner;
    emitGrid(inner, {
      closedC: false, flip: true,
      route: (r, c) => {
        const zm = (mi[r].z + mi[r + 1].z) / 2;
        if (zm < D.cabin.holeR - 0.05 || zm > D.cabin.holeF + 0.12) return null;
        if (mi[r].h < 0.05) return null;
        return { buf: B.trim, col: ghSeg(cols[c]) >= 7 ? icol : D.colors.interior, mr: [0, 0.85], key: 0 };
      },
    });
  }
  return { sil, stations: st, P, meta };
}
