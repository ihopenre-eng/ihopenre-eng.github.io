// 별포 BYEOLPO — core/shaderlib.js
// Shared GLSL (`ctx.shaderlib`). Everything is registered as a three.js shader chunk so any
// shader — built-in material patch or custom ShaderMaterial — can pull it in with
// `#include <...>`. Includes are resolved when a program is compiled, so a chunk replaced
// during init (env installing the real atmosphere) reaches every material automatically.
//
//   #include <bpFogPars>      fragment GLOBAL scope: fog uniforms + `vec3 bpApplyFog(vec3 color, vec3 worldPos)`
//   #include <bpApplyFog>     inside main(), after the colour is final: fogs gl_FragColor.rgb using
//                             BP_WORLD_POS (#define BP_WORLD_POS <your world-position varying>;
//                             default vWorldPosition). Or call bpApplyFog(color, worldPos) yourself.
//   #include <bp_noise>       hash / value / perlin / simplex / fbm / voronoi (see NOISE_GLSL)
//   #include <bp_common>      small colour & math helpers
//
// Atmosphere contract (GAME_PROMPT §6.8, §13.6): core registers both fog chunks at boot with a
// PLACEHOLDER (exponential height fog + sun glow). env replaces them in its init — either by
// assigning THREE.ShaderChunk.bpFogPars / bpApplyFog directly or, better, with
// `shaderlib.setFog({pars, apply?, uniforms})`, which also tells the core which uniform
// objects the new chunk needs.
//
// Custom ShaderMaterial recipe — nothing but the include and the call:
//   fragmentShader: `#include <bpFogPars>
//                    varying vec3 vWorldPos; ... gl_FragColor.rgb = bpApplyFog( col, vWorldPos );`
// The uniforms are wired automatically: when a ShaderMaterial is compiled, the fog uniforms
// and every global `ctx.uniforms` entry that its source mentions (uTime, uSunDir, uWetness ...)
// are added to `material.uniforms` unless the material already defines them.

import { ShaderChunk, ShaderMaterial } from 'three';

