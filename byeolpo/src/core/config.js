// 별포 BYEOLPO — core/config.js
// Static constants + parsed launch parameters (`ctx.config`). Nothing here changes after boot.

export const VERSION = '0.1.0';

/** Simulation constants (GAME_PROMPT §6.4, §6.10). */
export const SIM = Object.freeze({
  fixedDt: 1 / 60,
  maxStepsPerFrame: 4,
  maxFrameDt: 0.1,
  gravity: -9.81,
  /** modes in which the fixed-step simulation runs */
  simulatedModes: Object.freeze(['playing', 'cutscene', 'dead', 'menu']),
  modes: Object.freeze(['boot', 'menu', 'playing', 'paused', 'cutscene', 'photo', 'dead']),
});

/** World constants (GAME_PROMPT §6.1, §6.9). */
export const WORLD = Object.freeze({
  tileSize: 128,
  /** a tile keeps its finer level until the focus is this far past the ring boundary (m) */
  hysteresis: 16,
  /** level-2 (far) ring radius per tier; not part of the §4.1 quality table */
  tileFar: Object.freeze({ low: 900, medium: 1400, high: 2000, ultra: 2600 }),
  /** radius awaited before the first frame (m): normal boot / `?fast=1` */
  bootRadius: 420,
  bootRadiusFast: 72,
  /** radius flushed synchronously by `__bp.teleport` so the ground exists on arrival */
  teleportRadius: 72,
  roadY: 0,
  sidewalkY: 0.15,
  waterLevel: -1.6,
  defaultSurface: 'asphalt',
  bounds: Object.freeze({ minX: -1900, maxX: 1900, minZ: -1500, maxZ: 1500 }),
});

/** Per-frame scheduler budget in ms by tier (GAME_PROMPT §4.2). */
export const SCHEDULER_BUDGET = Object.freeze({ low: 3, medium: 3, high: 4, ultra: 5 });

/** UI palette (GAME_PROMPT §3.1). */
export const PALETTE = Object.freeze({
  navy: '#0B1220', teal: '#19C3B1', amber: '#FFB547', coral: '#FF5A4F', paper: '#F2F0EA',
});

export const STORAGE = Object.freeze({
  settings: 'byeolpo.settings.v1',
  savePrefix: 'byeolpo.save.v1.',
});

export const BOOT = Object.freeze({
  /** a system whose init() has not settled after this long is replaced by its stub */
  initTimeoutSec: 90,
  /** scheduler budget per pump while the boot screen is up (ms) */
  loadBudgetMs: 14,
  /** `world.ready()` at boot gives up after this long and the game starts anyway (s) */
  worldTimeoutSec: 240,
  /** entries kept in `__bp.errors`; later errors are only counted */
  maxErrors: 200,
});

/** Hook isolation (GAME_PROMPT §6.3). */
export const ISOLATION = Object.freeze({
  /** consecutive throws of one hook of one system before that hook is switched off */
  maxConsecutive: 3,
  /** total throws of one hook of one system before it is switched off (flaky hooks) */
  maxTotal: 30,
});

/** Surface kinds (GAME_PROMPT §6.10). */
export const SURFACES = Object.freeze(['asphalt', 'concrete', 'paver', 'sand', 'grass', 'dirt', 'metal', 'wood', 'water']);

/** Collider userData.type values (GAME_PROMPT §6.10). */
export const COLLIDER_TYPES = Object.freeze(['ground', 'building', 'prop', 'vehicle', 'character', 'water', 'trigger']);

const BOOL_TRUE = new Set(['1', 'true', 'yes', 'on', '']);

/**
 * Normalise launch parameters from any of: URLSearchParams, a query string, or a plain object.
 * @param {URLSearchParams|string|Record<string, any>|null|undefined} src
 * @returns {Record<string, string>}
 */
export function paramsToObject(src) {
  /** @type {Record<string, string>} */
  const out = {};
  if (!src) return out;
  if (typeof src === 'string') src = new URLSearchParams(src);
  if (typeof URLSearchParams !== 'undefined' && src instanceof URLSearchParams) {
    for (const [k, v] of src) out[k] = v;
    return out;
  }
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v === undefined || v === null || v === false) continue;
    out[k] = v === true ? '1' : Array.isArray(v) ? v.join(',') : String(v);
  }
  return out;
}

