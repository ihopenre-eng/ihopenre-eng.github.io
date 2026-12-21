// Core services that need neither systems nor a context: events, scheduler, save, the collision
// matrix, the manifest's hook orders and the vehicle blueprint table.
//   node --import ./tools/register.mjs --test tests/core.services.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEvents } from '../src/core/events.js';
import { createScheduler } from '../src/core/scheduler.js';
import { createSave } from '../src/core/save.js';
import { createStorage } from '../src/core/settings.js';
import { G, MASK, groups } from '../src/core/physics.js';
import { SYSTEMS, SYSTEM_NAMES, PHASES, phaseOrder, entryOf } from '../src/manifest.js';
import { BLUEPRINTS, BLUEPRINT_IDS, getBlueprint, spawnWeight } from '../src/vehicles/blueprints.js';

// ---- events -----------------------------------------------------------------------------------

test('events: delivery order, once, off, wildcard and wait', async () => {
  const ev = createEvents();
  const seen = [];
  const offA = ev.on('car:spawned', (p) => seen.push('a' + p.id));
  ev.on('car:spawned', (p) => seen.push('b' + p.id));
  ev.once('car:spawned', (p) => seen.push('once' + p.id));
  ev.on('*', (p, type) => seen.push('*' + type));
  ev.emit('car:spawned', { id: 1 });
  offA();
  ev.emit('car:spawned', { id: 2 });
  assert.deepEqual(seen, ['a1', 'b1', 'once1', '*car:spawned', 'b2', '*car:spawned']);
  assert.equal(ev.count('car:spawned'), 1);

  const next = ev.wait('mission:completed');
  ev.emit('mission:completed', { id: 'm01' });
  assert.deepEqual(await next, { id: 'm01' });
});

test('events: a throwing listener is reported and does not stop the others', () => {
  const errors = [];
  const ev = createEvents((err, type) => errors.push(type + ':' + err.message));
  let reached = 0;
  ev.on('x', () => {
    throw new Error('boom');
  });
  ev.on('x', () => reached++);
  ev.emit('x');
  ev.emit('x');
  assert.equal(reached, 2);
  assert.deepEqual(errors, ['x:boom', 'x:boom']);
});

test('events: a listener may unsubscribe itself or others while an emit is running', () => {
  const ev = createEvents();
  const seen = [];
  const offB = ev.on('t', () => seen.push('b'));
  ev.on('t', () => {
    seen.push('a');
    offB();
  });
  const self = ev.on('t', () => {
    seen.push('c');
    self();
  });
  ev.emit('t');
  ev.emit('t');
  assert.deepEqual(seen, ['b', 'a', 'c', 'a']);
});

test('events: listeners tagged with an owner can be removed together', () => {
  const ev = createEvents();
  let n = 0;
  ev.owner = 'fx';
  ev.on('a', () => n++);
  ev.on('b', () => n++);
  ev.owner = null;
  ev.on('a', () => (n += 10));
  assert.equal(ev.removeOwned('fx'), 2);
  ev.emit('a');
  ev.emit('b');
  assert.equal(n, 10);
});

// ---- scheduler --------------------------------------------------------------------------------

/** a scheduler on a fake clock: every slice costs `sliceMs` */
function fakeScheduler(sliceMs = 1) {
  let t = 0;
  const failures = [];
  const s = createScheduler({ now: () => t, onError: (label, err) => failures.push(label + ':' + err.message) });
  const tick = () => {
    t += sliceMs;
  };
  return { s, failures, tick };
}

test('scheduler: time-slices a generator across runs and resolves with its return value', async () => {
  const { s, tick } = fakeScheduler(1);
  s.setBudget(4);
  let slices = 0;
  const p = s.add(function* () {
    for (let i = 0; i < 10; i++) {
      slices++;
      tick();
      yield;
    }
    return 'built';
  }, { label: 'tile' });
  assert.equal(s.pending, 1);
  s.run();
  assert.equal(slices, 4, 'one run spends the budget and no more');
  s.run();
  s.run();
  s.run(); // the 11th resume returns
  assert.equal(await p, 'built');
  assert.equal(s.pending, 0);
  await s.idle();
});

