// 별포 BYEOLPO — core/mathx.js
// Small allocation-free math helpers shared by every system (GAME_PROMPT §7.11).
//
// Conventions (GAME_PROMPT §6.1): right-handed, Y up, +X east, +Z south. An entity's local
// forward is +Z, so a heading θ (rotation about Y) gives forward = (sin θ, 0, cos θ) and
// +X is the entity's LEFT. Increasing heading turns left (counter-clockwise seen from above).

import { Vector3, Quaternion } from 'three';

export const TAU = Math.PI * 2;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

const POOL_SIZE = 32;
const _v3 = [];
const _q = [];
for (let i = 0; i < POOL_SIZE; i++) {
  _v3.push(new Vector3());
  _q.push(new Quaternion());
}

/**
 * Clamp `x` to [lo, hi].
 * @param {number} x @param {number} lo @param {number} hi @returns {number}
 */
export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

/** @param {number} x @returns {number} x clamped to [0, 1] */
export function saturate(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/**
 * Linear interpolation.
 * @param {number} a @param {number} b @param {number} t @returns {number}
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Inverse lerp: where `x` sits between a and b (unclamped; 0 when a === b).
 * @param {number} a @param {number} b @param {number} x @returns {number}
 */
export function invLerp(a, b, x) {
  return a === b ? 0 : (x - a) / (b - a);
}

/**
 * Remap x from [a0, a1] to [b0, b1].
 * @param {number} x @param {number} a0 @param {number} a1 @param {number} b0 @param {number} b1
 * @param {boolean} [clamped=true] clamp the result to [b0, b1]
 * @returns {number}
 */
export function remap(x, a0, a1, b0, b1, clamped = true) {
  let t = a0 === a1 ? 0 : (x - a0) / (a1 - a0);
  if (clamped) t = t < 0 ? 0 : t > 1 ? 1 : t;
  return b0 + (b1 - b0) * t;
}

/**
 * Frame-rate independent exponential smoothing toward `b`.
 * `lambda` is the decay rate in 1/s (higher = snappier; ~63% of the gap closes in 1/lambda s).
 * @param {number} a current @param {number} b target @param {number} lambda @param {number} dt
 * @returns {number}
 */
export function damp(a, b, lambda, dt) {
  return a + (b - a) * (1 - Math.exp(-lambda * dt));
}

/**
 * Move `a` toward `b` by at most `maxDelta` (never overshoots).
 * @param {number} a @param {number} b @param {number} maxDelta @returns {number}
 */
export function approach(a, b, maxDelta) {
  const d = b - a;
  if (d > maxDelta) return a + maxDelta;
  if (d < -maxDelta) return a - maxDelta;
  return b;
}

/**
 * Hermite smoothstep; 0 below e0, 1 above e1.
 * @param {number} e0 @param {number} e1 @param {number} x @returns {number}
 */
export function smoothstep(e0, e1, x) {
  if (e0 === e1) return x < e0 ? 0 : 1;
  let t = (x - e0) / (e1 - e0);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

/**
 * Wrap an angle to (-π, π].
 * @param {number} a radians @returns {number}
 */
export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a <= 0) a += TAU;
  return a - Math.PI;
}

/**
 * Shortest signed rotation that takes heading `from` to heading `to`, in (-π, π].
 * @param {number} from @param {number} to @returns {number}
 */
export function angleDelta(from, to) {
  return wrapAngle(to - from);
}

/**
 * Interpolate between two angles along the shortest arc.
 * @param {number} a @param {number} b @param {number} t @returns {number}
 */
export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

/**
 * `damp` for angles (shortest arc). Result is NOT wrapped.
 * @param {number} a @param {number} b @param {number} lambda @param {number} dt @returns {number}
 */
export function dampAngle(a, b, lambda, dt) {
  return a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));
}

/**
 * Heading (rad about +Y) → unit forward vector (sin h, 0, cos h).
 * @template {{x:number,y:number,z:number}} T
 * @param {number} h @param {T} out @returns {T}
 */
export function headingToDir(h, out) {
  out.x = Math.sin(h);
  out.y = 0;
  out.z = Math.cos(h);
  return out;
}

/**
 * Horizontal direction → heading. `dirToHeading(0, 1) === 0` (facing +Z / south).
 * @param {number} x @param {number} z @returns {number}
 */
export function dirToHeading(x, z) {
  return Math.atan2(x, z);
}

/**
 * Heading → the unit vector pointing to the entity's RIGHT, (-cos h, 0, sin h).
 * @template {{x:number,y:number,z:number}} T
 * @param {number} h @param {T} out @returns {T}
 */
export function headingToRight(h, out) {
  out.x = -Math.cos(h);
  out.y = 0;
  out.z = Math.sin(h);
  return out;
}

/**
 * Quaternion for a pure yaw of `h` radians.
 * @template {{x:number,y:number,z:number,w:number}} T
 * @param {number} h @param {T} out @returns {T}
 */
export function quatFromHeading(h, out) {
  out.x = 0;
  out.y = Math.sin(h * 0.5);
  out.z = 0;
  out.w = Math.cos(h * 0.5);
  return out;
}

/**
 * Heading of the local +Z axis of a (not necessarily yaw-only) rotation.
 * @param {{x:number,y:number,z:number,w:number}} q @returns {number}
 */
export function headingFromQuat(q) {
  const fx = 2 * (q.x * q.z + q.w * q.y);
  const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return Math.atan2(fx, fz);
}

/**
 * Pooled scratch Vector3. Slots are shared by the whole program: use them only inside one
 * function and never keep a slot across a call into another module.
 * @param {number} i slot 0..31 @returns {import('three').Vector3}
 */
export function tmpV3(i) {
  return _v3[i];
}

/**
 * Pooled scratch Quaternion (same rules as tmpV3).
 * @param {number} i slot 0..31 @returns {import('three').Quaternion}
 */
export function tmpQ(i) {
  return _q[i];
}

/** @param {number} ms metres per second @returns {number} km/h */
export function toKmh(ms) {
  return ms * 3.6;
}

/** @param {number} kmh @returns {number} metres per second */
export function toMs(kmh) {
  return kmh / 3.6;
}

/**
 * Squared horizontal distance.
 * @param {number} ax @param {number} az @param {number} bx @param {number} bz @returns {number}
 */
export function dist2XZ(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/**
 * Deterministic integer hash of two integers → float in [0, 1). Handy for per-tile variation
 * that must not depend on build order.
 * @param {number} x @param {number} y @param {number} [seed=0] @returns {number}
 */
export function hash2(x, y, seed = 0) {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Next power of two ≥ x (x ≥ 1). @param {number} x @returns {number} */
export function ceilPow2(x) {
  return Math.pow(2, Math.ceil(Math.log2(Math.max(1, x))));
}

/** Nearest power of two to x (x ≥ 1). @param {number} x @returns {number} */
export function roundPow2(x) {
  return Math.pow(2, Math.round(Math.log2(Math.max(1, x))));
}

export const mathx = {
  TAU, DEG2RAD, RAD2DEG,
  clamp, saturate, lerp, invLerp, remap, damp, approach, smoothstep,
  wrapAngle, angleDelta, lerpAngle, dampAngle,
  headingToDir, headingToRight, dirToHeading, quatFromHeading, headingFromQuat,
  tmpV3, tmpQ, toKmh, toMs, dist2XZ, hash2, ceilPow2, roundPow2,
};

export default mathx;
