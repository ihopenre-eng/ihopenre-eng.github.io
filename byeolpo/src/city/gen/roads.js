// 별포 BYEOLPO — city/gen/roads.js
// Road network: skeleton (skeleton.js) + district street fills (fill.js) → one clean planar graph
// of nodes and centreline edges with the class table of GAME_PROMPT §9.C. Pure JS.

import { cumLen, dedupe, filletPolyline, nearestOnPolyline, pointAt, pointInPoly, polyCentroid, polyLen, polylineCrossings, subPolyline } from './geom.js';
import { BRIDGE, buildSkeletonEdges, createSkeleton } from './skeleton.js';
import { traceFaces } from './planar.js';
import { DISTRICT_STYLE, STYLES, fillCell, makeLattice } from './fill.js';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
const KMH = 1 / 3.6;
/** Road standards (§9.C). width = carriageway (curb to curb); sidewalks come on top of it. */
export const ROAD_CLASS = Object.freeze({
  highway: { rank: 3, laneWidth: 3.5, median: 1.0, shoulder: 1.5, sidewalk: 0, speed: 80 * KMH },
  arterial: { rank: 2, laneWidth: 3.3, median: 0.5, medianWide: 2.0, shoulder: 0, sidewalk: 4.0, sidewalkWide: 5.0, speed: 50 * KMH },
  street: { rank: 1, laneWidth: 3.2, median: 0, shoulder: 0, sidewalk: 3.0, sidewalkParking: 2.5, parkingWidth: 2.2, speed: 40 * KMH },
  alley: { rank: 0, laneWidth: 2.8, median: 0, shoulder: 0, sidewalk: 0, speed: 20 * KMH },
});
/** Joining fill streets to a skeleton edge: clearance from its ends, spacing, merge window (m). */
const STITCH = {
  arterial: { endClear: 56, minGap: 58, mergeWin: 30 },
  street: { endClear: 34, minGap: 34, mergeWin: 18 },
};
/** Degree-2 nodes turning less than this are dissolved into one edge (rad). */
const MERGE_MAX_TURN = (32 * Math.PI) / 180;
/** Fillet radius for kinks inside merged fill edges (m). */
const KINK_RADIUS = 24;
/** Minimum clearance for a ground road passing under an elevated one (m). */
const MIN_UNDERPASS = 5.5;

/** Height profile of a ramp: eased constant grade. t = s / L, returns 0..1. */
function rampProfile(s, L, ease) {
  const T = Math.min(ease, L / 2 - 1e-3);
  const g = 1 / (L - T);
  if (s <= 0) return 0;
  if (s >= L) return 1;
  if (s < T) return (g * s * s) / (2 * T);
  if (s <= L - T) return g * (s - T / 2);
  return 1 - (g * (L - s) * (L - s)) / (2 * T);
}

/**
 * @param {import('./layout.js').Layout} layout
 * @param {import('../../core/rng.js').Rng} rng
 * @returns {{nodes: object[], edges: object[], cells: object[], stats: object, skeleton: object}}
 */
