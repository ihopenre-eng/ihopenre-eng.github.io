// The tile manager (src/world/tiles.js): level rings around the focus, hysteresis, build /
// swap / dispose as the focus moves, colliders at level 0 only, world.ready, build order and
// the isolation of failing layers.
//   node --import ./tools/register.mjs --test tests/core.tiles.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from 'rapier';
import { createTileManager, TILE_SIZE } from '../src/world/tiles.js';
import { createScheduler } from '../src/core/scheduler.js';
import { createPhysics } from '../src/core/physics.js';
import { createEvents } from '../src/core/events.js';

await RAPIER.init();

const S = TILE_SIZE;
const RINGS = { near: 100, mid: 300, far: 500 };
const CENTRE = { x: S / 2, y: 0, z: S / 2 }; // middle of tile 0,0

/**
 * A manager on a scheduler whose clock advances by 1 every time it is read, so that
 * `scheduler.run(n)` runs exactly n slices and `flush()` finishes everything.
 */
function setup({ rings = RINGS, physics = false } = {}) {
  let t = 0;
  const errors = [];
  const scheduler = createScheduler({ now: () => (t += 1), onError: (label, err) => errors.push({ sys: 'scheduler', phase: label, message: err.message }) });
  const events = createEvents();
  const scene = new THREE.Scene();
  const phys = physics ? createPhysics(RAPIER) : null;
  const ringValues = { ...rings };
  const tiles = createTileManager({
    scheduler,
    physics: phys,
    events,
    getScene: () => scene,
    getRings: () => ringValues,
    reportError: (sys, phase, err) => errors.push({ sys, phase, message: String(err && err.message) }),
  });
  tiles.setFocus(CENTRE);
  /** let every queued build finish */
  const settle = () => {
    for (let i = 0; i < 50; i++) {
      tiles.update();
      if (scheduler.flush() === 0 && tiles.stats.pending === 0) break;
    }
    tiles.update(1e9);
  };
  return { tiles, scheduler, events, scene, physics: phys, errors, rings: ringValues, settle };
}

/** a layer that builds one named Object3D per tile and logs what happens to it */
function loggingLayer(name, levels, log = { built: [], disposed: [] }, extra = {}) {
  return {
    log,
    name,
    levels,
    build(tile, level) {
      const id = tile.key + ':L' + level;
      log.built.push(id);
      const object3d = new THREE.Group();
      object3d.name = name + ':' + id;
      return { object3d, dispose: () => log.disposed.push(id), ...(extra.result ? extra.result(tile, level) : {}) };
    },
  };
}

/** level a fresh tile gets (no hysteresis): distance from the focus to the tile rectangle */
function expectedLevel(ix, iz, focus, rings = RINGS) {
  const x0 = ix * S;
  const z0 = iz * S;
  const dx = focus.x < x0 ? x0 - focus.x : focus.x > x0 + S ? focus.x - x0 - S : 0;
  const dz = focus.z < z0 ? z0 - focus.z : focus.z > z0 + S ? focus.z - z0 - S : 0;
  const d = Math.hypot(dx, dz);
  return d <= rings.near ? 0 : d <= rings.mid ? 1 : d <= rings.far ? 2 : -1;
}

const levelsOf = (tiles) => Object.fromEntries(tiles.snapshot().map((t) => [t.key, t.want]));
const names = (scene) => scene.children.map((c) => c.name).sort();

