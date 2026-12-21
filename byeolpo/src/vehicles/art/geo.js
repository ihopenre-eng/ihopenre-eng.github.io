// 별포 BYEOLPO — vehicles/art/geo.js
// 차량 모델러용 지오메트리 버퍼: 재질 버킷마다 정점(위치·법선·UV·색·금속/거칠기)을 모아 BufferGeometry 하나로 만든다.
// 격자 곡면(로프트)은 사각형마다 버킷을 골라 보내고, 법선은 버킷 안에서만 면적 가중 평균한다(재질 경계 = 각진 경계).
// THREE 의존은 toGeometry() 뿐이라 노드 테스트에서도 그대로 쓸 수 있다.

import { BufferGeometry, Float32BufferAttribute, Uint16BufferAttribute, Uint32BufferAttribute } from 'three';

/** 선형 RGB(0..1) 색 상수. 정점색은 three r152+ 에서 선형으로 해석된다. */
export function srgb(hex) {
  const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return [f((hex >> 16) & 255), f((hex >> 8) & 255), f(hex & 255)];
}

export class Buf {
  /** @param {{alpha?: boolean, mr?: boolean}} [o] alpha: 색이 RGBA, mr: 정점별 금속도·거칠기(aMR) */
  constructor(o = {}) {
    this.alpha = !!o.alpha;
    this.hasMR = !!o.mr;
    this.p = []; this.n = []; this.t = []; this.c = []; this.m = []; this.i = [];
  }
  get count() { return this.p.length / 3; }
  /**
   * @param {number[]} p @param {number[]} n @param {number} u @param {number} v
   * @param {number[]} c [r,g,b(,a)] 선형 @param {number[]} [mr] [metal, rough]
   */
  vert(p, n, u, v, c, mr) {
    this.p.push(p[0], p[1], p[2]);
    this.n.push(n[0], n[1], n[2]);
    this.t.push(u, v);
    if (this.alpha) this.c.push(c[0], c[1], c[2], c.length > 3 ? c[3] : 1);
    else this.c.push(c[0], c[1], c[2]);
    if (this.hasMR) this.m.push(mr ? mr[0] : 0, mr ? mr[1] : 0.6);
    return this.count - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  /** 다른 버퍼를 (선택적 변환과 함께) 덧붙인다. xf: (p, n) => void 제자리 변환 */
  append(o, xf) {
    const base = this.count, nv = o.count;
    const p = [0, 0, 0], n = [0, 0, 0];
    for (let k = 0; k < nv; k++) {
      p[0] = o.p[k * 3]; p[1] = o.p[k * 3 + 1]; p[2] = o.p[k * 3 + 2];
      n[0] = o.n[k * 3]; n[1] = o.n[k * 3 + 1]; n[2] = o.n[k * 3 + 2];
      if (xf) xf(p, n);
      const cs = o.alpha ? 4 : 3;
      const col = o.c.slice(k * cs, k * cs + cs);
      this.vert(p, n, o.t[k * 2], o.t[k * 2 + 1], col, o.hasMR ? [o.m[k * 2], o.m[k * 2 + 1]] : null);
    }
    for (let k = 0; k < o.i.length; k++) this.i.push(o.i[k] + base);
  }
  /** 삼각형 수 */
  get tris() { return this.i.length / 3; }
  /** @returns {BufferGeometry|null} */
  toGeometry() {
    if (!this.i.length) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.t, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.c, this.alpha ? 4 : 3));
    if (this.hasMR) g.setAttribute('aMR', new Float32BufferAttribute(this.m, 2));
    g.setIndex(this.count > 65535 ? new Uint32BufferAttribute(this.i, 1) : new Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ---------------------------------------------------------------------------------------------
// 작은 벡터 도우미 (배열 [x,y,z])
// ---------------------------------------------------------------------------------------------
export const v3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  madd: (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * 격자 곡면을 버킷으로 내보낸다.
 * @param {number[][][]} P  P[r][c] = [x,y,z]  (r: 행, c: 열)
 * @param {{closedC?: boolean, route: (r:number, c:number) => (null|{buf: Buf, col: number[], mr?: number[], key?: number}),
 *          uv?: (r:number, c:number) => [number, number], flip?: boolean, colorAt?: (r:number, c:number, col:number[]) => number[]}} o
 *   route(r, c): 사각형 (r,c)-(r+1,c+1)의 버킷과 색. null이면 버린다. key가 다르면 같은 격자점이라도 정점을 따로 만든다(색 경계).
 *   colorAt: 정점별 색 보정(AO 등). 기본은 route가 준 색 그대로.
 * 법선은 버킷별로 그 버킷에 들어간 면만으로 계산한다.
 */
export function emitGrid(P, o) {
  const R = P.length, C = P[0].length;
  const cq = o.closedC ? C : C - 1;
  /** @type {Map<Buf, {map: Map<number, number>, verts: {r:number, c:number, col:number[], mr?:number[]}[], idx: number[]}>} */
  const chunks = new Map();
  for (let r = 0; r < R - 1; r++) {
    for (let c = 0; c < cq; c++) {
      const q = o.route(r, c);
      if (!q) continue;
      let ch = chunks.get(q.buf);
      if (!ch) { ch = { map: new Map(), verts: [], idx: [] }; chunks.set(q.buf, ch); }
      const c1 = (c + 1) % C;
      const corners = [[r, c], [r, c1], [r + 1, c1], [r + 1, c]];
      const ids = corners.map(([rr, cc]) => {
        const key = (rr * C + cc) * 16 + (q.key || 0);
        let id = ch.map.get(key);
        if (id === undefined) {
          id = ch.verts.length;
          ch.verts.push({ r: rr, c: cc, col: o.colorAt ? o.colorAt(rr, cc, q.col) : q.col, mr: q.mr });
          ch.map.set(key, id);
        }
        return id;
      });
      // (r,c) → (r,c+1) → (r+1,c+1): 행 = 길이 방향, 열 = 둘레 방향
      if (o.flip) ch.idx.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]);
      else ch.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
    }
  }
  for (const [buf, ch] of chunks) {
    const nv = ch.verts.length;
    const nrm = new Float64Array(nv * 3);
    const pos = ch.verts.map((v) => P[v.r][v.c]);
    for (let k = 0; k < ch.idx.length; k += 3) {
      const a = ch.idx[k], b = ch.idx[k + 1], c = ch.idx[k + 2];
      const n = v3.cross(v3.sub(pos[b], pos[a]), v3.sub(pos[c], pos[a]));
      for (const id of [a, b, c]) { nrm[id * 3] += n[0]; nrm[id * 3 + 1] += n[1]; nrm[id * 3 + 2] += n[2]; }
    }
    const base = buf.count;
    for (let k = 0; k < nv; k++) {
      const v = ch.verts[k];
      let n = [nrm[k * 3], nrm[k * 3 + 1], nrm[k * 3 + 2]];
      const l = Math.hypot(n[0], n[1], n[2]);
      n = l > 1e-12 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 1, 0];
      const uv = o.uv ? o.uv(v.r, v.c) : [v.c, v.r];
      buf.vert(pos[k], n, uv[0], uv[1], v.col, v.mr);
    }
    for (const id of ch.idx) buf.i.push(base + id);
  }
}

