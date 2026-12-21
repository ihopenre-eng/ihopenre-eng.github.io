// 별포 BYEOLPO — _stubs/env.js
// Stub of system `env` (GAME_PROMPT §9.B, §13.5, §13.6): the whole public API with the
// simplest thing that lights a scene — one directional light in a fixed "noon" direction
// (one shadow map), a hemisphere light, a two-colour sky dome, exponential fog, and a clock
// and weather state that only dim / grey those. `lights.submit` accepts and ignores.
//
// It owns what §13.6 gives to env: scene.background / environment, the lights, the
// renderer.shadowMap settings and every env uniform of §7.5.

import {
  DirectionalLight, HemisphereLight, Color, Vector3, Mesh, SphereGeometry, MeshBasicMaterial,
  BufferAttribute, BackSide, PCFShadowMap, PMREMGenerator, Scene,
} from 'three';

const START_HOURS = 8.5;
const DEFAULT_TIME_SCALE = 0.5;            // game minutes per real second
/** fixed sun direction (toward the sun): about 55° up, from the south-east */
const SUN_DIR = [0.42, 0.82, 0.39];
const SUN_INTENSITY = Math.PI;             // clear noon = π ↔ exposure 1.0 (§13.5)
const MOON_INTENSITY = 0.32;
const HEMI_DAY = 0.55;
const HEMI_NIGHT = 0.5;
const ENV_INTENSITY = 0.45;
const EXPOSURE_DAY = 1.0;
const EXPOSURE_NIGHT = 1.8;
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

