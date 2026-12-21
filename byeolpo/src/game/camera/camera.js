// 별포 BYEOLPO — game/camera/camera.js (WP-J, 1차판)
// 3인칭 카메라: 도보는 어깨 너머 궤도 카메라, 차량은 지연 추적 체이스 캠(속도에 따라 FOV·거리 증가).
// 벽 충돌: 대상에서 카메라 쪽으로 구체 캐스트해 당겨 붙인다. 매 프레임 world.setFocus.
// 입력 소유(§13.9): look, camera(시점 전환), lookBehind. 클릭하면 포인터 락.

import * as THREE from 'three';

const FOOT = { dist: 3.6, height: 1.55, side: 0.45, fov: 60 };
const CAR = { dist: 6.2, height: 2.1, fov: 62 };
const PITCH_MIN = -1.1, PITCH_MAX = 0.75;
const AUTO_ALIGN_DELAY = 1.2;

export default function create(ctx) {
  let yaw = 0, pitch = -0.12;
  let override = null;
  let idleLook = 0;
  let dist = FOOT.dist;
  const target = new THREE.Vector3(), want = new THREE.Vector3(), dir = new THREE.Vector3(), smooth = new THREE.Vector3();
  let started = false;
  let shakeA = 0;

  const camera = {
    name: 'camera',
    get yaw() { return yaw; },
    get pitch() { return pitch; },
    mode: 'foot',
    override(pose) { override = pose; },
    shake(amp) { shakeA = Math.max(shakeA, amp || 0); },

    init() {
      if (ctx.canvas && !ctx.headless) {
        ctx.canvas.addEventListener('click', () => { try { ctx.input.requestPointerLock(); } catch (e) { /* 무시 */ } });
      }
    },

    lateUpdate(dt) {
      const cam = ctx.camera, p = ctx.sys.player;
      if (!cam) return;
      const realDt = ctx.time.realDt || dt || 0.016;
      if (override) {
        if (override.position) cam.position.copy(override.position);
        if (override.lookAt) cam.lookAt(override.lookAt.x, override.lookAt.y, override.lookAt.z);
        if (Number.isFinite(override.fov)) { cam.fov = override.fov; cam.updateProjectionMatrix(); }
        cam.updateMatrixWorld();
        ctx.sys.world.setFocus(cam.position);
        return;
      }
      if (!p || !p.position) return;
      const look = ctx.input.look;
      yaw -= look.x;
      pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch - look.y));
      idleLook = (look.x !== 0 || look.y !== 0) ? 0 : idleLook + realDt;
      const v = p.vehicle;
      camera.mode = v ? 'vehicle' : 'foot';
      let fov;
      if (v) {
        // 체이스: 차 진행 방향으로 천천히 맞춘다(사용자가 돌린 직후는 기다린다)
        if (idleLook > AUTO_ALIGN_DELAY && v.state.speedKmh > 5) {
          let dh = (v.state.speed >= 0 ? v.heading : v.heading + Math.PI) - yaw;
          dh = Math.atan2(Math.sin(dh), Math.cos(dh));
          yaw += dh * (1 - Math.exp(-2.5 * realDt));
          pitch += (-0.16 - pitch) * (1 - Math.exp(-1.5 * realDt));
        }
        const sp = Math.min(1, v.state.speedKmh / 140);
        target.copy(v.position).add(dir.set(0, 1.3, 0));
        const d = CAR.dist + sp * 1.6 + (v.bp.dims.length - 4) * 0.6;
        dist += (d - dist) * (1 - Math.exp(-3 * realDt));
        fov = CAR.fov + sp * 14;
        if (ctx.sys.gfx && ctx.sys.gfx.fx) ctx.sys.gfx.fx.speedBlur = Math.max(0, sp - 0.35) * 0.6;
      } else {
        target.copy(p.position).add(dir.set(0, FOOT.height, 0));
        dist += (FOOT.dist - dist) * (1 - Math.exp(-4 * realDt));
        fov = FOOT.fov;
        if (ctx.sys.gfx && ctx.sys.gfx.fx) ctx.sys.gfx.fx.speedBlur = 0;
      }
      if (!started) { smooth.copy(target); started = true; }
      smooth.lerp(target, 1 - Math.exp(-(v ? 9 : 14) * realDt));
      if (ctx.input.down('lookBehind')) yaw += Math.PI;
      // 카메라 위치: 대상 뒤(yaw 반대 방향) + 위
      const cp = Math.cos(pitch);
      dir.set(-Math.sin(yaw) * cp, -Math.sin(pitch), -Math.cos(yaw) * cp).normalize();
      if (!v) {   // 어깨 너머: 오른쪽으로 조금
        want.set(-Math.cos(yaw), 0, Math.sin(yaw)).multiplyScalar(FOOT.side);
      } else want.set(0, 0, 0);
      const origin = smooth.clone().add(want);
      let d = dist;
      const hit = ctx.physics.sphereCast ? ctx.physics.sphereCast(origin, dir, 0.25, dist, { groups: 1 }) : null;
      if (hit && hit.toi < d) d = Math.max(0.6, hit.toi - 0.1);
      cam.position.copy(origin).addScaledVector(dir, d);
      if (cam.position.y < 0.3) cam.position.y = 0.3;
      if (ctx.input.down('lookBehind')) yaw -= Math.PI;
      cam.lookAt(origin.x, origin.y, origin.z);
      if (shakeA > 0) { cam.rotation.x += (Math.random() - 0.5) * shakeA; cam.rotation.y += (Math.random() - 0.5) * shakeA; shakeA *= Math.exp(-6 * realDt); }
      if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * (1 - Math.exp(-3 * realDt)); cam.updateProjectionMatrix(); }
      cam.updateMatrixWorld();
      ctx.sys.world.setFocus(p.position);
    },
  };
  return camera;
}
