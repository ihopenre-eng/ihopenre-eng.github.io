#!/usr/bin/env node
// Headless screenshot + state probe for the game, dev harness pages and the model viewer.
//
//   node tools/shot.mjs --url "index.html?autostart=1&time=18&quality=high" --out /tmp/x/dusk.png
//   node tools/shot.mjs --url "index.html?autostart=1" --eval "__bp.teleport(40, -20)" --step 2 --out a.png
//   node tools/shot.mjs --viewer _sample/cube --angles 0,60,120,180,240,300 --sheet /tmp/x/cube.png
//   node tools/shot.mjs --url dev/gfx.html --script scenario.mjs --out /tmp/x/final.png
//
// Starts its own static server on a free port, waits for window.__bp.ready, switches the game to
// manual stepping (deterministic captures), runs the actions, captures, and prints ONE JSON object
// as the last line of stdout. Progress goes to stderr. Exit code: 0 ok, 1 failed, 2 bad usage.
// Full documentation: docs/TESTING.md

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_SIZE,
  DEFAULT_TIMEOUT_SEC,
  MOBILE_SIZE,
  collectRuntime,
  evalInPage,
  makeBp,
  openSession,
  renderFrames,
  trimErrors,
  waitFor,
  waitReady,
  withTimeout,
} from './lib/browser.mjs';
import { parseMounts } from './serve.mjs';
import { makeSheet } from './sheet.mjs';
import { capList, ensureParentDir, fmtMs, parseNumber, parseNumberList, parseSize, printResult, sleep, truncate } from './lib/util.mjs';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
const DEFAULT_URL = 'index.html?autostart=1';
const VIEWER_PAGE = 'dev/viewer.html';
/** Frames rendered right before every capture (lets temporal effects and late uploads settle). */
const DEFAULT_FRAMES = 2;
/** Hard stop for the whole run so a hung page can never leave a browser behind. */
const DEFAULT_MAX_TIME_SEC = 900;
const LIST_CAP = 20;
/** Query parameters forwarded from CLI options to dev/viewer.html. */
const VIEWER_PARAMS = ['env', 'lod', 'dist', 'anim', 't', 'pitch', 'fov', 'time', 'weather', 'quality', 'bg'];

const HELP = `Usage: node tools/shot.mjs [--url <page> | --viewer <model>] [--out <png>] [options]

Target
  --url <page>          page to open, relative to the project root (default "${DEFAULT_URL}");
                        an absolute http(s) URL is used as is
  --viewer <model>      open ${VIEWER_PAGE} for a model: "<group>/<name>" or a path to a .glb
  --env/--lod/--dist/--anim/--t/--pitch/--fov/--time/--weather/--quality/--bg <v>
                        viewer query parameters (see docs/TESTING.md)
  --angles a,b,c        viewer: one capture per camera angle (deg); files are <out>-<angle>.png

Viewport
  --size WxH            viewport (default ${DEFAULT_SIZE.width}x${DEFAULT_SIZE.height})
  --mobile              ${MOBILE_SIZE.width}x${MOBILE_SIZE.height}, touch, mobile user agent, DPR 1
  --dpr N               device pixel ratio (default 1)

Actions - run after the page is ready, in the order given on the command line (all repeatable)
  --eval "<js>"         evaluate in the page; expression (may use await) or statements.
                        The JSON-cloned result is reported under "evals"
  --step <sec>          __bp.step(sec): advance the simulation synchronously
  --wait "<js>"         wait until the expression is truthy, or until the promise it returns settles
  --sleep <sec>         real-time pause (only useful with --live)
  --script file.mjs     export default async function ({page, bp, shot, step, wait, evaluate, state, sleep, log, args}) {}
                        runs after the actions above
  --arg key=value       parameter for the script (repeatable) → args.key

Capture
  --out <png>           screenshot written after the actions / the script (optional)
  --frames N            frames rendered before each capture (default ${DEFAULT_FRAMES})
  --selector <css>      capture only this element
  --sheet <png>         contact sheet of every capture of this run (angles, script shots, --out)
  --sheet-cols N        tiles per row of the sheet

Behaviour
  --live                keep the real-time loop running (default: __bp.setManual(true) once ready)
  --no-bp               the page has no window.__bp: only wait for load (+ --wait)
  --timeout <sec>       limit for loading, for readiness and for each action (default ${DEFAULT_TIMEOUT_SEC})
  --max-time <sec>      limit for the whole run (default ${DEFAULT_MAX_TIME_SEC})
  --strict              also fail on console errors, failed requests and stub fallbacks
  --mount /p=/dir       serve an extra directory under URL prefix /p (repeatable), e.g. a scratch page
  --quiet               no progress on stderr
  --help

Last stdout line (JSON): {ok, url, out, shots, sheet, size, mobile, ms, readyMs, errors, consoleErrors,
  consoleWarnings, failedRequests, probes, bpErrors, fallbacks, state, evals, failures}
Exit code 1 when: page errors, __bp.errors, a failed action/script or a timeout (and --strict findings).
`;

