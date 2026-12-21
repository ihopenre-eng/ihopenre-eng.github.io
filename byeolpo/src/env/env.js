// 별포 BYEOLPO — env/env.js (WP-B)
// 실제 환경 시스템. 공개 API는 스텁(_stubs/env.js)과 같고 다음을 더한다:
//  - 천체: 위도 35°, 5월 초의 태양 경로(시각에 따라 움직임, 0.2° 양자화), 달은 반대편
//  - 하늘 셰이더: 낮 그라데이션 + 태양 원반 + FBM 구름, 밤에는 나트륨 광해가 구름 밑면을 물들인다
//  - 날씨별 안개 밀도(비 오는 밤은 50 m 앞이 흐려질 정도), 빗줄기(카메라 주변, 가까운 광원 색으로 물듦)
//  - 광원 풀: quality.maxPointLights 개의 PointLight, quality.maxSpotLights 개의 SpotLight(전조등 원뿔)를
//    상주시키고 submit()을 우선순위·거리로 배정한다. 개수는 부팅 때 고정(셰이더 재컴파일 방지)
//  - 환경맵(PMREM)을 밤/날씨 변화에 따라 envUpdateSec마다 다시 굽는다
//  - 그림자 패스 비용(성능 B): 그림자 카메라는 gfx.layers.NO_SHADOW 를 빼고 SHADOW_ONLY 를 더 본다.
//    밤(달빛 그림자는 약하다)에는 저사양 티어에서 그림자 맵을 N 프레임에 한 번만 다시 그린다(SHADOW_NIGHT_EVERY).
//    정적인 것은 그대로 맞고, 카메라가 멈춰 있을 때 움직이는 것(다른 차·사람)의 달그림자만 최대 N−1 프레임 늦는다.
//    카메라가 움직이거나(플레이어가 걷거나 운전 중) 광원 방향이 바뀌면 매 프레임 다시 그린다. 낮에는 매 프레임.
//  - 빗줄기는 반사 패스에서 빠진다(gfx.layers.NO_REFLECT).
// 쇼케이스(showcase/yetgol.js)에서 검증한 밤 룩을 기준값으로 썼다.

import {
  DirectionalLight, HemisphereLight, PointLight, SpotLight, Color, Vector3, Mesh, SphereGeometry, ShaderMaterial,
  BackSide, PCFShadowMap, PMREMGenerator, Scene, BufferGeometry, BufferAttribute, LineSegments, AdditiveBlending,
} from 'three';

const LAT = 35 * Math.PI / 180;
const DECL = 16 * Math.PI / 180;           // 5월 초 태양 적위
const RAIN_LIGHTS = 8;
const RAIN_BOX = { x: 28, y: 16, z: 56 };

const SKY_FS = /* glsl */`
  uniform vec3 uZen, uHor, uGnd, uSun, uSunCol, uGlow; uniform float uCloud, uTime, uNight;
  varying vec3 vDir;
  float sh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float sn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(sh(i),sh(i+vec2(1,0)),f.x), mix(sh(i+vec2(0,1)),sh(i+vec2(1,1)),f.x), f.y); }
  float sf(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*sn(p); p=p*2.03+17.1; a*=0.5; } return s; }
  void main(){
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 c = d.y >= 0.0 ? mix(uHor, uZen, pow(h, 0.45)) : mix(uHor, uGnd, min(1.0, -d.y * 6.0));
    float sd = max(dot(d, uSun), 0.0);
    c += uSunCol * (pow(sd, 900.0) * 40.0 + pow(sd, 12.0) * 0.25) * (1.0 - uCloud * 0.85);
    // 별(맑은 밤)
    vec2 sp = floor(d.xz / (d.y + 0.3) * 260.0);
    c += vec3(step(0.9975, sh(sp)) * 0.35) * uNight * (1.0 - uCloud) * h;
    // 구름: 낮엔 하늘색을 가리고, 밤엔 도시 광해가 밑면을 칠한다
    vec2 uv = d.xz / (d.y + 0.25) * 1.6 + vec2(uTime * 0.012, uTime * 0.004);
    float cl = sf(uv);
    float cov = smoothstep(1.0 - uCloud * 0.9, 1.15 - uCloud * 0.6, cl + uCloud * 0.35) * smoothstep(-0.02, 0.15, d.y);
    vec3 cloudCol = mix(uHor * 1.15, uGlow * 1.6 + uHor * 0.6, uNight);
    c = mix(c, cloudCol * mix(0.7, 1.05, cl), cov);
    c += uGlow * smoothstep(0.35, 0.0, h) * uNight;
    gl_FragColor = vec4(c, 1.0);
  }`;

