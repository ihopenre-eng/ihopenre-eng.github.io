// 별포 BYEOLPO — 쇼케이스: 비 오는 밤의 옛골 골목 한 블록.
// 목적: 게임 전체를 만들기 전에 "이 방향의 화면 품질"을 먼저 판단받기 위한 단일 장면.
// 모든 형태·텍스처·간판은 코드로 생성한다(외부 에셋 없음). 상호·브랜드는 전부 가상.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
const P = new URLSearchParams(location.search);
const SHOT = P.has('shot');
const T0 = Number(P.get('t') ?? 2.3);
const SEED = Number(P.get('seed') ?? 7);
const EXPOSURE = Number(P.get('exp') ?? 1.0);

const ALLEY_HALF = 3.3;          // 노면 반폭(m)
const GUTTER = 0.4;              // 건물 앞 배수로 폭
const FACADE_X = ALLEY_HALF + GUTTER;
const STREET_Z0 = 14, STREET_Z1 = -86;   // 골목 시작/끝(정면 교차로 앞)
const PX = 40;                   // 파사드 텍스처 해상도 (px/m)
const GROUND_FLOOR = 3.9, FLOOR_H = 3.0;

const SODIUM = new THREE.Color(1.0, 0.52, 0.18);
const FOG_COLOR = new THREE.Color(0.030, 0.031, 0.040);

const CAMS = [
  { pos: [-1.1, 1.65, 9.5], look: [0.4, 2.6, -30] },     // 눈높이, 골목 안쪽
  { pos: [1.6, 1.1, -14], look: [-0.6, 1.4, -45] },      // 낮게, 웅덩이 반사
  { pos: [-2.4, 6.5, 4], look: [1.0, 2.0, -38] },        // 2층 창가 높이
  { pos: [0.3, 1.7, -60], look: [-1.0, 3.0, 0] },        // 반대 방향
];

// ---------------------------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------------------------
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a0, b0) => a0 + (b0 - a0) * next(),
    int: (a0, b0) => Math.floor(a0 + (b0 - a0 + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
  };
}
const R = rng(SEED);

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function tex(c, { srgb = true, repeat = false, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}
/** 높이(회색조) 캔버스 → 탄젠트 공간 노멀맵 캔버스. */
function heightToNormal(src, strength = 2) {
  const w = src.width, h = src.height;
  const s = src.getContext('2d').getImageData(0, 0, w, h).data;
  const out = canvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const H = (x, y) => s[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      img.data[i] = (-dx / len * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy / len * 0.5 + 0.5) * 255;
      img.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}
function noiseFill(ctx, w, h, amount, size = 1, alpha = 0.08, rr = R) {
  for (let i = 0; i < amount; i++) {
    const v = rr.next() < 0.5 ? 0 : 255;
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha * rr.next()})`;
    ctx.fillRect(rr.next() * w, rr.next() * h, size, size);
  }
}
function hexMul(hex, k) {
  const c = new THREE.Color(hex);
  return `rgb(${Math.min(255, c.r * 255 * k) | 0},${Math.min(255, c.g * 255 * k) | 0},${Math.min(255, c.b * 255 * k) | 0})`;
}

// ---------------------------------------------------------------------------------------------
// Renderer / composer
// ---------------------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, SHOT ? 1 : 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = EXPOSURE;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
if (SHOT) document.body.classList.add('shot');

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0165);
const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.1, 1500);

// ---------------------------------------------------------------------------------------------
// Fonts (번들된 OFL 서체. 간판 글자에 사용)
// ---------------------------------------------------------------------------------------------
async function loadFonts() {
  const faces = [
    new FontFace('BHS', 'url(../assets/fonts/black-han-sans.woff2)'),
    new FontFace('DoHyeon', 'url(../assets/fonts/do-hyeon.woff2)'),
  ];
  await Promise.all(faces.map((f) => f.load().then((ff) => document.fonts.add(ff)).catch(() => {})));
}

// ---------------------------------------------------------------------------------------------
// Sky / environment
// ---------------------------------------------------------------------------------------------
const SKY_GLSL = /* glsl */`
  float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hsh(i),hsh(i+vec2(1,0)),f.x), mix(hsh(i+vec2(0,1)),hsh(i+vec2(1,1)),f.x), f.y); }
  float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=0.5; } return s; }
  vec3 skyColor(vec3 d, float t){
    float h = max(d.y, 0.0);
    // 나트륨 광해가 낮은 구름 밑면을 주황-갈색으로 물들인다.
    vec3 horizon = vec3(0.075, 0.052, 0.038);
    vec3 zenith  = vec3(0.010, 0.012, 0.018);
    vec3 c = mix(horizon, zenith, pow(h, 0.45));
    vec2 uv = d.xz / (d.y + 0.25) * 1.6 + vec2(t * 0.012, t * 0.004);
    float cl = fbm(uv);
    c += vec3(0.05, 0.034, 0.024) * smoothstep(0.35, 0.85, cl) * (1.0 - h * 0.7);
    c *= mix(0.7, 1.0, cl);
    return c;
  }
`;
function makeSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */`varying vec3 vDir; void main(){ vDir = normalize(position);
      vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: SKY_GLSL + /* glsl */`uniform float uTime; varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir); vec3 c = skyColor(d, uTime);
        c = mix(c, vec3(${FOG_COLOR.r.toFixed(4)}, ${FOG_COLOR.g.toFixed(4)}, ${FOG_COLOR.b.toFixed(4)}) * 1.6, smoothstep(0.18, 0.0, d.y));
        gl_FragColor = vec4(c, 1.0); }`,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

/** 광택 재질이 비출 가짜 야간 환경: 어두운 하늘 + 주변 간판 색의 띠. */
function makeEnvMap() {
  const envScene = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: SKY_GLSL + 'varying vec3 vDir; void main(){ vec3 d=normalize(vDir); vec3 c = d.y > 0.0 ? skyColor(d, 0.0) * 2.0 : vec3(0.012,0.011,0.012); gl_FragColor = vec4(c,1.0); }',
    side: THREE.BackSide,
  }));
  envScene.add(sky);
  const strips = [
    [0xffb547, 3.0, 0.0, 1.0], [0x19c3b1, 2.0, 1.3, 1.6], [0xff4b3e, 2.5, 2.4, 0.8],
    [0xffffff, 1.6, 3.4, 1.2], [0xff8a2a, 3.0, 4.4, 1.4], [0x6aa8ff, 1.5, 5.4, 0.9],
  ];
  for (const [col, k, ang, w] of strips) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 6, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(Math.sin(ang) * 30, 4 + (ang % 1.3) * 3, Math.cos(ang) * 30);
    m.lookAt(0, 4, 0);
    envScene.add(m);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(envScene, 0.02);
  pm.dispose();
  return rt.texture;
}

// ---------------------------------------------------------------------------------------------
// Ground: 젖은 아스팔트 + 웅덩이 + 빗방울 파문 + 평면 반사
// ---------------------------------------------------------------------------------------------
function asphaltTextures() {
  const N = 512;
  const rr = rng(101);
  const col = canvas(N, N), hc = canvas(N, N), rc = canvas(N, N);
  const c = col.getContext('2d'), h = hc.getContext('2d'), r = rc.getContext('2d');
  c.fillStyle = '#2a2a2b'; c.fillRect(0, 0, N, N);
  h.fillStyle = '#808080'; h.fillRect(0, 0, N, N);
  r.fillStyle = '#b0b0b0'; r.fillRect(0, 0, N, N);
  // 골재: 밝고 어두운 돌 입자
  for (let i = 0; i < 26000; i++) {
    const x = rr.next() * N, y = rr.next() * N, s = rr.range(0.6, 2.6);
    const v = rr.next();
    const g = v < 0.55 ? rr.int(18, 34) : rr.int(55, 92);
    c.fillStyle = `rgb(${g},${g},${g + 2})`;
    c.beginPath(); c.arc(x, y, s, 0, 6.283); c.fill();
    h.fillStyle = `rgba(255,255,255,${0.25 + 0.4 * rr.next()})`;
    h.beginPath(); h.arc(x, y, s * 0.9, 0, 6.283); h.fill();
    r.fillStyle = `rgba(${v < 0.55 ? 220 : 120},${v < 0.55 ? 220 : 120},${v < 0.55 ? 220 : 120},0.5)`;
    r.fillRect(x - s / 2, y - s / 2, s, s);
  }
  // 미세 균열
  c.strokeStyle = 'rgba(8,8,8,0.55)'; h.strokeStyle = 'rgba(0,0,0,0.8)';
  for (let i = 0; i < 14; i++) {
    let x = rr.next() * N, y = rr.next() * N;
    c.lineWidth = h.lineWidth = rr.range(0.6, 1.6);
    c.beginPath(); h.beginPath(); c.moveTo(x, y); h.moveTo(x, y);
    for (let k = 0; k < 12; k++) { x += rr.range(-14, 14); y += rr.range(-14, 14); c.lineTo(x, y); h.lineTo(x, y); }
    c.stroke(); h.stroke();
  }
  const map = tex(col, { repeat: true, aniso: 16 });
  const normalMap = tex(heightToNormal(hc, 3.5), { srgb: false, repeat: true, aniso: 16 });
  const roughnessMap = tex(rc, { srgb: false, repeat: true, aniso: 16 });
  return { map, normalMap, roughnessMap };
}

const GROUND_W = 60, GROUND_L = 200, GROUND_CZ = -40;
const LIGHTS_MAX = 16;
const lightData = { pos: [], col: [] };   // 빗줄기 셰이더가 쓰는 주요 광원 목록

