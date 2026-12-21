// 별포 BYEOLPO — vehicles/art/parts.js
// 차체 위에 붙는 부품: 바퀴(타이어 측면 곡률·알로이 스포크·디스크), 램프 유닛(하우징·발광 내부·렌즈),
// 그릴, 사이드미러, 도어 틈·손잡이, 번호판, 와이퍼, 배기구, 간이 실내, 지붕 장비.
// 곡면에 붙는 부품은 body.js의 Hitter로 축 방향 레이캐스트를 해 표면 위치·법선을 얻는다.

import { Buf, lathe, blob, box, strip, tube, makeXf, v3, clamp, lerp } from './geo.js';

// 정점별 [금속도, 거칠기]
export const MR = {
  rubber: [0, 0.92], plastic: [0, 0.6], gloss: [0, 0.12], chrome: [1, 0.1], alloy: [0.9, 0.28],
  satin: [0.85, 0.4], disc: [0.8, 0.5], steel: [0.6, 0.45], reflector: [1, 0.18], fabric: [0, 0.95],
};
export const COL = {
  rubber: [0.022, 0.022, 0.024], black: [0.018, 0.018, 0.02], gap: [0.006, 0.006, 0.007], dark: [0.035, 0.035, 0.038],
  chrome: [0.78, 0.79, 0.8], silver: [0.6, 0.61, 0.63], gunmetal: [0.11, 0.115, 0.12], disc: [0.32, 0.32, 0.33],
  amber: [0.55, 0.22, 0.01], redBack: [0.12, 0.008, 0.008], white: [0.75, 0.75, 0.74], seat: [0.014, 0.014, 0.016],
};

// ---------------------------------------------------------------------------------------------
// 바퀴
// ---------------------------------------------------------------------------------------------
/**
 * 바퀴 1개(축 = X, 바깥 = +X, 중심 = 원점). trim 재질(정점색 + aMR)용 버퍼에 넣는다.
 * @param {{R:number, w:number, rimR:number, style:string, spokes:number, rimCol:number[], faceCol?:number[], lod:number, dual?:number}} W
 */
