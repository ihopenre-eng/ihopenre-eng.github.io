// 별포 BYEOLPO — core/texgen.js
// Procedural textures (`ctx.texgen`, GAME_PROMPT §7.7).
//   - bake():             run a fragment shader once into a render target (tiling material maps)
//   - normalFromHeight(): tangent-space normal map from a height texture
//   - canvas():           2D canvas drawing → texture (lettering, signs, road paint)
// Colour-space rule for bake(): return LINEAR colour from `bake()`. With colorSpace 'srgb' the
// target is SRGB8_ALPHA8, so the GPU encodes on write and decodes on sampling (more precision
// in the darks); data maps (normal/roughness/height/masks) must use colorSpace 'linear'.

import {
  WebGLRenderTarget, ShaderMaterial, Mesh, BufferGeometry, Float32BufferAttribute, Scene, OrthographicCamera,
  CanvasTexture, DataTexture, Vector2, RepeatWrapping, ClampToEdgeWrapping, MirroredRepeatWrapping,
  LinearFilter, LinearMipmapLinearFilter, UnsignedByteType, HalfFloatType, RGBAFormat,
  SRGBColorSpace, LinearSRGBColorSpace, NoColorSpace, NoBlending,
} from 'three';
import { NOISE_GLSL, COMMON_GLSL, FULLSCREEN_VERTEX } from './shaderlib.js';

const MIN_SIZE = 16;
const MAX_SIZE = 4096;

const WRAPS = { repeat: RepeatWrapping, clamp: ClampToEdgeWrapping, mirror: MirroredRepeatWrapping };

const BAKE_HEADER = /* glsl */ `
precision highp float;
precision highp int;
varying vec2 vUv;
uniform vec2 uSize;      // target size in px
uniform vec2 uTexel;     // 1 / uSize
`;

const BAKE_MAIN = /* glsl */ `
void main() {
	gl_FragColor = bake( vUv );
}
`;

const NORMAL_FRAGMENT = /* glsl */ `
uniform sampler2D tHeight;
uniform vec2 uSrcTexel;
uniform float uStrength;
vec4 bake( vec2 uv ) {
	// Sobel on the red channel; sampling follows the source texture's wrap mode.
	float tl = texture2D( tHeight, uv + uSrcTexel * vec2( - 1.0,  1.0 ) ).r;
	float t  = texture2D( tHeight, uv + uSrcTexel * vec2(   0.0,  1.0 ) ).r;
	float tr = texture2D( tHeight, uv + uSrcTexel * vec2(   1.0,  1.0 ) ).r;
	float l  = texture2D( tHeight, uv + uSrcTexel * vec2( - 1.0,  0.0 ) ).r;
	float r  = texture2D( tHeight, uv + uSrcTexel * vec2(   1.0,  0.0 ) ).r;
	float bl = texture2D( tHeight, uv + uSrcTexel * vec2( - 1.0, - 1.0 ) ).r;
	float b  = texture2D( tHeight, uv + uSrcTexel * vec2(   0.0, - 1.0 ) ).r;
	float br = texture2D( tHeight, uv + uSrcTexel * vec2(   1.0, - 1.0 ) ).r;
	float dx = ( tr + 2.0 * r + br ) - ( tl + 2.0 * l + bl );
	float dy = ( tl + 2.0 * t + tr ) - ( bl + 2.0 * b + br );
	vec3 n = normalize( vec3( - dx * uStrength, - dy * uStrength, 1.0 ) );
	return vec4( n * 0.5 + 0.5, 1.0 );
}
`;

