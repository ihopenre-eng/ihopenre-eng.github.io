// 별포 BYEOLPO — core/i18n.js
// String tables (`ctx.i18n`, GAME_PROMPT §6.11, §7.9). Korean is the default and the fallback
// language. Keys are `<module>.<name>`; every user-visible string goes through `t()`.

const FALLBACK_LANG = 'ko';
const SUPPORTED = ['ko', 'en'];

/**
 * @typedef {Object} I18n
 * @property {string} lang                                current language ('ko' | 'en')
 * @property {readonly string[]} langs                    supported languages
 * @property {(lang: string, dict: Record<string, any>) => void} add
 *           Register strings. `dict` may be flat ({'hud.wanted': '수배'}) or nested
 *           ({hud: {wanted: '수배'}}); nested objects are flattened with dots.
 * @property {(key: string, vars?: Record<string, string|number>) => string} t
 *           Look up `key` in the current language, then Korean; returns the key itself when
 *           missing. `{name}` placeholders are replaced from `vars`.
 * @property {(key: string) => boolean} has               true if `key` exists in the current or fallback language
 * @property {(lang: string) => void} setLang             switch language, persist to settings
 *           ('game.lang') and emit `i18n:changed {lang}`
 * @property {(value: number) => string} money            '₩1,234,000' formatting for the current locale
 */

/**
 * @param {{events?: import('./events.js').Events, settings?: import('./settings.js').Settings, lang?: string}} deps
 * @returns {I18n}
 */
export function createI18n(deps = {}) {
  const events = deps.events || null;
  const settings = deps.settings || null;
  /** @type {Record<string, Map<string, string>>} */
  const tables = { ko: new Map(), en: new Map() };
  let lang = SUPPORTED.includes(deps.lang) ? deps.lang : FALLBACK_LANG;

  function flatten(prefix, obj, into) {
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      const key = prefix ? prefix + '.' + k : k;
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) flatten(key, v, into);
      else into.set(key, String(v));
    }
  }

  function syncDocument() {
    if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = lang;
  }
  syncDocument();

  /** @type {I18n} */
  const api = {
    get lang() {
      return lang;
    },
    langs: SUPPORTED,
    add(l, dict) {
      if (!tables[l]) tables[l] = new Map();
      flatten('', dict, tables[l]);
    },
    has(key) {
      return (tables[lang] && tables[lang].has(key)) || tables[FALLBACK_LANG].has(key);
    },
    t(key, vars) {
      let s = tables[lang] ? tables[lang].get(key) : undefined;
      if (s === undefined) s = tables[FALLBACK_LANG].get(key);
      if (s === undefined) return key;
      if (vars && s.indexOf('{') >= 0) {
        s = s.replace(/\{(\w+)\}/g, (m, name) => (vars[name] !== undefined ? String(vars[name]) : m));
      }
      return s;
    },
    setLang(l) {
      if (!SUPPORTED.includes(l) || l === lang) return;
      lang = l;
      syncDocument();
      if (settings) settings.set('game.lang', l);
      if (events) events.emit('i18n:changed', { lang: l });
    },
    money(value) {
      const n = Math.round(Number(value) || 0);
      const sign = n < 0 ? '-' : '';
      return sign + '₩' + Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    },
  };
  return api;
}

export default createI18n;