export function buildWheel(buf, W) {
  const { R, w, rimR } = W;
  const lod = W.lod || 0;
  const seg = lod === 0 ? 24 : lod === 1 ? 14 : 8;
  const h = R - rimR;
  const offs = W.dual ? [-W.dual / 2, W.dual / 2] : [0];
  for (const ox of offs) {
    const X = (x) => x + ox;
    // 타이어: 안쪽 비드 → 안쪽 측면 → 트레드 → 바깥 측면 → 바깥 비드
    const prof = lod === 0 ? [
      [rimR - 0.004, X(-w / 2 + 0.024)], [rimR + 0.18 * h, X(-w / 2 + 0.004)], [rimR + 0.55 * h, X(-w / 2 - 0.006)],
      [R - 0.16 * h, X(-w / 2 + 0.002)], [R - 0.012, X(-w / 2 + 0.022)],
      [R, X(-w / 2 + 0.045)], [R, X(w / 2 - 0.045)],
      [R - 0.012, X(w / 2 - 0.022)], [R - 0.16 * h, X(w / 2 - 0.002)], [rimR + 0.55 * h, X(w / 2 + 0.006)],
      [rimR + 0.18 * h, X(w / 2 - 0.004)], [rimR - 0.004, X(w / 2 - 0.024)],
    ] : [
      [rimR, X(-w / 2 + 0.02)], [R - 0.15 * h, X(-w / 2)], [R, X(-w / 2 + 0.03)], [R, X(w / 2 - 0.03)], [R - 0.15 * h, X(w / 2)], [rimR, X(w / 2 - 0.02)],
    ];
    lathe(buf, prof, seg, (i) => {
      const onTread = prof[i][0] > R - 0.02;
      return [onTread ? COL.rubber : [0.03, 0.03, 0.032], MR.rubber];
    });
    if (lod >= 2) {
      lathe(buf, [[rimR, X(w / 2 - 0.02)], [0.0, X(w / 2 - 0.03)]], seg, () => [W.rimCol, MR.alloy]);
      continue;
    }
    // 림 립 + 배럴
    const rimProf = [
      [rimR - 0.006, X(w / 2 - 0.028)], [rimR + 0.007, X(w / 2 - 0.013)], [rimR + 0.002, X(w / 2 - 0.003)],
      [rimR - 0.015, X(w / 2 - 0.006)], [rimR - 0.024, X(w / 2 - 0.024)], [rimR - 0.024, X(-w / 2 + 0.035)], [rimR - 0.006, X(-w / 2 + 0.026)],
    ];
    lathe(buf, rimProf, seg, (i) => [i <= 3 ? W.rimCol : COL.gunmetal, i <= 3 ? MR.alloy : MR.satin]);
    if (ox !== offs[offs.length - 1] && W.dual) continue; // 안쪽 복륜: 림 면 생략
    const xFace = X(w / 2 - 0.012);
    if (W.style === 'steel' || lod === 1) {
      // 강철 디시 휠: 오목한 원판 + 장식 구멍(어두운 원) + 허브
      const dish = [[rimR - 0.015, xFace + 0.004], [rimR * 0.82, xFace - 0.01], [rimR * 0.55, xFace - 0.03], [rimR * 0.36, xFace - 0.022], [0.0, xFace - 0.012]];
      lathe(buf, dish, seg, () => [W.rimCol, W.style === 'steel' ? MR.steel : MR.alloy]);
      if (lod === 0) {
        const nh = W.spokes || 6;
        for (let i = 0; i < nh; i++) {
          const a = (i / nh) * Math.PI * 2 + 0.3;
          const rr = rimR * 0.68;
          const c = [xFace - 0.015, Math.cos(a) * rr, Math.sin(a) * rr];
          tube(buf, [c[0] + 0.006, c[1], c[2]], [c[0] - 0.02, c[1], c[2]], rimR * 0.11, 7, COL.black, MR.plastic, true);
        }
        tube(buf, [xFace - 0.02, 0, 0], [xFace + 0.035, 0, 0], rimR * 0.3, 14, COL.chrome, MR.chrome, true, rimR * 0.22);
        const nn = W.bus ? 10 : 5;
        for (let i = 0; i < nn; i++) {
          const a = (i / nn) * Math.PI * 2;
          const rr = rimR * (W.bus ? 0.42 : 0.4);
          tube(buf, [xFace - 0.02, Math.cos(a) * rr, Math.sin(a) * rr], [xFace + 0.012, Math.cos(a) * rr, Math.sin(a) * rr], 0.011, 5, COL.silver, MR.chrome, true);
        }
      }
      continue;
    }
    // 알로이: 스포크
    const n = W.spokes || 5;
    const rh = Math.max(0.055, rimR * 0.3), rr = rimR - 0.02;
    const xH = xFace - 0.035, xR = xFace - 0.004;   // 오목(디시)
    const depth = 0.028;
    const pairs = W.style === 'twin' ? 2 : 1;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < pairs; k++) {
        const base = (i / n) * Math.PI * 2 + (pairs === 2 ? (k - 0.5) * 0.16 : 0);
        const steps = 4;
        const F = [], Lw = [], Rw = [];
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const r = lerp(rh, rr, t);
          const x = lerp(xH, xR, Math.pow(t, 0.7));
          const hwid = (pairs === 2 ? 0.55 : 1) * lerp(rimR * 0.13, rimR * 0.075, t) * (W.style === 'mesh' ? 0.6 : 1);
          const tw = W.style === 'turbine' ? 0.25 * t : 0;
          const a = base + tw;
          const dir = [0, Math.cos(a), Math.sin(a)], side = [0, -Math.sin(a), Math.cos(a)];
          const c = [x, dir[1] * r, dir[2] * r];
          F.push([v3.madd(c, side, hwid), v3.madd(c, side, -hwid)]);
          Lw.push([v3.madd(c, side, hwid), v3.madd(v3.madd(c, side, hwid * 0.8), [1, 0, 0], -depth)]);
          Rw.push([v3.madd(c, side, -hwid), v3.madd(v3.madd(c, side, -hwid * 0.8), [1, 0, 0], -depth)]);
        }
        const face = W.faceCol || W.rimCol;
        const quadStrip = (rows, col, mr, flip) => {
          const b0 = buf.count;
          for (let s = 0; s < rows.length; s++) {
            const a = rows[s][0], b = rows[s][1];
            const nx = s < rows.length - 1 ? rows[s + 1][0] : rows[s][0];
            const tA = v3.sub(nx, a).every((q) => q === 0) ? v3.sub(a, rows[s - 1][0]) : v3.sub(nx, a);
            let nrm = v3.norm(v3.cross(v3.sub(b, a), tA));
            if (flip) nrm = v3.scale(nrm, -1);
            buf.vert(a, nrm, 0, s, col, mr);
            buf.vert(b, nrm, 1, s, col, mr);
          }
          for (let s = 0; s < rows.length - 1; s++) {
            const a = b0 + s * 2;
            if (flip) buf.quad(a, a + 2, a + 3, a + 1); else buf.quad(a, a + 1, a + 3, a + 2);
          }
        };
        quadStrip(F, face, MR.alloy, false);
        quadStrip(Lw, W.style === 'machined' ? COL.gunmetal : W.rimCol, MR.satin, true);
        quadStrip(Rw, W.style === 'machined' ? COL.gunmetal : W.rimCol, MR.satin, false);
      }
    }
    // 허브 면 + 센터캡(무늬 없음) + 너트
    lathe(buf, [[rh + 0.004, xH - 0.004], [rh * 0.98, xH + 0.002], [rh * 0.55, xH + 0.004], [0.034, xH + 0.006], [0.03, xH + 0.012], [0.0, xH + 0.014]], 12,
      (i) => [i >= 3 ? COL.gunmetal : W.rimCol, MR.alloy]);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
      const r0 = rh * 0.7;
      tube(buf, [xH, Math.cos(a) * r0, Math.sin(a) * r0], [xH + 0.012, Math.cos(a) * r0, Math.sin(a) * r0], 0.009, 5, COL.silver, MR.chrome, true);
    }
    // 브레이크 디스크(스포크 사이로 보임) + 허브 모자
    const xd = xFace - 0.07;
    lathe(buf, [[rimR - 0.035, xd - 0.024], [rimR - 0.035, xd], [rh * 0.9, xd], [rh * 0.9, xd + 0.012], [0.0, xd + 0.012]], 14,
      (i) => [i <= 2 ? COL.disc : COL.gunmetal, MR.disc]);
  }
}

