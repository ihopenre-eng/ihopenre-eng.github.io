// 별포 BYEOLPO — city/gen/geom.js
// 2D geometry helpers for city generation (WP-C). Pure JS, no THREE, no DOM.
// All points are [x, z] pairs in world metres (+X east, +Z south). "Right" of a direction
// (dx, dz) is (-dz, dx): facing north (0, -1) the right hand points east (+1, 0).

/** Sagitta tolerance when an arc is turned into a polyline (m). */
const ARC_TOLERANCE = 0.03;
/** Largest angular step of a sampled arc (rad). */
const ARC_MAX_STEP = (10 * Math.PI) / 180;
/** Miter limit of offsetPolyline (ratio of the offset distance). */
const MITER_LIMIT = 2.5;

export const hypot = Math.hypot;

/** @returns {number} distance between two points */
export function dist(ax, az, bx, bz) {
  return Math.hypot(bx - ax, bz - az);
}

/** Right-hand normal of a direction. */
export function rightOf(dx, dz) {
  return [-dz, dx];
}

/** Polyline length. @param {number[][]} pts */
export function polyLen(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/** Cumulative arc length per vertex. @param {number[][]} pts @returns {Float64Array} */
export function cumLen(pts) {
  const cum = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return cum;
}

/** Index i of the segment [i, i+1] containing arc length s (clamped). */
export function segIndexAt(cum, s) {
  const n = cum.length;
  if (s <= 0) return 0;
  if (s >= cum[n - 1]) return Math.max(0, n - 2);
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Point at arc length s (clamped to the polyline). @returns {number[]} [x, z] */
export function pointAt(pts, cum, s) {
  const i = segIndexAt(cum, s);
  const L = cum[i + 1] - cum[i];
  const t = L > 1e-12 ? Math.min(1, Math.max(0, (s - cum[i]) / L)) : 0;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t];
}

/** Unit tangent at arc length s. @returns {number[]} [dx, dz] */
export function tangentAt(pts, cum, s) {
  let i = segIndexAt(cum, s);
  let dx = pts[i + 1][0] - pts[i][0];
  let dz = pts[i + 1][1] - pts[i][1];
  let L = Math.hypot(dx, dz);
  // zero-length segments: look further along
  while (L < 1e-9 && i + 2 < pts.length) {
    i++;
    dx = pts[i + 1][0] - pts[i][0];
    dz = pts[i + 1][1] - pts[i][1];
    L = Math.hypot(dx, dz);
  }
  return L < 1e-9 ? [1, 0] : [dx / L, dz / L];
}

/** Part of a polyline between arc lengths s0 < s1 (new vertices at both ends). */
export function subPolyline(pts, cum, s0, s1) {
  const total = cum[cum.length - 1];
  s0 = Math.max(0, Math.min(total, s0));
  s1 = Math.max(s0, Math.min(total, s1));
  const out = [pointAt(pts, cum, s0)];
  const i0 = segIndexAt(cum, s0);
  const i1 = segIndexAt(cum, s1);
  for (let i = i0 + 1; i <= i1; i++) {
    if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) out.push([pts[i][0], pts[i][1]]);
  }
  const end = pointAt(pts, cum, s1);
  const last = out[out.length - 1];
  if (Math.hypot(end[0] - last[0], end[1] - last[1]) > 1e-6 || out.length === 1) out.push(end);
  return out;
}

/** Removes consecutive duplicates (closer than eps). */
export function dedupe(pts, eps = 1e-4) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    const q = out[out.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > eps) out.push(p);
  }
  if (out.length === 1 && pts.length > 1) out.push(pts[pts.length - 1]);
  return out;
}

