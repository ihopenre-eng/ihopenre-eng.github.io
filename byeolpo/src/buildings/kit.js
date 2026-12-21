// 별포 BYEOLPO — buildings/kit.js
// 한국 골목 상가 건물 생성 키트. showcase/yetgol.js 에서 검증한 생성기를 엔진용으로 옮겼다.
// 엔진용 차이:
//  - 텍스처·재질 캐시: 같은 상호·같은 크기의 파사드는 재질을 공유한다(GPU 메모리와 드로우콜 절감).
//  - 다중 재질 메시 없음: 메시마다 재질 하나 → 타일 단위로 재질별 병합(mergeByMaterial) 가능.
//  - 광원은 만들지 않고 기술만 돌려준다(엔진의 고정 광원 풀이 가까운 것만 켠다).
//  - 발광 재질은 nightMats 에 등록되어 env.cityLights 에 따라 밝기가 바뀐다.
// 모든 상호·간판 문구는 가상이다.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PX = 28;                    // 파사드 텍스처 해상도(px/m)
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
function hexMul(hex, k) {
  const c = new THREE.Color(hex);
  return `rgb(${Math.min(255, c.r * 255 * k) | 0},${Math.min(255, c.g * 255 * k) | 0},${Math.min(255, c.b * 255 * k) | 0})`;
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

/**
 * 파사드 텍스처 세트. 캔버스 좌표 (0,0) = 좌상단 = 건물 꼭대기 왼쪽.
 * map(알베도) · emissive(켜진 창) · rough · height → normal.
 */
function facadeTextures(w, floors, style, rr) {
  const H = GROUND_FLOOR + floors * FLOOR_H + 0.6;
  const cw = Math.round(w * PX), ch = Math.round(H * PX);
  const col = canvas(cw, ch), emi = canvas(cw, ch), rou = canvas(cw, ch), hei = canvas(cw, ch);
  const c = col.getContext('2d'), e = emi.getContext('2d'), r = rou.getContext('2d'), h = hei.getContext('2d');
  const Y = (m) => ch - m * PX;   // 지면 기준 높이(m) → 캔버스 y

  // 벽 바탕
  c.fillStyle = style.base; c.fillRect(0, 0, cw, ch);
  e.fillStyle = '#000'; e.fillRect(0, 0, cw, ch);
  r.fillStyle = '#9a9a9a'; r.fillRect(0, 0, cw, ch);
  h.fillStyle = '#808080'; h.fillRect(0, 0, cw, ch);
  if (style.kind === 'tile' || style.kind === 'brick') {
    const tw = style.tw * PX, th = style.th * PX;
    for (let y = 0, row = 0; y < ch; y += th, row++) {
      const off = style.kind === 'brick' || style.tw > style.th ? (row % 2) * tw * 0.5 : 0;
      for (let x = -off; x < cw; x += tw) {
        c.fillStyle = rr.pick(style.tint);
        c.globalAlpha = 0.55 + 0.45 * rr.next();
        c.fillRect(x + 0.6, y + 0.6, tw - 1.2, th - 1.2);
        c.globalAlpha = 1;
      }
    }
    c.strokeStyle = style.grout; h.strokeStyle = '#404040'; c.lineWidth = h.lineWidth = 1;
    for (let y = 0, row = 0; y < ch; y += th, row++) {
      c.beginPath(); c.moveTo(0, y); c.lineTo(cw, y); c.stroke();
      h.beginPath(); h.moveTo(0, y); h.lineTo(cw, y); h.stroke();
      const off = style.kind === 'brick' || style.tw > style.th ? (row % 2) * tw * 0.5 : 0;
      for (let x = -off; x < cw; x += tw) {
        c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + th); c.stroke();
        h.beginPath(); h.moveTo(x, y); h.lineTo(x, y + th); h.stroke();
      }
    }
  } else {
    noiseFill(c, cw, ch, cw * ch * 0.05, 2, 0.06, rr);
  }
  // 층 슬래브 띠(노출 콘크리트)
  for (let f = 0; f <= floors; f++) {
    const y0 = GROUND_FLOOR + f * FLOOR_H;
    c.fillStyle = '#8d8a84'; c.fillRect(0, Y(y0 + 0.12), cw, 0.28 * PX);
    h.fillStyle = '#a0a0a0'; h.fillRect(0, Y(y0 + 0.12), cw, 0.28 * PX);
  }
  // 옥상 난간 갓돌
  c.fillStyle = '#77736c'; c.fillRect(0, 0, cw, 0.22 * PX);
  // 1층: 상가 구간(실제 유리는 별도 지오메트리), 양쪽 기둥만 남긴다
  c.fillStyle = '#2b2b2c'; c.fillRect(0.25 * PX, Y(GROUND_FLOOR - 0.05), cw - 0.5 * PX, (GROUND_FLOOR - 0.05) * PX);
  r.fillStyle = '#606060'; r.fillRect(0.25 * PX, Y(GROUND_FLOOR - 0.05), cw - 0.5 * PX, (GROUND_FLOOR - 0.05) * PX);

  // 창
  const nWin = Math.max(1, Math.round((w - 0.8) / rr.range(2.0, 3.2)));
  const winW = Math.min(2.4, (w - 0.8) / nWin - 0.45);
  const lit = [];
  for (let f = 0; f < floors; f++) {
    const fy = GROUND_FLOOR + f * FLOOR_H;
    const signFloor = f === 0 && rr.chance(0.55) ? rr.pick(WINDOW_SIGNS) : null;
    for (let i = 0; i < nWin; i++) {
      const xc = 0.4 + (i + 0.5) * ((w - 0.8) / nWin);
      const x0 = (xc - winW / 2) * PX, wpx = winW * PX;
      const y0 = Y(fy + 2.35), hpx = 1.45 * PX;
      const isLit = rr.chance(0.42);
      const warm = rr.chance(0.7);
      // 프레임(알루미늄)
      c.fillStyle = '#a7aaad'; c.fillRect(x0 - 3, y0 - 3, wpx + 6, hpx + 6);
      h.fillStyle = '#c8c8c8'; h.fillRect(x0 - 3, y0 - 3, wpx + 6, hpx + 6);
      // 유리: 어두운 청회색 + 위쪽 하늘 반사 그라데이션
      const g = c.createLinearGradient(0, y0, 0, y0 + hpx);
      g.addColorStop(0, '#2c3540'); g.addColorStop(1, '#11161c');
      c.fillStyle = g; c.fillRect(x0, y0, wpx, hpx);
      h.fillStyle = '#5a5a5a'; h.fillRect(x0, y0, wpx, hpx);
      r.fillStyle = '#101010'; r.fillRect(x0, y0, wpx, hpx);
      if (isLit) {
        const base = warm ? [255, 196, 120] : [214, 236, 255];
        const kb = rr.range(0.55, 1.0);
        const eg = e.createLinearGradient(0, y0, 0, y0 + hpx);
        eg.addColorStop(0, `rgb(${base[0] * kb | 0},${base[1] * kb | 0},${base[2] * kb | 0})`);
        eg.addColorStop(1, `rgb(${base[0] * kb * 0.45 | 0},${base[1] * kb * 0.42 | 0},${base[2] * kb * 0.4 | 0})`);
        e.fillStyle = eg; e.fillRect(x0, y0, wpx, hpx);
        // 커튼/블라인드: 일부를 가린다
        const mode = rr.int(0, 2);
        if (mode === 0) {
          const cov = rr.range(0.2, 0.5) * wpx;
          e.fillStyle = 'rgba(40,20,10,0.65)'; e.fillRect(x0, y0, cov, hpx); e.fillRect(x0 + wpx - cov * 0.7, y0, cov * 0.7, hpx);
        } else if (mode === 1) {
          e.fillStyle = 'rgba(0,0,0,0.35)';
          for (let yy = y0; yy < y0 + hpx; yy += 4) e.fillRect(x0, yy, wpx, 1.6);
        }
        // 실내 형광등 반점과 그림자 실루엣
        e.fillStyle = 'rgba(255,255,255,0.35)'; e.fillRect(x0 + wpx * 0.3, y0 + 2, wpx * 0.4, 3);
        if (rr.chance(0.3)) { e.fillStyle = 'rgba(0,0,0,0.5)'; e.fillRect(x0 + rr.range(0.1, 0.7) * wpx, y0 + hpx * 0.45, wpx * 0.08, hpx * 0.55); }
        lit.push({ x: xc, y: fy + 1.6, warm });
      }
      // 창살(방범창)
      if (f === 0 && rr.chance(0.5)) {
        c.strokeStyle = '#2a2b2d'; c.lineWidth = 2; e.strokeStyle = '#000'; e.lineWidth = 2;
        for (let xx = x0 + 10; xx < x0 + wpx; xx += 12) { c.beginPath(); c.moveTo(xx, y0); c.lineTo(xx, y0 + hpx); c.stroke(); e.beginPath(); e.moveTo(xx, y0); e.lineTo(xx, y0 + hpx); e.stroke(); }
      }
      // 중간 문틀
      c.fillStyle = '#9b9ea1'; c.fillRect(x0 + wpx / 2 - 2, y0, 4, hpx);
      e.fillStyle = '#000'; e.fillRect(x0 + wpx / 2 - 2, y0, 4, hpx);
      // 창 유리의 시트 글자(2층 업종 표기)
      if (signFloor && i === 0) {
        const fs = Math.min(hpx * 0.62, (wpx * 1.6) / signFloor.length);
        for (const ctx2 of [c, e]) {
          ctx2.font = `${fs}px "Black Han Sans", sans-serif`; ctx2.textAlign = 'center'; ctx2.textBaseline = 'middle';
          ctx2.fillStyle = ctx2 === c ? '#d8352a' : (isLit ? '#ff3a2a' : '#4a0905');
          ctx2.fillText(signFloor, x0 + wpx / 2, y0 + hpx / 2, wpx * 0.95);
        }
      }
      // 창 아래 빗물 얼룩
      const sg = c.createLinearGradient(0, y0 + hpx, 0, y0 + hpx + rr.range(0.6, 1.8) * PX);
      sg.addColorStop(0, 'rgba(20,18,15,0.35)'); sg.addColorStop(1, 'rgba(20,18,15,0)');
      c.fillStyle = sg; c.fillRect(x0 + wpx * 0.05, y0 + hpx + 4, wpx * 0.9, 1.8 * PX);
    }
  }
  // 전체 오염: 위에서 흘러내린 얼룩, 바닥 쪽 튀김 얼룩
  for (let i = 0; i < w * 3; i++) {
    const x = rr.next() * cw, len = rr.range(0.5, 4) * PX;
    const sg = c.createLinearGradient(0, 0, 0, len);
    sg.addColorStop(0, 'rgba(15,15,12,0.25)'); sg.addColorStop(1, 'rgba(15,15,12,0)');
    c.fillStyle = sg; c.fillRect(x, 0.2 * PX, rr.range(2, 8), len);
  }
  const bg = c.createLinearGradient(0, ch - 1.0 * PX, 0, ch);
  bg.addColorStop(0, 'rgba(10,10,10,0)'); bg.addColorStop(1, 'rgba(10,10,10,0.55)');
  c.fillStyle = bg; c.fillRect(0, ch - 1.0 * PX, cw, PX);
  noiseFill(r, cw, ch, cw * ch * 0.04, 2, 0.25, rr);

  return {
    map: tex(col), emissiveMap: tex(emi), roughnessMap: tex(rou, { srgb: false }),
    normalMap: tex(heightToNormal(hei, 2.2), { srgb: false }), height: H, lit,
  };
}