/**
 * @typedef {Object} BakeOptions
 * @property {number|[number, number]} [size=512]   square size or [width, height] (clamped to 16..4096)
 * @property {string} fragment      GLSL. Either the BODY of `vec4 bake(vec2 uv)` (statements ending
 *           in `return ...;`) or a full source that defines `vec4 bake(vec2 uv)` plus helpers.
 *           Available: `uv` in 0..1, `uniform vec2 uSize, uTexel`, the whole `texgen.glsl.noise`
 *           library (bpHash12, bpValueP, bpFbmP, bpVoronoiP ... — use the *P variants with an
 *           integer period for tileable results) and `texgen.glsl.common`.
 * @property {Record<string, {value: any}>} [uniforms]
 * @property {'ubyte'|'half'} [type='ubyte']
 * @property {'srgb'|'linear'} [colorSpace='srgb']
 * @property {'repeat'|'clamp'|'mirror'} [wrap='repeat']
 * @property {boolean} [mipmaps=true]
 * @property {number} [anisotropy]   default: ctx.quality.anisotropy (clamped to the GPU limit)
 * @property {string} [name]
 *
 * @typedef {Object} TexGen
 * @property {(opts: BakeOptions) => import('three').Texture} bake
 *           Synchronous GPU bake (a few ms). The returned texture owns its render target:
 *           `texture.dispose()` frees it. Re-baked automatically after a WebGL context restore.
 * @property {(heightTex: import('three').Texture, opts?: {strength?: number, size?: number|[number, number], wrap?: 'repeat'|'clamp'|'mirror', mipmaps?: boolean, anisotropy?: number, name?: string}) => import('three').Texture} normalFromHeight
 *           Tangent-space normal map (linear) from the red channel of `heightTex`.
 * @property {(w: number, h: number, draw: (ctx2d: CanvasRenderingContext2D, w: number, h: number) => void,
 *             opts?: {colorSpace?: 'srgb'|'linear', mipmaps?: boolean, wrap?: 'repeat'|'clamp'|'mirror', anisotropy?: number, name?: string, flipY?: boolean}) => import('three').CanvasTexture} canvas
 *           Draw with the 2D canvas API. Await `ctx.assets.font(family)` before drawing text.
 * @property {{noise: string, common: string, fullscreenVertex: string}} glsl   GLSL source strings
 * @property {(size: number) => number} scale    size × quality.textureScale, rounded to a power of two (≥ 16)
 * @property {number} baked                      number of live baked textures (leak checks)
 * @property {() => void} rebakeAll              re-run every live bake (context restore)
 */

/**
 * @param {{renderer?: import('three').WebGLRenderer|null, quality?: {textureScale: number, anisotropy: number}, canvas?: HTMLCanvasElement|null, headless?: boolean}} ctx
 *        the game context (renderer is read lazily: gfx creates it during its init). With
 *        `ctx.headless` every call returns a neutral 1×1 placeholder texture.
 * @returns {TexGen}
 */
