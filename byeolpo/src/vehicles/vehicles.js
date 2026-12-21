// 별포 BYEOLPO — vehicles/vehicles.js (WP-F2, 1차판)
// 차량 역학: Rapier 레이캐스트 차량(서스펜션·타이어 마찰·조향) + 블루프린트 성능값으로 튜닝한 구동력.
// 컨트롤 부호(§13.5): throttle ∈ [−1, 1](음수 = 후진 구동), brake ∈ [0, 1], steer +1 = 우회전.
// 로컬 전방 +Z, +X = 왼쪽이므로 우회전 = 바퀴 조향각 음수.

import * as THREE from 'three';

const SUSP_REST = 0.28;
// 정지 상태 서스펜션 압축량(질량 정규화라 차종 무관 ≈ 0.072 m)을 연결점 높이에 더해, 정지 시 차체 원점이
// 지면(아트의 설계 높이)에 오게 한다 — 바퀴가 휠 아치 중심에 맞는다.
const REST_SAG = 0.04;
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
// 전조등 원뿔(env 스폿 풀). 세기는 칸델라 단위(물리 조명): 노면 10 m 지점 ≈ I·0.07/100
const HEAD_SPOT_I = 320;
const HEAD_SPOT_ANGLE = 0.40;          // 반각(rad)
const HEAD_SPOT_PENUMBRA = 0.7;
const HEAD_SPOT_RANGE = 45;
const HEAD_SPOT_PITCH = 0.08;          // 아래로 약 4.6° — 0.6 m 높이에서 빔 중심이 약 8 m 앞 노면에 닿는다
const HEAD_SPOT_COLOR = 0xfff4e6;

export default function create(ctx) {
  const { THREE: T } = ctx;
  const list = [];
  let nextId = 1;
  const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), fwd = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  // 전조등 요청: 프레임마다 새로 만들지 않는다. update 에서 제출 → 같은 프레임의 env.lateUpdate 가 읽고 비운다
  const headReq = [0, 1].map(() => ({ type: 'spot', position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 },
    angle: HEAD_SPOT_ANGLE, penumbra: HEAD_SPOT_PENUMBRA, color: HEAD_SPOT_COLOR, intensity: 0, distance: HEAD_SPOT_RANGE, priority: 3 }));
  const lp = new THREE.Vector3(), dir = new THREE.Vector3();
  /** 블루프린트 아트의 전조등 중심(로컬) → 좌·우 평균 두 점. 없으면 차 앞 범퍼 높이로 추정 */
  function headPoints(art, d) {
    const pts = art.lightPoints && art.lightPoints.head && art.lightPoints.head.length ? art.lightPoints.head : null;
    const L = new THREE.Vector3(), R = new THREE.Vector3();
    if (!pts) {
      L.set(d.width * 0.32, 0.72, d.length / 2);
      R.set(-d.width * 0.32, 0.72, d.length / 2);
      return [L, R];
    }
    let nl = 0, nr = 0;
    for (const p of pts) {
      if (p.x >= 0) { L.add(p); nl++; } else { R.add(p); nr++; }
    }
    if (!nl) L.copy(R).multiplyScalar(1 / Math.max(1, nr)).setX(0); else L.multiplyScalar(1 / nl);
    if (!nr) R.copy(L).setX(-L.x); else R.multiplyScalar(1 / nr);
    // 렌즈 바로 앞에서 쏘아 자기 렌즈·범퍼를 비추지 않게 한다
    L.z += 0.12; R.z += 0.12;
    return [L, R];
  }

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
    const conY = d.wheelRadius + SUSP_REST * 0.6 + REST_SAG;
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
      head: art.headlights, tail: art.taillights, disposeArt: typeof art.dispose === 'function' ? art.dispose : null,
      headPoints: headPoints(art, d),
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
    if (v.disposeArt) v.disposeArt();
  }

  /**
   * 운전 중인 차(지금은 플레이어 차 1대)의 전조등을 env 스폿 풀에 원뿔로 제출한다. update 에서 부르므로
   * 같은 프레임의 env.lateUpdate 가 이번 자세로 배정한다(lateUpdate 에서 내면 env 다음이라 한 프레임 늦는다).
   * 스폿이 2개 이상이면 좌·우 각각, 1개(low)면 가운데 하나를 1.7배로.
   */
  function submitHeadlights() {
    const env = ctx.sys.env;
    if (!env || !env.lights) return;
    const night = ctx.uniforms.uCityLights.value;
    if (night < 0.05) return;
    const nSpot = env.lights.maxSpot | 0;
    if (nSpot < 1) return;
    let used = 0;
    for (const v of list) {
      if (!v.driver || used >= headReq.length) continue;
      dir.set(0, -Math.sin(HEAD_SPOT_PITCH), Math.cos(HEAD_SPOT_PITCH)).applyQuaternion(v.quaternion);
      const two = nSpot >= 2;
      for (let s = 0; s < (two ? 2 : 1); s++) {
        if (two) lp.copy(v.headPoints[s]); else lp.copy(v.headPoints[0]).add(v.headPoints[1]).multiplyScalar(0.5);
        lp.applyQuaternion(v.quaternion).add(v.position);
        const r = headReq[s];
        r.position.x = lp.x; r.position.y = lp.y; r.position.z = lp.z;
        r.direction.x = dir.x; r.direction.y = dir.y; r.direction.z = dir.z;
        r.intensity = HEAD_SPOT_I * night * (two ? 1 : 1.7);
        env.lights.submit(r);
      }
      used = headReq.length;     // 요청 객체가 2개뿐이라 한 대만(나머지는 교통 시스템이 생기면 확장)
    }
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
          w.position.y = (d.wheelRadius + SUSP_REST * 0.6 + REST_SAG) - (sl ?? SUSP_REST);
          w.rotation.y = i < 2 ? v.state.steerAngle : 0;
          const r = ctrl.wheelRotation(i);
          if (r !== null) w.children[0].rotation.x = r;
        }
        // 램프: 운전자가 있을 때만 켠다(주차 차는 꺼짐). 밤엔 전조등, 제동 시 미등 밝게
        const night = ctx.uniforms.uCityLights.value;
        v.head.emissiveIntensity = v.driver ? 0.2 + 30 * night : 0;
        v.tail.emissiveIntensity = v.driver ? 0.6 + 6 * night + (v.controls.brake > 0.1 ? 14 : 0) : 0;
      }
      submitHeadlights();
    },

    lateUpdate() {},
  };
  return vehicles;
}
