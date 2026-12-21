// 별포 BYEOLPO — core/debug.js
// Development helpers (`ctx.debug`, GAME_PROMPT §7.10). Everything is silent and free when
// debugging is off (`?debug=1` turns it on): no console spam in normal play.

import { BufferGeometry, Float32BufferAttribute, LineSegments, LineBasicMaterial, Color } from 'three';

const MAX_SEGMENTS = 8192;
const SPHERE_SEGMENTS = 20;
const TEXT_HZ = 8;
const WARN_REPEAT_LIMIT = 3;
const PHYS_MAX_VERTS = 400000;

/**
 * @typedef {Object} Debug
 * @property {boolean} enabled                           true with `?debug=1` (or after setEnabled(true))
 * @property {(tag: string, ...a: any[]) => void} log    console.log, only when enabled
 * @property {(tag: string, ...a: any[]) => void} warn   console.warn, always; identical messages are
 *           printed at most 3 times
 * @property {any|null} gui                              lil-gui instance; exists only with `?debug=1`
 * @property {(a: {x:number,y:number,z:number}, b: {x:number,y:number,z:number}, color?: number|string, ttl?: number) => void} line
 *           World-space debug line for `ttl` seconds (0 = this frame only). No-op when disabled.
 * @property {(c: {x:number,y:number,z:number}, r: number, color?: number|string, ttl?: number) => void} sphere
 * @property {(key: string, value: any) => void} text    Overlay line `key: value` (pass null to remove).
 *           Shown when debug is enabled or with `?fps=1`.
 * @property {(on: boolean) => void} setEnabled
 * @property {boolean} physics                           draw Rapier collider wireframes (debug only)
 * @property {(dt: number) => void} update               main.js, once per frame before rendering
 * @property {(name: string, fn: () => void) => void} time   measure fn and show its EMA in the overlay
 */

/**
 * @param {{config: any, scene?: any, physics?: any}} ctx  game context (scene/physics are read lazily)
 * @returns {Debug}
 */
