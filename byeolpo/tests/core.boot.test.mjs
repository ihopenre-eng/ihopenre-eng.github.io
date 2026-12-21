// The whole spine in Node (src/core/headless.js): boot with stubs, the clock and the hook order,
// the loader's fallback rules, hook isolation, the __bp automation surface, the world's height /
// surface providers and the test yard's colliders.
//   node --import ./tools/register.mjs --test tests/core.boot.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeadlessCtx } from '../src/core/headless.js';
import { SYSTEM_NAMES } from '../src/manifest.js';
import { YARD, yardHeightAt, buildTestYard } from '../src/_stubs/ground.js';

const DT = 1 / 60;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

/**
 * Empty stand-ins for every system the core does not implement itself. The tests below are about
 * the core, so they must not change with what the stubs of other work packages do: only the
 * core's own stubs (gfx, env, city, ground) and the doubles a test passes are active.
 */
const CORE_OWN = new Set(['gfx', 'env', 'city', 'world', 'ground']);
const INERT = Object.fromEntries(SYSTEM_NAMES.filter((n) => !CORE_OWN.has(n)).map((n) => [n, () => ({})]));

/** Run `fn` with console.warn captured (expected warnings must not clutter the test output). */
async function withWarnings(fn) {
  const original = console.warn;
  const warnings = [];
  console.warn = (...a) => warnings.push(a.map(String).join(' '));
  try {
    await fn(warnings);
  } finally {
    console.warn = original;
  }
  return warnings;
}

/** a system that writes "<name>.<hook>" into `log` for every hook it has */
function recorder(name, log, hooks) {
  return () => {
    const sys = {};
    for (const h of hooks) sys[h] = () => log.push(name + '.' + h);
    return sys;
  };
}

test('headless boot: stubs for everything, mode playing, a sane state()', async () => {
  const ctx = await createHeadlessCtx();
  try {
    assert.equal(ctx.headless, true);
    assert.equal(ctx.renderer, null);
    assert.equal(ctx.canvas, null);
    assert.ok(ctx.scene.isScene && ctx.camera.isPerspectiveCamera, 'the gfx stub provides scene and camera');
    assert.equal(ctx.mode, 'playing');
    assert.deepEqual(Object.keys(ctx.sys).sort(), [...SYSTEM_NAMES].sort());
    for (const name of SYSTEM_NAMES) assert.equal(ctx.sys[name].name, name);

    // only: [] → every system but the core `world` runs as a stub (or the empty system)
    assert.equal(ctx.sysInfo.world.source, 'real');
    assert.equal(ctx.fallbacks.length, SYSTEM_NAMES.length - 1);
    for (const f of ctx.fallbacks) {
      assert.equal(f.reason, 'forced', f.name);
      assert.ok(f.using === 'stub' || f.using === 'null', f.name);
      assert.equal(ctx.sysInfo[f.name].source, f.using);
    }
    for (const name of ['gfx', 'env', 'city', 'ground']) assert.equal(ctx.sysInfo[name].source, 'stub', name);
    assert.deepEqual(ctx.errors, []);
    assert.equal(ctx.bp.errors, ctx.errors);
    assert.equal(ctx.bp.fallbacks, ctx.fallbacks);
    assert.deepEqual(ctx.bp.systems(), ctx.sysInfo);

    // the world around the spawn point is there
    const spawn = ctx.sys.city.data.spawn.player;
    assert.ok(Math.hypot(ctx.sys.world.focus.x - spawn.x, ctx.sys.world.focus.z - spawn.z) < 30, 'the world is built around the spawn point');
    assert.equal(ctx.sys.world.isReady(ctx.config.world.bootRadiusFast), true);
    assert.equal(ctx.sys.world.collidersReadyAt(spawn.x, spawn.z), true);
    for (const layer of ['ground', 'yard']) assert.ok(ctx.sys.world.layerNames().includes(layer), layer);

    const s0 = ctx.bp.state();
    await ctx.step(1);
    const s1 = ctx.bp.state();
    assert.equal(s1.frame - s0.frame, 60);
    assert.ok(near(s1.simTime - s0.simTime, 1, 1e-9), `simTime advanced by ${s1.simTime - s0.simTime}`);
    assert.ok(near(ctx.time.sim, s1.simTime, 1e-4));
    assert.equal(s1.mode, 'playing');
    assert.equal(s1.quality, 'low');
    if (ctx.sysInfo.player.source === 'null') assert.equal(s1.player, null, 'no player system in this build');
    else assert.ok(Number.isFinite(s1.player.x) && Number.isFinite(s1.player.y) && Number.isFinite(s1.player.z), 'the player stub has a position');
    assert.ok(s1.env.hours > s0.env.hours, 'the clock of the env stub runs');
    assert.equal(s1.env.weather, 'clear');
    assert.ok(s1.counts.tilesBuilt > 0);
    assert.equal(s1.errors, 0);
    assert.equal(s1.fallbacks, ctx.fallbacks.length);
    assert.deepEqual(Object.keys(s1), ['mode', 'frame', 'simTime', 'fps', 'quality', 'player', 'env', 'wanted', 'money', 'mission', 'counts', 'render', 'errors', 'fallbacks']);
    assert.deepEqual(JSON.parse(JSON.stringify(s1)), s1, 'state() is plain JSON');

    assert.equal(await ctx.until(() => ctx.sys.world.stats.pending === 0, 30), true, 'the rest of the rings fills in while playing');
    assert.equal(ctx.sys.world.stats.built, ctx.sys.world.stats.tiles);
    assert.deepEqual(ctx.errors, []);
  } finally {
    ctx.dispose();
  }
});