/**
 * 회전체(축 = 로컬 X). prof: [[r, x], ...] (반지름, 축 위치) 순서대로, seg: 둘레 분할.
 * 법선은 프로파일 방향의 수직(부드러움). out(p, n, a): 버퍼에 넣기 전 변환. colorFn(i) → [col, mr]
 */
export function lathe(buf, prof, seg, colorFn, o = {}) {
  const a0 = o.a0 || 0, a1 = o.a1 === undefined ? Math.PI * 2 : o.a1;
  const full = o.a1 === undefined;
  const nSeg = seg;
  const rows = prof.length;
  // 프로파일 법선(2D): 이웃 점의 차분을 90° 돌린 것
  const pn = prof.map((p, i) => {
    const a = prof[Math.max(0, i - 1)], b = prof[Math.min(rows - 1, i + 1)];
    let dr = b[0] - a[0], dx = b[1] - a[1];
    const l = Math.hypot(dr, dx) || 1;
    dr /= l; dx /= l;
    // 진행 방향 (dr, dx) → 바깥 법선 (dx, -dr) 가 반지름 바깥을 향하도록 o.sign으로 조절
    const s = o.sign || 1;
    return [dx * s, -dr * s];
  });
  const base = buf.count;
  const cols = full ? nSeg : nSeg + 1;
  for (let i = 0; i < rows; i++) {
    const [col, mr] = colorFn ? colorFn(i) : [[0.5, 0.5, 0.5], null];
    for (let j = 0; j < cols; j++) {
      const a = a0 + (a1 - a0) * (j / nSeg);
      const ca = Math.cos(a), sa = Math.sin(a);
      const r = prof[i][0], x = prof[i][1];
      const p = [x, r * ca, r * sa];
      const n = [pn[i][1], pn[i][0] * ca, pn[i][0] * sa];
      buf.vert(p, n, j / nSeg, i / (rows - 1), col, mr);
    }
  }
  for (let i = 0; i < rows - 1; i++) {
    if (o.skipRow && o.skipRow(i)) continue;
    for (let j = 0; j < nSeg; j++) {
      const j1 = full ? (j + 1) % nSeg : j + 1;
      const a = base + i * cols + j, b = base + i * cols + j1, c = base + (i + 1) * cols + j1, d = base + (i + 1) * cols + j;
      if (o.flip) buf.quad(a, d, c, b); else buf.quad(a, b, c, d);
    }
  }
}

