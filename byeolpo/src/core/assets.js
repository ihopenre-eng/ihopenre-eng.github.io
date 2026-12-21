// 별포 BYEOLPO — core/assets.js
// Asset loading (`ctx.assets`, GAME_PROMPT §7.8). URLs are resolved against the PROJECT ROOT
// (`ctx.config.baseUrl`), never against the document, so the same call works from index.html
// and from dev/*.html one directory deeper.

import { probeUrl } from './probe.js';

const FONT_TIMEOUT_MS = 4000;

/**
 * @typedef {Object} GlbAsset
 * @property {import('three').Group} scene              SHARED instance: clone before modifying
 *           (use `SkeletonUtils.clone` from 'three/addons/utils/SkeletonUtils.js' for skinned meshes)
 * @property {import('three').AnimationClip[]} animations
 * @property {Record<string, any>} userData             glTF root extras (+ `asset` info)
 *
 * @typedef {Object} Assets
 * @property {(url: string) => Promise<GlbAsset>} glb    cached per URL; Meshopt decoder always set
 * @property {(url: string, opts?: {optional?: boolean}) => Promise<any>} json
 *           cached per URL. With `optional: true` a missing file resolves to null instead of rejecting.
 * @property {(family: string, opts?: {weight?: string|number, sample?: string}) => Promise<void>} font
 *           Wait until a CSS font family is usable for canvas text. Never rejects (warns and
 *           falls back to the system font after a timeout).
 * @property {(path: string) => string} url              absolute URL for a project-relative path
 * @property {(group: string) => Promise<Array<{name: string, file: string, bytes: number, triangles: number, extras?: any}>|null>} manifest
 *           `assets/models/<group>/manifest.json`, or null when the group has not been built yet
 * @property {(url: string) => Promise<ArrayBuffer>} buffer   raw bytes (not cached)
 * @property {(path: string) => Promise<boolean>} exists      quiet existence check (no console error when missing)
 * @property {() => void} clear                          drop the caches (does not dispose GPU resources)
 */

/**
 * @param {{config: {baseUrl: string}, debug?: {warn: Function}}} ctx
 * @returns {Assets}
 */
export function createAssets(ctx) {
  /** @type {Map<string, Promise<any>>} */
  const glbCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const jsonCache = new Map();
  /** @type {Map<string, Promise<void>>} */
  const fontCache = new Map();
  let loaderPromise = null;

  function url(path) {
    return new URL(path, ctx.config.baseUrl).href;
  }

  // Node (headless tests): fetch() cannot read file: URLs, so go through the file system.
  const nodeFile = (u) => typeof window === 'undefined' && u.startsWith('file:');
  async function readNode(u, encoding) {
    const fs = await import('node:fs/promises');
    const { fileURLToPath } = await import('node:url');
    return fs.readFile(fileURLToPath(u), encoding);
  }

  function getLoader() {
    if (!loaderPromise) {
      // Loaded on first use so pages that never touch a model do not pay for the loader.
      loaderPromise = Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/libs/meshopt_decoder.module.js'),
      ]).then(([gltf, meshopt]) => {
        const loader = new gltf.GLTFLoader();
        loader.setMeshoptDecoder(meshopt.MeshoptDecoder);
        return loader;
      });
    }
    return loaderPromise;
  }

  /** @type {Assets} */
  const api = {
    url,
    glb(path) {
      const u = url(path);
      let p = glbCache.get(u);
      if (!p && nodeFile(u)) {
        // GLTFLoader needs fetch + image decoding; headless code must not depend on models.
        return Promise.reject(new Error('assets.glb: not available without a browser (' + path + ')'));
      }
      if (!p) {
        p = getLoader().then((loader) => new Promise((resolve, reject) => {
          loader.load(u, (gltf) => {
            const userData = Object.assign({}, gltf.scene && gltf.scene.userData, gltf.userData);
            if (gltf.asset) userData.asset = gltf.asset;
            resolve({ scene: gltf.scene, animations: gltf.animations || [], userData });
          }, undefined, (err) => reject(new Error('assets.glb: failed to load ' + u + ' (' + ((err && err.message) || err) + ')')));
        }));
        glbCache.set(u, p);
        p.catch(() => glbCache.delete(u)); // allow a retry after a failure
      }
      return p;
    },
    json(path, opts) {
      const u = url(path);
      let p = jsonCache.get(u);
      if (!p && nodeFile(u)) {
        p = readNode(u, 'utf8').then((text) => JSON.parse(String(text)), (err) => {
          if (opts && opts.optional) return null;
          throw new Error('assets.json: cannot read ' + u + ' (' + ((err && err.code) || err) + ')');
        });
        jsonCache.set(u, p);
        p.catch(() => jsonCache.delete(u));
        return p;
      }
      if (!p && opts && opts.optional) {
        // Probe quietly first: a 404 fetched from the page is always logged as a console error.
        p = probeUrl(u).then((ok) => (ok ? fetch(u).then((res) => (res.ok ? res.json() : null)) : null)).catch(() => null);
        jsonCache.set(u, p);
        return p;
      }
      if (!p) {
        p = fetch(u).then((res) => {
          if (!res.ok) {
            const e = new Error('assets.json: ' + res.status + ' for ' + u);
            /** @type {any} */ (e).status = res.status;
            throw e;
          }
          return res.json();
        });
        jsonCache.set(u, p);
        p.catch(() => jsonCache.delete(u));
      }
      return p;
    },
    buffer(path) {
      const u = url(path);
      if (nodeFile(u)) return readNode(u).then((buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      return fetch(u).then((res) => {
        if (!res.ok) throw new Error('assets.buffer: ' + res.status + ' for ' + u);
        return res.arrayBuffer();
      });
    },
    exists(path) {
      return probeUrl(url(path));
    },
    manifest(group) {
      return api.json('assets/models/' + group + '/manifest.json', { optional: true });
    },
    font(family, opts = {}) {
      if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
      const weight = opts.weight || 400;
      const key = weight + ' ' + family;
      let p = fontCache.get(key);
      if (!p) {
        const spec = weight + ' 32px "' + family + '"';
        // A sample with Hangul makes the browser fetch the unicode-range subset we actually need.
        const sample = opts.sample || '별포 BYEOLPO 0123456789';
        const load = document.fonts.load(spec, sample).then((faces) => {
          if (!faces || faces.length === 0) {
            if (ctx.debug) ctx.debug.warn('assets', 'font "' + family + '" is not declared in CSS; canvas text will use a fallback font');
          }
        });
        const timeout = new Promise((resolve) => setTimeout(resolve, FONT_TIMEOUT_MS));
        p = Promise.race([load, timeout]).catch(() => {});
        fontCache.set(key, p);
      }
      return p;
    },
    clear() {
      glbCache.clear();
      jsonCache.clear();
    },
  };
  return api;
}

export default createAssets;