test('tiles: levels follow the distance rings; a layer builds only the levels it lists', () => {
  const { tiles, scene, settle, errors } = setup();
  const all = tiles.registerLayer(loggingLayer('all', [0, 1, 2])).log;
  const near = tiles.registerLayer(loggingLayer('near', [0])).log;
  const far = tiles.registerLayer(loggingLayer('far', [2])).log;
  assert.deepEqual(tiles.layerNames(), ['all', 'near', 'far']);
  settle();

  const levels = levelsOf(tiles);
  let count = [0, 0, 0];
  for (let iz = -6; iz <= 6; iz++) {
    for (let ix = -6; ix <= 6; ix++) {
      const want = expectedLevel(ix, iz, CENTRE);
      const got = levels[ix + ',' + iz] === undefined ? -1 : levels[ix + ',' + iz];
      assert.equal(got, want, `tile ${ix},${iz}`);
      if (want >= 0) count[want]++;
    }
  }
  assert.equal(count[0], 9, 'the 3 × 3 block around the focus is level 0');
  assert.ok(count[1] > 0 && count[2] > count[1]);
  assert.equal(tiles.tileAt(CENTRE.x, CENTRE.z).level, 0);
  assert.equal(tiles.tileAt(2.5 * S, 0.5 * S).level, 1);
  assert.equal(tiles.tileAt(3.5 * S, 0.5 * S).level, 2);
  assert.equal(tiles.tileAt(40 * S, 0).level, -1);
  assert.equal(tiles.tileAt(40 * S, 0).key, '40,0');

  const total = count[0] + count[1] + count[2];
  assert.equal(all.built.length, total);
  assert.equal(near.built.length, count[0]);
  assert.ok(near.built.every((id) => id.endsWith(':L0')));
  assert.equal(far.built.length, count[2]);
  assert.ok(far.built.every((id) => id.endsWith(':L2')));
  assert.equal(scene.children.length, total + count[0] + count[2]);
  assert.equal(tiles.stats.built, total);
  assert.equal(tiles.stats.tiles, total);
  assert.equal(tiles.stats.pending, 0);
  assert.equal(all.disposed.length + near.disposed.length + far.disposed.length, 0);
  assert.deepEqual(errors, []);

  tiles.dispose();
  assert.equal(scene.children.length, 0, 'dispose() takes everything out of the scene');
  assert.equal(all.disposed.length, total);
});

test('tiles: a tile keeps its finer level until the focus is 16 m past the ring', () => {
  const { tiles, settle } = setup();
  tiles.registerLayer(loggingLayer('all', [0, 1, 2]));
  settle();
  assert.equal(levelsOf(tiles)['1,1'], 0); // corner at 90.5 m

  // 14 m away diagonally: the corner of tile 1,1 is 104.7 m away, inside near + 16
  const a = { x: CENTRE.x - 10, y: 0, z: CENTRE.z - 10 };
  tiles.setFocus(a);
  settle();
  assert.equal(expectedLevel(1, 1, a), 1, 'a freshly assigned tile would be level 1 here');
  assert.equal(levelsOf(tiles)['1,1'], 0, 'hysteresis keeps level 0');

  // 28 m: 118.8 m, past the hysteresis band
  tiles.setFocus({ x: CENTRE.x - 20, y: 0, z: CENTRE.z - 20 });
  settle();
  assert.equal(levelsOf(tiles)['1,1'], 1);

  // and back: at 104.7 m it does NOT return to level 0 (it has to come within the ring itself)
  tiles.setFocus(a);
  settle();
  assert.equal(levelsOf(tiles)['1,1'], 1);
  tiles.setFocus(CENTRE);
  settle();
  assert.equal(levelsOf(tiles)['1,1'], 0);
  tiles.dispose();
});

