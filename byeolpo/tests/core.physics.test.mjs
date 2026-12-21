// ctx.physics on its own (src/core/physics.js): static collider groups, the fixed step, queries,
// collision filters, events and render interpolation.
//   node --import ./tools/register.mjs --test tests/core.physics.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from 'rapier';
import { createPhysics } from '../src/core/physics.js';

await RAPIER.init();

const DOWN = { x: 0, y: -1, z: 0 };

/** a physics world with a 100 m ground slab whose top is at y = 0 */
function makeWorld() {
  const errors = [];
  const physics = createPhysics(RAPIER, { onError: (phase, err) => errors.push(phase + ':' + err.message) });
  const ground = physics.staticGroup();
  ground.addBox({ x: 0, y: -1, z: 0, hx: 50, hy: 1, hz: 50, userData: { type: 'ground', surface: 'asphalt' } });
  return { physics, ground, errors };
}

function addBall(physics, { x = 0, y = 3, z = 0, radius = 0.5, groups = physics.preset.prop, userData = { type: 'prop' } } = {}) {
  const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z));
  const collider = physics.world.createCollider(RAPIER.ColliderDesc.ball(radius).setRestitution(0).setCollisionGroups(groups), body);
  physics.setUserData(collider, userData);
  return { body, collider };
}

test('a dynamic sphere dropped on a ground collider comes to rest on it', () => {
  const { physics, errors } = makeWorld();
  const radius = 0.5;
  const { body } = addBall(physics, { y: 3, radius });
  for (let i = 0; i < 240; i++) physics.step();
  const p = body.translation();
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), 'NaN in the body position');
  assert.ok(Math.abs(p.y - radius) < 0.02, `resting height ${p.y}`);
  assert.ok(Math.abs(body.linvel().y) < 0.05, `still moving: vy=${body.linvel().y}`);
  assert.ok(Math.hypot(p.x, p.z) < 0.01, 'it did not drift sideways');
  assert.equal(physics.steps, 240);
  assert.deepEqual(errors, []);
  physics.dispose();
});

test('raycast: hit point, normal, distance and user data; queries see new colliders without a step', () => {
  const { physics } = makeWorld();
  physics.refreshQueries();
  const hit = physics.raycast({ x: 3, y: 10, z: -4 }, DOWN, 50);
  assert.ok(hit, 'the ray missed the ground');
  assert.ok(Math.abs(hit.toi - 10) < 1e-3, `toi=${hit.toi}`);
  assert.ok(Math.abs(hit.point.y) < 1e-3 && Math.abs(hit.point.x - 3) < 1e-3);
  assert.ok(hit.normal.y > 0.99);
  assert.deepEqual(hit.userData, { type: 'ground', surface: 'asphalt' });
  assert.equal(physics.raycast({ x: 3, y: 10, z: -4 }, DOWN, 5), null, 'maxDist is respected');
  assert.equal(physics.raycast({ x: 300, y: 10, z: 0 }, DOWN, 50), null, 'nothing out there');
  physics.dispose();
});

test('static groups: box rotation, cylinders and removal as a batch', () => {
  const { physics } = makeWorld();
  const g = physics.staticGroup();
  // a 6 m × 2 m wall turned 90 degrees: long axis along z afterwards
  g.addBox({ x: 10, y: 1, z: 0, hx: 3, hy: 1, hz: 0.2, rotY: Math.PI / 2, userData: { type: 'building' } });
  g.addCylinder({ x: -10, y: 1.5, z: 0, radius: 0.4, halfHeight: 1.5, userData: { type: 'prop', surface: 'metal' } });
  assert.equal(g.count, 2);
  physics.refreshQueries();
  const top = (x, z) => {
    const h = physics.raycast({ x, y: 20, z }, DOWN, 50);
    return h ? 20 - h.toi : null;
  };
  assert.ok(Math.abs(top(10, 2.5) - 2) < 1e-3, 'the wall covers z = ±3 after the rotation');
  assert.ok(Math.abs(top(12.5, 0)) < 1e-3, 'and no longer x = ±3');
  assert.ok(Math.abs(top(-10, 0) - 3) < 1e-3, 'cylinder top');
  assert.equal(physics.raycast({ x: -10, y: 20, z: 0 }, DOWN, 50).userData.surface, 'metal');

  const before = physics.world.colliders.len();
  g.dispose();
  physics.refreshQueries();
  assert.equal(physics.world.colliders.len(), before - 2);
  assert.equal(g.count, 0);
  assert.ok(Math.abs(top(10, 2.5)) < 1e-3, 'only the ground is left');
  assert.ok(Math.abs(top(-10, 0)) < 1e-3);
  g.dispose(); // twice is harmless
  physics.dispose();
});

