// 별포 BYEOLPO — characters/characters.js (WP-G2, 1차판)
// 캐릭터 런타임: Rapier 키네마틱 캐릭터 컨트롤러(경사·계단·지면 스냅) + 절차적 인체 메시와 보행 애니메이션.
// 인물 리얼리즘의 상한(§3.4): 중거리에서 자연스러운 실루엣과 움직임이 목표.

import * as THREE from 'three';

const RADIUS = 0.3, HALF = 0.55;              // 캡슐(전체 키 약 1.75 m)
const GRAVITY = -22;
const JUMP_V = 6.2;
const ACCEL = 14, DECEL = 18;
const TURN_RATE = 10;

const mats = {
  skin: new THREE.MeshStandardMaterial({ color: 0x9a7560, roughness: 0.6 }),
  hair: new THREE.MeshStandardMaterial({ color: 0x0f0d0c, roughness: 0.55 }),
  shoe: new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.5 }),
};
const JACKETS = [0x1f2a36, 0x2b2f36, 0x4a3b2c, 0x5a6066, 0x283c2c, 0x6b1f1f];
const PANTS = [0x15171b, 0x22324a, 0x2e2e2e, 0x3d3a34];

function limb(r, len, mat) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mat);
  m.position.y = -len / 2 - r * 0.5;
  m.castShadow = true;
  g.add(m);
  return g;
}

/** 절차적 인체: 관절 그룹(엉덩이·무릎·어깨·팔꿈치)을 돌려 걷는다. */
function buildBody(opts = {}) {
  const jacket = new THREE.MeshStandardMaterial({ color: opts.jacket ?? JACKETS[Math.floor(Math.random() * JACKETS.length)], roughness: 0.75 });
  const pants = new THREE.MeshStandardMaterial({ color: opts.pants ?? PANTS[Math.floor(Math.random() * PANTS.length)], roughness: 0.8 });
  const root = new THREE.Group();
  const hips = new THREE.Group();
  hips.position.y = 0.95;
  root.add(hips);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.4, 4, 12), jacket);
  torso.scale.set(1.08, 1, 0.68);
  torso.position.y = 0.36;
  torso.castShadow = true;
  hips.add(torso);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 8), mats.skin);
  neck.position.y = 0.68;
  hips.add(neck);
  const head = new THREE.Group();
  head.position.y = 0.8;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), mats.skin);
  skull.scale.set(0.92, 1.08, 1);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.112, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), mats.hair);
  hair.position.set(0, 0.012, -0.01);
  head.add(skull, hair);
  hips.add(head);
  const parts = { hips, head, legs: [], knees: [], arms: [], elbows: [] };
  for (const sx of [-1, 1]) {
    const thigh = limb(0.075, 0.36, pants);
    thigh.position.set(sx * 0.1, 0, 0);
    hips.add(thigh);
    const knee = limb(0.06, 0.36, pants);
    knee.position.y = -0.47;
    thigh.add(knee);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.24), mats.shoe);
    shoe.position.set(0, -0.47, 0.05);
    knee.add(shoe);
    const arm = limb(0.055, 0.25, jacket);
    arm.position.set(sx * 0.24, 0.6, 0);
    hips.add(arm);
    const elbow = limb(0.045, 0.23, mats.skin);
    elbow.position.y = -0.33;
    arm.add(elbow);
    parts.legs.push(thigh);
    parts.knees.push(knee);
    parts.arms.push(arm);
    parts.elbows.push(elbow);
  }
  root.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return { root, parts, mats: [jacket, pants] };
}