test('clock: fixed steps of 1/60, time.scale, paused modes and render-only frames', async () => {
  const seen = { fixed: [], update: [], late: [] };
  const ctx = await createHeadlessCtx({
    systems: {
      ...INERT,
      fx: (c) => ({
        fixedUpdate: (dt) => seen.fixed.push([dt, c.time.dt]),
        update: (dt) => seen.update.push([dt, c.time.dt, c.time.realDt]),
        lateUpdate: (dt) => seen.late.push(dt),
      }),
    },
  });
  const reset = () => {
    seen.fixed.length = seen.update.length = seen.late.length = 0;
  };
  try {
    assert.equal(ctx.time.fixedDt, DT);
    assert.equal(ctx.sysInfo.fx.source, 'real', 'a test double counts as the real module');

    reset();
    let t0 = ctx.time.sim;
    await ctx.step(0.5);
    assert.equal(seen.fixed.length, 30);
    assert.equal(seen.update.length, 30);
    assert.equal(seen.late.length, 30);
    assert.ok(seen.fixed.every(([dt, tdt]) => dt === DT && tdt === DT), 'time.dt is 1/60 inside fixedUpdate');
    assert.ok(seen.update.every(([dt, tdt, real]) => dt === DT && tdt === DT && real === DT));
    assert.ok(near(ctx.time.sim - t0, 0.5, 1e-9));

    // half speed: every other frame runs a fixed step, update sees the scaled dt
    reset();
    ctx.time.scale = 0.5;
    t0 = ctx.time.sim;
    await ctx.step(1);
    assert.equal(seen.update.length, 60);
    assert.equal(seen.fixed.length, 30);
    assert.ok(seen.update.every(([dt, , real]) => near(dt, DT / 2, 1e-12) && real === DT));
    assert.ok(near(ctx.time.sim - t0, 0.5, 1e-9));
    ctx.time.scale = 1;

    // paused: frames go by, nothing is simulated, time.dt is 0
    reset();
    ctx.setMode('paused');
    t0 = ctx.time.sim;
    const f0 = ctx.time.frame;
    const real0 = ctx.time.real;
    await ctx.step(0.5);
    assert.equal(ctx.time.frame - f0, 30);
    assert.ok(near(ctx.time.real - real0, 0.5, 1e-9));
    assert.equal(ctx.time.sim, t0);
    assert.equal(seen.fixed.length, 0);
    assert.equal(seen.update.length, 30);
    assert.ok(seen.update.every(([dt, tdt]) => dt === 0 && tdt === 0));
    ctx.setMode('playing');

    // render(n): frames with dt 0 whatever the mode (tools use them to let uploads settle)
    reset();
    t0 = ctx.time.sim;
    await ctx.main.render(3);
    assert.equal(seen.update.length, 3);
    assert.equal(seen.fixed.length, 0);
    assert.ok(seen.update.every(([dt]) => dt === 0));
    assert.equal(ctx.time.sim, t0);

    // step() rounds to whole fixed steps and calls are queued, never interleaved
    reset();
    const a = ctx.step(0.1);
    const b = ctx.step(0.1);
    await Promise.all([a, b]);
    assert.equal(seen.fixed.length, 12);
    await ctx.step(0);
    assert.equal(seen.fixed.length, 12);
    assert.throws(() => ctx.setMode('flying'), /unknown mode/);
    assert.deepEqual(ctx.errors, []);
  } finally {
    ctx.dispose();
  }
});

