// 별포 BYEOLPO — world/tiles.js
// Tile manager: world streaming (GAME_PROMPT §6.9, §7.12, §13.2–§13.4). Pure logic — it
// knows nothing about what a layer builds. world.js wraps it into the `world` system.
//
// The world is cut into 128 m tiles; tile (ix, iz) covers x ∈ [ix·128, (ix+1)·128),
// z ∈ [iz·128, (iz+1)·128). Around the focus every tile is assigned a LEVEL by the distance
// from the focus to the nearest point of the tile:
//     0  within quality.tileNear   full detail + static colliders
//     1  within quality.tileMid    mid detail
//     2  within tileFar (config)   far silhouette
// A tile keeps its finer level until the focus is 16 m past the ring (hysteresis).
//
// A layer lists the levels it has something to show for. `build(tile, level)` runs once
// when a tile enters one of those levels; the previous level's result is disposed AFTER the
// new one is attached (no holes), or straight away when the layer has nothing for the new
// level. Builds are generators run by the scheduler, a handful at a time, nearest first and
// biased toward the direction of travel.

export const TILE_SIZE = 128;

// ---- tuning ----
/** the focus must move this far (m) before ring membership is evaluated again */
const RETARGET_DIST = 6;
/** tile builds handed to the scheduler at once; the rest wait here, re-sorted as the focus moves */
const MAX_ACTIVE_BUILDS = 6;
/** results of tiles that left every ring are disposed at this rate (tile-layers per update) */
const MAX_DISPOSE_PER_UPDATE = 8;
/** how much nearer a tile straight ahead counts than one behind (0 = no bias) */
const FRONT_BIAS = 0.4;
const MIN_SPEED_FOR_BIAS = 1.5;
/** weight of the travel direction against the view direction (1) in that bias */
const TRAVEL_WEIGHT = 1.5;
/** the view must turn past this cosine (~32 deg) before the build order is re-sorted */
const VIEW_RESORT_COS = 0.85;
/** consecutive tiles a layer may fail before it is switched off (§13.2) */
const LAYER_FAIL_LIMIT = 3;
/** scheduler priority bands by level; + (0..1] for nearness. Default task priority is 0. */
const PRIORITY_BAND = [20, 10, 0];

/**
 * @typedef {{ix: number, iz: number, key: string, x0: number, z0: number, x1: number, z1: number, cx: number, cz: number, level: number}} Tile
 *           `level` is the level currently assigned to the tile (−1: outside every ring).
 *
 * @typedef {{x: number, y: number, z: number, color: number|{r:number,g:number,b:number}, intensity: number, radius: number, kind: 'lamp'|'sign'|'window'|'signal'}} LightSource
 *
 * @typedef {Object} Built   What a layer's build() returns (or null/undefined for "nothing here").
 * @property {import('three').Object3D} [object3d]   added to the scene on attach, removed on disposal
 * @property {(group: import('../core/physics.js').StaticGroup) => void} [colliders]
 *           called once, for level 0 only, with a fresh static collider group that the manager owns
 * @property {LightSource[]} [lights]                static light sources (kept for levels 0 and 1 only)
 * @property {() => void} [dispose]                  free geometries / textures made for this tile
 *
 * @typedef {Object} LayerDef
 * @property {string} name
 * @property {number[]} levels     subset of [0, 1, 2]
 * @property {(tile: Tile, level: number) => Generator<any, Built|null|undefined|void, any> | Built | null | undefined | Promise<Built|null|undefined>} build
 *           Normally a generator that yields every 2–4 ms. It may yield a Promise to wait for it.
 *           A cancelled build gets `return()` called on its generator: free partial work in `finally`.
 */

/**
 * @param {Object} d
 * @param {import('../core/scheduler.js').Scheduler} d.scheduler
 * @param {import('../core/physics.js').Physics|null} d.physics
 * @param {import('../core/events.js').Events|null} [d.events]
 * @param {() => any} d.getScene                      scene to attach object3d to (may return null)
 * @param {() => {near: number, mid: number, far: number}} d.getRings   ring radii in metres
 * @param {number} [d.hysteresis=16]
 * @param {(sys: string, phase: string, err: any) => void} [d.reportError]
 */
