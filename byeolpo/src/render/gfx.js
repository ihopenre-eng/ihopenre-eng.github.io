// 별포 BYEOLPO — render/gfx.js (WP-A)
// 실제 렌더 파이프라인. 공개 API는 스텁(_stubs/gfx.js)과 같고, HDR 포스트 체인을 더한다:
//   씬 → HalfFloat RT(MSAA 티어별) → 블룸(HDR 임계)
//   → 최종 패스 1개(그레이드: 색수차·스플릿 톤·비네트(선형) + AgX 톤매핑·노출 + sRGB)
//   → SMAA + 그레인(high·ultra) / FXAA 안에서 그레인(low·medium). 피격 플래시·페이드는 DOM 오버레이.
// 룩은 showcase/yetgol.js 에서 검증한 값을 옮겼다.
// Headless(ctx.headless): 씬·카메라만 만들고 렌더러는 없다.
//
// 동적 해상도(§4.1): quality.dynamicRes 일 때 프레임 간격 EMA 로 renderScale 을 티어 최대값의 [0.5×, 1×]에서
// 0.05 단위로 조정한다(0.5 s 에 한 번 이하). 목표 프레임 시간을 넘으면 낮추고, 목표 안에 충분히 머물면 한 단계씩
// 올려 본다(올린 직후 다시 넘치면 다음 시도까지 더 오래 기다린다). CPU 틱(main.perf.tickMs)이 프레임 간격의 대부분을
// 차지하면(CPU 병목) 낮추지 않는다. 긴 간격 한두 번(탭 전환·GC·로딩)은 무시하고, 3번 연속이면 실제 프레임 시간으로 센다.
// 티어를 바꾸면 합성기를 다시 만들 때 이전 패스(블룸 밉·SMAA 타깃과 조회 텍스처·재질)를 함께 해제한다.
// ?test=1 · 수동 모드(__bp.setManual) · ?scale= 에서는 꺼지고 1×로 고정된다(결정적 스크린샷).
//
// 레이어(gfx.layers): 주 카메라는 SHADOW_ONLY 를 뺀 전부를 본다. env 의 그림자 카메라는 NO_SHADOW 를 뺀 전부,
// ground 의 반사 카메라는 주 카메라 − NO_REFLECT. 다른 카메라로 씬을 그리는 시스템은 필요한 레이어를 직접 켠다.

import {
  Scene, PerspectiveCamera, WebGLRenderer, WebGLRenderTarget, Vector2, Vector3, Color,
  SRGBColorSpace, AgXToneMapping, HalfFloatType, RawShaderMaterial, UniformsUtils, ColorManagement, SRGBTransfer,
  LinearToneMapping, ReinhardToneMapping, CineonToneMapping, ACESFilmicToneMapping, NeutralToneMapping,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

/** 블룸 입력 HDR 상한(반딧불 억제). 간판 2–6, 전조등 렌즈 약 30, 가로등 전구보다 낮게 */
const BLOOM_CLAMP = 16;
/** 최종 패스(RawShaderMaterial): 그레이드(선형 HDR) → 톤매핑(노출) → 출력 색공간. OutputPass 와 같은 정의를 쓴다. */
const FINAL_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, uVignette: { value: 0.25 }, uCA: { value: 0.0015 }, uSat: { value: 1 }, uContrast: { value: 1 },
    uLift: { value: new Vector3() }, uGamma: { value: new Vector3(1, 1, 1) }, uGain: { value: new Vector3(1, 1, 1) },
    uTemp: { value: 0 }, uSpeed: { value: 0 }, toneMappingExposure: { value: 1 },
  },
  vertexShader: /* glsl */`
    precision highp float;
    uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix;
    attribute vec3 position; attribute vec2 uv; varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tDiffuse; uniform float uVignette, uCA, uSat, uContrast, uTemp, uSpeed;
    uniform vec3 uLift, uGamma, uGain; varying vec2 vUv;
    #include <tonemapping_pars_fragment>
    #include <colorspace_pars_fragment>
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
      vec4 o = vec4(c, 1.0);
      #ifdef LINEAR_TONE_MAPPING
        o.rgb = LinearToneMapping(o.rgb);
      #elif defined( REINHARD_TONE_MAPPING )
        o.rgb = ReinhardToneMapping(o.rgb);
      #elif defined( CINEON_TONE_MAPPING )
        o.rgb = CineonToneMapping(o.rgb);
      #elif defined( ACES_FILMIC_TONE_MAPPING )
        o.rgb = ACESFilmicToneMapping(o.rgb);
      #elif defined( AGX_TONE_MAPPING )
        o.rgb = AgXToneMapping(o.rgb);
      #elif defined( NEUTRAL_TONE_MAPPING )
        o.rgb = NeutralToneMapping(o.rgb);
      #endif
      #ifdef SRGB_TRANSFER
        o = sRGBTransferOETF(o);
      #endif
      gl_FragColor = o;
    }`,
};
const TONE_DEFINES = new Map([
  [LinearToneMapping, 'LINEAR_TONE_MAPPING'], [ReinhardToneMapping, 'REINHARD_TONE_MAPPING'], [CineonToneMapping, 'CINEON_TONE_MAPPING'],
  [ACESFilmicToneMapping, 'ACES_FILMIC_TONE_MAPPING'], [AgXToneMapping, 'AGX_TONE_MAPPING'], [NeutralToneMapping, 'NEUTRAL_TONE_MAPPING'],
]);