/** Inserts vertices so that no segment is longer than maxSeg. */
export function densify(pts, maxSeg) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / maxSeg - 1e-9));
    for (let k = 1; k <= n; k++) out.push(k === n ? b : [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Douglas–Peucker simplification (keeps both ends). */
export function simplify(pts, tol) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = -1;
    let worstD = tol;
    const ax = pts[a][0], az = pts[a][1], bx = pts[b][0], bz = pts[b][1];
    for (let i = a + 1; i < b; i++) {
      const d = distPointSeg(pts[i][0], pts[i][1], ax, az, bx, bz);
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

export function distPointSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const L2 = dx * dx + dz * dz;
  let t = L2 > 1e-18 ? ((px - ax) * dx + (pz - az) * dz) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/**
 * Nearest point of a polyline.
 * @returns {{d: number, i: number, t: number, x: number, z: number, s: number, side: number}}
 *   side: +1 when the query point is on the right of the polyline direction, −1 on the left.
 */
export function nearestOnPolyline(pts, px, pz, cum = null) {
  let best = { d: Infinity, i: 0, t: 0, x: pts[0][0], z: pts[0][1], s: 0, side: 1 };
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = pts[i][0], az = pts[i][1];
    const dx = pts[i + 1][0] - ax;
    const dz = pts[i + 1][1] - az;
    const L2 = dx * dx + dz * dz;
    let t = L2 > 1e-18 ? ((px - ax) * dx + (pz - az) * dz) / L2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const x = ax + dx * t;
    const z = az + dz * t;
    const d = Math.hypot(px - x, pz - z);
    if (d < best.d) {
      // cross(dir, toPoint) > 0 ⇔ point on the right (x east, z south)
      const cross = dx * (pz - az) - dz * (px - ax);
      best = { d, i, t, x, z, s: 0, side: cross >= 0 ? 1 : -1 };
    }
  }
  if (cum) best.s = cum[best.i] + (cum[best.i + 1] - cum[best.i]) * best.t;
  else {
    let s = 0;
    for (let i = 0; i < best.i; i++) s += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    best.s = s + Math.hypot(best.x - pts[best.i][0], best.z - pts[best.i][1]);
  }
  return best;
}

/**
 * Proper intersection of segments AB and CD.
 * @returns {{t: number, u: number, x: number, z: number} | null} t along AB, u along CD (0..1)
 */
export function segIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax, rz = bz - az;
  const sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = cx - ax, qz = cz - az;
  const t = (qx * sz - qz * sx) / den;
  const u = (qx * rz - qz * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u, x: ax + rx * t, z: az + rz * t };
}

/** Intersection of two infinite lines (point + direction). @returns {{t, u, x, z} | null} */
export function lineIntersect(px, pz, dx, dz, qx, qz, ex, ez) {
  const den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-9) return null;
  const wx = qx - px, wz = qz - pz;
  const t = (wx * ez - wz * ex) / den;
  const u = (wx * dz - wz * dx) / den;
  return { t, u, x: px + dx * t, z: pz + dz * t };
}

/** All crossings of two polylines. @returns {{i, t, j, u, x, z}[]} */
export function polylineCrossings(P, Q) {
  const out = [];
  for (let i = 0; i + 1 < P.length; i++) {
    const a = P[i], b = P[i + 1];
    const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]);
    const minZ = Math.min(a[1], b[1]), maxZ = Math.max(a[1], b[1]);
    for (let j = 0; j + 1 < Q.length; j++) {
      const c = Q[j], d = Q[j + 1];
      if (Math.max(c[0], d[0]) < minX || Math.min(c[0], d[0]) > maxX || Math.max(c[1], d[1]) < minZ || Math.min(c[1], d[1]) > maxZ) continue;
      const hit = segIntersect(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]);
      if (hit) out.push({ i, t: hit.t, j, u: hit.u, x: hit.x, z: hit.z });
    }
  }
  return out;
}

export function pointInPoly(px, pz, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Signed area (shoelace in x, z). Positive = clockwise on a north-up map. */
export function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return a / 2;
}