function makeGround(uniforms) {
  const geo = new THREE.PlaneGeometry(GROUND_W, GROUND_L, 1, 1);
  const reflector = new Reflector(geo, {
    textureWidth: Math.floor(innerWidth * 0.5), textureHeight: Math.floor(innerHeight * 0.5),
    clipBias: 0.002, multisample: 0,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(0, 0, GROUND_CZ);
  reflector.material.colorWrite = false;
  reflector.material.depthWrite = false;
  reflector.renderOrder = -5;

  const t = asphaltTextures();
  const rep = new THREE.Vector2(GROUND_W / 3.2, GROUND_L / 3.2);
  for (const k of ['map', 'normalMap', 'roughnessMap']) t[k].repeat.copy(rep);
  const mat = new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap,
    roughness: 1.0, metalness: 0.0, envMapIntensity: 0.35, normalScale: new THREE.Vector2(0.9, 0.9),
  });
  const reflUniforms = {
    tReflect: { value: reflector.getRenderTarget().texture },
    uTexMatrix: { value: reflector.material.uniforms.textureMatrix.value },
    uTime: uniforms.uTime,
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, reflUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uTexMatrix; varying vec4 vReflUv; varying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvReflUv = uTexMatrix * vec4(position, 1.0); vWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tReflect; uniform float uTime; varying vec4 vReflUv; varying vec3 vWorld;
        float gh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(gh(i),gh(i+vec2(1,0)),f.x), mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x), f.y); }
        float gfbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*gn(p); p=p*2.07+11.3; a*=0.5; } return s; }
        // 빗방울 파문: 셀마다 한 개의 동심원 링, 링 단면의 높이 기울기를 돌려준다.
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
        float gPuddle; float gWet; vec2 gRip;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 wp = vWorld.xz;
          float macro = gfbm(wp * 0.11);
          // 노면 보수 패치(더 검고 매끈한 아스팔트)와 매크로 얼룩
          float patchv = smoothstep(0.62, 0.64, gfbm(wp * 0.045 + 7.0));
          diffuseColor.rgb *= mix(0.8, 1.18, macro);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.62, patchv);
          // 웅덩이: 노면의 낮은 곳(배수로 쪽, 바퀴 자국)에 모인다
          float edge = smoothstep(2.2, 3.3, abs(wp.x));
          float track = 1.0 - smoothstep(0.25, 0.75, abs(abs(wp.x) - 1.05));
          float n = gfbm(wp * 0.28 + vec2(3.1, 0.0)) + edge * 0.22 + track * 0.08 - patchv * 0.05;
          gPuddle = smoothstep(0.60, 0.66, n);
          gWet = 1.0;
          diffuseColor.rgb *= mix(0.62, 0.30, gPuddle);       // 젖으면 어두워진다
          gRip = ripple(wp * 2.6, uTime) + ripple(wp * 3.7 + 5.3, uTime * 1.23 + 0.4);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor * 0.52, 0.035, gPuddle);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 nw = normalize(vec3(-gRip.x * 30.0, 1.0, -gRip.y * 30.0));
          vec3 nv = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
          normal = normalize(mix(normal, nv, gPuddle));
        }`)
      .replace('#include <opaque_fragment>', `
        {
          vec3 V = normalize(cameraPosition - vWorld);
          float ndv = clamp(V.y, 0.0, 1.0);
          float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
          vec2 uv = vReflUv.xy / vReflUv.w;
          vec3 nWorld = (vec4(normal, 0.0) * viewMatrix).xyz;
          uv += nWorld.xz * mix(0.045, 0.012, gPuddle) + gRip * 1.6 * gPuddle;
          // 젖은 아스팔트는 세로로 늘어난 흐린 반사, 웅덩이는 거의 거울
          float spread = mix(0.020, 0.0012, gPuddle);
          vec3 refl = vec3(0.0); float wsum = 0.0;
          for (int i = -4; i <= 4; i++) {
            float fi = float(i);
            float w = exp(-fi * fi * 0.18);
            refl += texture2D(tReflect, clamp(uv + vec2(fi * spread * 0.25, fi * spread), 0.001, 0.999)).rgb * w;
            wsum += w;
          }
          refl /= wsum;
          float k = mix(0.55, 1.0, gPuddle) * gWet;
          outgoingLight = outgoingLight * (1.0 - F * k * 0.5) + refl * F * k;
        }
        #include <opaque_fragment>`);
  };
  const ground = new THREE.Mesh(geo.clone(), mat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, GROUND_CZ);
  // 반사 렌더 중에는 바닥 자신을 숨긴다(자기 텍스처를 읽는 피드백 루프 방지).
  const orig = reflector.onBeforeRender;
  reflector.onBeforeRender = function (r, sc, cam) { ground.visible = false; orig.call(this, r, sc, cam); ground.visible = true; };
  return { ground, reflector };
}

// ---------------------------------------------------------------------------------------------
// Facades
// ---------------------------------------------------------------------------------------------
const WALL_STYLES = [
  { kind: 'tile', base: '#9c8467', tint: ['#a88d6d', '#8f7659', '#b49a79'], tw: 0.30, th: 0.10, grout: '#6c5b49' },
  { kind: 'tile', base: '#b9b1a2', tint: ['#c2baa9', '#aea595', '#cfc6b4'], tw: 0.20, th: 0.20, grout: '#8a8376' },
  { kind: 'brick', base: '#7a3f2e', tint: ['#86452f', '#6e3829', '#92503a'], tw: 0.21, th: 0.07, grout: '#5b5048' },
  { kind: 'paint', base: '#c9c4b8', tint: ['#c9c4b8'] },
  { kind: 'paint', base: '#8fa39c', tint: ['#8fa39c'] },
  { kind: 'tile', base: '#7d8b8f', tint: ['#86959a', '#748286', '#8f9ea3'], tw: 0.10, th: 0.10, grout: '#5c6669' },
];
const WINDOW_SIGNS = ['당구장', '노래방', '학원', '치과', '사무실', '임대', 'PC', '미용실', '스크린골프'];

/**
 * 파사드 텍스처 세트. 캔버스 좌표 (0,0) = 좌상단 = 건물 꼭대기 왼쪽.
 * map(알베도) · emissive(켜진 창) · rough · height → normal.
 */
function facadeTextures(w, floors, style, rr) {
  const H = GROUND_FLOOR + floors * FLOOR_H + 0.6;
  const cw = Math.round(w * PX), ch = Math.round(H * PX);
  const col = canvas(cw, ch), emi = canvas(cw, ch), rou = canvas(cw, ch), hei = canvas(cw, ch);
  const c = col.getContext('2d'), e = emi.getContext('2d'), r = rou.getContext('2d'), h = hei.getContext('2d');
  const Y = (m) => ch - m * PX;   // 지면 기준 높이(m) → 캔버스 y

  // 벽 바탕
  c.fillStyle = style.base; c.fillRect(0, 0, cw, ch);
  e.fillStyle = '#000'; e.fillRect(0, 0, cw, ch);
  r.fillStyle = '#9a9a9a'; r.fillRect(0, 0, cw, ch);
  h.fillStyle = '#808080'; h.fillRect(0, 0, cw, ch);
  if (style.kind === 'tile' || style.kind === 'brick') {
    const tw = style.tw * PX, th = style.th * PX;
    for (let y = 0, row = 0; y < ch; y += th, row++) {
      const off = style.kind === 'brick' || style.tw > style.th ? (row % 2) * tw * 0.5 : 0;
      for (let x = -off; x < cw; x += tw) {
        c.fillStyle = rr.pick(style.tint);
        c.globalAlpha = 0.55 + 0.45 * rr.next();
        c.fillRect(x + 0.6, y + 0.6, tw - 1.2, th - 1.2);
        c.globalAlpha = 1;
      }
    }
    c.strokeStyle = style.grout; h.strokeStyle = '#404040'; c.lineWidth = h.lineWidth = 1;
    for (let y = 0, row = 0; y < ch; y += th, row++) {
      c.beginPath(); c.moveTo(0, y); c.lineTo(cw, y); c.stroke();
      h.beginPath(); h.moveTo(0, y); h.lineTo(cw, y); h.stroke();
      const off = style.kind === 'brick' || style.tw > style.th ? (row % 2) * tw * 0.5 : 0;
      for (let x = -off; x < cw; x += tw) {
        c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + th); c.stroke();
        h.beginPath(); h.moveTo(x, y); h.lineTo(x, y + th); h.stroke();
      }
    }
  } else {
    noiseFill(c, cw, ch, cw * ch * 0.05, 2, 0.06, rr);
  }
  // 층 슬래브 띠(노출 콘크리트)
  for (let f = 0; f <= floors; f++) {
    const y0 = GROUND_FLOOR + f * FLOOR_H;
    c.fillStyle = '#8d8a84'; c.fillRect(0, Y(y0 + 0.12), cw, 0.28 * PX);
    h.fillStyle = '#a0a0a0'; h.fillRect(0, Y(y0 + 0.12), cw, 0.28 * PX);
  }
  // 옥상 난간 갓돌
  c.fillStyle = '#77736c'; c.fillRect(0, 0, cw, 0.22 * PX);
  // 1층: 상가 구간(실제 유리는 별도 지오메트리), 양쪽 기둥만 남긴다
  c.fillStyle = '#2b2b2c'; c.fillRect(0.25 * PX, Y(GROUND_FLOOR - 0.05), cw - 0.5 * PX, (GROUND_FLOOR - 0.05) * PX);
  r.fillStyle = '#606060'; r.fillRect(0.25 * PX, Y(GROUND_FLOOR - 0.05), cw - 0.5 * PX, (GROUND_FLOOR - 0.05) * PX);

  // 창
  const nWin = Math.max(1, Math.round((w - 0.8) / rr.range(2.0, 3.2)));
  const winW = Math.min(2.4, (w - 0.8) / nWin - 0.45);
  const lit = [];
  for (let f = 0; f < floors; f++) {
    const fy = GROUND_FLOOR + f * FLOOR_H;
    const signFloor = f === 0 && rr.chance(0.55) ? rr.pick(WINDOW_SIGNS) : null;
    for (let i = 0; i < nWin; i++) {
      const xc = 0.4 + (i + 0.5) * ((w - 0.8) / nWin);
      const x0 = (xc - winW / 2) * PX, wpx = winW * PX;
      const y0 = Y(fy + 2.35), hpx = 1.45 * PX;
      const isLit = rr.chance(0.42);
      const warm = rr.chance(0.7);
      // 프레임(알루미늄)
      c.fillStyle = '#a7aaad'; c.fillRect(x0 - 3, y0 - 3, wpx + 6, hpx + 6);
      h.fillStyle = '#c8c8c8'; h.fillRect(x0 - 3, y0 - 3, wpx + 6, hpx + 6);
      // 유리: 어두운 청회색 + 위쪽 하늘 반사 그라데이션
      const g = c.createLinearGradient(0, y0, 0, y0 + hpx);
      g.addColorStop(0, '#2c3540'); g.addColorStop(1, '#11161c');
      c.fillStyle = g; c.fillRect(x0, y0, wpx, hpx);
      h.fillStyle = '#5a5a5a'; h.fillRect(x0, y0, wpx, hpx);
      r.fillStyle = '#101010'; r.fillRect(x0, y0, wpx, hpx);
      if (isLit) {
        const base = warm ? [255, 196, 120] : [214, 236, 255];
        const kb = rr.range(0.55, 1.0);
        const eg = e.createLinearGradient(0, y0, 0, y0 + hpx);
        eg.addColorStop(0, `rgb(${base[0] * kb | 0},${base[1] * kb | 0},${base[2] * kb | 0})`);
        eg.addColorStop(1, `rgb(${base[0] * kb * 0.45 | 0},${base[1] * kb * 0.42 | 0},${base[2] * kb * 0.4 | 0})`);
        e.fillStyle = eg; e.fillRect(x0, y0, wpx, hpx);
        // 커튼/블라인드: 일부를 가린다
        const mode = rr.int(0, 2);
        if (mode === 0) {
          const cov = rr.range(0.2, 0.5) * wpx;
          e.fillStyle = 'rgba(40,20,10,0.65)'; e.fillRect(x0, y0, cov, hpx); e.fillRect(x0 + wpx - cov * 0.7, y0, cov * 0.7, hpx);
        } else if (mode === 1) {
          e.fillStyle = 'rgba(0,0,0,0.35)';
          for (let yy = y0; yy < y0 + hpx; yy += 4) e.fillRect(x0, yy, wpx, 1.6);
        }
        // 실내 형광등 반점과 그림자 실루엣
        e.fillStyle = 'rgba(255,255,255,0.35)'; e.fillRect(x0 + wpx * 0.3, y0 + 2, wpx * 0.4, 3);
        if (rr.chance(0.3)) { e.fillStyle = 'rgba(0,0,0,0.5)'; e.fillRect(x0 + rr.range(0.1, 0.7) * wpx, y0 + hpx * 0.45, wpx * 0.08, hpx * 0.55); }
        lit.push({ x: xc, y: fy + 1.6, warm });
      }
      // 창살(방범창)
      if (f === 0 && rr.chance(0.5)) {
        c.strokeStyle = '#2a2b2d'; c.lineWidth = 2; e.strokeStyle = '#000'; e.lineWidth = 2;
        for (let xx = x0 + 10; xx < x0 + wpx; xx += 12) { c.beginPath(); c.moveTo(xx, y0); c.lineTo(xx, y0 + hpx); c.stroke(); e.beginPath(); e.moveTo(xx, y0); e.lineTo(xx, y0 + hpx); e.stroke(); }
      }
      // 중간 문틀
      c.fillStyle = '#9b9ea1'; c.fillRect(x0 + wpx / 2 - 2, y0, 4, hpx);
      e.fillStyle = '#000'; e.fillRect(x0 + wpx / 2 - 2, y0, 4, hpx);
      // 창 유리의 시트 글자(2층 업종 표기)
      if (signFloor && i === 0) {
        const fs = Math.min(hpx * 0.62, (wpx * 1.6) / signFloor.length);
        for (const ctx2 of [c, e]) {
          ctx2.font = `${fs}px BHS, sans-serif`; ctx2.textAlign = 'center'; ctx2.textBaseline = 'middle';
          ctx2.fillStyle = ctx2 === c ? '#d8352a' : (isLit ? '#ff3a2a' : '#4a0905');
          ctx2.fillText(signFloor, x0 + wpx / 2, y0 + hpx / 2, wpx * 0.95);
        }
      }
      // 창 아래 빗물 얼룩
      const sg = c.createLinearGradient(0, y0 + hpx, 0, y0 + hpx + rr.range(0.6, 1.8) * PX);
      sg.addColorStop(0, 'rgba(20,18,15,0.35)'); sg.addColorStop(1, 'rgba(20,18,15,0)');
      c.fillStyle = sg; c.fillRect(x0 + wpx * 0.05, y0 + hpx + 4, wpx * 0.9, 1.8 * PX);
    }
  }
  // 전체 오염: 위에서 흘러내린 얼룩, 바닥 쪽 튀김 얼룩
  for (let i = 0; i < w * 3; i++) {
    const x = rr.next() * cw, len = rr.range(0.5, 4) * PX;
    const sg = c.createLinearGradient(0, 0, 0, len);
    sg.addColorStop(0, 'rgba(15,15,12,0.25)'); sg.addColorStop(1, 'rgba(15,15,12,0)');
    c.fillStyle = sg; c.fillRect(x, 0.2 * PX, rr.range(2, 8), len);
  }
  const bg = c.createLinearGradient(0, ch - 1.0 * PX, 0, ch);
  bg.addColorStop(0, 'rgba(10,10,10,0)'); bg.addColorStop(1, 'rgba(10,10,10,0.55)');
  c.fillStyle = bg; c.fillRect(0, ch - 1.0 * PX, cw, PX);
  noiseFill(r, cw, ch, cw * ch * 0.04, 2, 0.25, rr);

  return {
    map: tex(col), emissiveMap: tex(emi), roughnessMap: tex(rou, { srgb: false }),
    normalMap: tex(heightToNormal(hei, 2.2), { srgb: false }), height: H, lit,
  };
}