test('hook order: start once, then fixedUpdate → physics → postPhysics → update → lateUpdate per §6.3', async () => {
  const log = [];
  const phases = ['start', 'fixedUpdate', 'postPhysics', 'update', 'lateUpdate'];
  const steps = {};
  const ctx = await createHeadlessCtx({
    systems: {
      ...INERT,
      player: recorder('player', log, phases),
      vehicles: (c) => ({
        ...recorder('vehicles', log, phases)(),
        fixedUpdate() {
          log.push('vehicles.fixedUpdate');
          steps.before = c.physics.steps;
        },
        postPhysics() {
          log.push('vehicles.postPhysics');
          steps.after = c.physics.steps;
        },
      }),
      characters: recorder('characters', log, phases),
      camera: recorder('camera', log, ['lateUpdate']),
      hud: recorder('hud', log, ['update', 'lateUpdate']),
      flow: recorder('flow', log, ['start', 'update', 'onMode']),
      // not named in any §6.3 list: still called, after the listed systems
      touch: recorder('touch', log, ['fixedUpdate', 'lateUpdate']),
    },
  });
  try {
    assert.deepEqual(log.filter((l) => l.endsWith('.start')), ['vehicles.start', 'characters.start', 'player.start', 'flow.start'], 'start() in init order');
    assert.equal(log.filter((l) => l === 'flow.onMode').length, 1, 'boot → playing');
    log.length = 0;
    await ctx.step(DT);
    assert.deepEqual(log, [
      'player.fixedUpdate', 'vehicles.fixedUpdate', 'characters.fixedUpdate', 'touch.fixedUpdate',
      'vehicles.postPhysics', 'characters.postPhysics', 'player.postPhysics',
      'vehicles.update', 'characters.update', 'player.update', 'hud.update', 'flow.update',
      'camera.lateUpdate', 'vehicles.lateUpdate', 'characters.lateUpdate', 'hud.lateUpdate', 'player.lateUpdate', 'touch.lateUpdate',
    ]);
    assert.equal(steps.after, steps.before + 1, 'physics.step() runs between fixedUpdate and postPhysics');
    assert.deepEqual(ctx.errors, []);
  } finally {
    ctx.dispose();
  }
});

test('loader: a system whose init throws is replaced by its stub, and what it registered is taken back', async () => {
  const flags = { disposed: 0, heard: 0, built: 0 };
  const ctx = await createHeadlessCtx({
    quiet: true,
    systems: {
      ...INERT,
      ground: (c) => ({
        init() {
          c.events.on('mode:changed', () => flags.heard++);
          c.save.registerProvider('ground', { serialize: () => 1, deserialize() {} });
          c.sys.world.registerLayer({ name: 'ground', levels: [0, 1, 2], build: () => void flags.built++ });
          c.sys.world.setHeightProvider(() => 123);
          throw new Error('ground data corrupt');
        },
        dispose: () => flags.disposed++,
      }),
    },
  });
  try {
    assert.deepEqual(ctx.fallbacks.find((f) => f.name === 'ground'), { name: 'ground', reason: 'init-error', using: 'stub', detail: 'ground data corrupt' });
    assert.deepEqual(ctx.sysInfo.ground, { source: 'stub', reason: 'init-error', path: '_stubs/ground.js' });
    assert.equal(ctx.sys.ground.isStub, true);
    const errs = ctx.errors.filter((e) => e.sys === 'ground');
    assert.equal(errs.length, 1);
    assert.equal(errs[0].phase, 'init');
    assert.match(errs[0].message, /ground data corrupt/);

    assert.equal(flags.disposed, 1, 'dispose() of the failed instance was called');
    assert.equal(flags.heard, 0, 'its event listeners are gone');
    assert.ok(!ctx.save.providers.includes('ground'), 'and its save provider');
    assert.deepEqual(ctx.sys.world.layerNames(), ['ground', 'yard'], 'the stub registered the same layer name without a clash');
    assert.equal(flags.built, 0);
    assert.equal(ctx.sys.world.heightAt(500, 500), 0, 'the height provider is the stub\'s');
    assert.equal(ctx.mode, 'playing');
    await ctx.step(0.2);
    assert.equal(ctx.errors.length, 1, 'nothing else went wrong');
  } finally {
    ctx.dispose();
  }
});