test('tiles: moving the focus builds ahead, swaps levels without holes and disposes behind', () => {
  const { tiles, scheduler, scene, events, settle } = setup();
  const log = tiles.registerLayer({
    log: { built: [], disposed: [] },
    name: 'city',
    levels: [0, 1, 2],
    *build(tile, level) {
      const id = tile.key + ':L' + level;
      yield; // two slices per tile
      const object3d = new THREE.Group();
      object3d.name = id;
      this.log.built.push(id);
      return { object3d, dispose: () => this.log.disposed.push(id) };
    },
  }).log;
  const ev = { built: 0, disposed: 0 };
  events.on('world:tileBuilt', () => ev.built++);
  events.on('world:tileDisposed', () => ev.disposed++);
  settle();
  const before = levelsOf(tiles);
  const builtBefore = log.built.length;
  assert.equal(ev.built, builtBefore);
  assert.ok(names(scene).includes('3,0:L2') && names(scene).includes('0,0:L0') && names(scene).includes('-3,0:L2'));

  // three tiles east
  const target = { x: CENTRE.x + 3 * S, y: 0, z: CENTRE.z };
  tiles.setFocus(target, { x: 30, y: 0, z: 0 });
  tiles.update();
  assert.ok(tiles.stats.pending > 0);
  assert.ok(names(scene).includes('3,0:L2'), 'the old level stays until the new one is ready');

  // run the scheduler one slice at a time: a tile that showed something never shows nothing
  const shownKeys = () => new Set(scene.children.map((c) => c.name.split(':')[0]));
  const mustStay = Object.keys(before).filter((k) => {
    const [ix, iz] = k.split(',').map(Number);
    return expectedLevel(ix, iz, target) >= 0;
  });
  assert.ok(mustStay.length > 20);
  let guard = 0;
  while (tiles.stats.pending > 0 && guard++ < 5000) {
    scheduler.run(1);
    tiles.update();
    const shown = shownKeys();
    for (const k of mustStay) assert.ok(shown.has(k), `tile ${k} lost its mesh during the swap (slice ${guard})`);
  }
  assert.equal(tiles.stats.pending, 0);
  tiles.update(1e9);

  const after = levelsOf(tiles);
  assert.equal(after['3,0'], 0);
  assert.equal(after['0,0'], 2);
  assert.equal(after['-3,0'], undefined, 'tiles behind left the rings');
  const now = names(scene);
  assert.ok(now.includes('3,0:L0') && !now.includes('3,0:L2'));
  assert.ok(now.includes('0,0:L2') && !now.includes('0,0:L0'));
  assert.ok(!now.some((n) => n.startsWith('-3,0:')), 'and their meshes are gone');
  assert.ok(log.disposed.includes('3,0:L2') && log.disposed.includes('0,0:L0') && log.disposed.includes('-3,0:L2'));
  // exactly one mesh per tile again, each at the tile's level
  assert.equal(now.length, Object.keys(after).length);
  for (const n of now) {
    const [key, lvl] = n.split(':L');
    assert.equal(Number(lvl), after[key], n);
  }
  assert.equal(log.built.length - log.disposed.length, now.length, 'everything that was replaced was disposed');
  assert.equal(ev.built - ev.disposed, tiles.stats.built);
  assert.equal(tiles.stats.built, now.length);
  tiles.dispose();
});

test('tiles: static colliders and light sources exist for the right levels only', () => {
  const { tiles, physics, settle } = setup({ physics: true });
  let colliderCalls = 0;
  tiles.registerLayer(loggingLayer('ground', [0, 1, 2], undefined, {
    result: (tile, level) => ({
      colliders(group) {
        colliderCalls++;
        assert.equal(level, 0, 'colliders() is only called for level 0');
        group.addBox({ x: tile.cx, y: -0.5, z: tile.cz, hx: S / 2, hy: 0.5, hz: S / 2, userData: { type: 'ground', surface: 'asphalt' } });
      },
      lights: [{ x: tile.cx, y: 6, z: tile.cz, color: 0xffb547, intensity: 1, radius: 20, kind: 'lamp' }],
    }),
  }));
  assert.equal(tiles.collidersReadyAt(CENTRE.x, CENTRE.z), false, 'nothing built yet');
  settle();
  assert.equal(colliderCalls, 9);
  assert.equal(tiles.stats.colliderGroups, 9);
  assert.equal(physics.world.colliders.len(), 9);
  assert.equal(tiles.collidersReadyAt(CENTRE.x, CENTRE.z), true);
  assert.equal(tiles.collidersReadyAt(1.5 * S, 1.5 * S), true);
  assert.equal(tiles.collidersReadyAt(2.5 * S, 0.5 * S), false, 'level 1 tiles have no colliders');
  physics.refreshQueries();
  const down = { x: 0, y: -1, z: 0 };
  assert.ok(physics.raycast({ x: 1.5 * S, y: 5, z: 0.5 * S }, down, 20), 'ground under a level 0 tile');
  assert.equal(physics.raycast({ x: 2.5 * S, y: 5, z: 0.5 * S }, down, 20), null, 'no ground under a level 1 tile');

  // lights: kept for levels 0 and 1, dropped for level 2
  const levels = Object.values(levelsOf(tiles));
  const lit = levels.filter((l) => l === 0 || l === 1).length;
  assert.equal(tiles.lightSources.count, lit);
  const near = tiles.lightSources.query(CENTRE, 10);
  assert.equal(near.length, 1);
  assert.equal(near[0].kind, 'lamp');
  assert.equal(tiles.lightSources.query(CENTRE, S * 1.1).length, 5, 'the tile itself and its four neighbours');
  assert.equal(tiles.lightSources.query({ x: 3.5 * S, z: 0.5 * S }, 10).length, 0, 'level 2');

  // far away: every collider group is released
  const away = { x: CENTRE.x + 50 * S, y: 0, z: CENTRE.z };
  tiles.setFocus(away);
  settle();
  assert.equal(tiles.stats.colliderGroups, 9);
  assert.equal(physics.world.colliders.len(), 9);
  physics.refreshQueries();
  assert.equal(physics.raycast({ x: CENTRE.x, y: 5, z: CENTRE.z }, down, 20), null, 'the old ground is gone');
  assert.ok(physics.raycast({ x: away.x, y: 5, z: away.z }, down, 20), 'and there is ground under the new focus');
  assert.equal(tiles.collidersReadyAt(away.x, away.z), true);
  assert.equal(tiles.collidersReadyAt(CENTRE.x, CENTRE.z), false);
  tiles.dispose();
  assert.equal(physics.world.colliders.len(), 0);
  physics.dispose();
});

