// 별포 BYEOLPO — vehicles/art/textures.js
// 차량용 코드 생성 텍스처: 번호판·데칼 아틀라스(색 + 발광), 도장 플레이크 노멀, 접지 그림자 마스크.
// 번호판은 "12가 3456" 형식의 가상 번호(실제 번호 체계의 일반 형식만 따름). 로고·엠블럼 없음.

import { DataTexture, RGBAFormat, UnsignedByteType, LinearFilter, ClampToEdgeWrapping, NoColorSpace } from 'three';

export const ATLAS = 1024;
const PLATE_COLS = 4, PLATE_ROWS = 10, CELL_W = 256, CELL_H = 64;
export const PLATE_COUNT = PLATE_COLS * PLATE_ROWS;
export const COMMERCIAL_FROM = 32;          // 32.. 노란 영업용 번호판

/** 아틀라스 안의 데칼 영역(px, 위 기준) */
export const REGIONS = {
  taxiDoor: [0, 640, 512, 96],
  taxiSign: [512, 640, 256, 96],
  policeDoor: [0, 736, 512, 128],
  policeRear: [512, 736, 256, 96],
  busBoard: [0, 864, 512, 64],
  busSide: [512, 864, 512, 64],
  busRear: [768, 640, 256, 96],
  white: [992, 992, 32, 32],
};

/** 영역(px) → UV [u0, v0(아래), u1, v1(위)] (CanvasTexture flipY) */
export function regionUV(r, inset = 2) {
  const [x, y, w, h] = r;
  return [(x + inset) / ATLAS, 1 - (y + h - inset) / ATLAS, (x + w - inset) / ATLAS, 1 - (y + inset) / ATLAS];
}
export function plateUV(i) {
  const c = i % PLATE_COLS, r = Math.floor(i / PLATE_COLS);
  return regionUV([c * CELL_W + 6, r * CELL_H + 5, CELL_W - 12, CELL_H - 10], 0);
}

function plateText(i) {
  // 결정적 의사 난수
  let s = (i + 1) * 2654435761 >>> 0;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const priv = '가나다라마거너더러머버서어저고노도로모보소오조구누두루무부수우주';
  const comm = '바사아자';
  const commercial = i >= COMMERCIAL_FROM;
  const hz = commercial ? comm[Math.floor(rnd() * comm.length)] : priv[Math.floor(rnd() * priv.length)];
  const head = String(10 + Math.floor(rnd() * 89)) + (rnd() < 0.4 ? String(Math.floor(rnd() * 10)) : '');
  const tail = String(1000 + Math.floor(rnd() * 8999));
  return { text: head + hz + ' ' + tail, commercial };
}

