// 별포 BYEOLPO — city/gen/fill.js
// Street fill of one skeleton cell: a district-wide lattice (own angle, spacing, class pattern and
// irregularity per district — GAME_PROMPT §9.C "격자 방향은 지구마다 다르게") clipped to the cell.
// Lattice lines are global per style, so neighbouring cells of one district line up across the
// arterial between them. Pure JS.

import { distToPolyBoundary, hash01, pointInPoly, rayPolygon, segCrossesPoly } from './geom.js';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
const DEG = Math.PI / 180;
/** Lattice extent generated per style (covers the whole map at any rotation). */
const LATTICE_RANGE = 2600;
/** A boundary met at less than this angle is joined at the nearest boundary point instead. */
const MIN_INCIDENCE = 58 * DEG;
/** Lattice nodes keep this distance from cell sides that cannot be joined (m). */
const CLEAR_HIGHWAY = 62;
const CLEAR_ELEVATED = 40;
const CLASS_RANK = { alley: 0, street: 1, arterial: 2, highway: 3 };
/** A line end is joined to the cell boundary when the boundary is within this many spacings. */
const MAX_STUB_FACTOR = 2.2;
/** 'rungs' cells: shortest cross street worth building (m). */
const MIN_RUNG = 45;

/**
 * District fill styles. angle: lattice rotation (deg, + = clockwise on the map); u / v: spacing
 * range of the two line families (m); streetEvery (or streetEveryU / streetEveryV per family):
 * every n-th line is a street, the rest alleys; jitter: per-node displacement (m); remove: share of
 * lattice segments left out. mode 'rungs': one family only, as cross streets of a strip;
 * mode 'polar': family 0 = rays from polar.cx/cz (u = arc length at rRef), family 1 = arcs (v = radius).
 */
export const STYLES = {
  jungang: { angle: 0, u: [118, 140], v: [100, 120], jitter: 0, remove: 0.05, name: { ko: '중앙', en: 'Jungang' }, parking: 0.15 },
  jungangN: { angle: 5, u: [104, 128], v: [88, 108], jitter: 2, remove: 0.1, name: { ko: '북중앙', en: 'Bukjungang' }, parking: 0.5 },
  midtown: { angle: -7, u: [108, 134], v: [92, 114], jitter: 1.5, remove: 0.1, name: { ko: '동중앙', en: 'Dongjungang' }, parking: 0.5 },
  yetgol: { angle: 20, u: [46, 60], v: [50, 66], jitter: 3.5, remove: 0.2, removeStreet: 0.02, streetEvery: 3, name: { ko: '옛골', en: 'Yetgol' }, parking: 0.2 },
  eunmorae: { angle: 3, u: [96, 124], v: [74, 92], jitter: 1.5, remove: 0.08, name: { ko: '은모래', en: 'Eunmorae' }, parking: 0.6 },
  beach: { angle: 2, u: [104, 138], v: [400, 400], mode: 'rungs', jitter: 0, remove: 0, name: { ko: '해변', en: 'Haebyeon' }, parking: 0.7 },
  gaon: { angle: -7, u: [170, 202], v: [152, 182], jitter: 0, remove: 0, name: { ko: '가온', en: 'Gaon' }, parking: 0.3 },
  gaonE: { angle: -7, u: [150, 180], v: [130, 160], jitter: 0, remove: 0.06, name: { ko: '가온동', en: 'Gaondong' }, parking: 0.4 },
  gaonS: { angle: -3, u: [128, 158], v: [112, 136], jitter: 1.5, remove: 0.1, name: { ko: '가온남', en: 'Gaonnam' }, parking: 0.5 },
  musoe: { angle: 8, u: [172, 208], v: [150, 186], jitter: 0, remove: 0, name: { ko: '무쇠', en: 'Musoe' }, parking: 0.2 },
  // hillside quarter at the foot of Daloreum: contour streets concentric with the ring arc, lanes running uphill
  daloreum: { mode: 'polar', polar: { cx: 860, cz: -300, rRef: 700 }, angle: 0, u: [80, 104], v: [62, 80], jitter: 2.5, remove: 0.14, removeStreet: 0.04, streetEveryU: 2,
    name: { ko: '달오름', en: 'Daloreum' }, parking: 0.3 },
  saebyeok: { angle: -4.8, u: [150, 185], v: [104, 128], jitter: 0, remove: 0.05, name: { ko: '새벽', en: 'Saebyeok' }, parking: 0.4 },
};

