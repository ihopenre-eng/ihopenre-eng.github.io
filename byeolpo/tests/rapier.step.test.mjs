// Sample test: proves that tools/register.mjs resolves 'rapier' to the vendored compat build and
// that the wasm world steps deterministically in Node (no browser needed for physics tests).
import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from 'rapier';

const DT = 1 / 60;
const G = 9.81;

await RAPIER.init();

function makeWorld() {
  const world = new RAPIER.World({ x: 0, y: -G, z: 0 });
  world.timestep = DT;
  // ground: top face at y = 0
  world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
  return world;
}

test('rapier resolves to the vendored build', () => {
  assert.match(import.meta.resolve('rapier'), /vendor\/rapier\/rapier\.mjs$/);
  assert.equal(typeof RAPIER.version(), 'string');
});

test('free fall follows y = y0 - g·t²/2', () => {
  const world = makeWorld();
  const y0 = 20;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, y0, 0));
  world.createCollider(RAPIER.ColliderDesc.ball(0.5), body);
  const n = 30;
  for (let i = 0; i < n; i++) world.step();
  const t = n * DT;
  // The solver integrates in sub-steps, so the result sits between the analytic curve and one
  // semi-implicit Euler step per frame (g·dt·t/2 ≈ 0.04 m lower); the tolerance covers both.
  const y = body.translation().y;
  assert.ok(Math.abs(y - (y0 - (G * t * t) / 2)) < 0.05, `y=${y}`);
  assert.ok(Math.abs(body.linvel().y + G * t) < 0.01, `vy=${body.linvel().y}`);
  world.free();
});

test('a dropped ball comes to rest on the ground', () => {
  const world = makeWorld();
  const radius = 0.5;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 3, 0));
  world.createCollider(RAPIER.ColliderDesc.ball(radius).setRestitution(0), body);
  for (let i = 0; i < 240; i++) world.step();
  const p = body.translation();
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), 'NaN in body position');
  assert.ok(Math.abs(p.y - radius) < 0.02, `resting height ${p.y}`);
  assert.ok(Math.abs(body.linvel().y) < 0.05, `still moving: vy=${body.linvel().y}`);
  world.free();
});

test('ray casts hit the ground at the expected distance', () => {
  const world = makeWorld();
  world.step(); // builds the query structures
  const ray = new RAPIER.Ray({ x: 1, y: 10, z: -2 }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, 100, true);
  assert.ok(hit, 'ray missed the ground');
  assert.ok(Math.abs(hit.timeOfImpact - 10) < 1e-3, `toi=${hit.timeOfImpact}`);
  assert.equal(world.castRay(new RAPIER.Ray({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 }), 100, true), null);
  world.free();
});

test('two identical worlds stay bit-identical (determinism)', () => {
  const run = () => {
    const world = makeWorld();
    const bodies = [];
    for (let i = 0; i < 5; i++) {
      const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(i * 0.3, 2 + i * 1.1, 0));
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.4, 0.4, 0.4), b);
      bodies.push(b);
    }
    for (let i = 0; i < 120; i++) world.step();
    const out = bodies.flatMap((b) => [b.translation().x, b.translation().y, b.translation().z]);
    world.free();
    return out;
  };
  assert.deepEqual(run(), run());
});
