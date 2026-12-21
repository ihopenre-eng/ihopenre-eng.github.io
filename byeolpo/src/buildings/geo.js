// 별포 BYEOLPO — buildings/geo.js
// 타일 단위 지오메트리 작성기: 건물 부품(사각형·상자·원통·원판)을 변환 행렬과 함께 형식 배열에 바로 쓴다.
// 부품마다 BufferGeometry 를 만들고 병합하는 대신 정점 속성(모드·파라미터)을 같이 적어
// 타일의 모든 건물을 재질 하나·메시 하나로 그린다. 변환은 강체(회전 + 이동)만 쓴다(법선 = 회전부).

import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();

export class GeoWriter {
  /**
   * @param {Array<[string, number]>} layout 속성 이름과 성분 수. 'position'·'normal'·'uv' 외에는 상수 속성(set 으로 지정)
   * @param {number} [cap] 처음 정점 용량
   */
  constructor(layout, cap = 2048) {
    this.layout = layout;
    this.cap = cap;
    this.count = 0;
    /** @type {Record<string, Float32Array>} */
    this.arr = {};
    /** @type {Record<string, Float32Array>} */
    this.cur = {};
    this.consts = [];
    for (const [k, s] of layout) {
      this.arr[k] = new Float32Array(cap * s);
      if (k !== 'position' && k !== 'normal' && k !== 'uv') {
        this.cur[k] = new Float32Array(s);
        this.consts.push([k, s]);
      }
    }
    this.hasNormal = !!this.arr.normal;
    this.hasUv = !!this.arr.uv;
    // 삼각형 목록 두 개: 그림자를 드리우는 것(cast) / 안 드리우는 것. toGeometry 에서 cast 를 앞에 둔다
    this.cast = true;
    this.lists = [{ index: new Uint32Array(cap * 2), count: 0 }, { index: new Uint32Array(cap), count: 0 }];
    this.m = new THREE.Matrix4();
    this.nm = new THREE.Matrix3();
    // 경계 상자는 쓰면서 갱신한다(toGeometry 에서 위치를 다시 훑지 않는다)
    this.min = new THREE.Vector3(Infinity, Infinity, Infinity);
    this.max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  }

  /** 다음 정점들에 쓸 상수 속성 값 */
  set(name, a = 0, b = 0, c = 0, d = 0) {
    const v = this.cur[name];
    v[0] = a;
    if (v.length > 1) v[1] = b;
    if (v.length > 2) v[2] = c;
    if (v.length > 3) v[3] = d;
    return this;
  }

  /** 현재 변환(강체). 법선 행렬도 갱신한다. */
  setMatrix(m) {
    this.m.copy(m);
    this.nm.setFromMatrix4(m);
    return this;
  }

  grow(nv, ni) {
    if (this.count + nv > this.cap) {
      let cap = this.cap;
      while (this.count + nv > cap) cap *= 2;
      for (const [k, s] of this.layout) {
        const a = new Float32Array(cap * s);
        a.set(this.arr[k].subarray(0, this.count * s));
        this.arr[k] = a;
      }
      this.cap = cap;
    }
    const L = this.lists[this.cast ? 0 : 1];
    if (L.count + ni > L.index.length) {
      let c = L.index.length;
      while (L.count + ni > c) c *= 2;
      const a = new Uint32Array(c);
      a.set(L.index.subarray(0, L.count));
      L.index = a;
    }
  }

  /** 정점 하나(로컬 좌표·법선 → 현재 변환). 반환: 정점 번호 */
  vert(x, y, z, nx, ny, nz, u = 0, w = 0) {
    const i = this.count++;
    _v.set(x, y, z).applyMatrix4(this.m);
    this.min.min(_v);
    this.max.max(_v);
    const P = this.arr.position;
    P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z;
    if (this.hasNormal) {
      _n.set(nx, ny, nz).applyMatrix3(this.nm);
      const N = this.arr.normal;
      N[i * 3] = _n.x; N[i * 3 + 1] = _n.y; N[i * 3 + 2] = _n.z;
    }
    if (this.hasUv) { const U = this.arr.uv; U[i * 2] = u; U[i * 2 + 1] = w; }
    for (let k = 0; k < this.consts.length; k++) {
      const [name, s] = this.consts[k];
      const dst = this.arr[name], src = this.cur[name];
      for (let j = 0; j < s; j++) dst[i * s + j] = src[j];
    }
    return i;
  }

  tri(a, b, c) {
    const L = this.lists[this.cast ? 0 : 1];
    const I = L.index;
    I[L.count++] = a; I[L.count++] = b; I[L.count++] = c;
  }