/** Default style per district id (cells without an explicit override). */
export const DISTRICT_STYLE = {
  jungang: 'jungang', yetgol: 'yetgol', saebyeok: 'saebyeok', eunmorae: 'eunmorae', gaon: 'gaon', musoe: 'musoe', daloreum: 'daloreum', byeolseom: 'none',
};

/**
 * Global lattice of a style: sorted line offsets of both families.
 * @param {string} styleName @param {import('../../core/rng.js').Rng} rng
 */
export function makeLattice(styleName, rng) {
  const st = STYLES[styleName];
  const r = rng.fork(`lattice:${styleName}`);
  const gen = (range, fam) => {
    const lines = [];
    let pos = -LATTICE_RANGE + r.range(0, range[1]);
    let k = 0;
    while (pos < LATTICE_RANGE) {
      const every = fam === 0 ? st.streetEveryU ?? st.streetEvery : st.streetEveryV ?? st.streetEvery;
      const cls = every ? (k % every === (fam === 0 ? 1 : 0) ? 'street' : 'alley') : 'street';
      lines.push({ pos, cls, k, parking: cls === 'street' && r.chance(st.parking ?? 0) });
      pos += r.range(range[0], range[1]);
      k++;
    }
    return lines;
  };
  const cos = Math.cos(st.angle * DEG), sin = Math.sin(st.angle * DEG);
  return {
    style: st, styleName, cos, sin,
    u: gen(st.u, 0), v: gen(st.v, 1),
    seed: Math.floor(r.next() * 0x7fffffff),
  };
}

/** Lattice coordinates of a style: (u, v) ↔ (x, z) and the four line directions at a point. */
function makeFrame(lat) {
  const st = lat.style;
  if (st.mode === 'polar') {
    const { cx, cz, rRef } = st.polar;
    return {
      toUV(x, z) {
        const dx = x - cx, dz = z - cz;
        return [Math.atan2(-dz, dx) * rRef, Math.hypot(dx, dz)];
      },
      pos(u, v) {
        const th = u / rRef;
        return [cx + v * Math.cos(th), cz - v * Math.sin(th)];
      },
      dirs(x, z) {
        const dx = x - cx, dz = z - cz;
        const r = Math.hypot(dx, dz) || 1;
        const c = dx / r, s = -dz / r;
        return [[-s, -c, 1], [s, c, 1], [c, -s, 0], [-c, s, 0]];
      },
    };
  }
  const { cos, sin } = lat;
  // +u (family 1 line), −u, +v (family 0 line), −v
  const D = [[cos, sin, 1], [-cos, -sin, 1], [-sin, cos, 0], [sin, -cos, 0]];
  return { toUV: (x, z) => [x * cos + z * sin, -x * sin + z * cos], pos: (u, v) => [u * cos - v * sin, u * sin + v * cos], dirs: () => D };
}

/**
 * @param {{polygon: number[][], segEdge: number[]}} cell   skeleton face
 * @param {ReturnType<typeof makeLattice>} lat
 * @param {object[]} skelEdges   skeleton edges (class, elevated) indexed by cell.segEdge
 * @param {{x: number, z: number, r: number}[]} voids
 * @returns {{nodes: object[], edges: object[], stubs: object[]}}
 */
