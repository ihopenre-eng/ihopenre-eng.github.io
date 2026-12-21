// 별포 BYEOLPO — vehicles/vehicles.js (WP-F2, 1차판)
// 차량 역학: Rapier 레이캐스트 차량(서스펜션·타이어 마찰·조향) + 블루프린트 성능값으로 튜닝한 구동력.
// 컨트롤 부호(§13.5): throttle ∈ [−1, 1](음수 = 후진 구동), brake ∈ [0, 1], steer +1 = 우회전.
// 로컬 전방 +Z, +X = 왼쪽이므로 우회전 = 바퀴 조향각 음수.

import * as THREE from 'three';

const SUSP_REST = 0.28;
const SUSP_STIFF = 32;
const SUSP_DAMP_C = 3.2, SUSP_DAMP_R = 4.4;
const FRICTION = 2.6;
const MAX_STEER = 0.6;                 // rad (저속)
const STEER_SPEED_FALLOFF = 0.055;     // 속도가 오를수록 조향 한계를 줄인다
const STEER_RATE = 3.2;                // rad/s
const BRAKE_FORCE = 0.55;              // × 질량(N) 비율
const HANDBRAKE_FORCE = 0.9;
const DRAG = 0.42;                     // 공기저항 계수(×v²)
const ROLL = 12;                       // 구름저항(N per 100 kg)

