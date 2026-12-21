// 별포 BYEOLPO — core/automation.js
// `window.__bp` (browser) / `ctx.bp` (headless): the debug + automation surface that tools and
// tests drive (GAME_PROMPT §7.2, §13.4). It only delegates: when the system or method a call
// needs does not exist (yet), the call warns once and does nothing — a half-built game must
// still be scriptable.
//
//   await __bp.ready
//   __bp.setManual(true)
//   await __bp.teleport(40, -20)
//   __bp.input({ moveY: 1 }, 2); await __bp.step(2)
//   __bp.state().player

const TELEPORT_TIMEOUT_SEC = 60;
/** default spawn distance in front of the player for spawnVehicle (m) */
const SPAWN_AHEAD = 6;
const NEAREST_VEHICLE_DIST = 50;
const MS_TO_KMH = 3.6;

/**
 * @typedef {Object} Bp
 * @property {any} ctx
 * @property {Promise<void>} ready                       boot finished (mode is 'menu' or 'playing')
 * @property {import('./context.js').ErrorRecord[]} errors
 * @property {import('./context.js').FallbackRecord[]} fallbacks
 * @property {() => any} state                           JSON-serialisable snapshot (see below)
 * @property {(seconds: number, opts?: {render?: boolean}) => Promise<void>} step
 * @property {(n?: number) => Promise<void>} render
 * @property {(on: boolean) => void} setManual
 * @property {boolean} manual
 * @property {(x: number, z: number, heading?: number, y?: number) => Promise<void>} teleport
 * @property {(hours: number) => void} setTime
 * @property {(type: string, instant?: boolean) => void} setWeather
 * @property {(tier: string) => void} setQuality
 * @property {(blueprintId: string, at?: {x: number, z: number, heading?: number}) => number} spawnVehicle   vehicle id, −1 when it cannot be spawned
 * @property {(id?: number) => boolean} enterVehicle
 * @property {() => boolean} exitVehicle
 * @property {(actions: Record<string, number|boolean>|null, seconds?: number) => void} input
 *           Hold virtual inputs. `seconds` > 0 releases them after that much simulated time; 0 keeps
 *           them until changed; `null` releases everything. `lookX` / `lookY` are view rates in rad/s.
 * @property {(pose: {mode?: string, yaw?: number, pitch?: number, distance?: number, position?: any, lookAt?: any, fov?: number}|null) => void} camera
 * @property {(what: {money?: number, weapon?: string, ammo?: number, wanted?: number, health?: number}) => void} give
 * @property {(id: string) => any} startMission
 * @property {(cond: (() => any)|Promise<any>, maxSec?: number) => Promise<any>} stepUntil   extension: step until true
 * @property {() => Record<string, {source: string, reason: string|null, path: string}>} systems   extension: what runs for each system
 */

/** `[x, y, z]` or `{x, y, z}` → `{x, y, z}` */
function vec(v) {
  if (Array.isArray(v)) return { x: +v[0] || 0, y: +v[1] || 0, z: +v[2] || 0 };
  return { x: +v.x || 0, y: +v.y || 0, z: +v.z || 0 };
}

const round = (v, digits = 3) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

/**
 * @param {any} ctx
 * @param {import('../main.js').Main} main
 * @returns {Bp}
 */