export function createDebug(ctx) {
  const params = ctx.config.params;
  let enabled = !!params.debug;
  const showOverlay = () => enabled || params.fps;
  const hasDom = typeof document !== 'undefined';

  // ---- console ----
  /** @type {Map<string, number>} */
  const warnCounts = new Map();

  // ---- immediate-mode lines ----
  const positions = new Float32Array(MAX_SEGMENTS * 6);
  const colors = new Float32Array(MAX_SEGMENTS * 6);
  /** segments: [ax,ay,az,bx,by,bz,r,g,b,ttl] */
  const segs = new Float32Array(MAX_SEGMENTS * 10);
  let segCount = 0;
  let lineObj = null;
  let physObj = null;
  const tmpColor = new Color();

  function ensureLineObj() {
    if (lineObj || !ctx.scene) return;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geo.setDrawRange(0, 0);
    const mat = new LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true, fog: false, toneMapped: false });
    lineObj = new LineSegments(geo, mat);
    lineObj.frustumCulled = false;
    lineObj.renderOrder = 9990;
    lineObj.name = 'debug.lines';
    ctx.scene.add(lineObj);
  }

  function pushSeg(ax, ay, az, bx, by, bz, color, ttl) {
    if (segCount >= MAX_SEGMENTS) return;
    tmpColor.set(color === undefined ? 0xffb547 : color);
    const o = segCount * 10;
    segs[o] = ax; segs[o + 1] = ay; segs[o + 2] = az;
    segs[o + 3] = bx; segs[o + 4] = by; segs[o + 5] = bz;
    segs[o + 6] = tmpColor.r; segs[o + 7] = tmpColor.g; segs[o + 8] = tmpColor.b;
    segs[o + 9] = ttl || 0;
    segCount++;
  }

  // ---- overlay text ----
  /** @type {Map<string, string>} */
  const texts = new Map();
  let overlay = null;
  let textAcc = 0;
  let textDirty = false;

  function ensureOverlay() {
    if (overlay || !hasDom) return;
    overlay = document.createElement('pre');
    overlay.id = 'bp-debug';
    overlay.style.cssText = 'position:fixed;left:calc(8px + env(safe-area-inset-left));top:calc(8px + env(safe-area-inset-top));margin:0;padding:6px 8px;' +
      'font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;color:#F2F0EA;background:rgba(11,18,32,.72);border-radius:4px;' +
      'pointer-events:none;z-index:9000;white-space:pre;max-width:60vw;overflow:hidden';
    (document.getElementById('ui-root') || document.body).appendChild(overlay);
  }

  // ---- timers ----
  /** @type {Map<string, number>} */
  const timers = new Map();

  /** @type {Debug} */
  const api = {
    gui: null,
    physics: false,
    get enabled() {
      return enabled;
    },
    setEnabled(on) {
      enabled = !!on;
      if (!showOverlay() && overlay) overlay.style.display = 'none';
    },
    log(tag, ...a) {
      if (enabled) console.log('[' + tag + ']', ...a);
    },
    warn(tag, ...a) {
      const key = tag + '|' + (typeof a[0] === 'string' ? a[0] : '');
      const n = (warnCounts.get(key) || 0) + 1;
      warnCounts.set(key, n);
      if (n <= WARN_REPEAT_LIMIT) console.warn('[' + tag + ']', ...a, n === WARN_REPEAT_LIMIT ? '(further repeats suppressed)' : '');
    },
    line(a, b, color, ttl) {
      if (!enabled) return;
      pushSeg(a.x, a.y, a.z, b.x, b.y, b.z, color, ttl);
    },
    sphere(c, r, color, ttl) {
      if (!enabled) return;
      const n = SPHERE_SEGMENTS;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2;
        const a1 = ((i + 1) / n) * Math.PI * 2;
        const c0 = Math.cos(a0) * r, s0 = Math.sin(a0) * r, c1 = Math.cos(a1) * r, s1 = Math.sin(a1) * r;
        pushSeg(c.x + c0, c.y, c.z + s0, c.x + c1, c.y, c.z + s1, color, ttl);
        pushSeg(c.x + c0, c.y + s0, c.z, c.x + c1, c.y + s1, c.z, color, ttl);
        pushSeg(c.x, c.y + c0, c.z + s0, c.x, c.y + c1, c.z + s1, color, ttl);
      }
    },
    text(key, value) {
      if (value === null || value === undefined) texts.delete(key);
      else texts.set(key, typeof value === 'number' ? (Number.isInteger(value) ? String(value) : value.toFixed(2)) : String(value));
      textDirty = true;
    },
    time(name, fn) {
      if (!enabled) return fn();
      const t0 = performance.now();
      fn();
      const ms = performance.now() - t0;
      const prev = timers.get(name);
      const ema = prev === undefined ? ms : prev + (ms - prev) * 0.1;
      timers.set(name, ema);
      api.text('t.' + name, ema.toFixed(2) + ' ms');
    },
    update(dt) {
      // lines
      if (enabled && (segCount > 0 || lineObj)) {
        ensureLineObj();
        if (lineObj) {
          let w = 0;
          for (let i = 0; i < segCount; i++) {
            const o = i * 10;
            const p = i * 6;
            positions[p] = segs[o]; positions[p + 1] = segs[o + 1]; positions[p + 2] = segs[o + 2];
            positions[p + 3] = segs[o + 3]; positions[p + 4] = segs[o + 4]; positions[p + 5] = segs[o + 5];
            colors[p] = colors[p + 3] = segs[o + 6];
            colors[p + 1] = colors[p + 4] = segs[o + 7];
            colors[p + 2] = colors[p + 5] = segs[o + 8];
          }
          const geo = lineObj.geometry;
          geo.attributes.position.needsUpdate = true;
          geo.attributes.color.needsUpdate = true;
          geo.setDrawRange(0, segCount * 2);
          // expire: keep segments whose ttl has not run out (drawn this frame regardless)
          for (let i = 0; i < segCount; i++) {
            const o = i * 10;
            const ttl = segs[o + 9] - dt;
            if (ttl > 0) {
              if (w !== i) segs.copyWithin(w * 10, o, o + 10);
              segs[w * 10 + 9] = ttl;
              w++;
            }
          }
          segCount = w;
        }
      } else {
        segCount = 0;
        if (lineObj) lineObj.geometry.setDrawRange(0, 0);
      }

      // physics wireframe
      if (enabled && api.physics && ctx.physics && ctx.scene) {
        const buf = ctx.physics.debugLines();
        if (buf) {
          if (!physObj) {
            const geo = new BufferGeometry();
            const mat = new LineBasicMaterial({ vertexColors: true, depthTest: true, transparent: true, opacity: 0.9, fog: false, toneMapped: false });
            physObj = new LineSegments(geo, mat);
            physObj.frustumCulled = false;
            physObj.renderOrder = 9980;
            physObj.name = 'debug.physics';
            ctx.scene.add(physObj);
          }
          const n = Math.min(buf.vertices.length, PHYS_MAX_VERTS * 3);
          const geo = physObj.geometry;
          geo.setAttribute('position', new Float32BufferAttribute(buf.vertices.subarray(0, n), 3));
          geo.setAttribute('color', new Float32BufferAttribute(buf.colors.subarray(0, (n / 3) * 4), 4));
          physObj.visible = true;
        }
      } else if (physObj) {
        physObj.visible = false;
      }

      // overlay
      if (showOverlay() && hasDom) {
        textAcc += dt;
        if (textDirty && textAcc >= 1 / TEXT_HZ) {
          textAcc = 0;
          textDirty = false;
          ensureOverlay();
          let s = '';
          for (const [k, v] of texts) s += (s ? '\n' : '') + k + ': ' + v;
          overlay.textContent = s;
          overlay.style.display = s ? 'block' : 'none';
        }
      }
    },
  };
  return api;
}

/**
 * Create the lil-gui panel (only called with `?debug=1`).
 * @param {any} ctx @returns {Promise<any|null>}
 */
export async function createDebugGui(ctx) {
  if (typeof document === 'undefined') return null;
  try {
    const mod = await import('three/addons/libs/lil-gui.module.min.js');
    const GUI = mod.GUI || mod.default;
    const gui = new GUI({ title: 'BYEOLPO debug', width: 280 });
    gui.domElement.style.zIndex = '9500';
    const core = gui.addFolder('core');
    core.add(ctx.time, 'scale', 0, 2, 0.05).name('time scale');
    core.add(ctx.debug, 'physics').name('physics wireframe');
    core.add({ tier: ctx.quality.tier }, 'tier', ['low', 'medium', 'high', 'ultra']).name('quality').onChange((v) => ctx.setQuality(v));
    core.close();
    return gui;
  } catch (e) {
    console.warn('[debug] lil-gui unavailable', e);
    return null;
  }
}

export default createDebug;
