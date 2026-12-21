// 별포 BYEOLPO — core/context.js
// Builds the game context `ctx` (GAME_PROMPT §6.2): every core service, the clock, the mode
// and the error / fallback records. Shared by the browser boot (src/boot.js) and the headless
// boot (src/core/headless.js); systems are added afterwards by core/loader.js.
//
// Nothing here touches `window` / `document` unguarded: the same code runs in Node (§13.4).

import * as THREE from 'three';
import RAPIER from 'rapier';
import { createConfig, paramsToObject } from './config.js';
import { createEvents } from './events.js';
import { createStorage, createSettings } from './settings.js';
import { TIER_NAMES, tierValues, applyTier, detectTier } from './quality.js';
import { createScheduler } from './scheduler.js';
import { createPhysics } from './physics.js';
import { createUniforms } from './uniforms.js';
import { createShaderLib } from './shaderlib.js';
import { createMaterials } from './materials.js';
import { createTexGen } from './texgen.js';
import { createAssets } from './assets.js';
import { createI18n } from './i18n.js';
import { createSave } from './save.js';
import { createDebug, createDebugGui } from './debug.js';
import { createInput } from './input.js';
import { mathx } from './mathx.js';
import { createRngFactory } from './rng.js';

/** tier used when nothing asks for one and there is no GPU to measure (Node) */
const HEADLESS_TIER = 'low';
const HEADLESS_VIEWPORT = Object.freeze({ width: 1280, height: 720, dpr: 1 });
const MESSAGE_CHARS = 600;
const STACK_CHARS = 2400;

/**
 * @typedef {Object} ErrorRecord       One entry of `ctx.errors` (= `__bp.errors`).
 * @property {string} sys              system (or layer / core service) the error belongs to
 * @property {string} phase            hook or stage: 'init' | 'update' | 'build' | 'render' ...
 * @property {string} message
 * @property {string} stack
 * @property {number} frame            ctx.time.frame when it happened
 * @property {number} simTime
 * @property {boolean} [disabled]      true on the entry that switched the hook / layer off
 *
 * @typedef {Object} FallbackRecord    One entry of `ctx.fallbacks` (= `__bp.fallbacks`).
 * @property {string} name             system name
 * @property {'missing'|'no-stub'|'broken'|'create-error'|'init-error'|'init-timeout'|'forced'} reason
 *           missing: the real file does not exist (stub used) · no-stub: neither the real file nor a
 *           stub exists (empty system used) · broken: the real file exists but importing it failed ·
 *           create-error / init-error / init-timeout: create(ctx) or init() threw / never settled ·
 *           forced: `?stub=` / `?only=` asked for the stub
 * @property {'stub'|'null'} using     what runs instead: `src/_stubs/<name>.js` or the empty system
 * @property {string} [detail]         error message, when there is one
 *
 * @typedef {Object} ContextOptions
 * @property {URLSearchParams|string|Record<string, any>|null} [params]   launch parameters (§7.1)
 * @property {string[]|null} [only]    overrides `params.only`
 * @property {string[]|null} [stub]    overrides `params.stub`
 * @property {HTMLCanvasElement|null} [canvas]
 * @property {boolean} [headless]      no DOM / WebGL (Node): `ctx.renderer` and `ctx.canvas` stay null
 * @property {string} [baseUrl]        project root URL (default: derived from this module's URL)
 * @property {boolean} [quiet]         do not print reported errors to the console (tests of failures)
 * @property {(e: {phase: string, fraction: number, label: string}) => void} [onProgress]
 */

/**
 * @param {ContextOptions} [opts]
 * @returns {Promise<any>} ctx without systems (`ctx.sys` is empty until core/loader.js runs)
 */