const START_HOURS = 8.5;
const DEFAULT_TIME_SCALE = 0.5;            // game minutes per real second
/** fixed sun direction (toward the sun): about 55° up, from the south-east */
const SUN_DIR = [0.42, 0.82, 0.39];
const SUN_INTENSITY = Math.PI;             // clear noon = π ↔ exposure 1.0 (§13.5)
const MOON_INTENSITY = 0.32;
const HEMI_DAY = 0.55;
const HEMI_NIGHT = 0.06;
const ENV_INTENSITY = 0.45;
const EXPOSURE_DAY = 1.0;
const EXPOSURE_NIGHT = 1.15;
/** dawn / dusk windows (hours) over which `night` moves between 1 and 0 */
const DAWN = [5.2, 7.0];
const DUSK = [18.0, 19.8];
const SKY_RADIUS = 7000;
const SHADOW_RANGE_MAX = 90;               // half size of the shadow frustum (m)
const SHADOW_MAP_MAX = 2048;
const SHADOW_DEPTH = 420;
const FOG_DENSITY = 0.00035;
const FOG_HEIGHT = 180;
const WET_SEC = 60;                        // rain soaks the ground in a minute ...
const DRY_SEC = 300;                       // ... and it dries in five
/** at night (moonlight) the shadow map is redrawn every N frames; 1 = every frame */
const SHADOW_NIGHT_EVERY = { low: 4, medium: 2, high: 1, ultra: 1 };
const SHADOW_NIGHT_FROM = 0.6;             // `night` above which the night policy applies
const SHADOW_JUMP = 0.2;                   // redraw at once when the frustum centre moved this share of the range ...
const SHADOW_CAM_MOVE = 0.15;              // ... or the camera itself moved this far (m)
/** gfx.layers fallbacks (stub gfx) */
const LAYER = { NO_SHADOW: 1, NO_REFLECT: 4, SHADOW_ONLY: 5 };

// linear, scene-referred colours
const C = {
  zenithDay: [0.1, 0.27, 0.78], horizonDay: [0.52, 0.7, 0.95], sunDay: [1.0, 0.96, 0.9],
  zenithNight: [0.010, 0.012, 0.018], horizonNight: [0.045, 0.040, 0.042], moon: [0.55, 0.68, 1.0],
  glow: [0.075, 0.050, 0.034],
  overcast: [0.42, 0.45, 0.5], groundDay: [0.3, 0.28, 0.25], groundNight: [0.03, 0.035, 0.05],
  fogSun: [1.0, 0.88, 0.7],
};

/** weather type → targets {cloudCover, rain, fog, wind strength 0..1} */
const WEATHER = {
  clear: { cloudCover: 0.05, rain: 0, fog: 0, wind: 0.15 },
  cloudy: { cloudCover: 0.5, rain: 0, fog: 0.05, wind: 0.25 },
  overcast: { cloudCover: 0.95, rain: 0, fog: 0.15, wind: 0.3 },
  drizzle: { cloudCover: 0.85, rain: 0.3, fog: 0.2, wind: 0.3 },
  rain: { cloudCover: 1, rain: 0.7, fog: 0.3, wind: 0.5 },
  storm: { cloudCover: 1, rain: 1, fog: 0.4, wind: 1 },
  fog: { cloudCover: 0.6, rain: 0, fog: 1, wind: 0.05 },
};

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix3 = (out, a, b, t) => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
};