// linear, scene-referred colours
const C = {
  zenithDay: [0.1, 0.27, 0.78], horizonDay: [0.52, 0.7, 0.95], sunDay: [1.0, 0.96, 0.9],
  zenithNight: [0.006, 0.012, 0.04], horizonNight: [0.03, 0.045, 0.1], moon: [0.55, 0.68, 1.0],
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
  let shadowRange = SHADOW_RANGE_MAX;
  const zen = [0, 0, 0];
  const hor = [0, 0, 0];
  const gnd = [0, 0, 0];
  const col = [0, 0, 0];
  const sc = [0, 0, 0];
  const right = new Vector3();
  const up = new Vector3();
  const centre = new Vector3();
  const fwd = new Vector3();
  const hourEvent = { hour: 0 };

  function paintDome() {
    if (!dome) return;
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
    night = h < 12 ? 1 - smooth(DAWN[0], DAWN[1], h) : smooth(DUSK[0], DUSK[1], h);
    cityLights = smooth(0.25, 0.6, night);
    const cloud = weather.cloudCover;
    const day = 1 - night;

    sun.intensity = SUN_INTENSITY * day * (1 - 0.65 * cloud);
    moon.intensity = MOON_INTENSITY * night * (1 - 0.5 * cloud);
    mix3(sc, C.sunDay, C.moon, night);
    sun.color.setRGB(sc[0], sc[1], sc[2]);

    mix3(zen, C.zenithDay, C.zenithNight, night);
    mix3(hor, C.horizonDay, C.horizonNight, night);
    const grey = [C.overcast[0] * (day + 0.06), C.overcast[1] * (day + 0.07), C.overcast[2] * (day + 0.1)];
    mix3(zen, zen, grey, cloud * 0.9);
    mix3(hor, hor, grey, cloud * 0.8);
    mix3(gnd, C.groundDay, C.groundNight, night);

    if (light) {
      light.color.copy(sun.color);
      light.intensity = sun.intensity + moon.intensity;
    }
    if (hemi) {
      hemi.color.setRGB(hor[0], hor[1], hor[2]);
      hemi.groundColor.setRGB(gnd[0], gnd[1], gnd[2]);
      hemi.intensity = HEMI_DAY * day + HEMI_NIGHT * night * 6;
    }
    paintDome();
    if (ctx.scene) {
      if (ctx.scene.background && ctx.scene.background.isColor) ctx.scene.background.setRGB(hor[0], hor[1], hor[2]);
      ctx.scene.environmentIntensity = ENV_INTENSITY * (0.12 + 0.88 * day) * (1 - 0.3 * cloud);
    }

    u.uSunDir.value.copy(sunDir);
    u.uMoonDir.value.copy(sunDir);
    u.uSunColor.value.setRGB(sc[0] * sun.intensity, sc[1] * sun.intensity, sc[2] * sun.intensity);
    u.uAmbientSky.value.setRGB(hor[0], hor[1], hor[2]);
    u.uAmbientGround.value.setRGB(gnd[0], gnd[1], gnd[2]);
    u.uFogColor.value.setRGB(hor[0], hor[1], hor[2]);
    u.uFogSunColor.value.setRGB(C.fogSun[0] * (day + 0.05), C.fogSun[1] * (day + 0.05), C.fogSun[2] * (day + 0.08));
    u.uFogDensity.value = FOG_DENSITY * (1 + weather.fog * 28 + weather.rain * 4);
    u.uFogHeight.value = FOG_HEIGHT;
    u.uNight.value = night;
    u.uCityLights.value = cityLights;
    u.uRain.value = weather.rain;
    u.uWetness.value = weather.wetness;
    const wl = weather.wind.length();
    u.uWind.value.set(wl > 1e-5 ? weather.wind.x / wl : 1, wl, wl > 1e-5 ? weather.wind.z / wl : 0);
    u.uLightning.value = weather.lightning;

    const gfx = ctx.sys.gfx;
    if (gfx && typeof gfx.setGrade === 'function') gfx.setGrade({ exposure: EXPOSURE_DAY + (EXPOSURE_NIGHT - EXPOSURE_DAY) * night }, 'base');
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
  }

  function buildEnvMap() {
    const renderer = ctx.renderer;
    if (!renderer || !dome) return;
    try {
      const pmrem = new PMREMGenerator(renderer);
      const s = new Scene();
      const copy = new Mesh(dome.geometry, dome.material);
      copy.scale.setScalar(50);
      s.add(copy);
      envTarget = pmrem.fromScene(s, 0, 1, 200);
      envMap = envTarget.texture;
      pmrem.dispose();
      ctx.scene.environment = envMap;
    } catch (err) {
      ctx.debug.warn('env', 'stub: no environment map (' + (err && err.message) + ')');
      envMap = null;
    }
  }

  const env = {
    name: 'env',
    isStub: true,
    time,
    sun,
    moon,
    weather,
    weatherAuto: false,
    lights: { submit() {}, maxPoint: 0, maxSpot: 0 },
    get night() {
      return night;
    },
    get cityLights() {
      return cityLights;
    },
    get envMap() {
      return envMap;
    },

    init() {
      const scene = ctx.scene;
      right.crossVectors(new Vector3(0, 1, 0), sunDir).normalize();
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
        scene.add(light);
        scene.add(light.target);

        hemi = new HemisphereLight(0xffffff, 0x444444, HEMI_DAY);
        hemi.name = 'env.hemi';
        scene.add(hemi);

        const geo = new SphereGeometry(1, 32, 20);
        geo.setAttribute('color', new BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
        dome = new Mesh(geo, new MeshBasicMaterial({ vertexColors: true, side: BackSide, depthWrite: false, fog: false }));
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
    },

    lateUpdate() {
      if (dome && ctx.camera) {
        dome.position.copy(ctx.camera.position);
        dome.updateMatrixWorld();
      }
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
        if (dome) {
          scene.remove(dome);
          dome.geometry.dispose();
          dome.material.dispose();
        }
        if (scene.environment === envMap) scene.environment = null;
      }
      if (envTarget) envTarget.dispose();
      light = hemi = dome = null;
      envMap = envTarget = null;
    },
  };
  return env;
}