function plainWallMaterial(style, rr) {
  const cw = 256, ch = 256;
  const col = canvas(cw, ch);
  const c = col.getContext('2d');
  c.fillStyle = style.kind === 'paint' ? style.base : '#8a867f'; c.fillRect(0, 0, cw, ch);
  noiseFill(c, cw, ch, 9000, 2, 0.08, rr);
  for (let i = 0; i < 20; i++) {
    const x = rr.next() * cw;
    const g = c.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, 'rgba(10,10,10,0.25)'); g.addColorStop(1, 'rgba(10,10,10,0)');
    c.fillStyle = g; c.fillRect(x, 0, rr.range(3, 12), ch * rr.range(0.3, 1));
  }
  const t = tex(col, { repeat: true });
  t.repeat.set(2, 3);
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.72, metalness: 0 });
}

// ---------------------------------------------------------------------------------------------
// Signs and shopfronts
// ---------------------------------------------------------------------------------------------
const SHOPS = [
  { name: '모아24', type: 'store', bg: '#0e7c6c', fg: '#ffffff', sub: '24 HOURS', light: 0xe9fff8 },
  { name: '온새미로 커피', type: 'cafe', bg: '#24170f', fg: '#ffcf8a', sub: 'COFFEE & BAKERY', light: 0xffc27a },
  { name: '별빛분식', type: 'food', bg: '#ffd23a', fg: '#c01e1a', sub: '떡볶이 · 김밥 · 튀김', light: 0xffe2b0 },
  { name: '옛골호프', type: 'bar', bg: '#101d36', fg: '#ffb547', sub: '생맥주 · 치킨', light: 0xffb070 },
  { name: '해녀수산', type: 'food', bg: '#0b4c9e', fg: '#ffffff', sub: '활어회 · 매운탕', light: 0xd8ecff },
  { name: '골목약국', type: 'pharmacy', bg: '#f4f4f0', fg: '#118a3c', sub: 'PHARMACY', light: 0xf0fff4 },
  { name: '한별부동산', type: 'office', bg: '#1b3b78', fg: '#ffffff', sub: '매매 · 전세 · 월세', light: 0xe8f0ff },
  { name: '깔끔세탁', type: 'laundry', bg: '#e6f2ff', fg: '#1556b5', sub: '드라이 · 수선', light: 0xf2f8ff },
  { name: '만복식당', type: 'food', bg: '#9e1512', fg: '#fff1c2', sub: '백반 · 찌개 · 국밥', light: 0xffd9a0 },
  { name: '꽃담미용실', type: 'salon', bg: '#3a1030', fg: '#ff9ad5', sub: 'HAIR', light: 0xffe0f0 },
  { name: '소라문구', type: 'store', bg: '#f0a21a', fg: '#2a1a05', sub: '문구 · 완구', light: 0xfff2d6 },
  { name: '24시 해장국', type: 'food', bg: '#1b1b1b', fg: '#ff4a3a', sub: '뼈해장국 · 선지', light: 0xffd2a0 },
];
const VERTICAL_SIGNS = [
  { text: '노래연습장', bg: '#12062a', fg: '#ff4fd8', edge: '#19c3b1' },
  { text: 'PC방', bg: '#06162c', fg: '#4fd2ff', edge: '#ffffff' },
  { text: '당구장', bg: '#f5f2e8', fg: '#d0261c', edge: '#d0261c' },
  { text: '호프', bg: '#1a0d04', fg: '#ffb547', edge: '#ff5a4f' },
  { text: '치킨', bg: '#ffd400', fg: '#b01810', edge: '#b01810' },
  { text: '해장국', bg: '#8b0f0c', fg: '#ffffff', edge: '#ffd27a' },
  { text: '부동산', bg: '#1d3f86', fg: '#ffffff', edge: '#ffffff' },
  { text: '태권도', bg: '#ffffff', fg: '#1d3f86', edge: '#d0261c' },
  { text: '안경', bg: '#0e0e0e', fg: '#ffffff', edge: '#19c3b1' },
  { text: '여관', bg: '#2a0606', fg: '#ff3b2f', edge: '#ffb547' },
];

function fasciaTexture(shop, wMeters) {
  const cw = Math.min(2048, Math.round(wMeters * 110)), ch = 96;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  x.fillStyle = shop.bg; x.fillRect(0, 0, cw, ch);
  const g = x.createLinearGradient(0, 0, 0, ch);
  g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.18)');
  x.fillStyle = g; x.fillRect(0, 0, cw, ch);
  x.fillStyle = shop.fg; x.textBaseline = 'middle';
  x.font = `66px BHS, sans-serif`; x.textAlign = 'left';
  const nameW = Math.min(cw * 0.62, x.measureText(shop.name).width);
  x.fillText(shop.name, 22, ch * 0.54, cw * 0.62);
  x.font = `30px DoHyeon, sans-serif`; x.globalAlpha = 0.85;
  x.fillText(shop.sub, 22 + nameW + 26, ch * 0.56, cw - nameW - 60);
  x.globalAlpha = 1;
  x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 6; x.strokeRect(0, 0, cw, ch);
  return tex(c);
}

function verticalSignTexture(sign) {
  const chars = [...sign.text];
  const cw = 128, ch = Math.max(256, chars.length * 110 + 60);
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  x.fillStyle = sign.bg; x.fillRect(0, 0, cw, ch);
  x.strokeStyle = sign.edge; x.lineWidth = 7; x.strokeRect(6, 6, cw - 12, ch - 12);
  x.fillStyle = sign.fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  const fs = Math.min(96, (ch - 60) / chars.length * 0.92);
  x.font = `${fs}px BHS, sans-serif`;
  chars.forEach((ch1, i) => x.fillText(ch1, cw / 2, 30 + (i + 0.5) * ((ch - 60) / chars.length), cw - 24));
  return { t: tex(c), h: ch / cw };
}

