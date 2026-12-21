// 별포 BYEOLPO — vehicles/art/vehicleArt.js (WP-F1, 1차판)
// 블루프린트 치수로 차를 코드로 모델링한다(가상 차종, 실차 디자인을 본뜨지 않음).
// 측면 프로파일(바퀴 아치 포함)을 폭 방향으로 압출 + 둥근 베벨 → 차체,
// 벨트라인 위는 틴트 유리 온실 + 도장 지붕, 헤드·테일램프는 HDR 발광, 바퀴는 타이어 + 휠.
// 로컬 좌표: 원점 = 축거 중앙·지면, 전방 +Z, 위 +Y(blueprints.js 규약).

import * as THREE from 'three';
import { getBlueprint, BLUEPRINTS } from '../blueprints.js';

const PAINTS = [0xe8e8e6, 0xb8bcc0, 0x16181b, 0x3c4046, 0x1d3a6b, 0x8f1a1a, 0x5d6b55, 0xd8cdb4];
const LIVERY = { taxi: 0xe8a317, police: 0xf2f2f0, bus: 0x1f6fb8 };

const shared = {
  glass: new THREE.MeshPhysicalMaterial({ color: 0x0b0e12, roughness: 0.05, metalness: 0.0, clearcoat: 1, envMapIntensity: 1.4 }),
  tyre: new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.85 }),
  rim: new THREE.MeshStandardMaterial({ color: 0x9ea3a8, roughness: 0.25, metalness: 0.9 }),
  trim: new THREE.MeshStandardMaterial({ color: 0x0f1011, roughness: 0.55, metalness: 0.2 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xcfd3d6, roughness: 0.12, metalness: 1.0 }),
  head: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 0.2, roughness: 0.1 }),
  tail: new THREE.MeshStandardMaterial({ color: 0x400404, emissive: 0xff1a10, emissiveIntensity: 0.6, roughness: 0.2 }),
  plate: new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.4 }),
};
const paintCache = new Map();
function paint(hex) {
  let m = paintCache.get(hex);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.32, metalness: 0.55, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.1 });
    paintCache.set(hex, m);
  }
  return m;
}

/** 차체 측면 프로파일(z = 앞, y = 위). 바퀴 아치를 아래 가장자리에서 파낸다. */
function bodyShape(d) {
  const L = d.length, gc = d.groundClearance, r = d.wheelRadius, wb = d.wheelbase;
  const belt = gc + (d.height - gc) * 0.52;
  const R = r + 0.06;
  const s = new THREE.Shape();
  const fz = L / 2, rz = -L / 2;
  s.moveTo(rz + 0.08, gc + 0.04);
  s.lineTo(-wb / 2 - R, gc + 0.04);
  s.lineTo(-wb / 2 - R, r);
  s.absarc(-wb / 2, r, R, Math.PI, 0, true);
  s.lineTo(-wb / 2 + R, gc + 0.04);
  s.lineTo(wb / 2 - R, gc + 0.04);
  s.lineTo(wb / 2 - R, r);
  s.absarc(wb / 2, r, R, Math.PI, 0, true);
  s.lineTo(wb / 2 + R, gc + 0.04);
  s.lineTo(fz - 0.06, gc + 0.06);
  s.quadraticCurveTo(fz + 0.02, gc + 0.2, fz, gc + 0.38);       // 앞 범퍼
  s.quadraticCurveTo(fz - 0.04, belt - 0.12, fz - 0.32, belt - 0.06); // 보닛 앞
  s.lineTo(fz - Math.min(1.1, L * 0.27), belt + 0.02);            // 보닛
  s.lineTo(rz + Math.min(0.7, L * 0.18), belt + 0.04);            // 벨트라인 → 트렁크
  s.quadraticCurveTo(rz + 0.05, belt + 0.02, rz, belt - 0.12);
  s.quadraticCurveTo(rz - 0.02, gc + 0.2, rz + 0.08, gc + 0.04);  // 뒤 범퍼
  return { s, belt };
}
function greenhouseShape(d, belt) {
  const L = d.length, top = d.height - 0.05;
  const s = new THREE.Shape();
  const wsBase = L / 2 - Math.min(1.1, L * 0.27) - 0.02;    // 앞유리 아래
  const rwBase = -L / 2 + Math.min(0.7, L * 0.18) + 0.02;   // 뒷유리 아래
  const roofF = wsBase - (top - belt) * 1.25;
  const roofR = rwBase + (top - belt) * 0.85;
  s.moveTo(rwBase, belt + 0.02);
  s.lineTo(wsBase, belt + 0.02);
  s.quadraticCurveTo(roofF + 0.15, top - 0.02, roofF, top);
  s.lineTo(roofR, top);
  s.quadraticCurveTo(roofR - 0.12, top - 0.03, rwBase, belt + 0.02);
  return { s, roofF, roofR, top };
}
function extrudeSide(shape, width, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 10 });
  g.rotateY(-Math.PI / 2);                         // 프로파일 x → +Z, 압출 → −X
  g.translate((width - bevel * 2) / 2, 0, 0);
  return g;
}

