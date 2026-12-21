// 별포 BYEOLPO — city/gen/skeleton.js
// The hand-designed road skeleton of Byeolpo: ring expressway with the Byeolpo bridge, arterials,
// riverside / waterfront / beach streets and the island loop (GAME_PROMPT §9.C macro layout).
// Output: named junction nodes + smoothed centrelines between them. The street grids that fill the
// cells of this skeleton are generated in fill.js. Pure JS.

import { catmullRom, cumLen, filletPolyline, pointAt, tangentAt, dedupe } from './geom.js';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
/** Bridge deck height and approach ramps (§9.C: deck +28 m, grade ≤ 6 %). */
export const BRIDGE = Object.freeze({ deckY: 28, rampLength: 553, easeLength: 70 });
/** Offsets of the riverside roads from the stream centreline (m). */
const RIVER_EAST_OFFSET = 42;
const RIVER_WEST_OFFSET = 34;
/** Offsets of the Eunmorae beach road / back street from the waterline (m). */
const BEACH_ROAD_OFFSET = 68;
const BEACH_BACK_OFFSET = 160;
/** Saebyeok port: straight quay line (layout.js COAST_CTRL) and the distance of the quay road from it (m). */
const QUAY = { a: [596, 800], b: [1640, 712] };
const QUAY_ROAD_INLAND = 46;
/** Ring north-east arc (Daloreum foot): centre and radius. */
const ARC = { cx: 860, cz: -300, r: 885 };

const RING = { ko: '해안순환로', en: 'Haean Ring Road' };

const arcPt = (deg, r = ARC.r) => [ARC.cx + r * Math.cos((deg * Math.PI) / 180), ARC.cz - r * Math.sin((deg * Math.PI) / 180)];

/**
 * @typedef {Object} RoadSpec
 * @property {string} id
 * @property {{ko: string, en: string}} name
 * @property {'highway'|'arterial'|'street'|'alley'} class
 * @property {[number, number]} lanes            lanes per direction [forward, backward]
 * @property {'fillet'|'cr'} smooth
 * @property {number} [radius]                   fillet radius of unnamed via points
 * @property {(string | number[])[]} path        node names and via points ([x, z] or [x, z, radius])
 * @property {{name: string, between: [string, string], fromStart?: number, fromEnd?: number}[]} [splits]
 * @property {Record<string, {y: [number, number], structure: string}>} [elev]  per "a>b" leg
 * @property {boolean} [parking]
 * @property {boolean} [overWater]               deck over water at road level (river bridges, causeway)
 */

/**
 * @param {import('./layout.js').Layout} layout
 * @returns {{nodes: Record<string, number[]>, roads: RoadSpec[], cells: object[], voids: object[]}}
 */