/**
 * 초타원체(superellipsoid) 덩어리: 중심 c, 반경 r=[rx,ry,rz], 지수 e(2 = 타원, 클수록 상자), 분할 (nu, nv).
 * xf(p, n): 변환(회전·전단 등). 반환: 없음(버퍼에 추가).
 */
export function blob(buf, c, r, e, nu, nv, col, mr, xf) {
  const ex = 2 / e;
  const sgnpow = (v, k) => Math.sign(v) * Math.pow(Math.abs(v), k);
  const base = buf.count;
  for (let i = 0; i <= nv; i++) {
    const phi = -Math.PI / 2 + Math.PI * (i / nv);
    for (let j = 0; j <= nu; j++) {
      const th = -Math.PI + 2 * Math.PI * (j / nu);
      const cp = Math.cos(phi), sp = Math.sin(phi), ct = Math.cos(th), st = Math.sin(th);
      const x = r[0] * sgnpow(cp, ex) * sgnpow(ct, ex);
      const y = r[1] * sgnpow(sp, ex);
      const z = r[2] * sgnpow(cp, ex) * sgnpow(st, ex);
      // 법선: 음함수 기울기 (|x/rx|^e + |z/rz|^e)^(..) 근사 — 지수 e 의 초타원 법선
      const ex2 = 2 - ex;
      let n = [sgnpow(cp, ex2) * sgnpow(ct, ex2) / r[0], sgnpow(sp, ex2) / r[1], sgnpow(cp, ex2) * sgnpow(st, ex2) / r[2]];
      n = v3.norm(n);
      const p = [x, y, z];
      if (xf) xf(p, n);
      buf.vert([p[0] + c[0], p[1] + c[1], p[2] + c[2]], n, j / nu, i / nv, col, mr);
    }
  }
  for (let i = 0; i < nv; i++) {
    for (let j = 0; j < nu; j++) {
      const a = base + i * (nu + 1) + j, b = a + 1, d = a + nu + 1, cc = d + 1;
      buf.quad(a, d, cc, b);
    }
  }
}

/** 축 정렬 상자(면별 평면 법선). c 중심, s 반치수. */
export function box(buf, c, s, col, mr, xf) {
  const F = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  for (const [n, u, v] of F) {
    const base = buf.count;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [
        n[0] * s[0] + u[0] * su * s[0] + v[0] * sv * s[0],
        n[1] * s[1] + u[1] * su * s[1] + v[1] * sv * s[1],
        n[2] * s[2] + u[2] * su * s[2] + v[2] * sv * s[2],
      ];
      const nn = n.slice();
      if (xf) xf(p, nn);
      buf.vert([p[0] + c[0], p[1] + c[1], p[2] + c[2]], nn, (su + 1) / 2, (sv + 1) / 2, col, mr);
    }
    // u × v = n 이 되도록 정한 축이라 (0,1,2,3) 반시계
    buf.quad(base, base + 1, base + 2, base + 3);
  }
}

/** 회전 행렬(오일러 YXZ 아님, 단순 Y→X 순) 변환 함수 생성: 위치·법선 모두 회전 후 이동. */
export function makeXf(o = {}) {
  const ry = o.ry || 0, rx = o.rx || 0, rz = o.rz || 0;
  const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx), cz = Math.cos(rz), sz = Math.sin(rz);
  const t = o.t || [0, 0, 0];
  const sc = o.s || [1, 1, 1];
  const rot = (v) => {
    // Z → X → Y
    let x = v[0], y = v[1], z = v[2];
    let x1 = x * cz - y * sz, y1 = x * sz + y * cz; x = x1; y = y1;
    let y2 = y * cx - z * sx, z2 = y * sx + z * cx; y = y2; z = z2;
    let x3 = x * cy + z * sy, z3 = -x * sy + z * cy; x = x3; z = z3;
    return [x, y, z];
  };
  return (p, n) => {
    const q = rot([p[0] * sc[0], p[1] * sc[1], p[2] * sc[2]]);
    p[0] = q[0] + t[0]; p[1] = q[1] + t[1]; p[2] = q[2] + t[2];
    if (n) {
      const m = v3.norm(rot([n[0] / sc[0], n[1] / sc[1], n[2] / sc[2]]));
      n[0] = m[0]; n[1] = m[1]; n[2] = m[2];
    }
  };
}

