// 별포 BYEOLPO — core/save.js
// Save slots (`ctx.save`, GAME_PROMPT §7.9, §10.12). Each system registers a provider; a save
// file is `{v, time, providers: {<name>: <serialize() result>}}` under `byeolpo.save.v1.<slot>`.

const FORMAT_VERSION = 1;

/**
 * @typedef {Object} SaveProvider
 * @property {() => any} serialize            JSON-serialisable snapshot of this system's state
 * @property {(data: any) => void} deserialize   restore from a snapshot made by `serialize`
 *
 * @typedef {Object} Save
 * @property {(name: string, provider: SaveProvider) => void} registerProvider
 *           Allowed during init. Providers are restored in registration order. Registering a
 *           name twice THROWS (GAME_PROMPT §13.13): one system owns one slice of the save file.
 * @property {(slot?: string) => boolean} saveGame      write a slot ('auto' by default); false on failure
 * @property {(slot?: string) => boolean} loadGame      restore a slot; false if missing/corrupt
 * @property {(slot?: string) => boolean} hasGame
 * @property {(slot?: string) => void} clear
 * @property {(slot?: string) => {time: number, version: number}|null} info   metadata without restoring
 * @property {(slot?: string) => any} peek              raw parsed save data or null (read-only use)
 * @property {string[]} providers                       registered provider names
 * @property {string|null} owner                         Loader only: tag given to providers registered from now on.
 * @property {(tag: string) => number} removeOwned       Loader only: forget the providers of a system whose
 *           init failed, so that its stub can register the same name.
 */

/**
 * @param {{events?: import('./events.js').Events, storage: {get(k:string):string|null, set(k:string,v:string):boolean, remove(k:string):void},
 *          prefix?: string, onError?: (sys: string, phase: string, err: any) => void}} deps
 * @returns {Save}
 */
export function createSave(deps) {
  const storage = deps.storage;
  const events = deps.events || null;
  const prefix = deps.prefix || 'byeolpo.save.v1.';
  const report = deps.onError || ((sys, phase, err) => console.error('[save] ' + sys + ' ' + phase, err));
  /** @type {Map<string, SaveProvider>} */
  const providers = new Map();
  /** @type {Map<string, string|null>} provider name → owner tag */
  const owners = new Map();
  let owner = null;

  function read(slot) {
    try {
      const raw = storage.get(prefix + slot);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || !data.providers) return null;
      return data;
    } catch (e) {
      return null;
    }
  }

  return {
    get providers() {
      return [...providers.keys()];
    },
    registerProvider(name, provider) {
      if (!provider || typeof provider.serialize !== 'function' || typeof provider.deserialize !== 'function') {
        throw new TypeError('save.registerProvider("' + name + '"): needs serialize() and deserialize()');
      }
      if (providers.has(name)) {
        throw new Error('save.registerProvider("' + name + '"): already registered' + (owners.get(name) ? ' by "' + owners.get(name) + '"' : ''));
      }
      providers.set(name, provider);
      owners.set(name, owner);
    },
    get owner() {
      return owner;
    },
    set owner(tag) {
      owner = tag === undefined ? null : tag;
    },
    removeOwned(tag) {
      let n = 0;
      for (const [name, o] of owners) {
        if (o !== tag) continue;
        owners.delete(name);
        providers.delete(name);
        n++;
      }
      return n;
    },
    saveGame(slot = 'auto') {
      const out = { v: FORMAT_VERSION, time: Date.now(), providers: {} };
      for (const [name, p] of providers) {
        try {
          out.providers[name] = p.serialize();
        } catch (err) {
          report(name, 'save.serialize', err);
        }
      }
      let ok = false;
      try {
        storage.set(prefix + slot, JSON.stringify(out));
        ok = true;
      } catch (err) {
        report('save', 'write', err);
      }
      if (ok && events) events.emit('save:saved', { slot });
      return ok;
    },
    loadGame(slot = 'auto') {
      const data = read(slot);
      if (!data) return false;
      for (const [name, p] of providers) {
        if (!(name in data.providers)) continue;
        try {
          p.deserialize(data.providers[name]);
        } catch (err) {
          report(name, 'save.deserialize', err);
        }
      }
      if (events) events.emit('save:loaded', { slot });
      return true;
    },
    hasGame(slot = 'auto') {
      return read(slot) !== null;
    },
    clear(slot = 'auto') {
      storage.remove(prefix + slot);
    },
    info(slot = 'auto') {
      const data = read(slot);
      return data ? { time: data.time || 0, version: data.v || 0 } : null;
    },
    peek(slot = 'auto') {
      return read(slot);
    },
  };
}

export default createSave;