export function buildRoads(layout, rng) {
  const stats = { warnings: [] };
  const skel = createSkeleton(layout);
  const { nodes: sNodes, edges: sEdges } = buildSkeletonEdges(skel);
  for (const e of sEdges) e.elevated = !!e.elev;

  // ---- skeleton sanity: ground edges must not cross each other --------------------------------
  for (let i = 0; i < sEdges.length; i++) {
    for (let j = i + 1; j < sEdges.length; j++) {
      const A = sEdges[i], B = sEdges[j];
      if (A.elevated !== B.elevated) continue;
      for (const c of polylineCrossings(A.pts, B.pts)) {
        const nearEnd = (e) => Math.min(Math.hypot(c.x - e.pts[0][0], c.z - e.pts[0][1]), Math.hypot(c.x - e.pts[e.pts.length - 1][0], c.z - e.pts[e.pts.length - 1][1]));
        if (nearEnd(A) < 1 && nearEnd(B) < 1) continue;
        throw new Error(`roads: skeleton edges cross without a node: ${A.spec} × ${B.spec} at (${c.x.toFixed(0)}, ${c.z.toFixed(0)})`);
      }
    }
  }

  // ---- cells ------------------------------------------------------------------------------------
  const { faces, crossings } = traceFaces(sNodes, sEdges);
  const districtAt = (x, z) => {
    for (const d of layout.districts) if (pointInPoly(x, z, d.polygon)) return d.id;
    return null;
  };
  const lattices = new Map();
  const cells = faces.map((f, idx) => {
    const c = polyCentroid(f.polygon);
    let style = null, use = null;
    for (const ov of skel.cells) {
      if (pointInPoly(ov.p[0], ov.p[1], f.polygon)) {
        style = ov.style;
        use = ov.use || null;
        ov.hit = true;
      }
    }
    const district = districtAt(c[0], c[1]);
    if (!style) style = DISTRICT_STYLE[district] || 'none';
    return { id: idx, polygon: f.polygon, segEdge: f.segEdge, area: f.area, centroid: c, district, style, use };
  });
  for (const ov of skel.cells) if (!ov.hit) stats.warnings.push(`cell override at (${ov.p}) matches no skeleton cell`);

  // ---- fills ------------------------------------------------------------------------------------
  const fills = [];
  for (const cell of cells) {
    if (cell.style === 'none' || !STYLES[cell.style]) continue;
    if (!lattices.has(cell.style)) lattices.set(cell.style, makeLattice(cell.style, rng));
    const f = fillCell(cell, lattices.get(cell.style), sEdges, skel.voids);
    f.cell = cell.id;
    fills.push(f);
  }

  // ---- stitches: where fill streets meet skeleton edges ---------------------------------------
  const sCum = sEdges.map((e) => cumLen(e.pts));
  const perEdge = sEdges.map(() => []);
  for (const f of fills) {
    for (const st of f.stubs) {
      const e = sEdges[st.skelEdge];
      const near = nearestOnPolyline(e.pts, st.x, st.z, sCum[st.skelEdge]);
      const nd = f.nodes[st.node];
      st.s = near.s;
      st.side = nearestOnPolyline(e.pts, nd.x, nd.z).side;
      st.fill = f;
      st.ok = false;
      perEdge[st.skelEdge].push(st);
    }
  }
  const rankOf = (cls) => ROAD_CLASS[cls].rank;
  const accepted = sEdges.map(() => []);
  for (let ei = 0; ei < sEdges.length; ei++) {
    const e = sEdges[ei];
    const rule = STITCH[e.class];
    if (!rule || e.elevated || e.overWater) continue;
    const total = sCum[ei][sCum[ei].length - 1];
    const list = perEdge[ei].sort((p, q) => p.s - q.s);
    const acc = accepted[ei];
    for (const c of list) {
      if (c.s < rule.endClear || c.s > total - rule.endClear) continue;
      const last = acc[acc.length - 1];
      if (last && c.s - last.s < rule.minGap) {
        if (last.members.length === 1 && last.members[0].side !== c.side && c.s - last.members[0].s < rule.mergeWin) {
          last.members.push(c);
          last.s = (last.members[0].s + c.s) / 2;
        } else if (last.members.length === 1 && rankOf(c.cls) > rankOf(last.members[0].cls) && (acc.length < 2 || c.s - acc[acc.length - 2].s >= rule.minGap)) {
          last.members = [c];
          last.s = c.s;
        }
        continue;
      }
      acc.push({ s: c.s, members: [c] });
    }
    for (const a of acc) for (const m of a.members) m.ok = true;
  }

  // ---- assemble ---------------------------------------------------------------------------------
  /** @type {{x:number, z:number, fixed?:boolean, name?:string, dead?:boolean}[]} */
  const nodes = sNodes.map((n) => ({ x: n.x, z: n.z, fixed: true, name: n.name }));
  /** @type {any[]} */
  const edges = [];
  const attrsOf = (e) => ({ class: e.class, lanes: e.lanes, name: e.name, elev: e.elev, structure: e.structure, overWater: e.overWater, parking: e.parking, spec: e.spec });
  for (let ei = 0; ei < sEdges.length; ei++) {
    const e = sEdges[ei];
    const cum = sCum[ei];
    const total = cum[cum.length - 1];
    let from = 0;
    let fromNode = e.a;
    for (const a of accepted[ei]) {
      const p = pointAt(e.pts, cum, a.s);
      const id = nodes.length;
      nodes.push({ x: p[0], z: p[1] });
      a.node = id;
      edges.push({ a: fromNode, b: id, pts: subPolyline(e.pts, cum, from, a.s), ...attrsOf(e) });
      from = a.s;
      fromNode = id;
    }
    edges.push({ a: fromNode, b: e.b, pts: subPolyline(e.pts, cum, from, total), ...attrsOf(e) });
  }
  for (const f of fills) {
    const base = nodes.length;
    for (const n of f.nodes) nodes.push({ x: n.x, z: n.z });
    const fillAttrs = (x) => ({ class: x.cls, lanes: [1, 1], name: x.name, elev: null, structure: null, overWater: false, parking: !!x.parking, spec: null, line: x.line });
    for (const e of f.edges) {
      const A = nodes[base + e.a], B = nodes[base + e.b];
      edges.push({ a: base + e.a, b: base + e.b, pts: [[A.x, A.z], [B.x, B.z]], ...fillAttrs(e) });
    }
    f.base = base;
  }
  for (let ei = 0; ei < sEdges.length; ei++) {
    for (const a of accepted[ei]) {
      for (const m of a.members) {
        const from = m.fill.base + m.node;
        const A = nodes[from], B = nodes[a.node];
        edges.push({ a: from, b: a.node, pts: [[A.x, A.z], [B.x, B.z]], class: m.cls, lanes: [1, 1], name: m.name, elev: null, structure: null, overWater: false, parking: !!m.parking, spec: null, line: m.line });
      }
    }
  }
  stats.raw = { nodes: nodes.length, edges: edges.length, cells: cells.length, fills: fills.length };

  // ---- clean-up ---------------------------------------------------------------------------------
  const alive = new Uint8Array(edges.length).fill(1);
  const adjacency = () => {
    const adj = nodes.map(() => []);
    for (let i = 0; i < edges.length; i++) {
      if (!alive[i]) continue;
      adj[edges[i].a].push(i);
      adj[edges[i].b].push(i);
    }
    return adj;
  };
  const dirAt = (e, node) => {
    const p = e.pts;
    const n = p.length;
    const fromA = e.a === node && !(e.b === node && false);
    const a = fromA ? p[0] : p[n - 1];
    const b = fromA ? p[1] : p[n - 2];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  };

  // crossing sanity: no two ground edges may intersect away from a shared node
  const removeCrossings = () => {
    const CELL = 64;
    const grid = new Map();
    let removed = 0;
    const key = (cx, cz) => cx * 100003 + cz;
    for (let i = 0; i < edges.length; i++) {
      if (!alive[i] || edges[i].elev) continue;
      const p = edges[i].pts;
      for (let k = 0; k + 1 < p.length; k++) {
        const c0 = Math.floor(Math.min(p[k][0], p[k + 1][0]) / CELL), c1 = Math.floor(Math.max(p[k][0], p[k + 1][0]) / CELL);
        const r0 = Math.floor(Math.min(p[k][1], p[k + 1][1]) / CELL), r1 = Math.floor(Math.max(p[k][1], p[k + 1][1]) / CELL);
        for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
          const kk = key(c, r);
          let cellList = grid.get(kk);
          if (!cellList) grid.set(kk, (cellList = []));
          if (cellList[cellList.length - 1] !== i) cellList.push(i);
        }
      }
    }
    const tested = new Set();
    for (const list of grid.values()) {
      for (let x = 0; x < list.length; x++) {
        for (let y = x + 1; y < list.length; y++) {
          const i = list[x], j = list[y];
          if (!alive[i] || !alive[j]) continue;
          const pk = i < j ? i * edges.length + j : j * edges.length + i;
          if (tested.has(pk)) continue;
          tested.add(pk);
          const A = edges[i], B = edges[j];
          const shared = [A.a, A.b].filter((n) => n === B.a || n === B.b);
          let bad = false;
          for (const c of polylineCrossings(A.pts, B.pts)) {
            if (shared.some((n) => Math.hypot(c.x - nodes[n].x, c.z - nodes[n].z) < 0.5)) continue;
            bad = true;
            break;
          }
          if (!bad) continue;
          // drop the lesser road (never a skeleton edge when a fill edge can go)
          const score = (e) => (e.spec ? 100 : 0) + rankOf(e.class) * 10;
          const victim = score(A) <= score(B) ? i : j;
          alive[victim] = 0;
          removed++;
        }
      }
    }
    return removed;
  };

  const prune = () => {
    let changed = 0;
    for (;;) {
      const adj = adjacency();
      let round = 0;
      for (let n = 0; n < nodes.length; n++) {
        if (nodes[n].fixed || adj[n].length !== 1) continue;
        alive[adj[n][0]] = 0;
        round++;
      }
      changed += round;
      if (!round) break;
    }
    return changed;
  };

  const mergeDegree2 = () => {
    let merged = 0;
    for (;;) {
      const adj = adjacency();
      let round = 0;
      for (let n = 0; n < nodes.length; n++) {
        if (nodes[n].fixed || adj[n].length !== 2) continue;
        const [i, j] = adj[n];
        if (i === j) continue;
        const A = edges[i], B = edges[j];
        if (!alive[i] || !alive[j]) continue;
        if (A.class !== B.class || A.lanes[0] !== B.lanes[0] || A.lanes[1] !== B.lanes[1] || A.elev || B.elev || !!A.overWater !== !!B.overWater || !!A.spec !== !!B.spec) continue;
        if (A.a === A.b || B.a === B.b) continue;
        const da = dirAt(A, n), db = dirAt(B, n);
        const turn = Math.acos(Math.max(-1, Math.min(1, -(da[0] * db[0] + da[1] * db[1]))));
        if (turn > MERGE_MAX_TURN) continue;
        // orient: A ends at n, B starts at n
        const pa = A.b === n ? A.pts : A.pts.slice().reverse();
        const pb = B.a === n ? B.pts : B.pts.slice().reverse();
        const start = A.b === n ? A.a : A.b;
        const end = B.a === n ? B.b : B.a;
        if (start === end) continue; // would become a loop
        const keep = polyLen(pa) >= polyLen(pb) ? A : B;
        edges[i] = { ...keep, a: start, b: end, pts: dedupe(pa.concat(pb.slice(1))), parking: A.parking && B.parking };
        alive[j] = 0;
        round++;
        break; // adjacency is stale
      }
      merged += round;
      if (!round) break;
    }
    return merged;
  };

  const keepMainComponent = () => {
    const adj = adjacency();
    const seen = new Uint8Array(nodes.length);
    const stack = [0];
    seen[0] = 1;
    while (stack.length) {
      const n = stack.pop();
      for (const ei of adj[n]) {
        const o = edges[ei].a === n ? edges[ei].b : edges[ei].a;
        if (!seen[o]) {
          seen[o] = 1;
          stack.push(o);
        }
      }
    }
    let removed = 0;
    for (let i = 0; i < edges.length; i++) {
      if (alive[i] && !seen[edges[i].a]) {
        alive[i] = 0;
        removed++;
      }
    }
    return removed;
  };

  stats.crossingsRemoved = 0;
  stats.pruned = 0;
  stats.islandsRemoved = 0;
  for (let pass = 0; pass < 6; pass++) {
    const x = removeCrossings();
    const i = keepMainComponent();
    const p = prune();
    stats.crossingsRemoved += x;
    stats.islandsRemoved += i;
    stats.pruned += p;
    if (!x && !i && !p) break;
  }
  stats.merged = mergeDegree2();

  // ---- finalize ---------------------------------------------------------------------------------
  const adj = adjacency();
  const nodeMap = new Int32Array(nodes.length).fill(-1);
  const outNodes = [];
  for (let n = 0; n < nodes.length; n++) {
    if (adj[n].length === 0) continue;
    nodeMap[n] = outNodes.length;
    outNodes.push({ id: outNodes.length, x: nodes[n].x, y: 0, z: nodes[n].z, kind: 'junction', edges: [], polygon: null, ...(nodes[n].name ? { name: nodes[n].name } : {}) });
  }
  const outEdges = [];
  for (let i = 0; i < edges.length; i++) {
    if (!alive[i]) continue;
    const e = edges[i];
    const spec = ROAD_CLASS[e.class];
    let pts = e.pts;
    if (!e.spec && pts.length > 2) pts = filletPolyline(pts, KINK_RADIUS);
    pts = dedupe(pts);
    const cum = cumLen(pts);
    const len = cum[cum.length - 1];
    const fwd = e.lanes[0], back = e.lanes[1];
    const wide = e.class === 'arterial' && fwd >= 3;
    const median = wide ? spec.medianWide : spec.median;
    const parking = e.class === 'street' && e.parking ? 'both' : null;
    const sidewalk = e.elev ? 0 : e.class === 'arterial' ? (wide ? spec.sidewalkWide : spec.sidewalk) : e.class === 'street' ? (parking ? spec.sidewalkParking : spec.sidewalk) : 0;
    const width = median + spec.laneWidth * (fwd + back) + 2 * spec.shoulder + (parking ? 2 * spec.parkingWidth : 0);
    const points = pts.map((p, k) => {
      let y = 0;
      if (e.elev) y = e.elev[0] + (e.elev[1] - e.elev[0]) * (e.structure === 'ramp' ? rampProfile(cum[k], len, BRIDGE.easeLength) : cum[k] / len);
      return [p[0], y, p[1]];
    });
    const id = outEdges.length;
    const a = nodeMap[e.a], b = nodeMap[e.b];
    outEdges.push({
      id, a, b, class: e.class, points, width, lanes: { fwd, back }, laneWidth: spec.laneWidth,
      sidewalk: { left: sidewalk, right: sidewalk }, median, shoulder: spec.shoulder, speedLimit: spec.speed,
      name: e.name, len,
      ...(e.elev ? { elevated: true } : {}),
      ...(e.structure ? { structure: e.structure } : e.overWater ? { structure: 'deck' } : {}),
      ...(parking ? { parking, parkingWidth: spec.parkingWidth } : {}),
      ...(e.spec ? { road: e.spec } : {}),
    });
    outNodes[a].edges.push(id);
    outNodes[b].edges.push(id);
    if (e.elev) {
      outNodes[a].y = Math.max(outNodes[a].y, e.elev[0]);
      outNodes[b].y = Math.max(outNodes[b].y, e.elev[1]);
    }
  }
  for (const n of outNodes) n.kind = n.edges.length >= 3 ? 'junction' : n.edges.length === 2 ? 'bend' : 'deadend';

  // ---- underpass clearance ------------------------------------------------------------------------
  const under = [];
  for (const E of outEdges) {
    if (!E.elevated) continue;
    const ep = E.points.map((p) => [p[0], p[2]]);
    const ecum = cumLen(ep);
    for (const G of outEdges) {
      if (G.elevated) continue;
      for (const c of polylineCrossings(ep, G.points.map((p) => [p[0], p[2]]))) {
        const s = ecum[c.i] + (ecum[c.i + 1] - ecum[c.i]) * c.t;
        const y = E.points[c.i][1] + (E.points[c.i + 1][1] - E.points[c.i][1]) * c.t;
        if (s < 1 || s > E.len - 1) continue;
        under.push({ over: E.id, under: G.id, x: c.x, z: c.z, clearance: y });
        if (y < MIN_UNDERPASS) stats.warnings.push(`underpass clearance ${y.toFixed(1)} m at (${c.x.toFixed(0)}, ${c.z.toFixed(0)})`);
      }
    }
  }

  stats.nodes = outNodes.length;
  stats.edges = outEdges.length;
  stats.skeletonCrossings = crossings.length;
  return { nodes: outNodes, edges: outEdges, cells, underpasses: under, stats, skeleton: { voids: skel.voids } };
}