export function polyCentroid(poly) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    a += f;
    cx += (poly[j][0] + poly[i][0]) * f;
    cz += (poly[j][1] + poly[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sz = 0;
    for (const p of poly) {
      sx += p[0];
      sz += p[1];
    }
    return [sx / poly.length, sz / poly.length];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

/** Distance from a point to the boundary of a closed polygon; also returns the segment index. */
export function distToPolyBoundary(px, pz, poly) {
  let best = Infinity;
  let seg = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distPointSeg(px, pz, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (d < best) {
      best = d;
      seg = j;
    }
  }
  return { d: best, seg };
}

/**
 * First hit of a ray with a closed polygon boundary.
 * @returns {{t: number, seg: number, x: number, z: number, u: number} | null} seg = index of the first vertex
 */
export function rayPolygon(px, pz, dx, dz, poly, tMin = 1e-6) {
  let best = null;
  for (let j = 0; j < poly.length; j++) {
    const a = poly[j];
    const b = poly[(j + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const wx = a[0] - px, wz = a[1] - pz;
    const t = (wx * ez - wz * ex) / den;
    const u = (wx * dz - wz * dx) / den;
    if (t > tMin && u >= -1e-9 && u <= 1 + 1e-9 && (!best || t < best.t)) best = { t, seg: j, x: px + dx * t, z: pz + dz * t, u };
  }
  return best;
}

/** True when segment AB crosses the polygon boundary (touching an end counts only beyond eps). */
export function segCrossesPoly(ax, az, bx, bz, poly, eps = 1e-6) {
  for (let j = 0; j < poly.length; j++) {
    const c = poly[j];
    const d = poly[(j + 1) % poly.length];
    const hit = segIntersect(ax, az, bx, bz, c[0], c[1], d[0], d[1]);
    if (hit && hit.t > eps && hit.t < 1 - eps) return true;
  }
  return false;
}

/**
 * Rounds the interior corners of a polyline with circular arcs.
 * @param {number[][]} pts
 * @param {number | ((i: number) => number)} radius  arc radius (per vertex when a function)
 * @param {{minTurn?: number}} [opts] corners turning less than minTurn (rad) are left alone
 * @returns {number[][]}
 */
export function filletPolyline(pts, radius, opts = {}) {
  const minTurn = opts.minTurn ?? 0.02;
  const n = pts.length;
  if (n < 3) return pts.map((p) => [p[0], p[1]]);
  const segLen = [];
  for (let i = 0; i + 1 < n; i++) segLen.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  const out = [[pts[0][0], pts[0][1]]];
  for (let i = 1; i < n - 1; i++) {
    const p = pts[i];
    const a = [(p[0] - pts[i - 1][0]) / segLen[i - 1], (p[1] - pts[i - 1][1]) / segLen[i - 1]];
    const b = [(pts[i + 1][0] - p[0]) / segLen[i], (pts[i + 1][1] - p[1]) / segLen[i]];
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]));
    const turn = Math.acos(dot);
    if (turn < minTurn || turn > Math.PI - 0.01) {
      out.push([p[0], p[1]]);
      continue;
    }
    const R0 = typeof radius === 'function' ? radius(i) : radius;
    const tanHalf = Math.tan(turn / 2);
    // each segment is shared by two corners unless it touches an end of the polyline
    const availPrev = segLen[i - 1] * (i - 1 === 0 ? 1 : 0.5);
    const availNext = segLen[i] * (i + 1 === n - 1 ? 1 : 0.5);
    const T = Math.min(R0 * tanHalf, availPrev, availNext);
    const R = T / tanHalf;
    if (R < 0.5) {
      out.push([p[0], p[1]]);
      continue;
    }
    const cross = a[0] * b[1] - a[1] * b[0]; // > 0: turning right (clockwise on the map)
    const sgn = cross >= 0 ? 1 : -1;
    const start = [p[0] - a[0] * T, p[1] - a[1] * T];
    // centre lies on the inside of the turn
    const cx = start[0] + -a[1] * sgn * R;
    const cz = start[1] + a[0] * sgn * R;
    const a0 = Math.atan2(start[1] - cz, start[0] - cx);
    const step = Math.min(ARC_MAX_STEP, 2 * Math.acos(Math.max(0, 1 - ARC_TOLERANCE / R)));
    const k = Math.max(1, Math.ceil(turn / step));
    pushDistinct(out, start);
    for (let j = 1; j <= k; j++) {
      const ang = a0 + (sgn * turn * j) / k;
      pushDistinct(out, [cx + Math.cos(ang) * R, cz + Math.sin(ang) * R]);
    }
  }
  pushDistinct(out, [pts[n - 1][0], pts[n - 1][1]]);
  return out;
}

function pushDistinct(out, p) {
  const q = out[out.length - 1];
  if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) out.push(p);
}