test('loader: fallback reasons — create-error, async init-error, init-timeout, broken, forced', async () => {
  const hang = new Promise(() => {});
  const options = {
    quiet: true,
    initTimeoutSec: 0.05,
    stub: ['audio'],
    systems: {
      ...INERT,
      env: () => {
        throw new Error('no env today');
      },
      city: () => null,
      fx: () => ({
        async init() {
          await null;
          throw new Error('late failure');
        },
      }),
      props: () => ({ init: () => hang }),
      hud: 'data:text/javascript,export default (',
      minimap: 'data:text/javascript,export const notASystem = 1;',
      touch: 'data:text/javascript,export default function create(ctx) { return { marker: 42, name: "something-else" }; }',
      audio: () => ({ marker: 'never used: ?stub= wins' }),
    },
  };
  /** @type {any} */
  let ctx;
  const loaderWarnings = await withWarnings(async () => {
    ctx = await createHeadlessCtx(options);
  });
  try {
    assert.equal(loaderWarnings.length, 1, 'the system that names itself differently');
    assert.match(loaderWarnings[0], /touch.*something-else/);
    const by = Object.fromEntries(ctx.fallbacks.map((f) => [f.name, f]));
    assert.equal(by.env.reason, 'create-error');
    assert.equal(by.env.using, 'stub');
    assert.equal(by.env.detail, 'no env today');
    assert.equal(ctx.sys.env.isStub, true);
    assert.equal(by.city.reason, 'create-error', 'create() must return an object');
    assert.equal(by.city.using, 'stub');
    assert.ok(ctx.sys.city.data.spawn.player, 'the stub city took over');
    assert.equal(by.fx.reason, 'init-error');
    assert.equal(by.fx.detail, 'late failure');
    assert.equal(by.props.reason, 'init-timeout');
    assert.equal(by.hud.reason, 'broken');
    assert.equal(by.minimap.reason, 'broken');
    assert.match(by.minimap.detail, /default export/);
    assert.equal(by.audio.reason, 'forced');
    assert.equal(ctx.sys.audio.marker, undefined);

    // a module URL that works is the real system; the manifest name wins over its own
    assert.equal(by.touch, undefined);
    assert.equal(ctx.sysInfo.touch.source, 'real');
    assert.equal(ctx.sys.touch.marker, 42);
    assert.equal(ctx.sys.touch.name, 'touch');

    const phases = (sys) => ctx.errors.filter((e) => e.sys === sys).map((e) => e.phase);
    assert.deepEqual(phases('env'), ['create']);
    assert.deepEqual(phases('city'), ['create']);
    assert.deepEqual(phases('fx'), ['init']);
    assert.deepEqual(phases('props'), ['init']);
    assert.deepEqual(phases('hud'), ['import']);
    assert.deepEqual(phases('minimap'), ['import']);
    assert.deepEqual(phases('audio'), []);
    assert.equal(ctx.mode, 'playing', 'none of this keeps the game from starting');
    const before = ctx.errors.length;
    await ctx.step(0.5);
    assert.equal(ctx.errors.length, before);
  } finally {
    ctx.dispose();
  }
});

test('loader: only the core system `world` is fatal', async () => {
  const ctx = await createHeadlessCtx({
    quiet: true,
    boot: false,
    systems: {
      ...INERT,
      world: () => {
        throw new Error('no world');
      },
    },
  });
  try {
    assert.equal(ctx.mode, 'boot');
    await assert.rejects(ctx.boot(), /no world/);
    await assert.rejects(ctx.bp.ready, /no world/);
    assert.equal(ctx.mode, 'boot');
  } finally {
    ctx.dispose();
  }
});

test('isolation: a hook that throws three times in a row is switched off, the rest keeps running', async () => {
  const calls = { fx: 0, hud: 0, peds: 0, radio: 0, fixed: 0, post: 0, start: 0 };
  const ctx = await createHeadlessCtx({
    quiet: true,
    systems: {
      ...INERT,
      fx: () => ({
        update() {
          calls.fx++;
          throw new Error('fx update is broken');
        },
        lateUpdate() {}, // its other hooks stay alive
      }),
      hud: () => ({ update: () => void calls.hud++ }),
      // fails every other call: never three in a row, switched off after 30 failures in total
      peds: () => ({
        update() {
          if (++calls.peds % 2 === 1) throw new Error('peds flaky');
        },
      }),
      // an async hook that rejects counts like one that throws
      radio: () => ({
        async update() {
          calls.radio++;
          throw new Error('radio async');
        },
      }),
      vehicles: () => ({
        start() {
          calls.start++;
          throw new Error('start failed');
        },
        fixedUpdate() {
          calls.fixed++;
          throw new Error('fixedUpdate failed');
        },
        postPhysics: () => void calls.post++,
      }),
    },
  });
  try {
    assert.equal(calls.start, 1);
    assert.equal(ctx.mode, 'playing', 'a failing start() does not stop the boot');
    const steps0 = ctx.physics.steps;
    await ctx.step(10 * DT);
    assert.equal(calls.fx, 3);
    assert.equal(calls.hud, 10);
    assert.equal(calls.fixed, 3);
    assert.equal(calls.post, 10, 'the other hooks of the same system still run');
    assert.equal(ctx.physics.steps - steps0, 10, 'and so does the physics step');

    const fx = ctx.errors.filter((e) => e.sys === 'fx');
    assert.deepEqual(fx.map((e) => [e.phase, e.message, !!e.disabled]), [
      ['update', 'fx update is broken', false],
      ['update', 'fx update is broken', false],
      ['update', 'fx update is broken', true],
    ]);
    assert.ok(fx[0].stack.includes('fx update is broken') && fx[0].frame > 0);
    assert.deepEqual(ctx.errors.filter((e) => e.sys === 'vehicles').map((e) => e.phase), ['start', 'fixedUpdate', 'fixedUpdate', 'fixedUpdate']);
    assert.equal(ctx.bp.state().errors, ctx.errors.length);

    await ctx.step(1);
    assert.equal(calls.fx, 3, 'a switched-off hook is never called again');
    assert.equal(calls.radio, 3, 'three rejections in a row');
    assert.equal(calls.peds, 59, 'the 30th failure');
    assert.equal(ctx.errors.filter((e) => e.sys === 'peds').length, 30);
    assert.equal(ctx.errors.filter((e) => e.sys === 'peds' && e.disabled).length, 1);
    assert.equal(calls.hud, 70);

    const health = ctx.main.hookHealth();
    const h = (sys, hook) => health.find((x) => x.sys === sys && x.hook === hook);
    assert.deepEqual(h('fx', 'update'), { sys: 'fx', hook: 'update', total: 3, disabled: true });
    assert.deepEqual(h('peds', 'update'), { sys: 'peds', hook: 'update', total: 30, disabled: true });
    assert.deepEqual(h('vehicles', 'start'), { sys: 'vehicles', hook: 'start', total: 1, disabled: false });
    assert.equal(h('hud', 'update'), undefined);

    // event listeners are isolated the same way
    let reached = 0;
    ctx.events.on('test:event', () => {
      throw new Error('listener failed');
    });
    ctx.events.on('test:event', () => reached++);
    ctx.events.emit('test:event', {});
    assert.equal(reached, 1);
    const last = ctx.errors[ctx.errors.length - 1];
    assert.deepEqual([last.sys, last.phase, last.message], ['events', 'test:event', 'listener failed']);
  } finally {
    ctx.dispose();
  }
});