/** GLSL ES 3.00 noise library. All functions are prefixed `bp` and include-guarded. */
export const NOISE_GLSL = /* glsl */ `
#ifndef BP_NOISE_GLSL
#define BP_NOISE_GLSL
// ---- hashes: integer PCG on the float bit pattern → identical on every GPU ----
uint bpPcg( uint v ) {
	uint s = v * 747796405u + 2891336453u;
	uint w = ( ( s >> ( ( s >> 28u ) + 4u ) ) ^ s ) * 277803737u;
	return ( w >> 22u ) ^ w;
}
float bpU2F( uint v ) { return float( v >> 8u ) * 5.9604644775390625e-8; } // [0,1)
float bpHash11( float p ) { return bpU2F( bpPcg( floatBitsToUint( p + 0.0 ) ) ); }
float bpHash12( vec2 p ) { uvec2 q = floatBitsToUint( p + 0.0 ); return bpU2F( bpPcg( q.x ^ bpPcg( q.y ) ) ); }
float bpHash13( vec3 p ) { uvec3 q = floatBitsToUint( p + 0.0 ); return bpU2F( bpPcg( q.x ^ bpPcg( q.y ^ bpPcg( q.z ) ) ) ); }
vec2 bpHash22( vec2 p ) { uvec2 q = floatBitsToUint( p + 0.0 ); uint a = bpPcg( q.x ^ bpPcg( q.y ) ); return vec2( bpU2F( a ), bpU2F( bpPcg( a ) ) ); }
vec3 bpHash32( vec2 p ) { uvec2 q = floatBitsToUint( p + 0.0 ); uint a = bpPcg( q.x ^ bpPcg( q.y ) ); uint b = bpPcg( a ); return vec3( bpU2F( a ), bpU2F( b ), bpU2F( bpPcg( b ) ) ); }
vec3 bpHash33( vec3 p ) { uvec3 q = floatBitsToUint( p + 0.0 ); uint a = bpPcg( q.x ^ bpPcg( q.y ^ bpPcg( q.z ) ) ); uint b = bpPcg( a ); return vec3( bpU2F( a ), bpU2F( b ), bpU2F( bpPcg( b ) ) ); }

// ---- value noise, 0..1 ----
float bpValue( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p ); vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( bpHash12( i ), bpHash12( i + vec2( 1.0, 0.0 ) ), u.x ),
	            mix( bpHash12( i + vec2( 0.0, 1.0 ) ), bpHash12( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
// Tileable: repeats every 'period' (integers) lattice cells.
float bpValueP( vec2 p, vec2 period ) {
	vec2 i = floor( p ); vec2 f = fract( p ); vec2 u = f * f * ( 3.0 - 2.0 * f );
	vec2 i0 = mod( i, period ); vec2 i1 = mod( i + 1.0, period );
	return mix( mix( bpHash12( i0 ), bpHash12( vec2( i1.x, i0.y ) ), u.x ),
	            mix( bpHash12( vec2( i0.x, i1.y ) ), bpHash12( i1 ), u.x ), u.y );
}
float bpValue3( vec3 p ) {
	vec3 i = floor( p ); vec3 f = fract( p ); vec3 u = f * f * ( 3.0 - 2.0 * f );
	float a = mix( bpHash13( i ), bpHash13( i + vec3( 1.0, 0.0, 0.0 ) ), u.x );
	float b = mix( bpHash13( i + vec3( 0.0, 1.0, 0.0 ) ), bpHash13( i + vec3( 1.0, 1.0, 0.0 ) ), u.x );
	float c = mix( bpHash13( i + vec3( 0.0, 0.0, 1.0 ) ), bpHash13( i + vec3( 1.0, 0.0, 1.0 ) ), u.x );
	float d = mix( bpHash13( i + vec3( 0.0, 1.0, 1.0 ) ), bpHash13( i + vec3( 1.0, 1.0, 1.0 ) ), u.x );
	return mix( mix( a, b, u.y ), mix( c, d, u.y ), u.z );
}

// ---- gradient noise, about -1..1 ----
vec2 bpGrad2( vec2 i ) { float a = bpHash12( i ) * 6.28318530718; return vec2( cos( a ), sin( a ) ); }
float bpPerlin( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p ); vec2 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
	float a = dot( bpGrad2( i ), f );
	float b = dot( bpGrad2( i + vec2( 1.0, 0.0 ) ), f - vec2( 1.0, 0.0 ) );
	float c = dot( bpGrad2( i + vec2( 0.0, 1.0 ) ), f - vec2( 0.0, 1.0 ) );
	float d = dot( bpGrad2( i + vec2( 1.0, 1.0 ) ), f - vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y ) * 1.41421356;
}
float bpPerlinP( vec2 p, vec2 period ) {
	vec2 i = floor( p ); vec2 f = fract( p ); vec2 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
	vec2 i0 = mod( i, period ); vec2 i1 = mod( i + 1.0, period );
	float a = dot( bpGrad2( i0 ), f );
	float b = dot( bpGrad2( vec2( i1.x, i0.y ) ), f - vec2( 1.0, 0.0 ) );
	float c = dot( bpGrad2( vec2( i0.x, i1.y ) ), f - vec2( 0.0, 1.0 ) );
	float d = dot( bpGrad2( i1 ), f - vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y ) * 1.41421356;
}
float bpSimplex( vec2 p ) {
	const float F = 0.36602540378; const float G = 0.21132486540;
	vec2 i = floor( p + ( p.x + p.y ) * F );
	vec2 a = p - i + ( i.x + i.y ) * G;
	vec2 o = a.x > a.y ? vec2( 1.0, 0.0 ) : vec2( 0.0, 1.0 );
	vec2 b = a - o + G;
	vec2 c = a - 1.0 + 2.0 * G;
	vec3 h = max( 0.5 - vec3( dot( a, a ), dot( b, b ), dot( c, c ) ), 0.0 );
	h = h * h; h = h * h;
	return dot( h * vec3( dot( a, bpGrad2( i ) ), dot( b, bpGrad2( i + o ) ), dot( c, bpGrad2( i + 1.0 ) ) ), vec3( 99.2 ) );
}

// ---- fractal sums, 0..1 ----
float bpFbm( vec2 p, int octaves ) {
	float amp = 0.5; float sum = 0.0; float norm = 0.0;
	for ( int i = 0; i < octaves; i ++ ) { sum += amp * bpValue( p ); norm += amp; p = p * 2.03 + vec2( 17.31, 9.17 ); amp *= 0.5; }
	return sum / max( norm, 1e-5 );
}
float bpFbmP( vec2 p, vec2 period, int octaves ) {
	float amp = 0.5; float sum = 0.0; float norm = 0.0;
	for ( int i = 0; i < octaves; i ++ ) { sum += amp * bpValueP( p + float( i ) * 0.5, period ); norm += amp; p *= 2.0; period *= 2.0; amp *= 0.5; }
	return sum / max( norm, 1e-5 );
}
float bpFbm3( vec3 p, int octaves ) {
	float amp = 0.5; float sum = 0.0; float norm = 0.0;
	for ( int i = 0; i < octaves; i ++ ) { sum += amp * bpValue3( p ); norm += amp; p = p * 2.02 + vec3( 11.7, 5.3, 23.1 ); amp *= 0.5; }
	return sum / max( norm, 1e-5 );
}
// Billowy / ridged variant built on gradient noise, 0..1.
float bpRidged( vec2 p, int octaves ) {
	float amp = 0.5; float sum = 0.0; float norm = 0.0;
	for ( int i = 0; i < octaves; i ++ ) { float n = 1.0 - abs( bpPerlin( p ) ); sum += amp * n * n; norm += amp; p = p * 2.07 + vec2( 3.1, 7.9 ); amp *= 0.5; }
	return sum / max( norm, 1e-5 );
}

// ---- cellular: returns ( F1, F2, random id of the nearest cell ) ----
vec3 bpVoronoi( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p ); float d1 = 8.0; float d2 = 8.0; float id = 0.0;
	for ( int y = - 1; y <= 1; y ++ ) for ( int x = - 1; x <= 1; x ++ ) {
		vec2 g = vec2( float( x ), float( y ) ); vec2 c = i + g;
		vec2 r = g + bpHash22( c ) - f; float d = dot( r, r );
		if ( d < d1 ) { d2 = d1; d1 = d; id = bpHash12( c + 31.7 ); } else if ( d < d2 ) { d2 = d; }
	}
	return vec3( sqrt( d1 ), sqrt( d2 ), id );
}
vec3 bpVoronoiP( vec2 p, vec2 period ) {
	vec2 i = floor( p ); vec2 f = fract( p ); float d1 = 8.0; float d2 = 8.0; float id = 0.0;
	for ( int y = - 1; y <= 1; y ++ ) for ( int x = - 1; x <= 1; x ++ ) {
		vec2 g = vec2( float( x ), float( y ) ); vec2 c = mod( i + g, period );
		vec2 r = g + bpHash22( c ) - f; float d = dot( r, r );
		if ( d < d1 ) { d2 = d1; d1 = d; id = bpHash12( c + 31.7 ); } else if ( d < d2 ) { d2 = d; }
	}
	return vec3( sqrt( d1 ), sqrt( d2 ), id );
}
#endif
`;

