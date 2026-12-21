// 별포 BYEOLPO — core/events.js
// Synchronous event bus (GAME_PROMPT §6.5). Event names are colon-namespaced
// ('vehicle:spawned'). Payload objects may be reused by the emitter: copy what you keep.

/**
 * @typedef {Object} Events
 * @property {(type: string, fn: (payload: any, type: string) => void) => (() => void)} on
 *           Subscribe; returns an unsubscribe function. `type` may be '*' to receive everything.
 * @property {(type: string, fn: (payload: any, type: string) => void) => (() => void)} once
 *           Subscribe for a single delivery.
 * @property {(type: string, fn: Function) => void} off     Remove a listener added with `on`.
 * @property {(type: string, payload?: any) => void} emit   Deliver synchronously, in subscription order.
 * @property {(type: string) => Promise<any>} wait          Promise for the next emission of `type`.
 * @property {(type?: string) => number} count              Listener count (all types if omitted).
 * @property {string|null} owner                            Loader only: tag given to listeners added from now on.
 * @property {(tag: string) => number} removeOwned          Loader only: drop every listener carrying `tag`
 *           (a system whose init failed must not keep reacting next to its stub). Returns the count.
 */

/**
 * @param {(err: any, type: string) => void} [onError] called when a listener throws
 *        (the remaining listeners still run).
 * @returns {Events}
 */
export function createEvents(onError) {
  /** @type {Map<string, Array<Function|null>>} */
  const map = new Map();
  /** @type {WeakMap<Function, string>} listener → owner tag (see `owner`) */
  const owners = new WeakMap();
  let owner = null;
  let depth = 0;
  let dirty = false;

  function compact() {
    for (const [type, list] of map) {
      let w = 0;
      for (let r = 0; r < list.length; r++) if (list[r]) list[w++] = list[r];
      list.length = w;
      if (w === 0) map.delete(type);
    }
    dirty = false;
  }

  function off(type, fn) {
    const list = map.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i < 0) return;
    // Null out instead of splicing so an emit that is iterating this list stays valid.
    list[i] = null;
    dirty = true;
    if (depth === 0) compact();
  }

  function on(type, fn) {
    if (typeof fn !== 'function') throw new TypeError('events.on: listener must be a function');
    let list = map.get(type);
    if (!list) map.set(type, (list = []));
    list.push(fn);
    if (owner !== null) owners.set(fn, owner);
    return () => off(type, fn);
  }

  function once(type, fn) {
    const wrapped = (payload, t) => {
      off(type, wrapped);
      fn(payload, t);
    };
    return on(type, wrapped);
  }

  function deliver(list, type, payload) {
    // Listeners added during this emit are not called for it (length captured up front).
    const n = list.length;
    for (let i = 0; i < n; i++) {
      const fn = list[i];
      if (!fn) continue;
      try {
        fn(payload, type);
      } catch (err) {
        if (onError) onError(err, type);
        else console.error('[events] listener for "' + type + '" threw', err);
      }
    }
  }

  function emit(type, payload) {
    const list = map.get(type);
    const any = map.get('*');
    if (!list && !any) return;
    depth++;
    if (list) deliver(list, type, payload);
    if (any) deliver(any, type, payload);
    depth--;
    if (depth === 0 && dirty) compact();
  }

  function wait(type) {
    return new Promise((resolve) => once(type, resolve));
  }

  function count(type) {
    if (type !== undefined) {
      const list = map.get(type);
      let n = 0;
      if (list) for (const fn of list) if (fn) n++;
      return n;
    }
    let n = 0;
    for (const list of map.values()) for (const fn of list) if (fn) n++;
    return n;
  }

  function removeOwned(tag) {
    let n = 0;
    for (const list of map.values()) {
      for (let i = 0; i < list.length; i++) {
        const fn = list[i];
        if (fn && owners.get(fn) === tag) {
          list[i] = null;
          n++;
        }
      }
    }
    if (n > 0) {
      dirty = true;
      if (depth === 0) compact();
    }
    return n;
  }

  return {
    on, once, off, emit, wait, count, removeOwned,
    get owner() {
      return owner;
    },
    set owner(tag) {
      owner = tag === undefined ? null : tag;
    },
  };
}

export default createEvents;