test('__bp: delegates warn once and do nothing while their system is missing', async () => {
  const ctx = await createHeadlessCtx({ systems: INERT });
  try {
    const bp = ctx.bp;
    const warnings = await withWarnings(async () => {
      assert.equal(bp.spawnVehicle('bom'), -1);
      assert.equal(bp.spawnVehicle('garam', { x: 10, z: 10 }), -1);
      assert.equal(bp.enterVehicle(), false);
      assert.equal(bp.exitVehicle(), false);
      assert.equal(bp.startMission('m01'), null);
      bp.give({ money: 5000, weapon: 'pistol', ammo: 30, wanted: 2, health: 50 });
      bp.give({ money: 1 });
      await bp.teleport(700, -300, 1.2);
    });
    assert.ok(warnings.length >= 5, 'each missing delegate says so');
    assert.equal(new Set(warnings).size, warnings.length, 'but only once');
    assert.ok(warnings.some((w) => w.includes('spawnVehicle')) && warnings.some((w) => w.includes('teleport')));
    assert.deepEqual(ctx.errors, []);

    // teleport still moves the world focus and waits for the ground there
    const w = ctx.sys.world;
    assert.ok(near(w.focus.x, 700) && near(w.focus.z, -300));
    assert.equal(w.tileAt(700, -300).level, 0);
    assert.equal(w.collidersReadyAt(700, -300), true);
    assert.equal(w.isReady(ctx.config.world.teleportRadius), true);
    ctx.physics.refreshQueries();
    const hit = ctx.physics.raycast({ x: 700, y: 10, z: -300 }, { x: 0, y: -1, z: 0 }, 50);
    assert.ok(hit && near(hit.point.y, 0, 1e-3) && hit.userData.type === 'ground');

    // env delegates exist in the stub
    bp.setTime(22.5);
    bp.setWeather('rain');
    await ctx.step(0.1);
    const env = bp.state().env;
    assert.ok(near(env.hours, 22.5, 0.01));
    assert.equal(env.weather, 'rain');
    assert.ok(env.night > 0.9);

    // without a camera system the render camera is posed directly
    await withWarnings(() => bp.camera({ position: [5, 3, -4], lookAt: [5, 3, 10], fov: 40 }));
    assert.ok(near(ctx.camera.position.x, 5) && near(ctx.camera.position.z, -4));
    assert.equal(ctx.camera.fov, 40);
    const dir = ctx.camera.getWorldDirection(new ctx.THREE.Vector3());
    assert.ok(near(dir.z, 1, 1e-6), 'looking along +z');
  } finally {
    ctx.dispose();
  }
});

