// 별포 BYEOLPO — city/generate.js
// CityData generator, stage 1 (WP-C network): macro layout → terrain → road graph → node geometry
// → lanes → connectors → signals / crosswalks → pedestrian graph → blocks → tile index.
// Pure JS (no THREE, no DOM); deterministic for a given seed; runs in Node and in the browser.
//
// Stage 2 (lots, building specs, POIs, prop placement, spawn) hooks in through `opts.stages`:
// functions called in order with (data, gen) after the network is complete — see STAGE HOOK below.

import { rng as makeRng } from '../core/rng.js';
import { BOUNDS, HILLS, RIVER, SEA_LEVEL, TILE_SIZE, createLayout } from './gen/layout.js';
import { createTerrain } from './gen/terrain.js';
import { buildRoads } from './gen/roads.js';

export const DEFAULT_SEED = 'byeolpo';
export const CITYDATA_VERSION = 1;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * @param {string|number} [seed]
 * @param {{stages?: ((data: object, gen: object) => void)[], upTo?: string}} [opts]
 * @returns {object} CityData (GAME_PROMPT §9.C; network part documented in the JSDoc of each stage)
 */
export function generateCity(seed = DEFAULT_SEED, opts = {}) {
  const t0 = now();
  const timing = {};
  let tPrev = t0;
  const lap = (name) => {
    const t = now();
    timing[name] = +(t - tPrev).toFixed(2);
    tPrev = t;
  };
  const rng = makeRng(`city:${seed}`);

  const layout = createLayout();
  const terrainData = {
    seaLevel: SEA_LEVEL,
    mainland: layout.mainland, mainlandTypes: layout.mainlandTypes,
    island: layout.island, islandTypes: layout.islandTypes,
    river: layout.river, riverHalf: layout.riverHalf, riverProfile: { ...RIVER },
    breakwaters: layout.breakwaters, hills: JSON.parse(JSON.stringify(HILLS)),
  };
  const terrain = createTerrain(terrainData);
  lap('layout');

  const roads = buildRoads(layout, rng);
  lap('roads');

  /** @type {any} */
  const data = {
    version: CITYDATA_VERSION,
    seed: String(seed),
    bounds: { ...BOUNDS },
    tileSize: TILE_SIZE,
    districts: layout.districts,
    roads: { nodes: roads.nodes, edges: roads.edges, underpasses: roads.underpasses },
    lanes: [],
    connectors: [],
    signals: [],
    crosswalks: [],
    walk: { nodes: new Float32Array(0), edges: [], adj: [] },
    blocks: [],
    lots: [],
    buildings: [],
    props: [],
    wires: [],
    parking: [],
    pois: [],
    spawn: null,
    water: { level: SEA_LEVEL, coast: layout.coast, island: layout.island, river: layout.river, riverHalf: layout.riverHalf, breakwaters: layout.breakwaters },
    terrain: terrainData,
    tiles: null,
    cells: roads.cells.map((c) => ({ id: c.id, polygon: c.polygon, district: c.district, style: c.style, use: c.use, area: c.area })),
    hints: { landmarks: layout.landmarkHints, voids: roads.skeleton.voids },
    stats: { timing, roads: roads.stats },
  };

  // STAGE HOOK — stage 2 passes its steps here (parcels, buildings, POIs, props, spawn).
  // `gen` gives them the shared helpers so nothing has to be rebuilt.
  const gen = { rng, layout, terrain, seed: String(seed) };
  for (const stage of opts.stages || []) {
    stage(data, gen);
    lap(stage.name || 'stage');
  }

  timing.total = +(now() - t0).toFixed(2);
  return data;
}
