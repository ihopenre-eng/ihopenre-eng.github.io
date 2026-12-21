// 별포 BYEOLPO — core/materials.js
// Material registry with composable shader patches (`ctx.materials`, GAME_PROMPT §6.8, §7.6).
//
// Why: three.js gives a material a single `onBeforeCompile` slot, and its default program
// cache key is that function's source text. Several systems need to modify the same material
// (env: cascaded shadows + atmosphere; ground: wetness; props: wind ...), so each one
// contributes a keyed patch here and the registry composes them and derives the cache key.
//
// Rules for patch hooks:
//   - `hook(shader, renderer)` edits shader.vertexShader / shader.fragmentShader / shader.uniforms.
//   - Keep the `#include <...>` line you anchor on (replace it with itself + your code) so
//     other patches can anchor on it too.
//   - Share uniforms by reference: `shader.uniforms.uTime = ctx.uniforms.uTime`.
//   - A key identifies the transformation: two materials patched with the same keys must
//     produce the same shader text. Encode variants in the key ('wind:tree', 'wind:flag').
//   - Per-material constants go through `defines`, not through different hook code.
// Order of application: a directly assigned onBeforeCompile (legacy/third-party) → local
// patches in the order they were added → global patches in the order they were added.

import { Material } from 'three';

/**
 * @typedef {(shader: {uniforms: Record<string, {value:any}>, vertexShader: string, fragmentShader: string, defines?: Record<string, any>},
 *            renderer: import('three').WebGLRenderer) => void} PatchHook
 *
 * @typedef {Object} RegisterOpts   Free-form hints that global patches may read via `optsOf`.
 * @property {boolean} [fog=true]       false: this material opts out of atmosphere patches
 * @property {boolean} [shadows=true]   false: opts out of shadow patches
 * @property {string[]} [tags]          e.g. ['ground'], ['vehicle'], ['foliage']
 *
 * @typedef {Object} GlobalPatch
 * @property {PatchHook} hook
 * @property {Record<string, any>} [defines]              added to every matching material
 * @property {(mat: import('three').Material) => boolean} [filter]   default: every registered material
 *
 * @typedef {Object} Materials
 * @property {Set<import('three').Material>} all          every registered, not yet disposed material
 * @property {<T extends import('three').Material | import('three').Material[]>(mat: T, opts?: RegisterOpts) => T} register
 *           Call right after creating any lit material. Applies all global patches (present and
 *           future). Idempotent. Arrays are accepted.
 * @property {<T extends import('three').Material>(mat: T, key: string, hook: PatchHook, defines?: Record<string, any>) => T} patch
 *           Add (or replace, same key) a local patch. Works on unregistered materials too.
 * @property {(mat: import('three').Material, key: string) => void} unpatch
 * @property {(key: string, patch: GlobalPatch) => void} addGlobalPatch
 *           Apply to every registered material now and later. Re-adding a key replaces it.
 * @property {(key: string) => void} removeGlobalPatch
 * @property {<T extends import('three').Material>(mat: T) => T} clone
 *           `mat.clone()` that also carries the local patches and the registration, and keeps
 *           shared global uniforms shared (plain `ShaderMaterial.clone()` deep-copies them).
 * @property {(mat: import('three').Material) => RegisterOpts} optsOf
 * @property {(mat: import('three').Material) => string[]} patchKeys   local patch keys (debugging)
 * @property {string[]} globalKeys
 * @property {() => void} refresh                         force every registered material to recompile
 * @property {string|null} owner                          Loader only: tag given to global patches added from now on.
 * @property {(tag: string) => number} removeOwned        Loader only: remove the global patches carrying `tag`.
 */

/**
 * @param {{shaderlib?: {fogVersion: number, wireUniforms?: Function, isShared?: (u: any) => boolean}}} [deps]
 * @returns {Materials}
 */
