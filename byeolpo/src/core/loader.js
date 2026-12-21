// 별포 BYEOLPO — core/loader.js
// System loader with stub fallback (GAME_PROMPT §6.3, §13.1, §13.2).
//
//   1. import every module + create(ctx)   → ctx.sys is complete before any init runs
//   2. await init() in manifest order      → a failing system is replaced by its stub
//
// What runs for a system, in order of preference: the real module (manifest `path`), the stub
// `src/_stubs/<name>.js`, the empty system `src/_stubs/_null.js`. Every step down is recorded
// in ctx.fallbacks (= __bp.fallbacks) with a reason; see FallbackRecord in context.js.
// `world` is core: it has no stub and `?only=` / `?stub=` do not apply to it.

import { SYSTEMS, NULL_STUB } from '../manifest.js';
import { probeUrls } from './probe.js';

/** share of the boot progress bar used by the import phase (the rest is init) */
const IMPORT_SHARE = 0.25;

/**
 * @param {any} ctx
 * @param {{timeoutSec?: number}} [opts]
 * @returns {Promise<void>} rejects only when a core system (world) cannot be created or initialised
 */
export async function loadSystems(ctx, opts = {}) {
  const params = ctx.config.params;
  const src = ctx.config.srcUrl;
  const report = ctx.reportError;
  const coreTimeout = ctx._core && ctx._core.initTimeoutSec; // headless.js `initTimeoutSec` (tests)
  const timeoutSec = opts.timeoutSec !== undefined ? opts.timeoutSec : coreTimeout > 0 ? coreTimeout : ctx.config.boot.initTimeoutSec;
  const known = new Set(SYSTEMS.map((s) => s.name));

  for (const list of [params.only, params.stub]) {
    if (!list) continue;
    for (const n of list) if (!known.has(n)) ctx.debug.warn('loader', 'unknown system "' + n + '" in ?only= / ?stub= (ignored)');
  }

  // Test hook (headless.js `systems`): name → create function, or the URL of a module to use as
  // the real one. An override counts as listed in `?only=`.
  const overrides = (ctx._core && ctx._core.overrides) || {};
  const override = (s) => (Object.prototype.hasOwnProperty.call(overrides, s.name) ? overrides[s.name] : undefined);
  const forced = (s) => !s.core && (
    (params.stub !== null && params.stub.includes(s.name)) ||
    (params.only !== null && !params.only.includes(s.name) && override(s) === undefined));

  // ---- which files exist (quiet: a missing module must not print a console error) ----------
  const realUrl = (s) => (typeof override(s) === 'string' ? override(s) : src + s.path);
  const stubUrl = (s) => (s.stub ? src + s.stub : null);
  /** @type {Map<string, boolean>} */
  const exists = new Map();
  const probe = async (list) => {
    const todo = [...new Set(list)].filter((u) => u && !exists.has(u));
    if (todo.length === 0) return;
    const found = await probeUrls(todo);
    todo.forEach((u, i) => exists.set(u, !!found[i]));
  };
  const wantsReal = (s) => !forced(s) && typeof override(s) !== 'function';
  // Two rounds, so that a complete game never asks for a stub: first the real modules, then
  // only the stubs that have to stand in. (A stub needed later, after a failed init, is probed
  // when that happens.)
  await probe(SYSTEMS.filter(wantsReal).map(realUrl));
  await probe(SYSTEMS.filter((s) => s.stub && (forced(s) || (wantsReal(s) && !exists.get(realUrl(s))))).map(stubUrl));

  /** @type {Map<string, any>} name → {s, mod, source, reason, detail} */
  const plan = new Map();
  /** @type {Map<string, Promise<any>>} */
  const stubMods = new Map();
  let nullMod = null;

  const importNull = async () => {
    if (!nullMod) nullMod = await import(src + NULL_STUB);
    return nullMod;
  };
  /** The stub module of a system, or null when it has none / it does not load. */
  const importStub = (s) => {
    if (!stubMods.has(s.name)) {
      const u = stubUrl(s);
      stubMods.set(s.name, !u ? Promise.resolve(null) : probe([u]).then(() => (exists.get(u) ? import(u) : null)).then(
        (m) => {
          if (m && typeof m.default !== 'function') throw new Error('no default export function create(ctx)');
          return m;
        },
      ).catch((err) => {
        report(s.name, 'stub-import', err);
        return null;
      }));
    }
    return /** @type {Promise<any>} */ (stubMods.get(s.name));
  };

  /** Stub (or the empty system) for `s`, to be used because of `reason`. */
  async function fallbackFor(s, reason, detail) {
    const stub = await importStub(s);
    if (stub) return { s, mod: stub, source: 'stub', reason, detail };
    const hadStubFile = !!(stubUrl(s) && exists.get(stubUrl(s)));
    return { s, mod: await importNull(), source: 'null', reason: reason === 'missing' && !hadStubFile ? 'no-stub' : reason, detail };
  }

  async function planFor(s) {
    if (forced(s)) return fallbackFor(s, 'forced');
    if (typeof override(s) === 'function') return { s, mod: { default: override(s) }, source: 'real', reason: null };
    if (!exists.get(realUrl(s))) {
      if (s.core) throw new Error('core system "' + s.name + '" is missing: ' + s.path);
      return fallbackFor(s, 'missing');
    }
    try {
      const mod = await import(realUrl(s));
      if (typeof mod.default !== 'function') throw new Error('src/' + s.path + ' has no default export function create(ctx)');
      return { s, mod, source: 'real', reason: null };
    } catch (err) {
      report(s.name, 'import', err);
      if (s.core) throw err;
      return fallbackFor(s, 'broken', String((err && err.message) || err));
    }
  }

  // ---- 1a. import everything (in parallel) --------------------------------------------------
  let imported = 0;
  const entries = await Promise.all(SYSTEMS.map((s) => planFor(s).then((e) => {
    imported++;
    ctx.bootProgress('import', (imported / SYSTEMS.length) * IMPORT_SHARE, s.name);
    return e;
  })));
  for (const e of entries) plan.set(e.s.name, e);

  // Registrations made while a system is being created / initialised are tagged with its
  // name, so that they can be taken back if it fails and its stub takes over.
  const setOwner = (name) => {
    ctx.events.owner = name;
    ctx.save.owner = name;
    ctx.materials.owner = name;
    ctx.scheduler.owner = name;
    const w = ctx.sys.world;
    if (w && 'owner' in w) w.owner = name;
  };
  const dropOwned = (name, inst) => {
    if (inst && typeof inst.dispose === 'function') {
      try {
        inst.dispose();
      } catch (err) {
        report(name, 'dispose', err);
      }
    }
    ctx.events.removeOwned(name);
    ctx.save.removeOwned(name);
    ctx.materials.removeOwned(name);
    ctx.scheduler.cancelOwned(name);
    const w = ctx.sys.world;
    if (w && w !== inst && typeof w.removeOwned === 'function') w.removeOwned(name);
  };

  function instantiate(e) {
    const name = e.s.name;
    setOwner(name);
    try {
      const inst = e.mod.default(ctx, name);
      if (!inst || typeof inst !== 'object') throw new Error('create(ctx) of "' + name + '" returned ' + (inst === null ? 'null' : typeof inst));
      if (inst.name !== name) {
        if (inst.name !== undefined) ctx.debug.warn('loader', 'system "' + name + '" calls itself "' + inst.name + '"; the manifest name is used');
        inst.name = name;
      }
      return inst;
    } finally {
      setOwner(null);
    }
  }

  const record = (e) => {
    ctx.sysInfo[e.s.name] = { source: e.source, reason: e.reason, path: e.source === 'real' ? e.s.path : e.source === 'stub' ? e.s.stub : NULL_STUB };
    const i = ctx.fallbacks.findIndex((f) => f.name === e.s.name);
    if (i >= 0) ctx.fallbacks.splice(i, 1);
    if (e.source === 'real') return;
    /** @type {any} */
    const f = { name: e.s.name, reason: e.reason, using: e.source };
    if (e.detail) f.detail = e.detail;
    ctx.fallbacks.push(f);
  };

  /** Create the instance for plan entry `e`, stepping down real → stub → empty on failure. */
  async function createWithFallback(e) {
    for (;;) {
      try {
        return { e, inst: instantiate(e) };
      } catch (err) {
        report(e.s.name, 'create', err);
        if (e.s.core) throw err;
        dropOwned(e.s.name, null);
        const detail = String((err && err.message) || err);
        if (e.source === 'real') e = await fallbackFor(e.s, 'create-error', detail);
        else if (e.source === 'stub') e = { s: e.s, mod: await importNull(), source: 'null', reason: e.reason, detail: e.detail || detail };
        else throw err; // the empty system cannot fail
      }
    }
  }

  // ---- 1b. create(ctx) in manifest order ----------------------------------------------------
  for (const s of SYSTEMS) {
    const r = await createWithFallback(plan.get(s.name));
    plan.set(s.name, r.e);
    ctx.sys[s.name] = r.inst;
    record(r.e);
  }

  // ---- 2. init in manifest order ------------------------------------------------------------
  const initOne = async (name, inst) => {
    if (typeof inst.init !== 'function') return;
    setOwner(name);
    let timer = null;
    try {
      const p = inst.init();
      if (p && typeof p.then === 'function') {
        await Promise.race([
          p,
          new Promise((_, reject) => {
            if (!(timeoutSec > 0)) return;
            timer = setTimeout(() => reject(Object.assign(new Error('init() of "' + name + '" did not settle within ' + timeoutSec + ' s'), { initTimeout: true })), timeoutSec * 1000);
          }),
        ]);
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
      setOwner(null);
    }
  };

  let done = 0;
  for (const s of SYSTEMS) {
    const name = s.name;
    ctx.bootProgress('init', IMPORT_SHARE + (done / SYSTEMS.length) * (1 - IMPORT_SHARE), name);
    for (;;) {
      const e = plan.get(name);
      const inst = ctx.sys[name];
      try {
        await initOne(name, inst);
        break;
      } catch (err) {
        report(name, 'init', err);
        if (s.core) throw err;
        dropOwned(name, inst);
        const detail = String((err && err.message) || err);
        let next;
        if (e.source === 'real') next = await fallbackFor(s, err && err.initTimeout ? 'init-timeout' : 'init-error', detail);
        else if (e.source === 'stub') next = { s, mod: await importNull(), source: 'null', reason: e.reason, detail: e.detail || detail };
        else break; // the empty system has no init
        const r = await createWithFallback(next);
        plan.set(name, r.e);
        ctx.sys[name] = r.inst;
        record(r.e);
      }
    }
    done++;
  }
  ctx.bootProgress('init', 1, '');
}

export default loadSystems;
