// 별포 BYEOLPO — world/district.js
// 옛골 시범 지구: 절차적 도시 데이터(src/city/)가 완성되기 전까지 원점 주변을 채우는 손 설계 격자.
// 순수 JS(THREE·DOM 없음). ground(노면·전봇대·표시)와 buildings(건물)가 같은 계획을 읽는다.
//
// 격자: z 방향 도로(x = 10 + 48k), x 방향 도로(z = 8 + 64m). x = 10, z = 8 은 폭 14 m 간선, 나머지는 폭 8 m 골목.
// 스폰(10, 8)과 시작 차량(15, 13)은 두 간선의 교차로 위에 있다.

import { rng } from '../core/rng.js';

export const GUTTER = 0.5;       // 건물 앞 배수로 띠 폭
const MAIN_W = 14, ALLEY_W = 8;
const XS = [-134, -86, -38, 10, 58, 106, 154];
const ZS = [-120, -56, 8, 72, 136];

/** @typedef {{axis:'x'|'z', c:number, w:number, from:number, to:number, main:boolean}} Street */
/** @typedef {{x:number, z:number, ry:number, w:number, floors:number, depth:number, seed:number, closed:boolean, signLeft:boolean}} Lot */

let cached = null;

export function getDistrict(seed = 'yetgol') {
  if (cached) return cached;
  const R = rng(seed);
  /** @type {Street[]} */
  const streets = [];
  const xMin = XS[0], xMax = XS[XS.length - 1], zMin = ZS[0], zMax = ZS[ZS.length - 1];
  for (const x of XS) streets.push({ axis: 'z', c: x, w: x === 10 ? MAIN_W : ALLEY_W, from: zMin, to: zMax, main: x === 10 });
  for (const z of ZS) streets.push({ axis: 'x', c: z, w: z === 8 ? MAIN_W : ALLEY_W, from: xMin, to: xMax, main: z === 8 });
  const widthAtX = (x) => (x === 10 ? MAIN_W : ALLEY_W);
  const widthAtZ = (z) => (z === 8 ? MAIN_W : ALLEY_W);

  /** @type {Lot[]} */
  const lots = [];
  const blocks = [];
  for (let i = 0; i < XS.length - 1; i++) {
    for (let j = 0; j < ZS.length - 1; j++) {
      const x0 = XS[i] + widthAtX(XS[i]) / 2 + GUTTER, x1 = XS[i + 1] - widthAtX(XS[i + 1]) / 2 - GUTTER;
      const z0 = ZS[j] + widthAtZ(ZS[j]) / 2 + GUTTER, z1 = ZS[j + 1] - widthAtZ(ZS[j + 1]) / 2 - GUTTER;
      blocks.push({ x0, x1, z0, z1 });
      const nearMain = XS[i] === 10 || XS[i + 1] === 10 || ZS[j] === 8 || ZS[j + 1] === 8;
      const D = Math.min(11, (Math.min(x1 - x0, z1 - z0) / 2) - 0.5);
      // 한 변을 따라 필지를 채운다. t0..t1: 변 위 구간, (nx, nz): 바깥 법선
      const side = (fx, fz, tx, tz, t0, t1, nx, nz) => {
        let t = t0, idx = 0;
        while (t1 - t > 4.5) {
          let w = Math.min(t1 - t, R.range(5, 8.8));
          if (t1 - t - w < 4.5) w = t1 - t;          // 남는 조각은 마지막 필지에 붙인다
          const cx = fx + tx * (t + w / 2), cz = fz + tz * (t + w / 2);
          const tall = nearMain && (nx !== 0 ? (nx > 0 ? XS[i + 1] === 10 : XS[i] === 10) : (nz > 0 ? ZS[j + 1] === 8 : ZS[j] === 8));
          lots.push({
            x: cx, z: cz, ry: Math.atan2(nx, nz), w: w - 0.1,
            floors: tall ? R.int(3, 6) : R.int(1, 4), depth: D, seed: Math.floor(R.next() * 1e9),
            closed: R.chance(0.22), signLeft: idx % 2 === 1, shopIdx: R.int(0, 999), signIdx: R.int(0, 999),
          });
          t += w;
          idx++;
        }
      };
      side(x0, z0, 1, 0, 0, x1 - x0, 0, -1);                  // 북쪽 면(−Z 향함)
      side(x0, z1, 1, 0, 0, x1 - x0, 0, 1);                   // 남쪽 면
      side(x0, z0, 0, 1, D, z1 - z0 - D, -1, 0);              // 서쪽 면(모서리는 위 두 줄이 차지)
      side(x1, z0, 0, 1, D, z1 - z0 - D, 1, 0);               // 동쪽 면
    }
  }

  // 전봇대: 도로 양쪽을 번갈아 24 m 간격, 교차로 안은 건너뛴다
  const poles = [];
  for (const s of streets) {
    const crossings = s.axis === 'z' ? ZS.map((z) => [z, widthAtZ(z)]) : XS.map((x) => [x, widthAtX(x)]);
    let side = 1;
    for (let t = s.from + 6; t < s.to - 6; t += 24) {
      if (crossings.some(([c, w]) => Math.abs(t - c) < w / 2 + 3)) continue;
      const off = s.w / 2 - 0.25;
      const p = s.axis === 'z' ? { x: s.c + side * off, z: t, ax: -side, az: 0 } : { x: t, z: s.c + side * off, ax: 0, az: -side };
      p.street = s;
      p.lamp = true;
      poles.push(p);
      side = -side;
    }
  }

  cached = {
    streets, lots, blocks, poles,
    bounds: { minX: xMin - 10, maxX: xMax + 10, minZ: zMin - 10, maxZ: zMax + 10 },
    xs: XS, zs: ZS, mainWidth: MAIN_W, alleyWidth: ALLEY_W,
  };
  return cached;
}