/** @param {string|undefined} v @returns {string[]|null} */
function list(v) {
  if (v === undefined || v === null) return null;
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

/** @param {string|undefined} v @returns {boolean} */
function flag(v) {
  return v !== undefined && BOOL_TRUE.has(String(v).toLowerCase());
}

/** @param {string|undefined} v @returns {number|null} */
function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * @typedef {Object} LaunchParams   Parsed URL / boot parameters (GAME_PROMPT §7.1).
 * @property {Record<string,string>} raw   every parameter as given (systems may read their own extras here)
 * @property {string[]|null} only          real modules for these systems only
 * @property {string[]|null} stub          stubs for these systems
 * @property {boolean} autostart           skip the menu (also true with `new` / `continue`)
 * @property {boolean} newGame             `?new=1`: start a fresh game right away (§13.13; read by `flow`)
 * @property {boolean} continueGame        `?continue=1`: load the auto save right away (§13.13; read by `flow`)
 * @property {boolean} test                deterministic test mode (1 step per rendered frame)
 * @property {string} seed                 world seed
 * @property {number|null} time            hour of day to force (0..24)
 * @property {string|null} weather         weather type to force
 * @property {'low'|'medium'|'high'|'ultra'|null} quality
 * @property {{x:number, z:number, heading:number}|null} pos   spawn override
 * @property {string|null} vehicle         blueprint id to spawn and enter
 * @property {boolean} nohud
 * @property {'ko'|'en'|null} lang
 * @property {boolean} mute
 * @property {boolean} debug
 * @property {boolean} fast                small initial tile radius
 * @property {number|null} scale           fixed render scale (disables dynamic resolution)
 * @property {boolean} fps                 show the fps overlay
 */

/**
 * @param {Record<string,string>} raw
 * @returns {LaunchParams}
 */
export function parseParams(raw) {
  const tiers = ['low', 'medium', 'high', 'ultra'];
  let pos = null;
  if (raw.pos) {
    const p = String(raw.pos).split(',').map(Number);
    if (Number.isFinite(p[0]) && Number.isFinite(p[1])) {
      pos = { x: p[0], z: p[1], heading: Number.isFinite(p[2]) ? p[2] : 0 };
    }
  }
  return {
    raw,
    only: list(raw.only),
    stub: list(raw.stub),
    autostart: flag(raw.autostart) || flag(raw.new) || flag(raw.continue),
    newGame: flag(raw.new),
    continueGame: flag(raw.continue) && !flag(raw.new),
    test: flag(raw.test),
    seed: raw.seed ? String(raw.seed) : 'byeolpo',
    time: num(raw.time),
    weather: raw.weather ? String(raw.weather) : null,
    quality: /** @type {any} */ (tiers.includes(raw.quality) ? raw.quality : null),
    pos,
    vehicle: raw.vehicle ? String(raw.vehicle) : null,
    nohud: flag(raw.nohud),
    lang: /** @type {any} */ (raw.lang === 'ko' || raw.lang === 'en' ? raw.lang : null),
    mute: flag(raw.mute),
    debug: flag(raw.debug),
    fast: flag(raw.fast),
    scale: num(raw.scale),
    fps: flag(raw.fps),
  };
}

/**
 * @typedef {Object} Config
 * @property {string} version
 * @property {typeof SIM} sim
 * @property {typeof WORLD} world
 * @property {typeof PALETTE} palette
 * @property {typeof STORAGE} storage
 * @property {typeof BOOT} boot
 * @property {typeof ISOLATION} isolation
 * @property {typeof SCHEDULER_BUDGET} schedulerBudget
 * @property {readonly string[]} surfaces
 * @property {readonly string[]} colliderTypes
 * @property {LaunchParams} params
 * @property {string} seed          world seed (== params.seed)
 * @property {string} baseUrl       absolute URL of the project root (ends with '/'). Resolve
 *                                  assets against this, never against the document URL.
 * @property {string} srcUrl        absolute URL of `src/`
 * @property {boolean} headless     true when running without a DOM/renderer (Node tests)
 * @property {boolean} touchDevice  coarse-pointer / mobile device
 */

/**
 * @param {Record<string,string>} rawParams
 * @param {{baseUrl: string, headless?: boolean}} env
 * @returns {Config}
 */
export function createConfig(rawParams, env) {
  const params = parseParams(rawParams);
  const hasNav = typeof navigator !== 'undefined';
  const ua = hasNav ? navigator.userAgent || '' : '';
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (hasNav && /Mac/.test(ua) && navigator.maxTouchPoints > 1);
  const touch = hasNav && (navigator.maxTouchPoints > 0) && mobileUA;
  return {
    version: VERSION,
    sim: SIM,
    world: WORLD,
    palette: PALETTE,
    storage: STORAGE,
    boot: BOOT,
    isolation: ISOLATION,
    schedulerBudget: SCHEDULER_BUDGET,
    surfaces: SURFACES,
    colliderTypes: COLLIDER_TYPES,
    params,
    seed: params.seed,
    baseUrl: env.baseUrl,
    srcUrl: env.baseUrl + 'src/',
    headless: !!env.headless,
    touchDevice: !!touch,
  };
}

export default createConfig;