function interiorTexture(shop, rr) {
  const cw = 512, ch = 256;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  const L = new THREE.Color(shop.light);
  const wall = `rgb(${L.r * 200 | 0},${L.g * 190 | 0},${L.b * 175 | 0})`;
  x.fillStyle = wall; x.fillRect(0, 0, cw, ch);
  // 천장 조명 띠
  const top = x.createLinearGradient(0, 0, 0, ch * 0.35);
  top.addColorStop(0, '#ffffff'); top.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = top; x.fillRect(0, 0, cw, ch * 0.35);
  if (shop.type === 'store' || shop.type === 'pharmacy') {
    for (let s = 0; s < 4; s++) {
      const y = 60 + s * 42;
      x.fillStyle = '#c9c9c4'; x.fillRect(0, y + 30, cw, 5);
      for (let px0 = 4; px0 < cw; px0 += rr.range(7, 16)) {
        x.fillStyle = `hsl(${rr.int(0, 360)},${rr.int(40, 85)}%,${rr.int(35, 65)}%)`;
        x.fillRect(px0, y + rr.range(4, 14), rr.range(5, 12), 30 - rr.range(4, 14) + 4);
      }
    }
  } else if (shop.type === 'laundry') {
    for (let i = 0; i < 5; i++) {
      x.fillStyle = '#e8e8e6'; x.fillRect(20 + i * 98, 120, 84, 120);
      x.fillStyle = '#5a6a78'; x.beginPath(); x.arc(62 + i * 98, 175, 28, 0, 6.283); x.fill();
      x.fillStyle = '#9fb4c6'; x.beginPath(); x.arc(62 + i * 98, 175, 20, 0, 6.283); x.fill();
    }
  } else {
    // 식당·카페·술집: 따뜻한 벽, 테이블과 사람 실루엣, 메뉴판
    x.fillStyle = 'rgba(80,40,20,0.55)'; x.fillRect(0, ch * 0.62, cw, ch * 0.38);
    for (let i = 0; i < 6; i++) {
      x.fillStyle = 'rgba(255,240,210,0.9)'; x.fillRect(20 + i * 84, 30, 60, 26);
      x.fillStyle = 'rgba(60,30,20,0.7)'; x.fillRect(26 + i * 84, 38, 48, 4);
    }
    for (let i = 0; i < 4; i++) {
      const tx0 = 30 + i * 125 + rr.range(-10, 10);
      x.fillStyle = 'rgba(70,35,18,0.9)'; x.fillRect(tx0, 170, 90, 10);
      if (rr.chance(0.7)) {
        x.fillStyle = 'rgba(25,18,14,0.85)';
        x.beginPath(); x.arc(tx0 + 20, 128, 12, 0, 6.283); x.fill(); x.fillRect(tx0 + 6, 140, 28, 36);
      }
      if (rr.chance(0.6)) {
        x.fillStyle = 'rgba(25,18,14,0.85)';
        x.beginPath(); x.arc(tx0 + 72, 132, 11, 0, 6.283); x.fill(); x.fillRect(tx0 + 60, 143, 26, 33);
      }
    }
  }
  // 유리에 붙은 시트 글자와 반사 줄
  x.fillStyle = 'rgba(255,255,255,0.14)';
  for (let i = 0; i < 3; i++) { x.save(); x.translate(rr.range(0, cw), 0); x.rotate(0.3); x.fillRect(0, -50, 22, ch * 1.6); x.restore(); }
  x.font = '30px DoHyeon, sans-serif'; x.fillStyle = shop.bg; x.textAlign = 'center';
  x.fillText(shop.name, cw / 2, ch - 22);
  x.filter = 'blur(1.2px)'; x.drawImage(c, 0, 0); x.filter = 'none';
  return tex(c);
}

/** 뒷벽: 업종별 벽면(선반·메뉴판·세탁기). 사람·테이블은 중간 레이어에. */
function backWallTexture(shop, rr) {
  const cw = 512, ch = 256;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  const warm = ['food', 'bar', 'cafe'].includes(shop.type);
  x.fillStyle = warm ? '#b98a5e' : '#d9dbd6'; x.fillRect(0, 0, cw, ch);
  if (warm) {
    x.fillStyle = '#6b4128'; x.fillRect(0, ch * 0.55, cw, ch * 0.45);          // 나무 징두리 벽
    for (let i = 0; i < 7; i++) {                                                // 메뉴판
      x.fillStyle = '#f4ead2'; x.fillRect(14 + i * 72, 36, 60, 34);
      x.fillStyle = '#7a2a18'; x.fillRect(20 + i * 72, 44, 40, 5); x.fillRect(20 + i * 72, 56, 28, 4);
    }
    if (shop.type === 'bar' || shop.type === 'cafe') {
      x.fillStyle = '#2a1a10'; x.fillRect(40, 100, cw - 80, 26);                 // 술병 선반
      for (let px0 = 46; px0 < cw - 50; px0 += 9) { x.fillStyle = `hsl(${rr.int(20, 140)},60%,${rr.int(25, 50)}%)`; x.fillRect(px0, 82, 6, 18); }
    }
  } else if (shop.type === 'laundry') {
    for (let i = 0; i < 5; i++) {
      x.fillStyle = '#eeeeec'; x.fillRect(20 + i * 98, 110, 84, 130);
      x.fillStyle = '#3f4a55'; x.beginPath(); x.arc(62 + i * 98, 172, 30, 0, 6.283); x.fill();
      x.fillStyle = '#8fa6ba'; x.beginPath(); x.arc(62 + i * 98, 172, 21, 0, 6.283); x.fill();
    }
  } else {
    for (let sft = 0; sft < 5; sft++) {                                         // 벽 진열대
      const y = 30 + sft * 44;
      x.fillStyle = '#b9bbb6'; x.fillRect(0, y + 34, cw, 5);
      for (let px0 = 2; px0 < cw; px0 += rr.range(6, 14)) {
        const hh = rr.range(14, 30);
        x.fillStyle = `hsl(${rr.int(0, 360)},${rr.int(35, 80)}%,${rr.int(30, 62)}%)`;
        x.fillRect(px0, y + 34 - hh, rr.range(5, 11), hh);
      }
    }
    if (shop.type === 'pharmacy') { x.fillStyle = '#16a34a'; x.fillRect(cw / 2 - 14, 4, 28, 70); x.fillRect(cw / 2 - 35, 25, 70, 28); }
  }
  return tex(c);
}
/** 중간 레이어(알파): 진열대 곤돌라, 테이블과 앉은 사람, 카운터. */
function midLayerTexture(shop, rr) {
  const cw = 512, ch = 256;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  if (shop.type === 'store' || shop.type === 'pharmacy') {
    for (const [x0, x1] of [[20, 230], [290, 490]]) {
      x.fillStyle = '#9a9c98'; x.fillRect(x0, ch - 120, x1 - x0, 120);
      for (let r0 = 0; r0 < 3; r0++) {
        for (let px0 = x0 + 3; px0 < x1 - 4; px0 += rr.range(6, 12)) {
          const hh = rr.range(14, 26);
          x.fillStyle = `hsl(${rr.int(0, 360)},${rr.int(40, 85)}%,${rr.int(35, 65)}%)`;
          x.fillRect(px0, ch - 120 + r0 * 38 + 36 - hh, rr.range(5, 10), hh);
        }
      }
    }
  } else if (['food', 'bar', 'cafe'].includes(shop.type)) {
    for (let i = 0; i < 3; i++) {
      const tx0 = 40 + i * 160 + rr.range(-15, 15);
      x.fillStyle = '#5a3a22'; x.fillRect(tx0, ch - 78, 110, 9);                  // 테이블 상판
      x.fillStyle = '#3a2416'; x.fillRect(tx0 + 50, ch - 70, 10, 70);
      for (const sx of [12, 88]) {
        if (!rr.chance(0.7)) continue;
        const sh = rr.range(0.9, 1.08);
        x.fillStyle = `rgb(${rr.int(30, 70)},${rr.int(28, 55)},${rr.int(28, 50)})`;
        x.beginPath(); x.ellipse(tx0 + sx, ch - 128 * sh, 13, 15, 0, 0, 6.283); x.fill();     // 머리
        x.beginPath(); x.moveTo(tx0 + sx - 22, ch - 72); x.quadraticCurveTo(tx0 + sx - 20, ch - 112 * sh, tx0 + sx, ch - 112 * sh);
        x.quadraticCurveTo(tx0 + sx + 20, ch - 112 * sh, tx0 + sx + 22, ch - 72); x.fill();   // 어깨·몸
      }
      x.fillStyle = 'rgba(230,230,220,0.9)';
      x.fillRect(tx0 + 30, ch - 86, 12, 8); x.fillRect(tx0 + 66, ch - 85, 10, 7);           // 그릇·잔
    }
  } else {
    x.fillStyle = '#7d7f7c'; x.fillRect(cw * 0.25, ch - 90, cw * 0.5, 90);                    // 카운터
    x.fillStyle = '#2b2d30'; x.fillRect(cw * 0.42, ch - 125, 60, 36);                         // 모니터
  }
  const t = tex(c);
  return t;
}
/** 유리 시트지: 상호, 영업시간, 손잡이 쪽 문구. */
function glassDecalTexture(shop, rr) {
  const cw = 512, ch = 256;
  const c = canvas(cw, ch);
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(255,255,255,0.9)'; x.textAlign = 'center';
  x.font = '22px DoHyeon, sans-serif';
  x.fillText(shop.sub, cw * 0.27, ch * 0.62);
  x.font = '16px DoHyeon, sans-serif';
  x.fillText(rr.chance(0.5) ? '영업시간 10:00 - 02:00' : '연중무휴 24시간', cw * 0.27, ch * 0.70);
  x.fillStyle = 'rgba(255,255,255,0.75)'; x.fillRect(cw * 0.56, ch * 0.5, 50, 18);
  x.fillStyle = 'rgba(20,20,20,0.9)'; x.font = '14px DoHyeon, sans-serif'; x.fillText('당기세요', cw * 0.56 + 25, ch * 0.5 + 14);
  return tex(c);
}

