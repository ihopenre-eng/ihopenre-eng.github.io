// 별포 BYEOLPO — world/ground/ground.js (WP-D1, 시범 지구판)
// 노면 시스템: 젖은 아스팔트(웅덩이·빗방울 파문·평면 반사), 배수로, 노면 표시, 전봇대·가로등·전선.
// 지금은 world/district.js 의 옛골 시범 격자를 그린다. 절차적 도시 데이터가 완성되면 그 도로망으로 바꾼다.
//
// 드로우콜 구성(성능 B):
//  - 아스팔트: 카메라를 따라다니는 큰 평면 1장(32 m 단위로만 움직여 텍스처 무늬가 고정). 타일마다 평면을 두지 않는다.
//    불투명 중 마지막에 그려(renderOrder 1) 건물에 가린 픽셀은 깊이 테스트로 건너뛴다.
//  - 타일 장식: 재질 2개 = 메시 2개.
//      deco(불투명, 정점색 + 정점별 러프니스/메탈니스): 배수로·콘크리트 판·차선·횡단보도·전봇대·애자·변압기·전선·등기구.
//        그림자는 전봇대·완목·애자·변압기·등기구·전선이 드리운다(맑은 낮 도로 위 전선 그림자 = 기준선 룩).
//        바닥에 붙은 납작한 것(배수로·콘크리트 판·노면 표시)은 깊이 재질에서 퇴화 삼각형으로 접혀 래스터화되지 않는다.
//        반사 패스에서는 빠진다(gfx.layers.NO_REFLECT): 밤 젖은 노면에 비치는 것은 밝은 것뿐이다.
//      glow(가산 발광): 전구·헤일로·바닥 빛 웅덩이. 밝기 = 기본값 + 야간 이득 × uCityLights(셰이더에서).
//  - 평면 반사: 도로 상면이 전부 y = 0 이므로 Reflector 하나를 모든 노면이 공유한다(high/ultra만).
//    반사 패스는 아스팔트 메시의 onBeforeRender 에서 돈다(별도의 반사판 메시 드로우 없음). 노면이 마르면 건너뛴다.
//    RT 해상도 = 드로잉 버퍼(동적 해상도 포함) × REFLECT_SCALE[티어].

import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { getDistrict, GUTTER } from '../district.js';
import { rng, canvas, tex, heightToNormal, Batch } from './gutil.js';

/**
 * 노면 직접광 GGX 러프니스 하한. 웅덩이 0.035 + 빗방울 파문 법선에서는 GGX 정점이 수만 배라, 맞은편 차의
 * 전조등(스폿)이 노면 전체에 반딧불 점을 뿌리고 블룸이 화면을 하얗게 덮었다. 가로등·해(점·평행광)는 약하게,
 * 전조등(스폿)은 강하게 하한을 둔다 — 전조등의 긴 반사 줄기는 평면 반사(렌즈 발광)가 그린다.
 * 환경맵·평면 반사·DFG 는 원래 러프니스를 쓴다.
 */
const DIRECT_ROUGH_MIN = 0.16, SPOT_ROUGH_MIN = 0.55;
const LIGHTS_BEGIN = (() => {
  const f = (x) => x.toFixed(2);
  const steps = [
    ['IncidentLight directLight;', `IncidentLight directLight;
float bpRoughIbl = material.roughness;
material.roughness = max(bpRoughIbl, ${f(DIRECT_ROUGH_MIN)});`],
    ['#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )', `material.roughness = max(bpRoughIbl, ${f(SPOT_ROUGH_MIN)});
#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )`],
    ['#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )', `material.roughness = max(bpRoughIbl, ${f(DIRECT_ROUGH_MIN)});
#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )`],
    ['#if defined( RE_IndirectDiffuse )', `material.roughness = bpRoughIbl;
#if defined( RE_IndirectDiffuse )`],
  ];
  let src = THREE.ShaderChunk.lights_fragment_begin;
  for (const [a, b] of steps) {
    // three 업데이트로 청크 문구가 바뀌면 하한 없이 원본을 쓴다(셰이더가 깨지지 않게)
    if (!src.includes(a)) return '#include <lights_fragment_begin>';
    src = src.replace(a, b);
  }
  return src;
})();
const SODIUM = new THREE.Color(1.0, 0.52, 0.18);
const POLE_H = 10.5;
const LAMP_Y = 7.3;
const UV_PERIOD = 3.2;                 // 아스팔트 텍스처 한 장 = 3.2 m
const PLANE_SNAP = 32;                 // 평면 이동 단위(= UV_PERIOD × 10 → 무늬가 그대로)
/** 반사 RT 해상도: 드로잉 버퍼 대비 비율. 이 표에 없는 티어는 평면 반사를 끈다. */
const REFLECT_SCALE = { high: 0.5, ultra: 0.5 };
const REFLECT_MIN = 128;
/** gfx.layers.NO_REFLECT 가 없을 때(스텁 gfx) 쓰는 값 */
const NO_REFLECT_FALLBACK = 4;
/** 전봇대 반사띠: 지면에서 2.95 m 부터 9줄, 줄 간격 0.164 m(옛 캔버스 텍스처와 같은 자리) */
const STRIPE = { y0: 2.95, pitch: 0.164, n: 9, color: new THREE.Color(0xbebdb6) };