/** Small shared helpers. */
export const COMMON_GLSL = /* glsl */ `
#ifndef BP_COMMON_GLSL
#define BP_COMMON_GLSL
float bpSaturate( float x ) { return clamp( x, 0.0, 1.0 ); }
float bpLuma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
float bpRemap( float x, float a0, float a1, float b0, float b1 ) { return b0 + ( b1 - b0 ) * clamp( ( x - a0 ) / ( a1 - a0 ), 0.0, 1.0 ); }
vec3 bpSrgbToLinear( vec3 c ) { return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) ); }
vec3 bpLinearToSrgb( vec3 c ) { return mix( c * 12.92, 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) ); }
// Anti-aliased step for procedural lines/grids: 1 where x > edge.
float bpAaStep( float edge, float x ) { float w = fwidth( x ) * 0.75; return smoothstep( edge - w, edge + w, x ); }
#endif
`;

/** Placeholder atmosphere: exponential height fog with a glow toward the sun. */
const FOG_PARS_PLACEHOLDER = /* glsl */ `
#ifndef BP_FOG_PARS
#define BP_FOG_PARS
uniform vec3 bpFogColor;
uniform vec3 bpFogSunColor;
uniform float bpFogDensity;
uniform float bpFogHeight;
uniform vec3 bpFogSunDir;
uniform vec3 bpFogCamPos;
vec3 bpApplyFog( vec3 color, vec3 worldPos ) {
	vec3 toP = worldPos - bpFogCamPos;
	float dist = length( toP );
	vec3 dir = toP / max( dist, 1e-4 );
	// optical depth of an exp( -y / H ) medium integrated along the view ray
	float k = dir.y * dist / max( bpFogHeight, 1.0 );
	float slab = abs( k ) > 1e-3 ? ( 1.0 - exp( - k ) ) / k : 1.0;
	float od = bpFogDensity * exp( - max( bpFogCamPos.y, 0.0 ) / max( bpFogHeight, 1.0 ) ) * dist * slab;
	float f = 1.0 - exp( - od );
	float sunAmt = pow( max( dot( dir, bpFogSunDir ), 0.0 ), 8.0 );
	return mix( color, mix( bpFogColor, bpFogSunColor, sunAmt * 0.6 ), clamp( f, 0.0, 1.0 ) );
}
#endif
`;