// ---------------------------------------------------------------------------------------------
// 표면 투영 패치(램프·그릴 등)
// ---------------------------------------------------------------------------------------------
/**
 * 사각 영역을 표면에 투영한 격자. face: 'front'|'rear'|'left'|'right'|'top'
 * quad: 4꼭짓점(면 좌표: front/rear → [x, y], left/right → [z, y], top → [x, z]) 순서 [아래안, 아래밖, 위밖, 위안]
 * @returns {{P:number[][][], N:number[][][], ok:boolean}|null}  P[v][u]
 */
export function project(hit, face, quad, nu, nv) {
  const P = [], N = [];
  let ok = true;
  for (let j = 0; j <= nv; j++) {
    const row = [], nrow = [];
    const v = j / nv;
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const a = lerp2(quad[0], quad[1], u), b = lerp2(quad[3], quad[2], u);
      const q = lerp2(a, b, v);
      const h = castFace(hit, face, q);
      if (!h) { ok = false; row.push(null); nrow.push(null); continue; }
      row.push(h.p); nrow.push(h.n);
    }
    P.push(row); N.push(nrow);
  }
  // 빈 칸은 이웃으로 채움
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    if (P[j][i]) continue;
    for (let d = 1; d <= Math.max(nu, nv) && !P[j][i]; d++) {
      for (const [dj, di] of [[0, -d], [0, d], [-d, 0], [d, 0]]) {
        const jj = j + dj, ii = i + di;
        if (jj >= 0 && jj <= nv && ii >= 0 && ii <= nu && P[jj][ii]) { P[j][i] = P[jj][ii].slice(); N[j][i] = N[jj][ii].slice(); break; }
      }
    }
    if (!P[j][i]) return null;
  }
  // 법선을 격자 차분으로 부드럽게(광선 면 법선보다 매끈)
  const NS = N.map((r) => r.map((n) => n.slice()));
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const pu = v3.sub(P[j][Math.min(nu, i + 1)], P[j][Math.max(0, i - 1)]);
    const pv = v3.sub(P[Math.min(nv, j + 1)][i], P[Math.max(0, j - 1)][i]);
    let n = v3.norm(v3.cross(pu, pv));
    if (v3.dot(n, N[j][i]) < 0) n = v3.scale(n, -1);
    if (v3.len(n) > 0.5) NS[j][i] = v3.norm(v3.add(v3.scale(n, 0.7), v3.scale(N[j][i], 0.3)));
  }
  return { P, N: NS, ok };
}
function lerp2(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }

export function castFace(hit, face, q) {
  switch (face) {
    case 'front': return hit.cast([q[0], q[1], 30], 2, -1);
    case 'rear': return hit.cast([q[0], q[1], -30], 2, 1);
    case 'left': return hit.cast([30, q[1], q[0]], 0, -1);
    case 'right': return hit.cast([-30, q[1], q[0]], 0, 1);
    case 'top': return hit.cast([q[0], 30, q[1]], 1, -1);
    default: return null;
  }
}

/** 투영 격자를 법선 방향으로 off 만큼 띄워 면으로 내보낸다. shape(u,v): 추가 볼록(m). colorFn(i,j) → [col, mr] */
export function patch(buf, G, off, colorFn, o = {}) {
  const nv = G.P.length - 1, nu = G.P[0].length - 1;
  const base = buf.count;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const n = G.N[j][i];
    const extra = o.bulge ? o.bulge * Math.sin(Math.PI * i / nu) * Math.sin(Math.PI * j / nv) : 0;
    const p = v3.madd(G.P[j][i], n, off + extra);
    const [col, mr] = colorFn ? colorFn(i / nu, j / nv) : [[0.5, 0.5, 0.5], null];
    buf.vert(p, n, i / nu, j / nv, col, mr);
  }
  // 바깥(법선 쪽)에서 반시계
  const p00 = G.P[0][0], p10 = G.P[0][Math.min(1, nu)], p01 = G.P[Math.min(1, nv)][0];
  const fn = v3.cross(v3.sub(p10, p00), v3.sub(p01, p00));
  const flip = v3.dot(fn, G.N[0][0]) < 0;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    if (o.skip && o.skip((i + 0.5) / nu, (j + 0.5) / nv)) continue;
    const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
    if (flip) buf.quad(a, d, c, b); else buf.quad(a, b, c, d);
  }
}

