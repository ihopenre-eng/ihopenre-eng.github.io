// 별포 BYEOLPO — core/headless.js
// The game without a browser (GAME_PROMPT §13.4): the same context, loader, hook order and
// step function as index.html, minus DOM, WebGL and audio. Physics, AI and gameplay tests run
// on this in Node (much faster than a headless browser); only rendering needs tools/shot.mjs.
//
//   // tests/vehicle.drive.test.mjs — run with: node --import ./tools/register.mjs --test tests/
//   import { createHeadlessCtx } from '../src/core/headless.js';
//   const ctx = await createHeadlessCtx({ only: ['vehicles'] });   // everything else: stubs
//   const car = ctx.sys.vehicles.spawn('bom', { position: new ctx.THREE.Vector3(24, 0, 30), heading: 0 });
//   car.setControls({ throttle: 1 });
//   await ctx.step(3);                                              // 180 fixed steps
//   assert.ok(car.state.speedKmh > 20);
//   ctx.dispose();
//
// THE HEADLESS RULE for everything that may be loaded here (src/core/**, src/_stubs/**, and any
// real module a test lists in `only`): when `ctx.headless === true` there is no `window`,
// `document`, canvas, WebGL or AudioContext, and `ctx.renderer` / `ctx.canvas` are null. Do not
// touch them at module top level or in create()/init() without checking. THREE math, Object3D,
// geometries and materials work fine in Node; `ctx.scene` and `ctx.camera` exist (gfx stub);
// `ctx.texgen` hands out 1×1 placeholder textures.

import { createContext } from './context.js';
import { createMain } from '../main.js';
import { createBp } from './automation.js';

/**
 * @typedef {Object} HeadlessOptions
 * @property {string[]} [only]      systems to load from their real module (default: none — all stubs)
 * @property {string[]} [stub]      systems to force to their stub even if listed in `only`
 * @property {string} [seed]        world seed
 * @property {'low'|'medium'|'high'|'ultra'} [quality]   default 'low' (smallest tile rings)
 * @property {Record<string, any>} [params]   any other launch parameter of §7.1 (pos, time, weather, vehicle ...)
 * @property {Record<string, ((ctx: any) => any)|string>} [systems]
 *           Test doubles: system name → create(ctx) function (or a module URL) used as the REAL
 *           module of that system.
 * @property {boolean} [quiet]      do not print reported errors (tests that provoke failures)
 * @property {number} [initTimeoutSec]   how long an async init() may take before the stub takes over (default 90)
 * @property {boolean} [boot=true]  false: return the context before systems are loaded; call
 *           `await ctx.boot()` yourself
 */

/**
 * @param {HeadlessOptions} [opts]
 * @returns {Promise<any>} ctx with, in addition to the §6.2 fields:
 *   `ctx.step(sec)`            same as `__bp.step` (returns a Promise — always await)
 *   `ctx.until(cond, maxSec)`  step until `cond()` is truthy or the promise settles; false on timeout
 *   `ctx.bp`                   the `__bp` object (teleport, input, spawnVehicle, state ...)
 *   `ctx.main`                 loop internals (render(n), hookHealth(), perf)
 *   `ctx.dispose()`            dispose every system and free the physics world
 */
export async function createHeadlessCtx(opts = {}) {
  /** @type {Record<string, any>} */
  const params = { autostart: 1, fast: 1, ...(opts.params || {}) };
  if (opts.seed !== undefined) params.seed = opts.seed;
  if (opts.quality) params.quality = opts.quality;
  const ctx = await createContext({
    headless: true,
    params,
    only: Array.isArray(opts.only) ? opts.only : [],
    stub: Array.isArray(opts.stub) ? opts.stub : undefined,
    quiet: !!opts.quiet,
  });
  if (opts.systems) ctx._core.overrides = { ...opts.systems };
  if (opts.initTimeoutSec > 0) ctx._core.initTimeoutSec = opts.initTimeoutSec;

  const main = createMain(ctx);
  const bp = createBp(ctx, main);
  ctx.main = main;
  ctx.bp = bp;
  ctx.step = (seconds) => main.step(seconds);
  ctx.until = (cond, maxSec) => main.stepUntil(cond, maxSec);
  let disposed = false;
  ctx.dispose = () => {
    if (disposed) return;
    disposed = true;
    main.dispose();
  };
  let booted = null;
  ctx.boot = () => {
    if (!booted) {
      booted = main.boot(bp);
      bp.ready = booted;
      booted.catch(() => {});
    }
    return booted;
  };
  if (opts.boot !== false) await ctx.boot();
  return ctx;
}

export default createHeadlessCtx;