export default function create(ctx) {
  const { THREE: T } = ctx;
  const list = [];
  let nextId = 1;
  const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), fwd = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function spawn(id, opts = {}) {
    const RAPIER = ctx.RAPIER, phys = ctx.physics, world = phys.world;
    const art = ctx.sys.vehicleArt && typeof ctx.sys.vehicleArt.build === 'function' ? ctx.sys.vehicleArt.build(id, { color: opts.color }) : null;
    if (!art) return null;
    const bp = art.bp, d = bp.dims;
    const p = opts.position || new THREE.Vector3();
    const heading = opts.heading || 0;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, (p.y || 0) + 0.15, p.z)
      .setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) })
      .setLinearDamping(0.05).setAngularDamping(0.6).setCanSleep(true));
    // 차체 상자: 아래쪽에 치우쳐 무게중심을 낮춘다
    const hh = (d.height - d.groundClearance) * 0.32;
    const col = world.createCollider(RAPIER.ColliderDesc.cuboid(d.width / 2 - 0.05, hh, d.length / 2 - 0.05)
      .setTranslation(0, d.groundClearance + hh + 0.05, 0)
      .setMass(bp.mass).setFriction(0.4).setRestitution(0.1)
      .setCollisionGroups(phys.preset.vehicle)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS), body);
    const ctrl = world.createVehicleController(body);
    ctrl.setIndexUpAxis = 1;
    ctrl.setIndexForwardAxis = 2;
    const conY = d.wheelRadius + SUSP_REST * 0.6;
    const wheelsPos = [[d.track / 2, conY, d.wheelbase / 2], [-d.track / 2, conY, d.wheelbase / 2], [d.track / 2, conY, -d.wheelbase / 2], [-d.track / 2, conY, -d.wheelbase / 2]];
    for (let i = 0; i < 4; i++) {
      const w = wheelsPos[i];
      ctrl.addWheel({ x: w[0], y: w[1], z: w[2] }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, SUSP_REST, d.wheelRadius);
      ctrl.setWheelSuspensionStiffness(i, SUSP_STIFF);
      ctrl.setWheelSuspensionCompression(i, SUSP_DAMP_C);
      ctrl.setWheelSuspensionRelaxation(i, SUSP_DAMP_R);
      ctrl.setWheelMaxSuspensionForce(i, bp.mass * 40);
      ctrl.setWheelFrictionSlip(i, FRICTION * (i >= 2 ? 1.05 : 1));
    }
    phys.track(body);
    phys.setUserData(col, { type: 'vehicle', vehicleId: nextId });
    // 구동력: 0→accel.toKmh 를 accel.sec 에 내는 평균 가속도의 1.35배를 출발 토크로
    const a = (bp.perf.accel.toKmh / 3.6) / bp.perf.accel.sec;
    const engineForce = bp.mass * a * 1.35;
    const v = {
      id: nextId++, bp, body, collider: col, controller: ctrl, object3d: art.object3d, wheels: art.wheels,
      head: art.headlights, tail: art.taillights,
      owner: opts.owner ?? null, persistent: !!opts.persistent,
      controls: { throttle: 0, brake: 0, steer: 0, handbrake: false },
      state: { speed: 0, speedKmh: 0, gear: 0, steerAngle: 0, rpm: 0 },
      position: new THREE.Vector3(p.x, p.y || 0, p.z), quaternion: new THREE.Quaternion(), heading,
      engineForce, topSpeed: bp.perf.topSpeedKmh / 3.6, driver: null, lightsOn: false,
      seats: [new THREE.Vector3(d.track / 2 - 0.35, 0.5, 0.1)],
      doors: [new THREE.Vector3(d.width / 2 + 0.6, 0, 0.2)],
    };
    ctx.scene.add(art.object3d);
    list.push(v);
    return v;
  }

  function remove(v) {
    const i = list.indexOf(v);
    if (i < 0) return;
    list.splice(i, 1);
    ctx.scene.remove(v.object3d);
    ctx.physics.untrack(v.body);
    ctx.physics.world.removeVehicleController(v.controller);
    ctx.physics.world.removeRigidBody(v.body);
  }

  const vehicles = {
    name: 'vehicles',
    list,
    spawn,
    remove,
    byId: (id) => list.find((v) => v.id === id) || null,
    nearest(p, maxDist = 6) {
      let best = null, bd = maxDist * maxDist;
      for (const v of list) {
        const dx = v.position.x - p.x, dz = v.position.z - p.z, d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; best = v; }
      }
      return best;
    },

    async init() {
      ctx.save.registerProvider('vehicles', {
        serialize: () => {
          const v = list.find((x) => x.owner === 'player');
          return v ? { id: v.bp.id, x: v.position.x, z: v.position.z, heading: v.heading } : null;
        },
        deserialize(dta) {
          if (dta && dta.id) spawn(dta.id, { position: new THREE.Vector3(dta.x, 0, dta.z), heading: dta.heading, owner: 'player', persistent: true });
        },
      });
    },

    fixedUpdate(dt) {
      for (const v of list) {
        const c = v.controls, ctrl = v.controller, b = v.body;
        const speed = ctrl.currentVehicleSpeed();          // 전방 +, 후방 −(m/s)
        // 조향: 속도에 따라 한계를 줄이고, 목표각으로 일정 속도로 돌린다
        const lim = MAX_STEER / (1 + Math.abs(speed) * STEER_SPEED_FALLOFF);
        const target = -c.steer * lim;
        const cur = v.state.steerAngle;
        const step = STEER_RATE * dt;
        v.state.steerAngle = cur + Math.max(-step, Math.min(step, target - cur));
        ctrl.setWheelSteering(0, v.state.steerAngle);
        ctrl.setWheelSteering(1, v.state.steerAngle);
        // 구동: 최고속에 가까울수록 힘이 줄어든다
        const thr = c.throttle;
        const vmax = thr >= 0 ? v.topSpeed : 12;
        const fall = Math.max(0, 1 - Math.abs(speed) / vmax);
        let force = thr * v.engineForce * (0.25 + 0.75 * fall);
        const driven = v.bp.drive === 'FWD' ? [0, 1] : v.bp.drive === 'RWD' ? [2, 3] : [0, 1, 2, 3];
        for (let i = 0; i < 4; i++) ctrl.setWheelEngineForce(i, driven.includes(i) ? force / driven.length : 0);
        const brake = c.brake * BRAKE_FORCE * v.bp.mass * 9.81 / 4 * 0.02;
        const hb = c.handbrake ? HANDBRAKE_FORCE * v.bp.mass * 9.81 / 4 * 0.02 : 0;
        for (let i = 0; i < 4; i++) ctrl.setWheelBrake(i, brake + (i >= 2 ? hb : 0));
        ctrl.setWheelFrictionSlip(2, c.handbrake ? FRICTION * 0.45 : FRICTION * 1.05);
        ctrl.setWheelFrictionSlip(3, c.handbrake ? FRICTION * 0.45 : FRICTION * 1.05);
        // 공기·구름 저항
        if (Math.abs(speed) > 0.1) {
          const rot = b.rotation();
          fwd.set(0, 0, 1).applyQuaternion(quat.set(rot.x, rot.y, rot.z, rot.w));
          const drag = (DRAG * speed * Math.abs(speed) + ROLL * v.bp.mass / 100 * Math.sign(speed)) * dt;
          b.applyImpulse({ x: -fwd.x * drag, y: 0, z: -fwd.z * drag }, true);
        }
        if (thr !== 0 || c.steer !== 0) b.wakeUp();
        ctrl.updateVehicle(dt, undefined, ctx.physics.groups ? ctx.physics.groups(1 | 2 | 8, 0xffff) : undefined);
        v.state.speed = speed;
        v.state.speedKmh = Math.abs(speed) * 3.6;
        v.state.gear = speed < -0.3 ? -1 : speed < 0.3 && thr === 0 ? 0 : Math.min(5, 1 + Math.floor(Math.abs(speed) / 9));
        v.state.rpm = 900 + (Math.abs(speed) % 9) / 9 * 5200 * Math.min(1, Math.abs(thr) + 0.2);
      }
    },

    update() {
      for (const v of list) {
        ctx.physics.interpolated(v.body, pos, quat);
        v.object3d.position.copy(pos);
        v.object3d.quaternion.copy(quat);
        v.position.copy(pos);
        v.quaternion.copy(quat);
        fwd.set(0, 0, 1).applyQuaternion(quat);
        v.heading = Math.atan2(fwd.x, fwd.z);
        const ctrl = v.controller, d = v.bp.dims;
        for (let i = 0; i < 4; i++) {
          const w = v.wheels[i];
          const sl = ctrl.wheelSuspensionLength(i);
          w.position.y = (d.wheelRadius + SUSP_REST * 0.6) - (sl ?? SUSP_REST);
          w.rotation.y = i < 2 ? v.state.steerAngle : 0;
          const r = ctrl.wheelRotation(i);
          if (r !== null) w.children[0].rotation.x = r;
        }
        // 램프: 밤엔 전조등, 제동 시 미등 밝게
        const night = ctx.uniforms.uCityLights.value;
        v.head.emissiveIntensity = v.driver ? 0.2 + 30 * night : 0.2;
        v.tail.emissiveIntensity = (v.driver ? 0.6 + 6 * night : 0.3) + (v.controls.brake > 0.1 ? 14 : 0);
      }
    },

    lateUpdate() {
      // 운전 중인 차의 전조등 빛을 광원 풀에 제출(노면에 빛이 떨어지게)
      const env = ctx.sys.env;
      if (!env || !env.lights) return;
      const night = ctx.uniforms.uCityLights.value;
      if (night < 0.05) return;
      for (const v of list) {
        if (!v.driver) continue;
        fwd.set(0, 0, 1).applyQuaternion(v.quaternion);
        env.lights.submit({ type: 'point', position: { x: v.position.x + fwd.x * 6, y: 1.0, z: v.position.z + fwd.z * 6 }, color: 0xfff1dc, intensity: 40 * night, distance: 16, priority: 2 });
      }
    },
  };
  return vehicles;
}