test('tiles: ready(radius) resolves when every tile inside the radius is complete', async () => {
  const { tiles, scheduler } = setup();
  assert.equal(tiles.isReady(1000), true, 'no layers: nothing to wait for');
  await tiles.ready(1000);

  tiles.registerLayer({
    name: 'slow',
    levels: [0, 1, 2],
    *build() {
      yield;
      yield;
      return null; // "nothing on this tile" is a valid result
    },
  });
  let resolved = false;
  const R = 200;
  const p = tiles.ready(R).then(() => (resolved = true));
  const total = tiles.progress(R).total;
  assert.equal(total, 13, 'the level 0 block and the four nearest level 1 tiles');
  assert.equal(tiles.progress(R).done, 0);
  let last = 0;
  let guard = 0;
  while (!tiles.isReady(R) && guard++ < 2000) {
    await Promise.resolve();
    assert.equal(resolved, false, 'not before the last tile inside the radius');
    scheduler.run(1);
    tiles.update();
    const pr = tiles.progress(R);
    assert.ok(pr.done >= last && pr.total === total);
    last = pr.done;
  }
  await p;
  assert.equal(resolved, true);
  assert.equal(tiles.progress(R).done, total);
  assert.ok(tiles.stats.pending > 0, 'tiles outside the radius are still building: nearest first');
  assert.equal(tiles.isReady(600), false);
  tiles.dispose();
  await tiles.ready(600); // a disposed manager never keeps anyone waiting
});

test('tiles: builds start at the focus and lean toward the direction of travel', () => {
  const { tiles, settle } = setup();
  tiles.setFocus(CENTRE, { x: 20, y: 0, z: 0 }); // driving east
  const log = tiles.registerLayer(loggingLayer('all', [0, 1, 2])).log;
  settle();
  const order = log.built;
  const at = (id) => order.indexOf(id);
  assert.equal(order[0], '0,0:L0', 'the tile under the focus first');
  assert.ok(at('1,0:L0') < at('-1,0:L0'), 'ahead before behind');
  assert.ok(at('2,0:L1') < at('-2,0:L1'));
  const lastL0 = Math.max(...order.map((id, i) => (id.endsWith(':L0') ? i : -1)));
  const firstL1 = order.findIndex((id) => id.endsWith(':L1'));
  const lastL1 = Math.max(...order.map((id, i) => (id.endsWith(':L1') ? i : -1)));
  const firstL2 = order.findIndex((id) => id.endsWith(':L2'));
  assert.ok(lastL0 < firstL1 && lastL1 < firstL2, 'finer levels first');
  tiles.dispose();
});

test('tiles: a build that is no longer wanted is cancelled and cleans up after itself', () => {
  const { tiles, scheduler, scene, settle } = setup();
  let started = 0;
  let cleaned = 0;
  let finished = 0;
  tiles.registerLayer({
    name: 'slow',
    levels: [0],
    *build() {
      started++;
      try {
        for (let i = 0; i < 100; i++) yield;
        finished++;
        return new THREE.Group(); // a bare Object3D is accepted as the result
      } finally {
        cleaned++;
      }
    },
  });
  tiles.update();
  scheduler.run(8);
  assert.ok(started > 0 && finished === 0);
  tiles.setFocus({ x: 80.5 * S, y: 0, z: 80.5 * S }); // the middle of tile 80,80
  tiles.update();
  assert.equal(cleaned, started, 'generator.return() reached every finally block');
  settle();
  assert.equal(finished, 9, 'only the tiles around the new focus were completed');
  assert.equal(scene.children.length, 9);
  const snap = tiles.snapshot();
  assert.ok(snap.every((t) => parseInt(t.key, 10) > 70), 'no record of the old neighbourhood is left');
  assert.equal(snap.filter((t) => t.want === 0).length, 9);
  tiles.dispose();
});

