// 별포 BYEOLPO — core/settings.js
// User settings (`ctx.settings`), persisted to localStorage under `byeolpo.settings.v1`
// (GAME_PROMPT §7.9). Paths are dotted: 'graphics.tier', 'audio.master', 'controls.mouseSens'.

const SAVE_DELAY_MS = 400;

/** Defaults. Other modules may read paths that are not listed here by passing their own default. */
export const DEFAULT_SETTINGS = Object.freeze({
  graphics: {
    tier: 'auto',          // 'auto' | 'low' | 'medium' | 'high' | 'ultra'
    renderScale: 1,        // user multiplier on top of the tier's renderScale (0.5..1)
    motionBlur: true,
    bloom: true,
    filmGrain: true,
    fov: 62,               // base vertical FOV on foot (deg)
    showFps: false,
  },
  audio: {
    master: 0.8, music: 0.7, sfx: 0.9, ambient: 0.8, radio: 0.8,
    muted: false,
  },
  controls: {
    mouseSens: 1, padSens: 1, touchSens: 1,
    invertY: false,
    steerMode: 'stick',    // touch steering: 'stick' | 'buttons' | 'tilt'
    vibration: true,
    autoCenterCamera: true,
  },
  game: {
    lang: 'ko',            // 'ko' | 'en'
    subtitles: true,
    hints: true,
    units: 'kmh',
    autoSave: true,
  },
});

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function readPath(obj, path) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length; i++) {
    if (o === null || typeof o !== 'object') return undefined;
    o = o[parts[i]];
  }
  return o;
}

function writePath(obj, path, value) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (o[k] === null || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  o[parts[parts.length - 1]] = value;
}

function deepMerge(target, src) {
  if (!src || typeof src !== 'object') return target;
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (!target[k] || typeof target[k] !== 'object') target[k] = {};
      deepMerge(target[k], v);
    } else {
      target[k] = v;
    }
  }
  return target;
}

/**
 * Wrap localStorage so that private mode / Node / quota errors degrade to an in-memory store.
 * @param {{memoryOnly?: boolean}} [opts]  memoryOnly: never touch localStorage (headless tests)
 * @returns {{get(k: string): string|null, set(k: string, v: string): boolean, remove(k: string): void, persistent: boolean}}
 */
export function createStorage(opts = {}) {
  /** @type {Storage|null} */
  let ls = null;
  try {
    if (!opts.memoryOnly && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      localStorage.setItem('byeolpo.__probe', '1');
      localStorage.removeItem('byeolpo.__probe');
      ls = localStorage;
    }
  } catch (e) {
    ls = null;
  }
  const mem = new Map();
  return {
    persistent: !!ls,
    get(k) {
      try {
        if (ls) return ls.getItem(k);
      } catch (e) { /* fall through to memory */ }
      return mem.has(k) ? mem.get(k) : null;
    },
    set(k, v) {
      try {
        if (ls) {
          ls.setItem(k, v);
          return true;
        }
      } catch (e) { /* quota or disabled: keep it in memory for this session */ }
      mem.set(k, v);
      return !ls;
    },
    remove(k) {
      try {
        if (ls) ls.removeItem(k);
      } catch (e) { /* ignore */ }
      mem.delete(k);
    },
  };
}

/**
 * @typedef {Object} Settings
 * @property {(path: string, def?: any) => any} get
 *           Value at `path`: session override → stored value → built-in default → `def`.
 * @property {(path: string, value: any) => void} set
 *           Store a value, persist (debounced) and emit `settings:changed {path, value}`.
 * @property {(path: string, value: any) => void} override
 *           Session-only value that wins over the stored one and is never persisted
 *           (used for URL parameters such as `?mute=1`). Pass `undefined` to remove.
 * @property {(path?: string) => void} reset     restore defaults (whole tree or one top-level section)
 * @property {() => object} all                  deep copy of the effective settings
 * @property {() => void} flush                  write to storage now
 * @property {typeof DEFAULT_SETTINGS} defaults
 */

/**
 * @param {{events?: import('./events.js').Events, storage?: ReturnType<typeof createStorage>, key?: string}} deps
 * @returns {Settings}
 */
export function createSettings(deps = {}) {
  const events = deps.events || null;
  const storage = deps.storage || createStorage();
  const key = deps.key || 'byeolpo.settings.v1';
  const data = clone(DEFAULT_SETTINGS);
  const overrides = {};
  let timer = null;

  try {
    const raw = storage.get(key);
    if (raw) deepMerge(data, JSON.parse(raw));
  } catch (e) {
    console.warn('[settings] stored settings unreadable, using defaults');
  }

  function flush() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      storage.set(key, JSON.stringify(data));
    } catch (e) { /* storage full: settings stay in memory */ }
  }

  function scheduleSave() {
    if (typeof setTimeout === 'undefined') return flush();
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, SAVE_DELAY_MS);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
      if (timer !== null) flush();
    });
  }

  return {
    defaults: DEFAULT_SETTINGS,
    get(path, def) {
      let v = readPath(overrides, path);
      if (v === undefined) v = readPath(data, path);
      return v === undefined ? def : v;
    },
    set(path, value) {
      const prev = readPath(data, path);
      if (prev === value && typeof value !== 'object') return;
      writePath(data, path, value);
      scheduleSave();
      if (events) events.emit('settings:changed', { path, value });
    },
    override(path, value) {
      if (value === undefined) {
        const parts = path.split('.');
        const parent = parts.length > 1 ? readPath(overrides, parts.slice(0, -1).join('.')) : overrides;
        if (parent && typeof parent === 'object') delete parent[parts[parts.length - 1]];
      } else {
        writePath(overrides, path, value);
      }
      if (events) events.emit('settings:changed', { path, value: this.get(path) });
    },
    reset(path) {
      if (path) {
        const d = readPath(DEFAULT_SETTINGS, path);
        writePath(data, path, clone(d));
      } else {
        for (const k of Object.keys(data)) delete data[k];
        Object.assign(data, clone(DEFAULT_SETTINGS));
      }
      scheduleSave();
      if (events) events.emit('settings:changed', { path: path || '', value: path ? readPath(data, path) : this.all() });
    },
    all() {
      return deepMerge(clone(data), clone(overrides));
    },
    flush,
  };
}

export default createSettings;