/**
 * @param {string} id blueprint id
 * @param {{color?: number}} [opts]
 * @returns {{object3d: THREE.Group, wheels: THREE.Object3D[], headlights: THREE.Material, taillights: THREE.Material, bp: any}}
 */
export function buildVehicle(id, opts = {}) {
  const bp = getBlueprint(id) || BLUEPRINTS.bom;
  const d = bp.dims;
  const root = new THREE.Group();
  root.name = 'vehicle:' + bp.id;
  const color = opts.color ?? (bp.livery ? LIVERY[bp.livery] : PAINTS[Math.floor(Math.random() * PAINTS.length)]);
  const body = paint(color);
  const { s, belt } = bodyShape(d);
  const bodyMesh = new THREE.Mesh(extrudeSide(s, d.width, 0.09), body);
  root.add(bodyMesh);
  const gh = greenhouseShape(d, belt);
  const glass = new THREE.Mesh(extrudeSide(gh.s, d.width * 0.9, 0.06), shared.glass);
  root.add(glass);
  // 지붕 판(도장)과 A/C 필러 느낌의 테두리
  const roof = new THREE.Mesh(new THREE.BoxGeometry(d.width * 0.86, 0.04, Math.max(0.4, gh.roofF - gh.roofR - 0.05)), body);
  roof.position.set(0, gh.top + 0.005, (gh.roofF + gh.roofR) / 2);
  root.add(roof);
  // 옆 몰딩·사이드미러·번호판
  for (const sx of [-1, 1]) {
    const mold = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.06, d.length * 0.55), shared.trim);
    mold.position.set(sx * d.width / 2, d.groundClearance + 0.32, 0);
    root.add(mold);
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.12), body);
    mir.position.set(sx * (d.width / 2 + 0.06), belt + 0.1, d.length / 2 - Math.min(1.1, d.length * 0.27) - 0.1);
    root.add(mir);
  }
  const plateF = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.11, 0.02), shared.plate);
  plateF.position.set(0, d.groundClearance + 0.22, d.length / 2 + 0.005);
  root.add(plateF);
  const plateR = plateF.clone();
  plateR.position.z = -d.length / 2 - 0.005;
  root.add(plateR);
  // 램프
  const head = shared.head.clone(), tail = shared.tail.clone();
  for (const sx of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.06), head);
    h.position.set(sx * (d.width / 2 - 0.28), belt - 0.16, d.length / 2 - 0.06);
    root.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.05), tail);
    t.position.set(sx * (d.width / 2 - 0.22), belt - 0.08, -d.length / 2 + 0.03);
    root.add(t);
  }
  const grille = new THREE.Mesh(new THREE.BoxGeometry(d.width * 0.45, 0.12, 0.04), shared.trim);
  grille.position.set(0, d.groundClearance + 0.36, d.length / 2 - 0.01);
  root.add(grille);
  if (bp.roof === 'taxi_sign') {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.22), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe9a0, emissiveIntensity: 2 }));
    sign.position.set(0, gh.top + 0.1, (gh.roofF + gh.roofR) / 2);
    root.add(sign);
  }
  // 바퀴: 피벗(조향) → 스핀(회전) → 메시
  const wheels = [];
  const tyreGeo = new THREE.CylinderGeometry(d.wheelRadius, d.wheelRadius, d.wheelWidth, 20).rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(d.wheelRadius * 0.62, d.wheelRadius * 0.62, d.wheelWidth + 0.01, 12).rotateZ(Math.PI / 2);
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * (d.track / 2), d.wheelRadius, sz * d.wheelbase / 2);
    const spin = new THREE.Group();
    spin.add(new THREE.Mesh(tyreGeo, shared.tyre), new THREE.Mesh(rimGeo, shared.rim));
    pivot.add(spin);
    root.add(pivot);
    wheels.push(pivot);
  }
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { object3d: root, wheels, headlights: head, taillights: tail, bp };
}

export default function create(ctx) {
  return {
    name: 'vehicleArt',
    async init() {
      for (const m of Object.values(shared)) ctx.materials.register(m);
    },
    /** @param {string} id @param {{color?:number}} [opts] */
    build(id, opts) {
      const v = buildVehicle(id, opts);
      v.object3d.traverse((o) => { if (o.isMesh) ctx.materials.register(o.material); });
      return v;
    },
    blueprints: BLUEPRINTS,
  };
}