const FOG_APPLY_DEFAULT = /* glsl */ `
#ifndef BP_WORLD_POS
	#define BP_WORLD_POS vWorldPosition
#endif
gl_FragColor.rgb = bpApplyFog( gl_FragColor.rgb, BP_WORLD_POS );
`;

/** Vertex shader for full-screen passes drawn with `shaderlib.fullscreenGeometry`-style triangles. */
export const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = position.xy * 0.5 + 0.5;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

/**
 * @typedef {Object} ShaderLib
 * @property {string} bpFogPars     the line `#include <bpFogPars>` — put at fragment global scope
 * @property {string} bpApplyFog    the line `#include <bpApplyFog>` — put at the end of main()
 * @property {string} noise         `#include <bp_noise>`
 * @property {string} common        `#include <bp_common>`
 * @property {string} fullscreenVertex
 * @property {{pars: string, apply: string}} fog   GLSL the two fog includes currently expand to
 * @property {(def: {pars: string, apply?: string, uniforms?: Record<string, {value:any}>}) => void} setFog
 *           Install the real atmosphere (env, during init). `pars` must define
 *           `vec3 bpApplyFog(vec3 color, vec3 worldPos)`; prefix its uniforms `bpFog*` so they
 *           never clash with a shader's own declarations. `uniforms` maps those GLSL names to
 *           uniform objects; it is what gets auto-wired into custom materials afterwards
 *           (and what `ctx.uniforms.fog()` returns).
 * @property {(name: string, glsl: string) => string} chunk
 *           Register `#include <name>` (use a `bp` prefix); returns the include line.
 * @property {(material: any, shader: {uniforms: any, vertexShader: string, fragmentShader: string}) => void} wireUniforms
 *           Add the fog uniforms / mentioned global uniforms to `shader.uniforms` (missing keys
 *           only). Runs automatically for every ShaderMaterial; exposed for materials.js.
 * @property {(u: any) => boolean} isShared
 *           true if `u` is one of the shared global / fog uniform objects (materials.clone re-links them)
 * @property {number} fogVersion    bumped by setFog (materials use it in their cache key)
 */