export default function create(ctx) {
  const list = [];
  let nextId = 1;
  let controller = null;
  const tmp = new THREE.Vector3();

  function spawn(opts = {}) {
    const RAPIER = ctx.RAPIER, phys = ctx.physics, world = phys.world;
    const p = opts.position || new THREE.Vector3();
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, (p.y || 0) + HALF + RADIUS + 0.02, p.z));
    const col = world.createCollider(RAPIER.ColliderDesc.capsule(HALF, RADIUS).setCollisionGroups(phys.preset.character), body);
    phys.setUserData(col, { type: 'character', characterId: nextId });
    const b = buildBody(opts);
    for (const m of b.mats) ctx.materials.register(m);
    ctx.scene.add(b.root);
    const c = {
      id: nextId++, kind: opts.kind || 'civ', body, collider: col, object3d: b.root, parts: b.parts,
      position: new THREE.Vector3(p.x, p.y || 0, p.z), heading: opts.heading || 0, velocity: new THREE.Vector3(),
      health: 100, armor: 0, grounded: true, inVehicle: null, visible: true,
      want: new THREE.Vector3(), wantSpeed: 0, jumpReq: false, phase: 0, vy: 0,
      move(dx, dz, speed) { this.want.set(dx, 0, dz); this.wantSpeed = speed; },
      jump() { this.jumpReq = true; },
      damage(amount) { this.health = Math.max(0, this.health - amount); if (this.health === 0) ctx.events.emit('character:died', { character: this }); },
      revive(h = 100) { this.health = h; },
      setVisible(on) { this.visible = on; b.root.visible = on; col.setEnabled(on); },
      teleport(x, y, z, heading) {
        body.setTranslation({ x, y: y + HALF + RADIUS + 0.02, z }, true);
        body.setNextKinematicTranslation({ x, y: y + HALF + RADIUS + 0.02, z });
        this.position.set(x, y, z);
        if (Number.isFinite(heading)) this.heading = heading;
        this.velocity.set(0, 0, 0);
        this.vy = 0;
      },
    };
    list.push(c);
    return c;
  }

  const characters = {
    name: 'characters',
    list,
    spawn,
    remove(c) {
      const i = list.indexOf(c);
      if (i < 0) return;
      list.splice(i, 1);
      ctx.scene.remove(c.object3d);
      ctx.physics.world.removeRigidBody(c.body);
    },

    init() {
      controller = ctx.physics.world.createCharacterController(0.02);
      controller.enableAutostep(0.35, 0.2, false);
      controller.enableSnapToGround(0.35);
      controller.setMaxSlopeClimbAngle(48 * Math.PI / 180);
      controller.setSlideEnabled(true);
      controller.setApplyImpulsesToDynamicBodies(true);
    },

    fixedUpdate(dt) {
      for (const c of list) {
        if (c.inVehicle || !c.visible) continue;
        // 수평 속도: 원하는 방향·속도로 가감속
        const wl = Math.hypot(c.want.x, c.want.z);
        const tx = wl > 1e-3 ? (c.want.x / wl) * c.wantSpeed : 0;
        const tz = wl > 1e-3 ? (c.want.z / wl) * c.wantSpeed : 0;
        const k = 1 - Math.exp(-(wl > 1e-3 ? ACCEL : DECEL) * dt);
        c.velocity.x += (tx - c.velocity.x) * k;
        c.velocity.z += (tz - c.velocity.z) * k;
        if (c.grounded) {
          c.vy = Math.max(c.vy, -2);
          if (c.jumpReq) { c.vy = JUMP_V; c.grounded = false; }
        }
        c.jumpReq = false;
        c.vy += GRAVITY * dt;
        const desired = { x: c.velocity.x * dt, y: c.vy * dt, z: c.velocity.z * dt };
        controller.computeColliderMovement(c.collider, desired, undefined, ctx.physics.groups ? ctx.physics.groups(0xffff, 1 | 2 | 8) : undefined);
        const m = controller.computedMovement();
        const t = c.body.translation();
        c.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
        c.grounded = controller.computedGrounded();
        if (c.grounded && c.vy < 0) c.vy = 0;
        // 안전망: 지면 아래로 빠지면 끌어올린다
        if (t.y < -5) c.teleport(t.x, 0.1, t.z);
      }
    },

    update(dt) {
      for (const c of list) {
        if (c.inVehicle || !c.visible) continue;
        const t = c.body.translation();
        c.position.set(t.x, t.y - HALF - RADIUS - 0.02, t.z);
        const sp = Math.hypot(c.velocity.x, c.velocity.z);
        if (sp > 0.2) {
          const target = Math.atan2(c.velocity.x, c.velocity.z);
          let dh = target - c.heading;
          dh = Math.atan2(Math.sin(dh), Math.cos(dh));
          c.heading += dh * (1 - Math.exp(-TURN_RATE * dt));
        }
        c.object3d.position.copy(c.position);
        c.object3d.rotation.y = c.heading;
        // 보행 사이클: 속도에 비례한 보폭
        c.phase += dt * (2.2 + sp * 1.55);
        const amp = Math.min(1, sp / 5.5);
        const s = Math.sin(c.phase * Math.PI);
        const P = c.parts;
        P.legs[0].rotation.x = s * 0.7 * amp;
        P.legs[1].rotation.x = -s * 0.7 * amp;
        P.knees[0].rotation.x = Math.max(0, -s) * 1.0 * amp + 0.05;
        P.knees[1].rotation.x = Math.max(0, s) * 1.0 * amp + 0.05;
        P.arms[0].rotation.x = -s * 0.55 * amp;
        P.arms[1].rotation.x = s * 0.55 * amp;
        P.elbows[0].rotation.x = P.elbows[1].rotation.x = -0.25 - 0.4 * amp;
        P.hips.position.y = 0.95 + Math.abs(Math.cos(c.phase * Math.PI)) * 0.04 * amp - (c.grounded ? 0 : 0.05);
        P.hips.rotation.x = 0.06 * amp;
      }
    },
  };
  return characters;
}