export function createSkeleton(layout) {
  /** @type {Record<string, number[]>} */
  const N = {
    // --- ring junctions ---
    rS1: [-1335, 436], rS2: [-960, 414],
    rW2: [-1765, -335], rW1: [-1765, -735],
    rN4: [-1335, -1185], rN3: [-930, -1185], rN5: [-440, -1185], rN2: [80, -1185],
    rN1: arcPt(76.9), rN0: arcPt(22.6),
    rE3: [1745, -212], rE2: [1485, 412], rE1: [1160, 438],
    bW1: [-170, 716], bE1: [560, 706],
    // --- Gaon / west ---
    g1: [-1335, -740], g2: [-1335, -335], g3: [-930, -742], g4: [-930, -332], g5: [-1335, 46],
    // --- Yetgol ---
    y1: [-925, 42], y2: [-952, 332], y3: [-300, 656],
    // --- Jungang ---
    n1: [80, -655], n2: [620, -645], c4: [80, -190], c5: [620, -195], c7: [80, 206], c8: [620, 208],
    // --- east ---
    u1: [1118, -628], u2: [1130, -205], u3: [1450, -208], u5: [1140, 204], u6: [1450, 198], u7: [1450, -618],
    // --- port ---
    p2: [716, 625], p3: [700, 748], p5: [1150, 598], p6: [1478, 578], p9: [960, 610],
    // --- island ---
    i0: [40, 890], i1: [245, 918], i2: [58, 958],
  };

  // ---- river banks -------------------------------------------------------------------------
  const river = layout.river;
  const rCum = cumLen(river);
  const riverSAtZ = (z) => {
    for (let i = 0; i + 1 < river.length; i++) {
      const z0 = river[i][1], z1 = river[i + 1][1];
      if ((z0 <= z && z1 >= z) || (z0 >= z && z1 <= z)) return rCum[i] + ((rCum[i + 1] - rCum[i]) * (z - z0)) / (z1 - z0 || 1);
    }
    return z < river[0][1] ? 0 : rCum[rCum.length - 1];
  };
  /** Point at arc length s shifted by d to the right of the flow (west bank > 0, east bank < 0). */
  const bankPt = (s, d) => {
    const p = pointAt(river, rCum, s);
    const t = tangentAt(river, rCum, s);
    return [p[0] - t[1] * d, p[1] + t[0] * d];
  };
  /** Path items along one bank between two arc lengths, with named nodes at given arc lengths. */
  const bankPath = (d, s0, s1, named, step = 60) => {
    const stops = [];
    const n = Math.max(1, Math.round((s1 - s0) / step));
    for (let i = 0; i <= n; i++) stops.push({ s: s0 + ((s1 - s0) * i) / n });
    for (const nm of named) {
      // replace the regular stop next to a named one, so the spline has no short spans
      let k = 0;
      for (let i = 1; i < stops.length; i++) if (Math.abs(stops[i].s - nm.s) < Math.abs(stops[k].s - nm.s)) k = i;
      stops[k] = { s: nm.s, name: nm.name };
    }
    stops.sort((a, b) => a.s - b.s);
    return stops.map((st) => {
      const p = bankPt(st.s, d);
      if (st.name) {
        N[st.name] = p;
        return st.name;
      }
      return p;
    });
  };
  const sZ1 = riverSAtZ(-712), sZ2 = riverSAtZ(-262), sZ3 = riverSAtZ(32);
  const eastBank = bankPath(-RIVER_EAST_OFFSET, riverSAtZ(-1040), riverSAtZ(118), [{ s: sZ1, name: 'm1' }, { s: sZ2, name: 'm2' }, { s: sZ3, name: 'm3' }]);
  const westBankA = bankPath(RIVER_WEST_OFFSET, sZ1, sZ3, [{ s: sZ1, name: 'w1' }, { s: sZ2, name: 'w2' }, { s: sZ3, name: 'w3' }]);
  const westBankB = bankPath(RIVER_WEST_OFFSET, sZ3, riverSAtZ(292), [{ s: sZ3, name: 'w3' }]);

  // ---- Eunmorae beach roads (offsets of the waterline) ---------------------------------------
  const coast = layout.coast;
  const cCum = cumLen(coast);
  const coastSAtX = (x) => {
    for (let i = 0; i + 1 < coast.length; i++) {
      if (coast[i][0] <= x && coast[i + 1][0] >= x) return cCum[i] + ((cCum[i + 1] - cCum[i]) * (x - coast[i][0])) / (coast[i + 1][0] - coast[i][0] || 1);
    }
    return 0;
  };
  const coastPt = (s, d) => {
    const p = pointAt(coast, cCum, s);
    const t = tangentAt(coast, cCum, s);
    return [p[0] + t[1] * d, p[1] - t[0] * d]; // left of west→east = inland
  };
  const sE0 = coastSAtX(-1640), sE1 = coastSAtX(-1335), sE2 = coastSAtX(-958);
  const beachPath = (d, names) => {
    const out = [];
    const stops = [sE0, (sE0 + sE1) / 2, sE1, sE1 + (sE2 - sE1) / 3, sE1 + ((sE2 - sE1) * 2) / 3, sE2];
    const nameAt = { 0: names[0], 2: names[1], 5: names[2] };
    stops.forEach((s, i) => {
      const p = coastPt(s, d);
      if (nameAt[i]) {
        N[nameAt[i]] = p;
        out.push(nameAt[i]);
      } else out.push(p);
    });
    return out;
  };
  const beachRoad = beachPath(BEACH_ROAD_OFFSET, ['e0', 'e1', 'e2']);
  const backStreet = beachPath(BEACH_BACK_OFFSET, ['e0n', 'e1n', 'e2n']);
  // keep the arterials' southern legs straight: line the crossings up with the avenues
  N.e1n[0] = N.e1[0] = -1335;
  N.e2n[0] = -959;
  N.e2[0] = -957;

  // ---- port quay road: a fixed distance inland of the straight quay --------------------------------
  const quayPt = (x, inland) => {
    const [ax, az] = QUAY.a, [bx, bz] = QUAY.b;
    const L = Math.hypot(bx - ax, bz - az);
    const t = (x - ax) / (bx - ax);
    return [ax + (bx - ax) * t + ((bz - az) / L) * inland, az + (bz - az) * t - ((bx - ax) / L) * inland];
  };
  N.q0 = quayPt(958, QUAY_ROAD_INLAND);
  N.q1 = quayPt(1156, QUAY_ROAD_INLAND);
  const q2 = quayPt(1500, QUAY_ROAD_INLAND);

  // ---- ring arc via points --------------------------------------------------------------------
  const arcVia = (deg) => [...arcPt(deg), ARC.r];

  /** @type {RoadSpec[]} */
  const roads = [
    // ===== 해안순환로 (ring expressway) =====
    {
      id: 'ring', name: RING, class: 'highway', lanes: [3, 3], smooth: 'fillet', radius: 130,
      path: ['rS2', [-1150, 432, 400], 'rS1', [-1480, 428, 400], [-1765, 414], 'rW2', 'rW1', [-1765, -1185], 'rN4', 'rN3', 'rN5', 'rN2',
        arcVia(90), arcVia(82.5), 'rN1', arcVia(67.5), arcVia(60), arcVia(52.5), arcVia(45), arcVia(37.5), arcVia(30), 'rN0', arcVia(15), arcVia(7.5), arcVia(0),
        'rE3', [1745, 398], 'rE2', 'rE1'],
    },
    {
      id: 'ring_west_approach', name: RING, class: 'highway', lanes: [3, 3], smooth: 'fillet', radius: 180,
      path: ['rS2', [-820, 420], [-610, 708], 'bW1'],
      splits: [{ name: 'bW0', between: ['rS2', 'bW1'], fromEnd: BRIDGE.rampLength }],
      elev: { 'bW0>bW1': { y: [0, BRIDGE.deckY], structure: 'ramp' } },
    },
    {
      id: 'byeolpo_bridge', name: { ko: '별포대교', en: 'Byeolpo Bridge' }, class: 'highway', lanes: [3, 3], smooth: 'fillet',
      path: ['bW1', 'bE1'],
      elev: { 'bW1>bE1': { y: [BRIDGE.deckY, BRIDGE.deckY], structure: 'bridge' } },
    },
    {
      id: 'ring_east_approach', name: RING, class: 'highway', lanes: [3, 3], smooth: 'cr',
      path: ['bE1', [700, 704], [830, 652], [930, 570], [1010, 488], [1085, 444], 'rE1'],
      splits: [{ name: 'bE0', between: ['bE1', 'rE1'], fromStart: BRIDGE.rampLength }],
      elev: { 'bE1>bE0': { y: [BRIDGE.deckY, 0], structure: 'ramp' } },
    },

    // ===== north–south arterials =====
    { id: 'gaon_daero', name: { ko: '가온대로', en: 'Gaon-daero' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['rN4', [-1312, -960], 'g1', [-1368, -540], 'g2', [-1312, -150], 'g5', [-1352, 240], 'rS1', 'e1n', 'e1'] },
    { id: 'eunmorae_ro', name: { ko: '은모래로', en: 'Eunmorae-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['rN3', 'g3', [-908, -540], 'g4', [-934, -150], 'y1', 'y2', 'rS2', 'e2n', 'e2'] },
    { id: 'mirinae_ro', name: { ko: '미리내로', en: 'Mirinae-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['rN5', ...eastBank, [-392, 196], [-318, 207], [-180, 206], 'c7'] },
    { id: 'byeolbit_daero', name: { ko: '별빛대로', en: 'Byeolbit-daero' }, class: 'arterial', lanes: [3, 3], smooth: 'fillet',
      path: ['rN2', 'n1', 'c4', 'c7'] },
    { id: 'hanbyeol_ro', name: { ko: '한별로', en: 'Hanbyeol-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'fillet',
      path: ['n2', 'c5', 'c8'] },
    { id: 'saebyeokhang_ro', name: { ko: '새벽항로', en: 'Saebyeokhang-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['c8', [664, 318], [708, 430], [718, 530], 'p2', 'p3'] },
    { id: 'musoe_ro', name: { ko: '무쇠로', en: 'Musoe-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['rN1', [1088, -900], 'u1', 'u2', 'u5', 'rE1', 'p5'] },
    { id: 'gongdan_ro', name: { ko: '공단로', en: 'Gongdan-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['u7', 'u3', 'u6', 'rE2', 'p6'] },

    // ===== east–west arterials =====
    { id: 'daloreum_ro', name: { ko: '달오름로', en: 'Daloreum-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['rW1', 'g1', 'g3', 'w1', 'm1', [-190, -688], 'n1', 'n2', 'u1', 'u7', 'rN0'], overWaterLegs: ['w1>m1'] },
    { id: 'byeolpo_daero_w', name: { ko: '별포대로', en: 'Byeolpo-daero' }, class: 'arterial', lanes: [2, 2], smooth: 'cr',
      path: ['rW2', 'g2', 'g4', [-720, -306], 'w2', 'm2'], overWaterLegs: ['w2>m2'] },
    { id: 'byeolpo_daero', name: { ko: '별포대로', en: 'Byeolpo-daero' }, class: 'arterial', lanes: [3, 3], smooth: 'cr',
      path: ['m2', [-330, -212], [-150, -192], 'c4', 'c5'] },
    { id: 'byeolpo_daero_e', name: { ko: '별포대로', en: 'Byeolpo-daero' }, class: 'arterial', lanes: [2, 2], smooth: 'fillet',
      path: ['c5', 'u2', 'u3', 'rE3'] },
    { id: 'yetgol_ro', name: { ko: '옛골로', en: 'Yetgol-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'fillet',
      path: ['g5', 'y1', 'w3', 'm3'], overWaterLegs: ['w3>m3'] },
    { id: 'haean_daero', name: { ko: '해안대로', en: 'Haean-daero' }, class: 'arterial', lanes: [2, 2], smooth: 'fillet',
      path: ['c7', 'c8', 'u5', 'u6'] },
    { id: 'saebyeok_ro', name: { ko: '새벽로', en: 'Saebyeok-ro' }, class: 'arterial', lanes: [2, 2], smooth: 'fillet',
      path: ['p2', 'p9', 'p5', 'p6'] },

    // ===== streets that shape the waterfronts =====
    { id: 'cheonbyeon_gil', name: { ko: '천변길', en: 'Cheonbyeon-gil' }, class: 'street', lanes: [1, 1], smooth: 'cr',
      path: westBankA },
    { id: 'pogu_gil', name: { ko: '포구길', en: 'Pogu-gil' }, class: 'street', lanes: [1, 1], smooth: 'cr', parking: true,
      path: [...westBankB, [-356, 384], [-338, 450], [-314, 530], [-300, 592], 'y3'] },
    { id: 'namhang_gil', name: { ko: '남항길', en: 'Namhang-gil' }, class: 'street', lanes: [1, 1], smooth: 'fillet', radius: 45,
      path: ['y2', [-806, 336], [-574, 656], 'y3'] },
    { id: 'byeolseom_gil', name: { ko: '별섬길', en: 'Byeolseom-gil' }, class: 'street', lanes: [1, 1], smooth: 'fillet', radius: 60,
      path: ['y3', [-262, 716], [-232, 752], 'i0'], overWaterLegs: ['y3>i0'] },
    { id: 'byeolseom_loop', name: { ko: '별섬순환길', en: 'Byeolseom Loop' }, class: 'street', lanes: [1, 1], smooth: 'cr', parking: true,
      path: ['i0', [105, 858], [190, 864], 'i1', [205, 978], [125, 992], 'i2', 'i0'] },
    { id: 'haebyeon_ro', name: { ko: '은모래해변로', en: 'Eunmorae Beach Road' }, class: 'street', lanes: [1, 1], smooth: 'cr', parking: true,
      path: beachRoad },
    { id: 'eunmorae_gil', name: { ko: '은모래길', en: 'Eunmorae-gil' }, class: 'street', lanes: [1, 1], smooth: 'cr',
      path: backStreet },
    { id: 'eunmorae_seo_gil', name: { ko: '은모래서길', en: 'Eunmorae-seo-gil' }, class: 'street', lanes: [1, 1], smooth: 'fillet',
      path: ['e0', 'e0n'] },
    { id: 'eosijang_gil', name: { ko: '어시장길', en: 'Eosijang-gil' }, class: 'street', lanes: [1, 1], smooth: 'fillet', radius: 26, parking: true,
      path: ['p3', 'q0'] },
    { id: 'budu_gil', name: { ko: '부두길', en: 'Budu-gil' }, class: 'street', lanes: [1, 1], smooth: 'fillet', radius: 30,
      path: ['q0', 'q1', q2, 'p6'] },
    { id: 'budu_1_gil', name: { ko: '부두1길', en: 'Budu 1-gil' }, class: 'street', lanes: [1, 1], smooth: 'fillet',
      path: ['p9', 'q0'] },
    { id: 'budu_2_gil', name: { ko: '부두2길', en: 'Budu 2-gil' }, class: 'street', lanes: [1, 1], smooth: 'fillet',
      path: ['p5', 'q1'] },
  ];

  /** Fill style / land-use overrides for skeleton cells: the cell containing `p` gets them. */
  const cells = [
    { p: [-700, -960], style: 'none', use: 'park' },
    { p: [-500, -500], style: 'none', use: 'river' },
    { p: [-505, -110], style: 'none', use: 'river' },
    { p: [-500, 688], style: 'none', use: 'buffer' },
    { p: [-740, -540], style: 'gaonE' },
    { p: [-1550, -100], style: 'gaonS' }, { p: [-1130, -150], style: 'gaonS' }, { p: [-740, -150], style: 'gaonS' },
    { p: [-1130, 230], style: 'eunmorae' },
    { p: [-1480, 535], style: 'beach' }, { p: [-1140, 535], style: 'beach' },
    { p: [-180, -940], style: 'jungangN' }, { p: [560, -900], style: 'jungangN' },
    { p: [870, -420], style: 'midtown' }, { p: [870, 0], style: 'midtown' },
    { p: [1330, -830], style: 'daloreum' },
    { p: [900, 380], style: 'saebyeok' },
    { p: [1000, 560], style: 'none', use: 'warehouse' },
    { p: [1320, 505], style: 'none', use: 'warehouse' },
    { p: [800, 690], style: 'none', use: 'market' },
    { p: [1050, 665], style: 'none', use: 'port' }, { p: [1310, 640], style: 'none', use: 'port' },
    { p: [745, 648], style: 'none', use: 'buffer' },
    { p: [140, 925], style: 'none', use: 'landmark' },
  ];

  /** Lattice segments whose midpoint falls inside one of these circles are left out (big lots). */
  const voids = [
    { x: 150, z: -130, r: 52, use: 'tower' },
    { x: -170, z: -300, r: 48, use: 'cityhall' },
    { x: 350, z: -520, r: 56, use: 'station' },
    { x: -250, z: 80, r: 58, use: 'arena' },
    { x: -1120, z: -560, r: 70, use: 'park' },
    { x: -1560, z: -900, r: 60, use: 'school' },
  ];

  return { nodes: N, roads, cells, voids };
}

/**
 * Turns the specs into smoothed centreline edges between named nodes.
 * @returns {{nodes: {name: string, x: number, z: number}[], edges: object[]}}
 */
export function buildSkeletonEdges(skel) {
  const nodeIndex = new Map();
  const nodes = [];
  const nodeId = (name) => {
    if (!nodeIndex.has(name)) {
      const p = skel.nodes[name];
      if (!p) throw new Error(`skeleton: unknown node "${name}"`);
      nodeIndex.set(name, nodes.length);
      nodes.push({ name, x: p[0], z: p[1] });
    }
    return nodeIndex.get(name);
  };
  const edges = [];
  for (const spec of skel.roads) {
    // control polyline; remember which control points are named nodes
    const ctrl = [];
    const names = [];
    const radii = [];
    for (const item of spec.path) {
      if (typeof item === 'string') {
        const p = skel.nodes[item];
        if (!p) throw new Error(`skeleton: road ${spec.id} references unknown node "${item}"`);
        ctrl.push([p[0], p[1]]);
        names.push(item);
        radii.push(0);
      } else {
        ctrl.push([item[0], item[1]]);
        names.push(null);
        radii.push(item[2] ?? spec.radius ?? 60);
      }
    }
    if (!names[0] || !names[names.length - 1]) throw new Error(`skeleton: road ${spec.id} must start and end at named nodes`);
    const smooth = spec.smooth === 'cr' ? catmullRom(ctrl, 8) : filletPolyline(ctrl, (i) => radii[i]);
    // cut at the named nodes (their coordinates survive smoothing exactly)
    let from = 0;
    let prevName = names[0];
    let cursor = 0;
    for (let k = 1; k < ctrl.length; k++) {
      if (!names[k]) continue;
      const target = ctrl[k];
      let hit = -1;
      for (let i = cursor + 1; i < smooth.length; i++) {
        if (Math.abs(smooth[i][0] - target[0]) < 1e-6 && Math.abs(smooth[i][1] - target[1]) < 1e-6) {
          hit = i;
          break;
        }
      }
      if (hit < 0) throw new Error(`skeleton: lost node ${names[k]} while smoothing ${spec.id}`);
      let pts = dedupe(smooth.slice(from, hit + 1).map((p) => [p[0], p[1]]));
      const legs = [{ a: prevName, b: names[k], pts }];
      // computed split nodes (ramp ends)
      for (const sp of spec.splits || []) {
        if (sp.between[0] !== prevName || sp.between[1] !== names[k]) continue;
        const cum = cumLen(pts);
        const total = cum[cum.length - 1];
        const s = sp.fromStart !== undefined ? sp.fromStart : total - sp.fromEnd;
        if (!(s > 20 && s < total - 20)) throw new Error(`skeleton: split ${sp.name} outside ${spec.id}`);
        const p = pointAt(pts, cum, s);
        skel.nodes[sp.name] = p;
        const head = [];
        const tail = [p];
        for (let i = 0; i < pts.length; i++) (cum[i] < s - 0.5 ? head : cum[i] > s + 0.5 ? tail : []).push(pts[i]);
        head.push(p);
        legs.length = 0;
        legs.push({ a: prevName, b: sp.name, pts: head }, { a: sp.name, b: names[k], pts: tail });
      }
      for (const leg of legs) {
        const key = `${leg.a}>${leg.b}`;
        const elev = spec.elev && spec.elev[key];
        edges.push({
          a: nodeId(leg.a), b: nodeId(leg.b), pts: leg.pts, spec: spec.id, class: spec.class, lanes: spec.lanes, name: spec.name,
          elev: elev ? elev.y : null, structure: elev ? elev.structure : null,
          overWater: !!(spec.overWaterLegs && spec.overWaterLegs.includes(key)), parking: !!spec.parking,
        });
      }
      from = hit;
      cursor = hit;
      prevName = names[k];
    }
  }
  return { nodes, edges };
}