/** 투영 격자의 테두리를 따라 표면 → off 높이의 벽(가스켓)을 세운다. */
export function rim(buf, G, off, col, mr) {
  const nv = G.P.length - 1, nu = G.P[0].length - 1;
  const loop = [];
  for (let i = 0; i <= nu; i++) loop.push([0, i]);
  for (let j = 1; j <= nv; j++) loop.push([j, nu]);
  for (let i = nu - 1; i >= 0; i--) loop.push([nv, i]);
  for (let j = nv - 1; j >= 1; j--) loop.push([j, 0]);
  const cen = v3.scale(loop.reduce((s, [j, i]) => v3.add(s, G.P[j][i]), [0, 0, 0]), 1 / loop.length);
  const base = buf.count;
  for (const [j, i] of loop) {
    const p = G.P[j][i], n = G.N[j][i];
    let out = v3.sub(p, cen);
    out = v3.norm(v3.sub(out, v3.scale(n, v3.dot(out, n))));
    buf.vert(v3.madd(p, n, -0.002), out, 0, 0, col, mr);
    buf.vert(v3.madd(p, n, off), out, 0, 1, col, mr);
  }
  const L = loop.length;
  for (let k = 0; k < L; k++) {
    const a = base + k * 2, b = base + ((k + 1) % L) * 2;
    const pa = [buf.p[a * 3], buf.p[a * 3 + 1], buf.p[a * 3 + 2]], pb = [buf.p[b * 3], buf.p[b * 3 + 1], buf.p[b * 3 + 2]];
    const up = [buf.p[a * 3 + 3] - pa[0], buf.p[a * 3 + 4] - pa[1], buf.p[a * 3 + 5] - pa[2]];
    const fn = v3.cross(v3.sub(pb, pa), up);
    const on = [buf.n[a * 3], buf.n[a * 3 + 1], buf.n[a * 3 + 2]];
    if (v3.dot(fn, on) > 0) buf.quad(a, b, b + 1, a + 1); else buf.quad(a, a + 1, b + 1, b);
  }
}

/** 투영 격자 위의 (u,v) 점과 법선(쌍선형 보간) */
export function at(G, u, v) {
  const nv = G.P.length - 1, nu = G.P[0].length - 1;
  const fu = clamp(u, 0, 1) * nu, fv = clamp(v, 0, 1) * nv;
  const i = Math.min(nu - 1, Math.floor(fu)), j = Math.min(nv - 1, Math.floor(fv));
  const s = fu - i, t = fv - j;
  const L = (A) => v3.lerp(v3.lerp(A[j][i], A[j][i + 1], s), v3.lerp(A[j + 1][i], A[j + 1][i + 1], s), t);
  return { p: L(G.P), n: v3.norm(L(G.N)) };
}

/** 투영 격자 위 (u,v) 중심의 원판(법선 방향 off), 반지름 r(m). */
export function disc(buf, G, u, v, r, off, col, mr, seg = 14, ring = 0) {
  const { p, n } = at(G, u, v);
  const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const a = v3.norm(v3.cross(n, ref)), b = v3.cross(n, a);
  const c = v3.madd(p, n, off);
  const base = buf.count;
  buf.vert(c, n, 0.5, 0.5, col, mr);
  for (let k = 0; k < seg; k++) {
    const t = (k / seg) * Math.PI * 2;
    const q = v3.add(v3.madd(c, a, Math.cos(t) * r), v3.scale(b, Math.sin(t) * r));
    buf.vert(ring ? v3.madd(q, n, -ring) : q, ring ? v3.norm(v3.madd(n, v3.sub(q, c), 2 / r)) : n, 0, 0, col, mr);
  }
  for (let k = 0; k < seg; k++) {
    const k1 = (k + 1) % seg;
    const fa = v3.cross(v3.sub([buf.p[(base + 1 + k) * 3], buf.p[(base + 1 + k) * 3 + 1], buf.p[(base + 1 + k) * 3 + 2]], c),
      v3.sub([buf.p[(base + 1 + k1) * 3], buf.p[(base + 1 + k1) * 3 + 1], buf.p[(base + 1 + k1) * 3 + 2]], c));
    if (v3.dot(fa, n) > 0) buf.tri(base, base + 1 + k, base + 1 + k1); else buf.tri(base, base + 1 + k1, base + 1 + k);
  }
}

/** 투영 격자의 부분 영역(u0..u1, v0..v1)을 따로 떼어 off 만큼 띄운 면 */
export function sub(buf, G, u0, u1, v0, v1, off, col, mr, nu = 6, nv = 2) {
  const P = [], N = [];
  for (let j = 0; j <= nv; j++) {
    const row = [], nr = [];
    for (let i = 0; i <= nu; i++) {
      const s = at(G, lerp(u0, u1, i / nu), lerp(v0, v1, j / nv));
      row.push(s.p); nr.push(s.n);
    }
    P.push(row); N.push(nr);
  }
  patch(buf, { P, N }, off, () => [col, mr]);
}

