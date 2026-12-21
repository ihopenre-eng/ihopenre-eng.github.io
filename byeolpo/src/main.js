// 별포 BYEOLPO — main.js
// The game loop (GAME_PROMPT §6.3, §6.4, §13.2–§13.4): hook dispatch with error isolation,
// the frame function, the manual stepping used by tools and tests, and the boot sequence that
// the browser (src/boot.js) and Node (src/core/headless.js) share.
//
// One frame:
//   input.update
//   [simulated modes]  acc += realDt × time.scale
//                      while acc ≥ 1/60 (≤ 4): fixedUpdate → physics.step → postPhysics
//   update(time.dt) → lateUpdate(time.dt) → scheduler.run → gfx.render(time.dt)
//
// time.realDt = clamped wall-clock dt. time.dt = realDt × time.scale in the simulated modes
// (playing, cutscene, dead, menu) and 0 in paused / photo / boot (§13.3).

import { SYSTEM_NAMES, PHASES, phaseOrder } from './manifest.js';
import { loadSystems } from './core/loader.js';

/** tolerance when comparing the accumulator with the fixed step (1/60 is not exact in binary) */
const STEP_EPS = 1e-7;
/** smoothing of the fps / frame-time read-outs */
const PERF_EMA = 0.08;
/** the loop is considered stalled (hidden tab, breakpoint) beyond this gap; fps is not measured across it */
const STALL_MS = 500;
/** poll interval of pumpUntil() while the frame loop drives the scheduler */
const WAIT_MS = 16;

/**
 * @typedef {Object} Main
 * @property {(bp: any) => Promise<void>} boot       load systems → world.ready → start() → first mode
 * @property {() => void} startLoop                  start the requestAnimationFrame loop (browser)
 * @property {() => void} stopLoop
 * @property {boolean} running
 * @property {boolean} manual                        true: frames only happen through step() / render()
 * @property {(on: boolean) => void} setManual
 * @property {(seconds: number, opts?: {render?: boolean}) => Promise<void>} step
 *           round(seconds × 60) fixed steps without rendering, one macrotask yielded after each
 * @property {(n?: number) => Promise<void>} render  n frames with time.dt = 0 (nothing simulated)
 * @property {(cond: (() => any)|Promise<any>, maxSec?: number) => Promise<any>} stepUntil
 *           step until `cond()` is truthy / the promise settles; resolves false after maxSec
 * @property {(p: Promise<any>, opts?: {timeoutSec?: number, onPump?: () => void}) => Promise<any>} pumpUntil
 *           await `p`, running the scheduler meanwhile if no frame loop is doing it
 * @property {(hook: string, a?: any, b?: any, c?: any) => void} broadcast   lifecycle hook to every system
 * @property {(force?: boolean) => void} resize      re-measure the viewport and send onResize if it changed
 * @property {(() => {width: number, height: number, dpr: number})|null} viewportSource
 * @property {() => void} rebuild                    re-read the hook lists from ctx.sys
 * @property {((realDt: number) => void)|null} preTick   called at the start of every frame (automation)
 * @property {{fps: number, frameMs: number, tickMs: number, stepMs: number}} perf
 * @property {() => Array<{sys: string, hook: string, total: number, disabled: boolean}>} hookHealth
 * @property {() => void} dispose
 */

/**
 * @param {any} ctx  context from core/context.js
 * @returns {Main}
 */