function plainWallMaterial(style, rr) {
  const cw = 256, ch = 256;
  const col = canvas(cw, ch);
  const c = col.getContext('2d');
  c.fillStyle = style.kind === 'paint' ? style.base : '#8a867f'; c.fillRect(0, 0, cw, ch);
  noiseFill(c, cw, ch, 9000, 2, 0.08, rr);
  for (let i = 0; i < 20; i++) {
    const x = rr.next() * cw;
    const g = c.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, 'rgba(10,10,10,0.25)'); g.addColorStop(1, 'rgba(10,10,10,0)');
    c.fillStyle = g; c.fillRect(x, 0, rr.range(3, 12), ch * rr.range(0.3, 1));
  }
  const t = tex(col, { repeat: true });
  t.repeat.set(2, 3);
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.72, metalness: 0 });
}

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

function fasciaTexture(shop, wMeters) {
  const cw = Math.min(2048, Math.round(wMeters * 110)), ch = 96;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  x.fillStyle = shop.bg; x.fillRect(0, 0, cw, ch);
  const g = x.createLinearGradient(0, 0, 0, ch);
  g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.18)');
  x.fillStyle = g; x.fillRect(0, 0, cw, ch);
  x.fillStyle = shop.fg; x.textBaseline = 'middle';
  x.font = `66px "Black Han Sans", sans-serif`; x.textAlign = 'left';
  const nameW = Math.min(cw * 0.62, x.measureText(shop.name).width);
  x.fillText(shop.name, 22, ch * 0.54, cw * 0.62);
  x.font = `30px "Do Hyeon", sans-serif`; x.globalAlpha = 0.85;
  x.fillText(shop.sub, 22 + nameW + 26, ch * 0.56, cw - nameW - 60);
  x.globalAlpha = 1;
  x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 6; x.strokeRect(0, 0, cw, ch);
  return tex(c);
}