/**
 * Centripetal Catmull–Rom spline through the control points (open curve).
 * @param {number[][]} ctrl @param {number} step approximate sample spacing (m)
 */
export function catmullRom(ctrl, step = 8) {
  const n = ctrl.length;
  if (n < 3) return densify(ctrl, step);
  const out = [[ctrl[0][0], ctrl[0][1]]];
  const P = (i) => (i < 0 ? [2 * ctrl[0][0] - ctrl[1][0], 2 * ctrl[0][1] - ctrl[1][1]] : i >= n ? [2 * ctrl[n - 1][0] - ctrl[n - 2][0], 2 * ctrl[n - 1][1] - ctrl[n - 2][1]] : ctrl[i]);
  for (let i = 0; i + 1 < n; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const t0 = 0;
    const t1 = t0 + Math.sqrt(Math.max(1e-6, Math.hypot(p1[0] - p0[0], p1[1] - p0[1])));
    const t2 = t1 + Math.sqrt(Math.max(1e-6, Math.hypot(p2[0] - p1[0], p2[1] - p1[1])));
    const t3 = t2 + Math.sqrt(Math.max(1e-6, Math.hypot(p3[0] - p2[0], p3[1] - p2[1])));
    const span = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const k = Math.max(1, Math.ceil(span / step));
    for (let j = 1; j <= k; j++) {
      const t = t1 + ((t2 - t1) * j) / k;
      const out2 = [0, 0];
      for (let c = 0; c < 2; c++) {
        const A1 = ((t1 - t) / (t1 - t0)) * p0[c] + ((t - t0) / (t1 - t0)) * p1[c];
        const A2 = ((t2 - t) / (t2 - t1)) * p1[c] + ((t - t1) / (t2 - t1)) * p2[c];
        const A3 = ((t3 - t) / (t3 - t2)) * p2[c] + ((t - t2) / (t3 - t2)) * p3[c];
        const B1 = ((t2 - t) / (t2 - t0)) * A1 + ((t - t0) / (t2 - t0)) * A2;
        const B2 = ((t3 - t) / (t3 - t1)) * A2 + ((t - t1) / (t3 - t1)) * A3;
        out2[c] = ((t2 - t) / (t2 - t1)) * B1 + ((t - t1) / (t2 - t1)) * B2;
      }
      out.push(j === k ? [p2[0], p2[1]] : out2);
    }
  }
  return out;
}

/**
 * Parallel curve. d > 0 shifts to the right of the travel direction, d < 0 to the left.
 * Vertices are mitred (limited), so the vertex count is preserved.
 */
export function offsetPolyline(pts, d) {
  const n = pts.length;
  const out = new Array(n);
  let pnx = 0, pnz = 0;
  for (let i = 0; i < n; i++) {
    let nx = pnx, nz = pnz;
    if (i + 1 < n) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dz = pts[i + 1][1] - pts[i][1];
      const L = Math.hypot(dx, dz);
      if (L > 1e-9) {
        nx = -dz / L;
        nz = dx / L;
      }
    }
    let mx, mz;
    if (i === 0 || (pnx === 0 && pnz === 0)) {
      mx = nx;
      mz = nz;
    } else if (i === n - 1) {
      mx = pnx;
      mz = pnz;
    } else {
      mx = pnx + nx;
      mz = pnz + nz;
      const L = Math.hypot(mx, mz);
      if (L < 1e-9) {
        mx = nx;
        mz = nz;
      } else {
        mx /= L;
        mz /= L;
        const cos = mx * nx + mz * nz;
        const k = Math.min(MITER_LIMIT, 1 / Math.max(1e-6, cos));
        mx *= k;
        mz *= k;
      }
    }
    out[i] = [pts[i][0] + mx * d, pts[i][1] + mz * d];
    pnx = nx;
    pnz = nz;
  }
  return out;
}