// deco 정점 속성 aRM = (러프니스, 메탈니스, 반사띠 여부, 그림자 제외 여부)
// 그림자 제외는 바닥에 붙은 납작한 것만(그림자가 안 보인다). 전선·애자는 드리운다: 같은 드로우콜이고, 접힌 정점도
// 정점 셰이더는 똑같이 돌므로 비용은 가는 삼각형의 래스터화뿐이다.
const part = (hex, rough, metal, stripe, noShadow) => ({ c: new THREE.Color(hex), rm: [rough, metal, stripe, noShadow] });
const DECO = {
  gutter: part(0x55534f, 0.35, 0, 0, 1),
  line: part(0xd9a514, 0.3, 0, 0, 1),
  white: part(0xc8c8c0, 0.3, 0, 0, 1),
  concrete: part(0x8d8b86, 0.65, 0, 1, 0),
  dark: part(0x232426, 0.6, 0.5, 0, 0),
  ins: part(0xd8d4c8, 0.3, 0, 0, 0),
  trans: part(0x8e9599, 0.45, 0.4, 0, 0),
  wire: part(0x101112, 0.5, 0.3, 0, 0),
};
// glow 정점 속성 aGain = (야간 이득, 기본값): 최종 = SODIUM × (기본값 + 이득 × uCityLights) × 텍스처
const GAIN = { bulb: [45, 0.3], halo: [1.6, 0], pool: [0.18, 0] };

function asphaltTextures() {
  const N = 512;
  const rr = rng(101);
  const col = canvas(N, N), hc = canvas(N, N), rc = canvas(N, N);
  const c = col.getContext('2d'), h = hc.getContext('2d'), r = rc.getContext('2d');
  c.fillStyle = '#2a2a2b'; c.fillRect(0, 0, N, N);
  h.fillStyle = '#808080'; h.fillRect(0, 0, N, N);
  r.fillStyle = '#b0b0b0'; r.fillRect(0, 0, N, N);
  for (let i = 0; i < 26000; i++) {
    const x = rr.next() * N, y = rr.next() * N, s = rr.range(0.6, 2.6), v = rr.next();
    const g = v < 0.55 ? rr.int(18, 34) : rr.int(55, 92);
    c.fillStyle = `rgb(${g},${g},${g + 2})`;
    c.beginPath(); c.arc(x, y, s, 0, 6.283); c.fill();
    h.fillStyle = `rgba(255,255,255,${0.25 + 0.4 * rr.next()})`;
    h.beginPath(); h.arc(x, y, s * 0.9, 0, 6.283); h.fill();
    const rv = v < 0.55 ? 220 : 120;
    r.fillStyle = `rgba(${rv},${rv},${rv},0.5)`;
    r.fillRect(x - s / 2, y - s / 2, s, s);
  }
  c.strokeStyle = 'rgba(8,8,8,0.55)'; h.strokeStyle = 'rgba(0,0,0,0.8)';
  for (let i = 0; i < 14; i++) {
    let x = rr.next() * N, y = rr.next() * N;
    c.lineWidth = h.lineWidth = rr.range(0.6, 1.6);
    c.beginPath(); h.beginPath(); c.moveTo(x, y); h.moveTo(x, y);
    for (let k = 0; k < 12; k++) { x += rr.range(-14, 14); y += rr.range(-14, 14); c.lineTo(x, y); h.lineTo(x, y); }
    c.stroke(); h.stroke();
  }
  return {
    map: tex(col, { repeat: true, aniso: 16 }),
    normalMap: tex(heightToNormal(hc, 3.5), { srgb: false, repeat: true, aniso: 16 }),
    roughnessMap: tex(rc, { srgb: false, repeat: true, aniso: 16 }),
  };
}