function verticalSignTexture(sign) {
  const chars = [...sign.text];
  const cw = 128, ch = Math.max(256, chars.length * 110 + 60);
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  x.fillStyle = sign.bg; x.fillRect(0, 0, cw, ch);
  x.strokeStyle = sign.edge; x.lineWidth = 7; x.strokeRect(6, 6, cw - 12, ch - 12);
  x.fillStyle = sign.fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  const fs = Math.min(96, (ch - 60) / chars.length * 0.92);
  x.font = `${fs}px "Black Han Sans", sans-serif`;
  chars.forEach((ch1, i) => x.fillText(ch1, cw / 2, 30 + (i + 0.5) * ((ch - 60) / chars.length), cw - 24));
  return { t: tex(c), h: ch / cw };
}

/** 뒷벽: 업종별 벽면(선반·메뉴판·세탁기). 사람·테이블은 중간 레이어에. */
function backWallTexture(shop, rr) {
  const cw = 512, ch = 256;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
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
  return tex(c);
}
/** 중간 레이어(알파): 진열대 곤돌라, 테이블과 앉은 사람, 카운터. */
function midLayerTexture(shop, rr) {
  const cw = 512, ch = 256;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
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
  const t = tex(c);
  return t;
}
/** 유리 시트지: 상호, 영업시간, 손잡이 쪽 문구. */
function glassDecalTexture(shop, rr) {
  const cw = 512, ch = 256;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(255,255,255,0.9)'; x.textAlign = 'center';
  x.font = '22px "Do Hyeon", sans-serif';
  x.fillText(shop.sub, cw * 0.27, ch * 0.62);
  x.font = '16px "Do Hyeon", sans-serif';
  x.fillText(rr.chance(0.5) ? '영업시간 10:00 - 02:00' : '연중무휴 24시간', cw * 0.27, ch * 0.70);
  x.fillStyle = 'rgba(255,255,255,0.75)'; x.fillRect(cw * 0.56, ch * 0.5, 50, 18);
  x.fillStyle = 'rgba(20,20,20,0.9)'; x.font = '14px "Do Hyeon", sans-serif'; x.fillText('당기세요', cw * 0.56 + 25, ch * 0.5 + 14);
  return tex(c);
}