test('scheduler: higher priority first, insertion order within a priority', () => {
  const { s } = fakeScheduler(0);
  const order = [];
  const job = (name) => function* () {
    order.push(name);
  };
  s.addTask(job('low1'), { priority: 0 });
  s.addTask(job('high'), { priority: 5 });
  s.addTask(job('low2'), { priority: 0 });
  s.run(100);
  assert.deepEqual(order, ['high', 'low1', 'low2']);
});

test('scheduler: a task that yields a promise sleeps until it settles', async () => {
  const { s } = fakeScheduler(0);
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const steps = [];
  const p = s.add(function* () {
    steps.push('before');
    const v = yield gate;
    steps.push('after:' + v);
    return 7;
  });
  s.run(10);
  s.run(10);
  assert.deepEqual(steps, ['before']);
  assert.equal(p.task.state, 'waiting');
  assert.equal(s.pending, 1, 'a sleeping task still counts as pending');
  release('texture');
  await gate;
  await Promise.resolve();
  s.run(10);
  assert.deepEqual(steps, ['before', 'after:texture']);
  assert.equal(await p, 7);
});

test('scheduler: failures are reported and do not disturb other tasks; cancel runs finally blocks', async () => {
  // this clock moves a little every time it is read: a task that never ends cannot hang run()
  let t = 0;
  const failures = [];
  const s = createScheduler({ now: () => (t += 0.01), onError: (label, err) => failures.push(label + ':' + err.message) });
  let cleaned = false;
  const bad = s.add(function* () {
    yield;
    throw new Error('bad tile');
  }, { label: 'bad' });
  const good = s.add(function* () {
    yield;
    return 'ok';
  });
  const slow = s.add(function* () {
    try {
      for (;;) yield;
    } finally {
      cleaned = true;
    }
  }, { label: 'slow' });
  s.run(0.5); // `bad` and `good` finish, `slow` uses up the rest of the budget
  assert.equal(await good, 'ok');
  await assert.rejects(bad, /bad tile/);
  assert.deepEqual(failures, ['bad:bad tile']);
  slow.cancel();
  await assert.rejects(slow, (err) => err.cancelled === true);
  assert.ok(cleaned, 'generator.return() ran the finally block');
  assert.equal(s.pending, 0);
});

test('scheduler: flush() finishes queued work at once; cancelOwned() drops a system\'s tasks', () => {
  const { s } = fakeScheduler(0);
  let a = 0;
  s.owner = 'props';
  const t1 = s.addTask(function* () {
    for (let i = 0; i < 50; i++) {
      a++;
      yield;
    }
  });
  s.owner = null;
  const t2 = s.addTask(function* () {
    for (let i = 0; i < 50; i++) yield;
  });
  assert.equal(s.cancelOwned('props'), 1);
  assert.equal(t1.state, 'cancelled');
  assert.equal(s.flush(), 1);
  assert.equal(t2.state, 'done');
  assert.equal(a, 0);
});

// ---- save -------------------------------------------------------------------------------------

test('save: providers round-trip through a slot; a duplicate provider name throws', () => {
  const storage = createStorage({ memoryOnly: true });
  const save = createSave({ storage, prefix: 'test.save.' });
  const state = { money: 1200, hours: 21.5 };
  save.registerProvider('economy', { serialize: () => ({ money: state.money }), deserialize: (d) => (state.money = d.money) });
  save.registerProvider('env', { serialize: () => ({ hours: state.hours }), deserialize: (d) => (state.hours = d.hours) });
  assert.throws(() => save.registerProvider('env', { serialize() {}, deserialize() {} }), /env/);
  assert.deepEqual(save.providers, ['economy', 'env']);

  assert.equal(save.hasGame(), false);
  assert.equal(save.saveGame(), true);
  assert.equal(save.hasGame(), true);
  state.money = 0;
  state.hours = 3;
  assert.equal(save.loadGame(), true);
  assert.deepEqual(state, { money: 1200, hours: 21.5 });
  assert.equal(save.loadGame('slot-that-does-not-exist'), false);
  save.clear();
  assert.equal(save.hasGame(), false);
});