export function createBp(ctx, main) {
  const warned = new Set();
  const warnOnce = (key, msg) => {
    if (warned.has(key)) return;
    warned.add(key);
    ctx.debug.warn('bp', msg);
  };
  /** `ctx.sys[sys][method]` bound, or null (+ one warning) when it is not there. */
  const need = (sys, method, what) => {
    const s = ctx.sys[sys];
    if (s && typeof s[method] === 'function') return s[method].bind(s);
    warnOnce(sys + '.' + method, '__bp.' + what + ': system "' + sys + '" has no ' + method + '() — ignored');
    return null;
  };

  // ---- held virtual input -------------------------------------------------------------------
  /** @type {Map<string, number>} action → sim time at which it is released */
  const releases = new Map();
  const lookRate = { x: 0, y: 0, until: Infinity };
  main.preTick = (realDt) => {
    if (releases.size > 0) {
      for (const [name, at] of releases) {
        if (ctx.time.sim + 1e-9 < at) continue;
        ctx.input.setVirtual(name, 0);
        releases.delete(name);
      }
    }
    if (lookRate.x !== 0 || lookRate.y !== 0) {
      if (ctx.time.sim + 1e-9 >= lookRate.until) lookRate.x = lookRate.y = 0;
      else ctx.input.addLook(lookRate.x * realDt, lookRate.y * realDt, true);
    }
  };

  const playerPos = () => {
    const p = ctx.sys.player;
    return p && p.position && Number.isFinite(p.position.x) ? p.position : null;
  };

  /** @type {Bp} */
  const bp = {
    ctx,
    ready: Promise.resolve(),
    errors: ctx.errors,
    fallbacks: ctx.fallbacks,

    /**
     * { mode, frame, simTime, fps, quality,
     *   player: {x, y, z, heading, health, armor, inVehicle, vehicleId, speedKmh} | null,
     *   env: {hours, weather, night} | null, wanted, money, mission,
     *   counts: {vehicles, characters, tilesBuilt, tilesPending},
     *   render: {drawCalls, triangles, renderScale, programs},
     *   errors, fallbacks }          (the last two are counts; the lists are __bp.errors / __bp.fallbacks)
     */
    state() {
      const s = ctx.sys;
      const out = {
        mode: ctx.mode,
        frame: ctx.time.frame,
        simTime: round(ctx.time.sim, 4),
        fps: 0,
        quality: ctx.quality.tier,
        player: null,
        env: null,
        wanted: 0,
        money: 0,
        mission: null,
        counts: { vehicles: 0, characters: 0, tilesBuilt: 0, tilesPending: 0 },
        render: { drawCalls: 0, triangles: 0, renderScale: 0, programs: 0 },
        errors: ctx.errors.length + ctx.errorsDropped,
        fallbacks: ctx.fallbacks.length,
      };
      // Each block reads another system: one broken getter must not take the snapshot down.
      const safe = (fn) => {
        try {
          fn();
        } catch (err) {
          warnOnce('state:' + String(err && err.message), '__bp.state: ' + String(err && err.message));
        }
      };
      safe(() => {
        const g = s.gfx && s.gfx.stats;
        // the loop's own measurement first: gfx only sees the frames it is asked to draw
        out.fps = round(main.perf.fps || (g && g.fps), 1) || 0;
        if (g) out.render = { drawCalls: g.drawCalls || 0, triangles: g.triangles || 0, renderScale: round(g.renderScale, 3) || 0, programs: g.programs || 0 };
      });
      safe(() => {
        const p = s.player;
        const pos = playerPos();
        if (!pos) return;
        const c = p.character || null;
        const v = p.vehicle || null;
        const vel = p.velocity;
        const speed = v && v.state && Number.isFinite(v.state.speedKmh) ? v.state.speedKmh
          : vel && Number.isFinite(vel.x) ? Math.hypot(vel.x, vel.y || 0, vel.z) * MS_TO_KMH : 0;
        out.player = {
          x: round(pos.x), y: round(pos.y), z: round(pos.z),
          heading: round(p.heading || 0, 4),
          health: c && Number.isFinite(c.health) ? round(c.health, 1) : null,
          armor: c && Number.isFinite(c.armor) ? round(c.armor, 1) : null,
          inVehicle: !!p.inVehicle,
          vehicleId: v && v.id !== undefined ? v.id : null,
          speedKmh: round(speed, 2),
        };
      });
      safe(() => {
        const e = s.env;
        if (!e || !e.time) return;
        out.env = { hours: round(e.time.hours, 4), weather: e.weather ? e.weather.type : null, night: round(e.night || 0, 3) };
      });
      safe(() => {
        const w = s.police && s.police.wanted;
        out.wanted = w && Number.isFinite(w.level) ? w.level : 0;
        out.money = s.economy && Number.isFinite(s.economy.money) ? s.economy.money : 0;
        const m = s.missions && s.missions.active;
        out.mission = m ? (typeof m === 'string' ? m : m.id === undefined ? null : m.id) : null;
      });
      safe(() => {
        const list = (x) => (x && x.list ? (Array.isArray(x.list) ? x.list.length : x.list.size || 0) : 0);
        out.counts.vehicles = list(s.vehicles);
        out.counts.characters = list(s.characters);
        if (s.world && s.world.stats) {
          out.counts.tilesBuilt = s.world.stats.built;
          out.counts.tilesPending = s.world.stats.pending;
        }
      });
      return out;
    },

    step: (seconds, opts) => main.step(seconds, opts),
    render: (n) => main.render(n),
    stepUntil: (cond, maxSec) => main.stepUntil(cond, maxSec),
    setManual(on) {
      main.setManual(on);
    },
    get manual() {
      return main.manual;
    },
    systems() {
      return JSON.parse(JSON.stringify(ctx.sysInfo));
    },

    async teleport(x, z, heading = 0, y) {
      const world = ctx.sys.world;
      const pos = { x: +x || 0, y: 0, z: +z || 0 };
      pos.y = y === undefined || y === null ? world.heightAt(pos.x, pos.z) : +y;
      const tp = need('player', 'teleport', 'teleport');
      // The player goes first: characters / vehicles keep a body still while there are no
      // colliders under it (world.collidersReadyAt), and the camera brings the focus along.
      if (tp) tp(pos, heading);
      world.setFocus(pos);
      const radius = ctx.config.world.teleportRadius;
      /** @type {any} */
      let arrived;
      const waiting = new Promise((resolve) => {
        arrived = resolve;
      });
      // isReady() first: it is what makes the tile manager look at the new focus when no frame
      // is running (manual mode, Node)
      const check = () => {
        if (world.isReady(radius) && world.collidersReadyAt(pos.x, pos.z)) arrived();
      };
      check();
      try {
        await main.pumpUntil(waiting, { timeoutSec: TELEPORT_TIMEOUT_SEC, onPump: check });
      } catch (err) {
        ctx.reportError('bp', 'teleport', err);
      }
    },

    setTime(hours) {
      const f = need('env', 'setTime', 'setTime');
      if (f) f(Number(hours));
    },
    setWeather(type, instant = true) {
      const f = need('env', 'setWeather', 'setWeather');
      if (f) instant ? f(type, 0) : f(type);
    },
    setQuality(tier) {
      ctx.setQuality(tier);
    },

    spawnVehicle(blueprintId, at) {
      const spawn = need('vehicles', 'spawn', 'spawnVehicle');
      if (!spawn) return -1;
      let x;
      let z;
      let heading;
      if (at && Number.isFinite(at.x) && Number.isFinite(at.z)) {
        x = at.x;
        z = at.z;
        heading = at.heading || 0;
      } else {
        const p = playerPos() || ctx.sys.world.focus;
        heading = (ctx.sys.player && ctx.sys.player.heading) || 0;
        x = p.x + Math.sin(heading) * SPAWN_AHEAD;
        z = p.z + Math.cos(heading) * SPAWN_AHEAD;
      }
      const y = ctx.sys.world.heightAt(x, z, at && Number.isFinite(at.y) ? at.y : undefined);
      const v = spawn(blueprintId, { position: new ctx.THREE.Vector3(x, y, z), heading });
      return v && v.id !== undefined ? v.id : -1;
    },
    enterVehicle(id) {
      const warp = need('player', 'warpIntoVehicle', 'enterVehicle');
      if (!warp) return false;
      const vs = ctx.sys.vehicles;
      let v = null;
      if (id !== undefined && id !== null) {
        const byId = need('vehicles', 'byId', 'enterVehicle');
        v = byId ? byId(id) : null;
      } else if (vs && typeof vs.nearest === 'function') {
        v = vs.nearest(playerPos() || ctx.sys.world.focus, NEAREST_VEHICLE_DIST);
      }
      if (!v) {
        warnOnce('enterVehicle:none', '__bp.enterVehicle: no such vehicle');
        return false;
      }
      warp(v, 0);
      return true;
    },
    exitVehicle() {
      const leave = need('player', 'leaveVehicle', 'exitVehicle');
      if (!leave) return false;
      leave(true);
      return true;
    },

    input(actions, seconds = 0) {
      if (actions === null || actions === undefined) {
        ctx.input.clearVirtual();
        releases.clear();
        lookRate.x = lookRate.y = 0;
        return;
      }
      const until = seconds > 0 ? ctx.time.sim + seconds : Infinity;
      for (const name of Object.keys(actions)) {
        const raw = actions[name];
        const v = raw === true ? 1 : raw === false ? 0 : Number(raw) || 0;
        if (name === 'lookX' || name === 'lookY') {
          lookRate[name === 'lookX' ? 'x' : 'y'] = v;
          lookRate.until = until;
        }
        ctx.input.setVirtual(name, v);
        if (seconds > 0 && v !== 0) releases.set(name, until);
        else releases.delete(name);
      }
    },

    camera(pose) {
      const cam = ctx.sys.camera;
      if (cam && typeof cam.override === 'function') {
        cam.override(pose || null);
        return;
      }
      // No camera system: drive the render camera directly so that a bare gfx can be looked through.
      const c = ctx.camera;
      if (!c || !pose) return;
      if (pose.position) c.position.copy(vec(pose.position));
      if (pose.lookAt) c.lookAt(vec(pose.lookAt).x, vec(pose.lookAt).y, vec(pose.lookAt).z);
      else if (Number.isFinite(pose.yaw) || Number.isFinite(pose.pitch)) {
        // heading convention: yaw θ looks along (sin θ, 0, cos θ); pitch + = up
        const yaw = pose.yaw || 0;
        const pitch = pose.pitch || 0;
        c.lookAt(c.position.x + Math.sin(yaw) * Math.cos(pitch), c.position.y + Math.sin(pitch), c.position.z + Math.cos(yaw) * Math.cos(pitch));
      }
      if (Number.isFinite(pose.fov) && c.isPerspectiveCamera) {
        c.fov = pose.fov;
        c.updateProjectionMatrix();
      }
      c.updateMatrixWorld(true);
      warnOnce('camera:direct', '__bp.camera: no camera system — the render camera is set directly (mode / distance ignored)');
    },

    give(what) {
      if (!what) return;
      const p = ctx.sys.player;
      const ch = (p && p.character) || null;
      if (Number.isFinite(what.money)) {
        const add = need('economy', 'add', 'give({money})');
        if (add) add(what.money, 'cheat');
      }
      if (what.weapon) {
        const give = need('weapons', 'give', 'give({weapon})');
        if (give && ch) {
          give(ch, what.weapon, Number.isFinite(what.ammo) ? what.ammo : undefined);
          if (typeof ctx.sys.weapons.equip === 'function') ctx.sys.weapons.equip(ch, what.weapon);
        } else if (give) warnOnce('give:nochar', '__bp.give({weapon}): player.character is missing — ignored');
      } else if (Number.isFinite(what.ammo)) {
        const w = ctx.sys.weapons;
        const cur = w && typeof w.current === 'function' && ch ? w.current(ch) : null;
        const give = cur ? need('weapons', 'give', 'give({ammo})') : null;
        if (give) give(ch, cur.id, what.ammo);
        else warnOnce('give:ammo', '__bp.give({ammo}): no current weapon — ignored');
      }
      if (Number.isFinite(what.wanted)) {
        const set = need('police', 'setWanted', 'give({wanted})');
        if (set) set(what.wanted);
      }
      if (Number.isFinite(what.health)) {
        if (ch && 'health' in ch) ch.health = what.health;
        else warnOnce('give:health', '__bp.give({health}): player.character is missing — ignored');
      }
    },

    startMission(id) {
      const start = need('missions', 'start', 'startMission');
      return start ? start(id) : null;
    },
  };
  return bp;
}

export default createBp;
