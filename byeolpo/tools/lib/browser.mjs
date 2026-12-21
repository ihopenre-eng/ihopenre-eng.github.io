// Headless-browser session shared by shot.mjs, smoke.mjs, build-models.mjs and make-icons.mjs:
// own static server on an ephemeral port + Chromium page + collected page/console/network errors
// + helpers to drive window.__bp (GAME_PROMPT §7.2).

import { createRequire } from 'node:module';
import { startServer, PROJECT_ROOT } from '../serve.mjs';
import { sleep, truncate } from './util.mjs';

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
export const DEFAULT_SIZE = { width: 960, height: 540 };
/** --mobile: landscape phone viewport, touch, DPR 1 (software rendering is slow; raise with --dpr). */
export const MOBILE_SIZE = { width: 844, height: 390 };
export const MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
export const DEFAULT_TIMEOUT_SEC = 180;
const STACK_CHARS = 1200;
const MESSAGE_CHARS = 600;
const EVAL_RESULT_CHARS = 200000;
const WAIT_POLL_MS = 100;
/** Console lines produced by the software GL driver (screenshot read-backs), never by game code. */
const DRIVER_NOISE = /GL Driver Message \(OpenGL, Performance|GPU stall due to ReadPixels/;

/**
 * The runtime loader probes for real system modules and falls back to src/_stubs/<name>.js when
 * they do not exist yet (§6.3). Those 404s are expected while the game is being built, so they are
 * reported separately ("probes") instead of as failed requests. Core files are never optional.
 */
const CORE_PATH = /^\/src\/(core\/|_stubs\/|boot\.js|main\.js|manifest\.js|world\/world\.js|world\/tiles\.js|vehicles\/blueprints\.js)/;
export function isExpectedProbe(url, status) {
  if (status !== 404) return false;
  let pathname;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return false;
  }
  if (pathname === '/favicon.ico') return true;
  return /^\/src\/.+\.js$/.test(pathname) && !CORE_PATH.test(pathname);
}

export function loadPlaywright() {
  try {
    return require('playwright');
  } catch (err) {
    throw new Error(
      `Playwright could not be loaded (${err.code || err.message}). It is expected as a global install ` +
        '(NODE_PATH, e.g. /opt/node-tools/node_modules); alternatively run "npm install playwright" inside tools/.',
    );
  }
}

/**
 * @typedef {Object} SessionOptions
 * @property {number} [width]
 * @property {number} [height]
 * @property {number} [dpr]
 * @property {boolean} [mobile]      touch + mobile UA + viewport meta handling
 * @property {string} [root]         directory served at "/" (default: project root)
 * @property {Record<string,string>} [mounts]
 * @property {string} [locale]
 * @property {(line: string) => void} [log]   progress lines (stderr)
 */

/** Starts server + browser + page. Always close() it (try/finally). */
export async function openSession(options = {}) {
  const { chromium } = loadPlaywright();
  const mobile = !!options.mobile;
  const size = {
    width: options.width || (mobile ? MOBILE_SIZE.width : DEFAULT_SIZE.width),
    height: options.height || (mobile ? MOBILE_SIZE.height : DEFAULT_SIZE.height),
  };
  const dpr = options.dpr || 1;
  const log = options.log || (() => {});

  const server = await startServer({ root: options.root || PROJECT_ROOT, mounts: options.mounts });
  let browser;
  try {
    const extraArgs = (process.env.BYEOLPO_CHROMIUM_ARGS || '').split(/\s+/).filter(Boolean);
    browser = await chromium.launch({ headless: true, args: extraArgs });
    const context = await browser.newContext({
      viewport: size,
      deviceScaleFactor: dpr,
      hasTouch: mobile,
      isMobile: mobile,
      locale: options.locale || 'ko-KR',
      ...(mobile ? { userAgent: MOBILE_USER_AGENT } : {}),
    });
    const page = await context.newPage();
    const logs = attachLogs(page, log);

    const session = {
      server,
      browser,
      context,
      page,
      logs,
      baseUrl: server.url,
      size,
      dpr,
      mobile,
      /** Resolves a project-relative path ("index.html?autostart=1") or passes an absolute URL through. */
      resolveUrl(spec) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(spec)) return spec;
        return `${server.url}/${String(spec).replace(/^\.?\/+/, '')}`;
      },
      async goto(spec, { timeoutMs = DEFAULT_TIMEOUT_SEC * 1000 } = {}) {
        const url = session.resolveUrl(spec);
        log(`open ${url}`);
        const response = await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
        if (response && response.status() >= 400) {
          throw new Error(`HTTP ${response.status()} for ${url} (paths are relative to the project root)`);
        }
        return url;
      },
      async close() {
        await browser.close().catch(() => {});
        await server.close().catch(() => {});
      },
    };
    return session;
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    await server.close().catch(() => {});
    throw err;
  }
}