/**
 * 표면 위 띠(스트립): 중심선 점 pts[i]와 그 점의 표면 법선 nrm[i]로, 폭 w의 얇은 띠를 법선 방향 off 만큼 띄워 만든다.
 * 단면이 납작한 띠라서 틈·몰딩·와이퍼 같은 선형 디테일에 쓴다. h > 0 이면 높이가 있는 몰딩(윗면 + 옆면 2개).
 */
export function strip(buf, pts, nrm, w, off, col, mr, h = 0) {
  const n = pts.length;
  if (n < 2) return;
  const L = [], Rr = [], N = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const t = v3.norm(v3.sub(b, a));
    const nn = v3.norm(nrm[i]);
    const side = v3.norm(v3.cross(nn, t));
    const c = v3.madd(pts[i], nn, off + h);
    L.push(v3.madd(c, side, w / 2)); Rr.push(v3.madd(c, side, -w / 2)); N.push(nn);
  }
  const base = buf.count;
  for (let i = 0; i < n; i++) { buf.vert(L[i], N[i], 0, i, col, mr); buf.vert(Rr[i], N[i], 1, i, col, mr); }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 2, b = a + 1, c = a + 3, d = a + 2;
    // 법선 쪽에서 보았을 때 반시계가 되도록: 면 법선 = (R-L) × (다음-현재)
    const fn = v3.cross(v3.sub(Rr[i], L[i]), v3.sub(L[i + 1], L[i]));
    if (v3.dot(fn, N[i]) > 0) buf.quad(a, b, c, d); else buf.quad(a, d, c, b);
  }
  if (h > 0) {
    // 옆면 두 장(바깥으로 기울어진 몰딩 벽)
    for (const sgn of [1, -1]) {
      const top = sgn > 0 ? L : Rr;
      const b2 = buf.count;
      for (let i = 0; i < n; i++) {
        const bot = v3.madd(top[i], N[i], -h);
        const sideN = v3.norm(v3.sub(top[i], sgn > 0 ? Rr[i] : L[i]));
        buf.vert(top[i], sideN, 0, i, col, mr);
        buf.vert(bot, sideN, 1, i, col, mr);
      }
      for (let i = 0; i < n - 1; i++) {
        const a = b2 + i * 2, b = a + 1, c = a + 3, d = a + 2;
        const fn = v3.cross(v3.sub(buf.p.slice(b * 3, b * 3 + 3), buf.p.slice(a * 3, a * 3 + 3)), v3.sub(buf.p.slice(d * 3, d * 3 + 3), buf.p.slice(a * 3, a * 3 + 3)));
        const sn = [buf.n[a * 3], buf.n[a * 3 + 1], buf.n[a * 3 + 2]];
        if (v3.dot(fn, sn) > 0) buf.quad(a, b, c, d); else buf.quad(a, d, c, b);
      }
    }
  }
}

/** 원기둥(축 = 두 점 a→b), 반경 r, 분할 seg, 끝 뚜껑 포함 여부. */
export function tube(buf, a, b, r, seg, col, mr, caps = true, r2) {
  const ax = v3.norm(v3.sub(b, a));
  const ref = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = v3.norm(v3.cross(ax, ref)), w = v3.cross(ax, u);
  const rb = r2 === undefined ? r : r2;
  const base = buf.count;
  for (let j = 0; j <= seg; j++) {
    const t = (j / seg) * Math.PI * 2;
    const d = v3.add(v3.scale(u, Math.cos(t)), v3.scale(w, Math.sin(t)));
    buf.vert(v3.madd(a, d, r), d, j / seg, 0, col, mr);
    buf.vert(v3.madd(b, d, rb), d, j / seg, 1, col, mr);
  }
  for (let j = 0; j < seg; j++) {
    const i0 = base + j * 2;
    buf.quad(i0, i0 + 2, i0 + 3, i0 + 1);
  }
  if (caps) {
    for (const [p, s, rr] of [[a, -1, r], [b, 1, rb]]) {
      const n = v3.scale(ax, s);
      const c0 = buf.vert(p, n, 0.5, 0.5, col, mr);
      const b0 = buf.count;
      for (let j = 0; j < seg; j++) {
        const t = (j / seg) * Math.PI * 2;
        const d = v3.add(v3.scale(u, Math.cos(t)), v3.scale(w, Math.sin(t)));
        buf.vert(v3.madd(p, d, rr), n, 0, 0, col, mr);
      }
      for (let j = 0; j < seg; j++) {
        const j1 = (j + 1) % seg;
        if (s > 0) buf.tri(c0, b0 + j, b0 + j1); else buf.tri(c0, b0 + j1, b0 + j);
      }
    }
  }
}