test('tiles: a throwing build is reported and isolated; three failed tiles in a row switch the layer off', async () => {
  const { tiles, scene, errors, settle } = setup();
  const good = tiles.registerLayer(loggingLayer('good', [0, 1, 2])).log;
  let flakyCalls = 0;
  tiles.registerLayer({
    name: 'flaky',
    levels: [0],
    build(tile) {
      flakyCalls++;
      if (tile.key === '1,0') throw new Error('bad tile data');
      const g = new THREE.Group();
      g.name = 'flaky:' + tile.key;
      return g;
    },
  });
  let brokenCalls = 0;
  tiles.registerLayer({
    name: 'broken',
    levels: [0, 1, 2],
    *build() {
      brokenCalls++;
      yield;
      throw new Error('always fails');
    },
  });
  const ready = tiles.ready(600);
  settle();
  await ready; // failures never keep world.ready waiting

  const total = tiles.snapshot().length;
  assert.equal(good.built.length, total, 'the healthy layer built every tile');
  assert.equal(tiles.stats.built, total);

  // flaky: one error, eight tiles shown, still enabled
  assert.equal(flakyCalls, 9);
  assert.equal(scene.children.filter((c) => c.name.startsWith('flaky:')).length, 8);
  assert.deepEqual(errors.filter((e) => e.sys === 'flaky').map((e) => e.phase + ':' + e.message), ['build:bad tile data']);
  assert.equal(tiles.layerInfo('flaky').disabled, false);

  // broken: switched off after the third failure, the rest of its builds never start
  assert.equal(brokenCalls, 3);
  assert.equal(tiles.layerInfo('broken').disabled, true);
  const broken = errors.filter((e) => e.sys === 'broken');
  assert.equal(broken.length, 4, 'three failures and the notice');
  assert.match(broken[3].message, /switched off/);

  // a switched-off layer stays off when the focus moves on
  tiles.setFocus({ x: CENTRE.x + 5 * S, y: 0, z: CENTRE.z });
  settle();
  assert.equal(brokenCalls, 3);
  assert.equal(tiles.isReady(600), true);
  tiles.dispose();
});

test('tiles: layers can be added late and removed; removeOwned drops a failed system\'s layers', () => {
  const { tiles, scene, settle } = setup();
  tiles.registerLayer(loggingLayer('ground', [0, 1, 2]));
  settle();
  const base = scene.children.length;

  tiles.owner = 'props';
  const late = tiles.registerLayer(loggingLayer('props', [0])).log;
  tiles.owner = null;
  assert.throws(() => tiles.registerLayer(loggingLayer('props', [0])), /already registered/);
  assert.throws(() => tiles.registerLayer({ name: 'x', levels: [3], build() {} }), /levels/);
  assert.throws(() => tiles.registerLayer({ name: 'y', levels: [0] }), /build/);
  assert.equal(tiles.isReady(50), false, 'the new layer has to catch up');
  settle();
  assert.equal(late.built.length, 9);
  assert.equal(scene.children.length, base + 9);

  assert.equal(tiles.removeOwned('props'), 1);
  assert.equal(late.disposed.length, 9);
  assert.equal(scene.children.length, base);
  assert.deepEqual(tiles.layerNames(), ['ground']);
  assert.equal(tiles.unregisterLayer('props'), false);
  assert.equal(tiles.isReady(600), true);
  tiles.dispose();
});

test('tiles: changing the rings (quality switch) re-assigns levels after invalidate()', () => {
  const { tiles, rings, settle } = setup();
  tiles.registerLayer(loggingLayer('all', [0, 1, 2]));
  settle();
  const before = tiles.snapshot().length;
  rings.near = 10;
  rings.mid = 20;
  rings.far = 140;
  tiles.invalidate();
  settle();
  const levels = levelsOf(tiles);
  assert.equal(levels['0,0'], 0);
  assert.equal(levels['1,0'], 2);
  assert.equal(levels['2,0'], undefined);
  assert.ok(tiles.snapshot().length < before);
  for (const key of Object.keys(levels)) {
    const [ix, iz] = key.split(',').map(Number);
    assert.equal(levels[key], expectedLevel(ix, iz, CENTRE, rings), key);
  }
  tiles.dispose();
});