const INTERIOR_VS = /* glsl */`
  varying vec3 vP; varying vec3 vD; varying vec2 vUv; varying vec3 vWorldPos;
  void main(){
    vec3 camL = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    vP = position; vD = position - camL; vUv = uv;
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const INTERIOR_FS = /* glsl */`
  #include <bpFogPars>
  uniform vec2 uSize; uniform float uDepth; uniform float uMidZ; uniform vec3 uLight; uniform float uBright; uniform float uWarm;
  uniform sampler2D tBack; uniform sampler2D tMid; uniform sampler2D tGlass;
  varying vec3 vP; varying vec3 vD; varying vec2 vUv; varying vec3 vWorldPos;
  float ih(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
  void main(){
    vec3 d = normalize(vD); vec3 p = vP;
    vec2 hs = uSize * 0.5;
    float tx = ((d.x > 0.0 ? hs.x : -hs.x) - p.x) / d.x;
    float ty = ((d.y > 0.0 ? hs.y : -hs.y) - p.y) / d.y;
    float tz = (-uDepth - p.z) / min(d.z, -1e-4);
    float t = min(min(tx, ty), tz);
    vec3 h = p + d * t;
    float depthK = clamp(-h.z / uDepth, 0.0, 1.0);
    vec3 col;
    if (t == tz) {
      col = texture2D(tBack, vec2(h.x / uSize.x + 0.5, h.y / uSize.y + 0.5)).rgb;
    } else if (t == ty && d.y < 0.0) {
      vec2 g = floor(h.xz * 2.2);
      float chk = mod(g.x + g.y, 2.0);
      col = mix(vec3(0.62, 0.6, 0.56), vec3(0.5, 0.48, 0.45), chk) * mix(0.9, 1.0, ih(g));
      // 천장 조명이 바닥 광택에 비친다
      float strip = smoothstep(0.1, 0.0, abs(fract(-h.z * 0.75) - 0.5)) * smoothstep(hs.x * 0.6, hs.x * 0.3, abs(h.x));
      col += vec3(1.0) * strip * 0.6;
    } else if (t == ty) {
      col = vec3(0.32);
      float panel = step(abs(fract(-h.z * 0.75) - 0.5), 0.11) * step(abs(h.x), hs.x * 0.55);
      col += vec3(5.0) * panel;
    } else {
      col = texture2D(tBack, vec2(fract(-h.z / uDepth * 0.7 + (d.x > 0.0 ? 0.3 : 0.0)), h.y / uSize.y + 0.5)).rgb * 0.78;
    }
    // 중간 레이어
    float tm = (-uMidZ - p.z) / min(d.z, -1e-4);
    if (tm < t) {
      vec3 hm = p + d * tm;
      vec2 mu = vec2(hm.x / uSize.x + 0.5, hm.y / uSize.y + 0.5);
      vec4 m = texture2D(tMid, mu);
      if (m.a > 0.5 && mu.x > 0.0 && mu.x < 1.0) { col = m.rgb; depthK = uMidZ / uDepth; }
    }
    // 실내 조명: 천장에 가까울수록 밝고, 구석은 어둡다
    float occl = smoothstep(0.0, 0.6, hs.x - abs(h.x)) * 0.35 + 0.65;
    occl *= mix(1.0, 0.72, depthK) * mix(0.75, 1.05, clamp((h.y + hs.y) / uSize.y, 0.0, 1.0));
    col *= uLight * uBright * occl;
    // 유리: 프레넬 반사(밤 거리의 어두운 반영) + 얼룩 + 시트지
    float F = 0.04 + 0.96 * pow(1.0 - abs(d.z), 5.0);
    vec3 refl = vec3(0.018, 0.02, 0.026) + vec3(0.06, 0.04, 0.025) * smoothstep(0.3, 0.9, vUv.y);
    col = mix(col, refl, F);
    float smudge = ih(floor(vUv * vec2(60.0, 30.0)));
    col *= 0.93 + 0.07 * smudge;
    vec4 gd = texture2D(tGlass, vUv);
    col = mix(col, gd.rgb * uLight * 0.9, gd.a * 0.85);
    gl_FragColor = vec4(bpApplyFog(col, vWorldPos), 1.0);
  }`;

function makeInterior(w, h, shop, rr) {
  const mat = new THREE.ShaderMaterial({
    uniforms: ({
      uSize: { value: new THREE.Vector2(w, h) }, uDepth: { value: rr.range(3.5, 5.5) }, uMidZ: { value: rr.range(1.4, 2.2) },
      uLight: { value: new THREE.Color(shop.light) }, uBright: { value: rr.range(0.75, 1.05) }, uWarm: { value: 0 },
      tBack: { value: null }, tMid: { value: null }, tGlass: { value: null },
    }),
    vertexShader: INTERIOR_VS, fragmentShader: INTERIOR_FS,
  });
  const tx = cached('int:' + shop.name, () => ({ b: backWallTexture(shop, rng(hashStr(shop.name))), m: midLayerTexture(shop, rng(hashStr(shop.name) + 1)), g: glassDecalTexture(shop, rng(hashStr(shop.name) + 2)) }));
  mat.uniforms.tBack.value = tx.b;
  mat.uniforms.tMid.value = tx.m;
  mat.uniforms.tGlass.value = tx.g;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
}

function shutterTexture(rr) {
  const cw = 256, ch = 256;
  const c = canvas(cw, ch), hc = canvas(cw, ch);
  const x = c.getContext('2d'), h = hc.getContext('2d');
  x.fillStyle = '#7b7f84'; x.fillRect(0, 0, cw, ch);
  for (let y = 0; y < ch; y += 8) {
    const g = h.createLinearGradient(0, y, 0, y + 8);
    g.addColorStop(0, '#202020'); g.addColorStop(0.5, '#e0e0e0'); g.addColorStop(1, '#202020');
    h.fillStyle = g; h.fillRect(0, y, cw, 8);
    x.fillStyle = `rgba(0,0,0,${0.08 + 0.1 * rr.next()})`; x.fillRect(0, y + 6, cw, 2);
  }
  noiseFill(x, cw, ch, 4000, 2, 0.15, rr);
  // 녹 얼룩
  for (let i = 0; i < 8; i++) { x.fillStyle = 'rgba(110,60,30,0.18)'; x.fillRect(rr.next() * cw, ch * rr.range(0.6, 1), rr.range(10, 40), ch); }
  return { map: tex(c), normalMap: tex(heightToNormal(hc, 3), { srgb: false }) };
}


// ---------------------------------------------------------------------------------------------
// Caches and shared materials
// ---------------------------------------------------------------------------------------------
const cache = new Map();
function cached(key, make) {
  let v = cache.get(key);
  if (v === undefined) { v = make(); cache.set(key, v); }
  return v;
}
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** 밤에만(또는 밤에 더) 빛나는 재질: {mat, base, min} — min은 낮의 밝기 비율 */
export const nightMats = new Set();
function night(mat, min) { nightMats.add({ mat, base: mat.emissiveIntensity, min }); return mat; }

const M = {
  roof: new THREE.MeshStandardMaterial({ color: 0x2f4a38, roughness: 0.55 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.5, metalness: 0.4 }),
  frame: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.35, metalness: 0.6 }),
  ac: new THREE.MeshStandardMaterial({ color: 0xcfd0cc, roughness: 0.5 }),
  grill: new THREE.MeshStandardMaterial({ color: 0x2a2b2c, roughness: 0.7 }),
  gas: new THREE.MeshStandardMaterial({ color: 0xd9a514, roughness: 0.45, metalness: 0.2 }),
  tank: new THREE.MeshStandardMaterial({ color: 0x9aa7ad, roughness: 0.5 }),
  board: new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.4 }),
  shutterBox: new THREE.MeshStandardMaterial({ color: 0x5d6064, roughness: 0.5, metalness: 0.6 }),
  roofWin: null,
};
M.roofWin = night(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(1.0, 0.72, 0.4), emissiveIntensity: 2.5 }), 0);
const sideMats = WALL_STYLES.map((st, i) => plainWallMaterial(st, rng(900 + i)));
let shutterMat = null;
function getShutterMat() {
  if (!shutterMat) { const st = shutterTexture(rng(77)); shutterMat = new THREE.MeshStandardMaterial({ ...st, roughness: 0.45, metalness: 0.7 }); }
  return shutterMat;
}

function facadeMaterial(styleIdx, w, floors, variant) {
  const wr = Math.round(w);
  return cached(`fac:${styleIdx}:${wr}:${floors}:${variant}`, () => {
    const f = facadeTextures(wr, floors, WALL_STYLES[styleIdx], rng(hashStr(`${styleIdx}:${wr}:${floors}:${variant}`)));
    const mat = new THREE.MeshStandardMaterial({
      map: f.map, normalMap: f.normalMap, roughnessMap: f.roughnessMap, emissiveMap: f.emissiveMap,
      emissive: 0xffffff, emissiveIntensity: 1.5, roughness: 0.75, metalness: 0.0, envMapIntensity: 0.6,
    });
    night(mat, 0);
    return { mat, height: f.height, lit: f.lit };
  });
}
function fasciaMaterial(shop, w) {
  const wr = Math.max(3, Math.round(w));
  return cached(`fas:${shop.name}:${wr}`, () => {
    const t = fasciaTexture(shop, wr);
    return night(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 2.8, roughness: 0.3 }), 0.25);
  });
}
function vsignMaterial(sign, on) {
  return cached(`vs:${sign.text}:${on}`, () => {
    const vt = verticalSignTexture(sign);
    return { mat: night(new THREE.MeshStandardMaterial({ map: vt.t, emissiveMap: vt.t, emissive: 0xffffff, emissiveIntensity: on ? 3.6 : 0.05, roughness: 0.3 }), 0.25), h: vt.h };
  });
}
function boardMaterial(shop) {
  return cached(`ab:${shop.name}`, () => {
    const t = verticalSignTexture({ text: shop.name.replace(/\s/g, '').slice(0, 4), bg: shop.bg, fg: shop.fg, edge: shop.fg }).t;
    return night(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 1.4, roughness: 0.3 }), 0.2);
  });
}

function mesh(geo, mat, x, y, z, ry = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  return m;
}

// ---------------------------------------------------------------------------------------------
// Building factory (로컬 좌표: 파사드가 +Z, z=0 평면, 폭은 x축, 원점 = 파사드 아래 중앙)
// ---------------------------------------------------------------------------------------------
/**
 * @param {number} w 폭(m) @param {number} floors 1층 위 층수 @param {{next:Function}} rr
 * @param {{depth?:number, closed?:boolean, signLeft?:boolean}} [opts]
 * @returns {{group: THREE.Group, height: number, depth: number, lights: any[], flicker: any[]}}
 */
export function makeBuilding(w, floors, rr, opts = {}) {
  const g = new THREE.Group();
  const styleIdx = Math.floor(rr.next() * WALL_STYLES.length);
  const fac = facadeMaterial(styleIdx, w, floors, rr.int(0, 2));
  const H = fac.height, D = opts.depth ?? 11;
  const lights = [], flicker = [];
  g.add(mesh(new THREE.PlaneGeometry(w, H), fac.mat, 0, H / 2, 0.005));
  g.add(mesh(new THREE.BoxGeometry(w, H, D), sideMats[styleIdx], 0, H / 2, -D / 2));
  const roof = mesh(new THREE.PlaneGeometry(w, D), M.roof, 0, H + 0.01, -D / 2);
  roof.rotation.x = -Math.PI / 2;
  g.add(roof);

  const shopW = w - 0.6;
  if (!opts.closed && rr.chance(0.8)) {
    const shop = Number.isFinite(opts.shopIdx) ? SHOPS[opts.shopIdx % SHOPS.length] : rr.pick(SHOPS);
    const it = makeInterior(shopW, 2.75, shop, rr);
    it.position.set(0, 1.525, 0.03);
    it.userData.noMerge = true;
    g.add(it);
    const fx = shopW * rr.range(-0.2, 0.2);
    for (const [gw, gh, gx, gy] of [[shopW + 0.12, 0.08, 0, 2.92], [shopW + 0.12, 0.15, 0, 0.08], [0.07, 2.9, -shopW / 2, 1.45], [0.07, 2.9, shopW / 2, 1.45], [0.06, 2.75, fx, 1.5]]) {
      g.add(mesh(new THREE.BoxGeometry(gw, gh, 0.1), M.frame, gx, gy, 0.05));
    }
    g.add(mesh(new THREE.BoxGeometry(shopW + 0.2, 0.86, 0.28), M.dark, 0, 3.38, 0.14));
    const fm = fasciaMaterial(shop, shopW);
    g.add(mesh(new THREE.PlaneGeometry(shopW + 0.2, 0.86), fm, 0, 3.38, 0.285));
    if (rr.chance(0.18)) flicker.push(fm);
    lights.push({ x: 0, y: 1.9, z: 1.4, color: new THREE.Color(shop.light), intensity: rr.range(2.5, 4.5), radius: 10, kind: 'sign' });
    if (rr.chance(0.6)) {
      const bm = boardMaterial(shop);
      const bx = rr.range(-shopW / 3, shopW / 3), ry = rr.range(-0.4, 0.4);
      const b = new THREE.Group();
      b.add(mesh(new THREE.BoxGeometry(0.5, 1.0, 0.06), M.board, 0, 0.5, 0));
      b.add(mesh(new THREE.PlaneGeometry(0.46, 0.94), bm, 0, 0.5, 0.031));
      b.add(mesh(new THREE.PlaneGeometry(0.46, 0.94), bm, 0, 0.5, -0.031, Math.PI));
      b.position.set(bx, 0, 0.8);
      b.rotation.y = ry + Math.PI / 2;
      g.add(b);
    }
  } else {
    g.add(mesh(new THREE.PlaneGeometry(shopW, 2.9), getShutterMat(), 0, 1.45, 0.02));
    g.add(mesh(new THREE.BoxGeometry(shopW + 0.1, 0.4, 0.35), M.shutterBox, 0, 3.1, 0.17));
  }

  if (floors >= 2 && rr.chance(0.75)) {
    const s = Number.isFinite(opts.signIdx) ? VERTICAL_SIGNS[opts.signIdx % VERTICAL_SIGNS.length] : rr.pick(VERTICAL_SIGNS);
    const on = rr.chance(0.88);
    const vs = vsignMaterial(s, on);
    const sw = 0.72, sh = Math.min(sw * vs.h, (floors - 0.4) * FLOOR_H);
    const xEdge = (opts.signLeft ? -1 : 1) * (w / 2 - 0.5);
    const y = GROUND_FLOOR + 0.6 + sh / 2;
    g.add(mesh(new THREE.BoxGeometry(0.2, sh, sw), M.dark, xEdge, y, sw / 2 + 0.12));
    g.add(mesh(new THREE.PlaneGeometry(sw, sh), vs.mat, xEdge + 0.101, y, sw / 2 + 0.12, Math.PI / 2));
    g.add(mesh(new THREE.PlaneGeometry(sw, sh), vs.mat, xEdge - 0.101, y, sw / 2 + 0.12, -Math.PI / 2));
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.05, sw + 0.15), M.dark, xEdge, y + sh / 2 + 0.05, (sw + 0.15) / 2));
    if (on) {
      if (rr.chance(0.25)) flicker.push(vs.mat);
      lights.push({ x: xEdge, y, z: sw + 0.7, color: new THREE.Color(s.fg).lerp(new THREE.Color(s.bg), 0.3), intensity: 3.2, radius: 9, kind: 'sign' });
    }
  }

  for (let fl = 1; fl < floors; fl++) {
    if (!rr.chance(0.55)) continue;
    const ax = rr.range(-w / 2 + 0.6, w / 2 - 0.6), ay = GROUND_FLOOR + (fl - 1) * FLOOR_H + 0.75;
    g.add(mesh(new THREE.BoxGeometry(0.82, 0.6, 0.3), M.ac, ax, ay, 0.2));
    g.add(mesh(new THREE.CircleGeometry(0.22, 16), M.grill, ax + 0.12, ay, 0.352));
  }
  const gx = (rr.chance(0.5) ? -1 : 1) * (w / 2 - 0.18);
  g.add(mesh(new THREE.CylinderGeometry(0.028, 0.028, H - 0.6, 6), M.gas, gx, (H - 0.6) / 2, 0.06));
  const gh = mesh(new THREE.CylinderGeometry(0.024, 0.024, w * 0.8, 6), M.gas, 0, GROUND_FLOOR + 0.35, 0.06);
  gh.rotation.z = Math.PI / 2;
  g.add(gh);

  if (rr.chance(0.6)) g.add(mesh(new THREE.CylinderGeometry(0.7, 0.7, 1.4, 14), M.tank, rr.range(-w / 2 + 1, w / 2 - 1), H + 0.7, -rr.range(1.5, D - 1.5)));
  if (rr.chance(0.4)) {
    const ox = rr.range(-w / 4, w / 4), oz = -rr.range(2.5, D - 2.5);
    g.add(mesh(new THREE.BoxGeometry(Math.min(4, w * 0.6), 2.4, 3.2), sideMats[styleIdx], ox, H + 1.2, oz));
    if (rr.chance(0.6)) g.add(mesh(new THREE.PlaneGeometry(0.9, 0.7), M.roofWin, ox, H + 1.5, oz + 1.61));
  }
  g.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 3, 5), M.grill, rr.range(-w / 2 + 0.5, w / 2 - 0.5), H + 1.5, -rr.range(1, D - 1)));
  for (const L of fac.lit) if (rr.chance(0.06)) lights.push({ x: L.x - w / 2, y: L.y, z: 0.9, color: new THREE.Color(L.warm ? 0xffc080 : 0xdcecff), intensity: 1.6, radius: 7, kind: 'window' });
  return { group: g, height: H, depth: D, lights, flicker };
}

/**
 * 그룹 안의 메시를 재질별로 하나씩 병합한다(noMerge 메시는 그대로 둔다). 루트 기준 좌표로 굽는다.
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

export { rng, SHOPS, VERTICAL_SIGNS, canvas, tex, heightToNormal, noiseFill };
