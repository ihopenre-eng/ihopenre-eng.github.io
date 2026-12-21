// 별포 BYEOLPO — boot.js
// Browser entry point (GAME_PROMPT §7.1): `boot(opts) → Promise<ctx>`.
//
//   index.html      boot({ params: new URLSearchParams(location.search) })
//   dev/*.html      boot({ only: ['gfx', 'env'], params: { autostart: 1, time: 18 } })
//
// Builds the context, loads the systems (stub fallback), waits for the world around the spawn
// point, starts the frame loop and publishes `window.__bp`. Also owns what belongs to the page
// rather than to a system: the boot screen, the fatal error screen, WebGL context loss, the
// pause when the tab is hidden and the viewport size.
//
// Node tests use src/core/headless.js instead (same loader, same hook order, no DOM).

import { createContext } from './core/context.js';
import { createMain } from './main.js';
import { createBp } from './core/automation.js';

/** share of the boot bar taken by import + init; the rest is the world */
const LOAD_SHARE = 0.6;
const BOOT_FADE_MS = 500;
const TIP_COUNT = 4;

const STRINGS = {
  ko: {
    boot: {
      import: '모듈을 불러오는 중',
      init: '준비 중 · {name}',
      world: '도시를 짓는 중 · {pct}%',
      done: '출발',
      tip1: '차 근처에서 F를 누르면 탈 수 있습니다.',
      tip2: '수배가 붙으면 시야에서 벗어나 차를 바꿔 보세요.',
      tip3: 'M으로 지도를, F2로 포토 모드를 엽니다.',
      tip4: '비가 오면 노면이 미끄럽습니다. 브레이크는 일찍.',
      fatalTitle: '실행할 수 없습니다',
      noRenderer: '이 브라우저에서 WebGL2 그래픽을 시작하지 못했습니다.',
      fatalHint: '페이지를 새로 고쳐도 계속되면 브라우저의 WebGL2 지원과 하드웨어 가속 설정을 확인해 주세요.',
      reload: '새로 고침',
      contextLost: '그래픽 장치 연결이 끊겼습니다. 복구되면 자동으로 이어집니다.',
    },
  },
  en: {
    boot: {
      import: 'Loading modules',
      init: 'Preparing · {name}',
      world: 'Building the city · {pct}%',
      done: 'Go',
      tip1: 'Press F near a car to get in.',
      tip2: 'Wanted? Break line of sight and switch cars.',
      tip3: 'M opens the map, F2 the photo mode.',
      tip4: 'Wet roads are slippery. Brake early.',
      fatalTitle: 'Cannot start',
      noRenderer: 'WebGL2 graphics could not be started in this browser.',
      fatalHint: 'If reloading does not help, check that your browser supports WebGL2 and that hardware acceleration is on.',
      reload: 'Reload',
      contextLost: 'The graphics device was lost. The game continues when it comes back.',
    },
  },
};

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

/** Show the fatal error screen (`#fatal`); works without a context. */
function showFatal(err, i18n) {
  const box = el('fatal');
  const raw = String((err && err.message) || err || 'unknown error');
  if (!box) {
    console.error('[boot] fatal:', err);
    return;
  }
  const t = (key, def) => (i18n && i18n.has('boot.' + key) ? i18n.t('boot.' + key) : def);
  // errors the player can do something about carry the key of a readable message
  const key = err && typeof err.i18nKey === 'string' ? err.i18nKey.replace(/^boot\./, '') : null;
  const message = key ? t(key, (STRINGS.ko.boot[key]) || raw) : raw;
  const set = (id, text) => {
    const n = el(id);
    if (n) n.textContent = text;
  };
  set('fatal-title', t('fatalTitle', STRINGS.ko.boot.fatalTitle));
  set('fatal-message', message);
  set('fatal-hint', t('fatalHint', STRINGS.ko.boot.fatalHint));
  const stack = String((err && err.stack) || '').split('\n').slice(0, 8).join('\n');
  set('fatal-detail', stack.includes(raw) ? stack : raw + '\n' + stack);
  const btn = el('fatal-reload');
  if (btn) {
    btn.textContent = t('reload', STRINGS.ko.boot.reload);
    btn.onclick = () => location.reload();
  }
  if (!el('fatal-message')) box.textContent = message;
  box.hidden = false;
  box.removeAttribute('hidden');
  box.style.display = '';
  const bootEl = el('boot');
  if (bootEl) bootEl.hidden = true;
}

/**
 * @param {{canvas?: HTMLCanvasElement, params?: URLSearchParams|string|Record<string, any>, only?: string[], stub?: string[],
 *          onProgress?: (e: {phase: string, fraction: number, label: string}) => void}} [opts]
 * @returns {Promise<any>} ctx, once the game is in 'menu' or 'playing'
 */
export async function boot(opts = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('boot() needs a browser. In Node use createHeadlessCtx() from src/core/headless.js');
  }
  /** @type {any} */
  let ctx = null;
  let main = null;
  try {
    let canvas = opts.canvas || /** @type {HTMLCanvasElement|null} */ (el('game'));
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'game';
      document.body.prepend(canvas);
    }
    ctx = await createContext({ params: opts.params, only: opts.only, stub: opts.stub, canvas, onProgress: opts.onProgress });
    ctx.i18n.add('ko', STRINGS.ko);
    ctx.i18n.add('en', STRINGS.en);
    document.documentElement.lang = ctx.i18n.lang;

    main = createMain(ctx);
    ctx.main = main;
    const bp = createBp(ctx, main);
    ctx.bp = bp;
    /** @type {any} */ (window).__bp = bp;

    bindBootScreen(ctx);
    bindViewport(ctx, main);
    bindPage(ctx, main);

    const ready = main.boot(bp);
    bp.ready = ready;
    ready.catch(() => {}); // reported below; late listeners still see the rejection
    await ready;

    main.startLoop();
    hideBootScreen();
    return ctx;
  } catch (err) {
    if (main) main.stopLoop();
    if (ctx) ctx.reportError('boot', 'fatal', err);
    else {
      // no context: still give tools something to read
      const failed = Promise.reject(err);
      failed.catch(() => {});
      /** @type {any} */ (window).__bp = {
        ctx: null, ready: failed, fallbacks: [],
        errors: [{ sys: 'boot', phase: 'fatal', message: String((err && err.message) || err), stack: String((err && err.stack) || '') }],
        state: () => ({ mode: 'boot', fatal: String((err && err.message) || err) }),
      };
    }
    showFatal(err, ctx && ctx.i18n);
    throw err;
  }
}

