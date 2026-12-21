// 별포 BYEOLPO — buildings/kit.js
// 한국 골목 상가 건물 생성 키트. showcase/yetgol.js 에서 검증한 생성기를 엔진용으로 옮겼다.
//
// 배칭 구조(성능 A): 한 타일의 건물 전부가 재질 두 개 = 메시 두 개다.
//  - 외피(shell): 파사드·측벽·옥상·소품·간판·셔터. 정점 속성 aMode 로 나뉘고(shaders.js), 파사드는
//    벽 견본 텍스처 배열 + 절차적 창호(예전 캔버스 파사드와 같은 규칙)라 건물마다 텍스처를 만들지 않는다.
//    간판·입간판·창 글자는 아틀라스 한 장, 밤 밝기·깜빡임은 유니폼(uCityLights, uBldTime) + 정점 속성.
//  - 유리 실내(glass): 방 좌표계를 정점 속성으로 넘겨 모든 상점 유리를 한 번에 그린다. 상호별 텍스처는 배열.
//  공유 텍스처는 createAssets() 가 한 번 만든다(quality.textureScale 반영). 타일 지오메트리만 타일과 함께 해제된다.
//
// 결정성: makeBuilding 은 필지 rr 를 예전과 같은 순서로 소비한다(같은 시드 → 같은 상점·간판·소품 배치).
// 모든 상호·간판 문구는 가상이다.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GeoWriter } from './geo.js';
import { MODE } from './shaders.js';

const PX = 28;                    // 예전 파사드 텍스처 해상도(px/m). 셰이더의 '1 px' 단위
export const GROUND_FLOOR = 3.9;
export const FLOOR_H = 3.0;