// One ShaderMaterial.prototype hook serves whichever context was created last (a page has one).
/** @type {{uniforms: any}|null} */
let active = null;
/** @type {Map<string, RegExp>} */
const wordPatterns = new Map();

function mentions(src, name) {
  if (src.indexOf(name) < 0) return false;
  let re = wordPatterns.get(name);
  if (!re) wordPatterns.set(name, (re = new RegExp('\\b' + name + '\\b')));
  return re.test(src);
}

function wireUniforms(material, shader) {
  const a = active;
  if (!a || !shader || !shader.uniforms) return;
  const target = shader.uniforms;
  let src = (shader.fragmentShader || '') + '\n' + (shader.vertexShader || '');
  if (src.indexOf('bpApplyFog') >= 0 || src.indexOf('bpFogPars') >= 0) {
    // Always the shared objects: three's Material.clone() deep-copies uniforms, and a private
    // copy of a fog uniform is never what anyone wants.
    const fog = a.uniforms.fog();
    for (const k in fog) target[k] = fog[k];
    // env's chunk may read global uniforms by their own names as well
    src += '\n' + (ShaderChunk.bpFogPars || '');
  }
  const names = a.uniforms.names;
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    if (!(n in target) && mentions(src, n)) target[n] = a.uniforms[n];
  }
}

function installAutoWire() {
  const proto = /** @type {any} */ (ShaderMaterial.prototype);
  if (proto.__bpAutoWire) return;
  // Material.prototype.onBeforeCompile is an empty method, so nothing is lost by overriding it
  // for shader materials. Instances that get their own hook (materials.patch) call
  // shaderlib.wireUniforms from the composed hook instead.
  proto.onBeforeCompile = function bpAutoWire(shader) {
    wireUniforms(this, shader);
  };
  Object.defineProperty(proto, '__bpAutoWire', { value: true, enumerable: false });
}

/**
 * @param {{uniforms?: import('./uniforms.js').Uniforms, onFogChanged?: () => void}} [deps]
 * @returns {ShaderLib}
 */
export function createShaderLib(deps = {}) {
  const chunks = /** @type {Record<string, string>} */ (ShaderChunk);
  chunks.bp_noise = NOISE_GLSL;
  chunks.bp_common = COMMON_GLSL;
  chunks.bpFogPars = FOG_PARS_PLACEHOLDER;
  chunks.bpApplyFog = FOG_APPLY_DEFAULT;
  if (deps.uniforms) {
    active = { uniforms: deps.uniforms };
    installAutoWire();
  }

  /** @type {ShaderLib} */
  const lib = {
    bpFogPars: '#include <bpFogPars>',
    bpApplyFog: '#include <bpApplyFog>',
    noise: '#include <bp_noise>',
    common: '#include <bp_common>',
    fullscreenVertex: FULLSCREEN_VERTEX,
    fogVersion: 0,
    get fog() {
      return { pars: chunks.bpFogPars, apply: chunks.bpApplyFog };
    },
    setFog(def) {
      if (!def || typeof def.pars !== 'string' || def.pars.indexOf('bpApplyFog') < 0) {
        throw new Error('shaderlib.setFog: `pars` must define vec3 bpApplyFog(vec3 color, vec3 worldPos)');
      }
      chunks.bpFogPars = def.pars;
      if (typeof def.apply === 'string') chunks.bpApplyFog = def.apply;
      if (def.uniforms && deps.uniforms) deps.uniforms.setFogUniforms(def.uniforms);
      lib.fogVersion++;
      if (deps.onFogChanged) deps.onFogChanged();
    },
    chunk(name, glsl) {
      chunks[name] = glsl;
      return '#include <' + name + '>';
    },
    wireUniforms,
    isShared(u) {
      const g = deps.uniforms;
      if (!g || !u) return false;
      const names = g.names;
      for (let i = 0; i < names.length; i++) if (g[names[i]] === u) return true;
      const fog = g.fog();
      for (const k in fog) if (fog[k] === u) return true;
      return false;
    },
  };
  return lib;
}

export default createShaderLib;
