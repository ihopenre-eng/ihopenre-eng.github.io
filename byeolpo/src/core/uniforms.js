// 별포 BYEOLPO — core/uniforms.js
// Shared global uniforms (`ctx.uniforms`, GAME_PROMPT §7.5). Every entry is ONE `{value}`
// object for the whole program: put the object itself into your material
// (`uniforms: {...ctx.uniforms.pick('uTime', 'uSunDir')}` or `shader.uniforms.uTime = ctx.uniforms.uTime`)
// and it updates everywhere when its owner writes `.value`. Mutate vectors/colors in place.

import { Vector3, Vector4, Color } from 'three';

/**
 * Who writes what:
 *
 * | uniform          | type    | owner       | meaning                                                        |
 * |------------------|---------|-------------|----------------------------------------------------------------|
 * | uTime            | float   | main        | seconds of visual time; frozen while the simulation is paused  |
 * | uCameraPos       | vec3    | camera/gfx  | world-space camera position                                    |
 * | uViewport        | vec4    | gfx         | render size in px (x, y) and its reciprocal (z, w)             |
 * | uSunDir          | vec3    | env         | unit vector from the ground TOWARD the sun                     |
 * | uSunColor        | vec3    | env         | linear HDR sun colour × intensity (0 at night)                 |
 * | uMoonDir         | vec3    | env         | unit vector toward the moon                                    |
 * | uAmbientSky      | vec3    | env         | linear sky ambient                                             |
 * | uAmbientGround   | vec3    | env         | linear ground bounce ambient                                   |
 * | uFogColor        | vec3    | env         | fog colour (matches the horizon)                               |
 * | uFogSunColor     | vec3    | env         | in-scatter colour looking toward the sun                       |
 * | uFogDensity      | float   | env         | extinction per metre at ground level                           |
 * | uFogHeight       | float   | env         | height (m) over which fog density falls to 1/e                 |
 * | uNight           | float   | env         | 0 day .. 1 night                                               |
 * | uCityLights      | float   | env         | 0 off .. 1 on (street lamps, signs, windows)                   |
 * | uWetness         | float   | env         | 0 dry .. 1 soaked                                              |
 * | uRain            | float   | env         | 0 .. 1 current rainfall                                        |
 * | uWind            | vec3    | env         | xz = unit wind direction, y = strength (0 calm .. 1 storm)     |
 * | uLightning       | float   | env         | 0 .. 1 flash                                                   |
 * | uExposure        | float   | gfx         | exposure actually applied by the final pass (§13.6)            |
 *
 * @typedef {{value: any}} U
 * @typedef {Object} Uniforms
 * @property {U} uTime @property {U} uCameraPos @property {U} uViewport
 * @property {U} uSunDir @property {U} uSunColor @property {U} uMoonDir
 * @property {U} uAmbientSky @property {U} uAmbientGround
 * @property {U} uFogColor @property {U} uFogSunColor @property {U} uFogDensity @property {U} uFogHeight
 * @property {U} uNight @property {U} uCityLights @property {U} uWetness @property {U} uRain
 * @property {U} uWind @property {U} uLightning @property {U} uExposure
 * @property {(...names: string[]) => Record<string, U>} pick
 *           `{name: <the shared object>}` for the given names (throws on an unknown name).
 * @property {(name: string, value: any) => U} add
 *           Register an extra shared uniform (returns the existing object if already present).
 * @property {(name: string) => boolean} has
 * @property {() => Record<string, U>} fog
 *           The uniforms required by the fog chunk (`#include <bpFogPars>`), keyed by their GLSL
 *           names. ShaderMaterials get them wired automatically (see shaderlib.js); spread this
 *           only where that cannot happen (a RawShaderMaterial compiled outside the renderer).
 * @property {(map: Record<string, U>) => void} setFogUniforms   used by shaderlib.setFog (env)
 * @property {string[]} names
 */

/** @returns {Uniforms} */
export function createUniforms() {
  /** @type {any} */
  const u = {
    uTime: { value: 0 },
    uCameraPos: { value: new Vector3(0, 2, 0) },
    uViewport: { value: new Vector4(1280, 720, 1 / 1280, 1 / 720) },
    uSunDir: { value: new Vector3(0.35, 0.86, 0.37).normalize() },
    uSunColor: { value: new Color(3.0, 2.85, 2.6) },
    uMoonDir: { value: new Vector3(-0.3, 0.6, -0.74).normalize() },
    uAmbientSky: { value: new Color(0.55, 0.68, 0.9) },
    uAmbientGround: { value: new Color(0.32, 0.3, 0.27) },
    uFogColor: { value: new Color(0.62, 0.72, 0.84) },
    uFogSunColor: { value: new Color(1.0, 0.9, 0.72) },
    uFogDensity: { value: 0.00035 },
    uFogHeight: { value: 180 },
    uNight: { value: 0 },
    uCityLights: { value: 0 },
    uWetness: { value: 0 },
    uRain: { value: 0 },
    uWind: { value: new Vector3(0.8, 0.15, 0.6) },
    uLightning: { value: 0 },
    uExposure: { value: 1 },
  };

  let fogMap = null;

  const hidden = (name, value) => Object.defineProperty(u, name, { value, enumerable: false, writable: true });

  hidden('pick', (...names) => {
    /** @type {Record<string, U>} */
    const out = {};
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      if (!Object.prototype.hasOwnProperty.call(u, n)) throw new Error('uniforms.pick: unknown uniform "' + n + '"');
      out[n] = u[n];
    }
    return out;
  });
  hidden('add', (name, value) => {
    if (Object.prototype.hasOwnProperty.call(u, name)) return u[name];
    u[name] = { value };
    return u[name];
  });
  hidden('has', (name) => Object.prototype.hasOwnProperty.call(u, name));
  hidden('fog', () => ({ ...(fogMap || defaultFogMap()) }));
  hidden('setFogUniforms', (map) => {
    fogMap = map;
  });
  Object.defineProperty(u, 'names', { enumerable: false, get: () => Object.keys(u) });

  function defaultFogMap() {
    // Keys are the GLSL names used by the placeholder fog chunk in shaderlib.js.
    return {
      bpFogColor: u.uFogColor,
      bpFogSunColor: u.uFogSunColor,
      bpFogDensity: u.uFogDensity,
      bpFogHeight: u.uFogHeight,
      bpFogSunDir: u.uSunDir,
      bpFogCamPos: u.uCameraPos,
    };
  }

  return u;
}

export default createUniforms;
