// 별포 BYEOLPO — city/gen/terrain.js
// Pure terrain height function (GAME_PROMPT §9.C `city.terrainHeight`, §13.8): city plateau, beach,
// riprap and quay shores, sea bed, the Mirinae channel with its lowered promenades, breakwaters and
// the hills outside the ring road. Roads are NOT part of it (see query.js groundY).
// Built from the plain-data layout, so it can be re-created anywhere from CityData.terrain.

import { fbm, makeDistanceField, smoothstep } from './geom.js';
import { HILLS, RIVER, SEA_LEVEL, SIDEWALK_Y } from './layout.js';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
/** Height of the city plateau (lots, sidewalks). Carriageways are cut 0.15 m into it. */
const PLATEAU_Y = SIDEWALK_Y;
/** Sea bed: slope from the waterline, then a gentler slope down to the deepest level. */
const NEAR_SLOPE = 0.055;
const NEAR_DEPTH = 6.4; // depth where the bed flattens (y = −8, §13.8)
const FAR_SLOPE = 0.012;
const MAX_DEPTH = 15;
/** Extra depth every shore profile converges to away from the waterline (m). */
const FAR_DROP = 3;
/** Distance fields are clamped at this range (m). */
const COAST_RANGE = 256;
const RIVER_RANGE = 288;
/** Hills fade in over this distance from the shoreline / from the river (valley). */
const HILL_COAST_FADE = [30, 220];
const HILL_RIVER_FADE = [28, 270];
const BREAKWATER_SIDE_SLOPE = 1.4;

/**
 * @param {import('./layout.js').Layout} layout (or CityData.terrain, which carries the same fields)
 */
