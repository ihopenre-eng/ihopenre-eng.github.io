// 별포 BYEOLPO — world/ground/gutil.js
// 노면 시스템 전용 작은 도구: 시드 난수, 캔버스 텍스처, 높이 → 노멀, 정점 배치(배치 하나 = 드로우콜 하나).
// buildings/kit.js 의 같은 이름 헬퍼를 복사해 왔다(건물 키트가 바뀌어도 노면 텍스처가 그대로이게).

import * as THREE from 'three';

/** kit.js 와 같은 mulberry32 계열 난수(같은 시드 → 같은 아스팔트 텍스처). */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a0, b0) => a0 + (b0 - a0) * next(),
    int: (a0, b0) => Math.floor(a0 + (b0 - a0 + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
  };
}

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function tex(c, { srgb = true, repeat = false, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

/** 높이(회색조) 캔버스 → 탄젠트 공간 노멀맵 캔버스. */
export function heightToNormal(src, strength = 2) {
  const w = src.width, h = src.height;
  const s = src.getContext('2d').getImageData(0, 0, w, h).data;
  const out = canvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const H = (x, y) => s[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      img.data[i] = (-dx / len * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy / len * 0.5 + 0.5) * 255;
      img.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/**
 * 여러 지오메트리를 정점 속성 하나짜리 메시로 모은다(색·재질 값은 정점마다).
 * `extra`는 정점마다 붙는 사용자 속성(이름, 성분 수). 지오메트리는 이미 월드(타일 루트) 좌표여야 하고,
 * add() 가 끝나면 버려진다.
 */
export class Batch {
  /** @param {{uv?: boolean, color?: boolean, extra?: [string, number]}} opts */
  constructor({ uv = false, color = true, extra = null } = {}) {
    this.useUv = uv;
    this.useColor = color;
    this.extra = extra;
    this.pos = []; this.nrm = []; this.uv = []; this.col = []; this.ext = []; this.idx = [];
    this.count = 0;
  }

  /**
   * @param {THREE.BufferGeometry} geo
   * @param {THREE.Color|null} color 정점색(선형)
   * @param {number[]|null} extra 정점마다 같은 값
   */
  add(geo, color = null, extra = null) {
    const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
    const base = this.count;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      if (n) this.nrm.push(n.getX(i), n.getY(i), n.getZ(i)); else this.nrm.push(0, 1, 0);
      if (this.useUv) { if (uv) this.uv.push(uv.getX(i), uv.getY(i)); else this.uv.push(0.5, 0.5); }
      if (this.useColor) { if (color) this.col.push(color.r, color.g, color.b); else this.col.push(1, 1, 1); }
      if (this.extra) for (let k = 0; k < this.extra[1]; k++) this.ext.push(extra ? extra[k] : 0);
    }
    if (geo.index) {
      const ix = geo.index;
      for (let i = 0; i < ix.count; i++) this.idx.push(base + ix.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
    this.count += p.count;
    geo.dispose();
  }

  get empty() { return this.count === 0; }

  /** @returns {THREE.BufferGeometry|null} */
  build() {
    if (this.count === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    if (this.useUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.useColor) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.extra) g.setAttribute(this.extra[0], new THREE.Float32BufferAttribute(this.ext, this.extra[1]));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    this.pos = this.nrm = this.uv = this.col = this.ext = this.idx = null;
    return g;
  }
}