const INTERIOR_VS = /* glsl */`
  #include <common>
  #include <fog_pars_vertex>
  varying vec3 vP; varying vec3 vD; varying vec2 vUv;
  void main(){
    vec3 camL = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    vP = position; vD = position - camL; vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const INTERIOR_FS = /* glsl */`
  #include <common>
  #include <fog_pars_fragment>
  uniform vec2 uSize; uniform float uDepth; uniform float uMidZ; uniform vec3 uLight; uniform float uBright; uniform float uWarm;
  uniform sampler2D tBack; uniform sampler2D tMid; uniform sampler2D tGlass;
  varying vec3 vP; varying vec3 vD; varying vec2 vUv;
  float ih(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
  void main(){
    vec3 d = normalize(vD); vec3 p = vP;
    vec2 hs = uSize * 0.5;
    float tx = ((d.x > 0.0 ? hs.x : -hs.x) - p.x) / d.x;
    float ty = ((d.y > 0.0 ? hs.y : -hs.y) - p.y) / d.y;
    float tz = (-uDepth - p.z) / min(d.z, -1e-4);
    float t = min(min(tx, ty), tz);
    vec3 h = p + d * t;
    float depthK = clamp(-h.z / uDepth, 0.0, 1.0);
    vec3 col;
    if (t == tz) {
      col = texture2D(tBack, vec2(h.x / uSize.x + 0.5, h.y / uSize.y + 0.5)).rgb;
    } else if (t == ty && d.y < 0.0) {
      vec2 g = floor(h.xz * 2.2);
      float chk = mod(g.x + g.y, 2.0);
      col = mix(vec3(0.62, 0.6, 0.56), vec3(0.5, 0.48, 0.45), chk) * mix(0.9, 1.0, ih(g));
      // 천장 조명이 바닥 광택에 비친다
      float strip = smoothstep(0.1, 0.0, abs(fract(-h.z * 0.75) - 0.5)) * smoothstep(hs.x * 0.6, hs.x * 0.3, abs(h.x));
      col += vec3(1.0) * strip * 0.6;
    } else if (t == ty) {
      col = vec3(0.32);
      float panel = step(abs(fract(-h.z * 0.75) - 0.5), 0.11) * step(abs(h.x), hs.x * 0.55);
      col += vec3(5.0) * panel;
    } else {
      col = texture2D(tBack, vec2(fract(-h.z / uDepth * 0.7 + (d.x > 0.0 ? 0.3 : 0.0)), h.y / uSize.y + 0.5)).rgb * 0.78;
    }
    // 중간 레이어
    float tm = (-uMidZ - p.z) / min(d.z, -1e-4);
    if (tm < t) {
      vec3 hm = p + d * tm;
      vec2 mu = vec2(hm.x / uSize.x + 0.5, hm.y / uSize.y + 0.5);
      vec4 m = texture2D(tMid, mu);
      if (m.a > 0.5 && mu.x > 0.0 && mu.x < 1.0) { col = m.rgb; depthK = uMidZ / uDepth; }
    }
    // 실내 조명: 천장에 가까울수록 밝고, 구석은 어둡다
    float occl = smoothstep(0.0, 0.6, hs.x - abs(h.x)) * 0.35 + 0.65;
    occl *= mix(1.0, 0.72, depthK) * mix(0.75, 1.05, clamp((h.y + hs.y) / uSize.y, 0.0, 1.0));
    col *= uLight * uBright * occl;
    // 유리: 프레넬 반사(밤 거리의 어두운 반영) + 얼룩 + 시트지
    float F = 0.04 + 0.96 * pow(1.0 - abs(d.z), 5.0);
    vec3 refl = vec3(0.018, 0.02, 0.026) + vec3(0.06, 0.04, 0.025) * smoothstep(0.3, 0.9, vUv.y);
    col = mix(col, refl, F);
    float smudge = ih(floor(vUv * vec2(60.0, 30.0)));
    col *= 0.93 + 0.07 * smudge;
    vec4 gd = texture2D(tGlass, vUv);
    col = mix(col, gd.rgb * uLight * 0.9, gd.a * 0.85);
    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
  }`;

function makeInterior(w, h, shop, rr) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uSize: { value: new THREE.Vector2(w, h) }, uDepth: { value: rr.range(3.5, 5.5) }, uMidZ: { value: rr.range(1.4, 2.2) },
      uLight: { value: new THREE.Color(shop.light) }, uBright: { value: rr.range(0.75, 1.05) }, uWarm: { value: 0 },
      tBack: { value: null }, tMid: { value: null }, tGlass: { value: null },
    }]),
    vertexShader: INTERIOR_VS, fragmentShader: INTERIOR_FS, fog: true,
  });
  mat.uniforms.tBack.value = backWallTexture(shop, rr);
  mat.uniforms.tMid.value = midLayerTexture(shop, rr);
  mat.uniforms.tGlass.value = glassDecalTexture(shop, rr);
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
}

function shutterTexture(rr) {
  const cw = 256, ch = 256;
  const c = canvas(cw, ch), hc = canvas(cw, ch);
  const x = c.getContext('2d'), h = hc.getContext('2d');
  x.fillStyle = '#7b7f84'; x.fillRect(0, 0, cw, ch);
  for (let y = 0; y < ch; y += 8) {
    const g = h.createLinearGradient(0, y, 0, y + 8);
    g.addColorStop(0, '#202020'); g.addColorStop(0.5, '#e0e0e0'); g.addColorStop(1, '#202020');
    h.fillStyle = g; h.fillRect(0, y, cw, 8);
    x.fillStyle = `rgba(0,0,0,${0.08 + 0.1 * rr.next()})`; x.fillRect(0, y + 6, cw, 2);
  }
  noiseFill(x, cw, ch, 4000, 2, 0.15, rr);
  // 녹 얼룩
  for (let i = 0; i < 8; i++) { x.fillStyle = 'rgba(110,60,30,0.18)'; x.fillRect(rr.next() * cw, ch * rr.range(0.6, 1), rr.range(10, 40), ch); }
  return { map: tex(c), normalMap: tex(heightToNormal(hc, 3), { srgb: false }) };
}

// ---------------------------------------------------------------------------------------------
// Building factory (로컬 좌표: 파사드가 +Z, z=0 평면, 폭은 x축)
// ---------------------------------------------------------------------------------------------
const shopPool = [...SHOPS];
const vsignPool = [...VERTICAL_SIGNS];
const flicker = [];        // 깜빡이는 간판 재질
const pointLights = [];

function addLight(group, local, color, intensity, distance, important = true) {
  const l = new THREE.PointLight(color, intensity, distance, 2);
  l.position.copy(local);
  group.add(l);
  pointLights.push(l);
  if (important) lightData.pending.push({ l, color: new THREE.Color(color), k: intensity });
  return l;
}
lightData.pending = [];

function makeBuilding(w, floors, rr, opts = {}) {
  const g = new THREE.Group();
  const style = rr.pick(WALL_STYLES);
  const f = facadeTextures(w, floors, style, rr);
  const D = opts.depth ?? 11;
  const H = f.height;
  const facadeMat = new THREE.MeshStandardMaterial({
    map: f.map, normalMap: f.normalMap, roughnessMap: f.roughnessMap, emissiveMap: f.emissiveMap,
    emissive: 0xffffff, emissiveIntensity: 1.5, roughness: 0.75, metalness: 0.0, envMapIntensity: 0.6,
  });
  const side = plainWallMaterial(style, rr);
  const roof = new THREE.MeshStandardMaterial({ color: 0x2f4a38, roughness: 0.6 });   // 초록 방수 옥상
  const box = new THREE.Mesh(new THREE.BoxGeometry(w, H, D), [side, side, roof, side, facadeMat, side]);
  box.position.set(0, H / 2, -D / 2);
  g.add(box);

  // 1층 상가
  const open = !opts.closed && rr.chance(0.8);
  const shopW = w - 0.6;
  if (open) {
    const shop = shopPool.length ? shopPool.splice(rr.int(0, shopPool.length - 1), 1)[0] : rr.pick(SHOPS);
    const glass = makeInterior(shopW, 2.75, shop, rr);
    glass.position.set(0, 0.15 + 1.375, 0.03);
    g.add(glass);
    // 출입문 틀(검은 알루미늄)
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.35, metalness: 0.6 });
    const frame = new THREE.Mesh(mergeGeometries([
      new THREE.BoxGeometry(shopW + 0.12, 0.08, 0.1).translate(0, 2.92, 0.05),
      new THREE.BoxGeometry(shopW + 0.12, 0.15, 0.1).translate(0, 0.08, 0.05),
      new THREE.BoxGeometry(0.07, 2.9, 0.1).translate(-shopW / 2, 1.45, 0.05),
      new THREE.BoxGeometry(0.07, 2.9, 0.1).translate(shopW / 2, 1.45, 0.05),
      new THREE.BoxGeometry(0.06, 2.75, 0.08).translate(shopW * rr.range(-0.2, 0.2), 1.5, 0.06),
    ]), frameMat);
    g.add(frame);
    // 간판(가로)
    const ft = fasciaTexture(shop, shopW);
    const fmat = new THREE.MeshStandardMaterial({ map: ft, emissiveMap: ft, emissive: 0xffffff, emissiveIntensity: rr.range(2.2, 3.6), roughness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d1e20, roughness: 0.5, metalness: 0.4 });
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(shopW + 0.2, 0.86, 0.28), [dark, dark, dark, dark, fmat, dark]);
    fascia.position.set(0, 3.38, 0.16);
    g.add(fascia);
    if (rr.chance(0.18)) flicker.push({ mat: fmat, base: fmat.emissiveIntensity, seed: rr.next() * 100 });
    // 가게 불빛이 길로 번진다
    addLight(g, new THREE.Vector3(0, 1.9, 1.4), shop.light, rr.range(2.5, 4.5), 10, true);
    // 가게 앞 물건: 입간판, 플라스틱 상자
    if (rr.chance(0.6)) {
      const abT = verticalSignTexture({ text: shop.name.replace(/\s/g, '').slice(0, 4), bg: shop.bg, fg: shop.fg, edge: shop.fg }).t;
      const abM = new THREE.MeshStandardMaterial({ map: abT, emissiveMap: abT, emissive: 0xffffff, emissiveIntensity: 1.4, roughness: 0.3 });
      const abD = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.4 });
      const ab = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 0.5), [abM, abM, abD, abD, abD, abD]);
      ab.position.set(rr.range(-shopW / 3, shopW / 3), 0.5, 0.75);
      ab.rotation.y = rr.range(-0.4, 0.4);
      g.add(ab);
    }
  } else {
    const st = shutterTexture(rr);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(shopW, 2.9), new THREE.MeshStandardMaterial({ ...st, roughness: 0.45, metalness: 0.7 }));
    sh.position.set(0, 1.45, 0.02);
    g.add(sh);
    const box2 = new THREE.Mesh(new THREE.BoxGeometry(shopW + 0.1, 0.4, 0.35), new THREE.MeshStandardMaterial({ color: 0x5d6064, roughness: 0.5, metalness: 0.6 }));
    box2.position.set(0, 3.1, 0.17);
    g.add(box2);
  }

  // 돌출 간판(세로) — 골목을 따라 볼 때 가장 잘 보인다
  if (floors >= 2 && vsignPool.length && rr.chance(0.85)) {
    const s = vsignPool.splice(rr.int(0, vsignPool.length - 1), 1)[0];
    const vt = verticalSignTexture(s);
    const sw = 0.72, sh = Math.min(sw * vt.h, (floors - 0.4) * FLOOR_H);
    const on = rr.chance(0.88);
    const smat = new THREE.MeshStandardMaterial({ map: vt.t, emissiveMap: vt.t, emissive: 0xffffff, emissiveIntensity: on ? rr.range(2.8, 4.5) : 0.05, roughness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.5 });
    const vs = new THREE.Mesh(new THREE.BoxGeometry(0.2, sh, sw), [smat, smat, dark, dark, dark, dark]);
    // 박스의 ±x 면이 간판 면. 파사드(+z)에서 수직으로 튀어나온다.
    vs.rotation.y = Math.PI / 2;
    const xEdge = (opts.signLeft ? -1 : 1) * (w / 2 - 0.5);
    vs.position.set(xEdge, GROUND_FLOOR + 0.6 + sh / 2, sw / 2 + 0.12);
    g.add(vs);
    // 브래킷
    const br = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, sw + 0.15), dark);
    br.position.set(xEdge, GROUND_FLOOR + 0.6 + sh + 0.05, (sw + 0.15) / 2);
    g.add(br);
    if (on) {
      if (rr.chance(0.25)) flicker.push({ mat: smat, base: smat.emissiveIntensity, seed: rr.next() * 100 });
      const c = new THREE.Color(s.fg).lerp(new THREE.Color(s.bg), 0.3);
      addLight(g, new THREE.Vector3(xEdge, GROUND_FLOOR + 0.6 + sh * 0.5, sw + 0.7), c, 3.2, 9, true);
    }
  }

  // 벽면 설비: 실외기, 노란 가스관, 전기 계량함
  const acMat = new THREE.MeshStandardMaterial({ color: 0xcfd0cc, roughness: 0.55 });
  const grill = new THREE.MeshStandardMaterial({ color: 0x2a2b2c, roughness: 0.7 });
  for (let fl = 1; fl < floors; fl++) {
    if (!rr.chance(0.55)) continue;
    const ac = new THREE.Group();
    ac.add(new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.6, 0.3), acMat));
    const fan = new THREE.Mesh(new THREE.CircleGeometry(0.22, 20), grill);
    fan.position.set(0.12, 0, 0.152);
    ac.add(fan);
    ac.position.set(rr.range(-w / 2 + 0.6, w / 2 - 0.6), GROUND_FLOOR + (fl - 1) * FLOOR_H + 0.75, 0.2);
    g.add(ac);
  }
  const gasMat = new THREE.MeshStandardMaterial({ color: 0xd9a514, roughness: 0.45, metalness: 0.2 });
  const gx = (rr.chance(0.5) ? -1 : 1) * (w / 2 - 0.18);
  const gas = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, H - 0.6, 8), gasMat);
  gas.position.set(gx, (H - 0.6) / 2, 0.06);
  g.add(gas);
  const gasH = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, w * 0.8, 8), gasMat);
  gasH.rotation.z = Math.PI / 2;
  gasH.position.set(0, GROUND_FLOOR + 0.35, 0.06);
  g.add(gasH);

  // 옥상: 물탱크, 옥탑방, 안테나 — 하늘을 배경으로 실루엣
  const tMat = new THREE.MeshStandardMaterial({ color: 0x9aa7ad, roughness: 0.5 });
  if (rr.chance(0.6)) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 1.4, 16), tMat);
    tank.position.set(rr.range(-w / 2 + 1, w / 2 - 1), H + 0.7, -rr.range(1.5, D - 1.5));
    g.add(tank);
  }
  if (rr.chance(0.4)) {
    const ok = new THREE.Mesh(new THREE.BoxGeometry(Math.min(4, w * 0.6), 2.4, 3.2), side);
    ok.position.set(rr.range(-w / 4, w / 4), H + 1.2, -rr.range(2.5, D - 2.5));
    g.add(ok);
    if (rr.chance(0.6)) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.7), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.4).multiplyScalar(2.5) }));
      win.position.set(ok.position.x, H + 1.5, ok.position.z + 1.61);
      g.add(win);
    }
  }
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 3, 6), grill);
  ant.position.set(rr.range(-w / 2 + 0.5, w / 2 - 0.5), H + 1.5, -rr.range(1, D - 1));
  g.add(ant);

  // 켜진 창 몇 개는 실제 광원으로(골목 벽을 비춘다)
  const litPick = f.lit.filter(() => rr.chance(0.12)).slice(0, 1);
  for (const L of litPick) addLight(g, new THREE.Vector3(L.x - w / 2, L.y, 0.9), L.warm ? 0xffc080 : 0xdcecff, 1.6, 7, false);

  g.userData.height = H;
  return g;
}

// ---------------------------------------------------------------------------------------------
// Street furniture: 콘크리트 전봇대 + 나트륨 가로등 + 전선
// ---------------------------------------------------------------------------------------------
const halos = [];
let haloTex = null;
function haloTexture() {
  if (haloTex) return haloTex;
  const c = canvas(128, 128);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.15, 'rgba(255,255,255,0.45)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.08)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  haloTex = tex(c);
  return haloTex;
}
function addHalo(pos, color, size, k) {
  const m = new THREE.SpriteMaterial({ map: haloTexture(), color: new THREE.Color(color).multiplyScalar(k), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const s = new THREE.Sprite(m);
  s.position.copy(pos);
  s.scale.setScalar(size);
  scene.add(s);
  halos.push(s);
  return s;
}

function lightConeMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 } },
    vertexShader: /* glsl */`varying float vH; varying vec3 vN; varying vec3 vV;
      void main(){ vH = uv.y; vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */`uniform vec3 uColor; varying float vH; varying vec3 vN; varying vec3 vV;
      void main(){ float rim = pow(abs(dot(vN, vV)), 1.6);
        float a = rim * pow(vH, 1.4) * 0.065;
        gl_FragColor = vec4(uColor * a, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

const concrete = (() => {
  const c = canvas(64, 256);
  const x = c.getContext('2d');
  x.fillStyle = '#8d8b86'; x.fillRect(0, 0, 64, 256);
  noiseFill(x, 64, 256, 3000, 2, 0.15, rng(5));
  for (let i = 0; i < 9; i++) { x.fillStyle = 'rgba(240,240,230,0.5)'; x.fillRect(0, 150 + i * 4, 64, 2); }
  x.fillStyle = 'rgba(20,20,20,0.3)'; x.fillRect(0, 230, 64, 26);
  return new THREE.MeshStandardMaterial({ map: tex(c), roughness: 0.65 });
})();

const poles = [];
function makePole(x, z, s, withLamp) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const H = 10.5;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, H, 14), concrete);
  shaft.position.y = H / 2;
  g.add(shaft);
  const dark = new THREE.MeshStandardMaterial({ color: 0x232426, roughness: 0.6, metalness: 0.5 });
  // 완금(크로스암)과 애자
  const arm = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 0.1), dark);
  arm.position.y = 9.9;
  arm.rotation.y = Math.PI / 2;
  g.add(arm);
  const ins = new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.3 });
  const tips = [];
  for (const dz of [-0.95, 0, 0.95]) {
    const i1 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.22, 8), ins);
    i1.position.set(0, 10.06, dz);
    g.add(i1);
    tips.push(new THREE.Vector3(x, 10.15, z + dz));
  }
  // 변압기
  if (R.chance(0.6)) {
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.95, 16), new THREE.MeshStandardMaterial({ color: 0x8e9599, roughness: 0.45, metalness: 0.4 }));
    tr.position.set(-s * 0.42, 8.1, 0);
    g.add(tr);
  }
  // 통신 케이블 지지점
  const telecom = new THREE.Vector3(x, 6.6, z);
  let lampPos = null;
  if (withLamp) {
    const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.7, 8), dark);
    armL.rotation.z = Math.PI / 2;
    armL.position.set(-s * 0.85, 7.4, 0);
    g.add(armL);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.3), dark);
    head.position.set(-s * 1.65, 7.35, 0);
    g.add(head);
    const bulb = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.22), new THREE.MeshBasicMaterial({ color: SODIUM.clone().multiplyScalar(45) }));
    bulb.rotation.x = Math.PI / 2;
    bulb.position.set(-s * 1.65, 7.27, 0);
    g.add(bulb);
    lampPos = new THREE.Vector3(x - s * 1.65, 7.2, z);
    const l = new THREE.PointLight(SODIUM, 55, 34, 2);
    l.position.set(-s * 1.65, 7.1, 0);
    g.add(l);
    pointLights.push(l);
    lightData.pending.push({ l, color: SODIUM.clone(), k: 55 });
    addHalo(lampPos.clone().add(new THREE.Vector3(0, -0.1, 0)), SODIUM, 2.6, 2.2);
    addHalo(lampPos.clone().add(new THREE.Vector3(0, -0.1, 0)), SODIUM, 9, 0.35);
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 3.2, 7.2, 24, 1, true), lightConeMaterial(SODIUM));
    cone.position.set(lampPos.x, 3.6, z);
    scene.add(cone);
  }
  scene.add(g);
  poles.push({ tips, telecom, lampPos, x, z, s });
  return g;
}

const wireMat = new THREE.MeshStandardMaterial({ color: 0x101112, roughness: 0.5, metalness: 0.3 });
function wire(a, b, sag, radius = 0.012) {
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const p = a.clone().lerp(b, t);
    p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
  }
  const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, radius, 5, false), wireMat);
  scene.add(m);
  return m;
}

// ---------------------------------------------------------------------------------------------
// Rain
// ---------------------------------------------------------------------------------------------
function makeRain(count) {
  const pos = new Float32Array(count * 2 * 3);
  const end = new Float32Array(count * 2);
  const rr = rng(77);
  for (let i = 0; i < count; i++) {
    const x = rr.range(-14, 14), y = rr.range(0, 16), z = rr.range(-46, 8);
    for (let k = 0; k < 2; k++) {
      pos.set([x, y, z], (i * 2 + k) * 3);
      end[i * 2 + k] = k;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uAnchor: { value: new THREE.Vector3() },
      uLightPos: { value: Array.from({ length: LIGHTS_MAX }, () => new THREE.Vector3(0, -100, 0)) },
      uLightCol: { value: Array.from({ length: LIGHTS_MAX }, () => new THREE.Color(0, 0, 0)) },
    },
    vertexShader: /* glsl */`
      #define LN ${LIGHTS_MAX}
      attribute float aEnd; uniform float uTime; uniform vec3 uAnchor;
      uniform vec3 uLightPos[LN]; uniform vec3 uLightCol[LN];
      varying vec3 vCol; varying float vEnd;
      void main(){
        vec3 p = position;
        float speed = 9.5 + fract(p.x * 13.7) * 2.0;
        p.y = mod(p.y - uTime * speed, 16.0);
        vec3 w = p + vec3(uAnchor.x, 0.0, uAnchor.z);
        w.x = uAnchor.x + mod(w.x - uAnchor.x + 14.0, 28.0) - 14.0;
        vec3 dir = normalize(vec3(0.08, -1.0, 0.03));
        w += dir * aEnd * 0.42;
        vec3 c = vec3(0.012);
        for (int i = 0; i < LN; i++) {
          vec3 d = uLightPos[i] - w;
          c += uLightCol[i] / (1.0 + dot(d, d) * 1.2);
        }
        vCol = c; vEnd = aEnd;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */`varying vec3 vCol; varying float vEnd;
      void main(){ float a = mix(0.25, 1.0, vEnd); gl_FragColor = vec4(vCol * a * 0.55, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  return lines;
}

// 화면 앞쪽을 스치는 굵은 빗방울(카메라 가까이, 흐린 줄)
function makeNearRain(count) {
  const geo = new THREE.PlaneGeometry(0.006, 0.5);
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.22, 0.2), transparent: true, opacity: 0.12, depthWrite: false, blending: THREE.AdditiveBlending });
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const rr = rng(91);
  inst.userData.seeds = Array.from({ length: count }, () => [rr.range(-2.5, 2.5), rr.range(0, 4), rr.range(-4, -0.8), rr.range(8, 12)]);
  inst.frustumCulled = false;
  return inst;
}

// ---------------------------------------------------------------------------------------------
// Distant backdrop: 판상형 아파트 단지 + 붉은 십자가
// ---------------------------------------------------------------------------------------------
function makeApartments() {
  const g = new THREE.Group();
  const rr = rng(33);
  for (let b = 0; b < 5; b++) {
    const floors = rr.int(14, 22), units = rr.int(8, 14);
    const cw = units * 24, ch = floors * 16;
    const c = canvas(cw, ch);
    const x = c.getContext('2d');
    x.fillStyle = '#0d0e12'; x.fillRect(0, 0, cw, ch);
    for (let f = 0; f < floors; f++) {
      for (let u = 0; u < units; u++) {
        const on = rr.chance(0.38);
        x.fillStyle = on ? (rr.chance(0.75) ? `rgba(255,${rr.int(170, 205)},${rr.int(100, 140)},1)` : 'rgba(210,230,255,1)') : 'rgba(20,22,28,1)';
        x.fillRect(u * 24 + 3, f * 16 + 4, 17, 8);
      }
    }
    // 측벽의 단지 동 번호
    const t = tex(c);
    const mat = new THREE.MeshBasicMaterial({ map: t, fog: false, color: new THREE.Color(0.55, 0.5, 0.48) });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(units * 3.4, floors * 2.8), mat);
    m.position.set(-150 + b * 70 + rr.range(-10, 10), floors * 1.4 - 4, -340 - rr.range(0, 80));
    g.add(m);
  }
  // 안개에 묻힌 빛: 아파트 앞 반투명 안개 평면
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(900, 120), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.042, 0.036), transparent: true, opacity: 0.82, fog: false, depthWrite: false }));
  haze.position.set(0, 50, -300);
  g.add(haze);
  return g;
}

function makeCross(pos) {
  const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.06, 0.04).multiplyScalar(14) });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.6, 0.18), red));
  const h = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.18, 0.18), red);
  h.position.y = 0.5;
  g.add(h);
  g.position.copy(pos);
  scene.add(g);
  addHalo(pos.clone().add(new THREE.Vector3(0, 0.3, 0)), 0xff2010, 5, 0.6);
}

// ---------------------------------------------------------------------------------------------
// Pojangmacha (주황 포장마차)
// ---------------------------------------------------------------------------------------------
function makePocha(x, z) {
  const W = 2.6, H = 2.15, L = 5.0;
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const tc = canvas(256, 256);
  const tcx = tc.getContext('2d');
  tcx.fillStyle = '#e8590c'; tcx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 300; i++) { tcx.fillStyle = `rgba(90,20,0,${Math.random() * 0.18})`; tcx.fillRect(Math.random() * 256, Math.random() * 256, 2, 26); }
  for (let y = 0; y < 256; y += 32) { tcx.fillStyle = 'rgba(0,0,0,0.12)'; tcx.fillRect(0, y, 256, 2); }   // 비닐 접힘 자국
  const tarpT = tex(tc, { repeat: true });
  const tarp = new THREE.MeshStandardMaterial({ map: tarpT, emissiveMap: tarpT, emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.35, side: THREE.DoubleSide });
  // 지붕: 박공 프리즘
  const tri = new THREE.Shape();
  tri.moveTo(-W / 2 - 0.15, 0); tri.lineTo(W / 2 + 0.15, 0); tri.lineTo(0, 0.75); tri.closePath();
  const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: L + 0.3, bevelEnabled: false }), tarp);
  roof.position.set(0, H, -(L + 0.3) / 2);
  g.add(roof);
  // 양 끝 벽(상호가 쓰인 면이 골목 입구 쪽)
  const sc = canvas(512, 256);
  const sx = sc.getContext('2d');
  sx.drawImage(tc, 0, 0, 512, 256);
  sx.font = '92px BHS, sans-serif'; sx.fillStyle = '#fff3d0'; sx.textAlign = 'center'; sx.textBaseline = 'middle';
  sx.fillText('옛골 포차', 256, 100, 480);
  sx.font = '38px DoHyeon, sans-serif'; sx.fillText('꼼장어 · 어묵탕 · 닭발', 256, 185, 480);
  const st = tex(sc);
  const endMat = new THREE.MeshStandardMaterial({ map: st, emissiveMap: st, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.35, side: THREE.DoubleSide });
  for (const sz of [1, -1]) {
    const e = new THREE.Mesh(new THREE.PlaneGeometry(W, H), endMat);
    if (sz < 0) e.rotation.y = Math.PI;
    e.position.set(0, H / 2, sz * L / 2);
    g.add(e);
  }
  // 골목 쪽 면: 투명 비닐 너머로 보이는 실내(인테리어 매핑)
  const pochaShop = { name: '옛골 포차', type: 'bar', bg: '#e8590c', fg: '#fff3d0', sub: '꼼장어 · 어묵탕', light: 0xffa868 };
  const front = makeInterior(L, H, pochaShop, rng(404));
  front.material.uniforms.uDepth.value = W - 0.1;
  front.material.uniforms.uMidZ.value = 1.1;
  front.material.uniforms.uBright.value = 1.1;
  front.rotation.y = Math.PI / 2;
  front.position.set(W / 2, H / 2, 0);
  g.add(front);
  // 비닐 문 위의 말린 비닐 띠
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, L, 10), tarp);
  roll.rotation.x = Math.PI / 2;
  roll.position.set(W / 2 + 0.05, H - 0.05, 0);
  g.add(roll);
  const l = new THREE.PointLight(0xff9a50, 10, 9, 2);
  l.position.set(W / 2 + 0.8, 1.6, 0);
  g.add(l);
  pointLights.push(l);
  lightData.pending.push({ l, color: new THREE.Color(0xff9a50), k: 10 });
  // 밖에 내놓은 파란 플라스틱 의자와 맥주 상자
  const chair = new THREE.MeshStandardMaterial({ color: 0x1b5fbf, roughness: 0.3 });
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.42, 12), chair);
    c.position.set(W / 2 + 0.6, 0.21, -1.4 + i * 1.2);
    g.add(c);
  }
  scene.add(g);
}

// 투명 비닐우산을 쓴 행인(실루엣 수준: 중거리 이상에서만 배치)
function makePerson(x, z, heading, rr, clear = true) {
  const g = new THREE.Group();
  const jacket = new THREE.MeshStandardMaterial({ color: rr.pick([0x1d2026, 0x2b2f36, 0x3a2f28, 0x22303a, 0x5a5f66]), roughness: 0.7 });
  const pants = new THREE.MeshStandardMaterial({ color: rr.pick([0x15171b, 0x1f2a3a, 0x2a2a2a]), roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0x8a6a55, roughness: 0.6 });
  const stride = rr.range(-0.25, 0.25);
  for (const sgn of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.72, 4, 8), pants);
    leg.position.set(sgn * 0.1, 0.45, 0);
    leg.rotation.x = sgn * stride;
    g.add(leg);
  }
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.42, 4, 10), jacket);
  torso.scale.set(1, 1, 0.7);
  torso.position.y = 1.18;
  g.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 10), skin);
  head.position.y = 1.62;
  g.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshStandardMaterial({ color: 0x0d0c0b, roughness: 0.5 }));
  hair.position.y = 1.63;
  g.add(hair);
  const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.42, 4, 8), jacket);
  arm.position.set(0.2, 1.3, 0.12);
  arm.rotation.x = -0.9;
  g.add(arm);
  const umbMat = clear
    ? new THREE.MeshStandardMaterial({ color: 0xdfe8ee, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false })
    : new THREE.MeshStandardMaterial({ color: 0x0f1012, roughness: 0.3, side: THREE.DoubleSide });
  const umb = new THREE.Mesh(new THREE.SphereGeometry(0.58, 20, 8, 0, Math.PI * 2, 0, Math.PI * 0.3), umbMat);
  umb.position.set(0.12, 1.62, 0.12);
  g.add(umb);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.75, 6), new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.3 }));
  shaft.position.set(0.12, 1.75, 0.12);
  g.add(shaft);
  g.position.set(x, 0, z);
  g.rotation.y = heading;
  scene.add(g);
}

// ---------------------------------------------------------------------------------------------
// Ground details: 배수로, 맨홀, 노면 글씨
// ---------------------------------------------------------------------------------------------
function makeGroundDetails() {
  // 배수로(건물 앞 콘크리트 띠 + 철제 그레이팅)
  const gutterMat = new THREE.MeshStandardMaterial({ color: 0x55534f, roughness: 0.35 });
  const gc = canvas(64, 256);
  const gx = gc.getContext('2d');
  gx.fillStyle = '#1a1b1c'; gx.fillRect(0, 0, 64, 256);
  gx.fillStyle = '#4a4c4f';
  for (let y = 0; y < 256; y += 10) gx.fillRect(4, y, 56, 5);
  const grate = tex(gc, { repeat: true });
  grate.repeat.set(1, (STREET_Z0 - STREET_Z1) / 2.5);
  for (const s of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(GUTTER, 0.06, STREET_Z0 - STREET_Z1), gutterMat);
    strip.position.set(s * (ALLEY_HALF + GUTTER / 2), 0.03, (STREET_Z0 + STREET_Z1) / 2);
    scene.add(strip);
    const gr = new THREE.Mesh(new THREE.PlaneGeometry(0.22, STREET_Z0 - STREET_Z1), new THREE.MeshStandardMaterial({ map: grate, roughness: 0.25, metalness: 0.8 }));
    gr.rotation.x = -Math.PI / 2;
    gr.position.set(s * (ALLEY_HALF + 0.14), 0.062, (STREET_Z0 + STREET_Z1) / 2);
    scene.add(gr);
  }
  // 맨홀
  const mc = canvas(256, 256);
  const mx = mc.getContext('2d');
  mx.fillStyle = '#2f3032'; mx.beginPath(); mx.arc(128, 128, 126, 0, 6.283); mx.fill();
  mx.strokeStyle = '#1a1a1b'; mx.lineWidth = 4;
  for (let r0 = 20; r0 < 120; r0 += 16) { mx.beginPath(); mx.arc(128, 128, r0, 0, 6.283); mx.stroke(); }
  mx.font = '28px DoHyeon, sans-serif'; mx.fillStyle = '#1a1a1b'; mx.textAlign = 'center'; mx.fillText('별포시 하수', 128, 138);
  const mt = tex(mc);
  for (const [x, z] of [[0.8, -6], [-1.2, -33], [0.4, -61]]) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshStandardMaterial({ map: mt, roughness: 0.18, metalness: 0.85 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.004, z);
    scene.add(m);
  }
  // 노면 표시 '천천히' (닳은 흰 페인트)
  const tc = canvas(512, 256);
  const tx = tc.getContext('2d');
  tx.font = '200px BHS, sans-serif'; tx.fillStyle = 'rgba(200,200,190,0.75)'; tx.textAlign = 'center'; tx.textBaseline = 'middle';
  tx.fillText('천천히', 256, 128, 500);
  tx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2500; i++) { tx.fillStyle = `rgba(0,0,0,${Math.random() * 0.7})`; tx.fillRect(Math.random() * 512, Math.random() * 256, 4, 4); }
  const tt = tex(tc);
  const text = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.7), new THREE.MeshStandardMaterial({ map: tt, transparent: true, roughness: 0.25, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  text.rotation.x = -Math.PI / 2;
  text.position.set(0.9, 0.006, -19);
  scene.add(text);
  // 쓰레기봉투 더미, 플라스틱 상자
  const bagMat = new THREE.MeshStandardMaterial({ color: 0x1b1c1d, roughness: 0.18, metalness: 0.0 });
  const whiteBag = new THREE.MeshStandardMaterial({ color: 0xbfc2c0, roughness: 0.25 });
  const rr = rng(12);
  for (const [x, z] of [[3.1, -11], [-3.2, -27], [3.0, -52]]) {
    for (let i = 0; i < 4; i++) {
      const bg = new THREE.IcosahedronGeometry(0.34, 3);
      const pa = bg.attributes.position;
      const ph = rr.range(0, 10);
      for (let k = 0; k < pa.count; k++) {
        const vx = pa.getX(k), vy = pa.getY(k), vz = pa.getZ(k);
        const n = 1 + 0.12 * Math.sin(vx * 9 + ph) * Math.sin(vz * 7 + ph) + 0.06 * Math.sin(vy * 17);
        pa.setXYZ(k, vx * n, Math.max(vy * n * 0.8, -0.2), vz * n);   // 바닥은 눌려 평평하게
      }
      bg.computeVertexNormals();
      const b = new THREE.Mesh(bg, rr.chance(0.7) ? bagMat : whiteBag);
      b.position.set(x + rr.range(-0.35, 0.35), 0.2 + (i > 2 ? 0.3 : 0), z + rr.range(-0.6, 0.6));
      b.rotation.y = rr.range(0, 6.28);
      scene.add(b);
    }
  }
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x1f7a3d, roughness: 0.4 });
  for (let i = 0; i < 4; i++) {
    const cbox = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.36), crateMat);
    cbox.position.set(-3.05, 0.15 + (i % 2) * 0.3, -40 + Math.floor(i / 2) * 0.4);
    scene.add(cbox);
  }
}

// ---------------------------------------------------------------------------------------------
// Post: 그레이딩 + 비네트 + 색수차 (HDR 선형), 그레인(출력 후)
// ---------------------------------------------------------------------------------------------
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform vec2 uRes; varying vec2 vUv;
    void main(){
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      vec2 off = d * r2 * 0.012;
      vec3 c = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      // 어두운 곳은 청록, 밝은 곳은 호박색 쪽으로 (스플릿 톤)
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c += vec3(-0.0015, 0.0012, 0.0025) * (1.0 - smoothstep(0.0, 0.08, l));
      c *= mix(vec3(1.0), vec3(1.04, 1.0, 0.95), smoothstep(0.2, 2.0, l));
      c *= 1.0 - smoothstep(0.12, 0.62, r2 * 1.35) * 0.55;
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
};
const GrainShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform float uTime; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 17.0) * 43758.5453); }
    void main(){ vec4 c = texture2D(tDiffuse, vUv); float n = h(gl_FragCoord.xy) - 0.5;
      c.rgb += n * 0.035 * (1.0 - c.rgb * 0.6); gl_FragColor = c; }`,
};

// ---------------------------------------------------------------------------------------------
// Build scene
// ---------------------------------------------------------------------------------------------
const U = { uTime: { value: 0 } };
let sky, rain, nearRain, composer, bloom, gradePass, grainPass, reflector;

async function build() {
  await loadFonts();
  sky = makeSky();
  scene.add(sky);
  scene.environment = makeEnvMap();

  const gr = makeGround(U);
  reflector = gr.reflector;
  scene.add(gr.reflector, gr.ground);

  // 아주 약한 앰비언트: 구름 밑면의 광해
  scene.add(new THREE.HemisphereLight(0x3a3028, 0x0a0a0c, 0.35));

  // 골목 양쪽 건물
  for (const s of [-1, 1]) {
    const rr = rng(SEED * 31 + (s > 0 ? 7 : 3));
    let z = STREET_Z0 + 2;
    let idx = 0;
    while (z > STREET_Z1) {
      const w = rr.range(5.0, 8.8);
      const floors = rr.int(2, 5);
      const b = makeBuilding(w, floors, rr, { signLeft: s > 0 ? idx % 2 === 0 : idx % 2 === 1, closed: idx % 5 === 3 });
      const setback = rr.range(0, 0.25);
      b.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
      b.position.set(s * (FACADE_X + setback), 0, z - w / 2);
      scene.add(b);
      z -= w + rr.range(0, 0.15);
      idx++;
    }
  }
  // 골목 끝: 맞은편 건물(넓고 높다), 교차로
  const rrE = rng(SEED * 97);
  const endB = makeBuilding(24, 6, rrE, { depth: 14 });
  endB.position.set(-2, 0, STREET_Z1 - 13);
  scene.add(endB);
  const endB2 = makeBuilding(12, 3, rrE, { depth: 12 });
  endB2.position.set(19, 0, STREET_Z1 - 13);
  scene.add(endB2);
  const endB3 = makeBuilding(14, 4, rrE, { depth: 12 });
  endB3.position.set(-21, 0, STREET_Z1 - 13);
  scene.add(endB3);

  // 전봇대와 가로등: 양쪽을 번갈아
  const zs = [6, -12, -30, -48, -66, -82];
  zs.forEach((z, i) => {
    const s = i % 2 === 0 ? 1 : -1;
    makePole(s * (ALLEY_HALF - 0.05), z, s, i !== 4);
  });
  // 전선: 전봇대 사이(완금 3선 + 통신 묶음), 전봇대→건물 인입선
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i], b = poles[i + 1];
    for (let k = 0; k < 3; k++) wire(a.tips[k], b.tips[k], 0.55 + k * 0.06);
    wire(a.telecom, b.telecom, 0.8, 0.03);
    wire(a.telecom.clone().add(new THREE.Vector3(0, -0.25, 0)), b.telecom.clone().add(new THREE.Vector3(0, -0.25, 0)), 0.9, 0.022);
  }
  const rrW = rng(55);
  for (const p of poles) {
    for (let k = 0; k < 4; k++) {
      const tx = -p.s * FACADE_X * rrW.range(0.98, 1.0) + (rrW.chance(0.5) ? 0 : p.s * 2 * FACADE_X);
      const target = new THREE.Vector3(tx, rrW.range(4.5, 8.5), p.z + rrW.range(-7, 7));
      wire(p.telecom.clone().add(new THREE.Vector3(0, rrW.range(-0.3, 0.5), 0)), target, rrW.range(0.25, 0.6), 0.01);
    }
  }

  makePocha(-2.05, -47);
  const rrP = rng(808);
  makePerson(1.3, -27, 0.2, rrP, true);
  makePerson(-0.4, -38, Math.PI - 0.3, rrP, false);
  makePerson(2.1, -47.5, Math.PI + 0.1, rrP, true);
  makePerson(-1.2, -74, Math.PI + 0.2, rrP, true);
  makeGroundDetails();
  scene.add(makeApartments());
  makeCross(new THREE.Vector3(-14, 23, STREET_Z1 - 22));
  makeCross(new THREE.Vector3(38, 30, -150));

  // 빗줄기 셰이더용 광원 목록(가장 강한 것 위주)
  lightData.pending.sort((a, b) => b.k - a.k);
  rain = makeRain(SHOT ? 9000 : 14000);
  scene.add(rain);
  nearRain = makeNearRain(160);
  scene.add(nearRain);

  // Post
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.38, 0.45, 1.25);
  composer.addPass(bloom);
  gradePass = new ShaderPass(GradeShader);
  composer.addPass(gradePass);
  composer.addPass(new OutputPass());
  composer.addPass(new SMAAPass());
  grainPass = new ShaderPass(GrainShader);
  composer.addPass(grainPass);
}

