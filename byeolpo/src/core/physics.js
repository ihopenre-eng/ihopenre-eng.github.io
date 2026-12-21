// 별포 BYEOLPO — core/physics.js
// Thin wrapper over Rapier 0.21 (`ctx.physics`, GAME_PROMPT §6.10, §7.3).
// Fixed step 1/60, gravity (0, −9.81, 0). main.js is the only caller of step().
//
// Things worth knowing about Rapier (verified against vendor/rapier):
//   - Scene queries (raycast, sphereCast, overlap, character controller) only see colliders
//     after the next world.step(). `refreshQueries()` forces that without advancing time.
//   - Collider/body handles are opaque doubles, not small integers: never use them as array
//     indices. `userData(handle)` only understands handles this wrapper has seen.
//   - Query results below are REUSED objects; copy what you need before the next query.

const FIXED_DT = 1 / 60;
const TELEPORT_DIST2 = 9;          // a tracked body that moved > 3 m in one step is treated as teleported
const MAX_EVENTS = 512;
const DEFAULT_STATIC_FRICTION = 0.9;

/**
 * Collision group bits (GAME_PROMPT §6.10).
 * @typedef {{STATIC: 1, VEHICLE: 2, CHARACTER: 4, PROP: 8, DEBRIS: 16, SENSOR: 32, WHEEL: 64, ALL: 0xffff}} GroupBits
 */
export const G = Object.freeze({ STATIC: 1, VEHICLE: 2, CHARACTER: 4, PROP: 8, DEBRIS: 16, SENSOR: 32, WHEEL: 64, ALL: 0xffff });

/**
 * The collision matrix (GAME_PROMPT §13.7): `MASK.<GROUP>` is the filter of a collider that is
 * a member of `G.<GROUP>`, i.e. always write `physics.groups(G.VEHICLE, MASK.VEHICLE)`. The
 * matrix is symmetric, so a pair either interacts in both directions or not at all:
 *
 * |           | STATIC | VEHICLE | CHARACTER | PROP | DEBRIS | SENSOR | WHEEL |
 * |-----------|:------:|:-------:|:---------:|:----:|:------:|:------:|:-----:|
 * | STATIC    |        |    ●    |     ●     |  ●   |   ●    |        |   ●   |
 * | VEHICLE   |   ●    |    ●    |     ●     |  ●   |   ●    |   ●    |   ●   |
 * | CHARACTER |   ●    |    ●    |     ●     |  ●   |        |   ●    |       |
 * | PROP      |   ●    |    ●    |     ●     |  ●   |   ●    |        |   ●   |
 * | DEBRIS    |   ●    |    ●    |           |  ●   |        |        |       |
 * | SENSOR    |        |    ●    |     ●     |      |        |        |       |
 * | WHEEL     |   ●    |    ●    |           |  ●   |        |        |       |
 *
 * WHEEL is for wheel ray/shape casts and wheel colliders: they see the ground, props and other
 * vehicles (exclude your own chassis with `excludeBody`). Kinematic character capsules also get
 * `setSolverGroups(physics.groups(G.CHARACTER, 0))` so they exchange events but no forces (§13.7).
 * @typedef {{STATIC: number, VEHICLE: number, CHARACTER: number, PROP: number, DEBRIS: number, SENSOR: number, WHEEL: number}} GroupMasks
 */
export const MASK = Object.freeze({
  STATIC: G.VEHICLE | G.CHARACTER | G.PROP | G.DEBRIS | G.WHEEL,
  VEHICLE: G.STATIC | G.VEHICLE | G.CHARACTER | G.PROP | G.DEBRIS | G.SENSOR | G.WHEEL,
  CHARACTER: G.STATIC | G.VEHICLE | G.CHARACTER | G.PROP | G.SENSOR,
  PROP: G.STATIC | G.VEHICLE | G.CHARACTER | G.PROP | G.DEBRIS | G.WHEEL,
  DEBRIS: G.STATIC | G.VEHICLE | G.PROP,
  SENSOR: G.VEHICLE | G.CHARACTER,
  WHEEL: G.STATIC | G.VEHICLE | G.PROP,
});