test('collision filters follow the matrix: debris falls through a character-only floor', () => {
  const { physics } = makeWorld();
  const { G, MASK } = physics;
  // a platform 2 m up that only characters and sensors care about
  const platform = physics.staticGroup();
  platform.addBox({ x: 0, y: 2, z: 0, hx: 2, hy: 0.1, hz: 2, groups: physics.groups(G.CHARACTER, MASK.CHARACTER), userData: { type: 'prop' } });
  const debris = addBall(physics, { x: 0, y: 4, radius: 0.2, groups: physics.preset.debris });
  const prop = addBall(physics, { x: 1, y: 4, radius: 0.2, groups: physics.preset.prop });
  for (let i = 0; i < 240; i++) physics.step();
  assert.ok(Math.abs(debris.body.translation().y - 0.2) < 0.03, 'DEBRIS ignores CHARACTER: it lands on the ground');
  assert.ok(Math.abs(prop.body.translation().y - 2.3) < 0.03, 'PROP collides with CHARACTER: it stays on the platform');

  // ray queries use the same bits
  const from = { x: 0.5, y: 10, z: 0.5 };
  assert.ok(Math.abs(physics.raycast(from, DOWN, 50, { groups: G.CHARACTER }).point.y - 2.1) < 1e-3);
  assert.ok(Math.abs(physics.raycast(from, DOWN, 50, { groups: G.STATIC }).point.y) < 1e-3);
  physics.dispose();
});

test('collision events carry the user data of both colliders', () => {
  const { physics } = makeWorld();
  const ball = addBall(physics, { y: 1.2, radius: 0.5, userData: { type: 'prop', ref: 'crate-7' } });
  ball.collider.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  const seen = [];
  const off = physics.onCollision((e) => {
    if (e.started) seen.push([e.ua && e.ua.type, e.ub && e.ub.type].sort().join('+'));
  });
  for (let i = 0; i < 60; i++) physics.step();
  assert.deepEqual(seen, ['ground+prop']);
  off();
  physics.dispose();
});

test('render interpolation blends the previous and the current step by physics.alpha', () => {
  const { physics } = makeWorld();
  const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicVelocityBased().setTranslation(0, 5, 0));
  physics.world.createCollider(RAPIER.ColliderDesc.ball(0.3).setCollisionGroups(physics.preset.sensor).setSensor(true), body);
  body.setLinvel({ x: 6, y: 0, z: 0 }, true); // 0.1 m per step
  physics.track(body);
  const pos = { x: 0, y: 0, z: 0 };
  const quat = { x: 0, y: 0, z: 0, w: 1 };
  physics.step();
  physics.step();
  const x1 = body.translation().x;
  assert.ok(Math.abs(x1 - 0.2) < 1e-4, `x after two steps: ${x1}`);
  physics.alpha = 1;
  assert.equal(physics.interpolated(body, pos, quat), true);
  assert.ok(Math.abs(pos.x - 0.2) < 1e-4);
  physics.alpha = 0.5;
  physics.interpolated(body, pos, quat);
  assert.ok(Math.abs(pos.x - 0.15) < 1e-4, `halfway between the last two steps: ${pos.x}`);
  assert.ok(Math.abs(pos.y - 5) < 1e-6 && Math.abs(quat.w - 1) < 1e-6);

  // after a teleport there must be no smear between the two places
  body.setTranslation({ x: 100, y: 5, z: 0 }, true);
  physics.resetInterpolation(body);
  physics.interpolated(body, pos, quat);
  assert.ok(Math.abs(pos.x - 100) < 1e-4);

  // untracked bodies report their current pose
  physics.untrack(body);
  physics.step();
  assert.equal(physics.interpolated(body, pos, quat), false);
  assert.ok(Math.abs(pos.x - body.translation().x) < 1e-6);

  physics.removeBody(body);
  assert.doesNotThrow(() => physics.step());
  physics.dispose();
});