test('__bp: teleport, vehicles, input and give reach the systems that implement them', async () => {
  const got = { teleport: null, spawn: null, warp: null, leave: 0, money: [], wanted: null, mission: null, cam: null };
  const car = { id: 7, state: { speedKmh: 12.5 } };
  const read = { axis: [], pressed: 0, down: 0 };
  const ctx = await createHeadlessCtx({
    systems: {
      ...INERT,
      player: (c) => ({
        position: new c.THREE.Vector3(10, 0, 8),
        heading: 0,
        velocity: new c.THREE.Vector3(),
        character: { health: 100, armor: 0 },
        vehicle: null,
        inVehicle: false,
        teleport(pos, heading) {
          got.teleport = { x: pos.x, y: pos.y, z: pos.z, heading, groundThere: c.sys.world.collidersReadyAt(pos.x, pos.z) };
          this.position.set(pos.x, pos.y, pos.z);
          this.heading = heading;
        },
        warpIntoVehicle(v, seat) {
          got.warp = [v, seat];
          this.vehicle = v;
          this.inVehicle = true;
        },
        leaveVehicle(instant) {
          got.leave += instant ? 1 : 0;
          this.vehicle = null;
          this.inVehicle = false;
        },
        fixedUpdate() {
          read.axis.push(c.input.axis('moveY'));
          if (c.input.pressed('jump')) read.pressed++;
          if (c.input.down('jump')) read.down++;
        },
      }),
      vehicles: () => ({
        list: [car],
        spawn(id, opts) {
          got.spawn = { id, x: opts.position.x, y: opts.position.y, z: opts.position.z, heading: opts.heading };
          return car;
        },
        byId: (id) => (id === car.id ? car : null),
        nearest: () => car,
      }),
      economy: () => ({ money: 0, add(amount, reason) {
        this.money += amount;
        got.money.push(reason);
      } }),
      police: () => ({ wanted: { level: 0 }, setWanted(level) {
        this.wanted.level = level;
        got.wanted = level;
      } }),
      missions: () => ({ active: null, start(id) {
        this.active = { id };
        got.mission = id;
        return true;
      } }),
      camera: () => ({ override: (pose) => (got.cam = pose) }),
    },
  });
  try {
    const bp = ctx.bp;
    // teleport onto the 10 degree ramp of the test yard: y comes from world.heightAt
    const rampUp = YARD.features.find((f) => f.id === 'rampA.up');
    const zMid = (rampUp.z0 + rampUp.z1) / 2;
    await bp.teleport(26, zMid, Math.PI / 2);
    assert.ok(near(got.teleport.x, 26) && near(got.teleport.z, zMid));
    assert.ok(near(got.teleport.y, 0.75, 1e-6), `y = ${got.teleport.y}`);
    assert.equal(got.teleport.heading, Math.PI / 2);
    await bp.teleport(-900, 640, 0, 4);
    assert.equal(got.teleport.y, 4, 'an explicit y is passed through');
    assert.equal(got.teleport.groundThere, false, 'the player is moved first, the ground follows');
    assert.equal(ctx.sys.world.collidersReadyAt(-900, 640), true);

    // spawnVehicle: 6 m in front of the player when no place is given
    ctx.sys.player.position.set(26, 0, 10);
    ctx.sys.player.heading = 0;
    assert.equal(bp.spawnVehicle('bom'), 7);
    assert.deepEqual(got.spawn, { id: 'bom', x: 26, y: 0, z: 16, heading: 0 });
    bp.spawnVehicle('garam', { x: 50, z: 37, heading: 1 });
    assert.deepEqual(got.spawn, { id: 'garam', x: 50, y: 0.15, z: 37, heading: 1 }, 'on top of the curb slab');
    assert.equal(bp.enterVehicle(7), true);
    assert.deepEqual(got.warp, [car, 0]);
    let s = bp.state();
    assert.deepEqual([s.player.inVehicle, s.player.vehicleId, s.player.speedKmh, s.counts.vehicles], [true, 7, 12.5, 1]);
    const w99 = await withWarnings(() => assert.equal(bp.enterVehicle(99), false));
    assert.equal(w99.length, 1);
    assert.equal(bp.exitVehicle(), true);
    assert.equal(got.leave, 1);
    assert.equal(bp.enterVehicle(), true, 'no id: the nearest vehicle');

    // held input: released after the given simulated time; pressed() is one fixed step long
    bp.input({ moveY: 1, jump: true }, 0.5);
    await ctx.step(1);
    assert.equal(read.axis.filter((v) => v === 1).length, 30);
    assert.equal(read.axis.filter((v) => v === 0).length, 30);
    assert.equal(read.down, 30);
    assert.equal(read.pressed, 1);
    bp.input({ moveY: -0.5 });
    await ctx.step(0.2);
    assert.equal(ctx.input.axis('moveY'), -0.5, 'seconds = 0 holds until changed');
    bp.input(null);
    await ctx.step(DT);
    assert.equal(ctx.input.axis('moveY'), 0);

    bp.give({ money: 5000, wanted: 3, health: 40 });
    assert.equal(bp.startMission('m02'), true);
    bp.camera({ mode: 'orbit', yaw: 1 });
    bp.camera(null);
    s = bp.state();
    assert.deepEqual([s.money, s.wanted, s.mission, s.player.health], [5000, 3, 'm02', 40]);
    assert.deepEqual(got.money, ['cheat']);
    assert.equal(got.cam, null);
    assert.deepEqual(ctx.errors, []);
  } finally {
    ctx.dispose();
  }
});

