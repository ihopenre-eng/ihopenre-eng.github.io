// 별포 BYEOLPO — render/gfx.js (WP-A)
// 실제 렌더 파이프라인. 공개 API는 스텁(_stubs/gfx.js)과 같고, HDR 포스트 체인을 더한다:
//   씬 → HalfFloat RT(MSAA 티어별) → 블룸(HDR 임계) → 그레이드(색수차·스플릿 톤·비네트, 선형)
//   → 출력(AgX 톤매핑 + 노출 + sRGB) → SMAA/FXAA → 그레인·피격 플래시.
// 룩은 showcase/yetgol.js 에서 검증한 값을 옮겼다.
// Headless(ctx.headless): 씬·카메라만 만들고 렌더러는 없다.

import {
  Scene, PerspectiveCamera, WebGLRenderer, WebGLRenderTarget, Vector2, Vector3, Color,
  SRGBColorSpace, AgXToneMapping, HalfFloatType,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, uVignette: { value: 0.25 }, uCA: { value: 0.0015 }, uSat: { value: 1 }, uContrast: { value: 1 },
    uLift: { value: new Vector3() }, uGamma: { value: new Vector3(1, 1, 1) }, uGain: { value: new Vector3(1, 1, 1) },
    uTemp: { value: 0 }, uSpeed: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uVignette, uCA, uSat, uContrast, uTemp, uSpeed;
    uniform vec3 uLift, uGamma, uGain; varying vec2 vUv;
    void main(){
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      vec2 off = d * r2 * uCA * 8.0;
      vec3 c = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      if (uSpeed > 0.001) {
        vec3 acc = c; for (int i = 1; i < 6; i++) acc += texture2D(tDiffuse, vUv - d * uSpeed * 0.04 * float(i)).rgb;
        c = mix(c, acc / 6.0, smoothstep(0.02, 0.2, r2));
      }
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c += vec3(-0.0015, 0.0012, 0.0025) * (1.0 - smoothstep(0.0, 0.08, l));
      c *= mix(vec3(1.0), vec3(1.04, 1.0, 0.95), smoothstep(0.2, 2.0, l));
      c *= vec3(1.0 + uTemp * 0.08, 1.0, 1.0 - uTemp * 0.08);
      c = max(c * uGain + uLift * 0.05, 0.0);
      c = pow(c, 1.0 / max(uGamma, vec3(0.01)));
      l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      c = max((c - 0.18) * uContrast + 0.18, 0.0);
      c *= 1.0 - smoothstep(0.12, 0.62, r2 * 1.35) * uVignette * 2.2;
      gl_FragColor = vec4(c, 1.0);
    }`,
};
const GRAIN_SHADER = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAmount: { value: 0.035 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform float uTime, uAmount; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 17.0) * 43758.5453); }
    void main(){ vec4 c = texture2D(tDiffuse, vUv); float n = h(gl_FragCoord.xy) - 0.5;
      c.rgb += n * uAmount * (1.0 - c.rgb * 0.6); gl_FragColor = c; }`,
};

const NEAR = 0.25;
const FAR = 9000;
const DEFAULT_FOV = 62;
/** where the camera sits until a camera system takes over: a raised view across the test yard */
const DEFAULT_EYE = [12, 6, 16];
const DEFAULT_TARGET = [60, 0.5, 46];
const CLEAR_COLOR = 0x0b1220;
/** how fast fx values follow a setGrade target (1/s) */
const GRADE_RATE = 3;
const EXPOSURE_RATE = 2.5;
const STATS_EMA = 0.1;
const LETTERBOX_MAX = 0.12; // share of the screen height per bar at letterbox = 1

const FX_DEFAULTS = Object.freeze({
  exposure: 1, bloomStrength: 0.38, bloomRadius: 0.45, bloomThreshold: 1.25, aoIntensity: 0.6, aoRadius: 1.2,
  dofEnabled: false, dofFocus: 10, dofAperture: 0.02, vignette: 0.25, grain: 0.035, chromaticAberration: 0.0015,
  saturation: 1, contrast: 1, temperature: 0, tint: 0, lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1],
  speedBlur: 0, damageFlash: 0, wetLens: 0, fade: 0, letterbox: 0,
});

