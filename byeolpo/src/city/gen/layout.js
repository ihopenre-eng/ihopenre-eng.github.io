// 별포 BYEOLPO — city/gen/layout.js
// Macro layout of Byeolpo (GAME_PROMPT §2.2, §9.C): bounds, coastline with the central bay,
// Mirinae stream, Byeolseom island, port breakwaters, hills and district polygons.
// Hand-designed and fixed (the seed only re-rolls street fills); pure JS, no THREE, no DOM.
//
//                 N (−Z)            hills
//   ┌───────────────────────────────────────────────────────────┐
//   │  Gaon            ║river   north Jungang      Daloreum hill │
//   │  (new town)      ║        Jungang (CBD)      Musoe (works) │
//   │  Eunmorae north  ║Yetgol  ~~~~ bay ~~~~      Saebyeok port │
//   │  ~~beach~~~~~~~~  cape ═══ bridge ═══ headland ═quay══════ │
//   │                        Byeolseom                breakwaters│
//   └───────────────────────────────────────────────────────────┘  S (+Z) sea

import { catmullRom, dedupe, densify, offsetPolyline, polyCentroid } from './geom.js';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
export const BOUNDS = Object.freeze({ minX: -1900, maxX: 1900, minZ: -1500, maxZ: 1500 });
export const TILE_SIZE = 128;
export const SEA_LEVEL = -1.6;
export const ROAD_Y = 0;
export const SIDEWALK_Y = 0.15;

/** Shore profiles: rampW = width of the slope from city level down to the waterline (m),
 *  drop = extra depth right at the waterline (quay wall / riprap toe). */
export const SHORE = Object.freeze({
  b: { kind: 'beach', rampW: 54, drop: 0 },
  r: { kind: 'rock', rampW: 9, drop: 1.4 },
  q: { kind: 'quay', rampW: 0, drop: 4.6 },
});

/** Mainland shoreline control points, west → east: [x, z, shore type]. Quay runs stay polygonal. */
const COAST_CTRL = [
  [-1900, 598, 'b'], [-1700, 626, 'b'], [-1480, 650, 'b'], [-1250, 660, 'b'], [-1050, 648, 'b'], [-930, 636, 'b'],
  // Yetgol cape (west headland of the bay), riprap
  [-860, 650, 'r'], [-790, 690, 'r'], [-700, 742, 'r'], [-580, 776, 'r'], [-430, 790, 'r'], [-290, 776, 'r'], [-190, 738, 'r'],
  [-146, 686, 'r'], [-168, 628, 'r'],
  // Yetgol fishing harbour quay (bay west shore) up to the river mouth
  [-225, 575, 'q'], [-272, 520, 'q'], [-300, 440, 'q'], [-322, 370, 'q'], [-345, 315, 'q'],
  // Jungang waterfront (bay head)
  [-300, 262, 'q'], [-180, 252, 'q'], [0, 250, 'q'], [250, 250, 'q'], [470, 254, 'q'], [585, 266, 'q'],
  // bay east shore and the east headland
  [640, 305, 'q'], [668, 390, 'r'], [676, 480, 'r'], [662, 570, 'r'], [615, 635, 'q'], [556, 690, 'q'], [538, 760, 'q'],
  // Saebyeok port main quay (straight, 4.8° off east)
  [596, 800, 'q'], [1640, 712, 'q'],
  [1700, 690, 'r'], [1790, 650, 'r'], [1900, 610, 'r'],
];

/** Byeolseom island outline (closed): marina quay on the east, small beach on the south-west. */
const ISLAND_CTRL = [
  [-12, 905, 'r'], [28, 850, 'r'], [110, 822, 'r'], [200, 830, 'q'], [262, 868, 'q'], [286, 925, 'q'],
  [262, 985, 'r'], [200, 1020, 'r'], [110, 1028, 'b'], [30, 1000, 'b'], [-10, 955, 'r'],
];

/** Mirinae stream centreline, north → south (ends inside the bay). */
const RIVER_CTRL = [
  [-500, -1500], [-512, -1300], [-530, -1100], [-535, -900], [-515, -720], [-485, -540], [-478, -380], [-498, -220],
  [-520, -60], [-512, 70], [-468, 170], [-405, 245], [-345, 300], [-290, 345],
];
/** Channel half width (wall to wall) and where it flares towards the mouth (arc length from the end). */
export const RIVER = Object.freeze({ halfWidth: 17, mouthHalfWidth: 26, flareLength: 180, promenadeY: -0.9, promenadeW: 4.5, bedY: -2.8, revetW: 2.5 });