export function createTexGen(ctx) {
  let scene = null;
  let camera = null;
  let mesh = null;
  /** @type {Set<{rt: any, make: () => ShaderMaterial}>} */
  const live = new Set();
  const prevViewport = new Vector2();

  function ensureRig() {
    if (scene) return;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    mesh = new Mesh(geo, undefined);
    mesh.frustumCulled = false;
    scene = new Scene();
    scene.add(mesh);
    camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  function dims(size) {
    const w = Array.isArray(size) ? size[0] : size;
    const h = Array.isArray(size) ? size[1] : size;
    const c = (v) => Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(v || 512)));
    return [c(w), c(h)];
  }

  function anisoFor(v) {
    const r = ctx.renderer;
    const want = v !== undefined ? v : (ctx.quality ? ctx.quality.anisotropy : 1);
    const max = r && r.capabilities ? r.capabilities.getMaxAnisotropy() : 1;
    return Math.max(1, Math.min(want, max));
  }

  function fragmentSource(fragment) {
    const full = /vec4\s+bake\s*\(/.test(fragment);
    return BAKE_HEADER + COMMON_GLSL + NOISE_GLSL + (full ? fragment : 'vec4 bake( vec2 uv ) {\n' + fragment + '\n}') + BAKE_MAIN;
  }

  function renderInto(rt, material) {
    const renderer = ctx.renderer;
    ensureRig();
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr ? renderer.xr.enabled : false;
    if (renderer.xr) renderer.xr.enabled = false;
    renderer.autoClear = true;
    mesh.material = material;
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(prevTarget); // also triggers mip generation for rt
    renderer.autoClear = prevAutoClear;
    if (renderer.xr) renderer.xr.enabled = prevXr;
    mesh.material = undefined;
  }

  function placeholder(name) {
    // Headless / no renderer: a neutral 1×1 texture keeps callers working.
    const tex = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, RGBAFormat, UnsignedByteType);
    tex.name = name || 'texgen.placeholder';
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * @param {BakeOptions} opts
   * @param {() => Record<string, {value:any}>} uniformsFn
   */
  function bakeInternal(opts, uniformsFn) {
    if (!opts || typeof opts.fragment !== 'string') throw new TypeError('texgen.bake: `fragment` (GLSL string) is required');
    if (!ctx.renderer) {
      if (ctx.headless || typeof document === 'undefined') return placeholder(opts.name);
      throw new Error('texgen.bake: no renderer yet (gfx must init first; bake in your init(), not at module load)');
    }
    const [w, h] = dims(opts.size === undefined ? 512 : opts.size);
    const half = opts.type === 'half';
    const srgb = !half && (opts.colorSpace === undefined || opts.colorSpace === 'srgb');
    const mip = opts.mipmaps !== false;
    const wrap = WRAPS[opts.wrap || 'repeat'] || RepeatWrapping;
    const rt = new WebGLRenderTarget(w, h, {
      type: half ? HalfFloatType : UnsignedByteType,
      format: RGBAFormat,
      colorSpace: srgb ? SRGBColorSpace : LinearSRGBColorSpace,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: mip,
      minFilter: mip ? LinearMipmapLinearFilter : LinearFilter,
      magFilter: LinearFilter,
      wrapS: wrap,
      wrapT: wrap,
      anisotropy: anisoFor(opts.anisotropy),
    });
    const tex = rt.texture;
    tex.name = opts.name || 'texgen.bake';
    const source = fragmentSource(opts.fragment);
    const make = () => new ShaderMaterial({
      uniforms: Object.assign({ uSize: { value: new Vector2(w, h) }, uTexel: { value: new Vector2(1 / w, 1 / h) } }, uniformsFn()),
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: source,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      toneMapped: false,
      fog: false,
    });
    const material = make();
    renderInto(rt, material);
    material.dispose();
    const entry = { rt, make };
    live.add(entry);
    // The texture belongs to the target; make the natural call free both.
    tex.userData.renderTarget = rt;
    tex.dispose = () => {
      live.delete(entry);
      rt.dispose();
    };
    return tex;
  }

  /** @type {TexGen} */
  const api = {
    glsl: { noise: NOISE_GLSL, common: COMMON_GLSL, fullscreenVertex: FULLSCREEN_VERTEX },
    get baked() {
      return live.size;
    },
    bake(opts) {
      const u = opts.uniforms || {};
      return bakeInternal(opts, () => u);
    },
    normalFromHeight(heightTex, opts = {}) {
      if (!heightTex) throw new TypeError('texgen.normalFromHeight: height texture required');
      const img = heightTex.image || {};
      const sw = img.width || 512;
      const sh = img.height || 512;
      const size = opts.size !== undefined ? opts.size : [sw, sh];
      const wrap = opts.wrap || (heightTex.wrapS === RepeatWrapping ? 'repeat' : heightTex.wrapS === MirroredRepeatWrapping ? 'mirror' : 'clamp');
      const strength = opts.strength === undefined ? 1 : opts.strength;
      return bakeInternal(
        { size, fragment: NORMAL_FRAGMENT, colorSpace: 'linear', wrap, mipmaps: opts.mipmaps, anisotropy: opts.anisotropy, name: opts.name || 'texgen.normal' },
        () => ({ tHeight: { value: heightTex }, uSrcTexel: { value: new Vector2(1 / sw, 1 / sh) }, uStrength: { value: strength } }),
      );
    },
    canvas(w, h, draw, opts = {}) {
      if (ctx.headless || typeof document === 'undefined') return /** @type {any} */ (placeholder(opts.name));
      const cw = Math.max(1, Math.min(MAX_SIZE, Math.round(w)));
      const ch = Math.max(1, Math.min(MAX_SIZE, Math.round(h)));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const c2d = canvas.getContext('2d');
      if (draw) draw(c2d, cw, ch);
      const tex = new CanvasTexture(canvas);
      const mip = opts.mipmaps !== false;
      const wrap = WRAPS[opts.wrap || 'clamp'] || ClampToEdgeWrapping;
      tex.colorSpace = opts.colorSpace === 'linear' ? NoColorSpace : SRGBColorSpace;
      tex.generateMipmaps = mip;
      tex.minFilter = mip ? LinearMipmapLinearFilter : LinearFilter;
      tex.magFilter = LinearFilter;
      tex.wrapS = tex.wrapT = wrap;
      tex.anisotropy = anisoFor(opts.anisotropy);
      if (opts.flipY !== undefined) tex.flipY = opts.flipY;
      tex.name = opts.name || 'texgen.canvas';
      tex.needsUpdate = true;
      return tex;
    },
    scale(size) {
      const s = ctx.quality ? ctx.quality.textureScale : 1;
      const v = Math.pow(2, Math.round(Math.log2(Math.max(1, size * s))));
      return Math.max(MIN_SIZE, Math.min(MAX_SIZE, v));
    },
    rebakeAll() {
      if (!ctx.renderer) return;
      for (const entry of live) {
        const m = entry.make();
        renderInto(entry.rt, m);
        m.dispose();
      }
    },
  };

  // After a context restore the render targets exist again but are empty.
  if (ctx.canvas && typeof ctx.canvas.addEventListener === 'function') {
    ctx.canvas.addEventListener('webglcontextrestored', () => {
      // Let three rebuild its state first.
      setTimeout(() => {
        try {
          api.rebakeAll();
        } catch (e) {
          console.warn('[texgen] re-bake after context restore failed', e);
        }
      }, 0);
    });
  }

  return api;
}

export default createTexGen;