/** 아틀라스 그리기(색). em = true 면 발광 마스크. */
function drawAtlas(g, em) {
  g.fillStyle = em ? '#000' : '#7f7f7f';
  g.fillRect(0, 0, ATLAS, ATLAS);
  if (!em) g.clearRect(0, 576, ATLAS, ATLAS - 576);
  const font = (px) => `${px}px "Do Hyeon", "Black Han Sans", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // 번호판
  for (let i = 0; i < PLATE_COUNT; i++) {
    const c = i % PLATE_COLS, r = Math.floor(i / PLATE_COLS);
    const x = c * CELL_W + 6, y = r * CELL_H + 5, w = CELL_W - 12, h = CELL_H - 10;
    const { text, commercial } = plateText(i);
    if (em) { g.fillStyle = '#262626'; g.fillRect(x, y, w, h); continue; }
    g.fillStyle = commercial ? '#e9b81c' : '#f1f1ec';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#1a1a1a'; g.lineWidth = 2.5;
    g.strokeRect(x + 2, y + 2, w - 4, h - 4);
    g.fillStyle = '#121212';
    g.font = font(44);
    g.fillText(text, x + w / 2, y + h / 2 + 2, w - 18);
  }
  const R = REGIONS;
  const box = (r, fill) => { g.fillStyle = fill; g.fillRect(r[0], r[1], r[2], r[3]); };
  // 택시 도어: 흰 글씨
  {
    const [x, y, w, h] = R.taxiDoor;
    if (!em) {
      g.fillStyle = '#f4f4ef';
      g.font = font(54); g.fillText('별포택시', x + w * 0.33, y + h * 0.42);
      g.font = font(26); g.fillText('BYEOLPO TAXI  000-0000', x + w * 0.62, y + h * 0.82);
    }
  }
  // 택시 지붕 표시등: 흰 판 + 청록 글씨(밤에 빛남)
  {
    const r = R.taxiSign;
    box(r, em ? '#e2dcc4' : '#f2efe6');
    g.fillStyle = em ? '#1d4a46' : '#0f7d75';
    g.font = font(58); g.fillText('별포택시', r[0] + r[2] / 2, r[1] + r[3] / 2 + 3);
  }
  // 순찰차 도어: 청록 띠 + 글씨
  {
    const [x, y, w, h] = R.policeDoor;
    if (!em) {
      g.fillStyle = '#19c3b1'; g.fillRect(x, y + h * 0.62, w, h * 0.16);
      g.fillStyle = '#f4f4ef'; g.fillRect(x, y + h * 0.8, w, h * 0.06);
      g.fillStyle = '#1b2b4b';
      g.font = font(60); g.fillText('별포경찰', x + w * 0.3, y + h * 0.3);
      g.font = font(40); g.fillText('BPPD', x + w * 0.74, y + h * 0.32);
    }
  }
  {
    const [x, y, w, h] = R.policeRear;
    if (!em) { g.fillStyle = '#f4f4ef'; g.font = font(70); g.fillText('112', x + w / 2, y + h / 2 + 4); }
  }
  // 버스 행선판(LED 호박색)
  {
    const r = R.busBoard;
    box(r, em ? '#000' : '#0b0b0b');
    g.fillStyle = em ? '#ffb547' : '#ffb547';
    g.font = font(48); g.fillText('17  별포항 ↔ 옛골', r[0] + r[2] / 2, r[1] + r[3] / 2 + 2);
  }
  {
    const r = R.busSide;
    if (!em) {
      g.fillStyle = '#f4f4ef'; g.font = font(46);
      g.fillText('별포 시내버스  17', r[0] + r[2] / 2, r[1] + r[3] / 2 + 2);
    }
  }
  {
    const r = R.busRear;
    box(r, em ? '#000' : '#0b0b0b');
    g.fillStyle = '#ffb547'; g.font = font(72); g.fillText('17', r[0] + r[2] / 2, r[1] + r[3] / 2 + 4);
  }
  box(R.white, em ? '#000' : '#ffffff');
}

/** @param {any} ctx @returns {{map: any, emissive: any}} */
export function makeAtlas(ctx) {
  const map = ctx.texgen.canvas(ATLAS, ATLAS, (g) => drawAtlas(g, false), { name: 'vehicle.atlas', colorSpace: 'srgb', anisotropy: 4 });
  const emissive = ctx.texgen.canvas(ATLAS, ATLAS, (g) => drawAtlas(g, true), { name: 'vehicle.atlasEm', colorSpace: 'srgb', anisotropy: 4 });
  return { map, emissive };
}

/** 도장 플레이크 노멀(선형, 반복) */
export function makeFlakes(ctx) {
  return ctx.texgen.canvas(256, 256, (g, w, h) => {
    const img = g.createImageData(w, h);
    let s = 1234567;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    for (let i = 0; i < w * h; i++) {
      const nx = (rnd() - 0.5) * 0.7, ny = (rnd() - 0.5) * 0.7;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      img.data[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[i * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { name: 'vehicle.flakes', colorSpace: 'linear', wrap: 'repeat', anisotropy: 4 });
}

/** 접지 그림자 마스크(둥근 사각형이 부드럽게 사라짐). DataTexture라 헤드리스에서도 동작. */
export function makeAOMask() {
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N * 2 - 1, v = (j + 0.5) / N * 2 - 1;
    const d = Math.pow(Math.pow(Math.abs(u), 4) + Math.pow(Math.abs(v), 4), 0.25);
    const t = Math.min(1, Math.max(0, (1 - d) / 0.42));
    const a = Math.round(255 * t * t * (3 - 2 * t));
    const k = (j * N + i) * 4;
    data[k] = data[k + 1] = data[k + 2] = a; data[k + 3] = 255;
  }
  const tex = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  tex.minFilter = LinearFilter; tex.magFilter = LinearFilter;
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.colorSpace = NoColorSpace;
  tex.needsUpdate = true;
  tex.name = 'vehicle.aoMask';
  return tex;
}