export function createMaterials(deps = {}) {
  /** @type {Set<import('three').Material>} */
  const all = new Set();
  /** @type {WeakMap<object, any>} */
  const states = new WeakMap();
  /** @type {Map<string, GlobalPatch>} */
  const globals = new Map();
  let owner = null;
  let globalVersion = 0;
  const EMPTY_OPTS = Object.freeze({});

  /** true for the hook a material inherits from its class (three copies it in Material.copy). */
  function isProtoHook(mat, fn) {
    return fn === Object.getPrototypeOf(mat).onBeforeCompile;
  }

  function fnId(fn) {
    // Stable short id for a foreign hook (mirrors three's default: keyed by source text).
    const s = fn.toString();
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function getState(mat) {
    let st = states.get(mat);
    if (st) return st;
    st = {
      local: new Map(),
      registered: false,
      opts: EMPTY_OPTS,
      userHook: null,
      userHookId: '',
      userKey: null,
      version: 0,
      keyStamp: '',
      key: '',
      globalDefines: new Map(), // define name → global patch key that set it
      onDispose: null,
    };
    states.set(mat, st);

    // Adopt a hook that was assigned before the registry saw this material.
    if (Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile') && typeof mat.onBeforeCompile === 'function' && !isProtoHook(mat, mat.onBeforeCompile)) {
      st.userHook = mat.onBeforeCompile;
      st.userHookId = fnId(st.userHook);
    }
    if (Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey') && typeof mat.customProgramCacheKey === 'function') {
      st.userKey = mat.customProgramCacheKey;
    }

    const composed = function (shader, renderer) {
      // An own hook shadows ShaderMaterial.prototype's auto-wiring, so do it here.
      if (mat.isShaderMaterial && deps.shaderlib && deps.shaderlib.wireUniforms) deps.shaderlib.wireUniforms(mat, shader);
      if (st.userHook) st.userHook.call(mat, shader, renderer);
      for (const p of st.local.values()) p.hook.call(mat, shader, renderer);
      if (st.registered) {
        for (const g of globals.values()) {
          if (!g.filter || g.filter(mat)) g.hook.call(mat, shader, renderer);
        }
      }
    };
    // Accessor instead of a plain property: code that still assigns `mat.onBeforeCompile = fn`
    // (three's CSM helper, older snippets) is folded into the chain instead of wiping it.
    Object.defineProperty(mat, 'onBeforeCompile', {
      configurable: true,
      enumerable: false,
      get() {
        return composed;
      },
      set(fn) {
        if (fn === composed) return;
        st.userHook = typeof fn === 'function' && fn !== Material.prototype.onBeforeCompile && !isProtoHook(mat, fn) ? fn : null;
        st.userHookId = st.userHook ? fnId(st.userHook) : '';
        st.version++;
        mat.needsUpdate = true;
      },
    });
    mat.customProgramCacheKey = function () {
      const stamp = st.version + ':' + globalVersion + ':' + (deps.shaderlib ? deps.shaderlib.fogVersion : 0);
      if (st.keyStamp !== stamp) {
        let k = 'bp';
        if (st.userHook) k += '|u:' + st.userHookId;
        if (st.userKey) k += '|k:' + st.userKey.call(mat);
        if (st.local.size) k += '|l:' + [...st.local.keys()].join(',');
        if (st.registered) {
          let gk = '';
          for (const [key, g] of globals) if (!g.filter || g.filter(mat)) gk += (gk ? ',' : '') + key;
          k += '|g:' + gk + '|f' + (deps.shaderlib ? deps.shaderlib.fogVersion : 0);
        }
        st.key = k;
        st.keyStamp = stamp;
      }
      return st.key;
    };
    return st;
  }

  function setDefines(mat, defines) {
    if (!defines) return;
    if (!mat.defines) mat.defines = {};
    for (const k of Object.keys(defines)) mat.defines[k] = defines[k];
  }

  function applyGlobalDefines(mat, st) {
    // Drop defines owned by global patches that no longer apply, then (re)apply current ones.
    for (const [name, owner] of st.globalDefines) {
      const g = globals.get(owner);
      if (!g || (g.filter && !g.filter(mat)) || !g.defines || !(name in g.defines)) {
        if (mat.defines) delete mat.defines[name];
        st.globalDefines.delete(name);
      }
    }
    for (const [key, g] of globals) {
      if (!g.defines || (g.filter && !g.filter(mat))) continue;
      if (!mat.defines) mat.defines = {};
      for (const name of Object.keys(g.defines)) {
        mat.defines[name] = g.defines[name];
        st.globalDefines.set(name, key);
      }
    }
  }

  function touch(mat, st) {
    st.version++;
    mat.needsUpdate = true;
  }

  function registerOne(mat, opts) {
    if (!mat || !mat.isMaterial) throw new TypeError('materials.register: not a THREE.Material');
    const st = getState(mat);
    if (opts) st.opts = Object.assign({}, st.opts, opts);
    if (st.registered) return mat;
    st.registered = true;
    all.add(mat);
    applyGlobalDefines(mat, st);
    st.onDispose = () => {
      all.delete(mat);
      st.registered = false;
      mat.removeEventListener('dispose', st.onDispose);
    };
    mat.addEventListener('dispose', st.onDispose);
    touch(mat, st);
    return mat;
  }

  /** @type {Materials} */
  const api = {
    all,
    register(mat, opts) {
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) registerOne(mat[i], opts);
        return mat;
      }
      return registerOne(mat, opts);
    },
    patch(mat, key, hook, defines) {
      if (typeof hook !== 'function') throw new TypeError('materials.patch("' + key + '"): hook must be a function');
      const st = getState(mat);
      st.local.set(key, { hook, defines: defines || null });
      setDefines(mat, defines);
      touch(mat, st);
      return mat;
    },
    unpatch(mat, key) {
      const st = states.get(mat);
      if (!st) return;
      const p = st.local.get(key);
      if (!p) return;
      st.local.delete(key);
      if (p.defines && mat.defines) for (const k of Object.keys(p.defines)) delete mat.defines[k];
      touch(mat, st);
    },
    addGlobalPatch(key, patch) {
      if (!patch || typeof patch.hook !== 'function') throw new TypeError('materials.addGlobalPatch("' + key + '"): needs {hook}');
      globals.set(key, /** @type {any} */ ({ hook: patch.hook, defines: patch.defines || null, filter: patch.filter || null, owner }));
      globalVersion++;
      for (const mat of all) {
        const st = states.get(mat);
        applyGlobalDefines(mat, st);
        mat.needsUpdate = true;
      }
    },
    removeGlobalPatch(key) {
      if (!globals.delete(key)) return;
      globalVersion++;
      for (const mat of all) {
        const st = states.get(mat);
        applyGlobalDefines(mat, st);
        mat.needsUpdate = true;
      }
    },
    clone(mat) {
      const src = states.get(mat);
      // Material.copy() does not carry hooks, so rebuild them on the copy.
      const copy = /** @type {any} */ (mat.clone());
      // ShaderMaterial.copy() deep-clones uniforms, which would detach the shared globals
      // (uTime, fog ...) from their owners: point the copy back at the shared objects.
      const mu = /** @type {any} */ (mat).uniforms;
      if (mu && copy.uniforms && deps.shaderlib && deps.shaderlib.isShared) {
        for (const k of Object.keys(mu)) if (deps.shaderlib.isShared(mu[k])) copy.uniforms[k] = mu[k];
      }
      if (src) {
        const st = getState(copy);
        st.userHook = src.userHook;
        st.userHookId = src.userHookId;
        st.userKey = src.userKey;
        for (const [k, p] of src.local) st.local.set(k, p);
        if (src.registered) registerOne(copy, src.opts);
        else touch(copy, st);
      }
      return copy;
    },
    optsOf(mat) {
      const st = states.get(mat);
      return st ? st.opts : EMPTY_OPTS;
    },
    patchKeys(mat) {
      const st = states.get(mat);
      return st ? [...st.local.keys()] : [];
    },
    get globalKeys() {
      return [...globals.keys()];
    },
    refresh() {
      globalVersion++;
      for (const mat of all) mat.needsUpdate = true;
    },
    get owner() {
      return owner;
    },
    set owner(tag) {
      owner = tag === undefined ? null : tag;
    },
    removeOwned(tag) {
      let n = 0;
      for (const [key, g] of [...globals]) {
        if (/** @type {any} */ (g).owner !== tag) continue;
        api.removeGlobalPatch(key);
        n++;
      }
      return n;
    },
  };
  return api;
}

export default createMaterials;