export function fillCell(cell, lat, skelEdges, voids) {
  const poly = cell.polygon;
  const st = lat.style;
  const { cos, sin } = lat;
  const frame = makeFrame(lat);
  const minSpacing = Math.min(st.u[0], st.v[0]);
  const clearJoin = st.depth ?? Math.max(22, 0.5 * minSpacing);
  const maxStub = MAX_STUB_FACTOR * Math.max(st.u[1], st.v[1]);

  // per boundary segment: can lattice lines be joined to it, and how far nodes stay away
  const segInfo = cell.segEdge.map((ei) => {
    const e = skelEdges[ei];
    if (e.elevated) return { edge: ei, rank: -1, clear: CLEAR_ELEVATED };
    if (e.class === 'highway') return { edge: ei, rank: -1, clear: CLEAR_HIGHWAY };
    return { edge: ei, rank: CLASS_RANK[e.class], clear: clearJoin };
  });

  // lattice index ranges covering the cell
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (const p of poly) {
    const [u, v] = frame.toUV(p[0], p[1]);
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const us = lat.u.filter((l) => l.pos > uMin && l.pos < uMax);
  const vs = lat.v.filter((l) => l.pos > vMin && l.pos < vMax);
  const nu = us.length, nv = vs.length;

  const lineName = (fam, line) => {
    const num = fam === 0 ? 2 * (line.k % 60) + 1 : 2 * (line.k % 60) + 2;
    return { ko: `${st.name.ko}${num}길`, en: `${st.name.en} ${num}-gil` };
  };

  if (st.mode === 'rungs') {
    // ladder cells (beach strip): every u-line becomes one cross street from side to side
    const nodes = [];
    const stubs = [];
    for (const line of us) {
      // crossings of the infinite line u = pos with the boundary, as parameters along +v
      const ox = line.pos * cos, oz = line.pos * sin;
      const dx = -sin, dz = cos;
      const hits = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const t = ((a[0] - ox) * ez - (a[1] - oz) * ex) / den;
        const w = ((a[0] - ox) * dz - (a[1] - oz) * dx) / den;
        if (w >= 0 && w < 1) hits.push({ t, seg: k });
      }
      hits.sort((p, q) => p.t - q.t);
      let best = null;
      for (let k = 0; k + 1 < hits.length; k += 2) if (!best || hits[k + 1].t - hits[k].t > best[1].t - best[0].t) best = [hits[k], hits[k + 1]];
      if (!best || best[1].t - best[0].t < MIN_RUNG) continue;
      if (best.some((h) => segInfo[h.seg].rank < 0 || CLASS_RANK[line.cls] < segInfo[h.seg].rank - 1)) continue;
      const tm = (best[0].t + best[1].t) / 2;
      const node = nodes.length;
      nodes.push({ x: ox + dx * tm, z: oz + dz * tm, i: line.k, j: 0 });
      for (const h of best) {
        stubs.push({ node, x: ox + dx * h.t, z: oz + dz * h.t, skelEdge: segInfo[h.seg].edge, cls: line.cls, name: lineName(0, line), parking: line.parking, line: `${lat.styleName}:0:${line.k}` });
      }
    }
    return { nodes, edges: [], stubs };
  }

  const nodes = [];
  const grid = new Int32Array(nu * nv).fill(-1);
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      let [x, z] = frame.pos(us[i].pos, vs[j].pos);
      if (st.jitter) {
        x += (hash01(us[i].k, vs[j].k, lat.seed) * 2 - 1) * st.jitter;
        z += (hash01(us[i].k, vs[j].k, lat.seed + 77) * 2 - 1) * st.jitter;
      }
      if (!pointInPoly(x, z, poly)) continue;
      const near = distToPolyBoundary(x, z, poly);
      if (near.d < segInfo[near.seg].clear) continue;
      grid[i * nv + j] = nodes.length;
      nodes.push({ x, z, i, j });
    }
  }

  const inVoid = (x, z) => {
    for (const vd of voids) if ((x - vd.x) * (x - vd.x) + (z - vd.z) * (z - vd.z) < vd.r * vd.r) return true;
    return false;
  };
  const edges = [];
  const linked = new Set(); // "a|dir" pairs that have a lattice neighbour (even if the segment was removed)
  const addEdge = (a, b, fam, line, key) => {
    const A = nodes[a], B = nodes[b];
    if (segCrossesPoly(A.x, A.z, B.x, B.z, poly)) return false;
    const removeP = line.cls === 'street' && st.removeStreet !== undefined ? st.removeStreet : st.remove;
    const removed = hash01(key, fam, lat.seed + 5) < removeP || inVoid((A.x + B.x) / 2, (A.z + B.z) / 2);
    if (!removed) edges.push({ a, b, cls: line.cls, name: lineName(fam, line), parking: line.parking, line: `${lat.styleName}:${fam}:${line.k}` });
    return true;
  };
  // family 0: lines of constant u (index i), running along v
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j + 1 < nv; j++) {
      const a = grid[i * nv + j], b = grid[i * nv + j + 1];
      if (a < 0 || b < 0) continue;
      if (addEdge(a, b, 0, us[i], us[i].k * 4099 + vs[j].k)) {
        linked.add(`${a}|2`);
        linked.add(`${b}|3`);
      }
    }
  }
  // family 1: lines of constant v (index j), running along u
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i + 1 < nu; i++) {
      const a = grid[i * nv + j], b = grid[(i + 1) * nv + j];
      if (a < 0 || b < 0) continue;
      if (addEdge(a, b, 1, vs[j], vs[j].k * 4099 + us[i].k + 1e6)) {
        linked.add(`${a}|0`);
        linked.add(`${b}|1`);
      }
    }
  }

  // stubs: from the outermost node of every line to the cell boundary
  const stubs = [];
  const STEP = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let a = 0; a < nodes.length; a++) {
    const nd = nodes[a];
    const dirs = frame.dirs(nd.x, nd.z);
    for (let d = 0; d < 4; d++) {
      if (linked.has(`${a}|${d}`)) continue;
      const fam = dirs[d][2];
      const line = fam === 0 ? us[nd.i] : vs[nd.j];
      const hit = rayPolygon(nd.x, nd.z, dirs[d][0], dirs[d][1], poly);
      if (!hit || hit.t > maxStub) continue;
      // the line may continue behind a gap (a node too close to a side boundary): leave the gap open
      let blocked = false;
      for (let k = 1; !blocked; k++) {
        const i2 = nd.i + STEP[d][0] * k, j2 = nd.j + STEP[d][1] * k;
        if (i2 < 0 || j2 < 0 || i2 >= nu || j2 >= nv) break;
        const other = grid[i2 * nv + j2];
        if (other >= 0 && Math.hypot(nodes[other].x - nd.x, nodes[other].z - nd.z) < hit.t + 1) blocked = true;
      }
      if (blocked) continue;
      let info = segInfo[hit.seg];
      let hx = hit.x, hz = hit.z, seg = hit.seg;
      if (info.rank < 0) continue;
      // boundary direction at the hit
      const p0 = poly[seg], p1 = poly[(seg + 1) % poly.length];
      const bl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      const sinInc = Math.abs(dirs[d][0] * (p1[1] - p0[1]) - dirs[d][1] * (p1[0] - p0[0])) / bl;
      if (sinInc < Math.sin(MIN_INCIDENCE)) {
        // too oblique: meet the boundary at its nearest point instead (a short perpendicular link)
        const near = distToPolyBoundary(nd.x, nd.z, poly);
        const q0 = poly[near.seg], q1 = poly[(near.seg + 1) % poly.length];
        const ex = q1[0] - q0[0], ez = q1[1] - q0[1];
        let t = ((nd.x - q0[0]) * ex + (nd.z - q0[1]) * ez) / (ex * ex + ez * ez || 1);
        t = Math.max(0, Math.min(1, t));
        const nx = q0[0] + ex * t, nz = q0[1] + ez * t;
        // only when that point lies roughly ahead of the line
        if ((nx - nd.x) * dirs[d][0] + (nz - nd.z) * dirs[d][1] < 0.5 * near.d) continue;
        info = segInfo[near.seg];
        if (info.rank < 0 || near.d > maxStub) continue;
        hx = nx;
        hz = nz;
        seg = near.seg;
      }
      // alleys do not open onto arterials
      if (CLASS_RANK[line.cls] < info.rank - 1) continue;
      stubs.push({ node: a, x: hx, z: hz, skelEdge: info.edge, cls: line.cls, name: lineName(fam, line), parking: line.parking, line: `${lat.styleName}:${fam}:${line.k}` });
    }
  }
  return { nodes, edges, stubs };
}