// ---------------------------------------------------------------------------------------------
// 램프 유닛
// ---------------------------------------------------------------------------------------------
/**
 * 헤드램프(앞면 투영). L = {quad, face, nu, nv, proj: [[u,v,r]...], drl: [[u0,u1,v0,v1]...], amber?: [u0,u1]}
 * 버킷: trim(하우징·베젤), head(발광), glass(렌즈)
 */
export function headLamp(B, hit, L, sideSign) {
  // 사각형 순서 [아래안, 아래밖, 위밖, 위안] → u = 0 안쪽, 1 바깥쪽(좌우 공통), v = 0 아래
  const quad = L.quad.map(([x, y]) => [x * sideSign, y]);
  const Gs = project(hit, L.face || 'front', quad, L.nu || 8, L.nv || 4);
  if (!Gs) return null;
  // 1) 반사경 바탕(크롬 회색) — 바깥쪽 끝은 호박색 방향지시등 반사판
  patch(B.trim, Gs, 0.003, (u, v) => (L.amber && u > L.amber[0] && u < L.amber[1] ? [COL.amber, MR.reflector] : v > 0.78 ? [COL.dark, MR.gloss] : [[0.42, 0.43, 0.45], MR.reflector]));
  // 2) 프로젝터: 크롬 링 + 발광 렌즈
  for (const [u, v, r] of L.proj || []) {
    disc(B.trim, Gs, u, v, r * 1.35, 0.006, [0.55, 0.56, 0.58], MR.chrome, 16);
    disc(B.head, Gs, u, v, r, 0.009, [1, 1, 1], null, 16, 0.002);
  }
  // 3) 주간주행등 띠(발광)
  for (const [u0, u1, v0, v1] of L.drl || []) sub(B.head, Gs, u0, u1, v0, v1, 0.008, [0.4, 0.4, 0.4], null, 8, 1);
  // 4) 위쪽 검은 베젤
  sub(B.trim, Gs, 0, 1, 0.8, 1, 0.007, COL.black, MR.gloss, 6, 1);
  // 5) 렌즈 + 가스켓
  patch(B.glass, Gs, L.lens || 0.016, () => [[0.9, 0.92, 0.95, 0.12], null], { bulge: 0.004 });
  rim(B.trim, Gs, (L.lens || 0.016) + 0.001, COL.black, MR.plastic);
  return Gs;
}

/** 테일램프 클러스터(뒷면 투영). L = {quad, bars: [[u0,u1,v0,v1]...], reverse: [u0,u1,v0,v1], nu, nv} */
export function tailLamp(B, hit, L, sideSign) {
  const quad = L.quad.map(([x, y]) => [x * sideSign, y]);
  const Gs = project(hit, L.face || 'rear', quad, L.nu || 8, L.nv || 4);
  if (!Gs) return null;
  const rv = L.reverse;
  const inRv = (u, v) => rv && u >= rv[0] && u <= rv[1] && v >= rv[2] && v <= rv[3];
  patch(B.trim, Gs, 0.003, (u, v) => (inRv(u, v) ? [[0.6, 0.6, 0.6], MR.reflector] : [COL.redBack, MR.gloss]));
  for (const [u0, u1, v0, v1] of L.bars || []) sub(B.tail, Gs, u0, u1, v0, v1, 0.008, [1, 1, 1], null, 8, 1);
  patch(B.glass, Gs, L.lens || 0.014, (u, v) => (inRv(u, v) ? [[0.85, 0.85, 0.88, 0.2], null] : [[0.5, 0.02, 0.02, 0.5], null]), { bulge: 0.003 });
  rim(B.trim, Gs, (L.lens || 0.014) + 0.001, COL.black, MR.plastic);
  return Gs;
}

// ---------------------------------------------------------------------------------------------
// 그릴·흡기구
// ---------------------------------------------------------------------------------------------
/** G = {quad (전폭, 대칭), slats, frame: 'chrome'|'black'|null, mesh?: bool, face} */
export function grille(B, hit, g) {
  const Gp = project(hit, g.face || 'front', g.quad, g.nu || 10, g.nv || 4);
  if (!Gp) return;
  patch(B.trim, Gp, 0.003, () => [g.col || COL.gap, g.mr || MR.plastic]);
  const n = g.slats || 0;
  for (let k = 0; k < n; k++) {
    const v = (k + 0.5) / n;
    sub(B.trim, Gp, 0.03, 0.97, v - 0.18 / n, v + 0.18 / n, 0.012, g.slatCol || COL.black, g.slatMR || MR.gloss, 8, 1);
  }
  if (g.mesh) {
    for (let k = 1; k < 12; k++) sub(B.trim, Gp, k / 12 - 0.008, k / 12 + 0.008, 0.05, 0.95, 0.01, COL.black, MR.gloss, 1, 3);
  }
  if (g.frame) {
    const col = g.frame === 'chrome' ? COL.chrome : COL.black;
    const mr = g.frame === 'chrome' ? MR.chrome : MR.gloss;
    const t = g.frameW || 0.06;
    sub(B.trim, Gp, 0, 1, 0, t, 0.01, col, mr, 10, 1);
    sub(B.trim, Gp, 0, 1, 1 - t, 1, 0.01, col, mr, 10, 1);
    sub(B.trim, Gp, 0, t * 0.4, 0, 1, 0.01, col, mr, 1, 4);
    sub(B.trim, Gp, 1 - t * 0.4, 1, 0, 1, 0.01, col, mr, 1, 4);
  }
  return Gp;
}