/** Circumradius of three points (Infinity when collinear). */
export function circumRadius(ax, az, bx, bz, cx, cz) {
  const a = Math.hypot(bx - cx, bz - cz);
  const b = Math.hypot(ax - cx, az - cz);
  const c = Math.hypot(ax - bx, az - bz);
  const area2 = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
  if (area2 < 1e-9) return Infinity;
  return (a * b * c) / (2 * area2);
}

/**
 * Smallest radius of curvature of a sampled curve, estimated per vertex from its turn angle and the
 * mean length of the two adjacent segments (robust for unevenly sampled arcs).
 * @param {ArrayLike<number>} flat xyz or xz packed coordinates @param {number} stride 2 or 3
 */
export function minCurveRadius(flat, stride = 3) {
  const n = Math.floor(flat.length / stride);
  const zi = stride - 1;
  let min = Infinity;
  for (let i = 1; i + 1 < n; i++) {
    const ax = flat[(i - 1) * stride], az = flat[(i - 1) * stride + zi];
    const bx = flat[i * stride], bz = flat[i * stride + zi];
    const cx = flat[(i + 1) * stride], cz = flat[(i + 1) * stride + zi];
    const l1 = Math.hypot(bx - ax, bz - az);
    const l2 = Math.hypot(cx - bx, cz - bz);
    if (l1 < 1e-4 || l2 < 1e-4) continue;
    const dot = ((bx - ax) * (cx - bx) + (bz - az) * (cz - bz)) / (l1 * l2);
    const turn = Math.acos(Math.max(-1, Math.min(1, dot)));
    if (turn < 1e-4) continue;
    const r = (l1 + l2) / 2 / (2 * Math.tan(turn / 2));
    if (r < min) min = r;
  }
  return min;
}

/** Axis-aligned bounds of a point list. */
export function boundsOf(pts) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minZ) minZ = p[1];
    if (p[1] > maxZ) maxZ = p[1];
  }
  return { minX, minZ, maxX, maxZ };
}

/**
 * Signed-distance helper for a polyline or closed polygon, accelerated by a uniform grid.
 * Distances beyond maxDist are clamped to ±maxDist. For closed polygons the sign is positive inside.
 * @param {number[][]} pts @param {{closed?: boolean, cell?: number, maxDist?: number}} [opts]
 */
