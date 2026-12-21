// 별포 BYEOLPO — core/quality.js
// Quality tiers (`ctx.quality`). The table is GAME_PROMPT §4.1 verbatim: do not add or rename
// fields here; tier-dependent values that are not in that table live in core/config.js.

/**
 * @typedef {'low'|'medium'|'high'|'ultra'} TierName
 *
 * @typedef {Object} Quality
 * @property {TierName} tier          name of the active tier
 * @property {number} renderScale     maximum render scale (dynamic resolution moves between 0.5× and 1× of this)
 * @property {number} dprCap          devicePixelRatio cap
 * @property {boolean} dynamicRes
 * @property {number} targetFps
 * @property {number} msaa            MSAA samples for the HDR target (0 = off)
 * @property {'fxaa'|'smaa'} aa
 * @property {number} shadowCascades
 * @property {number} shadowMapSize
 * @property {number} shadowDistance  metres
 * @property {0|1|2} ao               0 off / 1 low / 2 high
 * @property {0|1|2} bloom            0 off / 1 light / 2 full
 * @property {boolean} dof
 * @property {boolean} motionBlur
 * @property {number} envMapSize
 * @property {number} envUpdateSec
 * @property {number} anisotropy
 * @property {number} tileNear        level-0 radius (m)
 * @property {number} tileMid         level-1 radius (m)
 * @property {boolean} interiorMapping
 * @property {number} maxPointLights
 * @property {number} maxSpotLights
 * @property {number} traffic         active AI vehicles
 * @property {number} parked          parked-vehicle density multiplier
 * @property {number} peds
 * @property {number} particles       particle budget multiplier
 * @property {number} rainDrops
 * @property {'2d'|'vol'} clouds
 * @property {'streak'|'planar'} wetReflections
 * @property {number} vegetation      vegetation density multiplier
 * @property {number} textureScale
 * @property {number} skinnedLodDist  metres
 * @property {number} dynamicPropsMax
 */

export const TIER_NAMES = /** @type {TierName[]} */ (['low', 'medium', 'high', 'ultra']);

const T = (low, medium, high, ultra) => ({ low, medium, high, ultra });

// One row per field, columns low / medium / high / ultra (GAME_PROMPT §4.1).
const TABLE = {
  renderScale: T(0.7, 0.85, 1.0, 1.0),
  dprCap: T(1.0, 1.5, 1.5, 2.0),
  dynamicRes: T(true, true, true, false),
  targetFps: T(30, 45, 60, 60),
  msaa: T(0, 0, 4, 4),
  aa: T('fxaa', 'fxaa', 'smaa', 'smaa'),
  shadowCascades: T(1, 2, 3, 4),
  shadowMapSize: T(1024, 1536, 2048, 2048),
  shadowDistance: T(70, 130, 220, 320),
  ao: T(0, 0, 1, 2),
  bloom: T(1, 1, 2, 2),
  dof: T(false, false, false, true),
  motionBlur: T(false, false, true, true),
  envMapSize: T(64, 128, 256, 256),
  envUpdateSec: T(8, 4, 2, 1),
  anisotropy: T(2, 4, 8, 16),
  tileNear: T(160, 220, 300, 380),
  tileMid: T(420, 650, 900, 1200),
  interiorMapping: T(false, true, true, true),
  maxPointLights: T(0, 2, 6, 10),
  maxSpotLights: T(1, 2, 2, 4),
  traffic: T(8, 12, 20, 28),
  parked: T(0.3, 0.5, 0.8, 1.0),
  peds: T(8, 14, 26, 40),
  particles: T(0.4, 0.6, 1.0, 1.5),
  rainDrops: T(1500, 3000, 8000, 14000),
  clouds: T('2d', '2d', 'vol', 'vol'),
  wetReflections: T('streak', 'streak', 'streak', 'planar'),
  vegetation: T(0.4, 0.6, 1.0, 1.2),
  textureScale: T(0.5, 0.75, 1.0, 1.0),
  skinnedLodDist: T(12, 18, 30, 45),
  dynamicPropsMax: T(20, 40, 80, 120),
};

export const QUALITY_FIELDS = Object.freeze(Object.keys(TABLE));

/**
 * Values of one tier as a fresh object.
 * @param {TierName} tier
 * @returns {Quality}
 */
export function tierValues(tier) {
  if (!TIER_NAMES.includes(tier)) throw new Error('quality: unknown tier "' + tier + '"');
  /** @type {any} */
  const q = { tier };
  for (const k of QUALITY_FIELDS) q[k] = TABLE[k][tier];
  return q;
}

/** @type {Readonly<Record<TierName, Readonly<Quality>>>} */
export const TIERS = Object.freeze({
  low: Object.freeze(tierValues('low')),
  medium: Object.freeze(tierValues('medium')),
  high: Object.freeze(tierValues('high')),
  ultra: Object.freeze(tierValues('ultra')),
});