export default function create(ctx) {
  const headless = !!ctx.headless;
  /** @type {WebGLRenderer|null} */
  let renderer = null;
  /** @type {Scene} */
  let scene;
  /** @type {PerspectiveCamera} */
  let camera;
  let overlay = null;
  let fadeEl = null;
  let flashEl = null;
  let barTop = null;
  let barBottom = null;
  let shownFade = -1;
  let shownFlash = -1;
  let shownBars = -1;
  let lastRender = 0;
  let exposureNow = FX_DEFAULTS.exposure;

  const fx = { ...FX_DEFAULTS, lift: [...FX_DEFAULTS.lift], gamma: [...FX_DEFAULTS.gamma], gain: [...FX_DEFAULTS.gain] };
  /** setGrade targets: `override` wins over `base`, anything else is left alone */
  const grade = { base: /** @type {Record<string, any>} */ ({}), override: /** @type {Record<string, any>|null} */ (null) };
  /** keys a grade layer has ever driven: they return to the defaults when the layer lets go */
  const graded = new Set();
  const stats = { fps: 0, frameMs: 0, drawCalls: 0, triangles: 0, programs: 0, textures: 0, geometries: 0, renderScale: 1 };
  const tmp = new Vector3();
  const tmp2 = new Vector3();

  const userScale = () => {
    const s = Number(ctx.settings.get('graphics.renderScale', 1));
    return s > 0 ? Math.min(1, Math.max(0.5, s)) : 1;
  };

  let composer = null, bloom = null, gradePass = null, grainPass = null, builtFor = '';
  /** 티어 값으로 패스 구성을 (다시) 만든다. 바뀐 것이 없으면 그대로 둔다. */
  function buildComposer() {
    if (!renderer) return;
    const q = ctx.quality;
    const key = [q.msaa, q.bloom, q.aa].join('|');
    if (key === builtFor && composer) return;
    if (composer) composer.dispose();
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: q.msaa | 0 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloom = q.bloom > 0 ? new UnrealBloomPass(new Vector2(256, 256), fx.bloomStrength, fx.bloomRadius, fx.bloomThreshold) : null;
    if (bloom) composer.addPass(bloom);
    gradePass = new ShaderPass(GRADE_SHADER);
    composer.addPass(gradePass);
    composer.addPass(new OutputPass());
    composer.addPass(q.aa === 'smaa' ? new SMAAPass() : new FXAAPass());
    grainPass = new ShaderPass(GRAIN_SHADER);
    composer.addPass(grainPass);
    gfx.composer = composer;
    builtFor = key;
  }

  function applySize() {
    const v = ctx.viewport;
    gfx.renderScale = ctx.quality.renderScale * userScale();
    stats.renderScale = gfx.renderScale;
    camera.aspect = v.width / Math.max(1, v.height);
    camera.updateProjectionMatrix();
    if (!renderer) return;
    renderer.setPixelRatio(Math.max(0.25, v.dpr * gfx.renderScale));
    renderer.setSize(v.width, v.height, false);
    buildComposer();
    if (composer) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(v.width, v.height);
    }
    const u = ctx.uniforms.uViewport.value;
    const w = renderer.domElement.width;
    const h = renderer.domElement.height;
    u.set(w, h, 1 / Math.max(1, w), 1 / Math.max(1, h));
  }

  function ensureOverlay() {
    if (overlay || typeof document === 'undefined') return;
    overlay = document.createElement('div');
    overlay.id = 'bp-gfx-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;overflow:hidden';
    const mk = (css) => {
      const d = document.createElement('div');
      d.style.cssText = 'position:absolute;left:0;right:0;' + css;
      overlay.appendChild(d);
      return d;
    };
    flashEl = mk('top:0;bottom:0;opacity:0;background:radial-gradient(ellipse at center,rgba(255,90,79,0) 45%,rgba(255,90,79,.85) 100%)');
    barTop = mk('top:0;height:0;background:#000');
    barBottom = mk('bottom:0;height:0;background:#000');
    fadeEl = mk('top:0;bottom:0;opacity:0;background:#000');
    const parent = ctx.canvas && ctx.canvas.parentNode ? ctx.canvas.parentNode : document.body;
    parent.insertBefore(overlay, ctx.canvas ? ctx.canvas.nextSibling : null);
  }

  function updateOverlay() {
    const fade = fx.fade > 0 ? Math.min(1, fx.fade) : 0;
    const flash = fx.damageFlash > 0 ? Math.min(1, fx.damageFlash) : 0;
    const bars = fx.letterbox > 0 ? Math.min(1, fx.letterbox) : 0;
    if (fade === shownFade && flash === shownFlash && bars === shownBars) return;
    if (!overlay) {
      if (fade === 0 && flash === 0 && bars === 0) return;
      ensureOverlay();
      if (!overlay) return;
    }
    if (fade !== shownFade) fadeEl.style.opacity = String(fade);
    if (flash !== shownFlash) flashEl.style.opacity = String(flash);
    if (bars !== shownBars) barTop.style.height = barBottom.style.height = (bars * LETTERBOX_MAX * 100).toFixed(2) + '%';
    shownFade = fade;
    shownFlash = flash;
    shownBars = bars;
  }

  /** Move the graded fx fields toward their targets. */
  function blendGrade(realDt) {
    if (graded.size === 0) return;
    const k = 1 - Math.exp(-GRADE_RATE * realDt);
    for (const key of graded) {
      const o = grade.override;
      const target = o && key in o ? o[key] : key in grade.base ? grade.base[key] : FX_DEFAULTS[key];
      const cur = fx[key];
      if (Array.isArray(cur)) {
        for (let i = 0; i < cur.length; i++) cur[i] += ((Array.isArray(target) ? target[i] : target) - cur[i]) * k;
      } else if (typeof cur === 'number' && typeof target === 'number') {
        fx[key] = Math.abs(target - cur) < 1e-4 ? target : cur + (target - cur) * k;
      } else {
        fx[key] = target;
      }
    }
  }

  const gfx = {
    name: 'gfx',
    /** @type {WebGLRenderer|null} */
    renderer: null,
    composer: null,
    depthTexture: null,
    renderScale: 1,
    stats,
    fx,
    layers: Object.freeze({ DEFAULT: 0, NO_SHADOW: 1, FX: 2, UI3D: 3 }),

    init() {
      scene = new Scene();
      scene.name = 'scene';
      camera = new PerspectiveCamera(Number(ctx.settings.get('graphics.fov', DEFAULT_FOV)) || DEFAULT_FOV, 16 / 9, NEAR, FAR);
      camera.name = 'camera';
      camera.position.set(DEFAULT_EYE[0], DEFAULT_EYE[1], DEFAULT_EYE[2]);
      camera.lookAt(DEFAULT_TARGET[0], DEFAULT_TARGET[1], DEFAULT_TARGET[2]);
      for (const k of Object.keys(gfx.layers)) camera.layers.enable(gfx.layers[k]);
      camera.updateMatrixWorld(true);
      scene.add(camera);
      ctx.scene = scene;
      ctx.camera = camera;
      ctx.uniforms.uCameraPos.value.copy(camera.position);

      if (!headless) {
        renderer = new WebGLRenderer({ canvas: ctx.canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
        renderer.outputColorSpace = SRGBColorSpace;
        renderer.toneMapping = AgXToneMapping;
        renderer.toneMappingExposure = fx.exposure;
        renderer.setClearColor(new Color(CLEAR_COLOR), 1);
        renderer.info.autoReset = false;
        gfx.renderer = renderer;
        ctx.renderer = renderer;
      }
      applySize();
    },

    onResize() {
      applySize();
    },
    onQuality() {
      applySize();
    },

    /** main.js calls this last in every rendered frame. */
    render() {
      const realDt = ctx.time.realDt;
      blendGrade(realDt);
      // eye adaptation: the applied exposure follows fx.exposure
      const ek = 1 - Math.exp(-EXPOSURE_RATE * realDt);
      exposureNow += (fx.exposure - exposureNow) * ek;
      if (Math.abs(fx.exposure - exposureNow) < 1e-3) exposureNow = fx.exposure;
      ctx.uniforms.uExposure.value = exposureNow;
      camera.getWorldPosition(ctx.uniforms.uCameraPos.value);
      if (!renderer) return;

      updateOverlay();
      renderer.toneMappingExposure = exposureNow;
      renderer.info.reset();
      if (composer) {
        if (bloom) { bloom.strength = fx.bloomStrength; bloom.radius = fx.bloomRadius; bloom.threshold = fx.bloomThreshold; }
        const u = gradePass.uniforms;
        u.uVignette.value = fx.vignette; u.uCA.value = fx.chromaticAberration; u.uSat.value = fx.saturation;
        u.uContrast.value = fx.contrast; u.uTemp.value = fx.temperature; u.uSpeed.value = fx.speedBlur;
        u.uLift.value.fromArray(fx.lift); u.uGamma.value.fromArray(fx.gamma); u.uGain.value.fromArray(fx.gain);
        grainPass.uniforms.uTime.value = (ctx.time.real || 0) % 10;
        grainPass.uniforms.uAmount.value = fx.grain;
        composer.render(realDt);
      } else {
        renderer.render(scene, camera);
      }

      const info = renderer.info;
      stats.drawCalls = info.render.calls;
      stats.triangles = info.render.triangles;
      stats.programs = info.programs ? info.programs.length : 0;
      stats.textures = info.memory.textures;
      stats.geometries = info.memory.geometries;
      const now = performance.now();
      if (lastRender > 0) {
        const ms = now - lastRender;
        if (ms > 0 && ms < 1000) {
          stats.frameMs = stats.frameMs > 0 ? stats.frameMs + (ms - stats.frameMs) * STATS_EMA : ms;
          stats.fps = 1000 / stats.frameMs;
        }
      }
      lastRender = now;
      if (ctx.config.params.fps || ctx.debug.enabled) {
        ctx.debug.text('fps', stats.fps.toFixed(0) + '  ' + stats.frameMs.toFixed(1) + ' ms');
        ctx.debug.text('draw', stats.drawCalls + ' calls  ' + stats.triangles + ' tris');
      }
    },

    /**
     * Blend fx fields toward `partial`. layer 'base' belongs to env; 'override' is for
     * temporary looks (knock-out, cutscenes) and is released with setGrade(null, 'override').
     * @param {Record<string, any>|null} partial @param {'base'|'override'} [layer]
     */
    setGrade(partial, layer = 'base') {
      if (layer !== 'base' && layer !== 'override') throw new Error('gfx.setGrade: layer must be "base" or "override"');
      if (partial === null || partial === undefined) {
        if (layer === 'override') grade.override = null;
        else grade.base = {};
        return;
      }
      const target = layer === 'override' ? (grade.override || (grade.override = {})) : grade.base;
      for (const key of Object.keys(partial)) {
        if (!(key in FX_DEFAULTS)) {
          ctx.debug.warn('gfx', 'setGrade: unknown fx field "' + key + '"');
          continue;
        }
        const v = partial[key];
        target[key] = Array.isArray(v) ? v.slice() : v;
        graded.add(key);
      }
    },

    /**
     * World position → CSS pixel position on the canvas. False when the point is behind the camera
     * or outside the depth range (out is still written).
     * @param {{x:number,y:number,z:number}} v3 @param {{x:number,y:number,z?:number}} out
     */
    worldToScreen(v3, out) {
      tmp.set(v3.x, v3.y, v3.z).project(camera);
      out.x = (tmp.x * 0.5 + 0.5) * ctx.viewport.width;
      out.y = (-tmp.y * 0.5 + 0.5) * ctx.viewport.height;
      if ('z' in out) out.z = tmp.z;
      tmp2.set(v3.x, v3.y, v3.z).applyMatrix4(camera.matrixWorldInverse);
      return tmp2.z < 0 && tmp.z >= -1 && tmp.z <= 1;
    },
    /** CSS pixel position → world-space ray. */
    screenRay(x, y, outOrigin, outDir) {
      const nx = (x / ctx.viewport.width) * 2 - 1;
      const ny = -(y / ctx.viewport.height) * 2 + 1;
      camera.getWorldPosition(tmp);
      tmp2.set(nx, ny, 0.5).unproject(camera).sub(tmp).normalize();
      outOrigin.x = tmp.x;
      outOrigin.y = tmp.y;
      outOrigin.z = tmp.z;
      outDir.x = tmp2.x;
      outDir.y = tmp2.y;
      outDir.z = tmp2.z;
      return outDir;
    },
    /** Photo mode: the current frame as a PNG blob (null without a renderer). */
    capture() {
      if (!renderer) return Promise.resolve(null);
      if (composer) composer.render(0); else renderer.render(scene, camera); // 드로잉 버퍼는 프레임 사이에 보존되지 않는다
      return new Promise((resolve) => renderer.domElement.toBlob((b) => resolve(b), 'image/png'));
    },

    dispose() {
      if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
      overlay = null;
      if (composer) composer.dispose();
      composer = null;
      if (renderer) renderer.dispose();
      if (ctx.renderer === renderer) ctx.renderer = null;
      gfx.renderer = null;
      renderer = null;
    },
  };
  return gfx;
}