export function createTerrain(layout) {
  const mainland = makeDistanceField(layout.mainland, { closed: true, cell: 64, maxDist: COAST_RANGE });
  const island = makeDistanceField(layout.island, { closed: true, cell: 48, maxDist: COAST_RANGE });
  const river = makeDistanceField(layout.river, { closed: false, cell: 64, maxDist: RIVER_RANGE });
  const mTypes = layout.mainlandTypes;
  const iTypes = layout.islandTypes;
  const riverHalf = layout.riverHalf;
  const hills = layout.hills || HILLS;
  const riverP = layout.riverProfile || RIVER;
  const seaLevel = layout.seaLevel ?? SEA_LEVEL;

  const breakwaters = (layout.breakwaters || []).map((b) => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of b.pts) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
    }
    const pad = b.half + (b.crest + MAX_DEPTH) * BREAKWATER_SIDE_SLOPE;
    return { ...b, minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad };
  });

  const shore = { d: 0, rampW: 0, drop: 0 };

  /** Signed distance to the nearest shoreline (> 0 on land) plus the shore profile there. */
  function shoreAt(x, z) {
    const m = mainland.query(x, z);
    let d = m.d;
    let rampW = 9, drop = 1.4;
    if (m.seg >= 0) {
      const a = mTypes[m.seg];
      const b = mTypes[(m.seg + 1) % mTypes.length];
      rampW = a[0] + (b[0] - a[0]) * m.t;
      drop = a[1] + (b[1] - a[1]) * m.t;
    }
    if (d < COAST_RANGE) {
      const i = island.query(x, z);
      if (i.d > d) {
        d = i.d;
        if (i.seg >= 0) {
          const a = iTypes[i.seg];
          const b = iTypes[(i.seg + 1) % iTypes.length];
          rampW = a[0] + (b[0] - a[0]) * i.t;
          drop = a[1] + (b[1] - a[1]) * i.t;
        }
      }
    }
    shore.d = d;
    shore.rampW = rampW;
    shore.drop = drop;
    return shore;
  }

  function hillHeight(x, z) {
    const hN = Math.min(hills.northMax, Math.max(0, (hills.northStart - z) * hills.northGain));
    const arc = hills.arc;
    let hA = 0;
    if (x > arc.cx - 200 && z < arc.cz + 150) {
      const dOut = Math.hypot(x - arc.cx, z - arc.cz) - arc.r - arc.margin;
      if (dOut > 0) hA = Math.min(arc.max, dOut * arc.gain) * smoothstep(arc.cx - 200, arc.cx + 100, x) * smoothstep(arc.cz + 150, arc.cz - 100, z);
    }
    const hW = Math.min(hills.westMax, Math.max(0, (hills.westStart - x) * hills.westGain));
    const hE = Math.min(hills.eastMax, Math.max(0, (x - hills.eastStart) * hills.eastGain));
    if (hN <= 0 && hA <= 0 && hW <= 0 && hE <= 0) return 0;
    // soft maximum keeps the creases between slopes smooth
    const h = Math.cbrt(hN * hN * hN + hA * hA * hA + hW * hW * hW + hE * hE * hE);
    const ns = hills.noiseScale;
    const n = fbm(x * ns + 31.7, z * ns + 11.3, 4, 7);
    const fine = fbm(x * ns * 5 + 3.1, z * ns * 5 + 8.2, 2, 23);
    return h * (0.55 + 0.9 * n) + Math.min(h, 12) * (fine - 0.5) * 0.5;
  }

  /** Natural ground height (m). Pure function of (x, z). */
  function height(x, z) {
    const s = shoreAt(x, z);
    const d = s.d;
    let y;
    if (d >= s.rampW) y = PLATEAU_Y;
    else if (d >= 0) {
      const t = d / s.rampW;
      y = seaLevel + (PLATEAU_Y - seaLevel) * (t * t * (3 - 2 * t));
    } else {
      const m = -d;
      const dropW = Math.min(6, s.rampW * 0.6);
      let drop = dropW > 0.01 ? s.drop * Math.min(1, m / dropW) : s.drop;
      // far from the shore every profile converges, so the bed has no steps between shore types
      drop += (FAR_DROP - drop) * smoothstep(20, 90, m);
      let depth = m * NEAR_SLOPE;
      if (depth > NEAR_DEPTH) depth = NEAR_DEPTH + (m - NEAR_DEPTH / NEAR_SLOPE) * FAR_SLOPE;
      y = seaLevel - Math.min(MAX_DEPTH, drop + depth);
    }

    let rd = RIVER_RANGE;
    if (d > -60) {
      const r = river.query(x, z);
      rd = Math.abs(r.d);
      if (r.seg >= 0) {
        const hw = riverHalf[r.seg] + (riverHalf[Math.min(riverHalf.length - 1, r.seg + 1)] - riverHalf[r.seg]) * r.t;
        // the centreline ends in the bay; ignore the round cap beyond its last vertex
        if (rd < hw && !(r.seg === riverHalf.length - 2 && r.t >= 1)) {
          let cy;
          const inner = hw - rd;
          if (inner < riverP.promenadeW) cy = riverP.promenadeY;
          else if (inner < riverP.promenadeW + riverP.revetW) cy = riverP.promenadeY + ((riverP.bedY - riverP.promenadeY) * (inner - riverP.promenadeW)) / riverP.revetW;
          else cy = riverP.bedY;
          if (cy < y) y = cy;
        }
      }
    }

    if (d > HILL_COAST_FADE[0]) {
      const h = hillHeight(x, z);
      if (h > 0) y += h * smoothstep(HILL_COAST_FADE[0], HILL_COAST_FADE[1], d) * smoothstep(HILL_RIVER_FADE[0], HILL_RIVER_FADE[1], rd);
    }

    for (let k = 0; k < breakwaters.length; k++) {
      const b = breakwaters[k];
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      let best = Infinity;
      const pts = b.pts;
      for (let i = 0; i + 1 < pts.length; i++) {
        const ax = pts[i][0], az = pts[i][1];
        const dx = pts[i + 1][0] - ax, dz = pts[i + 1][1] - az;
        let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dd = Math.hypot(x - ax - dx * t, z - az - dz * t);
        if (dd < best) best = dd;
      }
      const by = b.crest - Math.max(0, best - b.half) / BREAKWATER_SIDE_SLOPE;
      if (by > y) y = by;
    }
    return y;
  }

  /** Signed distance to the nearest shoreline: > 0 on land, clamped to ±256 m. */
  function coastDist(x, z) {
    return shoreAt(x, z).d;
  }

  /** Distance to the stream centreline (clamped) and the channel half width there. */
  function riverDist(x, z) {
    const r = river.query(x, z);
    const hw = r.seg >= 0 ? riverHalf[r.seg] + (riverHalf[Math.min(riverHalf.length - 1, r.seg + 1)] - riverHalf[r.seg]) * r.t : RIVER.halfWidth;
    return { d: Math.abs(r.d), half: hw };
  }

  /** Ground kind of the natural terrain (roads and lots are layered on top by query.js). */
  function surface(x, z) {
    const y = height(x, z);
    if (y < seaLevel - 0.02) return 'water';
    const s = shoreAt(x, z);
    if (s.d < s.rampW && s.rampW > 20) return 'sand';
    if (s.d < s.rampW) return 'concrete'; // riprap / tetrapods
    if (y > PLATEAU_Y + 1.5) return 'grass';
    if (y < PLATEAU_Y - 0.3) return 'paver'; // river promenade
    return 'concrete';
  }

  return { height, coastDist, riverDist, surface, hillHeight, seaLevel, plateauY: PLATEAU_Y };
}