/**
 * Pack Rapier interaction groups: `member` = the groups a collider belongs to, `filter` = the
 * groups it interacts with. Two colliders interact when each one's membership intersects the
 * other's filter.
 * @param {number} member @param {number} filter @returns {number}
 */
export function groups(member, filter) {
  return (((member & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
}

/**
 * @typedef {Object} ColliderUserData
 * @property {'ground'|'building'|'prop'|'vehicle'|'character'|'water'|'trigger'} type
 * @property {any} [ref]        owning object (Vehicle, Character, prop instance ...)
 * @property {'asphalt'|'concrete'|'paver'|'sand'|'grass'|'dirt'|'metal'|'wood'|'water'} [surface]
 *
 * @typedef {Object} QueryOpts
 * @property {number} [groups]            group bits to hit, e.g. `G.STATIC | G.VEHICLE` (default: everything).
 *                                        A value already packed with `groups()` is also accepted.
 * @property {any} [excludeBody]          RAPIER.RigidBody to ignore
 * @property {any} [excludeCollider]      RAPIER.Collider to ignore
 * @property {boolean} [solid=true]       false: rays starting inside a shape hit its boundary
 * @property {boolean} [sensors=false]    include sensor colliders
 * @property {(collider: any, userData: ColliderUserData|undefined) => boolean} [filter]   return false to skip a collider
 *
 * @typedef {Object} QueryHit   REUSED between calls.
 * @property {any} collider             RAPIER.Collider
 * @property {number} toi               distance along `dir` (dir is normalised internally)
 * @property {{x:number,y:number,z:number}} point    world-space hit point
 * @property {{x:number,y:number,z:number}} normal   world-space surface normal at the hit
 * @property {ColliderUserData|undefined} userData
 *
 * @typedef {Object} StaticGroup   A batch of fixed colliders that is removed together (one per tile layer).
 * @property {(d: {x:number,y:number,z:number,hx:number,hy:number,hz:number,rotY?:number,quat?:{x:number,y:number,z:number,w:number},userData?:ColliderUserData,friction?:number,restitution?:number,groups?:number,sensor?:boolean}) => any} addBox
 *           Box centred at (x,y,z) with half extents. `rotY` is a heading (rad) or pass `quat`.
 * @property {(d: {x:number,y:number,z:number,radius:number,halfHeight:number,rotY?:number,quat?:{x:number,y:number,z:number,w:number},userData?:ColliderUserData,friction?:number,restitution?:number,groups?:number,sensor?:boolean}) => any} addCylinder
 *           Upright (Y axis) cylinder centred at (x,y,z).
 * @property {(vertices: Float32Array, indices: Uint32Array, userData?: ColliderUserData, opts?: {friction?:number, groups?:number}) => any} addTrimesh
 *           World-space triangle mesh (one-sided is fine; wind counter-clockwise seen from outside).
 * @property {(points: Float32Array, userData?: ColliderUserData, opts?: {friction?:number, groups?:number}) => any|null} addConvex
 *           Convex hull of world-space points (xyz triples). Returns null for degenerate input.
 * @property {(desc: any, userData?: ColliderUserData) => any} add    any RAPIER.ColliderDesc (world-space translation)
 * @property {number} count
 * @property {any} body                     the fixed RAPIER.RigidBody all colliders hang on
 * @property {() => void} dispose
 *
 * @typedef {Object} Physics
 * @property {any} world                                  RAPIER.World
 * @property {any} RAPIER
 * @property {GroupBits} G
 * @property {(member: number, filter: number) => number} groups
 * @property {GroupMasks} MASK                            collision matrix: the only filters game code uses (§13.7)
 * @property {{static: number, vehicle: number, character: number, prop: number, debris: number, sensor: number, wheel: number}} preset
 *           ready-made packed groups: `preset.vehicle === groups(G.VEHICLE, MASK.VEHICLE)` etc.
 * @property {() => void} step                            advance one fixed step (main.js only)
 * @property {() => void} refreshQueries                  make freshly added colliders visible to queries without advancing time
 * @property {number} alpha                               render interpolation factor 0..1 (set by main.js)
 * @property {number} steps                               fixed steps taken so far
 * @property {<T extends ColliderUserData>(collider: any, data: T) => T} setUserData
 * @property {(colliderOrHandle: any) => ColliderUserData|undefined} userData
 * @property {(body: any) => void} track                  keep previous/current poses of a body for render interpolation
 * @property {(body: any) => void} untrack
 * @property {(body: any) => void} resetInterpolation     call after teleporting a tracked body (no smear between the two places)
 * @property {(body: any, outPos: {x:number,y:number,z:number}, outQuat: {x:number,y:number,z:number,w:number}) => boolean} interpolated
 *           Pose to render this frame. Untracked bodies return their current pose (and false).
 * @property {(origin: {x:number,y:number,z:number}, dir: {x:number,y:number,z:number}, maxDist: number, opts?: QueryOpts) => QueryHit|null} raycast
 * @property {(origin: {x:number,y:number,z:number}, dir: {x:number,y:number,z:number}, radius: number, maxDist: number, opts?: QueryOpts) => QueryHit|null} sphereCast
 *           Sweep a sphere; `point` is the contact point on the hit collider, `toi` the distance travelled by the centre.
 * @property {(center: {x:number,y:number,z:number}, radius: number, groups: number|undefined, cb: (collider: any, userData: ColliderUserData|undefined) => boolean|void) => void} overlapSphere
 *           Calls cb for every collider touching the sphere; return false from cb to stop early.
 * @property {(fn: (e: {a: any, b: any, ua: ColliderUserData|undefined, ub: ColliderUserData|undefined, force: number, maxForce: number, dir: {x:number,y:number,z:number}, point?: {x:number,y:number,z:number}}) => void) => (() => void)} onContactForce
 *           After each step, for collider pairs where at least one has CONTACT_FORCE_EVENTS enabled and the
 *           total force exceeds its threshold. The event object is reused. Returns an unsubscribe function.
 * @property {(fn: (e: {a: any, b: any, ua: ColliderUserData|undefined, ub: ColliderUserData|undefined, started: boolean}) => void) => (() => void)} onCollision
 *           After each step, for pairs with COLLISION_EVENTS enabled (also fires for sensors).
 * @property {() => StaticGroup} staticGroup
 * @property {(body: any) => void} removeBody             also forgets tracking and user data of its colliders
 * @property {(collider: any) => void} removeCollider
 * @property {() => {vertices: Float32Array, colors: Float32Array}|null} debugLines
 * @property {{bodies: number, colliders: number, stepMs: number}} stats
 * @property {() => void} dispose
 */

/**
 * @param {any} RAPIER  the initialised Rapier module (`await RAPIER.init()` done by the caller)
 * @param {{onError?: (phase: string, err: any) => void}} [deps]
 * @returns {Physics}
 */
export function createPhysics(RAPIER, deps = {}) {
  const onError = deps.onError || ((phase, err) => console.error('[physics] ' + phase, err));
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  const eventQueue = new RAPIER.EventQueue(true);

  /** @type {Map<number, ColliderUserData>} */
  const userDataMap = new Map();
  /** @type {Map<number, any>} tracked bodies by handle */
  const tracked = new Map();
  /** @type {any[]} */
  const trackedList = [];

  const ALL_GROUPS = groups(G.ALL, G.ALL);
  const preset = Object.freeze({
    static: groups(G.STATIC, MASK.STATIC),
    vehicle: groups(G.VEHICLE, MASK.VEHICLE),
    character: groups(G.CHARACTER, MASK.CHARACTER),
    prop: groups(G.PROP, MASK.PROP),
    debris: groups(G.DEBRIS, MASK.DEBRIS),
    sensor: groups(G.SENSOR, MASK.SENSOR),
    wheel: groups(G.WHEEL, MASK.WHEEL),
  });

  // ---- scratch objects (no per-call allocation on the JS side) ----
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  const ball = new RAPIER.Ball(0.5);
  const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
  const vA = { x: 0, y: 0, z: 0 };
  const vB = { x: 0, y: 0, z: 0 };
  const tPos = { x: 0, y: 0, z: 0 };
  const tRot = { x: 0, y: 0, z: 0, w: 1 };
  /** @type {QueryHit} */
  const rayHit = { collider: null, toi: 0, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, userData: undefined };
  /** @type {QueryHit} */
  const sweepHit = { collider: null, toi: 0, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, userData: undefined };

  const stats = { bodies: 0, colliders: 0, stepMs: 0 };
  let steps = 0;

  function queryGroups(g) {
    if (g === undefined || g === null) return ALL_GROUPS;
    return g > 0xffff ? g >>> 0 : groups(G.ALL, g);
  }

  let userFilter = null;
  const predicate = (collider) => userFilter(collider, userDataMap.get(collider.handle));

  // ---- events ----
  /** @type {Array<Function>} */
  const forceListeners = [];
  /** @type {Array<Function>} */
  const collisionListeners = [];
  const collBuf = new Float64Array(MAX_EVENTS * 3);
  let collCount = 0;
  const forceBuf = new Float64Array(MAX_EVENTS * 7);
  let forceCount = 0;
  const forceEvent = { a: null, b: null, ua: undefined, ub: undefined, force: 0, maxForce: 0, dir: { x: 0, y: 0, z: 0 }, point: /** @type {any} */ (undefined) };
  const forcePoint = { x: 0, y: 0, z: 0 };
  const collisionEvent = { a: null, b: null, ua: undefined, ub: undefined, started: false };
  let manifoldPointFound = false;

  const onRawCollision = (h1, h2, started) => {
    if (collCount >= MAX_EVENTS) return;
    const o = collCount * 3;
    collBuf[o] = h1;
    collBuf[o + 1] = h2;
    collBuf[o + 2] = started ? 1 : 0;
    collCount++;
  };
  const onRawForce = (e) => {
    if (forceCount >= MAX_EVENTS) return;
    const o = forceCount * 7;
    forceBuf[o] = e.collider1();
    forceBuf[o + 1] = e.collider2();
    forceBuf[o + 2] = e.totalForceMagnitude();
    forceBuf[o + 3] = e.maxForceMagnitude();
    const d = e.maxForceDirection(vA);
    forceBuf[o + 4] = d.x;
    forceBuf[o + 5] = d.y;
    forceBuf[o + 6] = d.z;
    forceCount++;
  };
  const onManifold = (manifold) => {
    if (manifoldPointFound || manifold.numSolverContacts() === 0) return;
    const p = manifold.solverContactPoint(0);
    if (p) {
      forcePoint.x = p.x;
      forcePoint.y = p.y;
      forcePoint.z = p.z;
      manifoldPointFound = true;
    }
  };

  function dispatchEvents() {
    // Buffered first, delivered after: listeners may add/remove bodies freely.
    if (collCount > 0 && collisionListeners.length > 0) {
      for (let i = 0; i < collCount; i++) {
        const o = i * 3;
        const a = world.colliders.get(collBuf[o]);
        const b = world.colliders.get(collBuf[o + 1]);
        if (!a || !b) continue;
        collisionEvent.a = a;
        collisionEvent.b = b;
        collisionEvent.ua = userDataMap.get(a.handle);
        collisionEvent.ub = userDataMap.get(b.handle);
        collisionEvent.started = collBuf[o + 2] === 1;
        for (let k = 0; k < collisionListeners.length; k++) {
          try {
            collisionListeners[k](collisionEvent);
          } catch (err) {
            onError('onCollision', err);
          }
        }
      }
    }
    collCount = 0;
    if (forceCount > 0 && forceListeners.length > 0) {
      for (let i = 0; i < forceCount; i++) {
        const o = i * 7;
        const a = world.colliders.get(forceBuf[o]);
        const b = world.colliders.get(forceBuf[o + 1]);
        if (!a || !b) continue;
        forceEvent.a = a;
        forceEvent.b = b;
        forceEvent.ua = userDataMap.get(a.handle);
        forceEvent.ub = userDataMap.get(b.handle);
        forceEvent.force = forceBuf[o + 2];
        forceEvent.maxForce = forceBuf[o + 3];
        forceEvent.dir.x = forceBuf[o + 4];
        forceEvent.dir.y = forceBuf[o + 5];
        forceEvent.dir.z = forceBuf[o + 6];
        manifoldPointFound = false;
        try {
          world.contactPair(a, b, onManifold);
        } catch (err) { /* the pair may already be gone */ }
        forceEvent.point = manifoldPointFound ? forcePoint : undefined;
        for (let k = 0; k < forceListeners.length; k++) {
          try {
            forceListeners[k](forceEvent);
          } catch (err) {
            onError('onContactForce', err);
          }
        }
      }
    }
    forceCount = 0;
  }

  function subscribe(list, fn) {
    if (typeof fn !== 'function') throw new TypeError('physics: listener must be a function');
    list.push(fn);
    return () => {
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  }

  // ---- tracking ----
  function capture(rec) {
    const t = rec.body.translation(tPos);
    const r = rec.body.rotation(tRot);
    rec.cx = t.x; rec.cy = t.y; rec.cz = t.z;
    rec.qx = r.x; rec.qy = r.y; rec.qz = r.z; rec.qw = r.w;
  }

  function untrack(body) {
    const rec = tracked.get(body.handle);
    if (!rec) return;
    tracked.delete(body.handle);
    const i = trackedList.indexOf(rec);
    if (i >= 0) {
      trackedList[i] = trackedList[trackedList.length - 1];
      trackedList.pop();
    }
  }

  function forgetCollider(collider) {
    userDataMap.delete(collider.handle);
  }

  function applyCommon(desc, d, defaultGroups) {
    desc.setFriction(d.friction === undefined ? DEFAULT_STATIC_FRICTION : d.friction);
    desc.setRestitution(d.restitution === undefined ? 0 : d.restitution);
    desc.setCollisionGroups(d.groups === undefined ? defaultGroups : d.groups);
    if (d.sensor) desc.setSensor(true);
    if (d.quat) desc.setRotation(d.quat);
    else if (d.rotY) desc.setRotation({ x: 0, y: Math.sin(d.rotY * 0.5), z: 0, w: Math.cos(d.rotY * 0.5) });
    return desc;
  }

  /** @type {Physics} */
  const api = {
    world,
    RAPIER,
    G,
    MASK,
    groups,
    preset,
    stats,
    alpha: 1,
    get steps() {
      return steps;
    },

    step() {
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
      for (let i = 0; i < trackedList.length; i++) {
        const r = trackedList[i];
        r.px = r.cx; r.py = r.cy; r.pz = r.cz;
        r.pqx = r.qx; r.pqy = r.qy; r.pqz = r.qz; r.pqw = r.qw;
      }
      world.step(eventQueue);
      steps++;
      for (let i = 0; i < trackedList.length; i++) {
        const r = trackedList[i];
        if (!r.body.isValid()) continue;
        capture(r);
        const dx = r.cx - r.px, dy = r.cy - r.py, dz = r.cz - r.pz;
        if (r.fresh || dx * dx + dy * dy + dz * dz > TELEPORT_DIST2) {
          r.px = r.cx; r.py = r.cy; r.pz = r.cz;
          r.pqx = r.qx; r.pqy = r.qy; r.pqz = r.qz; r.pqw = r.qw;
          r.fresh = false;
        }
      }
      eventQueue.drainCollisionEvents(onRawCollision);
      eventQueue.drainContactForceEvents(onRawForce);
      dispatchEvents();
      stats.bodies = world.bodies.len();
      stats.colliders = world.colliders.len();
      if (t0) stats.stepMs += ((performance.now() - t0) - stats.stepMs) * 0.1;
    },

    refreshQueries() {
      // A zero-length step rebuilds the broad phase without moving anything (verified: positions
      // and velocities are untouched, no events are produced because no queue is passed).
      const dt = world.timestep;
      world.timestep = 0;
      try {
        world.step();
      } finally {
        world.timestep = dt;
      }
    },

    setUserData(collider, data) {
      userDataMap.set(collider.handle, data);
      return data;
    },
    userData(c) {
      if (c === null || c === undefined) return undefined;
      return userDataMap.get(typeof c === 'number' ? c : c.handle);
    },

    track(body) {
      if (tracked.has(body.handle)) return;
      const rec = { body, px: 0, py: 0, pz: 0, pqx: 0, pqy: 0, pqz: 0, pqw: 1, cx: 0, cy: 0, cz: 0, qx: 0, qy: 0, qz: 0, qw: 1, fresh: true };
      capture(rec);
      rec.px = rec.cx; rec.py = rec.cy; rec.pz = rec.cz;
      rec.pqx = rec.qx; rec.pqy = rec.qy; rec.pqz = rec.qz; rec.pqw = rec.qw;
      tracked.set(body.handle, rec);
      trackedList.push(rec);
    },
    untrack,
    resetInterpolation(body) {
      const rec = tracked.get(body.handle);
      if (!rec) return;
      capture(rec);
      rec.px = rec.cx; rec.py = rec.cy; rec.pz = rec.cz;
      rec.pqx = rec.qx; rec.pqy = rec.qy; rec.pqz = rec.qz; rec.pqw = rec.qw;
      rec.fresh = true;
    },
    interpolated(body, outPos, outQuat) {
      const rec = tracked.get(body.handle);
      if (!rec) {
        const t = body.translation(tPos);
        outPos.x = t.x; outPos.y = t.y; outPos.z = t.z;
        if (outQuat) {
          const r = body.rotation(tRot);
          outQuat.x = r.x; outQuat.y = r.y; outQuat.z = r.z; outQuat.w = r.w;
        }
        return false;
      }
      const a = api.alpha;
      outPos.x = rec.px + (rec.cx - rec.px) * a;
      outPos.y = rec.py + (rec.cy - rec.py) * a;
      outPos.z = rec.pz + (rec.cz - rec.pz) * a;
      if (outQuat) {
        // nlerp along the short arc is plenty between two 1/60 s poses
        let bx = rec.qx, by = rec.qy, bz = rec.qz, bw = rec.qw;
        if (rec.pqx * bx + rec.pqy * by + rec.pqz * bz + rec.pqw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
        const x = rec.pqx + (bx - rec.pqx) * a;
        const y = rec.pqy + (by - rec.pqy) * a;
        const z = rec.pqz + (bz - rec.pqz) * a;
        const w = rec.pqw + (bw - rec.pqw) * a;
        const inv = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
        outQuat.x = x * inv; outQuat.y = y * inv; outQuat.z = z * inv; outQuat.w = w * inv;
      }
      return true;
    },

    raycast(origin, dir, maxDist, opts) {
      const len = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
      if (!(len > 0) || !(maxDist > 0)) return null;
      const inv = 1 / len;
      ray.origin.x = origin.x; ray.origin.y = origin.y; ray.origin.z = origin.z;
      ray.dir.x = dir.x * inv; ray.dir.y = dir.y * inv; ray.dir.z = dir.z * inv;
      let flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
      let g = ALL_GROUPS, exC, exB, solid = true, pred;
      if (opts) {
        if (opts.sensors) flags = undefined;
        g = queryGroups(opts.groups);
        exC = opts.excludeCollider || undefined;
        exB = opts.excludeBody || undefined;
        if (opts.solid === false) solid = false;
        if (opts.filter) {
          userFilter = opts.filter;
          pred = predicate;
        }
      }
      const hit = world.castRayAndGetNormal(ray, maxDist, solid, flags, g, exC, exB, pred);
      userFilter = null;
      if (!hit) return null;
      const t = hit.timeOfImpact;
      rayHit.collider = hit.collider;
      rayHit.toi = t;
      rayHit.point.x = origin.x + ray.dir.x * t;
      rayHit.point.y = origin.y + ray.dir.y * t;
      rayHit.point.z = origin.z + ray.dir.z * t;
      rayHit.normal.x = hit.normal.x; rayHit.normal.y = hit.normal.y; rayHit.normal.z = hit.normal.z;
      rayHit.userData = userDataMap.get(hit.collider.handle);
      return rayHit;
    },

    sphereCast(origin, dir, radius, maxDist, opts) {
      const len = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
      if (!(len > 0) || !(maxDist > 0)) return null;
      const inv = 1 / len;
      vA.x = origin.x; vA.y = origin.y; vA.z = origin.z;
      vB.x = dir.x * inv; vB.y = dir.y * inv; vB.z = dir.z * inv;
      ball.radius = radius;
      let flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
      let g = ALL_GROUPS, exC, exB, pred;
      if (opts) {
        if (opts.sensors) flags = undefined;
        g = queryGroups(opts.groups);
        exC = opts.excludeCollider || undefined;
        exB = opts.excludeBody || undefined;
        if (opts.filter) {
          userFilter = opts.filter;
          pred = predicate;
        }
      }
      const hit = world.castShape(vA, IDENTITY, vB, ball, 0, maxDist, true, flags, g, exC, exB, pred);
      userFilter = null;
      if (!hit) return null;
      sweepHit.collider = hit.collider;
      sweepHit.toi = hit.time_of_impact;
      sweepHit.point.x = hit.witness1.x; sweepHit.point.y = hit.witness1.y; sweepHit.point.z = hit.witness1.z;
      sweepHit.normal.x = hit.normal1.x; sweepHit.normal.y = hit.normal1.y; sweepHit.normal.z = hit.normal1.z;
      sweepHit.userData = userDataMap.get(hit.collider.handle);
      return sweepHit;
    },

    overlapSphere(center, radius, g, cb) {
      vA.x = center.x; vA.y = center.y; vA.z = center.z;
      ball.radius = radius;
      world.intersectionsWithShape(vA, IDENTITY, ball, (collider) => cb(collider, userDataMap.get(collider.handle)) !== false, undefined, queryGroups(g));
    },

    onContactForce(fn) {
      return subscribe(forceListeners, fn);
    },
    onCollision(fn) {
      return subscribe(collisionListeners, fn);
    },

    staticGroup() {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      let count = 0;
      let disposed = false;
      function finish(desc, userData) {
        if (disposed) throw new Error('physics.staticGroup: used after dispose');
        const collider = world.createCollider(desc, body);
        if (userData) userDataMap.set(collider.handle, userData);
        count++;
        return collider;
      }
      return {
        body,
        get count() {
          return count;
        },
        addBox(d) {
          const desc = RAPIER.ColliderDesc.cuboid(d.hx, d.hy, d.hz).setTranslation(d.x, d.y, d.z);
          return finish(applyCommon(desc, d, preset.static), d.userData);
        },
        addCylinder(d) {
          const desc = RAPIER.ColliderDesc.cylinder(d.halfHeight, d.radius).setTranslation(d.x, d.y, d.z);
          return finish(applyCommon(desc, d, preset.static), d.userData);
        },
        addTrimesh(vertices, indices, userData, opts = {}) {
          const desc = RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
          return finish(applyCommon(desc, opts, preset.static), userData);
        },
        addConvex(points, userData, opts = {}) {
          const desc = RAPIER.ColliderDesc.convexHull(points instanceof Float32Array ? points : new Float32Array(points));
          if (!desc) return null;
          return finish(applyCommon(desc, opts, preset.static), userData);
        },
        add(desc, userData) {
          return finish(desc, userData);
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          const n = body.numColliders();
          for (let i = 0; i < n; i++) forgetCollider(body.collider(i));
          world.removeRigidBody(body);
          count = 0;
        },
      };
    },

    removeBody(body) {
      if (!body || !body.isValid()) return;
      untrack(body);
      const n = body.numColliders();
      for (let i = 0; i < n; i++) forgetCollider(body.collider(i));
      world.removeRigidBody(body);
    },
    removeCollider(collider) {
      if (!collider || !collider.isValid()) return;
      forgetCollider(collider);
      world.removeCollider(collider, true);
    },

    debugLines() {
      try {
        const buf = world.debugRender();
        return buf ? { vertices: buf.vertices, colors: buf.colors } : null;
      } catch (err) {
        return null;
      }
    },

    dispose() {
      forceListeners.length = 0;
      collisionListeners.length = 0;
      userDataMap.clear();
      tracked.clear();
      trackedList.length = 0;
      try {
        eventQueue.free();
        world.free();
      } catch (err) { /* already freed */ }
    },
  };
  return api;
}

export default createPhysics;