// ---------------------------------------------------------------------------------------------
// Camera control: 드래그 시점, WASD 이동, 1–4 프리셋
// ---------------------------------------------------------------------------------------------
const view = { yaw: 0, pitch: 0, pos: new THREE.Vector3() };
function setView(i) {
  const c = CAMS[i % CAMS.length];
  view.pos.set(...c.pos);
  const d = new THREE.Vector3(...c.look).sub(view.pos).normalize();
  view.yaw = Math.atan2(-d.x, -d.z);
  view.pitch = Math.asin(d.y);
}
setView(Number(P.get('view') ?? 0));
const keys = new Set();
addEventListener('keydown', (e) => { keys.add(e.code); if (/^Digit[1-4]$/.test(e.code)) setView(Number(e.code.slice(5)) - 1); });
addEventListener('keyup', (e) => keys.delete(e.code));
let drag = null;
renderer.domElement.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; renderer.domElement.setPointerCapture(e.pointerId); });
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!drag) return;
  view.yaw -= (e.clientX - drag.x) * 0.004;
  view.pitch = THREE.MathUtils.clamp(view.pitch - (e.clientY - drag.y) * 0.004, -1.2, 1.2);
  drag = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener('pointerup', () => { drag = null; });

function updateCamera(dt) {
  const f = new THREE.Vector3(-Math.sin(view.yaw), 0, -Math.cos(view.yaw));
  const r = new THREE.Vector3(-f.z, 0, f.x);
  const sp = (keys.has('ShiftLeft') ? 9 : 3.5) * dt;
  if (keys.has('KeyW') || keys.has('ArrowUp')) view.pos.addScaledVector(f, sp);
  if (keys.has('KeyS') || keys.has('ArrowDown')) view.pos.addScaledVector(f, -sp);
  if (keys.has('KeyD') || keys.has('ArrowRight')) view.pos.addScaledVector(r, sp);
  if (keys.has('KeyA') || keys.has('ArrowLeft')) view.pos.addScaledVector(r, -sp);
  if (keys.has('KeyE')) view.pos.y += sp;
  if (keys.has('KeyQ')) view.pos.y = Math.max(0.3, view.pos.y - sp);
  camera.position.copy(view.pos);
  camera.rotation.set(view.pitch, view.yaw, 0, 'YXZ');
}