function attachLogs(page, log) {
  const logs = {
    /** uncaught exceptions / unhandled rejections in the page */
    pageErrors: [],
    /** console.error() calls (network noise is listed under failedRequests instead) */
    consoleErrors: [],
    consoleWarnings: [],
    /** requests that failed or answered >= 400, minus expected probes */
    failedRequests: [],
    /** expected 404s for system modules that do not exist yet */
    probes: [],
    crashed: false,
  };
  page.on('pageerror', (err) => {
    logs.pageErrors.push({ message: truncate(err.message, MESSAGE_CHARS), stack: truncate(err.stack || '', STACK_CHARS) });
    log(`pageerror: ${truncate(err.message, 200)}`);
  });
  page.on('console', (msg) => {
    const type = msg.type();
    if (type !== 'error' && type !== 'warning') return;
    const text = msg.text();
    // "Failed to load resource" duplicates what the response/requestfailed handlers record.
    if (type === 'error' && /^Failed to load resource/.test(text)) return;
    // SwiftShader chatter caused by the screenshot read-back itself, not by the page.
    if (DRIVER_NOISE.test(text)) return;
    const loc = msg.location();
    const entry = { text: truncate(text, MESSAGE_CHARS), at: loc && loc.url ? `${loc.url}:${loc.lineNumber}` : '' };
    (type === 'error' ? logs.consoleErrors : logs.consoleWarnings).push(entry);
    if (type === 'error') log(`console.error: ${truncate(text, 200)}`);
  });
  page.on('requestfailed', (req) => {
    const failure = req.failure();
    const reason = failure ? failure.errorText : 'failed';
    // navigating away / closing aborts in-flight requests; that is not a broken asset
    if (reason === 'net::ERR_ABORTED') return;
    logs.failedRequests.push({ url: req.url(), method: req.method(), type: req.resourceType(), error: reason });
  });
  page.on('response', (resp) => {
    const status = resp.status();
    if (status < 400) return;
    const req = resp.request();
    const entry = { url: resp.url(), method: req.method(), type: req.resourceType(), status };
    if (isExpectedProbe(entry.url, status)) logs.probes.push(entry);
    else logs.failedRequests.push(entry);
  });
  page.on('crash', () => {
    logs.crashed = true;
    logs.pageErrors.push({ message: 'page crashed (renderer process died - out of memory?)', stack: '' });
  });
  return logs;
}

/** Rejects when the promise takes longer than ms (the page may be stuck in a synchronous loop). */
export function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`timed out after ${Math.round(ms / 1000)} s: ${what}`), { timedOut: true })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Waits for window[target] to exist and its `ready` promise to resolve.
 * @param {'__bp'|'__viewer'|string} target
 * @returns {Promise<{ok: boolean, ms: number, reason?: string, stack?: string, fatal?: string}>}
 */