// ---------------------------------------------------------------------------------------------
// 옆면 디테일: 도어 틈·손잡이·미러
// ---------------------------------------------------------------------------------------------
/** 옆면 폴리라인([z, y]...)을 양쪽에 투영해 틈 선을 그린다. */
export function sideLine(buf, hit, pts, w, col, mr, h = 0, step = 0.03, sides = 'LR') {
  for (const sgn of [1, -1]) {
    if (sides.indexOf(sgn > 0 ? 'L' : 'R') < 0) continue;
    const face = sgn > 0 ? 'left' : 'right';
    const P = [], N = [];
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let i = 0; i < n + (k === pts.length - 2 ? 1 : 0); i++) {
        const q = lerp2(a, b, i / n);
        const hh = castFace(hit, face, q);
        if (hh) { P.push(hh.p); N.push(hh.n); }
      }
    }
    if (P.length >= 2) strip(buf, P, N, w, 0.0015, col, mr, h);
  }
}

export function frontLine(buf, hit, pts, w, col, mr, face = 'front', step = 0.03, off = 0.0015) {
  const P = [], N = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let i = 0; i < n + (k === pts.length - 2 ? 1 : 0); i++) {
      const hh = castFace(hit, face, lerp2(a, b, i / n));
      if (hh) { P.push(hh.p); N.push(hh.n); }
    }
  }
  if (P.length >= 2) strip(buf, P, N, w, off, col, mr);
}

/** 도어 손잡이: [z, y] 위치들, 도장색(paint) 또는 크롬 */
export function handles(B, hit, list, chrome) {
  for (const sgn of [1, -1]) {
    for (const [z, y] of list) {
      const h = castFace(hit, sgn > 0 ? 'left' : 'right', [z, y]);
      if (!h) continue;
      const n = h.n;
      const place = (off) => (p, nn) => {
        alignToNormal(p, nn, n);
        const q = v3.madd(h.p, n, off);
        p[0] += q[0]; p[1] += q[1]; p[2] += q[2];
      };
      // 손잡이 뒤 어두운 홈 + 손잡이
      blob(B.trim, [0, 0, 0], [0.006, 0.024, 0.074], 2.4, 8, 4, COL.gap, MR.plastic, place(0.001));
      blob(chrome ? B.trim : B.paint, [0, 0, 0], [0.011, 0.016, 0.068], 2.6, 10, 4, chrome ? COL.chrome : [0.95, 0.95, 0.95], chrome ? MR.chrome : null, place(0.009));
    }
  }
}

/** 로컬 (x = 법선 방향, y = 위, z = 앞) 좌표를 법선 n 기준 월드로 돌린다(제자리). */
function alignToNormal(p, nn, n) {
  // x축 → n(수평 성분), y축 → 위, z축 → x×y
  let nx = [n[0], 0, n[2]];
  const l = Math.hypot(nx[0], nx[2]) || 1;
  nx = [nx[0] / l, 0, nx[2] / l];
  const ny = [0, 1, 0];
  const nz = v3.cross(nx, ny);
  const fz = nz[2] < 0 ? v3.scale(nz, -1) : nz;   // 앞(+z)을 향하게
  const q = v3.add(v3.add(v3.scale(nx, p[0]), v3.scale(ny, p[1])), v3.scale(fz, p[2]));
  p[0] = q[0]; p[1] = q[1]; p[2] = q[2];
  if (nn) {
    const m = v3.add(v3.add(v3.scale(nx, nn[0]), v3.scale(ny, nn[1])), v3.scale(fz, nn[2]));
    nn[0] = m[0]; nn[1] = m[1]; nn[2] = m[2];
  }
}