test('save: a failed system\'s providers can be taken back so that its stub registers the name', () => {
  const save = createSave({ storage: createStorage({ memoryOnly: true }) });
  save.owner = 'economy';
  save.registerProvider('economy', { serialize: () => 1, deserialize() {} });
  save.owner = null;
  assert.equal(save.removeOwned('economy'), 1);
  save.registerProvider('economy', { serialize: () => 2, deserialize() {} });
  assert.deepEqual(save.providers, ['economy']);
});

// ---- collision matrix -------------------------------------------------------------------------

test('physics.MASK is symmetric: a pair interacts in both directions or not at all', () => {
  const names = Object.keys(MASK);
  assert.deepEqual(names.sort(), ['CHARACTER', 'DEBRIS', 'PROP', 'SENSOR', 'STATIC', 'VEHICLE', 'WHEEL']);
  for (const a of names) {
    for (const b of names) {
      const ab = (MASK[a] & G[b]) !== 0;
      const ba = (MASK[b] & G[a]) !== 0;
      assert.equal(ab, ba, `${a} / ${b}`);
    }
  }
  // spot checks from §13.7
  assert.ok(MASK.VEHICLE & G.STATIC);
  assert.ok(!(MASK.STATIC & G.STATIC));
  assert.ok(!(MASK.DEBRIS & G.CHARACTER));
  assert.ok(!(MASK.WHEEL & G.CHARACTER));
  assert.equal(groups(G.VEHICLE, MASK.VEHICLE) >>> 16, G.VEHICLE);
  assert.equal(groups(G.VEHICLE, MASK.VEHICLE) & 0xffff, MASK.VEHICLE);
});

// ---- manifest ---------------------------------------------------------------------------------

test('manifest: 31 systems, init order and per-phase hook orders (§6.3)', () => {
  assert.equal(SYSTEMS.length, 31);
  assert.equal(new Set(SYSTEM_NAMES).size, 31);
  assert.deepEqual(SYSTEM_NAMES.slice(0, 3), ['gfx', 'audio', 'env']);
  assert.equal(SYSTEM_NAMES[SYSTEM_NAMES.length - 1], 'flow');
  assert.ok(SYSTEM_NAMES.indexOf('city') < SYSTEM_NAMES.indexOf('world'));
  assert.ok(SYSTEM_NAMES.indexOf('world') < SYSTEM_NAMES.indexOf('ground'));
  assert.equal(entryOf('world').core, true);
  assert.equal(entryOf('world').stub, null);
  assert.equal(entryOf('player').stub, '_stubs/player.js');
  assert.deepEqual(PHASES, ['fixedUpdate', 'postPhysics', 'update', 'lateUpdate']);

  const all = () => true;
  const fixed = phaseOrder('fixedUpdate', all);
  assert.deepEqual(fixed.slice(0, 5), ['player', 'traffic', 'peds', 'police', 'weapons']);
  const late = phaseOrder('lateUpdate', all);
  assert.equal(late[0], 'camera');
  assert.equal(late[late.length - 1], 'gfx', 'gfx is the last lateUpdate hook');
  for (const phase of PHASES) {
    const order = phaseOrder(phase, all);
    assert.equal(order.length, 31, phase + ': every implementer appears exactly once');
    assert.equal(new Set(order).size, 31);
  }
  // only implementers are listed
  assert.deepEqual(phaseOrder('update', (n) => n === 'hud' || n === 'env'), ['env', 'hud']);
});

// ---- blueprints -------------------------------------------------------------------------------