export function createTileManager(d) {
  const S = TILE_SIZE;
  const H = d.hysteresis === undefined ? 16 : d.hysteresis;
  const report = d.reportError || ((sys, phase, err) => console.error('[tiles] ' + sys + ' ' + phase, err));

  /** @type {any[]} */
  const layers = [];
  /** @type {Map<number, any>} */
  const recs = new Map();
  /** builds waiting for a scheduler slot, sorted ascending by priority (pop = most urgent) */
  /** @type {any[]} */
  let backlog = [];
  let backlogDirty = false;
  let active = 0;
  /** @type {Array<{shown: any, layer: any}>} */
  const disposeQueue = [];
  /** @type {Array<{radius: number, resolve: () => void}>} */
  const waiters = [];

  const focus = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  /** unit xz view direction of the camera (0, 0 = unknown) */
  const view = { x: 0, z: 0 };
  let evalX = Infinity;
  let evalZ = Infinity;
  /** view direction the current build order was sorted for */
  let biasX = 0;
  let biasZ = 0;
  let dirty = true;
  let stamp = 0;
  let owner = null;
  let disposed = false;
  /** live layers that build level 0 (and with it colliders) */
  let solidLayers = 0;
  const countSolidLayers = () => {
    solidLayers = 0;
    for (let i = 0; i < layers.length; i++) if (!layers[i].disabled && layers[i].levels.has(0)) solidLayers++;
  };

  const stats = { built: 0, building: 0, pending: 0, tiles: 0, colliderGroups: 0, layers: 0, retargets: 0 };
  const evBuilt = { tile: /** @type {any} */ (null), level: 0 };
  const evDisposed = { tile: /** @type {any} */ (null), level: 0 };

  const keyOf = (ix, iz) => (ix + 0x8000) * 0x10000 + (iz + 0x8000);

  function rectDist(rec, x, z) {
    const t = rec.tile;
    const dx = x < t.x0 ? t.x0 - x : x > t.x1 ? x - t.x1 : 0;
    const dz = z < t.z0 ? t.z0 - z : z > t.z1 ? z - t.z1 : 0;
    return Math.sqrt(dx * dx + dz * dz);
  }

  function createRec(ix, iz) {
    /** @type {Tile} */
    const tile = { ix, iz, key: ix + ',' + iz, x0: ix * S, z0: iz * S, x1: (ix + 1) * S, z1: (iz + 1) * S, cx: (ix + 0.5) * S, cz: (iz + 0.5) * S, level: -1 };
    const rec = { tile, want: -1, slots: layers.map((layer) => ({ layer, shown: null, pending: null })), stamp: 0, complete: -1, solid: false, prioDist: 0 };
    recs.set(keyOf(ix, iz), rec);
    stats.tiles++;
    return rec;
  }

  /** Level a layer should show for a tile assigned `want` (−1: nothing). */
  function targetLevel(layer, want) {
    return want >= 0 && layer.levels.has(want) ? want : -1;
  }

  // ---- attach / detach ----------------------------------------------------------------------

  function attach(rec, layer, level, built) {
    const shown = { level, built, object3d: null, group: null, lights: null };
    if (!built) return shown;
    if (built.object3d) {
      const scene = d.getScene();
      if (scene) scene.add(built.object3d);
      shown.object3d = built.object3d;
    }
    if (level === 0 && typeof built.colliders === 'function' && d.physics) {
      const group = d.physics.staticGroup();
      stats.colliderGroups++;
      shown.group = group;
      try {
        built.colliders(group);
      } catch (err) {
        report(layer.name, 'colliders', err);
      }
    }
    if (level <= 1 && Array.isArray(built.lights) && built.lights.length > 0) shown.lights = built.lights;
    return shown;
  }

  function detach(shown, layer) {
    if (shown.object3d && shown.object3d.parent) shown.object3d.parent.remove(shown.object3d);
    if (shown.group) {
      shown.group.dispose();
      shown.group = null;
      stats.colliderGroups--;
    }
    shown.lights = null;
    const built = shown.built;
    shown.built = null;
    if (built && typeof built.dispose === 'function') {
      try {
        built.dispose();
      } catch (err) {
        report(layer.name, 'dispose', err);
      }
    }
  }

  function normalize(layer, r) {
    if (r === null || r === undefined) return null;
    if (typeof r !== 'object') {
      report(layer.name, 'build', new TypeError('layer "' + layer.name + '": build() must return {object3d?, colliders?, lights?, dispose?} or nothing, got ' + typeof r));
      return null;
    }
    return r.isObject3D ? { object3d: r } : r;
  }

  // ---- build queue --------------------------------------------------------------------------

  function enqueue(rec, slot, level) {
    const p = { rec, slot, level, prio: 0, task: null, started: false, cancelled: false };
    slot.pending = p;
    backlog.push(p);
    backlogDirty = true;
    stats.pending++;
  }

  function cancelPending(slot) {
    const p = slot.pending;
    if (!p) return;
    slot.pending = null;
    stats.pending--;
    p.cancelled = true;
    if (p.task) p.task.cancel();   // → finished() via onDone
    else backlogDirty = true;      // dropped lazily in pump()
  }

  function finished(p, task) {
    active--;
    if (p.started) stats.building--;
    const layer = p.slot.layer;
    if (p.cancelled || task.state === 'cancelled') {
      if (!p.cancelled && p.slot.pending === p) {
        // Cancelled from outside (scheduler.cancelOwned): the tile still wants it, queue it again.
        p.cancelled = true;
        p.slot.pending = null;
        stats.pending--;
        reconcile(p.rec, p.slot);
        refresh(p.rec);
      }
      pump();
      return;
    }
    let built = null;
    if (task.state === 'failed') {
      report(layer.name, 'build', task.error);
      layer.fails++;
    } else {
      layer.fails = 0;
      built = normalize(layer, task.result);
    }
    // commit: new result in, previous level out
    const { rec, slot } = p;
    slot.pending = null;
    stats.pending--;
    const old = slot.shown;
    try {
      slot.shown = attach(rec, layer, p.level, built);
    } catch (err) {
      report(layer.name, 'attach', err);
      slot.shown = { level: p.level, built: null, object3d: null, group: null, lights: null };
    }
    if (old) detach(old, layer);
    if (layer.fails >= LAYER_FAIL_LIMIT && !layer.disabled) disableLayer(layer);
    refresh(rec);
    pump();
    checkWaiters();
  }

  function submit(p) {
    const layer = p.slot.layer;
    const tile = p.rec.tile;
    const level = p.level;
    active++;
    // A build belongs to the system that registered the layer, not to whoever happened to
    // trigger this pump (the loader tags scheduler tasks with the system being initialised).
    const prevOwner = d.scheduler.owner;
    d.scheduler.owner = layer.owner;
    try {
      p.task = d.scheduler.addTask(function* tileBuild() {
        p.started = true;
        stats.building++;
        let r = layer.build(tile, level);
        if (r && typeof r.next === 'function') r = yield* r;
        else if (r && typeof r.then === 'function') r = yield r;
        return r;
      }, {
        priority: PRIORITY_BAND[level] + 1 / (1 + p.rec.prioDist / 100),
        label: 'tile:' + layer.name + ':' + tile.key + ':L' + level,
        onDone: (task) => finished(p, task),
      });
    } finally {
      d.scheduler.owner = prevOwner;
    }
  }

  function pump() {
    if (disposed) return;
    if (backlogDirty) {
      let w = 0;
      for (let i = 0; i < backlog.length; i++) {
        const p = backlog[i];
        if (p.cancelled) continue;
        p.prio = (2 - p.level) * 1e6 - p.rec.prioDist;
        backlog[w++] = p;
      }
      backlog.length = w;
      backlog.sort((a, b) => a.prio - b.prio);
      backlogDirty = false;
    }
    while (active < MAX_ACTIVE_BUILDS && backlog.length > 0) {
      const p = backlog.pop();
      if (!p.cancelled) submit(p);
    }
  }

  // ---- per-tile state -----------------------------------------------------------------------

  function reconcile(rec, slot) {
    const layer = slot.layer;
    if (layer.disabled) {
      // A switched-off layer builds nothing new; what it already shows stays until the tile leaves.
      if (slot.pending) cancelPending(slot);
      if (rec.want < 0 && slot.shown) {
        retire(slot.shown, layer);
        slot.shown = null;
      }
      return;
    }
    const t = targetLevel(layer, rec.want);
    if (slot.pending && slot.pending.level !== t) cancelPending(slot);
    if (t === -1) {
      if (slot.shown) {
        retire(slot.shown, layer);
        slot.shown = null;
      }
      return;
    }
    if (slot.shown && slot.shown.level === t) return;
    if (!slot.pending) enqueue(rec, slot, t);
  }

  /** Recompute `complete` / `solid` of a tile and emit the tile events on change. */
  function refresh(rec) {
    let complete = rec.want >= 0;
    let solid = true;
    let showsL0 = rec.want === 0;
    for (let i = 0; i < rec.slots.length; i++) {
      const slot = rec.slots[i];
      const layer = slot.layer;
      if (slot.shown && slot.shown.level === 0) showsL0 = true;
      if (layer.disabled) continue;
      if (slot.pending) complete = false;
      else {
        const t = targetLevel(layer, rec.want);
        if (t !== -1 && !(slot.shown && slot.shown.level === t)) complete = false;
      }
      if (layer.levels.has(0) && !(slot.shown && slot.shown.level === 0)) solid = false;
    }
    rec.solid = solid && showsL0;
    const now = complete ? rec.want : -1;
    if (now === rec.complete) return;
    if (rec.complete >= 0) {
      stats.built--;
      if (d.events) {
        evDisposed.tile = rec.tile;
        evDisposed.level = rec.complete;
        d.events.emit('world:tileDisposed', evDisposed);
      }
    }
    rec.complete = now;
    if (now >= 0) {
      stats.built++;
      if (d.events) {
        evBuilt.tile = rec.tile;
        evBuilt.level = now;
        d.events.emit('world:tileBuilt', evBuilt);
      }
    }
  }

  function setWant(rec, level) {
    rec.want = level;
    rec.tile.level = level;
    for (let i = 0; i < rec.slots.length; i++) reconcile(rec, rec.slots[i]);
    refresh(rec);
  }

  function disableLayer(layer) {
    layer.disabled = true;
    countSolidLayers();
    report(layer.name, 'build', new Error('layer "' + layer.name + '" switched off after ' + LAYER_FAIL_LIMIT + ' consecutive tile build failures'));
    for (const rec of recs.values()) {
      reconcile(rec, rec.slots[layer.index]);
      refresh(rec);
    }
  }

  // ---- ring assignment ----------------------------------------------------------------------

  function retarget() {
    if (disposed) return;
    const rings = d.getRings();
    const rNear = Math.max(0, rings.near);
    const rMid = Math.max(rNear, rings.mid);
    const rFar = Math.max(rMid, rings.far);
    const fx = focus.x;
    const fz = focus.z;
    evalX = fx;
    evalZ = fz;
    dirty = false;
    stamp++;
    stats.retargets++;

    // "ahead" = where the camera looks, pulled toward the direction of travel when moving
    const speed = Math.sqrt(vel.x * vel.x + vel.z * vel.z);
    let dirX = view.x;
    let dirZ = view.z;
    if (speed > MIN_SPEED_FOR_BIAS) {
      dirX += (vel.x / speed) * TRAVEL_WEIGHT;
      dirZ += (vel.z / speed) * TRAVEL_WEIGHT;
    }
    const dl = Math.sqrt(dirX * dirX + dirZ * dirZ);
    if (dl > 1e-4) {
      dirX /= dl;
      dirZ /= dl;
    } else {
      dirX = dirZ = 0;
    }

    const reach = rFar + H;
    const ix0 = Math.floor((fx - reach) / S);
    const ix1 = Math.floor((fx + reach) / S);
    const iz0 = Math.floor((fz - reach) / S);
    const iz1 = Math.floor((fz + reach) / S);
    if (layers.length > 0) {
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          let rec = recs.get(keyOf(ix, iz));
          const x0 = ix * S;
          const z0 = iz * S;
          const dx = fx < x0 ? x0 - fx : fx > x0 + S ? fx - x0 - S : 0;
          const dz = fz < z0 ? z0 - fz : fz > z0 + S ? fz - z0 - S : 0;
          const dist = Math.sqrt(dx * dx + dz * dz);
          const cur = rec ? rec.want : -1;
          let level;
          if (dist <= rNear || (cur === 0 && dist <= rNear + H)) level = 0;
          else if (dist <= rMid || (cur >= 0 && cur <= 1 && dist <= rMid + H)) level = 1;
          else if (dist <= rFar || (cur >= 0 && dist <= rFar + H)) level = 2;
          else level = -1;
          if (!rec) {
            if (level === -1) continue;
            rec = createRec(ix, iz);
          }
          rec.stamp = stamp;
          // priority distance: centre distance, shortened for tiles ahead of the motion
          const cx = rec.tile.cx - fx;
          const cz = rec.tile.cz - fz;
          const cd = Math.sqrt(cx * cx + cz * cz);
          const ahead = cd > 1 ? (cx * dirX + cz * dirZ) / cd : 0;
          rec.prioDist = cd * (1 - FRONT_BIAS * (ahead > 0 ? ahead : 0));
          if (rec.want !== level) setWant(rec, level);
        }
      }
    }
    // tiles outside the scanned window, and records that are empty now
    for (const [key, rec] of recs) {
      if (rec.stamp !== stamp && rec.want !== -1) setWant(rec, -1);
      if (rec.want === -1) {
        let empty = true;
        for (let i = 0; i < rec.slots.length; i++) if (rec.slots[i].shown || rec.slots[i].pending) empty = false;
        if (empty) {
          recs.delete(key);
          stats.tiles--;
        }
      }
    }
    backlogDirty = true;
    pump();
  }

  function maybeRetarget() {
    const dx = focus.x - evalX;
    const dz = focus.z - evalZ;
    if (dirty || !(dx * dx + dz * dz < RETARGET_DIST * RETARGET_DIST)) retarget();
  }

  // ---- readiness ----------------------------------------------------------------------------

  function isReady(radius) {
    if (layers.length === 0) return true;
    const fx = focus.x;
    const fz = focus.z;
    const ix0 = Math.floor((fx - radius) / S);
    const ix1 = Math.floor((fx + radius) / S);
    const iz0 = Math.floor((fz - radius) / S);
    const iz1 = Math.floor((fz + radius) / S);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const rec = recs.get(keyOf(ix, iz));
        if (!rec || rec.want < 0) continue;       // outside every ring: nothing is required there
        if (rec.complete === rec.want) continue;
        if (rectDist(rec, fx, fz) <= radius) return false;
      }
    }
    return true;
  }

  function checkWaiters() {
    if (waiters.length === 0) return;
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (!isReady(waiters[i].radius)) continue;
      const w = waiters[i];
      waiters.splice(i, 1);
      w.resolve();
    }
  }

  /**
   * A tile result that left the ring: take it out of the scene now (cheap), and queue only the
   * expensive part (collider removal, GPU dispose). Before, the object stayed in the scene until
   * its turn in the queue — after a teleport or a tier change hundreds of stale tiles kept drawing
   * for ~300 frames.
   */
  function retire(shown, layer) {
    if (shown.object3d && shown.object3d.parent) shown.object3d.parent.remove(shown.object3d);
    shown.lights = null;
    disposeQueue.push({ shown, layer });
  }

  function processDisposals(max) {
    let n = 0;
    while (disposeQueue.length > 0 && n < max) {
      const e = /** @type {any} */ (disposeQueue.shift());
      detach(e.shown, e.layer);
      n++;
    }
  }

  // ---- public -------------------------------------------------------------------------------

  const manager = {
    tileSize: S,
    stats,
    focus,
    velocity: vel,
    view,
    /** @type {string|null} loader only: tag given to layers registered from now on */
    get owner() {
      return owner;
    },
    set owner(tag) {
      owner = tag === undefined ? null : tag;
    },

    /** @param {LayerDef} def */
    registerLayer(def) {
      if (!def || typeof def.name !== 'string' || !def.name) throw new TypeError('world.registerLayer: `name` is required');
      if (typeof def.build !== 'function') throw new TypeError('world.registerLayer("' + def.name + '"): `build(tile, level)` is required');
      if (!Array.isArray(def.levels) || def.levels.length === 0 || def.levels.some((l) => l !== 0 && l !== 1 && l !== 2)) {
        throw new TypeError('world.registerLayer("' + def.name + '"): `levels` must be a non-empty subset of [0, 1, 2]');
      }
      if (layers.some((l) => l.name === def.name)) throw new Error('world.registerLayer: layer "' + def.name + '" is already registered');
      const layer = { name: def.name, levels: new Set(def.levels), build: def.build.bind(def), def, index: layers.length, fails: 0, disabled: false, owner };
      layers.push(layer);
      stats.layers = layers.length;
      countSolidLayers();
      for (const rec of recs.values()) {
        const slot = { layer, shown: null, pending: null };
        rec.slots.push(slot);
        reconcile(rec, slot);
        refresh(rec);
      }
      dirty = true;
      backlogDirty = true;
      return def;
    },

    /** Remove a layer and everything it built. @param {string} name @returns {boolean} */
    unregisterLayer(name) {
      const idx = layers.findIndex((l) => l.name === name);
      if (idx < 0) return false;
      const layer = layers[idx];
      for (const rec of recs.values()) {
        const slot = rec.slots[idx];
        if (slot.pending) cancelPending(slot);
        if (slot.shown) detach(slot.shown, layer);
        rec.slots.splice(idx, 1);
      }
      layers.splice(idx, 1);
      for (let i = 0; i < layers.length; i++) layers[i].index = i;
      stats.layers = layers.length;
      countSolidLayers();
      for (const rec of recs.values()) refresh(rec);
      dirty = true;
      checkWaiters();
      return true;
    },

    /** Loader only: drop the layers registered under `tag`. @returns {number} */
    removeOwned(tag) {
      const names = layers.filter((l) => l.owner === tag).map((l) => l.name);
      for (const n of names) manager.unregisterLayer(n);
      return names.length;
    },

    layerNames() {
      return layers.map((l) => l.name);
    },
    /** @param {string} name @returns {{name: string, levels: number[], disabled: boolean, fails: number}|null} */
    layerInfo(name) {
      const l = layers.find((x) => x.name === name);
      return l ? { name: l.name, levels: [...l.levels], disabled: l.disabled, fails: l.fails } : null;
    },

    setFocus(pos, velocity) {
      if (pos) {
        focus.x = +pos.x || 0;
        focus.y = +pos.y || 0;
        focus.z = +pos.z || 0;
      }
      if (velocity) {
        vel.x = +velocity.x || 0;
        vel.y = +velocity.y || 0;
        vel.z = +velocity.z || 0;
      } else {
        vel.x = vel.y = vel.z = 0;
      }
    },

    /**
     * Horizontal view direction of the camera (need not be normalised; 0, 0 = unknown). Tiles
     * in front are built first.
     * @param {number} dx @param {number} dz
     */
    setView(dx, dz) {
      const l = Math.sqrt(dx * dx + dz * dz);
      const nx = l > 1e-6 ? dx / l : 0;
      const nz = l > 1e-6 ? dz / l : 0;
      if (nx * biasX + nz * biasZ < VIEW_RESORT_COS && (nx !== biasX || nz !== biasZ)) {
        biasX = nx;
        biasZ = nz;
        dirty = true;
      }
      view.x = nx;
      view.z = nz;
    },

    /** Rings changed (quality switch) or anything else that invalidates the assignment. */
    invalidate() {
      dirty = true;
    },

    /**
     * Once per frame: dispose a few leftovers, follow the focus, resolve `ready()` promises.
     * @param {number} [disposeBudget] tile-layer results freed by this call
     */
    update(disposeBudget = MAX_DISPOSE_PER_UPDATE) {
      if (disposed) return;
      if (disposeBudget > 0) processDisposals(disposeBudget);
      maybeRetarget();
      checkWaiters();
    },

    /**
     * Resolves when every tile within `radius` of the focus has been built at its level by
     * every layer (level 0 includes colliders). Progress needs `scheduler.run()` to be called.
     * @param {number} [radius=0] @returns {Promise<void>}
     */
    ready(radius = 0) {
      if (disposed) return Promise.resolve();
      retarget();
      if (isReady(radius)) return Promise.resolve();
      return new Promise((resolve) => waiters.push({ radius, resolve }));
    },
    isReady(radius = 0) {
      maybeRetarget();
      return isReady(radius);
    },

    /**
     * The tile under (x, z). Inside the rings this is the manager's live record (`level` 0..2);
     * outside it is a fresh descriptor with `level` −1.
     * @returns {Tile}
     */
    tileAt(x, z) {
      const ix = Math.floor(x / S);
      const iz = Math.floor(z / S);
      const rec = recs.get(keyOf(ix, iz));
      if (rec) return rec.tile;
      return { ix, iz, key: ix + ',' + iz, x0: ix * S, z0: iz * S, x1: (ix + 1) * S, z1: (iz + 1) * S, cx: (ix + 0.5) * S, cz: (iz + 0.5) * S, level: -1 };
    },
    /**
     * Level-0 colliders of every layer exist under (x, z). True everywhere while no layer
     * builds level 0 at all: then there is nothing to wait for.
     */
    collidersReadyAt(x, z) {
      if (solidLayers === 0) return true;
      const rec = recs.get(keyOf(Math.floor(x / S), Math.floor(z / S)));
      return !!rec && rec.solid;
    },
    /**
     * How far `ready(radius)` is: tiles within `radius` of the focus that are complete / required.
     * @param {number} [radius=0] @returns {{done: number, total: number}}
     */
    progress(radius = 0) {
      const out = { done: 0, total: 0 };
      const fx = focus.x;
      const fz = focus.z;
      const ix0 = Math.floor((fx - radius) / S);
      const ix1 = Math.floor((fx + radius) / S);
      const iz0 = Math.floor((fz - radius) / S);
      const iz1 = Math.floor((fz + radius) / S);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const rec = recs.get(keyOf(ix, iz));
          if (!rec || rec.want < 0 || rectDist(rec, fx, fz) > radius) continue;
          out.total++;
          if (rec.complete === rec.want) out.done++;
        }
      }
      return out;
    },
    /**
     * Tiles (inside a ring) whose rectangle is within `r` of `pos`. `out` is cleared first.
     * @param {{x: number, z: number}} pos @param {number} r @param {Tile[]} [out] @returns {Tile[]}
     */
    tilesInRadius(pos, r, out = []) {
      out.length = 0;
      const ix0 = Math.floor((pos.x - r) / S);
      const ix1 = Math.floor((pos.x + r) / S);
      const iz0 = Math.floor((pos.z - r) / S);
      const iz1 = Math.floor((pos.z + r) / S);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const rec = recs.get(keyOf(ix, iz));
          if (rec && rec.want >= 0 && rectDist(rec, pos.x, pos.z) <= r) out.push(rec.tile);
        }
      }
      return out;
    },

    /** Static light sources collected from `Built.lights` of level 0/1 tiles (§13.3). */
    lightSources: {
      /**
       * @param {{x: number, y?: number, z: number}} pos @param {number} radius
       * @param {LightSource[]} [out] cleared first @returns {LightSource[]}
       */
      query(pos, radius, out = []) {
        out.length = 0;
        const ix0 = Math.floor((pos.x - radius) / S);
        const ix1 = Math.floor((pos.x + radius) / S);
        const iz0 = Math.floor((pos.z - radius) / S);
        const iz1 = Math.floor((pos.z + radius) / S);
        const r2 = radius * radius;
        const py = pos.y === undefined ? null : pos.y;
        for (let iz = iz0; iz <= iz1; iz++) {
          for (let ix = ix0; ix <= ix1; ix++) {
            const rec = recs.get(keyOf(ix, iz));
            if (!rec) continue;
            for (let s = 0; s < rec.slots.length; s++) {
              const shown = rec.slots[s].shown;
              const list = shown && shown.lights;
              if (!list) continue;
              for (let i = 0; i < list.length; i++) {
                const l = list[i];
                const dx = l.x - pos.x;
                const dz = l.z - pos.z;
                const dy = py === null ? 0 : l.y - py;
                if (dx * dx + dy * dy + dz * dz <= r2) out.push(l);
              }
            }
          }
        }
        return out;
      },
      get count() {
        let n = 0;
        for (const rec of recs.values()) for (let s = 0; s < rec.slots.length; s++) {
          const shown = rec.slots[s].shown;
          if (shown && shown.lights) n += shown.lights.length;
        }
        return n;
      },
    },

    /** Tiles with their assignment, for debugging and tests. */
    snapshot() {
      const out = [];
      for (const rec of recs.values()) {
        out.push({
          key: rec.tile.key, want: rec.want, complete: rec.complete, solid: rec.solid,
          layers: rec.slots.map((s) => ({ name: s.layer.name, shown: s.shown ? s.shown.level : -1, pending: s.pending ? s.pending.level : -1 })),
        });
      }
      return out;
    },

    dispose() {
      if (disposed) return;
      for (const rec of recs.values()) {
        for (let i = 0; i < rec.slots.length; i++) {
          const slot = rec.slots[i];
          if (slot.pending) cancelPending(slot);
          if (slot.shown) detach(slot.shown, slot.layer);
          slot.shown = null;
        }
      }
      disposed = true;
      processDisposals(Infinity);
      recs.clear();
      backlog = [];
      stats.tiles = stats.built = stats.pending = stats.building = 0;
      const w = waiters.splice(0);
      for (let i = 0; i < w.length; i++) w[i].resolve();
    },
  };
  return manager;
}

export default createTileManager;