/** 사이드미러: 하우징(도장) + 받침(검정) + 거울면 */
export function mirrors(B, hit, m) {
  for (const sgn of [1, -1]) {
    const h = castFace(hit, sgn > 0 ? 'left' : 'right', [m.z, m.y]);
    if (!h) continue;
    const base = h.p;
    const out = sgn;
    const c = [base[0] + out * (m.reach || 0.13), base[1] + (m.up || 0.035), base[2] - 0.02];
    const sx = m.size || [0.1, 0.058, 0.05];
    // 받침(암)
    box(B.trim, [base[0] + out * (m.reach || 0.13) * 0.45, base[1] + 0.0, base[2] - 0.01], [(m.reach || 0.13) * 0.48, 0.016, 0.035], COL.black, MR.plastic);
    // 하우징: 앞이 둥근 상자
    blob(B.paint, c, sx, 2.8, 14, 8, [0.95, 0.95, 0.95], null, (p, n) => {
      if (p[2] < 0) { p[2] *= 0.35; }      // 뒤쪽은 납작(거울면)
    });
    // 거울(뒤를 향함)
    const g = [c[0], c[1], c[2] - sx[2] * 0.36];
    box(B.trim, g, [sx[0] * 0.86, sx[1] * 0.8, 0.004], [0.5, 0.52, 0.55], [1, 0.04]);
    // 아래 검은 받침 띠
    box(B.trim, [c[0], c[1] - sx[1] * 0.82, c[2]], [sx[0] * 0.9, 0.008, sx[2] * 0.7], COL.black, MR.plastic);
  }
}

// ---------------------------------------------------------------------------------------------
// 번호판
// ---------------------------------------------------------------------------------------------
/** 번호판 판(아틀라스 UV) + 검은 프레임. at = {face, x, y, w, h}, uvRect = [u0, v0, u1, v1] */
export function plate(Batlas, Btrim, hit, at, uvRect) {
  const h = at.z !== undefined ? { p: [at.x, at.y, at.z], n: [0, 0, at.face === 'rear' ? -1 : 1] } : castFace(hit, at.face, [at.x, at.y]);
  if (!h) return;
  let n = h.n;
  // 번호판은 수직에 가깝게 세운다(범퍼 곡면의 평균)
  n = v3.norm([n[0] * 0.3, n[1] * 0.4, n[2]]);
  const up = v3.norm(v3.sub([0, 1, 0], v3.scale(n, n[1])));
  const right = v3.norm(v3.cross(up, n));
  const c = v3.madd(h.p, n, 0.012);
  const hw = at.w / 2, hh = at.h / 2;
  // 프레임
  const fb = Btrim.count;
  const fc = v3.madd(h.p, n, 0.006);
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) Btrim.vert(v3.add(v3.madd(fc, right, sx * (hw + 0.012)), v3.scale(up, sy * (hh + 0.012))), n, 0, 0, COL.black, MR.plastic);
  Btrim.quad(fb, fb + 1, fb + 2, fb + 3);
  const [u0, v0, u1, v1] = uvRect;
  const b = Batlas.count;
  const corners = [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]];
  for (const [sx, sy, u, v] of corners) Batlas.vert(v3.add(v3.madd(c, right, sx * hw), v3.scale(up, sy * hh)), n, u, v, [1, 1, 1]);
  Batlas.quad(b, b + 1, b + 2, b + 3);
  // 프레임 테두리 두께
  return { c, n, up, right };
}