test('launch parameters and quality: ?pos ?time ?weather ?quality, setQuality at runtime', async () => {
  /** @type {any} */
  let ctx;
  // ?pos= goes through __bp.teleport, which says once that there is no player to move
  await withWarnings(async () => {
    ctx = await createHeadlessCtx({ systems: INERT, quality: 'medium', params: { pos: '300,-200,1.5', time: '21.5', weather: 'fog' } });
  });
  try {
    const w = ctx.sys.world;
    assert.ok(near(w.focus.x, 300) && near(w.focus.z, -200), 'the world was built around ?pos=');
    assert.equal(w.tileAt(300, -200).level, 0);
    const s = ctx.bp.state();
    assert.ok(near(s.env.hours, 21.5, 0.01));
    assert.equal(s.env.weather, 'fog');
    assert.equal(s.quality, 'medium');
    assert.equal(ctx.quality.tier, 'medium');
    assert.equal(ctx.qualityInfo().forced, true);

    await ctx.until(() => w.stats.pending === 0, 30);
    const tilesMedium = w.stats.tiles;
    const q = ctx.quality;
    let event = null;
    let hook = null;
    ctx.events.on('quality:changed', (e) => (event = e.quality));
    ctx.sys.fx.onQuality = (quality) => (hook = quality.tier); // hooks are looked up when they are sent
    ctx.bp.setQuality('low');
    assert.equal(ctx.quality, q, 'ctx.quality keeps its identity');
    assert.equal(q.tier, 'low');
    assert.equal(event, q);
    assert.equal(hook, 'low');
    await ctx.step(0.1);
    await ctx.until(() => w.stats.pending === 0, 30);
    assert.ok(w.stats.tiles < tilesMedium, `smaller rings: ${w.stats.tiles} < ${tilesMedium}`);
    assert.throws(() => ctx.setQuality('extreme'), /unknown tier/);
    assert.deepEqual(ctx.errors, []);
  } finally {
    ctx.dispose();
  }
});

test('world: height / surface providers of the stub ground, and physics agrees with them', async () => {
  const ctx = await createHeadlessCtx({ systems: INERT });
  try {
    const w = ctx.sys.world;
    const feat = (id) => YARD.features.find((f) => f.id === id);
    const a = feat('rampA.up');
    const deck = feat('rampA.deck');
    assert.equal(w.heightAt(500, 500), 0);
    assert.equal(w.surfaceAt(500, 500), 'asphalt');
    assert.ok(near(w.heightAt(26, (a.z0 + a.z1) / 2), 0.75));
    assert.ok(near(w.heightAt(26, (deck.z0 + deck.z1) / 2), 1.5));
    assert.ok(near(w.heightAt(50, 37), 0.15));
    assert.equal(w.surfaceAt(50, 37), 'concrete');
    assert.equal(w.surfaceAt(90, 56), 'grass');
    assert.equal(w.surfaceAt(100, 56), 'sand');
    assert.equal(w.surfaceAt(110, 56), 'dirt');
    assert.equal(w.heightAt(30, 104.3), 0, 'walls are obstacles, not ground');
    assert.equal(w.isWater(26, 40), false);
    assert.equal(w.waterLevel, -1.6);
    assert.equal(w.heightAt(26, 40), yardHeightAt(26, 40));

    // the colliders say the same as heightAt
    ctx.physics.refreshQueries();
    const down = { x: 0, y: -1, z: 0 };
    const stairs = feat('stairs');
    const probes = [[10, 8], [26, a.z0 + 1], [26, (a.z0 + a.z1) / 2], [26, deck.z0 + 1], [38, 33], [50, 37], [62, stairs.z0 + 0.15], [62, stairs.z0 + 2.25], [62, stairs.z1 + 2], [74, 65], [90, 56], [120, 20]];
    for (const [x, z] of probes) {
      const hit = ctx.physics.raycast({ x, y: 30, z }, down, 60, { groups: ctx.physics.G.STATIC });
      assert.ok(hit, `no ground at ${x}, ${z}`);
      assert.ok(Math.abs(hit.point.y - w.heightAt(x, z)) < 0.02, `at ${x}, ${z}: collider ${hit.point.y.toFixed(3)} vs heightAt ${w.heightAt(x, z).toFixed(3)}`);
      assert.equal(hit.userData.type, 'ground');
    }
    const wall = ctx.physics.raycast({ x: 30, y: 1.5, z: 100 }, { x: 0, y: 0, z: 1 }, 20, { groups: ctx.physics.G.STATIC });
    assert.ok(wall && near(wall.point.z, 104, 1e-3) && wall.userData.type === 'building', 'the 3 m wall');

    // the slot is single: a second provider replaces the first (with a warning), null clears it
    const warnings = await withWarnings(() => w.setHeightProvider(() => 7));
    assert.equal(warnings.length, 1);
    assert.equal(w.heightAt(26, 40), 7);
    w.setHeightProvider(null);
    assert.equal(w.heightAt(26, 40), 0);
    assert.throws(() => w.setHeightProvider(5), TypeError);
    assert.deepEqual(ctx.errors, []);
  } finally {
    ctx.dispose();
  }
});