// ---------------------------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------------------------
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
function frame(t, dt) {
  U.uTime.value = t;
  sky.material.uniforms.uTime.value = t;
  updateCamera(dt);
  camera.updateMatrixWorld();

  // 빗줄기 조명: 카메라에서 가까운 광원 LIGHTS_MAX개
  const ru = rain.material.uniforms;
  ru.uTime.value = t;
  ru.uAnchor.value.copy(camera.position);
  const near = lightData.pending
    .map((p) => { p.l.getWorldPosition(_v); return { p, pos: _v.clone(), d: _v.distanceToSquared(camera.position) }; })
    .sort((a, b) => a.d - b.d).slice(0, LIGHTS_MAX);
  for (let i = 0; i < LIGHTS_MAX; i++) {
    const n = near[i];
    if (n) { ru.uLightPos.value[i].copy(n.pos); ru.uLightCol.value[i].copy(n.p.color).multiplyScalar(n.p.k * 0.05); }
    else { ru.uLightPos.value[i].set(0, -500, 0); ru.uLightCol.value[i].setRGB(0, 0, 0); }
  }
  // 카메라 앞 빗방울
  const seeds = nearRain.userData.seeds;
  for (let i = 0; i < seeds.length; i++) {
    const [x, y, z, sp] = seeds[i];
    const yy = ((y - t * sp) % 4 + 4) % 4 - 1.2;
    _v.set(x, yy, z).applyMatrix4(camera.matrixWorld);
    _m.makeTranslation(_v.x, _v.y, _v.z);
    nearRain.setMatrixAt(i, _m);
  }
  nearRain.instanceMatrix.needsUpdate = true;

  // 깨진 간판 깜빡임
  for (const f of flicker) {
    const n = Math.sin(t * 23 + f.seed) * Math.sin(t * 7.3 + f.seed * 2.1);
    f.mat.emissiveIntensity = n > 0.82 ? f.base * 0.08 : f.base;
  }
  grainPass.uniforms.uTime.value = t % 10;
  composer.render(dt);
}

function onResize() {
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  reflector.getRenderTarget().setSize(Math.floor(innerWidth * 0.5), Math.floor(innerHeight * 0.5));
}

await build();
addEventListener('resize', onResize);
onResize();
window.__scene = { setView, renderAt: (t, n = 2) => { for (let i = 0; i < n; i++) frame(t + i / 60, 1 / 60); }, ready: true, lights: pointLights.length };
if (!SHOT) {
  let last = performance.now(), t = T0;
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now; t += dt;
    frame(t, dt);
  });
}