export async function createContext(opts = {}) {
  const headless = !!opts.headless;
  const baseUrl = opts.baseUrl || new URL('../../', import.meta.url).href;
  const raw = paramsToObject(opts.params);
  if (Array.isArray(opts.only)) raw.only = opts.only.join(',');
  if (Array.isArray(opts.stub)) raw.stub = opts.stub.join(',');
  const config = createConfig(raw, { baseUrl, headless });
  // `only: []` means "stubs for everything"; a comma list cannot say that.
  if (Array.isArray(opts.only)) config.params.only = opts.only.slice();
  if (Array.isArray(opts.stub)) config.params.stub = opts.stub.slice();
  const params = config.params;

  /** @type {ErrorRecord[]} */
  const errors = [];
  /** @type {FallbackRecord[]} */
  const fallbacks = [];
  const printed = new Set();

  /** @type {any} */
  const ctx = {
    THREE,
    RAPIER,
    canvas: headless ? null : opts.canvas || null,
    renderer: null,
    scene: null,
    camera: null,
    config,
    headless,
    time: { real: 0, sim: 0, dt: 0, realDt: 0, fixedDt: config.sim.fixedDt, frame: 0, scale: 1 },
    mode: 'boot',
    sys: {},
    /** name → {source: 'real'|'stub'|'null', reason: string|null, path: string} (loader) */
    sysInfo: {},
    errors,
    fallbacks,
    /** errors that did not fit into `errors` any more (only counted) */
    errorsDropped: 0,
    viewport: { ...HEADLESS_VIEWPORT },
    mathx,
    /** set by main.js: system dispatch for mode / quality changes */
    _core: { onMode: null, onQuality: null },
  };

  /**
   * Record an error without throwing. Every hook call, tile build, event listener and
   * scheduler task ends up here when it fails.
   * @param {string} sys @param {string} phase @param {any} err @param {Record<string, any>} [extra]
   * @returns {ErrorRecord}
   */
  ctx.reportError = (sys, phase, err, extra) => {
    const message = String((err && err.message) || err).slice(0, MESSAGE_CHARS);
    /** @type {ErrorRecord} */
    const rec = { sys: String(sys), phase: String(phase), message, stack: String((err && err.stack) || '').slice(0, STACK_CHARS), frame: ctx.time.frame, simTime: ctx.time.sim };
    if (extra) Object.assign(rec, extra);
    if (errors.length < config.boot.maxErrors) errors.push(rec);
    else ctx.errorsDropped++;
    // One console line per distinct failure: a hook that throws every frame must not flood it.
    const key = rec.sys + '|' + rec.phase + '|' + (rec.disabled ? 'off' : message);
    if (!opts.quiet && !printed.has(key) && printed.size < 400) {
      printed.add(key);
      console.error('[bp] ' + rec.sys + ' · ' + rec.phase + (rec.disabled ? ' (switched off)' : '') + ': ' + message, err && err.stack ? err : '');
    }
    return rec;
  };

  const report = ctx.reportError;
  const events = createEvents((err, type) => report('events', type, err));
  ctx.events = events;

  const progress = { phase: '', fraction: 0, label: '' };
  /** Boot progress: emits `boot:progress {phase, fraction, label}` (payload reused). */
  ctx.bootProgress = (phase, fraction, label) => {
    progress.phase = phase;
    progress.fraction = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
    progress.label = label || '';
    if (typeof opts.onProgress === 'function') {
      try {
        opts.onProgress(progress);
      } catch (err) {
        report('boot', 'onProgress', err);
      }
    }
    events.emit('boot:progress', progress);
  };

  // ---- settings / quality -------------------------------------------------------------------
  const storage = createStorage({ memoryOnly: headless });
  const settings = createSettings({ events, storage, key: config.storage.settings });
  ctx.storage = storage;
  ctx.settings = settings;
  if (params.lang) settings.override('game.lang', params.lang);
  if (params.mute) settings.override('audio.muted', true);
  if (params.fps) settings.override('graphics.showFps', true);

  let detected = null;
  const autoTier = () => {
    if (headless) return HEADLESS_TIER;
    if (!detected) detected = detectTier({ touchDevice: config.touchDevice });
    return detected.tier;
  };
  const wantedTier = () => {
    if (params.quality) return params.quality;
    const s = settings.get('graphics.tier', 'auto');
    return TIER_NAMES.includes(s) ? s : autoTier();
  };
  const quality = tierValues(wantedTier());
  const applyOverrides = () => {
    if (params.scale !== null && params.scale > 0) {
      // `?scale=`: a fixed render scale, dynamic resolution off (§7.1)
      quality.renderScale = Math.min(2, Math.max(0.25, params.scale));
      quality.dynamicRes = false;
    }
  };
  applyOverrides();
  ctx.quality = quality;
  /** how the tier was chosen (debug overlay / reports) */
  ctx.qualityInfo = () => ({ tier: quality.tier, forced: !!params.quality, detect: detected });

  // ---- services -----------------------------------------------------------------------------
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
  const scheduler = createScheduler({ now, onError: (label, err) => report('scheduler', label, err) });
  scheduler.setBudget(config.schedulerBudget[quality.tier]);
  ctx.scheduler = scheduler;

  await RAPIER.init();
  ctx.physics = createPhysics(RAPIER, { onError: (phase, err) => report('physics', phase, err) });

  const uniforms = createUniforms();
  ctx.uniforms = uniforms;
  // Registers THREE.ShaderChunk.bpFogPars / bpApplyFog (default exponential fog, §13.6).
  const shaderlib = createShaderLib({ uniforms, onFogChanged: () => ctx.materials && ctx.materials.refresh() });
  ctx.shaderlib = shaderlib;
  ctx.materials = createMaterials({ shaderlib });
  ctx.rng = createRngFactory(config.seed);
  ctx.debug = createDebug(ctx);
  ctx.texgen = createTexGen(ctx);
  ctx.assets = createAssets(ctx);
  ctx.i18n = createI18n({ events, settings, lang: settings.get('game.lang', 'ko') });
  ctx.save = createSave({ events, storage, prefix: config.storage.savePrefix, onError: report });
  ctx.input = createInput(ctx);
  if (params.debug && !headless) ctx.debug.gui = await createDebugGui(ctx);

  // ---- mode ---------------------------------------------------------------------------------
  const modes = config.sim.modes;
  /** @type {string[]} */
  const modeQueue = [];
  let switching = false;
  /**
   * Switch the game mode. Systems get `onMode(mode, prev)` in manifest order, then
   * `mode:changed {mode, prev}` is emitted. A call made from inside one of those is queued
   * and applied right after the current switch has been delivered to everyone.
   * @param {'menu'|'playing'|'paused'|'cutscene'|'photo'|'dead'} mode
   */
  ctx.setMode = (mode) => {
    if (!modes.includes(mode)) throw new Error('setMode: unknown mode "' + mode + '"');
    modeQueue.push(mode);
    if (switching) return;
    switching = true;
    try {
      while (modeQueue.length > 0) {
        const next = /** @type {string} */ (modeQueue.shift());
        if (next === ctx.mode) continue;
        const prev = ctx.mode;
        ctx.mode = next;
        if (ctx._core.onMode) ctx._core.onMode(next, prev);
        events.emit('mode:changed', { mode: next, prev });
      }
    } finally {
      switching = false;
      modeQueue.length = 0;
    }
  };

  // ---- quality ------------------------------------------------------------------------------
  /**
   * Switch the quality tier at runtime: `ctx.quality` keeps its identity and gets the new
   * values, systems get `onQuality(q)`, then `quality:changed {quality}` is emitted.
   * @param {'low'|'medium'|'high'|'ultra'} tier
   */
  ctx.setQuality = (tier) => {
    if (!TIER_NAMES.includes(tier)) throw new Error('setQuality: unknown tier "' + tier + '"');
    applyTier(quality, tier);
    applyOverrides();
    scheduler.setBudget(config.schedulerBudget[tier]);
    if (ctx._core.onQuality) ctx._core.onQuality(quality);
    events.emit('quality:changed', { quality });
  };
  // The settings menu only has to write 'graphics.tier'.
  events.on('settings:changed', (e) => {
    if (!e || e.path !== 'graphics.tier' || params.quality) return;
    const tier = wantedTier();
    if (tier !== quality.tier) ctx.setQuality(tier);
  });

  /**
   * New game / load after play has started = reopen the page with `?new=1` / `?continue=1`
   * (§13.13: there is no runtime reset). Returns false where there is no page to reload.
   * @param {'new'|'continue'|null} [kind]
   */
  ctx.restart = (kind) => {
    if (headless || typeof location === 'undefined') return false;
    const u = new URL(location.href);
    u.searchParams.delete('new');
    u.searchParams.delete('continue');
    if (kind === 'new' || kind === 'continue') u.searchParams.set(kind, '1');
    try {
      settings.flush();
    } catch (e) { /* storage full: nothing to do about it here */ }
    location.replace(u.href);
    return true;
  };

  return ctx;
}

export default createContext;
