// 별포 BYEOLPO — city/gen/planar.js
// Faces of a planar road graph (used twice: skeleton cells → street fill, final graph → blocks).
// Elevated edges may cross ground edges without a node (underpasses); such crossings become virtual
// nodes here so that every face is a simple polygon. Pure JS.

import { cumLen, polyArea, polylineCrossings, subPolyline } from './geom.js';

/** Crossings closer than this to an edge end are treated as the shared node (m). */
const END_TOLERANCE = 1.0;
/** Direction of an edge at its node is measured this far along the centreline (m). */
const ANGLE_PROBE = 2.0;

/**
 * @param {{x: number, z: number}[]} nodes
 * @param {{a: number, b: number, pts: number[][], elevated?: boolean}[]} edges
 * @returns {{faces: {polygon: number[][], segEdge: number[], half: {edge: number, fwd: boolean}[], area: number}[],
 *            crossings: {x: number, z: number, over: number, under: number}[]}}
 *   Faces with positive area are interior faces (cells / blocks); the unbounded outside is dropped.
 */
export function traceFaces(nodes, edges) {
  // ---- 1. virtual nodes where an elevated edge passes over a ground edge ----------------------
  const cuts = edges.map(() => []);
  const crossings = [];
  const pnodes = nodes.map((n) => ({ x: n.x, z: n.z }));
  const boxes = edges.map((e) => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of e.pts) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1];
      if (p[1] > maxZ) maxZ = p[1];
    }
    return [minX, minZ, maxX, maxZ];
  });
  const cums = new Map();
  const cumOf = (i) => {
    if (!cums.has(i)) cums.set(i, cumLen(edges[i].pts));
    return cums.get(i);
  };
  for (let i = 0; i < edges.length; i++) {
    if (!edges[i].elevated) continue;
    for (let j = 0; j < edges.length; j++) {
      if (edges[j].elevated || i === j) continue;
      const A = boxes[i], B = boxes[j];
      if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) continue;
      for (const c of polylineCrossings(edges[i].pts, edges[j].pts)) {
        const ci = cumOf(i), cj = cumOf(j);
        const si = ci[c.i] + (ci[c.i + 1] - ci[c.i]) * c.t;
        const sj = cj[c.j] + (cj[c.j + 1] - cj[c.j]) * c.u;
        if (si < END_TOLERANCE || si > ci[ci.length - 1] - END_TOLERANCE) continue;
        if (sj < END_TOLERANCE || sj > cj[cj.length - 1] - END_TOLERANCE) continue;
        const id = pnodes.length;
        pnodes.push({ x: c.x, z: c.z });
        cuts[i].push({ s: si, node: id });
        cuts[j].push({ s: sj, node: id });
        crossings.push({ x: c.x, z: c.z, over: i, under: j, sOver: si, sUnder: sj });
      }
    }
  }

  // ---- 2. planar edge list ---------------------------------------------------------------------
  const pedges = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (cuts[i].length === 0) {
      pedges.push({ a: e.a, b: e.b, pts: e.pts, src: i });
      continue;
    }
    const cum = cumOf(i);
    const list = cuts[i].slice().sort((p, q) => p.s - q.s);
    let from = 0;
    let fromNode = e.a;
    for (const cut of list) {
      pedges.push({ a: fromNode, b: cut.node, pts: subPolyline(e.pts, cum, from, cut.s), src: i });
      from = cut.s;
      fromNode = cut.node;
    }
    pedges.push({ a: fromNode, b: e.b, pts: subPolyline(e.pts, cum, from, cum[cum.length - 1]), src: i });
  }

  // ---- 3. rotation system ----------------------------------------------------------------------
  const out = pnodes.map(() => []);
  const angleOf = (pts, fwd) => {
    const n = pts.length;
    const p0 = fwd ? pts[0] : pts[n - 1];
    let acc = 0;
    for (let k = 1; k < n; k++) {
      const p = fwd ? pts[k] : pts[n - 1 - k];
      acc = Math.hypot(p[0] - p0[0], p[1] - p0[1]);
      if (acc >= ANGLE_PROBE || k === n - 1) return Math.atan2(p[1] - p0[1], p[0] - p0[0]);
    }
    return 0;
  };
  for (let i = 0; i < pedges.length; i++) {
    const e = pedges[i];
    out[e.a].push({ h: 2 * i, ang: angleOf(e.pts, true) });
    out[e.b].push({ h: 2 * i + 1, ang: angleOf(e.pts, false) });
  }
  const pos = new Int32Array(pedges.length * 2);
  for (const list of out) {
    list.sort((p, q) => p.ang - q.ang);
    list.forEach((o, k) => (pos[o.h] = k));
  }
  const nextOf = (h) => {
    const twin = h ^ 1;
    const e = pedges[h >> 1];
    const v = h & 1 ? e.a : e.b; // head of h
    const list = out[v];
    const k = pos[twin];
    return list[(k - 1 + list.length) % list.length].h;
  };

  // ---- 4. faces --------------------------------------------------------------------------------
  const seen = new Uint8Array(pedges.length * 2);
  const faces = [];
  for (let h0 = 0; h0 < seen.length; h0++) {
    if (seen[h0]) continue;
    const polygon = [];
    const segEdge = [];
    const half = [];
    let h = h0;
    let guard = 0;
    do {
      seen[h] = 1;
      const e = pedges[h >> 1];
      const fwd = !(h & 1);
      half.push({ edge: e.src, fwd });
      const n = e.pts.length;
      for (let k = 0; k < n - 1; k++) {
        polygon.push(fwd ? e.pts[k] : e.pts[n - 1 - k]);
        segEdge.push(e.src);
      }
      h = nextOf(h);
      if (++guard > 100000) throw new Error('planar: face walk does not close');
    } while (h !== h0);
    const area = polyArea(polygon);
    if (area > 1) faces.push({ polygon, segEdge, half, area });
  }
  return { faces, crossings };
}