test('test yard: bodies rest on its surfaces, roll down its ramps, and the crate pile stands', async () => {
  const ctx = await createHeadlessCtx({ systems: INERT });
  try {
    const { physics } = ctx;
    const R = physics.RAPIER;
    const ball = (x, y, z, r = 0.3) => {
      const body = physics.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z));
      physics.world.createCollider(R.ColliderDesc.ball(r).setRestitution(0).setFriction(0.9).setCollisionGroups(physics.preset.prop), body);
      return body;
    };
    const a = YARD.features.find((f) => f.id === 'rampA.up');
    const zMid = (a.z0 + a.z1) / 2;
    const onApron = ball(10, 2, 8);
    const onCurb = ball(50, 2, 37);
    const onRamp = ball(26, 0.75 + 0.5, zMid);
    const crates = YARD.crates.length;
    assert.equal(crates, 16);
    assert.equal(physics.world.bodies.len() >= crates + 3, true);
    await ctx.step(3);
    assert.ok(near(onApron.translation().y, 0.3, 0.02), `apron: ${onApron.translation().y}`);
    assert.ok(near(onCurb.translation().y, 0.45, 0.02), `curb slab: ${onCurb.translation().y}`);
    const p = onRamp.translation();
    assert.ok(p.z < zMid - 1 && p.y < 0.75 + 0.3, `the ball rolled down the 10 degree ramp (z ${p.z.toFixed(2)}, y ${p.y.toFixed(2)})`);
    assert.ok(Math.abs(p.x - 26) < 0.5, 'straight down the slope');

    // the pyramid of crates is stable: the top crate is still where it was built
    const top = YARD.crates.reduce((m, c) => (c.y > m.y ? c : m));
    physics.refreshQueries();
    const hit = physics.raycast({ x: top.x, y: 10, z: top.z }, { x: 0, y: -1, z: 0 }, 20);
    assert.ok(hit && Math.abs(hit.point.y - (top.y + top.size / 2)) < 0.05, `top of the pile at ${hit && hit.point.y.toFixed(3)}`);
    assert.equal(hit.userData.type, 'prop');
    assert.deepEqual(ctx.errors, []);
  } finally {
    ctx.dispose();
  }
});

test('buildTestYard works on its own: colliders in a static group, meshes under an Object3D', async () => {
  const ctx = await createHeadlessCtx({ boot: false });
  try {
    const group = ctx.physics.staticGroup();
    const root = new ctx.THREE.Group();
    const yard = buildTestYard({ object3d: root, colliders: group, physics: ctx.physics }, { origin: { x: 1000, z: -500 } });
    yard.addColliders(group, ctx.physics);
    assert.ok(group.count >= YARD.features.length);
    assert.equal(yard.crates.length, YARD.crates.length);
    assert.equal(root.children.length, 1);
    assert.ok(yard.object3d.children.length >= YARD.features.length);
    ctx.physics.refreshQueries();
    const hit = ctx.physics.raycast({ x: 1050, y: 20, z: -463 }, { x: 0, y: -1, z: 0 }, 40);
    assert.ok(hit && near(hit.point.y, 0.15, 1e-3), 'the curb slab moved with the origin');
    assert.equal(yard.heightAt(1050, -463), 0.15, 'heightAt takes world coordinates');
    assert.equal(yard.heightAt(50, 37), 0);
    yard.dispose();
    assert.equal(root.children.length, 0);
    group.dispose();
  } finally {
    ctx.dispose();
  }
});

test('save: the env stub registers its provider; two contexts do not share state', async () => {
  const a = await createHeadlessCtx({ systems: INERT });
  const b = await createHeadlessCtx({ systems: INERT, seed: 'another-world' });
  try {
    assert.ok(a.save.providers.includes('env'));
    a.bp.setTime(13.25);
    a.bp.setWeather('rain');
    assert.equal(a.save.saveGame('slot1'), true);
    a.bp.setTime(3);
    a.bp.setWeather('clear');
    assert.equal(a.save.loadGame('slot1'), true);
    assert.ok(near(a.sys.env.time.hours, 13.25, 1e-6));
    assert.equal(a.sys.env.weather.type, 'rain');
    assert.equal(b.save.hasGame('slot1'), false, 'headless storage lives in memory, per context');
    assert.equal(b.sys.env.weather.type, 'clear');

    const frameB = b.time.frame;
    await a.step(0.5);
    assert.equal(b.time.frame, frameB);
    assert.notEqual(a.physics.world, b.physics.world);
    assert.notEqual(a.scene, b.scene);
    assert.equal(a.config.seed, 'byeolpo');
    assert.equal(b.config.seed, 'another-world');
    assert.notEqual(a.rng('tiles').next(), b.rng('tiles').next());
    assert.equal(a.rng('tiles').next(), a.rng('tiles').next(), 'same seed and label: same stream');
    assert.deepEqual(a.errors.concat(b.errors), []);
  } finally {
    a.dispose();
    b.dispose();
  }
});
