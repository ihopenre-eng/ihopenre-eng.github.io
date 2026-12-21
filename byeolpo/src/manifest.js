// 별포 BYEOLPO — manifest.js
// The list of systems, where their real modules live, and the order in which their hooks
// run (GAME_PROMPT §6.3, §13.1). Pure data: no imports, safe in Node.
//
// `path` and `stub` are relative to `src/`. The loader imports `path`; when that is not
// possible (missing file, syntax error, init() throwing, `?stub=` / `?only=`) it falls back to
// `stub`, and when there is no stub file either, to `_stubs/_null.js`. Every fallback is
// listed in `__bp.fallbacks`. A wrong file name therefore fails SILENTLY into the stub: the
// paths below are the only ones the game ever loads.

/**
 * @typedef {Object} SystemEntry
 * @property {string} name     key in `ctx.sys`
 * @property {string} path     real module, relative to src/
 * @property {string|null} stub   permanent stub, relative to src/ (null: core system, never stubbed)
 * @property {boolean} [core]  implemented by the core itself; `?only=` / `?stub=` do not apply
 */

/** Init order (= `start()`, `onMode`, `onResize`, `onQuality` order; `dispose` runs in reverse). */
/** @type {ReadonlyArray<Readonly<SystemEntry>>} */
export const SYSTEMS = Object.freeze([
  { name: 'gfx', path: 'render/gfx.js' },
  { name: 'audio', path: 'audio/audio.js' },
  { name: 'env', path: 'env/env.js' },
  { name: 'fx', path: 'fx/fx.js' },
  { name: 'propArt', path: 'world/propArt/propArt.js' },
  { name: 'vehicleArt', path: 'vehicles/art/vehicleArt.js' },
  { name: 'characterArt', path: 'characters/art/characterArt.js' },
  { name: 'city', path: 'city/city.js' },
  { name: 'world', path: 'world/world.js', core: true },
  { name: 'ground', path: 'world/ground/ground.js' },
  { name: 'terrain', path: 'world/terrain/terrain.js' },
  { name: 'props', path: 'world/props/props.js' },
  { name: 'buildings', path: 'buildings/buildings.js' },
  { name: 'landmarks', path: 'landmarks/landmarks.js' },
  { name: 'vehicles', path: 'vehicles/vehicles.js' },
  { name: 'characters', path: 'characters/characters.js' },
  { name: 'traffic', path: 'ai/traffic.js' },
  { name: 'peds', path: 'ai/peds.js' },
  { name: 'police', path: 'ai/police.js' },
  { name: 'player', path: 'game/player/player.js' },
  { name: 'weapons', path: 'game/weapons/weapons.js' },
  { name: 'camera', path: 'game/camera/camera.js' },
  { name: 'economy', path: 'game/economy/economy.js' },
  { name: 'missions', path: 'game/missions/missions.js' },
  { name: 'activities', path: 'game/activities/activities.js' },
  { name: 'hud', path: 'ui/hud/hud.js' },
  { name: 'minimap', path: 'ui/minimap/minimap.js' },
  { name: 'menu', path: 'ui/menu/menu.js' },
  { name: 'touch', path: 'ui/touch/touch.js' },
  { name: 'radio', path: 'audio/radio.js' },
  { name: 'flow', path: 'game/flow/flow.js' },
].map((e) => Object.freeze({ name: e.name, path: e.path, stub: e.core ? null : '_stubs/' + e.name + '.js', core: !!e.core })));

/** Stand-in for a system that has neither a usable real module nor a stub file. */
export const NULL_STUB = '_stubs/_null.js';

export const SYSTEM_NAMES = Object.freeze(SYSTEMS.map((e) => e.name));

/**
 * Per-phase call order (GAME_PROMPT §6.3; `flow` last in update per §13.13).
 * A system that implements a hook without being named in that phase's list is still called:
 * after the listed ones, in init order (for lateUpdate: just before `gfx`, which stays last).
 */
export const ORDER = Object.freeze({
  fixedUpdate: Object.freeze(['player', 'traffic', 'peds', 'police', 'weapons', 'vehicles', 'characters', 'missions', 'activities', 'fx']),
  postPhysics: Object.freeze(['vehicles', 'characters', 'weapons', 'police', 'missions']),
  update: Object.freeze(['env', 'city', 'world', 'ground', 'terrain', 'props', 'buildings', 'landmarks', 'vehicles', 'characters', 'traffic',
    'peds', 'police', 'player', 'weapons', 'missions', 'activities', 'economy', 'fx', 'audio', 'radio', 'hud', 'minimap', 'menu', 'touch', 'flow']),
  lateUpdate: Object.freeze(['camera', 'env', 'world', 'props', 'buildings', 'vehicles', 'characters', 'fx', 'audio', 'hud', 'minimap', 'gfx']),
});

/** Phases dispatched every frame / step, in this order around `physics.step()`. */
export const PHASES = Object.freeze(['fixedUpdate', 'postPhysics', 'update', 'lateUpdate']);

/** Hooks that every system may implement besides the phases. */
export const LIFECYCLE = Object.freeze(['init', 'start', 'onResize', 'onQuality', 'onMode', 'dispose']);

/**
 * Systems of one phase in call order.
 * @param {'fixedUpdate'|'postPhysics'|'update'|'lateUpdate'} phase
 * @param {(name: string) => boolean} implementsHook  does system `name` have this hook?
 * @returns {string[]}
 */
export function phaseOrder(phase, implementsHook) {
  const listed = ORDER[phase] || [];
  const out = listed.filter((n) => implementsHook(n));
  const extra = SYSTEM_NAMES.filter((n) => !listed.includes(n) && implementsHook(n));
  if (extra.length === 0) return out;
  if (phase === 'lateUpdate' && out[out.length - 1] === 'gfx') {
    out.splice(out.length - 1, 0, ...extra);
    return out;
  }
  return out.concat(extra);
}

/** @param {string} name @returns {Readonly<SystemEntry>|undefined} */
export function entryOf(name) {
  return SYSTEMS.find((e) => e.name === name);
}

export default SYSTEMS;