export async function waitReady(page, { target = '__bp', timeoutMs = DEFAULT_TIMEOUT_SEC * 1000 } = {}) {
  const t0 = Date.now();
  let result;
  try {
    result = await withTimeout(
      page.evaluate(
        async ({ target, timeoutMs }) => {
          const t0 = performance.now();
          const left = () => timeoutMs - (performance.now() - t0);
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const fatalText = () => {
            const el = document.getElementById('fatal');
            if (!el) return '';
            const style = getComputedStyle(el);
            const shown = style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
            return shown ? (el.textContent || '').trim().slice(0, 600) : '';
          };
          while (!window[target]) {
            const fatal = fatalText();
            if (fatal) return { ok: false, reason: `fatal error screen shown before window.${target} existed`, fatal };
            if (left() <= 0) return { ok: false, reason: `window.${target} never appeared (plain page? use --no-bp)` };
            await sleep(50);
          }
          const obj = window[target];
          if (!obj.ready || typeof obj.ready.then !== 'function') return { ok: true, note: `window.${target}.ready is not a promise` };
          let settled = null;
          obj.ready.then(
            () => (settled = { ok: true }),
            (err) => (settled = { ok: false, reason: `${target}.ready rejected: ${(err && err.message) || err}`, stack: String((err && err.stack) || '').slice(0, 1200) }),
          );
          while (!settled) {
            if (left() <= 0) return { ok: false, reason: `${target}.ready did not resolve within ${Math.round(timeoutMs / 1000)} s`, fatal: fatalText() };
            await sleep(50);
          }
          if (!settled.ok) settled.fatal = fatalText();
          return settled;
        },
        { target, timeoutMs },
      ),
      timeoutMs + 10000,
      `waiting for ${target}.ready (page unresponsive)`,
    );
  } catch (err) {
    result = { ok: false, reason: err.message };
  }
  return { ...result, ms: Date.now() - t0 };
}

/**
 * Evaluates source text in the page. An expression may use `await`; a statement list returns its
 * completion value (no top-level await). The result is JSON-cloned so huge graphs cannot hang us.
 * @returns {Promise<any>}
 */
export async function evalInPage(page, source) {
  const out = await page.evaluate(
    async ({ source, maxChars }) => {
      const AsyncFunction = (async () => {}).constructor;
      let fn = null;
      try {
        fn = new AsyncFunction(`return (\n${source}\n);`);
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
      }
      let value = fn ? await fn.call(window) : (0, eval)(source);
      if (value && typeof value.then === 'function') value = await value;
      if (value === undefined) return { kind: 'undefined' };
      if (value === null || typeof value === 'boolean' || typeof value === 'string') return { kind: 'json', json: JSON.stringify(value) };
      if (typeof value === 'number') return Number.isFinite(value) ? { kind: 'json', json: String(value) } : { kind: 'text', text: String(value) };
      if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return { kind: 'text', text: String(value).slice(0, 400) };
      try {
        const json = JSON.stringify(value);
        if (json === undefined) return { kind: 'text', text: Object.prototype.toString.call(value) };
        if (json.length > maxChars) return { kind: 'text', text: `[result too large: ${json.length} chars of JSON]` };
        return { kind: 'json', json };
      } catch (err) {
        return { kind: 'text', text: `[not JSON-serializable: ${err.message}] ${Object.prototype.toString.call(value)}` };
      }
    },
    { source, maxChars: EVAL_RESULT_CHARS },
  );
  if (out.kind === 'undefined') return undefined;
  if (out.kind === 'json') return JSON.parse(out.json);
  return out.text;
}

/**
 * Proxy for window.__bp: `await bp.step(2)`, `await bp.state()`, `await bp.teleport(10, 20)`.
 * Extras: `await bp.errors()`, `await bp.fallbacks()`, `await bp.eval('js')`, `await bp.exists()`.
 */
