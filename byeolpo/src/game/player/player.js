// 별포 BYEOLPO — game/player/player.js (WP-I, 1차판)
// 플레이어: 카메라 기준 도보 이동·달리기·점프, F로 가까운 차 타기/내리기, 주행 입력 변환.
// 입력 소유(§13.9): move*, sprint, jump, interact, throttle, brake, steer, handbrake, headlights.
// 주행 변환(§13.5): 정지에 가까울 때 브레이크를 누르고 있으면 후진(음수 throttle).

import * as THREE from 'three';

const WALK = 1.9, RUN = 5.6;
const ENTER_DIST = 4.5;
const REVERSE_BELOW = 1.2;      // m/s

export default function create(ctx) {
  let ch = null;
  let vehicle = null;
  let control = true;
  const position = new THREE.Vector3();
  const interactables = new Set();
  let hintEl = null;

  function hint(text) {
    if (ctx.headless || typeof document === 'undefined') return;
    if (!hintEl) {
      hintEl = document.createElement('div');
      hintEl.style.cssText = 'position:fixed;left:50%;bottom:9%;transform:translateX(-50%);padding:7px 14px;border-radius:6px;'
        + 'background:rgba(11,18,32,.72);color:#f2f0ea;font:600 14px/1.3 system-ui,sans-serif;letter-spacing:.02em;'
        + 'pointer-events:none;z-index:12;transition:opacity .2s';
      (document.getElementById('ui-root') || document.body).appendChild(hintEl);
    }
    hintEl.textContent = text || '';
    hintEl.style.opacity = text ? '1' : '0';
  }

  function enter(v) {
    if (!v || !ch) return false;
    vehicle = v;
    v.driver = ch;
    ch.inVehicle = v;
    ch.setVisible(false);
    ctx.input.setContext('vehicle');
    v.body.wakeUp();
    ctx.events.emit('player:enterVehicle', { vehicle: v });
    if (v.owner == null) v.owner = 'player';
    return true;
  }
  function leave() {
    if (!vehicle || !ch) return false;
    const v = vehicle;
    v.controls.throttle = 0; v.controls.brake = 0.3; v.controls.steer = 0; v.controls.handbrake = true;
    v.driver = null;
    // 운전석 쪽(로컬 +X = 왼쪽)으로 내린다
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(v.quaternion);
    const out = v.position.clone().addScaledVector(side, v.bp.dims.width / 2 + 0.7);
    ch.inVehicle = null;
    ch.setVisible(true);
    ch.teleport(out.x, ctx.sys.world.heightAt(out.x, out.z), out.z, v.heading);
    vehicle = null;
    ctx.input.setContext('foot');
    ctx.events.emit('player:exitVehicle', { vehicle: v });
    return true;
  }

  const player = {
    name: 'player',
    position,
    get heading() { return vehicle ? vehicle.heading : ch ? ch.heading : 0; },
    get character() { return ch; },
    get vehicle() { return vehicle; },
    get inVehicle() { return !!vehicle; },
    aiming: false,
    interactable: null,
    get health() { return ch ? ch.health : 100; },

    start() {
      const chars = ctx.sys.characters;
      if (!chars || typeof chars.spawn !== 'function') return;
      const sp = (ctx.sys.city && ctx.sys.city.data && ctx.sys.city.data.spawn && ctx.sys.city.data.spawn.player) || { x: 0, z: 0, heading: 0 };
      ch = chars.spawn({ position: new THREE.Vector3(sp.x, 0, sp.z), heading: sp.heading || 0, kind: 'player', jacket: 0x1d3a6b, pants: 0x1b1d22 });
      position.copy(ch.position);
      // 시작 차량(flow 시스템이 없을 때만): 교차로 옆에 경차 한 대
      const vs = ctx.sys.vehicles;
      const sv = ctx.sys.city && ctx.sys.city.data && ctx.sys.city.data.spawn && ctx.sys.city.data.spawn.starterVehicle;
      if (vs && typeof vs.spawn === 'function' && (!ctx.sys.flow || ctx.sys.flow.isNull) && vs.list && vs.list.length === 0) {
        const p = sv || { x: sp.x + 4, z: sp.z + 5, heading: 0 };
        vs.spawn('bom', { position: new THREE.Vector3(p.x, 0, p.z), heading: p.heading || 0, owner: 'player', persistent: true });
      }
      ctx.input.setContext('foot');
    },

    fixedUpdate() {
      if (!ch) return;
      const inp = ctx.input;
      if (vehicle) {
        const c = vehicle.controls;
        if (!control) { c.throttle = 0; c.brake = 1; c.steer = 0; return; }
        const thr = inp.axis('throttle'), brk = inp.axis('brake');
        const spd = vehicle.state.speed;
        if (brk > 0.05 && spd < REVERSE_BELOW && thr < 0.05) { c.throttle = -brk; c.brake = 0; }
        else if (thr > 0.05 && spd < -REVERSE_BELOW) { c.throttle = 0; c.brake = thr; }
        else { c.throttle = thr; c.brake = brk; }
        c.steer = inp.axis('steer');
        c.handbrake = inp.down('handbrake');
        return;
      }
      if (!control) { ch.move(0, 0, 0); return; }
      // 카메라 기준 이동: 카메라 yaw 방향이 전진
      const yaw = ctx.sys.camera && Number.isFinite(ctx.sys.camera.yaw) ? ctx.sys.camera.yaw : ch.heading;
      const mx = inp.axis('moveX'), my = inp.axis('moveY');
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      // +X가 왼쪽이므로 오른쪽 벡터 = (−cos, 0, sin)
      const dx = fx * my - fz * mx, dz = fz * my + fx * mx;
      const mag = Math.min(1, Math.hypot(mx, my));
      ch.move(dx, dz, mag * (inp.down('sprint') ? RUN : WALK + (RUN - WALK) * 0.25));
      if (inp.pressed('jump')) ch.jump();
    },

    update() {
      if (!ch) return;
      if (vehicle) position.copy(vehicle.position);
      else position.copy(ch.position);
      // 상호작용: 탑승/하차
      const vs = ctx.sys.vehicles;
      let prompt = '';
      if (vehicle) {
        if (vehicle.state.speedKmh < 8) prompt = 'F  내리기';
        if (ctx.input.pressed('interact') && vehicle.state.speedKmh < 15) leave();
      } else if (vs && typeof vs.nearest === 'function') {
        const v = vs.nearest(position, ENTER_DIST);
        if (v) {
          prompt = 'F  타기';
          if (ctx.input.pressed('interact') && control) enter(v);
        }
      }
      player.interactable = prompt || null;
      hint(prompt);
    },

    teleport(x, z, heading = 0, y) {
      if (vehicle) leave();
      if (ch) ch.teleport(x, Number.isFinite(y) ? y : ctx.sys.world.heightAt(x, z), z, heading);
      position.set(x, 0, z);
      ctx.sys.world.setFocus(position);
      return ctx.sys.world.ready(72);
    },
    warpIntoVehicle(v) { return enter(v); },
    leaveVehicle() { return leave(); },
    setControl(on) { control = !!on; },
    addInteractable(def) { interactables.add(def); return () => interactables.delete(def); },
  };
  return player;
}