test('blueprints: the §9.F0 table', () => {
  assert.deepEqual(BLUEPRINT_IDS, ['bom', 'garam', 'garam_taxi', 'garam_police', 'narae', 'hwarang', 'taebaek', 'dure', 'madi', 'bus', 'sori']);
  assert.deepEqual(Object.keys(BLUEPRINTS), BLUEPRINT_IDS);
  for (const id of BLUEPRINT_IDS) {
    const bp = BLUEPRINTS[id];
    assert.equal(bp.id, id);
    assert.ok(bp.name.ko && bp.name.en, id + '.name');
    for (const key of ['length', 'width', 'height', 'wheelbase', 'wheelRadius', 'wheelWidth', 'groundClearance']) {
      assert.ok(Number.isFinite(bp.dims[key]) && bp.dims[key] > 0, `${id}.dims.${key}`);
    }
    assert.ok(bp.mass > 0 && bp.seats >= 1, id);
    assert.ok(bp.dims.wheelbase < bp.dims.length && bp.dims.track < bp.dims.width, id + ': the wheels fit inside the body');
    assert.ok(bp.perf.topSpeedKmh > 0 && bp.perf.accel.sec > 0 && bp.perf.brakeG > 0 && bp.perf.lateralG > 0, id + '.perf');
    assert.ok(bp.perf.accel.toKmh <= bp.perf.topSpeedKmh, id + ': the acceleration figure is reachable');
    assert.ok(['FWD', 'RWD', 'AWD'].includes(bp.drive), id + '.drive');
    assert.equal(bp.wheels, bp.class === 'scooter' ? 2 : 4);
    assert.ok(Number.isFinite(bp.spawnWeights.default), id + '.spawnWeights.default');
    assert.ok(Object.isFrozen(bp) && Object.isFrozen(bp.dims) && Object.isFrozen(bp.perf), id + ' is frozen');
  }
  const row = (id) => {
    const b = getBlueprint(id);
    const d = b.dims;
    return [d.length, d.width, d.height, d.wheelbase, d.track, d.wheelRadius, b.mass, b.seats, b.perf.topSpeedKmh, b.perf.accel.toKmh, b.perf.accel.sec, b.drive, b.engine];
  };
  assert.deepEqual(row('bom'), [3.6, 1.6, 1.49, 2.4, 1.42, 0.28, 950, 4, 150, 100, 13, 'FWD', 'i3']);
  assert.deepEqual(row('garam'), [4.75, 1.85, 1.45, 2.8, 1.6, 0.33, 1450, 4, 195, 100, 9.5, 'FWD', 'i4']);
  assert.deepEqual(row('garam_taxi'), [4.75, 1.85, 1.45, 2.8, 1.6, 0.33, 1480, 4, 185, 100, 10.5, 'FWD', 'i4']);
  assert.deepEqual(row('garam_police'), [4.75, 1.85, 1.45, 2.8, 1.6, 0.33, 1560, 4, 220, 100, 7, 'AWD', 'v6']);
  assert.deepEqual(row('hwarang'), [4.55, 1.98, 1.16, 2.68, 1.68, 0.35, 1500, 2, 320, 100, 3.2, 'AWD', 'v8']);
  assert.deepEqual(row('bus'), [10.9, 2.49, 3.1, 5.4, 2.05, 0.48, 11000, 1, 100, 60, 14, 'RWD', 'diesel6']);
  assert.deepEqual(row('sori'), [1.9, 0.7, 1.15, 1.32, 0, 0.23, 115, 1, 105, 60, 6.5, 'RWD', 'single']);

  assert.equal(getBlueprint('garam_taxi').base, 'garam');
  assert.equal(getBlueprint('garam_taxi').livery, 'taxi');
  assert.equal(getBlueprint('garam_police').roof, 'lightbar');
  assert.equal(getBlueprint('garam').perf.zeroTo100, 9.5);
  // the bus and the scooter are specified as 0-60: zeroTo100 is null, perf.accel is the uniform form
  assert.equal(getBlueprint('bus').perf.zeroTo100, null);
  assert.equal(getBlueprint('sori').perf.zeroTo60, 6.5);
  assert.equal(getBlueprint('no-such-car'), null);

  assert.equal(spawnWeight(getBlueprint('garam'), 'jungang'), 16);
  assert.equal(spawnWeight(getBlueprint('garam'), 'no-such-district'), 14);
  assert.equal(spawnWeight(getBlueprint('garam_police'), 'jungang'), 0);
});