// 노면 셰이더 조각(웅덩이·파문·젖음·평면 반사). showcase/yetgol.js 와 같은 식.
const GROUND_PARS = /* glsl */`
  uniform sampler2D tReflect; uniform float uTime; uniform float uWetness; uniform float uPlanar;
  varying vec4 vReflUv; varying vec3 vGWorld;
  float gh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float gn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(gh(i),gh(i+vec2(1,0)),f.x), mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x), f.y); }
  float gfbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*gn(p); p=p*2.07+11.3; a*=0.5; } return s; }
  vec2 ripple(vec2 p, float t){
    vec2 cell = floor(p), f = fract(p);
    float h = gh(cell);
    vec2 c = vec2(gh(cell + 3.7), gh(cell + 9.1)) * 0.6 + 0.2;
    float tt = fract(t * 1.1 + h);
    vec2 d = f - c; float r = length(d);
    float R = tt * 0.42, k = 38.0;
    float e = exp(-pow((r - R) * k, 2.0));
    float amp = (1.0 - tt) * (1.0 - tt);
    return d / max(r, 1e-3) * (-2.0 * k * k * (r - R) * e) * amp * 0.0016;
  }
  float gPuddle; vec2 gRip;`;

const glsl3 = (c) => `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;

export default function create(ctx) {
  const headless = !!ctx.headless;
  const D = getDistrict();
  let mat = null, decoMat = null, decoDepth = null, glowMat = null;
  let asphalt = null;
  let reflector = null;
  let noReflect = NO_REFLECT_FALLBACK;
  const reflUniforms = {
    tReflect: { value: null }, uTexMatrix: { value: new THREE.Matrix4() }, uPlanar: { value: 0 },
  };
  const tmpM = new THREE.Matrix4();
  const tmpV2 = new THREE.Vector2();

  function makeMaterials() {
    const t = asphaltTextures();
    for (const k of ['map', 'normalMap', 'roughnessMap']) t[k].repeat.set(1 / UV_PERIOD, 1 / UV_PERIOD);
    mat = new THREE.MeshStandardMaterial({
      map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap,
      roughness: 1, metalness: 0, envMapIntensity: 0.35, normalScale: new THREE.Vector2(0.9, 0.9),
    });
    mat.name = 'ground.asphalt';
    ctx.materials.register(mat, { tags: ['ground'] });
    ctx.materials.patch(mat, 'ground.wet', (sh) => {
      sh.uniforms.tReflect = reflUniforms.tReflect;
      sh.uniforms.uTexMatrix = reflUniforms.uTexMatrix;
      sh.uniforms.uPlanar = reflUniforms.uPlanar;
      sh.uniforms.uTime = ctx.uniforms.uTime;
      sh.uniforms.uWetness = ctx.uniforms.uWetness;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uTexMatrix; varying vec4 vReflUv; varying vec3 vGWorld;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGWorld = (modelMatrix * vec4(position, 1.0)).xyz; vReflUv = uTexMatrix * vec4(vGWorld, 1.0);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + GROUND_PARS)
        .replace('#include <color_fragment>', `#include <color_fragment>
          {
            vec2 wp = vGWorld.xz;
            float macro = gfbm(wp * 0.11);
            float patchv = smoothstep(0.62, 0.64, gfbm(wp * 0.045 + 7.0));
            diffuseColor.rgb *= mix(0.8, 1.18, macro);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.62, patchv);
            float n = gfbm(wp * 0.28 + vec2(3.1, 0.0)) - patchv * 0.05;
            gPuddle = smoothstep(0.60, 0.66, n) * smoothstep(0.3, 0.9, uWetness);
            diffuseColor.rgb *= mix(1.0, mix(0.62, 0.30, gPuddle), uWetness);
            gRip = (ripple(wp * 2.6, uTime) + ripple(wp * 3.7 + 5.3, uTime * 1.23 + 0.4)) * step(0.05, uWetness);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, mix(roughnessFactor * 0.52, 0.035, gPuddle), uWetness);`)
        // 직접광에만 러프니스 하한(LIGHTS_BEGIN 참고). 환경·평면 반사는 원래 러프니스 그대로
        .replace('#include <lights_fragment_begin>', LIGHTS_BEGIN)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            vec3 nw = normalize(vec3(-gRip.x * 30.0, 1.0, -gRip.y * 30.0));
            vec3 nv = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
            normal = normalize(mix(normal, nv, gPuddle));
          }`)
        .replace('#include <opaque_fragment>', `
          if (uPlanar > 0.5 && uWetness > 0.01) {
            vec3 V = normalize(cameraPosition - vGWorld);
            float F = 0.02 + 0.98 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
            vec2 uv = vReflUv.xy / vReflUv.w;
            vec3 nWorld = (vec4(normal, 0.0) * viewMatrix).xyz;
            uv += nWorld.xz * mix(0.045, 0.012, gPuddle) + gRip * 1.6 * gPuddle;
            float spread = mix(0.020, 0.0012, gPuddle);
            vec3 refl = vec3(0.0); float wsum = 0.0;
            // vertical smear: 17 taps at half spacing, same extent and weights as the old 9 taps
            // (9 taps were ~5 reflection texels apart: a bright sign showed as stacked separate copies)
            for (int i = -8; i <= 8; i++) {
              float fi = float(i) * 0.5; float w = exp(-fi * fi * 0.18);
              refl += texture2D(tReflect, clamp(uv + vec2(fi * spread * 0.25, fi * spread), 0.001, 0.999)).rgb * w;
              wsum += w;
            }
            refl /= wsum;
            float k = mix(0.55, 1.0, gPuddle) * uWetness;
            outgoingLight = outgoingLight * (1.0 - F * k * 0.5) + refl * F * k;
          }
          #include <opaque_fragment>`);
    });

    // 장식(불투명): 정점색 + 정점별 러프니스·메탈니스, 전봇대 반사띠는 월드 높이로 그린다
    decoMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    decoMat.name = 'ground.deco';
    ctx.materials.register(decoMat, { tags: ['ground'] });
    ctx.materials.patch(decoMat, 'ground.deco', (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aRM; varying vec4 vRM; varying float vDecoY;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM; vDecoY = (modelMatrix * vec4(transformed, 1.0)).y;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vRM; varying float vDecoY;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (vRM.z > 0.5) {
            float sy = (vDecoY - ${STRIPE.y0.toFixed(3)}) / ${STRIPE.pitch.toFixed(3)};
            float fw = max(fwidth(sy), 1e-4);
            float d = abs(fract(sy + 0.25) - 0.5);
            float s = 1.0 - smoothstep(0.25 - fw, 0.25 + fw, d);
            s = mix(s, 0.5, smoothstep(0.3, 0.6, fw)) * step(0.0, sy) * step(sy, ${(STRIPE.n - 0.5).toFixed(1)});
            diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl3(STRIPE.color)}, s);
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRM.x;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vRM.y;');
    });
    // 그림자 깊이: 바닥에 붙은 납작한 장식(aRM.w = 1)은 한 점으로 접혀 래스터화되지 않는다(드로우콜은 1개 그대로)
    decoDepth = new THREE.MeshDepthMaterial();
    ctx.materials.patch(decoDepth, 'ground.decoDepth', (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aRM;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (aRM.w > 0.5) transformed = vec3(0.0);');
    });

    // 발광(가산): 전구·헤일로·바닥 빛 웅덩이. 가까운 몇 개만 실제 광원을 받으니, 먼 가로등도 노면을 밝혀 보이게 한다
    const pc = canvas(128, 128);
    const px = pc.getContext('2d');
    const pg = px.createRadialGradient(64, 64, 0, 64, 64, 64);
    pg.addColorStop(0, 'rgba(255,255,255,1)'); pg.addColorStop(0.5, 'rgba(255,255,255,0.35)'); pg.addColorStop(1, 'rgba(255,255,255,0)');
    px.fillStyle = pg; px.fillRect(0, 0, 128, 128);
    glowMat = new THREE.MeshBasicMaterial({
      map: tex(pc), color: SODIUM.clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4,
    });
    glowMat.name = 'ground.glow';
    ctx.materials.register(glowMat, { fog: true, tags: ['ground'] });
    ctx.materials.patch(glowMat, 'ground.glow', (sh) => {
      sh.uniforms.uCityLights = ctx.uniforms.uCityLights;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aGain; uniform float uCityLights; varying float vGain;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGain = aGain.y + aGain.x * uCityLights;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vGain;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vGain;');
    });
  }

  const tierOf = () => (ctx.quality && ctx.quality.tier) || 'low';
  /** 평면 반 변: 원경 타일 반경 + 여유, 이동 단위의 배수 */
  function planeHalf() {
    const wc = ctx.config && ctx.config.world;
    const far = wc && wc.tileFar && Number.isFinite(wc.tileFar[tierOf()]) ? wc.tileFar[tierOf()] : (ctx.quality.tileMid || 900);
    return Math.ceil((far + 160) / PLANE_SNAP) * PLANE_SNAP;
  }

  /**
   * 카메라 둘레가 촘촘한 격자 평면(삼각형 수백 개, 드로우콜 1). 수 km 짜리 삼각형 두 개로 그리면 근평면에 잘린
   * 다각형의 깊이 평면식이 부정확해져(소프트웨어 래스터라이저에서 실측) 2 cm 위의 빛 웅덩이 데칼이 가려진다.
   * 셀 크기는 중심에서 8 m → 바깥 512 m 이상으로 커진다. 로컬 UV = (x, −z): 평면은 PLANE_SNAP 단위로만
   * 움직이므로 월드 기준 무늬와 같다.
   */
  function gridPlane(half) {
    const cuts = [0];
    for (let c = 8; c < half; c *= 2) cuts.push(c);
    cuts.push(half);
    const xs = [...cuts.slice(1).reverse().map((c) => -c), ...cuts];
    const n = xs.length;
    const pos = new Float32Array(n * n * 3), nrm = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        pos[k * 3] = xs[i]; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = xs[j];
        nrm[k * 3 + 1] = 1;
        uv[k * 2] = xs[i]; uv[k * 2 + 1] = -xs[j];
      }
    }
    const idx = [];
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
        idx.push(a, c, b, b, c, d);          // 위(+Y)에서 볼 때 반시계
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    return geo;
  }

  function makeAsphalt() {
    const geo = gridPlane(planeHalf());
    if (asphalt) {
      asphalt.geometry.dispose();
      asphalt.geometry = geo;
      return;
    }
    asphalt = new THREE.Mesh(geo, mat);
    asphalt.name = 'ground.asphalt';
    asphalt.receiveShadow = true;
    asphalt.castShadow = false;
    asphalt.frustumCulled = false;
    asphalt.matrixAutoUpdate = false;
    asphalt.renderOrder = 1;
    asphalt.onBeforeRender = renderReflection;
    ctx.scene.add(asphalt);
  }

  function followCamera() {
    const cam = ctx.camera;
    if (!asphalt || !cam) return;
    const x = Math.round(cam.position.x / PLANE_SNAP) * PLANE_SNAP, z = Math.round(cam.position.z / PLANE_SNAP) * PLANE_SNAP;
    if (x !== asphalt.position.x || z !== asphalt.position.z) {
      asphalt.position.set(x, 0, z);
      asphalt.updateMatrix();
      asphalt.updateMatrixWorld();
    }
    if (reflector) {
      reflector.position.set(Math.round(cam.position.x), 0, Math.round(cam.position.z));
      reflector.updateMatrixWorld();
    }
  }

  /** 아스팔트를 그리기 직전(주 카메라 패스): 반사 패스를 한 번 돈다. */
  function renderReflection(renderer, scene, camera) {
    if (!reflector || camera !== ctx.camera) return;
    if (ctx.uniforms.uWetness.value < 0.01) return;      // 마른 노면: 반사 패스 없음
    const scale = REFLECT_SCALE[tierOf()] || 0.5;
    renderer.getDrawingBufferSize(tmpV2);
    const w = Math.max(REFLECT_MIN, Math.floor(tmpV2.x * scale)), h = Math.max(REFLECT_MIN, Math.floor(tmpV2.y * scale));
    const rt = reflector.getRenderTarget();
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    asphalt.visible = false;
    try {
      reflector.onBeforeRender(renderer, scene, camera);
    } finally {
      asphalt.visible = true;
    }
    reflUniforms.uTexMatrix.value.multiplyMatrices(reflector.material.uniforms.textureMatrix.value, tmpM.copy(reflector.matrixWorld).invert());
  }

  function wantReflector() {
    return !headless && !!ctx.renderer && !!REFLECT_SCALE[tierOf()];
  }

  function makeReflector() {
    if (reflector || !wantReflector()) return;
    reflector = new Reflector(new THREE.PlaneGeometry(1, 1), {
      textureWidth: REFLECT_MIN, textureHeight: REFLECT_MIN, clipBias: 0.002, multisample: 0,
    });
    reflector.name = 'ground.reflector';
    reflector.rotation.x = -Math.PI / 2;
    reflector.updateMatrixWorld();
    // 반사 카메라는 NO_REFLECT 레이어를 보지 않는다(노면 장식·빗줄기 등). 매번 주 카메라 마스크에서 다시 만든다.
    const getCam = reflector.getReflectionCamera.bind(reflector);
    reflector.getReflectionCamera = (cam) => {
      const rc = getCam(cam);
      rc.layers.mask = cam.layers.mask & ~(1 << noReflect);
      return rc;
    };
    reflUniforms.tReflect.value = reflector.getRenderTarget().texture;
    reflUniforms.uPlanar.value = 1;
  }

  function dropReflector() {
    if (!reflector) return;
    reflector.dispose();
    reflector = null;
    reflUniforms.tReflect.value = null;
    reflUniforms.uPlanar.value = 0;
  }

  // 타일 하나의 노면 장식(배수로·차선·횡단보도·전봇대·전선·가로등)을 두 배치에 모은다
  function* buildDetails(tile, level, deco, glow, lights) {
    const inTile = (x, z) => x >= tile.x0 && x < tile.x1 && z >= tile.z0 && z < tile.z1;
    const lit = level === 0 || level === 1;
    // 배수로: 블록 가장자리 띠(타일 경계로 자른다)
    for (const b of D.blocks) {
      const segs = [
        [b.x0 - GUTTER, b.x1 + GUTTER, b.z0 - GUTTER, b.z0], [b.x0 - GUTTER, b.x1 + GUTTER, b.z1, b.z1 + GUTTER],
        [b.x0 - GUTTER, b.x0, b.z0, b.z1], [b.x1, b.x1 + GUTTER, b.z0, b.z1],
      ];
      for (const [ax, bx, az, bz] of segs) {
        const x0 = Math.max(ax, tile.x0), x1 = Math.min(bx, tile.x1), z0 = Math.max(az, tile.z0), z1 = Math.min(bz, tile.z1);
        if (x1 - x0 < 0.01 || z1 - z0 < 0.01) continue;
        deco.add(new THREE.BoxGeometry(x1 - x0, 0.08, z1 - z0).translate((x0 + x1) / 2, 0.04, (z0 + z1) / 2), DECO.gutter.c, DECO.gutter.rm);
      }
      // 블록 안쪽(건물 사이 빈 땅)은 콘크리트 판으로 덮는다
      const ix0 = Math.max(b.x0, tile.x0), ix1 = Math.min(b.x1, tile.x1), iz0 = Math.max(b.z0, tile.z0), iz1 = Math.min(b.z1, tile.z1);
      if (ix1 - ix0 > 0.01 && iz1 - iz0 > 0.01) deco.add(new THREE.BoxGeometry(ix1 - ix0, 0.1, iz1 - iz0).translate((ix0 + ix1) / 2, 0.05, (iz0 + iz1) / 2), DECO.gutter.c, DECO.gutter.rm);
    }
    yield;
    // 간선: 중앙 황색 복선, 교차로 횡단보도(윗면 사각형만: 높이 1 cm 의 옆면은 보이지 않는다)
    const flat = (w, d, x, y, z) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, y, z);
    for (const s of D.streets) {
      if (!s.main) continue;
      for (let t = s.from; t < s.to; t += 4) {
        const crossing = (s.axis === 'z' ? D.zs : D.xs).some((c) => Math.abs(t + 2 - c) < 9);
        if (crossing) continue;
        for (const o of [-0.12, 0.12]) {
          const x = s.axis === 'z' ? s.c + o : t + 2, z = s.axis === 'z' ? t + 2 : s.c + o;
          if (!inTile(x, z)) continue;
          deco.add(s.axis === 'z' ? flat(0.12, 4, x, 0.011, z) : flat(4, 0.12, x, 0.011, z), DECO.line.c, DECO.line.rm);
        }
      }
      for (const c of s.axis === 'z' ? D.zs : D.xs) {
        for (const sgn of [-1, 1]) {
          const along = c + sgn * (s.axis === 'z' ? (c === 8 ? 7 : 4) + 2.2 : (c === 10 ? 7 : 4) + 2.2);
          for (let k = -s.w / 2 + 0.8; k < s.w / 2 - 0.5; k += 0.9) {
            const x = s.axis === 'z' ? s.c + k : along, z = s.axis === 'z' ? along : s.c + k;
            if (!inTile(x, z)) continue;
            deco.add(s.axis === 'z' ? flat(0.45, 3, x, 0.012, z) : flat(3, 0.45, x, 0.012, z), DECO.white.c, DECO.white.rm);
          }
        }
      }
    }
    yield;
    // 전봇대·가로등
    const tips = [];
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < D.poles.length; i++) {
      const p = D.poles[i];
      if (!inTile(p.x, p.z)) continue;
      const ry = Math.atan2(p.ax, p.az);     // 로컬 +Z = 도로 중앙 방향
      m4.makeRotationY(ry).setPosition(p.x, 0, p.z);
      const put = (pt, geo) => deco.add(geo.applyMatrix4(m4), pt.c, pt.rm);
      put(DECO.concrete, new THREE.CylinderGeometry(0.13, 0.2, POLE_H, 10).translate(0, POLE_H / 2, 0));
      put(DECO.dark, new THREE.BoxGeometry(2.2, 0.1, 0.1).translate(0, 9.9, 0));
      for (const dx of [-0.95, 0, 0.95]) put(DECO.ins, new THREE.CylinderGeometry(0.05, 0.07, 0.22, 6).translate(dx, 10.06, 0));
      if ((i * 7) % 5 < 3) put(DECO.trans, new THREE.CylinderGeometry(0.32, 0.32, 0.95, 12).translate(0, 8.1, -0.42));
      if (lit) {
        put(DECO.dark, new THREE.CylinderGeometry(0.04, 0.05, 1.7, 6).rotateX(Math.PI / 2).translate(0, LAMP_Y + 0.05, 0.85));
        put(DECO.dark, new THREE.BoxGeometry(0.3, 0.14, 0.55).translate(0, LAMP_Y, 1.65));
        // 전구: 텍스처 중앙(값 1)만 쓴다 → 균일하게 밝은 판
        const bulb = new THREE.PlaneGeometry(0.22, 0.45).rotateX(Math.PI / 2).translate(0, LAMP_Y - 0.08, 1.65).applyMatrix4(m4);
        bulb.attributes.uv.array.fill(0.5);
        glow.add(bulb, null, GAIN.bulb);
        const lx = p.x + p.ax * 1.65, lz = p.z + p.az * 1.65;
        glow.add(new THREE.PlaneGeometry(13, 13).rotateX(-Math.PI / 2).translate(lx, 0.02, lz), null, GAIN.pool);
        glow.add(new THREE.PlaneGeometry(1.6, 1.6).rotateX(Math.PI / 2).translate(lx, LAMP_Y - 0.12, lz), null, GAIN.halo);
        lights.push({ x: lx, y: LAMP_Y - 0.2, z: lz, color: SODIUM, intensity: 55, radius: 34, kind: 'lamp' });
      }
      tips.push({ i, p });
      yield;                                 // 전봇대 하나씩(§6.9: 2–4 ms 마다 양보)
    }
    // 전선: 같은 도로의 다음 전봇대까지(시작 전봇대가 이 타일에 있을 때만 → 중복 없음)
    if (lit) {
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      for (const { i, p } of tips) {
        const q = D.poles[i + 1];
        if (!q || q.street !== p.street) continue;
        for (const [ya, r, sag] of [[10.15, 0.012, 0.55], [10.15, 0.012, 0.6], [6.6, 0.03, 0.8], [6.35, 0.022, 0.9]]) {
          a.set(p.x, ya, p.z); b.set(q.x, ya, q.z);
          const pts = [];
          for (let k = 0; k <= 12; k++) { const t = k / 12; const v = a.clone().lerp(b, t); v.y -= sag * 4 * t * (1 - t); pts.push(v); }
          deco.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, r, 4, false), DECO.wire.c, DECO.wire.rm);
        }
        // 건물 인입선 2가닥
        const rr = rng(7919 * (i + 1));
        for (let k = 0; k < 2; k++) {
          const sideSign = rr.chance(0.5) ? 1 : -1;
          const s = p.street;
          const target = s.axis === 'z'
            ? new THREE.Vector3(s.c + sideSign * (s.w / 2 + GUTTER), rr.range(4.5, 8), p.z + rr.range(-8, 8))
            : new THREE.Vector3(p.x + rr.range(-8, 8), rr.range(4.5, 8), s.c + sideSign * (s.w / 2 + GUTTER));
          a.set(p.x, 6.5, p.z);
          const pts = [];
          for (let j = 0; j <= 8; j++) { const t = j / 8; const v = a.clone().lerp(target, t); v.y -= 0.4 * 4 * t * (1 - t); pts.push(v); }
          deco.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.01, 4, false), DECO.wire.c, DECO.wire.rm);
        }
        yield;                               // 전선 묶음은 전봇대 하나에 1 ms 안팎: 하나씩 양보
      }
    }
  }

  const ground = {
    name: 'ground',
    get reflector() { return reflector; },
    get asphalt() { return asphalt; },

    async init() {
      const world = ctx.sys.world;
      world.setHeightProvider(() => 0);
      world.setSurfaceProvider(() => 'asphalt');
      const gl = ctx.sys.gfx && ctx.sys.gfx.layers;
      if (gl && Number.isInteger(gl.NO_REFLECT)) noReflect = gl.NO_REFLECT;
      if (!headless) {
        makeMaterials();
        // 스텁 gfx 의 카메라도 장식 레이어를 보게(실제 gfx 는 gfx.layers 전부를 켠다)
        if (ctx.camera) ctx.camera.layers.enable(noReflect);
        makeAsphalt();
        makeReflector();
        followCamera();
      }

      world.registerLayer({
        name: 'ground',
        levels: [0, 1, 2],
        *build(tile, level) {
          const size = tile.x1 - tile.x0;
          const lights = [];
          let group = null;
          if (decoMat) {
            const deco = new Batch({ color: true, extra: ['aRM', 4] });
            const glow = new Batch({ uv: true, color: false, extra: ['aGain', 2] });
            yield* buildDetails(tile, level, deco, glow, lights);
            const dg = deco.build(), gg = glow.build();
            if (dg || gg) {
              group = new THREE.Group();
              group.name = 'ground:' + tile.key;
              group.matrixAutoUpdate = false;
              if (dg) {
                const m = new THREE.Mesh(dg, decoMat);
                m.name = 'ground.deco';
                m.matrixAutoUpdate = false;
                m.castShadow = true;
                m.receiveShadow = true;
                m.customDepthMaterial = decoDepth;
                m.layers.set(noReflect);
                group.add(m);
              }
              if (gg) {
                const m = new THREE.Mesh(gg, glowMat);
                m.name = 'ground.glow';
                m.matrixAutoUpdate = false;
                group.add(m);
              }
            }
          }
          return {
            object3d: group,
            colliders(sg) {
              sg.addBox({ x: tile.cx, y: -0.5, z: tile.cz, hx: size / 2, hy: 0.5, hz: size / 2, userData: { type: 'ground', surface: 'asphalt' } });
              for (const p of D.poles) {
                if (p.x >= tile.x0 && p.x < tile.x1 && p.z >= tile.z0 && p.z < tile.z1) sg.addCylinder({ x: p.x, y: POLE_H / 2, z: p.z, halfHeight: POLE_H / 2, radius: 0.18, userData: { type: 'prop' } });
              }
            },
            lights,
            dispose() {
              if (group) group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
            },
          };
        },
      });
    },

    lateUpdate() {
      followCamera();
    },

    onQuality() {
      if (headless || !mat) return;
      makeAsphalt();
      if (wantReflector()) makeReflector(); else dropReflector();
      followCamera();
    },

    dispose() {
      dropReflector();
      if (asphalt) {
        if (asphalt.parent) asphalt.parent.remove(asphalt);
        asphalt.geometry.dispose();
        asphalt = null;
      }
      ctx.sys.world.setHeightProvider(null);
      ctx.sys.world.setSurfaceProvider(null);
    },
  };
  return ground;
}