function rng(seed) {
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
const R = rng(1);

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function tex(c, { srgb = true, repeat = false, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}
/** 높이(회색조) 캔버스 → 탄젠트 공간 노멀맵 캔버스. */
function heightToNormal(src, strength = 2) {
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
function noiseFill(ctx, w, h, amount, size = 1, alpha = 0.08, rr = R) {
  for (let i = 0; i < amount; i++) {
    const v = rr.next() < 0.5 ? 0 : 255;
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha * rr.next()})`;
    ctx.fillRect(rr.next() * w, rr.next() * h, size, size);
  }
}

const WALL_STYLES = [
  { kind: 'tile', base: '#9c8467', tint: ['#a88d6d', '#8f7659', '#b49a79'], tw: 0.30, th: 0.10, grout: '#6c5b49' },
  { kind: 'tile', base: '#b9b1a2', tint: ['#c2baa9', '#aea595', '#cfc6b4'], tw: 0.20, th: 0.20, grout: '#8a8376' },
  { kind: 'brick', base: '#7a3f2e', tint: ['#86452f', '#6e3829', '#92503a'], tw: 0.21, th: 0.07, grout: '#5b5048' },
  { kind: 'paint', base: '#c9c4b8', tint: ['#c9c4b8'] },
  { kind: 'paint', base: '#8fa39c', tint: ['#8fa39c'] },
  { kind: 'tile', base: '#7d8b8f', tint: ['#86959a', '#748286', '#8f9ea3'], tw: 0.10, th: 0.10, grout: '#5c6669' },
];
const WINDOW_SIGNS = ['당구장', '노래방', '학원', '치과', '사무실', '임대', 'PC', '미용실', '스크린골프'];

const SHOPS = [
  { name: '모아24', type: 'store', bg: '#0e7c6c', fg: '#ffffff', sub: '24 HOURS', light: 0xe9fff8 },
  { name: '온새미로 커피', type: 'cafe', bg: '#24170f', fg: '#ffcf8a', sub: 'COFFEE & BAKERY', light: 0xffc27a },
  { name: '별빛분식', type: 'food', bg: '#ffd23a', fg: '#c01e1a', sub: '떡볶이 · 김밥 · 튀김', light: 0xffe2b0 },
  { name: '옛골호프', type: 'bar', bg: '#101d36', fg: '#ffb547', sub: '생맥주 · 치킨', light: 0xffb070 },
  { name: '해녀수산', type: 'food', bg: '#0b4c9e', fg: '#ffffff', sub: '활어회 · 매운탕', light: 0xd8ecff },
  { name: '골목약국', type: 'pharmacy', bg: '#f4f4f0', fg: '#118a3c', sub: 'PHARMACY', light: 0xf0fff4 },
  { name: '한별부동산', type: 'office', bg: '#1b3b78', fg: '#ffffff', sub: '매매 · 전세 · 월세', light: 0xe8f0ff },
  { name: '깔끔세탁', type: 'laundry', bg: '#e6f2ff', fg: '#1556b5', sub: '드라이 · 수선', light: 0xf2f8ff },
  { name: '만복식당', type: 'food', bg: '#9e1512', fg: '#fff1c2', sub: '백반 · 찌개 · 국밥', light: 0xffd9a0 },
  { name: '꽃담미용실', type: 'salon', bg: '#3a1030', fg: '#ff9ad5', sub: 'HAIR', light: 0xffe0f0 },
  { name: '소라문구', type: 'store', bg: '#f0a21a', fg: '#2a1a05', sub: '문구 · 완구', light: 0xfff2d6 },
  { name: '24시 해장국', type: 'food', bg: '#1b1b1b', fg: '#ff4a3a', sub: '뼈해장국 · 선지', light: 0xffd2a0 },
];
const VERTICAL_SIGNS = [
  { text: '노래연습장', bg: '#12062a', fg: '#ff4fd8', edge: '#19c3b1' },
  { text: 'PC방', bg: '#06162c', fg: '#4fd2ff', edge: '#ffffff' },
  { text: '당구장', bg: '#f5f2e8', fg: '#d0261c', edge: '#d0261c' },
  { text: '호프', bg: '#1a0d04', fg: '#ffb547', edge: '#ff5a4f' },
  { text: '치킨', bg: '#ffd400', fg: '#b01810', edge: '#b01810' },
  { text: '해장국', bg: '#8b0f0c', fg: '#ffffff', edge: '#ffd27a' },
  { text: '부동산', bg: '#1d3f86', fg: '#ffffff', edge: '#ffffff' },
  { text: '태권도', bg: '#ffffff', fg: '#1d3f86', edge: '#d0261c' },
  { text: '안경', bg: '#0e0e0e', fg: '#ffffff', edge: '#19c3b1' },
  { text: '여관', bg: '#2a0606', fg: '#ff3b2f', edge: '#ffb547' },
];

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** 호환용(비어 있음): 밤 밝기는 이제 셰이더가 uCityLights 로 직접 계산한다. */
export const nightMats = new Set();

// ---- 정수 해시: shaders.js 의 bHash 와 비트 단위로 같다 ----
function pcg(v) {
  const s = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const w = Math.imul(((s >>> ((s >>> 28) + 4)) ^ s) >>> 0, 277803737) >>> 0;
  return ((w >>> 22) ^ w) >>> 0;
}
export function bhash(a, b, c) {
  return (pcg((a ^ pcg((b ^ pcg(c >>> 0)) >>> 0)) >>> 0) >>> 8) / 16777216;
}

// =============================================================================================
// 공유 텍스처(한 번만 만든다)
// =============================================================================================
const SWATCH_PX = 512;            // 벽 견본 해상도(× textureScale). 약 9 m → 57 px/m
const SIDE_PX = 256;              // 측벽 견본(5 m)
const SIDE_M = 5;
const ATLAS_W = 2048;             // 간판 아틀라스 폭(설계 px, × textureScale)
const ATLAS_PAD = 4;
const FASCIA_PXM = 110;           // 가로 간판 px/m (예전과 같음)
const FASCIA_H = 96;
const FASCIA_EDGE = 12;           // 오른쪽 테두리 조각(왼쪽 가장자리를 뒤집어 쓴다)
const WORD_W = 256, WORD_H = 64, WORD_FONT = 48;
const INT_W = 512, INT_H = 256;

/** 스타일별 벽 견본 크기(m): 타일 주기의 정수배로 맞춰 이음매 없이 반복 */
function swatchMeters(st) {
  if (st.kind === 'paint') return [9, 9];
  const offset = st.kind === 'brick' || st.tw > st.th;
  const py = offset ? st.th * 2 : st.th;
  return [Math.round(9 / st.tw) * st.tw, Math.round(9 / py) * py];
}

/** 파사드 벽 견본(색 + 높이). 예전 facadeTextures 의 벽 바탕과 같은 그리기(이음매 없이 감싼다). */
function drawWallSwatch(c, h, st, N, rr) {
  const [Mx, My] = swatchMeters(st);
  const sx = N / Mx, sy = N / My;
  c.fillStyle = st.base; c.fillRect(0, 0, N, N);
  h.fillStyle = '#808080'; h.fillRect(0, 0, N, N);
  if (st.kind === 'tile' || st.kind === 'brick') {
    const offset = st.kind === 'brick' || st.tw > st.th;
    const cols = Math.round(Mx / st.tw), rows = Math.round(My / st.th);
    const tw = N / cols, th = N / rows;
    const insX = (0.6 / PX) * sx, insY = (0.6 / PX) * sy;
    for (let r = 0; r < rows; r++) {
      const off = offset ? (r % 2) * tw * 0.5 : 0;
      for (let k = 0; k < cols; k++) {
        c.fillStyle = rr.pick(st.tint);
        c.globalAlpha = 0.55 + 0.45 * rr.next();
        const x = k * tw - off;
        for (const dx of [0, N]) {
          const xx = x + dx;
          if (xx < N && xx + tw > 0) c.fillRect(xx + insX, r * th + insY, tw - 2 * insX, th - 2 * insY);
        }
        c.globalAlpha = 1;
      }
    }
    const lw = Math.max(1, (sx + sy) / 2 / PX);
    c.strokeStyle = st.grout; h.strokeStyle = '#404040'; c.lineWidth = h.lineWidth = lw;
    for (let r = 0; r <= rows; r++) {
      const y = r * th;
      for (const g of [c, h]) { g.beginPath(); g.moveTo(0, y); g.lineTo(N, y); g.stroke(); }
    }
    for (let r = 0; r < rows; r++) {
      const off = offset ? (r % 2) * tw * 0.5 : 0;
      for (let k = -1; k <= cols + 1; k++) {
        const x = k * tw - off;
        if (x < -lw || x > N + lw) continue;
        for (const g of [c, h]) { g.beginPath(); g.moveTo(x, r * th); g.lineTo(x, (r + 1) * th); g.stroke(); }
      }
    }
  } else {
    // 칠: 2 px(예전 기준) 점 잡티, 감싸 그리기
    const n = Math.round(0.05 * PX * PX * Mx * My);
    const s = 2 / PX * sx;
    for (let i = 0; i < n; i++) {
      const v = rr.next() < 0.5 ? 0 : 255;
      c.fillStyle = `rgba(${v},${v},${v},${0.06 * rr.next()})`;
      const x = rr.next() * N, y = rr.next() * N;
      c.fillRect(x, y, s, s);
      if (x + s > N) c.fillRect(x - N, y, s, s);
      if (y + s > N) c.fillRect(x, y - N, s, s);
    }
  }
}

/** 측벽 견본(예전 plainWallMaterial 과 같은 그리기) */
function drawSideSwatch(c, st, N, rr) {
  const k = N / 256;
  c.save();
  c.scale(k, k);
  c.fillStyle = st.kind === 'paint' ? st.base : '#8a867f'; c.fillRect(0, 0, 256, 256);
  noiseFill(c, 256, 256, 9000, 2, 0.08, rr);
  for (let i = 0; i < 20; i++) {
    const x = rr.next() * 256;
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(10,10,10,0.25)'); g.addColorStop(1, 'rgba(10,10,10,0)');
    c.fillStyle = g; c.fillRect(x, 0, rr.range(3, 12), 256 * rr.range(0.3, 1));
  }
  c.restore();
}

/** 셔터(색 + 높이), 설계 256 px */
function drawShutter(x, h, N, rr) {
  const k = N / 256;
  x.save(); h.save();
  x.scale(k, k); h.scale(k, k);
  x.fillStyle = '#7b7f84'; x.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 8) {
    const g = h.createLinearGradient(0, y, 0, y + 8);
    g.addColorStop(0, '#202020'); g.addColorStop(0.5, '#e0e0e0'); g.addColorStop(1, '#202020');
    h.fillStyle = g; h.fillRect(0, y, 256, 8);
    x.fillStyle = `rgba(0,0,0,${0.08 + 0.1 * rr.next()})`; x.fillRect(0, y + 6, 256, 2);
  }
  noiseFill(x, 256, 256, 4000, 2, 0.15, rr);
  for (let i = 0; i < 8; i++) { x.fillStyle = 'rgba(110,60,30,0.18)'; x.fillRect(rr.next() * 256, 256 * rr.range(0.6, 1), rr.range(10, 40), 256); }
  x.restore(); h.restore();
}

/** 캔버스들 → DataArrayTexture. 행을 뒤집어 v = 0 이 캔버스 아래(CanvasTexture 와 같은 방향)가 되게 한다.
 *  alphaFrom: 레이어별 알파로 쓸 캔버스(빨강 채널), 없으면 원래 알파 */
function arrayTexture(layers, W, H, { srgb, alphaFrom = null, aniso = 8, repeat = false }) {
  const data = new Uint8Array(W * H * 4 * layers.length);
  const row = W * 4;
  layers.forEach((cv, li) => {
    const src = cv.getContext('2d').getImageData(0, 0, W, H).data;
    const al = alphaFrom && alphaFrom[li] ? alphaFrom[li].getContext('2d').getImageData(0, 0, W, H).data : null;
    const base = li * W * H * 4;
    for (let y = 0; y < H; y++) {
      const so = y * row, dO = base + (H - 1 - y) * row;
      if (!al) { data.set(src.subarray(so, so + row), dO); continue; }
      for (let x = 0; x < row; x += 4) {
        data[dO + x] = src[so + x]; data[dO + x + 1] = src[so + x + 1]; data[dO + x + 2] = src[so + x + 2];
        data[dO + x + 3] = al[so + x];
      }
    }
  });
  const t = new THREE.DataArrayTexture(data, W, H, layers.length);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

// ---- 간판 그리기(예전 함수와 같은 모양, 아틀라스 칸 원점 기준) ----
function measureFascia(m, shop) {
  m.font = `66px "Black Han Sans", sans-serif`;
  const nameW = m.measureText(shop.name).width;
  m.font = `30px "Do Hyeon", sans-serif`;
  const subW = m.measureText(shop.sub).width;
  return { nameW, subW, w: Math.ceil(22 + nameW + 26 + subW + 14) };
}
/** 가로 간판 글자 블록: 왼쪽·위·아래 테두리까지. 오른쪽 테두리는 왼쪽 가장자리를 뒤집은 조각이 맡는다. */
function drawFasciaBlock(x, shop, f) {
  const cw = f.w, ch = FASCIA_H;
  x.save();
  x.beginPath(); x.rect(0, 0, cw + ATLAS_PAD, ch); x.clip();
  x.fillStyle = shop.bg; x.fillRect(0, 0, cw + ATLAS_PAD, ch);
  const g = x.createLinearGradient(0, 0, 0, ch);
  g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.18)');
  x.fillStyle = g; x.fillRect(0, 0, cw + ATLAS_PAD, ch);
  x.fillStyle = shop.fg; x.textBaseline = 'middle';
  x.font = `66px "Black Han Sans", sans-serif`; x.textAlign = 'left';
  x.fillText(shop.name, 22, ch * 0.54);
  x.font = `30px "Do Hyeon", sans-serif`; x.globalAlpha = 0.85;
  x.fillText(shop.sub, 22 + f.nameW + 26, ch * 0.56);
  x.globalAlpha = 1;
  x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 6; x.strokeRect(0, 0, cw + 40, ch);
  x.restore();
}
function vsignHeight(text) { return Math.max(256, [...text].length * 110 + 60); }
function drawVerticalSign(x, sign) {
  const chars = [...sign.text];
  const cw = 128, ch = vsignHeight(sign.text);
  x.save();
  x.beginPath(); x.rect(-ATLAS_PAD / 2, -ATLAS_PAD / 2, cw + ATLAS_PAD, ch + ATLAS_PAD); x.clip();
  x.fillStyle = sign.bg; x.fillRect(-ATLAS_PAD / 2, -ATLAS_PAD / 2, cw + ATLAS_PAD, ch + ATLAS_PAD);
  x.strokeStyle = sign.edge; x.lineWidth = 7; x.strokeRect(6, 6, cw - 12, ch - 12);
  x.fillStyle = sign.fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  const fs = Math.min(96, (ch - 60) / chars.length * 0.92);
  x.font = `${fs}px "Black Han Sans", sans-serif`;
  chars.forEach((ch1, i) => x.fillText(ch1, cw / 2, 30 + (i + 0.5) * ((ch - 60) / chars.length), cw - 24));
  x.restore();
}
function boardSign(shop) { return { text: shop.name.replace(/\s/g, '').slice(0, 4), bg: shop.bg, fg: shop.fg, edge: shop.fg }; }

// ---- 상점 실내 텍스처(예전과 같은 그리기) ----
/** 뒷벽: 업종별 벽면(선반·메뉴판·세탁기). 사람·테이블은 중간 레이어에. */
function backWallTexture(x, shop, rr) {
  const cw = INT_W, ch = INT_H;
  const warm = ['food', 'bar', 'cafe'].includes(shop.type);
  x.fillStyle = warm ? '#b98a5e' : '#d9dbd6'; x.fillRect(0, 0, cw, ch);
  if (warm) {
    x.fillStyle = '#6b4128'; x.fillRect(0, ch * 0.55, cw, ch * 0.45);          // 나무 징두리 벽
    for (let i = 0; i < 7; i++) {                                                // 메뉴판
      x.fillStyle = '#f4ead2'; x.fillRect(14 + i * 72, 36, 60, 34);
      x.fillStyle = '#7a2a18'; x.fillRect(20 + i * 72, 44, 40, 5); x.fillRect(20 + i * 72, 56, 28, 4);
    }
    if (shop.type === 'bar' || shop.type === 'cafe') {
      x.fillStyle = '#2a1a10'; x.fillRect(40, 100, cw - 80, 26);                 // 술병 선반
      for (let px0 = 46; px0 < cw - 50; px0 += 9) { x.fillStyle = `hsl(${rr.int(20, 140)},60%,${rr.int(25, 50)}%)`; x.fillRect(px0, 82, 6, 18); }
    }
  } else if (shop.type === 'laundry') {
    for (let i = 0; i < 5; i++) {
      x.fillStyle = '#eeeeec'; x.fillRect(20 + i * 98, 110, 84, 130);
      x.fillStyle = '#3f4a55'; x.beginPath(); x.arc(62 + i * 98, 172, 30, 0, 6.283); x.fill();
      x.fillStyle = '#8fa6ba'; x.beginPath(); x.arc(62 + i * 98, 172, 21, 0, 6.283); x.fill();
    }
  } else {
    for (let sft = 0; sft < 5; sft++) {                                         // 벽 진열대
      const y = 30 + sft * 44;
      x.fillStyle = '#b9bbb6'; x.fillRect(0, y + 34, cw, 5);
      for (let px0 = 2; px0 < cw; px0 += rr.range(6, 14)) {
        const hh = rr.range(14, 30);
        x.fillStyle = `hsl(${rr.int(0, 360)},${rr.int(35, 80)}%,${rr.int(30, 62)}%)`;
        x.fillRect(px0, y + 34 - hh, rr.range(5, 11), hh);
      }
    }
    if (shop.type === 'pharmacy') { x.fillStyle = '#16a34a'; x.fillRect(cw / 2 - 14, 4, 28, 70); x.fillRect(cw / 2 - 35, 25, 70, 28); }
  }
}
/** 중간 레이어(알파): 진열대 곤돌라, 테이블과 앉은 사람, 카운터. */
function midLayerTexture(x, shop, rr) {
  const cw = INT_W, ch = INT_H;
  if (shop.type === 'store' || shop.type === 'pharmacy') {
    for (const [x0, x1] of [[20, 230], [290, 490]]) {
      x.fillStyle = '#9a9c98'; x.fillRect(x0, ch - 120, x1 - x0, 120);
      for (let r0 = 0; r0 < 3; r0++) {
        for (let px0 = x0 + 3; px0 < x1 - 4; px0 += rr.range(6, 12)) {
          const hh = rr.range(14, 26);
          x.fillStyle = `hsl(${rr.int(0, 360)},${rr.int(40, 85)}%,${rr.int(35, 65)}%)`;
          x.fillRect(px0, ch - 120 + r0 * 38 + 36 - hh, rr.range(5, 10), hh);
        }
      }
    }
  } else if (['food', 'bar', 'cafe'].includes(shop.type)) {
    for (let i = 0; i < 3; i++) {
      const tx0 = 40 + i * 160 + rr.range(-15, 15);
      x.fillStyle = '#5a3a22'; x.fillRect(tx0, ch - 78, 110, 9);                  // 테이블 상판
      x.fillStyle = '#3a2416'; x.fillRect(tx0 + 50, ch - 70, 10, 70);
      for (const sx of [12, 88]) {
        if (!rr.chance(0.7)) continue;
        const sh = rr.range(0.9, 1.08);
        x.fillStyle = `rgb(${rr.int(30, 70)},${rr.int(28, 55)},${rr.int(28, 50)})`;
        x.beginPath(); x.ellipse(tx0 + sx, ch - 128 * sh, 13, 15, 0, 0, 6.283); x.fill();     // 머리
        x.beginPath(); x.moveTo(tx0 + sx - 22, ch - 72); x.quadraticCurveTo(tx0 + sx - 20, ch - 112 * sh, tx0 + sx, ch - 112 * sh);
        x.quadraticCurveTo(tx0 + sx + 20, ch - 112 * sh, tx0 + sx + 22, ch - 72); x.fill();   // 어깨·몸
      }
      x.fillStyle = 'rgba(230,230,220,0.9)';
      x.fillRect(tx0 + 30, ch - 86, 12, 8); x.fillRect(tx0 + 66, ch - 85, 10, 7);           // 그릇·잔
    }
  } else {
    x.fillStyle = '#7d7f7c'; x.fillRect(cw * 0.25, ch - 90, cw * 0.5, 90);                    // 카운터
    x.fillStyle = '#2b2d30'; x.fillRect(cw * 0.42, ch - 125, 60, 36);                         // 모니터
  }
}
/** 유리 시트지: 상호, 영업시간, 손잡이 쪽 문구. */
function glassDecalTexture(x, shop, rr) {
  const cw = INT_W, ch = INT_H;
  x.fillStyle = 'rgba(255,255,255,0.9)'; x.textAlign = 'center';
  x.font = '22px "Do Hyeon", sans-serif';
  x.fillText(shop.sub, cw * 0.27, ch * 0.62);
  x.font = '16px "Do Hyeon", sans-serif';
  x.fillText(rr.chance(0.5) ? '영업시간 10:00 - 02:00' : '연중무휴 24시간', cw * 0.27, ch * 0.70);
  x.fillStyle = 'rgba(255,255,255,0.75)'; x.fillRect(cw * 0.56, ch * 0.5, 50, 18);
  x.fillStyle = 'rgba(20,20,20,0.9)'; x.font = '14px "Do Hyeon", sans-serif'; x.fillText('당기세요', cw * 0.56 + 25, ch * 0.5 + 14);
}

/** 선반 채우기(높이 내림차순), 설계 px. 반환: {h, rects} */
function packShelves(entries, W) {
  const list = [...entries].sort((a, b) => b.h - a.h || b.w - a.w);
  let x = ATLAS_PAD, y = ATLAS_PAD, rowH = 0;
  for (const e of list) {
    if (x + e.w + ATLAS_PAD > W) { x = ATLAS_PAD; y += rowH + ATLAS_PAD; rowH = 0; }
    e.x = x; e.y = y;
    x += e.w + ATLAS_PAD;
    rowH = Math.max(rowH, e.h);
  }
  return y + rowH + ATLAS_PAD;
}

/**
 * 공유 텍스처 세트. 브라우저 전용(document·폰트 필요), 한 번만 부른다.
 * @param {{textureScale?: number, anisotropy?: number}} q
 */
export function createAssets(q = {}) {
  const ts = Math.min(1, Math.max(0.25, q.textureScale || 1));
  const aniso = q.anisotropy || 8;
  const bytes = {};

  // ---- 1) 파사드 벽 견본 6 + 셔터 1 (sRGB 텍스처: 선형 공간에서 걸러지고, 셰이더가 sRGB 로 되돌려 캔버스처럼 합성) ----
  const N = Math.max(64, Math.round(SWATCH_PX * ts));
  const wallCols = [], wallHs = [];
  WALL_STYLES.forEach((st, i) => {
    const c = canvas(N, N), h = canvas(N, N);
    drawWallSwatch(c.getContext('2d'), h.getContext('2d'), st, N, rng(900 + i * 17));
    wallCols.push(c); wallHs.push(h);
  });
  {
    const c = canvas(N, N), h = canvas(N, N);
    drawShutter(c.getContext('2d'), h.getContext('2d'), N, rng(77));
    wallCols.push(c); wallHs.push(h);
  }
  const wall = arrayTexture(wallCols, N, N, { srgb: true, alphaFrom: wallHs, aniso, repeat: true });
  wall.name = 'bld.wall';
  bytes.wall = N * N * 4 * wallCols.length;
  const swatchM = WALL_STYLES.map((st) => new THREE.Vector2(...swatchMeters(st)));

  // ---- 2) 측벽 견본 6 (sRGB 텍스처) ----
  const N2 = Math.max(32, Math.round(SIDE_PX * ts));
  const sideCols = WALL_STYLES.map((st, i) => {
    const c = canvas(N2, N2);
    drawSideSwatch(c.getContext('2d'), st, N2, rng(900 + i));
    return c;
  });
  const side = arrayTexture(sideCols, N2, N2, { srgb: true, aniso, repeat: true });
  side.name = 'bld.side';
  bytes.side = N2 * N2 * 4 * sideCols.length;

  // ---- 3) 간판 아틀라스: 가로 간판 블록 · 돌출 간판 · 입간판 · 창 글자 ----
  const m = canvas(8, 8).getContext('2d');
  const entries = [];
  const fascia = SHOPS.map((shop, i) => {
    const f = measureFascia(m, shop);
    const e = { kind: 'fascia', i, w: f.w + ATLAS_PAD, h: FASCIA_H, f };
    entries.push(e);
    return e;
  });
  const vsign = VERTICAL_SIGNS.map((s, i) => { const e = { kind: 'vsign', i, w: 128, h: vsignHeight(s.text), s }; entries.push(e); return e; });
  const board = SHOPS.map((shop, i) => { const s = boardSign(shop); const e = { kind: 'board', i, w: 128, h: vsignHeight(s.text), s }; entries.push(e); return e; });
  const words = WINDOW_SIGNS.map((t, i) => { const e = { kind: 'word', i, w: WORD_W, h: WORD_H, t }; entries.push(e); return e; });
  const AH = Math.ceil(packShelves(entries, ATLAS_W) / 8) * 8;      // 2의 거듭제곱일 필요 없음(WebGL2)
  const aw = Math.round(ATLAS_W * ts), ah = Math.round(AH * ts);
  const ac = canvas(aw, ah);
  const ax = ac.getContext('2d');
  ax.scale(aw / ATLAS_W, ah / AH);
  const wordA = new Float32Array(WINDOW_SIGNS.length), wordT = new Float32Array(WINDOW_SIGNS.length);
  for (const e of entries) {
    ax.save();
    ax.translate(e.x, e.y);
    if (e.kind === 'fascia') drawFasciaBlock(ax, SHOPS[e.i], e.f);
    else if (e.kind === 'vsign' || e.kind === 'board') drawVerticalSign(ax, e.s);
    else {
      ax.font = `${WORD_FONT}px "Black Han Sans", sans-serif`; ax.textAlign = 'center'; ax.textBaseline = 'middle';
      const tw = Math.min(WORD_W - 6, ax.measureText(e.t).width);
      ax.fillStyle = '#ffffff';
      ax.fillText(e.t, WORD_W / 2, WORD_H / 2, WORD_W - 6);
      wordA[e.i] = tw / WORD_FONT;
      wordT[e.i] = [...e.t].length;
    }
    ax.restore();
  }
  const atlas = tex(ac, { aniso });
  atlas.name = 'bld.signs';
  bytes.signs = aw * ah * 4;
  // 설계 px 사각형 → UV (v0 = 아래)
  const uvr = (x, y, w, h) => [x / ATLAS_W, 1 - (y + h) / AH, (x + w) / ATLAS_W, 1 - y / AH];
  const signUv = {
    fascia: fascia.map((e) => ({ uv: uvr(e.x, e.y, e.f.w, FASCIA_H), wm: e.f.w / FASCIA_PXM, edgeU: FASCIA_EDGE / ATLAS_W, fillU: (e.x + FASCIA_EDGE) / ATLAS_W })),
    vsign: vsign.map((e) => ({ uv: uvr(e.x, e.y, 128, e.h), h: e.h / 128 })),
    board: board.map((e) => ({ uv: uvr(e.x, e.y, 128, e.h), h: e.h / 128 })),
  };
  const wordRect = words.map((e) => new THREE.Vector4(...uvr(e.x, e.y, WORD_W, WORD_H)));

  // ---- 4) 실내 배열: 상호 k → 3k 뒷벽, 3k+1 중간층, 3k+2 시트지 ----
  const iw = Math.max(64, Math.round(INT_W * ts)), ih = Math.max(32, Math.round(INT_H * ts));
  const intLayers = [];
  for (const shop of SHOPS) {
    const fns = [[backWallTexture, 0], [midLayerTexture, 1], [glassDecalTexture, 2]];
    for (const [fn, k] of fns) {
      const c = canvas(iw, ih);
      const x = c.getContext('2d');
      x.scale(iw / INT_W, ih / INT_H);
      fn(x, shop, rng(hashStr(shop.name) + k));
      intLayers.push(c);
    }
  }
  const interior = arrayTexture(intLayers, iw, ih, { srgb: true, aniso });
  interior.name = 'bld.interior';
  bytes.interior = iw * ih * 4 * intLayers.length;

  let total = 0;
  for (const k of Object.keys(bytes)) { bytes[k] = Math.round(bytes[k] * 4 / 3); total += bytes[k]; }   // + 밉맵
  bytes.total = total;
  return {
    wall, side, atlas, interior, swatchM, signUv, wordRect, wordA, wordT, bytes,
    dispose() { for (const t of [wall, side, atlas, interior]) t.dispose(); },
  };
}

// =============================================================================================
// 타일 작성기
// =============================================================================================
export const SHELL_LAYOUT = [['position', 3], ['normal', 3], ['uv', 2], ['aA', 4], ['aB', 4], ['aMode', 1]];
export const GLASS_LAYOUT = [['position', 3], ['aRoomC', 4], ['aRoomS', 4], ['aRoomL', 4], ['aRoomI', 1]];
export function createWriters() {
  return { shell: new GeoWriter(SHELL_LAYOUT, 8192), glass: new GeoWriter(GLASS_LAYOUT, 256) };
}

// 소품 재질(선형 색, 러프니스, 메탈니스)
const lin = (hex) => new THREE.Color(hex);
const P = {
  roof: { c: lin(0x2f4a38), r: 0.55, m: 0 },
  dark: { c: lin(0x1b1c1e), r: 0.5, m: 0.4 },
  frame: { c: lin(0x18191b), r: 0.35, m: 0.6 },
  ac: { c: lin(0xcfd0cc), r: 0.5, m: 0 },
  grill: { c: lin(0x2a2b2c), r: 0.7, m: 0 },
  gas: { c: lin(0xd9a514), r: 0.45, m: 0.2 },
  tank: { c: lin(0x9aa7ad), r: 0.5, m: 0 },
  board: { c: lin(0xdedede), r: 0.4, m: 0 },
  shutterBox: { c: lin(0x5d6064), r: 0.5, m: 0.6 },
};
const ROOF_WIN = new THREE.Color(1.0, 0.72, 0.4).multiplyScalar(2.5);

const _B = new THREE.Matrix4();
const _L = new THREE.Matrix4();
const _M = new THREE.Matrix4();
const _E = new THREE.Euler();
const _V = new THREE.Vector3();

/**
 * 필지 하나의 건물을 타일 작성기에 쓴다. 로컬 좌표: 파사드가 +Z(z = 0 평면), 폭은 x축, 원점 = 파사드 아래 중앙.
 * 레벨 1(중경)은 작은 소품(창틀·실외기·가스관·안테나·입간판·돌출 간판 윗대)을 빼지만 rr 는 똑같이 소비한다.
 * 그림자(외피 인덱스 앞쪽): 몸체·옥탑·물탱크·간판 몸통·셔터 상자·실외기·입간판. 창틀·가스관·안테나·간판 면은 드리우지 않는다.
 * @param {{shell: GeoWriter, glass: GeoWriter}} W
 * @param {{x:number, z:number, ry:number, w:number, floors:number, depth?:number, seed?:number, closed?:boolean, signLeft?:boolean, shopIdx?:number, signIdx?:number}} lot
 * @param {number} level 0 | 1
 * @param {{next:Function, range:Function, int:Function, pick:Function, chance:Function}} rr
 * @param {ReturnType<typeof createAssets>} A
 * @returns {{height:number, depth:number, lights:any[]}}
 */
export function makeBuilding(W, lot, level, rr, A) {
  const w = lot.w, floors = lot.floors;
  const S = W.shell, G = W.glass;
  const full = level === 0;
  const styleIdx = Math.floor(rr.next() * WALL_STYLES.length);
  const variant = rr.int(0, 2);
  const H = GROUND_FLOOR + floors * FLOOR_H + 0.6, D = lot.depth ?? 11;
  const lights = [];
  const fseed = (Number.isFinite(lot.seed) ? hashStr('fac' + lot.seed + ':' + variant) : hashStr(`${styleIdx}:${Math.round(w)}:${floors}:${variant}`)) & 0xffffff;
  const fr = rng(fseed);
  const nWin = Math.max(1, Math.round((w - 0.8) / fr.range(2.0, 3.2)));
  const winW = Math.min(2.4, (w - 0.8) / nWin - 0.45);
  const signWord = fr.chance(0.55) ? fr.int(0, WINDOW_SIGNS.length - 1) : -1;

  _B.makeRotationY(lot.ry).setPosition(lot.x, 0, lot.z);
  const at = (x, y, z, ry = 0, rx = 0, rz = 0) => {
    _E.set(rx, ry, rz);
    _L.makeRotationFromEuler(_E).setPosition(x, y, z);
    _M.multiplyMatrices(_B, _L);
    S.setMatrix(_M);
  };
  const prop = (p) => { S.set('aMode', MODE.PROP).set('aA', p.c.r, p.c.g, p.c.b, p.r).set('aB', p.m, 0, 0, 0); };

  // ---- 몸체: 앞 = 파사드, 옆·뒤 = 측벽, 위 = 옥상 (그림자 목록은 위 머리말) ----
  S.cast = true;
  at(0, 0, 0);
  S.set('aMode', MODE.FACADE).set('aA', w, H, floors, nWin).set('aB', winW, fseed, signWord, styleIdx);
  S.quadAxes(0, H / 2, 0, 1, 0, 0, 0, 1, 0, w, H, [0, 0, w, H]);
  const ox = bhash(fseed, 3, 1), oy = bhash(fseed, 3, 2);
  S.set('aMode', MODE.SIDE).set('aA', styleIdx, ox, oy, 0).set('aB', 0, 0, 0, 0);
  S.quadAxes(-w / 2, H / 2, -D / 2, 0, 0, 1, 0, 1, 0, D, H, [0, 0, D, H]);
  S.quadAxes(w / 2, H / 2, -D / 2, 0, 0, -1, 0, 1, 0, D, H, [0, 0, D, H]);
  S.quadAxes(0, H / 2, -D, -1, 0, 0, 0, 1, 0, w, H, [0, 0, w, H]);
  prop(P.roof);
  S.quadAxes(0, H, -D / 2, 1, 0, 0, 0, 0, -1, w, D);

  const shopW = w - 0.6;
  // 옛골은 1층 상가가 빽빽한 거리다: 닫힌 필지(district 22%)를 빼면 거의 다 영업한다
  if (!lot.closed && rr.chance(0.92)) {
    const shopIdx = Number.isFinite(lot.shopIdx) ? lot.shopIdx % SHOPS.length : Math.floor(rr.next() * SHOPS.length);
    const shop = SHOPS[shopIdx];
    const depth = rr.range(3.5, 5.5), midZ = rr.range(1.4, 2.2), bright = rr.range(0.75, 1.05);
    // 유리 실내: 방 좌표계를 정점 속성으로
    {
      const c = lin(shop.light);
      _V.set(0, 1.525, 0.03).applyMatrix4(_B);
      G.set('aRoomC', _V.x, _V.y, _V.z, lot.ry).set('aRoomS', shopW, 2.75, depth, midZ).set('aRoomL', c.r, c.g, c.b, bright).set('aRoomI', shopIdx);
      _M.copy(_B);
      G.setMatrix(_M);
      G.plane(0, 1.525, 0.03, shopW, 2.75);
    }
    const fx = shopW * rr.range(-0.2, 0.2);
    if (full) {
      at(0, 0, 0);
      S.cast = false;
      prop(P.frame);
      for (const [gw, gh, gx, gy] of [[shopW + 0.12, 0.08, 0, 2.92], [shopW + 0.12, 0.15, 0, 0.08], [0.07, 2.9, -shopW / 2, 1.45], [0.07, 2.9, shopW / 2, 1.45], [0.06, 2.75, fx, 1.5]]) {
        S.box(gx, gy, 0.05, gw, gh, 0.1);
      }
    }
    at(0, 0, 0);
    S.cast = true;
    prop(P.dark);
    S.box(0, 3.38, 0.14, shopW + 0.2, 0.86, 0.28, 63 & ~32);
    const flick = rr.chance(0.18) ? 1 + (fseed % 89) * 0.37 : 0;
    S.cast = false;
    fasciaQuads(S, A.signUv.fascia[shopIdx], shopW + 0.2, 0.86, 3.38, 0.285, 2.8, 0.25, flick);
    lights.push({ x: 0, y: 1.9, z: 1.4, color: new THREE.Color(shop.light), intensity: rr.range(2.5, 4.5), radius: 10, kind: 'sign' });
    if (rr.chance(0.75)) {
      const bx = rr.range(-shopW / 3, shopW / 3), bry = rr.range(-0.4, 0.4);
      if (full) {
        const b = A.signUv.board[shopIdx];
        at(bx, 0, 0.8, bry + Math.PI / 2);
        prop(P.board);
        S.cast = true;                  // 입간판 몸통: 낮에 보도에 그림자가 보인다(같은 메시 → 그림자 삼각형만 조금 는다)
        S.box(0, 0.5, 0, 0.5, 1.0, 0.06);
        S.cast = false;
        S.set('aMode', MODE.SIGN).set('aA', 1.4, 0.2, 0, 0).set('aB', 0, 0, 0, 0);
        S.plane(0, 0.5, 0.031, 0.46, 0.94, b.uv);
        at(bx, 0, 0.8, bry + Math.PI / 2);
        _L.makeRotationY(Math.PI).setPosition(0, 0.5, -0.031);
        _M.multiply(_L);
        S.setMatrix(_M);
        S.plane(0, 0, 0, 0.46, 0.94, b.uv);
      }
    }
  } else {
    at(0, 0, 0);
    S.cast = false;
    S.set('aMode', MODE.SHUTTER).set('aA', 0, 0, 0, 0).set('aB', 0, 0, 0, 0);
    S.plane(0, 1.45, 0.02, shopW, 2.9);
    S.cast = true;
    prop(P.shutterBox);
    S.box(0, 3.1, 0.17, shopW + 0.1, 0.4, 0.35, 63 & ~32);
  }

  if (floors >= 2 && rr.chance(0.85)) {
    const si = Number.isFinite(lot.signIdx) ? lot.signIdx % VERTICAL_SIGNS.length : Math.floor(rr.next() * VERTICAL_SIGNS.length);
    const s = VERTICAL_SIGNS[si];
    const on = rr.chance(0.88);
    const vs = A.signUv.vsign[si];
    const sw = 0.72, sh = Math.min(sw * vs.h, (floors - 0.4) * FLOOR_H);
    const xEdge = (lot.signLeft ? -1 : 1) * (w / 2 - 0.5);
    const y = GROUND_FLOOR + 0.6 + sh / 2;
    const flick = on && rr.chance(0.25) ? 1 + (fseed % 97) * 0.41 : 0;
    at(0, 0, 0);
    S.cast = true;
    prop(P.dark);
    S.box(xEdge, y, sw / 2 + 0.12, 0.2, sh, sw, 63 & ~3);
    S.cast = false;
    if (full) S.box(xEdge, y + sh / 2 + 0.05, (sw + 0.15) / 2, 0.05, 0.05, sw + 0.15);
    S.cast = true;                      // 간판 양면이 몸통의 ±X 면을 대신한다
    S.set('aMode', MODE.SIGN).set('aA', on ? 3.6 : 0.05, 0.25, flick, 0).set('aB', 0, 0, 0, 0);
    at(xEdge + 0.101, y, sw / 2 + 0.12, Math.PI / 2);
    S.plane(0, 0, 0, sw, sh, vs.uv);
    at(xEdge - 0.101, y, sw / 2 + 0.12, -Math.PI / 2);
    S.plane(0, 0, 0, sw, sh, vs.uv);
    if (on) lights.push({ x: xEdge, y, z: sw + 0.7, color: new THREE.Color(s.fg).lerp(new THREE.Color(s.bg), 0.3), intensity: 3.2, radius: 9, kind: 'sign' });
  }

  at(0, 0, 0);
  S.cast = false;
  for (let fl = 1; fl < floors; fl++) {
    if (!rr.chance(0.55)) continue;
    const ax = rr.range(-w / 2 + 0.6, w / 2 - 0.6), ay = GROUND_FLOOR + (fl - 1) * FLOOR_H + 0.75;
    if (!full) continue;
    prop(P.ac);
    S.cast = true;                      // 실외기: 낮에 파사드에 그림자가 보인다(예전과 같게)
    S.box(ax, ay, 0.2, 0.82, 0.6, 0.3, 63 & ~32);
    S.cast = false;
    prop(P.grill);
    S.disc(ax + 0.12, ay, 0.352, 0.22, 12);
  }
  const gx = (rr.chance(0.5) ? -1 : 1) * (w / 2 - 0.18);
  if (full) {
    prop(P.gas);
    S.cylinder(gx, (H - 0.6) / 2, 0.06, 0.028, 0.028, H - 0.6, 6, 0);
    at(0, GROUND_FLOOR + 0.35, 0.06, 0, 0, Math.PI / 2);
    S.cylinder(0, 0, 0, 0.024, 0.024, w * 0.8, 6, 0);
    at(0, 0, 0);
  }
  if (rr.chance(0.6)) {
    const tx = rr.range(-w / 2 + 1, w / 2 - 1), tz = -rr.range(1.5, D - 1.5);
    prop(P.tank);
    S.cast = true;
    S.cylinder(tx, H + 0.7, tz, 0.7, 0.7, 1.4, full ? 14 : 8, 1);
    S.cast = false;
  }
  if (rr.chance(0.4)) {
    const ox2 = rr.range(-w / 4, w / 4), oz = -rr.range(2.5, D - 2.5);
    const bw = Math.min(4, w * 0.6);
    S.set('aMode', MODE.SIDE).set('aA', styleIdx, ox, oy, 0).set('aB', 0, 0, 0, 0);
    S.cast = true;
    // 옥탑: 측벽 견본(m 단위 UV)
    S.quadAxes(ox2, H + 1.2, oz + 1.6, 1, 0, 0, 0, 1, 0, bw, 2.4, [0, H, bw, H + 2.4]);
    S.quadAxes(ox2, H + 1.2, oz - 1.6, -1, 0, 0, 0, 1, 0, bw, 2.4, [0, H, bw, H + 2.4]);
    S.quadAxes(ox2 + bw / 2, H + 1.2, oz, 0, 0, -1, 0, 1, 0, 3.2, 2.4, [0, H, 3.2, H + 2.4]);
    S.quadAxes(ox2 - bw / 2, H + 1.2, oz, 0, 0, 1, 0, 1, 0, 3.2, 2.4, [0, H, 3.2, H + 2.4]);
    S.quadAxes(ox2, H + 2.4, oz, 1, 0, 0, 0, 0, -1, bw, 3.2, [0, 0, bw, 3.2]);
    S.cast = false;
    if (rr.chance(0.6)) {
      S.set('aMode', MODE.PROP).set('aA', 0, 0, 0, 1).set('aB', 0, ROOF_WIN.r, ROOF_WIN.g, ROOF_WIN.b);
      S.plane(ox2, H + 1.5, oz + 1.61, 0.9, 0.7);
    }
  }
  const anx = rr.range(-w / 2 + 0.5, w / 2 - 0.5), anz = -rr.range(1, D - 1);
  if (full) {
    prop(P.grill);
    S.cylinder(anx, H + 1.5, anz, 0.015, 0.015, 3, 5, 0);
  }
  // 창문 광원: 셰이더와 같은 해시로 점등 창을 고르고, 예전처럼 6%만 광원으로
  const cellW = (w - 0.8) / nWin;
  for (let f = 0; f < floors; f++) {
    for (let i = 0; i < nWin; i++) {
      const wk = f * 16 + i;
      if (bhash(fseed, wk, 1) >= 0.42) continue;
      const warm = bhash(fseed, wk, 2) < 0.7;
      if (rr.chance(0.06)) lights.push({ x: 0.4 + (i + 0.5) * cellW - w / 2, y: GROUND_FLOOR + f * FLOOR_H + 1.6, z: 0.9, color: new THREE.Color(warm ? 0xffc080 : 0xdcecff), intensity: 1.6, radius: 7, kind: 'window' });
    }
  }
  return { height: H, depth: D, lights };
}

/**
 * 가로 간판: [글자 블록][바탕 늘림][오른쪽 테두리] 세 조각(같은 평면, 겹치지 않음).
 * 간판이 블록보다 좁으면 블록을 가로로 눌러 넣는다(예전 fillText maxWidth 와 같은 효과).
 */
function fasciaQuads(S, f, Wm, Hm, y, z, base, mn, flick) {
  S.set('aMode', MODE.SIGN).set('aA', base, mn, flick, 0).set('aB', 0, 0, 0, 0);
  const e = FASCIA_EDGE / FASCIA_PXM;
  const left = -Wm / 2;
  const [u0, v0, u1, v1] = f.uv;
  const blockW = Math.min(f.wm, Wm - e);
  S.plane(left + blockW / 2, y, z, blockW, Hm, [u0, v0, u1, v1]);
  const fillW = Wm - e - blockW;
  if (fillW > 1e-3) S.plane(left + blockW + fillW / 2, y, z, fillW, Hm, [f.fillU, v0, f.fillU, v1]);
  S.plane(Wm / 2 - e / 2, y, z, e, Hm, [u0 + f.edgeU, v0, u0, v1]);
}

/**
 * 그룹 안의 메시를 재질별로 하나씩 병합한다(noMerge 메시는 그대로 둔다). 루트 기준 좌표로 굽는다.
 * (건물은 더 이상 쓰지 않지만 다른 시스템이 쓸 수 있게 남겨 둔다.)
 * @param {THREE.Object3D} root @returns {THREE.Group}
 */
export function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const keep = [];
  const tmp = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.noMerge || Array.isArray(o.material)) { keep.push(o); return; }
    let geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
    geo.applyMatrix4(tmp.multiplyMatrices(inv, o.matrixWorld));
    const b = buckets.get(o.material) || [];
    b.push(geo);
    buckets.set(o.material, b);
  });
  const out = new THREE.Group();
  for (const [mat, geos] of buckets) {
    const merged = mergeGeometries(geos, false);
    for (const gg of geos) gg.dispose();
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat);
    m.matrixAutoUpdate = false;
    m.castShadow = m.receiveShadow = true;
    out.add(m);
  }
  for (const o of keep) {
    const m = o.clone();
    m.matrix.multiplyMatrices(inv, o.matrixWorld);
    m.matrix.decompose(m.position, m.quaternion, m.scale);
    out.add(m);
  }
  return out;
}

export { rng, SHOPS, VERTICAL_SIGNS, WINDOW_SIGNS, WALL_STYLES, canvas, tex, heightToNormal, noiseFill };