/** 측면 데칼(아틀라스): 옆면에 투영한 격자에 UV를 입혀 덮는다. at = {z0, z1, y0, y1}, uv = [u0, v0, u1, v1] */
export function sideDecal(Batlas, hit, at, uv, sides = [1, -1]) {
  for (const sgn of sides) {
    const face = sgn > 0 ? 'left' : 'right';
    // 오른쪽 면은 글자가 앞→뒤로 읽히도록 u를 뒤집는다(+z가 앞)
    const quad = sgn > 0 ? [[at.z1, at.y0], [at.z0, at.y0], [at.z0, at.y1], [at.z1, at.y1]] : [[at.z0, at.y0], [at.z1, at.y0], [at.z1, at.y1], [at.z0, at.y1]];
    const G = project(hit, face, quad, 8, 2);
    if (!G) continue;
    const nv = 2, nu = 8;
    const base = Batlas.count;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = lerp(uv[0], uv[2], i / nu), v = lerp(uv[1], uv[3], j / nv);
      Batlas.vert(v3.madd(G.P[j][i], G.N[j][i], 0.003), G.N[j][i], u, v, [1, 1, 1]);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
      const pa = G.P[j][i], pb = G.P[j][i + 1], pd = G.P[j + 1][i];
      const fn = v3.cross(v3.sub(pb, pa), v3.sub(pd, pa));
      if (v3.dot(fn, G.N[j][i]) > 0) Batlas.quad(a, b, c, d); else Batlas.quad(a, d, c, b);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 와이퍼·배기구
// ---------------------------------------------------------------------------------------------
export function wipers(buf, hit, w) {
  for (const arm of w.arms) {
    const P = [], N = [];
    for (let k = 0; k <= 10; k++) {
      const u = lerp(arm[0][0], arm[1][0], k / 10), v = lerp(arm[0][1], arm[1][1], k / 10);
      const h = w.face === 'front' ? hit.cast([u, v, 30], 2, -1) : hit.cast([u, 30, v], 1, -1);
      if (h) { P.push(h.p); N.push(h.n); }
    }
    if (P.length > 1) strip(buf, P, N, 0.014, 0.006, COL.black, MR.plastic, 0.008);
  }
}

export function exhaust(buf, e) {
  for (const x of e.xs) {
    const a = [x, e.y, e.z + 0.12], b = [x, e.y, e.z - 0.015];
    tube(buf, a, b, e.r, 14, COL.chrome, MR.chrome, false);
    tube(buf, v3.add(b, [0, 0, 0.002]), v3.add(b, [0, 0, 0.1]), e.r * 0.8, 12, COL.gap, MR.plastic, true);
  }
}

// ---------------------------------------------------------------------------------------------
// 간이 실내(창 너머로 보이는 실루엣)
// ---------------------------------------------------------------------------------------------
/** I = {floorY, z0, z1, halfW, dash: {z0, z1, y, x}, seats: [{z, x, w, back, head}], wheel: {x, y, z, r}, beltY, shelf?:{z0,z1,y}} */
export function interior(buf, I) {
  const C = COL.seat, dark = [0.022, 0.022, 0.024];
  // 바닥
  box(buf, [0, I.floorY, (I.z0 + I.z1) / 2], [I.halfW, 0.01, (I.z1 - I.z0) / 2], dark, MR.fabric);
  // 문 안쪽 판(벨트 아래)
  for (const s of [1, -1]) {
    const b0 = buf.count;
    const x = s * I.halfW;
    const n = [-s, 0, 0];
    buf.vert([x, I.floorY, I.z0], n, 0, 0, dark, MR.fabric);
    buf.vert([x, I.floorY, I.z1], n, 1, 0, dark, MR.fabric);
    buf.vert([x, I.beltY, I.z1], n, 1, 1, [0.04, 0.04, 0.042], MR.plastic);
    buf.vert([x, I.beltY, I.z0], n, 0, 1, [0.04, 0.04, 0.042], MR.plastic);
    if (s > 0) buf.quad(b0, b0 + 1, b0 + 2, b0 + 3); else buf.quad(b0, b0 + 3, b0 + 2, b0 + 1);
  }
  // 대시보드
  const D = I.dash;
  if (D) {
    blob(buf, [0, D.y - 0.06, (D.z0 + D.z1) / 2], [I.halfW * 0.98, 0.1, (D.z1 - D.z0) / 2], 3.2, 12, 4, [0.02, 0.02, 0.022], MR.plastic);
    if (I.wheel) {
      const w = I.wheel;
      // 스티어링 휠: 기울어진 링(관 조각들)
      const seg = 14;
      const tilt = 0.45;
      let prev = null;
      for (let k = 0; k <= seg; k++) {
        const t = (k / seg) * Math.PI * 2;
        const lx = Math.cos(t) * w.r, ly = Math.sin(t) * w.r;
        const p = [w.x + lx, w.y + ly * Math.cos(tilt), w.z - ly * Math.sin(tilt)];
        if (prev) tube(buf, prev, p, 0.014, 5, [0.02, 0.02, 0.022], MR.plastic, false);
        prev = p;
      }
      tube(buf, [w.x, w.y, w.z], [w.x, w.y - 0.06, w.z + 0.25], 0.025, 6, [0.02, 0.02, 0.022], MR.plastic, false);
      blob(buf, [w.x, w.y, w.z], [0.06, 0.05, 0.03], 2.5, 8, 4, [0.025, 0.025, 0.027], MR.plastic);
    }
  }
  // 좌석
  for (const s of I.seats) {
    const xs = s.xs || [s.x, -s.x];
    for (const x of xs) {
      const w = s.w;
      if (I.boxSeats) {
        box(buf, [x, I.floorY + 0.22, s.z], [w / 2, 0.06, 0.22], C, MR.fabric);
        box(buf, [x, I.floorY + 0.22 + s.back / 2, s.z - 0.24], [w / 2, s.back / 2, 0.05], C, MR.fabric);
        continue;
      }
      blob(buf, [x, I.floorY + 0.24, s.z], [w / 2, 0.07, 0.25], 3, 8, 3, C, MR.fabric);
      // 등받이(뒤로 기울임)
      blob(buf, [x, I.floorY + 0.24 + s.back / 2, s.z - 0.26], [w / 2, s.back / 2, 0.07], 3, 8, 4, C, MR.fabric, (p, n) => {
        const k = 0.28; const y = p[1]; p[2] -= y * k; n[2] += n[1] * k * 0.3;
      });
      if (s.head) blob(buf, [x, I.floorY + 0.24 + s.back + 0.07, s.z - 0.26 - s.back * 0.2 - 0.02], [w * 0.26, 0.075, 0.055], 3, 8, 4, C, MR.fabric);
    }
  }
  if (I.shelf) box(buf, [0, I.shelf.y, (I.shelf.z0 + I.shelf.z1) / 2], [I.halfW, 0.012, (I.shelf.z1 - I.shelf.z0) / 2], dark, MR.fabric);
  if (I.wall) box(buf, [0, (I.floorY + I.wall.y) / 2, I.wall.z], [I.halfW, (I.wall.y - I.floorY) / 2, 0.01], dark, MR.fabric);
}