/**
 * Copy a tier into an existing quality object (keeps its identity so cached references stay live).
 * @param {Quality} target @param {TierName} tier @returns {Quality}
 */
export function applyTier(target, tier) {
  return Object.assign(target, tierValues(tier));
}

// ---- auto detection -------------------------------------------------------------------------

const BENCH_SIZE = 256;
const BENCH_DRAWS = 24;
// ms for the micro benchmark below → tier. Tuned so integrated GPUs land on medium/high.
const BENCH_ULTRA_MS = 9;
const BENCH_HIGH_MS = 26;

const BENCH_FS = `#version 300 es
precision highp float;
out vec4 o;
uniform float uK;
void main() {
  vec2 p = gl_FragCoord.xy * 0.02 + uK;
  float a = 0.0;
  for (int i = 0; i < 48; i++) { p = vec2(sin(p.x * 1.7 + p.y) + p.y * 0.5, cos(p.y * 1.3 - p.x) + p.x * 0.5); a += length(p) * 0.01; }
  o = vec4(fract(a), 0.0, 0.0, 1.0);
}`;
const BENCH_VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

/**
 * @typedef {Object} DetectResult
 * @property {TierName} tier
 * @property {string} reason     human readable explanation (shown in the debug overlay)
 * @property {string} renderer   unmasked GL renderer string ('' if unavailable)
 * @property {number|null} benchMs
 * @property {boolean} software  true for SwiftShader / llvmpipe style software rasterisers
 * @property {boolean} webgl2
 */

/**
 * Pick a tier for this device: touch + mobile UA → low/medium; desktop → a ~20 ms GPU micro
 * benchmark on a throwaway context → medium/high/ultra; software renderers → low.
 * @param {{touchDevice?: boolean}} [hints]
 * @returns {DetectResult}
 */
export function detectTier(hints = {}) {
  /** @type {DetectResult} */
  const res = { tier: 'medium', reason: 'default', renderer: '', benchMs: null, software: false, webgl2: false };
  if (typeof document === 'undefined') {
    res.reason = 'headless';
    return res;
  }
  let gl = null;
  let canvas = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = BENCH_SIZE;
    gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  } catch (e) {
    gl = null;
  }
  if (!gl) {
    res.tier = 'low';
    res.reason = 'no webgl2';
    return res;
  }
  res.webgl2 = true;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    res.renderer = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
  } catch (e) { /* renderer string is optional */ }
  res.software = /swiftshader|llvmpipe|software|softpipe|basic render/i.test(res.renderer);

  const nav = navigator;
  const mem = /** @type {any} */ (nav).deviceMemory || 4;
  const cores = nav.hardwareConcurrency || 4;

  if (res.software) {
    res.tier = 'low';
    res.reason = 'software renderer';
  } else if (hints.touchDevice) {
    const strong = mem >= 6 && cores >= 6;
    res.tier = strong ? 'medium' : 'low';
    res.reason = 'mobile (' + mem + ' GB, ' + cores + ' cores)';
  } else {
    try {
      const mk = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, mk(gl.VERTEX_SHADER, BENCH_VS));
      gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, BENCH_FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('bench link failed');
      gl.useProgram(prog);
      const uK = gl.getUniformLocation(prog, 'uK');
      const px = new Uint8Array(4);
      const run = (n) => {
        for (let i = 0; i < n; i++) {
          gl.uniform1f(uK, i * 0.37);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // forces the queue to finish
      };
      run(2); // warm up (shader translation, first-use costs)
      const t0 = performance.now();
      run(BENCH_DRAWS);
      const ms = performance.now() - t0;
      res.benchMs = ms;
      res.tier = ms <= BENCH_ULTRA_MS ? 'ultra' : ms <= BENCH_HIGH_MS ? 'high' : 'medium';
      // Integrated graphics rarely hold ultra even when a tiny benchmark says so (Apple silicon and AMD APUs
      // included: their renderer strings are "Apple M…/Apple GPU" and "AMD Radeon(TM) Graphics"/"Vega").
      if (res.tier === 'ultra' && /intel|uhd|iris|mali|adreno|powervr|apple|radeon\(tm\) graphics|vega/i.test(res.renderer) && !/\barc\b/i.test(res.renderer)) res.tier = 'high';
      if (mem <= 2 || cores <= 2) res.tier = 'medium';
      res.reason = 'bench ' + ms.toFixed(1) + ' ms';
    } catch (e) {
      res.tier = 'medium';
      res.reason = 'bench failed';
    }
  }
  try {
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch (e) { /* best effort cleanup */ }
  return res;
}

export default TIERS;