  /**
   * 사각형: 중심 (cx, cy, cz)에서 가로축 U·세로축 V(단위 벡터, 로컬) 방향으로 w × h. 법선 = U × V.
   * uv: [u0, v0, u1, v1] (왼쪽 아래 → 오른쪽 위)
   */
  quadAxes(cx, cy, cz, ux, uy, uz, vx, vy, vz, w, h, uv) {
    this.grow(4, 6);
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const hw = w / 2, hh = h / 2;
    const u0 = uv ? uv[0] : 0, v0 = uv ? uv[1] : 0, u1 = uv ? uv[2] : 1, v1 = uv ? uv[3] : 1;
    const a = this.vert(cx - ux * hw - vx * hh, cy - uy * hw - vy * hh, cz - uz * hw - vz * hh, nx, ny, nz, u0, v0);
    const b = this.vert(cx + ux * hw - vx * hh, cy + uy * hw - vy * hh, cz + uz * hw - vz * hh, nx, ny, nz, u1, v0);
    const c = this.vert(cx + ux * hw + vx * hh, cy + uy * hw + vy * hh, cz + uz * hw + vz * hh, nx, ny, nz, u1, v1);
    const d = this.vert(cx - ux * hw + vx * hh, cy - uy * hw + vy * hh, cz - uz * hw + vz * hh, nx, ny, nz, u0, v1);
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** +Z 를 보는 사각형(PlaneGeometry 와 같은 방향) */
  plane(cx, cy, cz, w, h, uv) {
    this.quadAxes(cx, cy, cz, 1, 0, 0, 0, 1, 0, w, h, uv);
  }

  /** 중심 원점 상자. faces: 비트 마스크 1 +X, 2 −X, 4 +Y, 8 −Y, 16 +Z, 32 −Z (기본 전부) */
  box(cx, cy, cz, w, h, d, faces = 63) {
    const hw = w / 2, hh = h / 2, hd = d / 2;
    if (faces & 1) this.quadAxes(cx + hw, cy, cz, 0, 0, -1, 0, 1, 0, d, h);
    if (faces & 2) this.quadAxes(cx - hw, cy, cz, 0, 0, 1, 0, 1, 0, d, h);
    if (faces & 4) this.quadAxes(cx, cy + hh, cz, 1, 0, 0, 0, 0, -1, w, d);
    if (faces & 8) this.quadAxes(cx, cy - hh, cz, 1, 0, 0, 0, 0, 1, w, d);
    if (faces & 16) this.quadAxes(cx, cy, cz + hd, 1, 0, 0, 0, 1, 0, w, h);
    if (faces & 32) this.quadAxes(cx, cy, cz - hd, -1, 0, 0, 0, 1, 0, w, h);
  }

  /** Y축 원통(중심 원점). caps: 1 위, 2 아래 */
  cylinder(cx, cy, cz, rTop, rBot, h, seg, caps = 3) {
    this.grow(seg * 4 + 2 + (caps ? seg * 2 + 2 : 0), seg * 12);
    const hh = h / 2;
    const slope = (rBot - rTop) / h;
    const base = this.count;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      const s = Math.sin(t), c = Math.cos(t);
      const nl = Math.hypot(1, slope);
      this.vert(cx + rTop * s, cy + hh, cz + rTop * c, s / nl, slope / nl, c / nl, i / seg, 1);
      this.vert(cx + rBot * s, cy - hh, cz + rBot * c, s / nl, slope / nl, c / nl, i / seg, 0);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      this.tri(a, b, d);
      this.tri(a, d, c);
    }
    for (const [cap, y, r, ny] of [[1, hh, rTop, 1], [2, -hh, rBot, -1]]) {
      if (!(caps & cap) || r <= 0) continue;
      const ctr = this.vert(cx, cy + y, cz, 0, ny, 0, 0.5, 0.5);
      const first = this.count;
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        this.vert(cx + r * Math.sin(t), cy + y, cz + r * Math.cos(t), 0, ny, 0, 0.5 + Math.sin(t) * 0.5, 0.5 + Math.cos(t) * 0.5);
      }
      for (let i = 0; i < seg; i++) {
        if (ny > 0) this.tri(ctr, first + i, first + i + 1);
        else this.tri(ctr, first + i + 1, first + i);
      }
    }
  }

  /** +Z 를 보는 원판 */
  disc(cx, cy, cz, r, seg) {
    this.grow(seg + 2, seg * 3);
    const ctr = this.vert(cx, cy, cz, 0, 0, 1, 0.5, 0.5);
    const first = this.count;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      this.vert(cx + r * Math.cos(t), cy + r * Math.sin(t), cz, 0, 0, 1, 0.5 + Math.cos(t) * 0.5, 0.5 + Math.sin(t) * 0.5);
    }
    for (let i = 0; i < seg; i++) this.tri(ctr, first + i, first + i + 1);
  }

  /** @returns {THREE.BufferGeometry|null} 비었으면 null. userData.castCount = 앞쪽 그림자 삼각형의 인덱스 수 */
  toGeometry() {
    const [A, B] = this.lists;
    const n = A.count + B.count;
    if (this.count === 0 || n === 0) return null;
    const g = new THREE.BufferGeometry();
    // 거의 찬 배열은 복사하지 않고 뷰로 넘긴다(큰 타일의 복사 시간), 많이 빈 배열은 잘라 메모리를 줄인다
    const view = this.count >= this.cap * 0.75;
    for (const [k, s] of this.layout) {
      const a = this.arr[k];
      g.setAttribute(k, new THREE.BufferAttribute(view ? a.subarray(0, this.count * s) : a.slice(0, this.count * s), s));
    }
    const idx = this.count < 65536 ? new Uint16Array(n) : new Uint32Array(n);
    idx.set(A.index.subarray(0, A.count));
    idx.set(B.index.subarray(0, B.count), A.count);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.userData.castCount = A.count;
    g.boundingBox = new THREE.Box3(this.min.clone(), this.max.clone());
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());   // 상자 외접구(보수적)
    return g;
  }
}