export function makeBp(page) {
  const call = (method, args) =>
    page.evaluate(
      async ({ method, args }) => {
        const bp = window.__bp;
        if (!bp) throw new Error('window.__bp is not defined');
        if (method === 'errors' || method === 'fallbacks') return JSON.parse(JSON.stringify(bp[method] || []));
        if (typeof bp[method] !== 'function') throw new Error(`__bp.${method} is not a function`);
        const value = await bp[method](...args);
        if (value === undefined || value === null || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
        try {
          return JSON.parse(JSON.stringify(value));
        } catch {
          return String(value);
        }
      },
      { method, args },
    );
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop !== 'string' || prop === 'then') return undefined;
        if (prop === 'eval') return (source) => evalInPage(page, source);
        if (prop === 'exists') return () => page.evaluate(() => !!window.__bp);
        return (...args) => call(prop, args);
      },
    },
  );
}

/**
 * Renders n frames so the next screenshot shows the current state.
 * Manual mode: __bp.render(n) (deterministic). Otherwise: wait for n animation frames.
 */
export async function renderFrames(page, n, { manual }) {
  if (n > 0) {
    await page.evaluate(
      async ({ n, manual }) => {
        const bp = window.__bp;
        if (manual && bp && typeof bp.render === 'function') await bp.render(n);
        else for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
      },
      { n, manual },
    );
  }
  // let the compositor present what was just drawn
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/**
 * Waits for a JS expression: a thenable is awaited (its value is ignored), anything else is
 * re-evaluated until truthy. In manual mode frames are pumped meanwhile so that streaming /
 * scheduler work (world.ready, scheduler.idle ...) can make progress.
 */
export async function waitFor(page, source, { timeoutMs, manual }) {
  const deadline = Date.now() + timeoutMs;
  const start = () =>
    page.evaluate((source) => {
      const w = (window.__bpToolWait = { done: false, error: null, promise: false });
      const value = (0, eval)(source);
      if (value && typeof value.then === 'function') {
        w.promise = true;
        value.then(
          () => (w.done = true),
          (err) => {
            w.error = String((err && err.message) || err);
            w.done = true;
          },
        );
      } else {
        w.done = !!value;
      }
      return { done: w.done, promise: w.promise };
    }, source);

  let state = await start();
  while (!state.done) {
    if (Date.now() > deadline) throw Object.assign(new Error(`--wait timed out after ${Math.round(timeoutMs / 1000)} s: ${truncate(source, 120)}`), { timedOut: true });
    if (manual) {
      await page.evaluate(async () => {
        const bp = window.__bp;
        if (bp && typeof bp.render === 'function') await bp.render(1);
        else await new Promise((r) => requestAnimationFrame(r));
      });
    } else {
      await sleep(WAIT_POLL_MS);
    }
    state = state.promise ? await page.evaluate(() => ({ done: window.__bpToolWait.done, promise: true })) : await start();
  }
  const error = await page.evaluate(() => window.__bpToolWait.error);
  if (error) throw new Error(`--wait promise rejected: ${error}`);
}

/** Snapshot of the runtime's own diagnostics; null fields when window.__bp does not exist. */
export async function collectRuntime(page) {
  return page
    .evaluate(() => {
      const bp = window.__bp;
      if (!bp) return { present: false, errors: [], fallbacks: [], state: null };
      const clone = (v, fallback) => {
        try {
          return JSON.parse(JSON.stringify(v ?? fallback));
        } catch {
          return fallback;
        }
      };
      let state = null;
      let stateError = null;
      try {
        state = typeof bp.state === 'function' ? clone(bp.state(), null) : null;
      } catch (err) {
        stateError = String((err && err.message) || err);
      }
      return { present: true, errors: clone(bp.errors, []), fallbacks: clone(bp.fallbacks, []), state, stateError };
    })
    .catch((err) => ({ present: false, errors: [], fallbacks: [], state: null, stateError: `could not query the page: ${err.message}` }));
}

/** Trims runtime error entries ({sys, phase, message, stack}) for the result JSON. */
export function trimErrors(list) {
  return (list || []).map((e) =>
    e && typeof e === 'object'
      ? { ...e, message: truncate(e.message, MESSAGE_CHARS), ...(e.stack ? { stack: truncate(e.stack, STACK_CHARS) } : {}) }
      : { message: truncate(e, MESSAGE_CHARS) },
  );
}
