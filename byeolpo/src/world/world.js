// 별포 BYEOLPO — world/world.js
// System `world` (core; GAME_PROMPT §7.12, §13.2–§13.4, §13.8): the tile manager wrapped as a
// system plus the layer registry, the height / surface provider slots and the static light
// index. It builds nothing itself — ground, terrain, props, buildings ... register layers.
//
//   init():   ctx.sys.world.registerLayer({ name: 'ground', levels: [0, 1, 2], *build(tile, level) { ... } })
//   runtime:  world.heightAt(x, z), world.surfaceAt(x, z), world.collidersReadyAt(x, z),
//             await world.ready(150)

import { createTileManager, TILE_SIZE } from './tiles.js';

/** provider failures reported before the provider is dropped (a throwing height function would flood the log) */
const PROVIDER_FAIL_LIMIT = 3;

/**
 * @typedef {import('./tiles.js').Tile} Tile
 * @typedef {import('./tiles.js').LayerDef} LayerDef
 * @typedef {import('./tiles.js').LightSource} LightSource
 * @typedef {'asphalt'|'concrete'|'paver'|'sand'|'grass'|'dirt'|'metal'|'wood'|'water'} Surface
 *
 * @typedef {Object} World
 * @property {number} tileSize                                   128
 * @property {(def: LayerDef) => LayerDef} registerLayer         Allowed during init. A layer is built for a
 *           tile only while the tile's level is one of `def.levels` (exact match): a layer with levels
 *           [0] shows nothing on a level-1 tile.
 * @property {(name: string) => boolean} unregisterLayer         remove a layer and everything it built
 * @property {(pos: {x:number,y?:number,z:number}, vel?: {x:number,y?:number,z:number}) => void} setFocus
 *           The point tiles are streamed around. camera calls it every frame (lateUpdate).
 * @property {{x:number,y:number,z:number}} focus                current focus (read-only)
 * @property {(radius?: number) => Promise<void>} ready          Resolves when every tile within `radius` of
 *           the focus is built at its level by every layer (level 0 with colliders). Always resolves:
 *           a layer whose build throws counts as built-empty.
 * @property {(x: number, z: number, yHint?: number) => number} heightAt     surface height (m)
 * @property {(x: number, z: number, yHint?: number) => Surface} surfaceAt
 * @property {(fn: ((x: number, z: number, yHint?: number) => number)|null) => void} setHeightProvider
 *           Single slot (§13.8): `ground` registers it. A second registration replaces the first.
 * @property {(fn: ((x: number, z: number, yHint?: number) => Surface)|null) => void} setSurfaceProvider
 * @property {number} waterLevel                                 −1.6
 * @property {(x: number, z: number) => boolean} isWater         open water at (x, z)
 * @property {(x: number, z: number) => Tile} tileAt
 * @property {(pos: {x:number,z:number}, r: number, out?: Tile[]) => Tile[]} tilesInRadius
 * @property {(x: number, z: number) => boolean} collidersReadyAt   level-0 colliders of every layer exist
 *           under (x, z). vehicles / characters hold bodies still where this is false (§13.4).
 * @property {{query(pos: {x:number,y?:number,z:number}, radius: number, out?: LightSource[]): LightSource[], count: number}} lightSources
 *           static lights of the level 0/1 tiles (`Built.lights`); the only consumer is `props` (§13.3)
 * @property {{built: number, building: number, pending: number, tiles: number, colliderGroups: number, layers: number}} stats
 *           built = tiles complete at their level, pending = tile-layer builds not finished
 *           (including the `building` ones that have started)
 * @property {() => string[]} layerNames
 * @property {(name: string) => {name: string, levels: number[], disabled: boolean, fails: number}|null} layerInfo
 * @property {() => any[]} snapshot                              per-tile state for debugging / tests
 */