export function createMain(ctx) {
  const { time, config, events, input, physics, scheduler, uniforms } = ctx;
  const sim = config.sim;
  const fixedDt = sim.fixedDt;
  const maxSteps = sim.maxStepsPerFrame;
  const simulated = new Set(sim.simulatedModes);
  const iso = config.isolation;
  const testMode = !!config.params.test;
  const hasRaf = !ctx.headless && typeof requestAnimationFrame === 'function';
  const hasDoc = !ctx.headless && typeof document !== 'undefined';
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

  // ---- hook dispatch with isolation (§6.3) --------------------------------------------------
  /** @type {Record<string, any[]>} */
  const lists = { fixedUpdate: [], postPhysics: [], update: [], lateUpdate: [] };
  /** @type {any} */
  let renderEntry = null;
  /** instance → hook name → health record; a replaced instance starts clean */
  const health = new WeakMap();
  /** @type {any[]} */
  const healthList = [];

  function healthOf(inst, name, hook) {
    let m = health.get(inst);
    if (!m) health.set(inst, (m = new Map()));
    let h = m.get(hook);
    if (!h) {
      h = { sys: name, hook, consecutive: 0, total: 0, disabled: false };
      m.set(hook, h);
      healthList.push(h);
    }
    return h;
  }

  function failed(h, err) {
    h.consecutive++;
    h.total++;
    const off = !h.disabled && (h.consecutive >= iso.maxConsecutive || h.total >= iso.maxTotal);
    if (off) h.disabled = true;
    ctx.reportError(h.sys, h.hook, err, off ? { disabled: true } : undefined);
  }

  /** A hook that returned a promise (it should not, but `async update()` happens): judge it when it settles. */
  function settle(h, promise) {
    promise.then(() => {
      h.consecutive = 0;
    }, (err) => failed(h, err));
  }

  function entry(name, hook) {
    const inst = ctx.sys[name];
    return { inst, fn: inst[hook], h: healthOf(inst, name, hook) };
  }

  function rebuild() {
    for (const phase of PHASES) {
      const order = phaseOrder(phase, (n) => !!ctx.sys[n] && typeof ctx.sys[n][phase] === 'function');
      lists[phase] = order.map((n) => entry(n, phase));
    }
    const gfx = ctx.sys.gfx;
    renderEntry = gfx && typeof gfx.render === 'function' ? entry('gfx', 'render') : null;
  }

  function run(list, dt) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const h = e.h;
      if (h.disabled) continue;
      try {
        const r = e.fn.call(e.inst, dt);
        if (r !== undefined && r !== null && typeof r.then === 'function') settle(h, r);
        else if (h.consecutive !== 0) h.consecutive = 0;
      } catch (err) {
        failed(h, err);
      }
    }
  }

  /** start / onMode / onResize / onQuality: every system that has the hook, manifest order. */
  function broadcast(hook, a, b, c) {
    for (let i = 0; i < SYSTEM_NAMES.length; i++) {
      const name = SYSTEM_NAMES[i];
      const inst = ctx.sys[name];
      if (!inst || typeof inst[hook] !== 'function') continue;
      const h = healthOf(inst, name, hook);
      if (h.disabled) continue;
      try {
        const r = inst[hook](a, b, c);
        if (r !== undefined && r !== null && typeof r.then === 'function') settle(h, r);
        else h.consecutive = 0;
      } catch (err) {
        failed(h, err);
      }
    }
  }

  ctx._core.onMode = (mode, prev) => broadcast('onMode', mode, prev);
  ctx._core.onQuality = (q) => {
    broadcast('onQuality', q);
    resize(true); // dprCap / renderScale may have changed
  };

  // ---- viewport -----------------------------------------------------------------------------
  /** @type {Main} */
  let main;
  function resize(force) {
    if (main.viewportSource) {
      const v = main.viewportSource();
      const cur = ctx.viewport;
      if (!force && v.width === cur.width && v.height === cur.height && v.dpr === cur.dpr) return;
      cur.width = v.width;
      cur.height = v.height;
      cur.dpr = v.dpr;
    } else if (!force) {
      return;
    }
    broadcast('onResize', ctx.viewport.width, ctx.viewport.height, ctx.viewport.dpr);
  }

  // ---- the frame ----------------------------------------------------------------------------
  const physHealth = { sys: 'physics', hook: 'step', consecutive: 0, total: 0, disabled: false };
  healthList.push(physHealth);
  const perf = { fps: 0, frameMs: 0, tickMs: 0, stepMs: 0 };
  let acc = 0;

  /**
   * @param {number} realDt        seconds of wall-clock time this frame stands for
   * @param {boolean} simulate     false: nothing is simulated whatever the mode (render-only frames)
   * @param {boolean} render
   * @param {boolean} deterministic   test / manual stepping: no leftover time, interpolation off
   */
  function tick(realDt, simulate, render, deterministic) {
    const t0 = now();
    time.realDt = realDt;
    time.real += realDt;
    time.frame++;
    if (main.preTick) main.preTick(realDt);
    input.update();

    let dt = 0;
    if (simulate && simulated.has(ctx.mode)) {
      const scale = time.scale > 0 ? time.scale : 0;
      dt = realDt * scale;
      acc += dt;
      let n = 0;
      while (acc >= fixedDt - STEP_EPS && n < maxSteps) {
        input.beginFixedStep();
        time.dt = fixedDt;
        run(lists.fixedUpdate, fixedDt);
        if (!physHealth.disabled) {
          try {
            physics.step();
            physHealth.consecutive = 0;
          } catch (err) {
            failed(physHealth, err);
          }
        }
        run(lists.postPhysics, fixedDt);
        time.sim += fixedDt;
        acc -= fixedDt;
        n++;
      }
      if (n > 0) input.endFixedSteps();
      // more than 4 steps behind: the excess is dropped, the game slows down instead of spiralling
      if (acc >= fixedDt || acc < 0) acc = 0;
      physics.alpha = deterministic ? 1 : acc / fixedDt;
    }
    time.dt = dt;
    uniforms.uTime.value += dt;

    run(lists.update, dt);
    run(lists.lateUpdate, dt);
    scheduler.run();
    ctx.debug.update(realDt);
    if (render && renderEntry && !renderEntry.h.disabled) {
      try {
        renderEntry.fn.call(renderEntry.inst, dt);
        renderEntry.h.consecutive = 0;
      } catch (err) {
        failed(renderEntry.h, err);
      }
    }
    const ms = now() - t0;
    perf.tickMs += (ms - perf.tickMs) * PERF_EMA;
  }

  /** The loop must survive a failure in core code too. */
  function safeTick(realDt, simulate, render, deterministic) {
    try {
      tick(realDt, simulate, render, deterministic);
    } catch (err) {
      ctx.reportError('main', 'frame', err);
    }
  }

  // ---- real-time loop -----------------------------------------------------------------------
  let running = false;
  let rafId = 0;
  let last = 0;
  let manual = false;
  let stepping = 0;
  let booting = false;

  function frame(nowMs) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const gap = nowMs - last;
    last = nowMs;
    if (manual || stepping > 0) return;
    if (gap > 0 && gap < STALL_MS) {
      perf.frameMs = perf.frameMs > 0 ? perf.frameMs + (gap - perf.frameMs) * PERF_EMA : gap;
      perf.fps = 1000 / perf.frameMs;
    }
    let realDt = gap > 0 ? gap / 1000 : 0;
    if (testMode) realDt = fixedDt;                       // wall clock ignored: exactly one step per frame
    else if (realDt > sim.maxFrameDt) realDt = sim.maxFrameDt;
    safeTick(realDt, true, true, testMode);
  }

  const loopDriving = () => running && !manual && stepping === 0 && !(hasDoc && document.hidden);

  // ---- manual stepping (§13.4) --------------------------------------------------------------
  // One macrotask is yielded between steps so that promise continuations (await chains in
  // gameplay code, scheduler sleepers) run before the next step.
  /** @type {() => Promise<void>} */
  let yieldTask;
  let port = null;
  if (typeof setImmediate === 'function') {
    yieldTask = () => new Promise((resolve) => setImmediate(resolve)); // Node: keeps no handle open
  } else if (typeof MessageChannel === 'function') {
    const mc = new MessageChannel();
    /** @type {Array<() => void>} */
    const waiting = [];
    mc.port1.onmessage = () => {
      const w = waiting.shift();
      if (w) w();
    };
    port = mc.port1;
    yieldTask = () => new Promise((resolve) => {
      waiting.push(/** @type {any} */ (resolve));
      mc.port2.postMessage(0);
    });
  } else {
    yieldTask = () => new Promise((resolve) => setTimeout(resolve, 0));
  }

  /** step() / render() calls run one after the other, never interleaved */
  let chain = Promise.resolve();
  function enqueue(job) {
    const p = chain.then(job);
    chain = p.then(() => {}, () => {});
    return p;
  }

  async function runFrames(n, simulate, render) {
    stepping++;
    const t0 = now();
    try {
      for (let i = 0; i < n; i++) {
        safeTick(fixedDt, simulate, render, true);
        await yieldTask();
      }
    } finally {
      stepping--;
      if (n > 0 && simulate) perf.stepMs = (now() - t0) / n;
    }
  }

  function step(seconds, opts) {
    const n = Math.max(0, Math.round((Number(seconds) || 0) / fixedDt));
    const render = !!(opts && opts.render);
    return enqueue(() => runFrames(n, true, render));
  }

  function render(n = 1) {
    const count = Math.max(0, Math.round(Number(n) || 0));
    return enqueue(() => runFrames(count, false, true));
  }

  function stepUntil(cond, maxSec = 30) {
    const limit = Math.max(0, Math.round(maxSec / fixedDt));
    return enqueue(async () => {
      let done = false;
      let value;
      let error = null;
      const isFn = typeof cond === 'function';
      if (!isFn && cond && typeof cond.then === 'function') {
        cond.then((v) => {
          done = true;
          value = v === undefined ? true : v;
        }, (e) => {
          done = true;
          error = e || new Error('rejected');
        });
      } else if (!isFn) {
        throw new TypeError('stepUntil: expected a function or a promise');
      }
      stepping++;
      try {
        await yieldTask();
        for (let i = 0; i <= limit; i++) {
          if (isFn) {
            value = cond();
            if (value) done = true;
          }
          if (done || i === limit) break;
          safeTick(fixedDt, true, false, true);
          await yieldTask();
        }
      } finally {
        stepping--;
      }
      if (error) throw error;
      return done ? value : false;
    });
  }

  async function pumpUntil(promise, o = {}) {
    let settled = false;
    let value;
    let error = null;
    Promise.resolve(promise).then((v) => {
      settled = true;
      value = v;
    }, (e) => {
      settled = true;
      error = e || new Error('rejected');
    });
    const t0 = now();
    const budget = config.boot.loadBudgetMs;
    await yieldTask();
    while (!settled) {
      if (o.timeoutSec > 0 && now() - t0 > o.timeoutSec * 1000) {
        throw Object.assign(new Error('timed out after ' + o.timeoutSec + ' s'), { timedOut: true });
      }
      const driven = loopDriving();
      if (!driven) scheduler.run(budget);
      if (o.onPump) o.onPump();
      // the frame loop is doing the work: just wait for it instead of spinning
      await (driven ? new Promise((resolve) => setTimeout(resolve, WAIT_MS)) : yieldTask());
    }
    if (error) throw error;
    return value;
  }

  // ---- boot sequence (§13.2) ----------------------------------------------------------------
  function spawnPoint() {
    const p = config.params.pos;
    if (p) return { x: p.x, y: 0, z: p.z, heading: p.heading || 0 };
    const city = ctx.sys.city;
    const s = city && city.data && city.data.spawn && city.data.spawn.player;
    if (s && Number.isFinite(s.x) && Number.isFinite(s.z)) return { x: s.x, y: Number.isFinite(s.y) ? s.y : 0, z: s.z, heading: s.heading || 0 };
    return { x: 0, y: 0, z: 0, heading: 0 };
  }

  /** `?time=` `?weather=` `?pos=` `?vehicle=` (§7.1), through the same calls a tool would make. */
  async function applyLaunchParams(bp) {
    const p = config.params;
    if (p.time !== null) bp.setTime(p.time);
    if (p.weather) bp.setWeather(p.weather, true);
    if (p.pos) await bp.teleport(p.pos.x, p.pos.z, p.pos.heading || 0);
    if (p.vehicle) {
      const id = bp.spawnVehicle(p.vehicle);
      if (id !== null && id !== undefined && id !== -1) bp.enterVehicle(id);
    }
  }

  async function boot(bp) {
    const params = config.params;
    booting = true;
    try {
      // 1 + 2: import, create, init (init may await scheduler work: keep it running)
      await pumpUntil(loadSystems(ctx));
      // Everything can be stubbed away except a place to draw: without scene / camera (and, in a
      // browser, a WebGL renderer) there is no game to show.
      const missing = !ctx.scene ? 'ctx.scene' : !ctx.camera ? 'ctx.camera' : !ctx.headless && !ctx.renderer ? 'ctx.renderer' : null;
      if (missing) {
        const f = ctx.fallbacks.find((x) => x.name === 'gfx');
        throw Object.assign(new Error('gfx did not provide ' + missing + (f && f.detail ? ': ' + f.detail : '')), { i18nKey: 'boot.noRenderer' });
      }
      rebuild();
      resize(true);

      // 3: the world around the spawn point
      const world = ctx.sys.world;
      const radius = params.fast ? config.world.bootRadiusFast : config.world.bootRadius;
      world.setFocus(spawnPoint());
      ctx.bootProgress('world', 0, '');
      try {
        await pumpUntil(world.ready(radius), {
          timeoutSec: config.boot.worldTimeoutSec,
          onPump() {
            const pr = world.progress(radius);
            ctx.bootProgress('world', pr.total > 0 ? pr.done / pr.total : 1, '');
          },
        });
      } catch (err) {
        // A layer that never finishes must not keep the game on the loading screen for ever.
        ctx.reportError('world', 'ready', err);
      }
      ctx.bootProgress('world', 1, '');

      // 4: start() in manifest order, then the first mode
      let applied = false;
      let reapplied = false;
      events.on('game:started', () => {
        // a new game started later (menu → flow) resets time / weather / position: apply the
        // launch parameters once more on top of it
        if (!applied || reapplied) return;
        reapplied = true;
        applyLaunchParams(bp).catch((err) => ctx.reportError('boot', 'params', err));
      });
      broadcast('start');
      rebuild(); // a start() may have added hooks to its own instance
      const info = ctx.sysInfo.menu;
      const menuWorks = !!info && info.source !== 'null';
      ctx.setMode(params.autostart || !menuWorks ? 'playing' : 'menu');
      await applyLaunchParams(bp);
      applied = true;
      ctx.bootProgress('done', 1, '');
    } finally {
      booting = false;
    }
  }

  main = {
    boot,
    perf,
    viewportSource: null,
    preTick: null,
    rebuild,
    broadcast,
    resize,
    step,
    render,
    stepUntil,
    pumpUntil,
    get running() {
      return running;
    },
    get manual() {
      return manual;
    },
    get booting() {
      return booting;
    },
    setManual(on) {
      manual = !!on;
      last = now();
    },
    startLoop() {
      if (running || !hasRaf) return;
      running = true;
      last = now();
      rafId = requestAnimationFrame(frame);
    },
    stopLoop() {
      running = false;
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      rafId = 0;
    },
    hookHealth() {
      return healthList.filter((h) => h.total > 0).map((h) => ({ sys: h.sys, hook: h.hook, total: h.total, disabled: h.disabled }));
    },
    dispose() {
      main.stopLoop();
      for (let i = SYSTEM_NAMES.length - 1; i >= 0; i--) {
        const inst = ctx.sys[SYSTEM_NAMES[i]];
        if (!inst || typeof inst.dispose !== 'function') continue;
        try {
          inst.dispose();
        } catch (err) {
          ctx.reportError(SYSTEM_NAMES[i], 'dispose', err);
        }
      }
      try {
        input.dispose();
        ctx.settings.flush();
        physics.dispose();
      } catch (err) {
        ctx.reportError('main', 'dispose', err);
      }
      if (port) port.close();
    },
  };
  return main;
}

export default createMain;