/** Port breakwaters (tetrapod berms): centreline, crest height, crest half width. */
const BREAKWATERS = [
  { id: 'west', pts: [[545, 762], [556, 880], [600, 965], [668, 1020]], crest: 2.6, half: 4 },
  { id: 'east', pts: [[1652, 716], [1672, 860], [1610, 990], [1470, 1070], [1250, 1100], [1060, 1085]], crest: 2.6, half: 4 },
];

/** Hills: the city plateau ends at the ring road; outside it the ground rises (N, NE) or rolls (W, E). */
export const HILLS = Object.freeze({
  northStart: -1235, // z where the northern slope begins (just past the ring road)
  northGain: 0.34, // rise per metre north of northStart (before noise)
  northMax: 150,
  // Daloreum: outside the ring's north-east arc
  arc: { cx: 860, cz: -300, r: 885, margin: 45, gain: 0.42, max: 190 },
  westStart: -1810, westGain: 0.22, westMax: 46,
  eastStart: 1790, eastGain: 0.2, eastMax: 38,
  noiseScale: 1 / 210,
});

/** District table (GAME_PROMPT §2.2). Polygons are coarse (districtAt), clockwise on the map. */
const DISTRICTS = [
  { id: 'jungang', ko: '중앙동', en: 'Jungang', type: 'cbd',
    polygon: [[-505, -1215], [640, -1215], [640, -648], [1128, -630], [1140, 204], [640, 208], [640, 280], [-300, 280], [-385, 262], [-468, 170], [-512, 70], [-520, -60], [-498, -220], [-478, -380], [-485, -540], [-515, -720], [-535, -900], [-530, -1100]] },
  { id: 'yetgol', ko: '옛골', en: 'Yetgol', type: 'oldtown',
    polygon: [[-925, 40], [-520, 34], [-512, 70], [-468, 170], [-385, 262], [-300, 280], [-250, 560], [-120, 690], [-150, 830], [-700, 830], [-800, 700], [-960, 420], [-952, 330]] },
  { id: 'saebyeok', ko: '새벽항', en: 'Saebyeok Port', type: 'port',
    polygon: [[640, 208], [1140, 204], [1160, 438], [1485, 412], [1745, 396], [1900, 380], [1900, 1140], [520, 1140], [520, 660], [640, 600]] },
  { id: 'eunmorae', ko: '은모래', en: 'Eunmorae', type: 'beach',
    polygon: [[-1900, 40], [-925, 40], [-952, 330], [-960, 420], [-800, 700], [-800, 900], [-1900, 900]] },
  { id: 'gaon', ko: '가온 신시가지', en: 'Gaon', type: 'newtown',
    polygon: [[-1900, -1215], [-505, -1215], [-530, -1100], [-535, -900], [-515, -720], [-485, -540], [-478, -380], [-498, -220], [-520, -60], [-520, 34], [-925, 40], [-1900, 40]] },
  { id: 'musoe', ko: '무쇠 공단', en: 'Musoe', type: 'industrial',
    polygon: [[1128, -630], [1700, -640], [1745, -300], [1900, -300], [1900, 380], [1745, 396], [1485, 412], [1160, 438], [1140, 204]] },
  { id: 'daloreum', ko: '달오름 언덕', en: 'Daloreum', type: 'hill',
    polygon: [[640, -1500], [1900, -1500], [1900, -300], [1745, -300], [1700, -640], [1128, -630], [640, -648]] },
  { id: 'byeolseom', ko: '별섬', en: 'Byeolseom', type: 'island',
    polygon: [[-60, 790], [330, 790], [330, 1060], [-60, 1060]] },
];

/** Where the big landmarks should end up (stage 2 picks the block / spot containing the point). */
const LANDMARK_HINTS = {
  tower: [150, -130], cityhall: [-170, -300], station: [350, -520], arena: [-250, 80],
  fishmarket: [620, 700], ferris: [140, 928], lighthouse_w: [668, 1020], lighthouse_e: [1060, 1085],
};

// ---------------------------------------------------------------------------------------------