const tmpColor = new Color();
const Y_UP = new Vector3(0, 1, 0);
/** light pool assignment: highest score first */
const byScore = (a, b) => b._score - a._score;
function makeRain(count) {
  const pos = new Float32Array(count * 6), end = new Float32Array(count * 2);
  let a = 12345;
  const rnd = () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    const x = (rnd() - 0.5) * RAIN_BOX.x, y = rnd() * RAIN_BOX.y, z = (rnd() - 0.5) * RAIN_BOX.z;
    pos.set([x, y, z, x, y, z], i * 6);
    end[i * 2] = 0; end[i * 2 + 1] = 1;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('aEnd', new BufferAttribute(end, 1));
  const mat = new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uAmount: { value: 0 }, uAnchor: { value: new Vector3() }, uAmb: { value: new Color() },
      uLP: { value: Array.from({ length: RAIN_LIGHTS }, () => new Vector3(0, -500, 0)) },
      uLC: { value: Array.from({ length: RAIN_LIGHTS }, () => new Color(0, 0, 0)) },
    },
    vertexShader: `
      #define LN ${RAIN_LIGHTS}
      attribute float aEnd; uniform float uTime, uAmount; uniform vec3 uAnchor, uAmb;
      uniform vec3 uLP[LN]; uniform vec3 uLC[LN]; varying vec3 vCol; varying float vEnd;
      void main(){
        vec3 p = position;
        float keep = step(fract(p.x * 7.13 + p.z * 3.7), uAmount);       // 강수량만큼만 보인다
        p.y = mod(p.y - uTime * (9.5 + fract(p.x * 13.7) * 2.0), ${RAIN_BOX.y.toFixed(1)});
        vec3 w = vec3(uAnchor.x + mod(p.x - uAnchor.x + ${(RAIN_BOX.x / 2).toFixed(1)}, ${RAIN_BOX.x.toFixed(1)}) - ${(RAIN_BOX.x / 2).toFixed(1)},
                      uAnchor.y - 4.0 + p.y,
                      uAnchor.z + mod(p.z - uAnchor.z + ${(RAIN_BOX.z / 2).toFixed(1)}, ${RAIN_BOX.z.toFixed(1)}) - ${(RAIN_BOX.z / 2).toFixed(1)});
        w += normalize(vec3(0.08, -1.0, 0.03)) * aEnd * 0.42;
        vec3 c = uAmb;
        for (int i = 0; i < LN; i++) { vec3 d = uLP[i] - w; c += uLC[i] / (1.0 + dot(d, d) * 1.2); }
        vCol = c * keep; vEnd = aEnd;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: 'varying vec3 vCol; varying float vEnd; void main(){ gl_FragColor = vec4(vCol * mix(0.25, 1.0, vEnd) * 0.55, 1.0); }',
    transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false,
  });
  const lines = new LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.name = 'env.rain';
  return lines;
}

export default function create(ctx) {
  const u = ctx.uniforms;
  const sunDir = new Vector3(SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]).normalize();
  const time = { hours: START_HOURS, day: 1, scale: DEFAULT_TIME_SCALE, paused: false };
  const sun = { dir: sunDir.clone(), color: new Color(1, 1, 1), intensity: SUN_INTENSITY, elevation: Math.asin(sunDir.y) };
  const moon = { dir: sunDir.clone(), phase: 0.5, intensity: 0 };
  const weather = { type: 'clear', cloudCover: WEATHER.clear.cloudCover, rain: 0, fog: 0, wetness: 0, wind: new Vector3(0.8, 0, 0.6).normalize().multiplyScalar(WEATHER.clear.wind), lightning: 0 };
  /** running weather transition */
  const blend = { from: { ...WEATHER.clear }, to: { ...WEATHER.clear }, t: 1, sec: 0 };

  let night = 0;
  const pool = [];                          // 상주 PointLight
  const spots = [];                         // 상주 SpotLight (type:'spot' 요청)
  const requests = [];                      // 이번 프레임의 submit
  let rain = null;
  let lastEnv = { night: -1, cloud: -1, t: -1e9 };
  const tmpV = new Vector3();
  let cityLights = 0;
  let lastHour = Math.floor(time.hours);
  let dirty = true;

  /** @type {DirectionalLight|null} */
  let light = null;
  /** @type {HemisphereLight|null} */
  let hemi = null;
  /** @type {Mesh|null} */
  let dome = null;
  let envMap = null;
  let envTarget = null;
  /** @type {PMREMGenerator|null} */
  let pmrem = null;
  /** @type {Scene|null} */
  let envScene = null;
  let shadowRange = SHADOW_RANGE_MAX;
  let shadowAge = 0;                         // frames since the shadow map was last drawn
  let shadowEvery = 1;
  const shadowAt = new Vector3(1e9, 0, 1e9); // frustum centre of the last drawn shadow map
  const shadowEye = new Vector3(1e9, 0, 1e9); // camera position at the last drawn shadow map
  const shadowDir = new Vector3();           // light direction of the last drawn shadow map
  const zen = [0, 0, 0];
  const hor = [0, 0, 0];
  const gnd = [0, 0, 0];
  const col = [0, 0, 0];
  const sc = [0, 0, 0];
  const grey = [0, 0, 0];
  // apply() runs every frame through dawn and dusk: no allocation in it
  const sunReal = new Vector3();
  const gradeBase = { exposure: EXPOSURE_DAY };
  const right = new Vector3();
  const up = new Vector3();
  const centre = new Vector3();
  const fwd = new Vector3();
  const hourEvent = { hour: 0 };
  const layersOf = () => {
    const g = ctx.sys.gfx && ctx.sys.gfx.layers;
    return {
      NO_SHADOW: g && Number.isInteger(g.NO_SHADOW) ? g.NO_SHADOW : LAYER.NO_SHADOW,
      NO_REFLECT: g && Number.isInteger(g.NO_REFLECT) ? g.NO_REFLECT : LAYER.NO_REFLECT,
      SHADOW_ONLY: g && Number.isInteger(g.SHADOW_ONLY) ? g.SHADOW_ONLY : LAYER.SHADOW_ONLY,
    };
  };

  function paintDome() {
    if (!dome || !dome.geometry.attributes.color) return;
    const pos = dome.geometry.attributes.position;
    const colors = dome.geometry.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i); // unit sphere: −1 .. 1
      if (y >= 0) mix3(col, hor, zen, Math.pow(y, 0.45));
      else mix3(col, hor, gnd, Math.min(1, -y * 6));
      colors.setXYZ(i, col[0], col[1], col[2]);
    }
    colors.needsUpdate = true;
  }

  /** Recompute lights, sky and uniforms from the clock and the weather. */
  function apply() {
    dirty = false;
    const h = time.hours;
    // 태양 위치(시간각): 정오에 남쪽(+Z), 동(+X)에서 떠서 서(−X)로 진다
    const H = (h - 12) / 12 * Math.PI;
    const el = Math.asin(Math.sin(LAT) * Math.sin(DECL) + Math.cos(LAT) * Math.cos(DECL) * Math.cos(H));
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(DECL) * Math.cos(LAT));
    const q = 0.2 * Math.PI / 180;
    const elq = Math.round(el / q) * q, azq = Math.round(az / q) * q;
    sunReal.set(-Math.sin(azq) * Math.cos(elq), Math.sin(elq), Math.cos(azq) * Math.cos(elq));
    sun.elevation = el;
    // 그림자 광원: 낮엔 태양, 밤엔 달(태양 반대편, 너무 낮지 않게)
    if (sunReal.y > -0.05) sunDir.copy(sunReal); else sunDir.set(-sunReal.x, Math.max(0.45, -sunReal.y), -sunReal.z).normalize();
    sun.dir.copy(sunReal);
    moon.dir.set(-sunReal.x, Math.abs(sunReal.y) + 0.2, -sunReal.z).normalize();
    right.crossVectors(Y_UP, sunDir).normalize();
    up.crossVectors(sunDir, right).normalize();
    night = h < 12 ? 1 - smooth(DAWN[0], DAWN[1], h) : smooth(DUSK[0], DUSK[1], h);
    cityLights = smooth(0.25, 0.6, night);
    const cloud = weather.cloudCover;
    const day = 1 - night;

    sun.intensity = SUN_INTENSITY * day * (1 - 0.65 * cloud);
    moon.intensity = MOON_INTENSITY * night * (1 - 0.5 * cloud);
    mix3(sc, C.sunDay, C.moon, night);
    const low = 1 - smooth(0.05, 0.4, Math.max(0, sun.elevation));
    if (night < 1) { sc[1] *= 1 - 0.35 * low * day; sc[2] *= 1 - 0.65 * low * day; }
    sun.color.setRGB(sc[0], sc[1], sc[2]);

    mix3(zen, C.zenithDay, C.zenithNight, night);
    mix3(hor, C.horizonDay, C.horizonNight, night);
    grey[0] = C.overcast[0] * (day + 0.06);
    grey[1] = C.overcast[1] * (day + 0.07);
    grey[2] = C.overcast[2] * (day + 0.1);
    mix3(zen, zen, grey, cloud * 0.9);
    mix3(hor, hor, grey, cloud * 0.8);
    mix3(gnd, C.groundDay, C.groundNight, night);
    const glowK = cityLights * (0.45 + 0.55 * cloud);

    if (light) {
      light.color.copy(sun.color);
      light.intensity = sun.intensity + moon.intensity;
    }
    if (hemi) {
      hemi.color.setRGB(hor[0], hor[1], hor[2]);
      hemi.groundColor.setRGB(gnd[0], gnd[1], gnd[2]);
      hemi.intensity = HEMI_DAY * day + HEMI_NIGHT * night * 6;
      if (night > 0.5) { hemi.color.setRGB(0.23, 0.19, 0.16); hemi.groundColor.setRGB(0.04, 0.04, 0.05); }
    }
    if (dome) {
      const su = dome.material.uniforms;
      su.uZen.value.setRGB(zen[0], zen[1], zen[2]);
      su.uHor.value.setRGB(hor[0] + C.glow[0] * glowK * 0.6, hor[1] + C.glow[1] * glowK * 0.6, hor[2] + C.glow[2] * glowK * 0.6);
      su.uGnd.value.setRGB(gnd[0], gnd[1], gnd[2]);
      su.uSun.value.copy(sun.dir);
      su.uSunCol.value.setRGB(sc[0], sc[1], sc[2]).multiplyScalar(day);
      su.uGlow.value.setRGB(C.glow[0] * glowK, C.glow[1] * glowK, C.glow[2] * glowK);
      su.uCloud.value = cloud;
      su.uNight.value = night;
    }
    if (ctx.scene) {
      if (ctx.scene.background && ctx.scene.background.isColor) ctx.scene.background.setRGB(hor[0], hor[1], hor[2]);
      ctx.scene.environmentIntensity = ENV_INTENSITY * (0.12 + 0.88 * day) * (1 - 0.3 * cloud);
    }

    u.uSunDir.value.copy(sunDir);
    u.uMoonDir.value.copy(sunDir);
    u.uSunColor.value.setRGB(sc[0] * sun.intensity, sc[1] * sun.intensity, sc[2] * sun.intensity);
    u.uAmbientSky.value.setRGB(hor[0], hor[1], hor[2]);
    u.uAmbientGround.value.setRGB(gnd[0], gnd[1], gnd[2]);
    u.uFogColor.value.setRGB(hor[0] + C.glow[0] * glowK * 0.5, hor[1] + C.glow[1] * glowK * 0.5, hor[2] + C.glow[2] * glowK * 0.5);
    u.uFogSunColor.value.setRGB(C.fogSun[0] * (day + 0.05), C.fogSun[1] * (day + 0.05), C.fogSun[2] * (day + 0.08));
    // 비 오는 밤의 골목은 50 m 앞이 흐려진다(쇼케이스 기준). 맑은 낮은 수 km 가시거리.
    u.uFogDensity.value = FOG_DENSITY + weather.fog * 0.018 + weather.rain * (0.006 + 0.012 * night);
    u.uFogHeight.value = FOG_HEIGHT;
    u.uNight.value = night;
    u.uCityLights.value = cityLights;
    u.uRain.value = weather.rain;
    u.uWetness.value = weather.wetness;
    const wl = weather.wind.length();
    u.uWind.value.set(wl > 1e-5 ? weather.wind.x / wl : 1, wl, wl > 1e-5 ? weather.wind.z / wl : 0);
    u.uLightning.value = weather.lightning;

    const gfx = ctx.sys.gfx;
    if (gfx && typeof gfx.setGrade === 'function') {
      gradeBase.exposure = EXPOSURE_DAY + (EXPOSURE_NIGHT - EXPOSURE_DAY) * night;
      gfx.setGrade(gradeBase, 'base');                 // setGrade copies the values
    }
  }

  /** Keep the shadow frustum around the view, moving it in whole texels so edges do not crawl. */
  function placeShadow() {
    if (!light) return;
    const cam = ctx.camera;
    if (cam) {
      cam.getWorldDirection(fwd);
      fwd.y = 0;
      const l = fwd.length();
      if (l > 1e-4) fwd.multiplyScalar((shadowRange * 0.55) / l);
      centre.copy(cam.position).add(fwd);
    } else {
      const f = ctx.sys.world && ctx.sys.world.focus;
      centre.set(f ? f.x : 0, 0, f ? f.z : 0);
    }
    centre.y = 0;
    const texel = (shadowRange * 2) / light.shadow.mapSize.x;
    const r = Math.round(centre.dot(right) / texel) * texel;
    const v = Math.round(centre.dot(up) / texel) * texel;
    const d = centre.dot(sunDir);
    centre.set(0, 0, 0).addScaledVector(right, r).addScaledVector(up, v).addScaledVector(sunDir, d);
    light.target.position.copy(centre);
    light.position.copy(centre).addScaledVector(sunDir, SHADOW_DEPTH * 0.5);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
    scheduleShadow();
  }

  /**
   * Shadow map refresh policy. The light's shadow camera matrices only change when the map is drawn
   * (three updates them inside the shadow pass), so a skipped frame keeps a consistent old map.
   */
  function scheduleShadow() {
    const tier = ctx.quality && ctx.quality.tier;
    shadowEvery = night >= SHADOW_NIGHT_FROM ? Math.max(1, SHADOW_NIGHT_EVERY[tier] || 1) : 1;
    const sh = light.shadow;
    const eye = ctx.camera ? ctx.camera.position : centre;
    if (shadowEvery <= 1) {
      sh.autoUpdate = true;
      shadowAge = 0;
      shadowAt.copy(centre);
      shadowEye.copy(eye);
      shadowDir.copy(sunDir);
      return;
    }
    sh.autoUpdate = false;
    shadowAge++;
    const jump = shadowRange * SHADOW_JUMP;
    if (shadowAge >= shadowEvery || centre.distanceToSquared(shadowAt) > jump * jump
      || eye.distanceToSquared(shadowEye) > SHADOW_CAM_MOVE * SHADOW_CAM_MOVE || shadowDir.dot(sunDir) < 0.99999) {
      sh.needsUpdate = true;
      shadowAge = 0;
      shadowAt.copy(centre);
      shadowEye.copy(eye);
      shadowDir.copy(sunDir);
    }
  }

  /**
   * PMREM: the generator (its blur/GGX materials and source target) and the capture scene live as long
   * as the system; a rebuild used to create and dispose all of them every envUpdateSec during twilight.
   * The previous target is freed after the new one is in place (no frame without an environment).
   */
  function buildEnvMap() {
    const renderer = ctx.renderer;
    if (!renderer || !dome) return;
    try {
      if (!pmrem) pmrem = new PMREMGenerator(renderer);
      if (!envScene) {
        envScene = new Scene();
        const copy = new Mesh(dome.geometry, dome.material);
        copy.scale.setScalar(50);
        envScene.add(copy);
      }
      const old = envTarget;
      envTarget = pmrem.fromScene(envScene, 0, 1, 200);
      lastEnv = { night, cloud: weather.cloudCover, t: ctx.time.real || 0 };
      envMap = envTarget.texture;
      ctx.scene.environment = envMap;
      if (old) old.dispose();
    } catch (err) {
      ctx.debug.warn('env', 'stub: no environment map (' + (err && err.message) + ')');
      envMap = null;
    }
  }

  const env = {
    name: 'env',
    time,
    sun,
    moon,
    weather,
    weatherAuto: false,
    lights: {
      maxPoint: 0, maxSpot: 0,
      /**
       * point(기본) 또는 spot. spot 은 direction(단위 벡터)·angle(반각, rad)·penumbra 를 더 받는다.
       * @param {{type?:'point'|'spot', position:{x:number,y:number,z:number}, direction?:{x:number,y:number,z:number}, angle?:number, penumbra?:number, color:any, intensity:number, distance?:number, priority?:number}} r
       */
      submit(r) { if (r && r.position && requests.length < 256) requests.push(r); },
    },
    get night() {
      return night;
    },
    get cityLights() {
      return cityLights;
    },
    get envMap() {
      return envMap;
    },
    /** shadow map refresh: every N frames right now (1 = every frame) */
    get shadowEvery() {
      return shadowEvery;
    },

    init() {
      const scene = ctx.scene;
      right.crossVectors(Y_UP, sunDir).normalize();
      up.crossVectors(sunDir, right).normalize();

      if (scene) {
        light = new DirectionalLight(0xffffff, SUN_INTENSITY);
        light.name = 'env.sun';
        light.castShadow = true;
        const q = ctx.quality;
        shadowRange = Math.min(SHADOW_RANGE_MAX, q.shadowDistance);
        const size = Math.min(SHADOW_MAP_MAX, q.shadowMapSize);
        light.shadow.mapSize.set(size, size);
        const cam = light.shadow.camera;
        cam.left = cam.bottom = -shadowRange;
        cam.right = cam.top = shadowRange;
        cam.near = 1;
        cam.far = SHADOW_DEPTH;
        cam.updateProjectionMatrix();
        light.shadow.bias = -0.0004;
        light.shadow.normalBias = 0.05;
        // 그림자 패스가 보는 레이어: 전부 − NO_SHADOW (SHADOW_ONLY 포함). 0번 밖의 비트가 켜져 있으면 three 는
        // 주 카메라 대신 이 마스크를 쓴다(WebGLShadowMap).
        const gl = layersOf();
        cam.layers.enableAll();
        cam.layers.disable(gl.NO_SHADOW);
        scene.add(light);
        scene.add(light.target);

        hemi = new HemisphereLight(0xffffff, 0x444444, HEMI_DAY);
        hemi.name = 'env.hemi';
        scene.add(hemi);

        // 광원 풀: 개수 고정(재컴파일 방지), 강도 0으로 대기
        const nP = Math.max(0, ctx.quality.maxPointLights | 0);
        for (let i = 0; i < nP; i++) {
          const l = new PointLight(0xffffff, 0, 10, 2);
          l.name = 'env.pool' + i;
          scene.add(l);
          pool.push(l);
        }
        env.lights.maxPoint = nP;
        // 스폿 풀: 전조등 원뿔. 그림자 없음. 타깃도 씬에 넣어 행렬이 자동 갱신되게 한다
        const nS = Math.max(0, ctx.quality.maxSpotLights | 0);
        for (let i = 0; i < nS; i++) {
          const l = new SpotLight(0xffffff, 0, 40, 0.4, 0.6, 2);
          l.name = 'env.spot' + i;
          l.castShadow = false;
          l.target.name = 'env.spot' + i + '.target';
          scene.add(l);
          scene.add(l.target);
          spots.push(l);
        }
        env.lights.maxSpot = nS;
        rain = makeRain(Math.max(500, ctx.quality.rainDrops | 0));
        rain.layers.set(layersOf().NO_REFLECT);      // 젖은 노면 반사에는 거의 안 보인다
        scene.add(rain);

        const geo = new SphereGeometry(1, 48, 24);
        const v3 = () => ({ value: new Vector3() });
        const cl = () => ({ value: new Color() });
        dome = new Mesh(geo, new ShaderMaterial({
          uniforms: { uZen: cl(), uHor: cl(), uGnd: cl(), uSun: v3(), uSunCol: cl(), uGlow: cl(), uCloud: { value: 0 }, uTime: { value: 0 }, uNight: { value: 0 } },
          vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
          fragmentShader: SKY_FS, side: BackSide, depthWrite: false, fog: false,
        }));
        dome.name = 'env.sky';
        dome.scale.setScalar(SKY_RADIUS);
        dome.renderOrder = -1000;
        dome.frustumCulled = false;
        scene.add(dome);
        scene.background = new Color(0, 0, 0);
      }
      if (ctx.renderer) {
        ctx.renderer.shadowMap.enabled = true;
        ctx.renderer.shadowMap.type = PCFShadowMap;
      }

      // Atmosphere for every registered built-in material: the core's fog chunk (§13.6), applied
      // in linear HDR before tone mapping. ShaderMaterials include the chunk themselves.
      ctx.materials.addGlobalPatch('env.fog', {
        filter: (mat) => !mat.isShaderMaterial && ctx.materials.optsOf(mat).fog !== false,
        hook(shader) {
          // only the mesh material family: it has both anchors (sprites / points do not)
          if (shader.fragmentShader.indexOf('#include <opaque_fragment>') < 0 || shader.vertexShader.indexOf('#include <project_vertex>') < 0) return;
          Object.assign(shader.uniforms, u.fog());
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vBpWorldPos;')
            .replace('#include <project_vertex>', `#include <project_vertex>
	{
		vec4 bpWorld = vec4( transformed, 1.0 );
		#ifdef USE_BATCHING
			bpWorld = batchingMatrix * bpWorld;
		#endif
		#ifdef USE_INSTANCING
			bpWorld = instanceMatrix * bpWorld;
		#endif
		vBpWorldPos = ( modelMatrix * bpWorld ).xyz;
	}`);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vBpWorldPos;\n#include <bpFogPars>')
            .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n\tgl_FragColor.rgb = bpApplyFog( gl_FragColor.rgb, vBpWorldPos );');
        },
      });

      ctx.save.registerProvider('env', {
        serialize: () => ({ hours: time.hours, day: time.day, weather: weather.type }),
        deserialize(d) {
          if (!d) return;
          if (Number.isFinite(d.day)) time.day = d.day;
          if (Number.isFinite(d.hours)) env.setTime(d.hours);
          if (d.weather) env.setWeather(d.weather, 0);
        },
      });

      apply();
      buildEnvMap();
      placeShadow();
      // a restored WebGL context comes back with empty render targets
      ctx.events.on('gfx:contextRestored', () => {
        if (envTarget) envTarget.dispose();
        envTarget = null;
        if (pmrem) pmrem.dispose();
        pmrem = null;
        buildEnvMap();
      });
    },

    /** @param {number} h hours; values ≥ 24 roll over into the next day(s) */
    setTime(h) {
      if (!Number.isFinite(h)) return;
      const days = Math.floor(h / 24);
      time.day += days;
      time.hours = h - days * 24;
      lastHour = Math.floor(time.hours);
      hourEvent.hour = lastHour;
      dirty = true;
      apply();
      ctx.events.emit('env:hour', hourEvent);
    },

    /** @param {string} type clear|cloudy|overcast|drizzle|rain|storm|fog @param {number} [transitionSec=30] */
    setWeather(type, transitionSec = 30) {
      const target = WEATHER[type];
      if (!target) {
        ctx.debug.warn('env', 'setWeather: unknown type "' + type + '"');
        return;
      }
      const prev = weather.type;
      blend.from = { cloudCover: weather.cloudCover, rain: weather.rain, fog: weather.fog, wind: weather.wind.length() };
      blend.to = { ...target };
      blend.sec = Math.max(0, Number(transitionSec) || 0);
      blend.t = blend.sec > 0 ? 0 : 1;
      weather.type = type;
      if (blend.t >= 1) {
        weather.cloudCover = target.cloudCover;
        weather.rain = target.rain;
        weather.fog = target.fog;
        weather.wind.setLength(Math.max(1e-4, target.wind));
        // an instant change skips the soaking / drying too (tools ask for a state, not a forecast)
        weather.wetness = target.rain > 0.05 ? 1 : 0;
        dirty = true;
        apply();
      }
      if (prev !== type) ctx.events.emit('env:weather', { type, prev });
    },

    update(dt) {
      if (dt > 0 && !time.paused) {
        time.hours += (dt * time.scale) / 60;
        if (time.hours >= 24) {
          time.hours -= 24;
          time.day++;
        }
        const hour = Math.floor(time.hours);
        if (hour !== lastHour) {
          lastHour = hour;
          hourEvent.hour = hour;
          ctx.events.emit('env:hour', hourEvent);
        }
        // twilight is the only time the light changes noticeably from frame to frame
        if ((time.hours > DAWN[0] && time.hours < DAWN[1]) || (time.hours > DUSK[0] && time.hours < DUSK[1])) dirty = true;
      }
      if (dt > 0 && blend.t < 1) {
        blend.t = Math.min(1, blend.t + dt / blend.sec);
        const t = blend.t;
        weather.cloudCover = blend.from.cloudCover + (blend.to.cloudCover - blend.from.cloudCover) * t;
        weather.rain = blend.from.rain + (blend.to.rain - blend.from.rain) * t;
        weather.fog = blend.from.fog + (blend.to.fog - blend.from.fog) * t;
        weather.wind.setLength(Math.max(1e-4, blend.from.wind + (blend.to.wind - blend.from.wind) * t));
        dirty = true;
      }
      if (dt > 0) {
        const w = weather.wetness;
        const target = weather.rain > 0.05 ? 1 : 0;
        const next = target > w ? Math.min(1, w + dt / WET_SEC) : Math.max(0, w - dt / DRY_SEC);
        if (next !== w) {
          weather.wetness = next;
          u.uWetness.value = next;
        }
      }
      if (dirty) apply();
      if (dome) dome.material.uniforms.uTime.value = ctx.time.sim || 0;
      // 환경맵 재생성: 밤/구름이 충분히 변했고, 티어의 갱신 주기가 지났을 때
      const tReal = ctx.time.real || 0;
      if (envTarget && (Math.abs(night - lastEnv.night) > 0.05 || Math.abs(weather.cloudCover - lastEnv.cloud) > 0.1)
        && tReal - lastEnv.t > (ctx.quality.envUpdateSec || 4)) buildEnvMap();
    },

    lateUpdate() {
      if (dome && ctx.camera) {
        dome.position.copy(ctx.camera.position);
        dome.updateMatrixWorld();
      }
      // 광원 풀 배정: 우선순위 → 카메라 거리
      const cam = ctx.camera;
      if (cam && (pool.length || spots.length)) {
        for (const r of requests) {
          const dx = r.position.x - cam.position.x, dy = r.position.y - cam.position.y, dz = r.position.z - cam.position.z;
          r._score = (r.priority || 0) * 1000 - (dx * dx + dy * dy + dz * dz);
        }
        requests.sort(byScore);
        let pi = 0, si = 0;
        for (let k = 0; k < requests.length && (pi < pool.length || si < spots.length); k++) {
          const r = requests[k];
          if (r.type === 'spot') {
            if (si >= spots.length) continue;
            const l = spots[si++], d = r.direction;
            l.position.set(r.position.x, r.position.y, r.position.z);
            if (d) l.target.position.set(r.position.x + d.x * 10, r.position.y + d.y * 10, r.position.z + d.z * 10);
            else l.target.position.set(r.position.x, r.position.y - 10, r.position.z);
            l.target.updateMatrixWorld();
            if (r.color && r.color.isColor) l.color.copy(r.color); else l.color.set(r.color ?? 0xffffff);
            l.intensity = r.intensity;
            l.distance = r.distance ?? 40;
            l.angle = r.angle ?? 0.4;
            l.penumbra = r.penumbra ?? 0.6;
          } else {
            if (pi >= pool.length) continue;
            const l = pool[pi++];
            l.position.set(r.position.x, r.position.y, r.position.z);
            if (r.color && r.color.isColor) l.color.copy(r.color); else l.color.set(r.color ?? 0xffffff);
            l.intensity = r.intensity;
            l.distance = r.distance ?? 20;
          }
        }
        for (; pi < pool.length; pi++) pool[pi].intensity = 0;
        for (; si < spots.length; si++) spots[si].intensity = 0;
      }
      if (rain) {
        const ru = rain.material.uniforms;
        ru.uTime.value = ctx.time.sim || 0;
        ru.uAmount.value = weather.rain;
        rain.visible = weather.rain > 0.02;
        if (cam) ru.uAnchor.value.copy(cam.position);
        for (let i = 0; i < RAIN_LIGHTS; i++) {
          const r = requests[i];
          if (r) {
            // 스폿은 빔 안쪽(광원 앞 4 m)의 빗줄기를 밝힌다. 등방 근사라 세기를 낮춘다
            const d = r.type === 'spot' ? r.direction : null;
            if (d) ru.uLP.value[i].set(r.position.x + d.x * 4, r.position.y + d.y * 4, r.position.z + d.z * 4);
            else ru.uLP.value[i].set(r.position.x, r.position.y, r.position.z);
            if (r.color && r.color.isColor) tmpColor.copy(r.color); else tmpColor.set(r.color ?? 0xffffff);
            ru.uLC.value[i].copy(tmpColor).multiplyScalar(r.intensity * (d ? 0.012 : 0.05));
          } else ru.uLC.value[i].setRGB(0, 0, 0);
        }
        ru.uAmb.value.setRGB(0.012 + 0.08 * (1 - night), 0.012 + 0.08 * (1 - night), 0.014 + 0.09 * (1 - night));
      }
      requests.length = 0;
      placeShadow();
    },

    onQuality(q) {
      if (!light) return;
      shadowRange = Math.min(SHADOW_RANGE_MAX, q.shadowDistance);
      const size = Math.min(SHADOW_MAP_MAX, q.shadowMapSize);
      const cam = light.shadow.camera;
      cam.left = cam.bottom = -shadowRange;
      cam.right = cam.top = shadowRange;
      cam.updateProjectionMatrix();
      if (light.shadow.mapSize.x !== size) {
        light.shadow.mapSize.set(size, size);
        if (light.shadow.map) {
          light.shadow.map.dispose();
          light.shadow.map = null;
        }
      }
      light.shadow.needsUpdate = true;
      shadowAge = 0;
    },

    dispose() {
      ctx.materials.removeGlobalPatch('env.fog');
      const scene = ctx.scene;
      if (scene) {
        if (light) {
          scene.remove(light);
          scene.remove(light.target);
          light.dispose();
        }
        if (hemi) scene.remove(hemi);
        for (const l of pool) scene.remove(l);
        for (const l of spots) { scene.remove(l); scene.remove(l.target); }
        if (rain) { scene.remove(rain); rain.geometry.dispose(); rain.material.dispose(); }
        if (dome) {
          scene.remove(dome);
          dome.geometry.dispose();
          dome.material.dispose();
        }
        if (scene.environment === envMap) scene.environment = null;
      }
      if (envTarget) envTarget.dispose();
      if (pmrem) pmrem.dispose();
      pmrem = null;
      envScene = null;
      light = hemi = dome = null;
      envMap = envTarget = null;
    },
  };
  return env;
}