// ---------------------------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------------------------
const ACTIONS = new Set(['eval', 'step', 'wait', 'sleep']);

function parseCli(argv) {
  const options = {
    url: { type: 'string' },
    viewer: { type: 'string' },
    angles: { type: 'string' },
    out: { type: 'string', short: 'o' },
    size: { type: 'string' },
    mobile: { type: 'boolean' },
    dpr: { type: 'string' },
    eval: { type: 'string', multiple: true },
    step: { type: 'string', multiple: true },
    wait: { type: 'string', multiple: true },
    sleep: { type: 'string', multiple: true },
    script: { type: 'string' },
    arg: { type: 'string', multiple: true },
    frames: { type: 'string' },
    selector: { type: 'string' },
    sheet: { type: 'string' },
    'sheet-cols': { type: 'string' },
    live: { type: 'boolean' },
    'no-bp': { type: 'boolean' },
    timeout: { type: 'string' },
    'max-time': { type: 'string' },
    strict: { type: 'boolean' },
    mount: { type: 'string', multiple: true },
    quiet: { type: 'boolean', short: 'q' },
    help: { type: 'boolean', short: 'h' },
  };
  for (const name of VIEWER_PARAMS) options[name] = { type: 'string' };

  const { values, tokens } = parseArgs({ args: argv, options, tokens: true, allowPositionals: false });
  if (values.help) return { help: true };

  const actions = [];
  for (const token of tokens) {
    if (token.kind !== 'option' || !ACTIONS.has(token.name)) continue;
    if (token.name === 'step' || token.name === 'sleep') {
      actions.push({ type: token.name, value: parseNumber(token.value, `--${token.name}`, { min: 0 }) });
    } else {
      actions.push({ type: token.name, value: token.value });
    }
  }

  if (values.url && values.viewer) throw new Error('use either --url or --viewer, not both');
  const size = values.size ? parseSize(values.size) : values.mobile ? MOBILE_SIZE : DEFAULT_SIZE;
  const args = {};
  for (const pair of values.arg || []) {
    const i = pair.indexOf('=');
    if (i <= 0) throw new Error(`--arg expects key=value, got "${pair}"`);
    args[pair.slice(0, i)] = pair.slice(i + 1);
  }
  const viewerParams = {};
  for (const name of VIEWER_PARAMS) if (values[name] !== undefined) viewerParams[name] = values[name];
  if (!values.viewer && (values.angles || Object.keys(viewerParams).length)) {
    // --angles also works for any page that exposes window.__viewer.setAngle; the query params do not
    if (Object.keys(viewerParams).length) throw new Error(`--${Object.keys(viewerParams)[0]} is a viewer option: use it together with --viewer (or put it in the --url query)`);
  }

  return {
    url: values.url,
    viewer: values.viewer,
    viewerParams,
    angles: values.angles ? parseNumberList(values.angles) : null,
    out: values.out ? path.resolve(values.out) : null,
    size,
    mobile: !!values.mobile,
    dpr: values.dpr !== undefined ? parseNumber(values.dpr, '--dpr', { min: 0.5, max: 4 }) : 1,
    actions,
    script: values.script ? path.resolve(values.script) : null,
    args,
    frames: values.frames !== undefined ? parseNumber(values.frames, '--frames', { min: 0, max: 600, integer: true }) : DEFAULT_FRAMES,
    selector: values.selector || null,
    sheet: values.sheet ? path.resolve(values.sheet) : null,
    sheetCols: values['sheet-cols'] !== undefined ? parseNumber(values['sheet-cols'], '--sheet-cols', { min: 1, integer: true }) : undefined,
    live: !!values.live,
    noBp: !!values['no-bp'],
    timeoutMs: (values.timeout !== undefined ? parseNumber(values.timeout, '--timeout', { min: 1 }) : DEFAULT_TIMEOUT_SEC) * 1000,
    maxTimeMs: (values['max-time'] !== undefined ? parseNumber(values['max-time'], '--max-time', { min: 1 }) : DEFAULT_MAX_TIME_SEC) * 1000,
    strict: !!values.strict,
    mounts: parseMounts(values.mount),
    quiet: !!values.quiet,
  };
}