/** Smooths a typed control polyline: quay–quay spans stay straight, the rest is Catmull–Rom. */
function shoreline(ctrl, closed) {
  const n = ctrl.length;
  const pts = [];
  const types = []; // per output vertex: [rampW, drop]
  const at = (i) => (closed ? ctrl[((i % n) + n) % n] : ctrl[Math.max(0, Math.min(n - 1, i))]);
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    const a = at(i);
    const b = at(i + 1);
    let seg;
    if (a[2] === 'q' && b[2] === 'q') seg = densify([[a[0], a[1]], [b[0], b[1]]], 20);
    else {
      // one Catmull–Rom span using the neighbours as tangent guides
      const full = catmullRom([[at(i - 1)[0], at(i - 1)[1]], [a[0], a[1]], [b[0], b[1]], [at(i + 2)[0], at(i + 2)[1]]], 9);
      // catmullRom returns all three spans; cut out the middle one
      let i0 = 0, i1 = full.length - 1;
      for (let k = 0; k < full.length; k++) {
        if (full[k][0] === a[0] && full[k][1] === a[1]) i0 = k;
        if (full[k][0] === b[0] && full[k][1] === b[1]) i1 = k;
      }
      seg = full.slice(i0, i1 + 1);
    }
    const sa = SHORE[a[2]];
    const sb = SHORE[b[2]];
    for (let k = 0; k < seg.length - (i === spans - 1 && !closed ? 0 : 1); k++) {
      const t = seg.length > 1 ? k / (seg.length - 1) : 0;
      const q = pts[pts.length - 1];
      if (q && Math.hypot(seg[k][0] - q[0], seg[k][1] - q[1]) < 1e-3) continue;
      pts.push(seg[k]);
      types.push([sa.rampW + (sb.rampW - sa.rampW) * t, sa.drop + (sb.drop - sa.drop) * t]);
    }
  }
  return { pts, types };
}

/**
 * @typedef {Object} Layout
 * @property {{minX:number,maxX:number,minZ:number,maxZ:number}} bounds
 * @property {number} seaLevel
 * @property {number[][]} coast            mainland waterline, west → east
 * @property {number[][]} coastTypes       per coast vertex [rampW, drop]
 * @property {number[][]} mainland         closed land polygon (coast + far inland closure)
 * @property {number[][]} mainlandTypes
 * @property {number[][]} island           closed island outline
 * @property {number[][]} islandTypes
 * @property {number[][]} river            stream centreline, north → south
 * @property {Float64Array} riverHalf      channel half width per river vertex
 * @property {{id:string, pts:number[][], crest:number, half:number}[]} breakwaters
 * @property {object[]} districts
 * @property {Record<string, number[]>} landmarkHints
 */

/** @returns {Layout} */
export function createLayout() {
  const coast = shoreline(COAST_CTRL, false);
  // close the mainland far outside the bounds so that the whole northern half is "inside"
  const FAR = 700;
  const first = coast.pts[0];
  const last = coast.pts[coast.pts.length - 1];
  const mainland = coast.pts.slice();
  const mainlandTypes = coast.types.slice();
  const closure = [[BOUNDS.maxX + FAR, last[1]], [BOUNDS.maxX + FAR, BOUNDS.minZ - FAR], [BOUNDS.minX - FAR, BOUNDS.minZ - FAR], [BOUNDS.minX - FAR, first[1]]];
  for (const p of closure) {
    mainland.push(p);
    mainlandTypes.push([SHORE.r.rampW, SHORE.r.drop]);
  }
  const island = shoreline(ISLAND_CTRL, true);

  const river = dedupe(catmullRom(RIVER_CTRL, 10));
  const riverHalf = new Float64Array(river.length);
  let total = 0;
  const cum = [0];
  for (let i = 1; i < river.length; i++) {
    total += Math.hypot(river[i][0] - river[i - 1][0], river[i][1] - river[i - 1][1]);
    cum.push(total);
  }
  for (let i = 0; i < river.length; i++) {
    const fromEnd = total - cum[i];
    const k = Math.max(0, Math.min(1, 1 - fromEnd / RIVER.flareLength));
    riverHalf[i] = RIVER.halfWidth + (RIVER.mouthHalfWidth - RIVER.halfWidth) * k * k;
  }

  const districts = DISTRICTS.map((d) => ({
    id: d.id,
    name: { ko: d.ko, en: d.en },
    type: d.type,
    polygon: d.polygon.map((p) => [p[0], p[1]]),
    center: polyCentroid(d.polygon).map((v) => Math.round(v)),
  }));

  return {
    bounds: { ...BOUNDS },
    seaLevel: SEA_LEVEL,
    coast: coast.pts,
    coastTypes: coast.types,
    mainland,
    mainlandTypes,
    island: island.pts,
    islandTypes: island.types,
    river,
    riverHalf,
    breakwaters: BREAKWATERS.map((b) => ({ id: b.id, pts: densify(catmullRom(b.pts, 12), 14), crest: b.crest, half: b.half })),
    districts,
    landmarkHints: LANDMARK_HINTS,
  };
}

/** Offset of the river centreline (d > 0 = west bank, d < 0 = east bank), for the riverside roads. */
export function riverOffset(layout, d) {
  return offsetPolyline(layout.river, d);
}

/** Offset of the mainland coast towards the land (d > 0 metres inland). */
export function coastOffset(layout, d) {
  return offsetPolyline(layout.coast, -d);
}