/** @param {any} ctx @returns {World & Record<string, any>} */
export default function create(ctx) {
  const cfg = ctx.config.world;
  const report = (sys, phase, err) => {
    if (typeof ctx.reportError === 'function') ctx.reportError(sys, phase, err);
    else console.error('[world] ' + sys + ' ' + phase, err);
  };

  const rings = { near: 0, mid: 0, far: 0 };
  const tiles = createTileManager({
    scheduler: ctx.scheduler,
    physics: ctx.physics || null,
    events: ctx.events || null,
    getScene: () => ctx.scene || null,
    getRings() {
      const q = ctx.quality;
      rings.near = q.tileNear;
      rings.mid = q.tileMid;
      rings.far = cfg.tileFar[q.tier] === undefined ? q.tileMid : cfg.tileFar[q.tier];
      return rings;
    },
    hysteresis: cfg.hysteresis,
    reportError: report,
  });

  /** @type {Function|null} */
  let heightFn = null;
  /** @type {Function|null} */
  let surfaceFn = null;
  let heightOwner = null;
  let surfaceOwner = null;
  let heightFails = 0;
  let surfaceFails = 0;
  const roadY = cfg.roadY || 0;
  const waterLevel = cfg.waterLevel;
  const defaultSurface = cfg.defaultSurface || 'asphalt';

  function warnReplace(what, prev, next) {
    if (prev === next || !ctx.debug) return;
    ctx.debug.warn('world', what + ' provider replaced (' + (prev || 'unknown') + ' → ' + (next || 'unknown') + '): the slot is single, only ground registers it (§13.8)');
  }

  /** @type {World & Record<string, any>} */
  const world = {
    name: 'world',
    tileSize: TILE_SIZE,
    waterLevel,
    stats: tiles.stats,
    lightSources: tiles.lightSources,
    focus: tiles.focus,

    registerLayer: (def) => tiles.registerLayer(def),
    unregisterLayer: (name) => tiles.unregisterLayer(name),
    layerNames: () => tiles.layerNames(),
    layerInfo: (name) => tiles.layerInfo(name),
    snapshot: () => tiles.snapshot(),

    setFocus(pos, vel) {
      tiles.setFocus(pos, vel);
    },
    ready(radius = 0) {
      return tiles.ready(radius);
    },
    isReady(radius = 0) {
      return tiles.isReady(radius);
    },
    /** tiles within `radius` of the focus: complete / required (boot progress bar) */
    progress(radius = 0) {
      return tiles.progress(radius);
    },

    heightAt(x, z, yHint) {
      if (heightFn === null) return roadY;
      try {
        const h = heightFn(x, z, yHint);
        return typeof h === 'number' && h === h ? h : roadY;
      } catch (err) {
        report(heightOwner || 'world', 'heightProvider', err);
        if (++heightFails >= PROVIDER_FAIL_LIMIT) heightFn = null;
        return roadY;
      }
    },
    surfaceAt(x, z, yHint) {
      if (surfaceFn === null) return defaultSurface;
      try {
        return surfaceFn(x, z, yHint) || defaultSurface;
      } catch (err) {
        report(surfaceOwner || 'world', 'surfaceProvider', err);
        if (++surfaceFails >= PROVIDER_FAIL_LIMIT) surfaceFn = null;
        return defaultSurface;
      }
    },
    setHeightProvider(fn) {
      if (fn !== null && typeof fn !== 'function') throw new TypeError('world.setHeightProvider: expected (x, z, yHint?) => number or null');
      if (heightFn && fn) warnReplace('height', heightOwner, tiles.owner);
      heightFn = fn;
      heightOwner = fn ? tiles.owner : null;
      heightFails = 0;
    },
    setSurfaceProvider(fn) {
      if (fn !== null && typeof fn !== 'function') throw new TypeError('world.setSurfaceProvider: expected (x, z, yHint?) => Surface or null');
      if (surfaceFn && fn) warnReplace('surface', surfaceOwner, tiles.owner);
      surfaceFn = fn;
      surfaceOwner = fn ? tiles.owner : null;
      surfaceFails = 0;
    },
    isWater(x, z) {
      return world.surfaceAt(x, z) === 'water' || world.heightAt(x, z) < waterLevel;
    },

    tileAt: (x, z) => tiles.tileAt(x, z),
    tilesInRadius: (pos, r, out) => tiles.tilesInRadius(pos, r, out),
    collidersReadyAt: (x, z) => tiles.collidersReadyAt(x, z),

    // ---- loader only ----------------------------------------------------------------------
    /** tag given to layers / providers registered from now on (the system being initialised) */
    get owner() {
      return tiles.owner;
    },
    set owner(tag) {
      tiles.owner = tag;
    },
    /** forget everything a system registered (its init failed and a stub takes its place) */
    removeOwned(tag) {
      let n = tiles.removeOwned(tag);
      if (heightFn && heightOwner === tag) {
        heightFn = null;
        heightOwner = null;
        n++;
      }
      if (surfaceFn && surfaceOwner === tag) {
        surfaceFn = null;
        surfaceOwner = null;
        n++;
      }
      return n;
    },

    // ---- hooks ----------------------------------------------------------------------------
    init() {},
    update() {
      // follow a focus moved during the simulation phases; freeing is left to lateUpdate
      tiles.update(0);
    },
    lateUpdate() {
      // camera has set the focus by now: tiles ahead of the view are queued first
      const cam = ctx.camera;
      if (cam && cam.matrixWorld) {
        const e = cam.matrixWorld.elements;
        tiles.setView(-e[8], -e[10]);
      }
      tiles.update();
    },
    onQuality() {
      tiles.invalidate();
    },
    dispose() {
      tiles.dispose();
      heightFn = surfaceFn = null;
    },
  };
  return world;
}