// ---- boot screen ------------------------------------------------------------------------------

function bindBootScreen(ctx) {
  const bar = el('boot-bar');
  const label = el('boot-label');
  const tip = el('boot-tip');
  const t = ctx.i18n.t;
  if (tip) tip.textContent = t('boot.tip' + (1 + Math.floor(Math.random() * TIP_COUNT)));
  let shown = -1;
  ctx.events.on('boot:progress', (e) => {
    let f = 0;
    let text = '';
    if (e.phase === 'import' || e.phase === 'init') {
      f = e.fraction * LOAD_SHARE;
      text = e.phase === 'init' && e.label ? t('boot.init', { name: e.label }) : t('boot.import');
    } else if (e.phase === 'world') {
      f = LOAD_SHARE + e.fraction * (1 - LOAD_SHARE);
      text = t('boot.world', { pct: Math.round(e.fraction * 100) });
    } else {
      f = 1;
      text = t('boot.done');
    }
    const pct = Math.round(f * 100);
    if (pct !== shown && bar) {
      // the bar never runs backwards (import and init overlap a little)
      shown = Math.max(shown, pct);
      bar.style.transform = 'scaleX(' + shown / 100 + ')';
      bar.setAttribute('aria-valuenow', String(shown));
    }
    if (label && label.textContent !== text) label.textContent = text;
  });
}

function hideBootScreen() {
  const box = el('boot');
  if (!box) return;
  box.classList.add('done');
  setTimeout(() => {
    box.hidden = true;
  }, BOOT_FADE_MS);
}

// ---- viewport ---------------------------------------------------------------------------------

function bindViewport(ctx, main) {
  const canvas = ctx.canvas;
  main.viewportSource = () => ({
    width: Math.max(1, Math.round(canvas.clientWidth || window.innerWidth || 1)),
    height: Math.max(1, Math.round(canvas.clientHeight || window.innerHeight || 1)),
    dpr: Math.min(window.devicePixelRatio || 1, ctx.quality.dprCap),
  });
  const v = main.viewportSource();
  Object.assign(ctx.viewport, v);
  const onResize = () => main.resize(false);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
}

// ---- page-level behaviour ---------------------------------------------------------------------

function bindPage(ctx, main) {
  const canvas = ctx.canvas;
  const params = ctx.config.params;
  // With a real menu the pause screen stays up until the player resumes; without one nobody
  // could leave 'paused', so the core resumes by itself.
  const menuIsReal = () => !!ctx.sysInfo.menu && ctx.sysInfo.menu.source === 'real';
  /** @type {string|null} mode to return to after a pause the core started itself */
  let resumeTo = null;
  const autoPause = () => {
    if (ctx.mode !== 'playing') return;
    resumeTo = 'playing';
    ctx.setMode('paused');
  };
  const autoResume = () => {
    const to = resumeTo;
    resumeTo = null;
    if (to && ctx.mode === 'paused' && !menuIsReal()) ctx.setMode(to);
  };

  // tab hidden → pause (never while a tool is driving the game)
  document.addEventListener('visibilitychange', () => {
    if (params.test || main.manual || main.booting) return;
    if (document.hidden) autoPause();
    else autoResume();
  });

  // WebGL context loss: keep the page alive, pause, tell the player
  let notice = null;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    autoPause();
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'bp-notice';
      notice.setAttribute('role', 'alert');
      (el('ui-root') || document.body).appendChild(notice);
    }
    notice.textContent = ctx.i18n.t('boot.contextLost');
    notice.hidden = false;
    ctx.events.emit('gfx:contextLost', {});
  });
  canvas.addEventListener('webglcontextrestored', () => {
    // One task later: the renderer's own listener (added after this one) must have rebuilt its
    // GL state before anybody renders into a target again.
    setTimeout(() => {
      if (notice) notice.hidden = true;
      try {
        ctx.texgen.rebakeAll();
        ctx.materials.refresh();
      } catch (err) {
        ctx.reportError('boot', 'contextRestored', err);
      }
      // render targets are empty now: whoever owns one (env map, shadow atlas, bakes) redraws it
      ctx.events.emit('gfx:contextRestored', {});
      autoResume();
    }, 0);
  });

  // mouse look needs pointer lock, and that needs a user gesture on the canvas
  canvas.addEventListener('click', () => {
    if ((ctx.mode === 'playing' || ctx.mode === 'photo') && ctx.input.device !== 'touch') ctx.input.requestPointerLock();
  });

  // errors nobody caught: keep them next to the hook errors
  window.addEventListener('error', (e) => {
    if (e && e.error) ctx.reportError('page', 'uncaught', e.error);
  });
  window.addEventListener('unhandledrejection', (e) => {
    ctx.reportError('page', 'unhandledrejection', (e && e.reason) || new Error('unhandled rejection'));
  });
}

export default boot;