export function makeDistanceField(pts, opts = {}) {
  const closed = !!opts.closed;
  const cell = opts.cell ?? 64;
  const maxDist = opts.maxDist ?? 256;
  const n = pts.length;
  const segCount = closed ? n : n - 1;
  const b = boundsOf(pts);
  const x0 = b.minX - maxDist - cell;
  const z0 = b.minZ - maxDist - cell;
  const cols = Math.max(1, Math.ceil((b.maxX + maxDist + cell - x0) / cell));
  const rows = Math.max(1, Math.ceil((b.maxZ + maxDist + cell - z0) / cell));
  /** @type {(number[]|null)[]} */
  const bins = new Array(cols * rows).fill(null);
  const reach = maxDist + cell * 0.71;
  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const c = pts[(i + 1) % n];
    const c0 = Math.max(0, Math.floor((Math.min(a[0], c[0]) - reach - x0) / cell));
    const c1 = Math.min(cols - 1, Math.floor((Math.max(a[0], c[0]) + reach - x0) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(a[1], c[1]) - reach - z0) / cell));
    const r1 = Math.min(rows - 1, Math.floor((Math.max(a[1], c[1]) + reach - z0) / cell));
    for (let r = r0; r <= r1; r++) {
      const cz = z0 + (r + 0.5) * cell;
      for (let q = c0; q <= c1; q++) {
        const cx = x0 + (q + 0.5) * cell;
        if (distPointSeg(cx, cz, a[0], a[1], c[0], c[1]) > reach) continue;
        const k = r * cols + q;
        (bins[k] || (bins[k] = [])).push(i);
      }
    }
  }
  // inside flag per cell centre for cells without nearby segments
  let insideGrid = null;
  if (closed) {
    insideGrid = new Uint8Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let q = 0; q < cols; q++) {
        if (!bins[r * cols + q]) insideGrid[r * cols + q] = pointInPoly(x0 + (q + 0.5) * cell, z0 + (r + 0.5) * cell, pts) ? 1 : 0;
      }
    }
  }
  // per-vertex convexity for the sign at vertices (closed only)
  const orient = closed ? Math.sign(polyArea(pts)) || 1 : 1;
  const res = { d: 0, seg: 0, t: 0, x: 0, z: 0 };

  /**
   * @returns {{d: number, seg: number, t: number, x: number, z: number}} reused object. d is signed
   * for closed polygons (inside > 0); for open polylines d > 0 on the LEFT of the direction.
   */
  function query(px, pz) {
    const q = Math.floor((px - x0) / cell);
    const r = Math.floor((pz - z0) / cell);
    res.seg = -1;
    res.t = 0;
    if (q < 0 || r < 0 || q >= cols || r >= rows) {
      res.d = closed ? -maxDist : maxDist;
      return res;
    }
    const list = bins[r * cols + q];
    if (!list) {
      res.d = closed ? (insideGrid[r * cols + q] ? maxDist : -maxDist) : maxDist;
      return res;
    }
    let best = Infinity;
    let bi = -1, bt = 0, bx = 0, bz = 0;
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const a = pts[i];
      const c = pts[(i + 1) % n];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const L2 = dx * dx + dz * dz;
      let t = L2 > 1e-18 ? ((px - a[0]) * dx + (pz - a[1]) * dz) / L2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const x = a[0] + dx * t, z = a[1] + dz * t;
      const d2 = (px - x) * (px - x) + (pz - z) * (pz - z);
      if (d2 < best) {
        best = d2;
        bi = i;
        bt = t;
        bx = x;
        bz = z;
      }
    }
    let d = Math.sqrt(best);
    res.seg = bi;
    res.t = bt;
    res.x = bx;
    res.z = bz;
    // sign
    const a = pts[bi];
    const c = pts[(bi + 1) % n];
    let cross = (c[0] - a[0]) * (pz - a[1]) - (c[1] - a[1]) * (px - a[0]); // > 0: right of segment
    if (closed && (bt <= 0 || bt >= 1)) {
      // nearest feature is a vertex: its Voronoi wedge is outside for convex corners, inside for reflex ones
      const vi = bt <= 0 ? bi : (bi + 1) % n;
      const p0 = pts[(vi - 1 + n) % n], p1 = pts[vi], p2 = pts[(vi + 1) % n];
      const turn = (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0]);
      if (Math.abs(turn) > 1e-9) cross = turn * orient > 0 ? -orient : orient;
    }
    if (closed) {
      const inside = cross * orient > 0;
      d = inside ? d : -d;
      if (d > maxDist) d = maxDist;
      if (d < -maxDist) d = -maxDist;
    } else {
      d = cross > 0 ? -d : d;
      if (d > maxDist) d = maxDist;
      if (d < -maxDist) d = -maxDist;
    }
    res.d = d;
    return res;
  }
  return { query, maxDist, closed };
}

/** Deterministic hash of integers → [0, 1). */
export function hash01(a, b = 0, c = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1] (C1), deterministic, no state. */
export function valueNoise(x, z, seed = 0) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash01(xi, zi, seed), b = hash01(xi + 1, zi, seed);
  const c = hash01(xi, zi + 1, seed), d = hash01(xi + 1, zi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x, z, octaves = 4, seed = 0) {
  let amp = 0.5, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x, z, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    x *= 2.03;
    z *= 2.03;
  }
  return sum / norm;
}

export function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