function targetUrl(opts) {
  if (!opts.viewer) return opts.url || DEFAULT_URL;
  const q = new URLSearchParams({ model: opts.viewer, ...opts.viewerParams });
  if (opts.angles && !q.has('angle')) q.set('angle', String(opts.angles[0]));
  return `${VIEWER_PAGE}?${q}`;
}

function angleTag(angle) {
  const a = ((angle % 360) + 360) % 360;
  const [int, frac] = String(a).split('.');
  return int.padStart(3, '0') + (frac ? `.${frac}` : '');
}

// ---------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------
async function runShot(opts) {
  const started = Date.now();
  const log = opts.quiet ? () => {} : (line) => process.stderr.write(`[shot] ${line}\n`);
  const failures = [];
  const shots = [];
  const evals = [];
  const result = { ok: false, url: null, out: null, shots: [], sheet: null, size: { ...opts.size, dpr: opts.dpr }, mobile: opts.mobile, ms: 0, readyMs: null };

  let tempDir = null;
  const outDir = opts.out ? path.dirname(opts.out) : opts.sheet ? null : process.cwd();
  const outBase = opts.out ? path.basename(opts.out).replace(/\.png$/i, '') : 'shot';
  const frameDir = () => {
    if (outDir) return outDir;
    if (!tempDir) tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'byeolpo-shot-'));
    return tempDir;
  };

  let session = null;
  let manual = false;
  let autoIndex = 0;

  const watchdog = setTimeout(() => {
    failures.push(`--max-time exceeded (${Math.round(opts.maxTimeMs / 1000)} s): run aborted`);
    if (session) session.browser.close().catch(() => {});
  }, opts.maxTimeMs);

  /** Renders the pre-capture frames and writes a PNG. */
  async function capture(file, { label, frames = opts.frames, selector = opts.selector, fullPage = false } = {}) {
    const { page } = session;
    ensureParentDir(file);
    await withTimeout(renderFrames(page, frames, { manual }), opts.timeoutMs, 'rendering frames before capture');
    if (selector) await page.locator(selector).first().screenshot({ path: file, type: 'png', timeout: opts.timeoutMs });
    else await page.screenshot({ path: file, type: 'png', fullPage, timeout: opts.timeoutMs });
    shots.push({ file, label: label ?? path.basename(file).replace(/\.png$/i, '') });
    log(`saved ${file}`);
    return file;
  }

  try {
    session = await openSession({ ...opts.size, dpr: opts.dpr, mobile: opts.mobile, mounts: opts.mounts, log });
    const { page } = session;
    const bp = makeBp(page);

    result.url = await session.goto(targetUrl(opts), { timeoutMs: opts.timeoutMs });

    // --- readiness -------------------------------------------------------------------------
    let readyOk = true;
    if (!opts.noBp) {
      const ready = await waitReady(page, { target: opts.viewer ? '__viewer' : '__bp', timeoutMs: opts.timeoutMs });
      result.readyMs = ready.ms;
      readyOk = ready.ok;
      if (!ready.ok) {
        failures.push(ready.reason);
        if (ready.fatal) result.fatal = ready.fatal;
        if (ready.stack) result.readyStack = ready.stack;
        log(`NOT ready: ${ready.reason}`);
      } else {
        log(`ready in ${fmtMs(ready.ms)}`);
        if (!opts.live) {
          manual = await page.evaluate(() => {
            const bp = window.__bp;
            if (!bp || typeof bp.setManual !== 'function') return false;
            bp.setManual(true);
            return true;
          });
        }
      }
    }

    // --- actions ---------------------------------------------------------------------------
    const doStep = (sec) => withTimeout(bp.step(sec), opts.timeoutMs, `__bp.step(${sec})`);
    const doWait = (source) => waitFor(page, source, { timeoutMs: opts.timeoutMs, manual });
    const doEval = (source) => withTimeout(evalInPage(page, source), opts.timeoutMs, `--eval ${truncate(source, 80)}`);

    if (readyOk) {
      for (const action of opts.actions) {
        try {
          if (action.type === 'eval') {
            const value = await doEval(action.value);
            evals.push({ code: action.value, value: value === undefined ? null : value });
          } else if (action.type === 'step') {
            const t = Date.now();
            await doStep(action.value);
            log(`step ${action.value} s (${fmtMs(Date.now() - t)})`);
          } else if (action.type === 'wait') {
            const t = Date.now();
            await doWait(action.value);
            log(`wait done (${fmtMs(Date.now() - t)}): ${truncate(action.value, 80)}`);
          } else if (action.type === 'sleep') {
            await sleep(action.value * 1000);
          }
        } catch (err) {
          const message = truncate(String(err.message || err).split('\n')[0], 600);
          if (action.type === 'eval') evals.push({ code: action.value, error: message });
          failures.push(`--${action.type} ${truncate(String(action.value), 120)}: ${message}`);
          log(`action failed: ${message}`);
          break; // later actions most likely depend on this one
        }
      }
    }

    // --- script ----------------------------------------------------------------------------
    if (readyOk && failures.length === 0 && opts.script) {
      const mod = await import(pathToFileURL(opts.script).href);
      if (typeof mod.default !== 'function') throw new Error(`${opts.script} must "export default async function ({page, bp, shot}) {}"`);
      const shot = (name, options = {}) => {
        let file;
        if (name) file = path.isAbsolute(name) ? name : path.join(frameDir(), name);
        else file = path.join(frameDir(), `${outBase}-${String(++autoIndex).padStart(2, '0')}`);
        if (!/\.png$/i.test(file)) file += '.png';
        return capture(file, options);
      };
      await mod.default({
        page,
        bp,
        shot,
        step: doStep,
        wait: doWait,
        evaluate: doEval,
        state: () => bp.state(),
        sleep,
        log,
        args: opts.args,
        baseUrl: session.baseUrl,
        size: session.size,
        mobile: opts.mobile,
        manual,
      });
    }

    // --- captures --------------------------------------------------------------------------
    if (readyOk && failures.length === 0 && opts.angles) {
      const hasViewer = await page.evaluate(() => !!(window.__viewer && typeof window.__viewer.setAngle === 'function'));
      if (!hasViewer) throw new Error('--angles needs a page that exposes window.__viewer.setAngle(deg) (use --viewer)');
      for (const angle of opts.angles) {
        await withTimeout(page.evaluate((a) => window.__viewer.setAngle(a), angle), opts.timeoutMs, `__viewer.setAngle(${angle})`);
        await capture(path.join(frameDir(), `${outBase}-${angleTag(angle)}.png`), { label: `${angle}°` });
      }
    } else if (opts.out) {
      // Also taken after a failure: a picture of the boot / fatal screen is the best clue.
      await capture(opts.out).catch((err) => failures.push(`screenshot failed: ${truncate(err.message, 300)}`));
      if (shots.some((s) => s.file === opts.out)) result.out = opts.out;
    }

    if (opts.sheet && shots.length) {
      const title = opts.viewer ? `${opts.viewer}${opts.viewerParams.env ? ` · env=${opts.viewerParams.env}` : ''}${opts.viewerParams.lod ? ` · lod=${opts.viewerParams.lod}` : ''}` : undefined;
      const sheet = await makeSheet({ out: opts.sheet, images: shots.map((s) => s.file), labels: shots.map((s) => s.label), cols: opts.sheetCols, title });
      result.sheet = sheet.out;
      log(`sheet ${sheet.out} (${sheet.cols}x${sheet.rows})`);
    }
  } catch (err) {
    failures.push(truncate(String((err && err.message) || err), 800));
    log(`failed: ${truncate(String((err && err.message) || err), 300)}`);
  } finally {
    clearTimeout(watchdog);
    // --- diagnostics -----------------------------------------------------------------------
    let runtime = { present: false, errors: [], fallbacks: [], state: null };
    if (session) {
      runtime = await withTimeout(collectRuntime(session.page), 15000, 'collecting __bp state').catch((err) => ({
        present: false,
        errors: [],
        fallbacks: [],
        state: null,
        stateError: err.message,
      }));
      const { logs } = session;
      const bpErrors = trimErrors(runtime.errors);
      result.errors = capList(logs.pageErrors, LIST_CAP);
      result.consoleErrors = capList(logs.consoleErrors, LIST_CAP);
      result.consoleWarnings = logs.consoleWarnings.length;
      result.failedRequests = capList(logs.failedRequests, LIST_CAP);
      result.probes = logs.probes.length;
      result.bpErrors = capList(bpErrors, LIST_CAP);
      result.fallbacks = runtime.fallbacks;
      result.state = runtime.state;
      if (runtime.stateError) result.stateError = runtime.stateError;
      if (logs.pageErrors.length > LIST_CAP) result.errorsCount = logs.pageErrors.length;
      if (logs.consoleErrors.length > LIST_CAP) result.consoleErrorsCount = logs.consoleErrors.length;
      if (logs.failedRequests.length > LIST_CAP) result.failedRequestsCount = logs.failedRequests.length;
      if (bpErrors.length > LIST_CAP) result.bpErrorsCount = bpErrors.length;

      if (opts.strict) {
        if (logs.consoleErrors.length) failures.push(`--strict: ${logs.consoleErrors.length} console error(s)`);
        if (logs.failedRequests.length) failures.push(`--strict: ${logs.failedRequests.length} failed request(s)`);
        if (runtime.fallbacks.length) failures.push(`--strict: ${runtime.fallbacks.length} system(s) fell back to stubs`);
      }
      result.ok = failures.length === 0 && logs.pageErrors.length === 0 && bpErrors.length === 0;
      await session.close();
    } else {
      result.errors = [];
      result.consoleErrors = [];
      result.bpErrors = [];
    }
    // frames of a sheet-only run live in a temp dir: the sheet is the deliverable
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      result.shots = [];
    } else {
      result.shots = shots.map((s) => s.file);
    }
    result.evals = evals;
    result.failures = failures;
    result.ms = Date.now() - started;
  }
  return result;
}

async function main() {
  let opts;
  try {
    opts = parseCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`shot.mjs: ${err.message}\n(--help lists the options; write option values that start with "-" as --opt=value)\n`);
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }
  const result = await runShot(opts);
  if (!opts.quiet) {
    const n = (result.errors || []).length + (result.bpErrors || []).length;
    process.stderr.write(`[shot] ${result.ok ? 'ok' : 'FAILED'} in ${fmtMs(result.ms)}${n ? ` - ${n} error(s)` : ''}${result.failures.length ? ` - ${result.failures.join(' | ')}` : ''}\n`);
  }
  printResult(result);
  process.exitCode = result.ok ? 0 : 1;
}

export { runShot, parseCli };

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(`shot.mjs: ${err && err.stack ? err.stack : err}\n`);
    printResult({ ok: false, failures: [String((err && err.message) || err)] });
    process.exit(1);
  });
}
