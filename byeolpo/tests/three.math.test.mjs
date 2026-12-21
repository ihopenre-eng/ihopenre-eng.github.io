// Sample test: proves that tools/register.mjs resolves 'three' and 'three/addons/*' to vendor/,
// and pins the coordinate conventions of GAME_PROMPT §6.1 in executable form.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const EPS = 1e-9;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('three resolves to the vendored r187 build', () => {
  assert.equal(THREE.REVISION, '187');
  assert.match(import.meta.resolve('three'), /vendor\/three\/build\/three\.module\.js$/);
  assert.match(import.meta.resolve('three/addons/loaders/GLTFLoader.js'), /vendor\/three\/examples\/jsm\/loaders\/GLTFLoader\.js$/);
});

test('addons share the same three instance (no duplicate module)', () => {
  const box = new THREE.BoxGeometry(1, 1, 1);
  assert.equal(box.getAttribute('position').count, 24);
  // Keep positions only: with normals and UVs every corner stays split three ways.
  const bare = new THREE.BufferGeometry();
  bare.setAttribute('position', box.getAttribute('position').clone());
  bare.setIndex(box.getIndex().clone());
  const merged = mergeVertices(bare);
  assert.ok(merged instanceof THREE.BufferGeometry, 'addon returned a foreign BufferGeometry');
  assert.equal(merged.getAttribute('position').count, 8);
  assert.equal(merged.getIndex().count, 36);
});

test('heading convention: forward = (sin h, 0, cos h), +X is left, increasing h turns left', () => {
  const up = new THREE.Vector3(0, 1, 0);
  for (const h of [0, 0.3, Math.PI / 2, 2.2, -1.1]) {
    const q = new THREE.Quaternion().setFromAxisAngle(up, h);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    assert.ok(near(fwd.x, Math.sin(h)) && near(fwd.y, 0) && near(fwd.z, Math.cos(h)), `forward at h=${h}`);
    // dirToHeading(x, z) = atan2(x, z) inverts it
    assert.ok(near(Math.atan2(fwd.x, fwd.z), Math.atan2(Math.sin(h), Math.cos(h))), `heading at h=${h}`);
  }
  // right-handed, Y up, local forward +Z → local left is +X
  const left = new THREE.Vector3().crossVectors(up, new THREE.Vector3(0, 0, 1));
  assert.deepEqual(left.toArray(), [1, 0, 0]);
  // heading +90° faces +X (east); seen from above that is a counter-clockwise (left) turn
  const east = new THREE.Vector3(0, 0, 1).applyAxisAngle(up, Math.PI / 2);
  assert.ok(near(east.x, 1) && near(east.z, 0));
});

test('matrix compose / decompose round-trips', () => {
  const p = new THREE.Vector3(12.5, -1.6, 300);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -1.3, 0.05, 'YXZ'));
  const s = new THREE.Vector3(1, 2, 0.5);
  const m = new THREE.Matrix4().compose(p, q, s);
  const p2 = new THREE.Vector3();
  const q2 = new THREE.Quaternion();
  const s2 = new THREE.Vector3();
  m.decompose(p2, q2, s2);
  assert.ok(p.distanceTo(p2) < 1e-6);
  assert.ok(s.distanceTo(s2) < 1e-6);
  assert.ok(Math.abs(Math.abs(q.dot(q2)) - 1) < 1e-6);
  const inv = m.clone().invert();
  const v = new THREE.Vector3(3, 4, 5).applyMatrix4(m).applyMatrix4(inv);
  assert.ok(v.distanceTo(new THREE.Vector3(3, 4, 5)) < 1e-5);
});

test('colour management: sRGB input is stored linear', () => {
  const c = new THREE.Color().setRGB(0.5, 0.5, 0.5, THREE.SRGBColorSpace);
  assert.ok(Math.abs(c.r - 0.21404) < 1e-4, `linear value ${c.r}`);
  assert.equal(new THREE.Color('#19C3B1').getHexString(), '19c3b1');
  assert.ok(EPS > 0);
});