/** 그레이드 + 톤매핑 + 색공간을 한 번에(예전: 그레이드 패스 + OutputPass = 전체 화면 2회). */
class FinalPass extends Pass {
  constructor() {
    super();
    this.uniforms = UniformsUtils.clone(FINAL_SHADER.uniforms);
    this.material = new RawShaderMaterial({
      name: 'bp.final', uniforms: this.uniforms, vertexShader: FINAL_SHADER.vertexShader, fragmentShader: FINAL_SHADER.fragmentShader,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this.colorSpace = null;
    this.toneMapping = -1;
  }

  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    this.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    if (renderer.outputColorSpace !== this.colorSpace || renderer.toneMapping !== this.toneMapping) {
      this.colorSpace = renderer.outputColorSpace;
      this.toneMapping = renderer.toneMapping;
      const defs = {};
      if (ColorManagement.getTransfer(renderer.outputColorSpace) === SRGBTransfer) defs.SRGB_TRANSFER = '';
      const tm = TONE_DEFINES.get(renderer.toneMapping);
      if (tm) defs[tm] = '';
      this.material.defines = defs;
      this.material.needsUpdate = true;
    }
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear(renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil);
    }
    this.fsQuad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

const GRAIN_SHADER = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAmount: { value: 0.035 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform float uTime, uAmount; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 17.0) * 43758.5453); }
    void main(){ vec4 c = texture2D(tDiffuse, vUv); float n = h(gl_FragCoord.xy) - 0.5;
      c.rgb += n * uAmount * (1.0 - c.rgb * 0.6); gl_FragColor = c; }`,
};
const GRAIN_GLSL = /* glsl */`
  float bpGrainHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 17.0) * 43758.5453); }`;
/** FXAA 와 그레인을 한 패스에(low·medium). FXAAShader 의 마지막 줄 뒤에 그레인을 붙인다. */
const FXAA_GRAIN_SHADER = {
  name: 'bp.fxaaGrain',
  uniforms: { ...FXAAShader.uniforms, uTime: { value: 0 }, uAmount: { value: 0.035 } },
  vertexShader: FXAAShader.vertexShader,
  fragmentShader: FXAAShader.fragmentShader
    .replace('void main() {', 'uniform float uTime, uAmount;' + GRAIN_GLSL + '\nvoid main() {')
    .replace(/gl_FragColor = ApplyFXAA\( tDiffuse, resolution\.xy, vUv \);/,
      'gl_FragColor = ApplyFXAA( tDiffuse, resolution.xy, vUv );\n\t\t\t{ float n = bpGrainHash(gl_FragCoord.xy) - 0.5; gl_FragColor.rgb += n * uAmount * (1.0 - gl_FragColor.rgb * 0.6); }'),
};
class FxaaGrainPass extends ShaderPass {
  constructor() { super(FXAA_GRAIN_SHADER); }
  setSize(width, height) { this.material.uniforms.resolution.value.set(1 / width, 1 / height); }
}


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
/** dynamic resolution: share of the tier's maximum render scale */
const DYN = Object.freeze({
  min: 0.5, step: 0.05,
  intervalSec: 0.5,        // at most one change per this long (§4.1)
  ema: 0.08,               // weight of a new frame in the frame-time EMA
  over: 1.12,              // frame time above target × this → lower
  onTarget: 1.05,          // at or below target × this → may try one step higher ...
  holdSec: 3,              // ... after staying there this long (× backoff)
  cpuShare: 0.85,          // CPU tick ≥ this share of the frame interval = CPU-bound: fewer pixels would not help
  stallMs: 250,            // a gap longer than this (and 4 × target) is a hitch (tab switch, GC, loading) and ignored ...
  stallRun: 3,             // ... unless it is the 3rd in a row: then the device is simply that slow, and it counts
  gapMaxMs: 1000,          // longest gap fed into the EMA
  backoffMax: 16,
});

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
  /** dynamic resolution state: k = share of the tier maximum (0.5 .. 1) */
  const dyn = { k: 1, ema: 0, since: 0, good: 0, backoff: 1, raisedAt: -1e9, lastNow: 0, longRun: 0 };
  const tmp = new Vector3();
  const tmp2 = new Vector3();

  const userScale = () => {
    const s = Number(ctx.settings.get('graphics.renderScale', 1));
    return s > 0 ? Math.min(1, Math.max(0.5, s)) : 1;
  };

  let composer = null, bloom = null, finalPass = null, grainPass = null, builtFor = '';
  /** EffectComposer.dispose() frees only its own two targets: the passes (bloom mips, SMAA targets and lookup textures, materials) go here. */
  function disposeComposer() {
    if (!composer) return;
    for (const p of composer.passes) if (p && typeof p.dispose === 'function') p.dispose();
    composer.dispose();
    composer = bloom = finalPass = grainPass = null;
    gfx.composer = null;
  }
  /** 티어 값으로 패스 구성을 (다시) 만든다. 바뀐 것이 없으면 그대로 둔다. */
  function buildComposer() {
    if (!renderer) return;
    const q = ctx.quality;
    const key = q.msaa + '|' + q.bloom + '|' + q.aa;
    if (key === builtFor && composer) return;
    disposeComposer();
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: q.msaa | 0 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloom = q.bloom > 0 ? new UnrealBloomPass(new Vector2(256, 256), fx.bloomStrength, fx.bloomRadius, fx.bloomThreshold) : null;
    if (bloom) {
      // 반딧불 억제: 블룸 입력의 HDR 값을 BLOOM_CLAMP 로 자른다(본 화면은 그대로). 젖은 노면의 전조등 반사 같은
      // 수천 배 화소 하나가 밉 체인 전체로 번져 화면이 하얗게 되던 것을 막는다
      const m = bloom.materialHighPassFilter, from = 'gl_FragColor = mix( outputColor, texel, alpha );';
      if (m && m.fragmentShader.includes(from)) {
        const c = BLOOM_CLAMP.toFixed(1);
        m.fragmentShader = m.fragmentShader.replace(from, `vec4 bpC = mix( outputColor, texel, alpha );
			float bpM = max( max( bpC.r, bpC.g ), bpC.b );
			gl_FragColor = bpM > ${c} ? bpC * ( ${c} / bpM ) : bpC;`);
        m.needsUpdate = true;
      }
      composer.addPass(bloom);
    }
    finalPass = new FinalPass();
    composer.addPass(finalPass);
    if (q.aa === 'smaa') {
      composer.addPass(new SMAAPass());
      grainPass = new ShaderPass(GRAIN_SHADER);
      composer.addPass(grainPass);
    } else {
      grainPass = new FxaaGrainPass();
      composer.addPass(grainPass);
    }
    gfx.composer = composer;
    builtFor = key;
  }

  function applySize() {
    const v = ctx.viewport;
    gfx.renderScale = ctx.quality.renderScale * userScale() * dyn.k;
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

  /** true when the render scale may move (tier allows it, no tool is driving the game) */
  function dynAllowed() {
    if (!renderer || !ctx.quality.dynamicRes) return false;
    if (ctx.config.params.test) return false;
    const main = ctx.main;
    if (main && (main.manual || main.booting)) return false;
    return true;
  }

  function setDynK(k) {
    const q = Math.round(Math.min(1, Math.max(DYN.min, k)) / DYN.step) * DYN.step;
    const nk = Math.min(1, Math.max(DYN.min, +q.toFixed(2)));
    if (nk === dyn.k) return false;
    dyn.k = nk;
    applySize();
    return true;
  }

  /** Frame-time EMA → render scale. `now` in ms, called once per rendered frame. */
  function updateDynamicRes(now) {
    const gap = dyn.lastNow > 0 ? now - dyn.lastNow : 0;
    dyn.lastNow = now;
    if (!dynAllowed()) {
      dyn.ema = 0;
      dyn.good = 0;
      dyn.longRun = 0;
      if (dyn.k !== 1) setDynK(1);
      return;
    }
    const mode = ctx.mode;
    if (mode === 'photo') {
      if (dyn.k !== 1) setDynK(1);
      return;
    }
    const target = 1000 / Math.max(1, ctx.quality.targetFps || 60);
    if (gap <= 0) return;
    if (gap > Math.max(DYN.stallMs, target * 4)) {
      // one long gap is a hitch; a run of them is the real frame time of a struggling device
      if (++dyn.longRun < DYN.stallRun) return;
    } else dyn.longRun = 0;
    const g = Math.min(gap, DYN.gapMaxMs);
    dyn.ema = dyn.ema > 0 ? dyn.ema + (g - dyn.ema) * DYN.ema : g;
    if (mode !== 'playing' && mode !== 'cutscene' && mode !== 'dead') return;   // menu / paused: hold
    const sec = gap / 1000;
    dyn.since += sec;
    if (dyn.ema <= target * DYN.onTarget) dyn.good += sec; else dyn.good = 0;
    if (dyn.since < DYN.intervalSec) return;
    const nowSec = now / 1000;
    if (dyn.ema > target * DYN.over) {
      // CPU-bound when the CPU tick fills (nearly) the whole frame interval; a long frame with a short tick is GPU time
      const cpu = ctx.main && ctx.main.perf ? ctx.main.perf.tickMs : 0;
      if (cpu >= dyn.ema * DYN.cpuShare) return;                                 // CPU-bound: keep pixels
      if (nowSec - dyn.raisedAt < DYN.holdSec) dyn.backoff = Math.min(DYN.backoffMax, dyn.backoff * 2);  // the last raise failed
      const f = Math.min(0.95, Math.max(0.8, Math.sqrt(target / dyn.ema)));
      if (setDynK(Math.min(dyn.k - DYN.step, dyn.k * f))) { dyn.since = 0; dyn.good = 0; }
    } else if (dyn.k < 1 && dyn.good >= DYN.holdSec * dyn.backoff) {
      if (setDynK(dyn.k + DYN.step)) { dyn.since = 0; dyn.good = 0; dyn.raisedAt = nowSec; }
    } else if (dyn.k >= 1 && dyn.good > DYN.holdSec * 4) {
      dyn.backoff = Math.max(1, dyn.backoff / 2);
      dyn.good = 0;
    }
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
    /**
     * DEFAULT · NO_SHADOW(그림자 패스에서 빠짐) · FX · UI3D · NO_REFLECT(평면 반사 패스에서 빠짐: 노면 장식, 옥상 소품처럼
     * 젖은 노면에 거의 안 비치는 것) · SHADOW_ONLY(그림자 패스에서만 그림: 그림자 대역 상자 등. 주 카메라는 안 본다).
     * 한 레이어에만 두려면 `obj.layers.set(gfx.layers.NO_REFLECT)`.
     */
    layers: Object.freeze({ DEFAULT: 0, NO_SHADOW: 1, FX: 2, UI3D: 3, NO_REFLECT: 4, SHADOW_ONLY: 5 }),
    /** dynamic resolution: current share of the tier maximum (1 = full) */
    get dynamicScale() {
      return dyn.k;
    },
    /** dynamic resolution internals (debug overlay / tools) */
    get dynamicState() {
      return { k: dyn.k, emaMs: +dyn.ema.toFixed(2), goodSec: +dyn.good.toFixed(2), backoff: dyn.backoff, allowed: dynAllowed() };
    },

    init() {
      scene = new Scene();
      scene.name = 'scene';
      camera = new PerspectiveCamera(Number(ctx.settings.get('graphics.fov', DEFAULT_FOV)) || DEFAULT_FOV, 16 / 9, NEAR, FAR);
      camera.name = 'camera';
      camera.position.set(DEFAULT_EYE[0], DEFAULT_EYE[1], DEFAULT_EYE[2]);
      camera.lookAt(DEFAULT_TARGET[0], DEFAULT_TARGET[1], DEFAULT_TARGET[2]);
      for (const k of Object.keys(gfx.layers)) if (k !== 'SHADOW_ONLY') camera.layers.enable(gfx.layers[k]);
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
        const u = finalPass.uniforms;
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
      updateDynamicRes(now);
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
      // for…in: env calls this every frame through dawn and dusk (no key array per call)
      for (const key in partial) {
        if (!Object.prototype.hasOwnProperty.call(partial, key)) continue;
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
      disposeComposer();
      if (renderer) renderer.dispose();
      if (ctx.renderer === renderer) ctx.renderer = null;
      gfx.renderer = null;
      renderer = null;
    },
  };
  return gfx;
}
