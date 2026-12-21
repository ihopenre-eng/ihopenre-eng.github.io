// 별포 BYEOLPO — vehicles/art/vehicleArt.js (WP-F1, 2차판)
// 블루프린트 치수로 차를 코드로 모델링한다(전부 가상 차종 — 실차 디자인·엠블럼을 본뜨지 않음).
//   차체: 길이 방향 스테이션마다 둥근 단면을 이어 붙인 로프트(평면 테이퍼·텀블홈·휠 아치·펜더 볼륨) — body.js
//   온실: 벨트라인 위 로프트, 지붕·필러는 도장, 창은 구멍 + 틴트 유리(환경 반사), 안쪽에 간이 실내 — body.js, parts.js
//   부품: 헤드램프(반사경·프로젝터·주간주행등·렌즈), 테일램프, 그릴, 미러, 도어 틈·손잡이, 번호판, 와이퍼, 알로이 휠 — parts.js
// 차 1대 = LOD0 메시 10개(도장·유리·트림·램프·아틀라스·접지 그림자 + 바퀴 4) + 바퀴 그림자 대역 1개(그림자 패스 전용),
// LOD1 은 3개(한 덩어리·램프·접지 그림자), LOD2 는 2개(램프는 켜져 있을 때만 — 주차·낮 원경 차는 1개).
// 드로우콜(성능): 램프는 헤드·테일을 한 메시로(차마다 재질 1개, 밝기는 유니폼 두 개). 바퀴 4개는 그림자를 드리우지 않고
// 축 대칭 대역 메시 1개(gfx.layers.SHADOW_ONLY)가 대신 드리운다. 유리·아틀라스·접지 그림자·바퀴는 젖은 노면 반사 패스에서
// 빠진다(gfx.layers.NO_REFLECT) — 반사에는 도장·트림·램프만 비친다.
// 지오메트리는 블루프린트별로 캐시해 공유하고, 재질은 도장색별로 공유한다(램프만 차마다: vehicles.js가 밝기를 바꾼다).
// 도장·번호판 선택은 시드 난수(ctx.rng('vehicleArt'))라 같은 시드면 같은 차가 나온다.
// 로컬 좌표: 원점 = 축거 중앙·지면, 전방 +Z, 위 +Y, +X = 왼쪽(blueprints.js 규약).

import * as THREE from 'three';
import { getBlueprint, BLUEPRINTS } from '../blueprints.js';
import { Buf, box, srgb } from './geo.js';
import { Hitter, buildLower, buildGreenhouse } from './body.js';
import * as P from './parts.js';
import * as X from './extras.js';
import { designFor } from './designs.js';
import { makeAtlas, makeFlakes, makeAOMask, plateUV, regionUV, REGIONS, PLATE_COUNT, COMMERCIAL_FROM } from './textures.js';

/** 현실적인 도장 분포(흰·검·회·은 위주): [hex, metalness, roughness, 가중치] */
const PAINTS = [
  [0xe6e6e2, 0.0, 0.3, 24], [0xd9d8d0, 0.35, 0.3, 7], [0x24262a, 0.35, 0.32, 15], [0x8b9095, 0.8, 0.34, 12],
  [0x50555c, 0.7, 0.36, 12], [0x1f2d4a, 0.6, 0.34, 6], [0x6e1a1c, 0.55, 0.32, 5], [0xa3221f, 0.05, 0.3, 2],
  [0x3a4639, 0.5, 0.36, 2], [0x8a7d66, 0.55, 0.36, 3], [0x2d5b86, 0.45, 0.32, 3], [0xb7b1a2, 0.5, 0.34, 3],
];
const LIVERY = { taxi: [0x1a8f86, 0.25, 0.3], police: [0xeeeeea, 0.0, 0.28], bus: [0x1e64ad, 0.2, 0.34] };
const LOD_DIST = [0, 30, 90];
const VARIANTS = 8;
/** 램프: 바탕색(선형, 정점색에 굽는다)과 발광색. 헤드 = 따뜻한 흰색, 테일 = 빨강 */
const HEAD_BASE = srgb(0xf2f2ef), TAIL_BASE = srgb(0x3c0505);
const HEAD_EM = new THREE.Color(0xfff1dc), TAIL_EM = new THREE.Color(0xff1508);
/** 모델 미리 굽기 우선순위: 근경 타일(20+) 다음, 중·원경 타일(10+, 0+)보다 먼저 — 부팅 화면 안에 끝난다 */
const WARM_PRIORITY = 15;
/** 원경(LOD2) 램프 메시를 그리는 최소 발광 세기(vehicles.js: 꺼짐 0.2–0.6, 야간 전조등 30, 제동 +14) */
const FAR_LAMP_MIN = 1;

/** 가중 도장색 하나(hex). rnd: () => [0, 1) */
function pickPaint(rnd) {
  const total = PAINTS.reduce((s, p) => s + p[3], 0);
  let r = rnd() * total;
  for (const p of PAINTS) { r -= p[3]; if (r <= 0) return p[0]; }
  return PAINTS[0][0];
}
/** rng 인자 정규화: 함수, core/rng.js 의 Rng({next}), 없으면 fallback */
function rngFn(rng, fallback) {
  if (typeof rng === 'function') return rng;
  if (rng && typeof rng.next === 'function') return () => rng.next();
  return fallback;
}
/** 색 인자 정규화: hex 숫자, THREE.Color, CSS 문자열, randomPaint 결과({color}) → hex 또는 null */
function hexOf(c) {
  if (c === undefined || c === null) return null;
  if (typeof c === 'number') return c;
  if (c.isColor) return c.getHex();
  if (typeof c === 'string') return new THREE.Color(c).getHex();
  if (typeof c === 'object' && c.color !== undefined) return hexOf(c.color);
  return null;
}

/**
 * GAME_PROMPT §9.F1: randomPaint(rng, blueprintId) → {color}. 고정 도색(택시·순찰차·버스)은 그 색.
 * @param {any} [rng] () => [0,1) 또는 {next()}; 없으면 Math.random
 * @param {string} [blueprintId]
 */
export function randomPaint(rng, blueprintId) {
  const bp = blueprintId ? getBlueprint(blueprintId) : null;
  if (bp && bp.livery && LIVERY[bp.livery]) return { color: LIVERY[bp.livery][0] };
  return { color: pickPaint(rngFn(rng, Math.random)) };
}

export default function create(ctx) {
  /** @type {Map<string, any>} */
  const models = new Map();
  const paintCache = new Map();
  const live = new Set();
  let atlasMat = null, flakes = null, warmTask = null;
  // 시드 난수(도장·번호판): 같은 시드·같은 생성 순서면 같은 차 — 스크린샷·테스트가 결정적이다
  const seeded = typeof ctx.rng === 'function' ? ctx.rng('vehicleArt') : null;
  const rand = seeded ? () => seeded.next() : Math.random;
  const gl = () => (ctx.sys && ctx.sys.gfx && ctx.sys.gfx.layers) || null;

  // ---------------------------------------------------------------------------------------------
  // 재질
  // ---------------------------------------------------------------------------------------------
  const reg = (m, o) => (ctx.materials ? ctx.materials.register(m, o) : m);
  const patchMR = (m) => {
    if (!ctx.materials) return m;
    return ctx.materials.patch(m, 'vehicle.mr', (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aMR;\nvarying vec2 vBpMR;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvBpMR = aMR;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vBpMR;')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = vBpMR.y;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = vBpMR.x;');
    });
  };
  const M = {
    trim: patchMR(new THREE.MeshStandardMaterial({ name: 'vehicle.trim', color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0, envMapIntensity: 1.1 })),
    glass: new THREE.MeshPhysicalMaterial({
      name: 'vehicle.glass', color: 0xffffff, vertexColors: true, transparent: true, roughness: 0.03, metalness: 0,
      envMapIntensity: 1.6, specularIntensity: 1, ior: 1.52, depthWrite: true,
    }),
    ao: new THREE.MeshBasicMaterial({
      name: 'vehicle.ao', color: 0x000000, transparent: true, opacity: 0.62, alphaMap: makeAOMask(), depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
  };
  if (ctx.materials) {
    // 유리: 반사(스페큘러)는 불투명도로 줄지 않게 — 틴트가 짙어도 하늘이 또렷이 비친다
    ctx.materials.patch(M.glass, 'vehicle.glass', (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
        'vec3 outgoingLight = totalDiffuse + totalSpecular / max( diffuseColor.a, 0.12 ) + totalEmissiveRadiance;');
    });
  }
  /**
   * 램프 재질(차마다 1개): 헤드·테일이 한 메시. 정점 속성 aLamp = [선택(0 헤드, 1 테일), 발광 가중(프로젝터 1, 주간주행등 0.4)],
   * 바탕색은 정점색. 발광 = mix(uLampHead, uLampTail, 선택) × 가중 — 두 유니폼은 이 차의 핸들이 바꾼다.
   * 패치 키가 같아 셰이더 프로그램은 모든 차가 공유한다(유니폼 객체만 재질마다).
   */
  function lampMaterial() {
    const uHead = { value: new THREE.Color() }, uTail = { value: new THREE.Color() };
    const mat = new THREE.MeshStandardMaterial({ name: 'vehicle.lamp', color: 0xffffff, roughness: 0.22, metalness: 0, vertexColors: true });
    const hook = (shader) => {
      shader.uniforms.uLampHead = uHead;
      shader.uniforms.uLampTail = uTail;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aLamp;\nvarying vec2 vBpLamp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvBpLamp = aLamp;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uLampHead;\nuniform vec3 uLampTail;\nvarying vec2 vBpLamp;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance = mix( uLampHead, uLampTail, vBpLamp.x ) * vBpLamp.y;');
    };
    if (ctx.materials) { ctx.materials.patch(mat, 'vehicle.lamp', hook); reg(mat); } else mat.onBeforeCompile = hook;
    return { mat, uHead, uTail };
  }
  /** vehicles.js 호환 핸들: `.emissiveIntensity = k` → 유니폼 = 발광색 × k (예전 재질 API와 같은 쓰임). onChange: 값이 바뀔 때 */
  function lampHandle(u, color, k0, onChange) {
    let k = NaN;
    const h = {
      get emissiveIntensity() { return k; },
      set emissiveIntensity(x) { if (x !== k) { k = x; u.value.copy(color).multiplyScalar(x); if (onChange) onChange(); } },
    };
    h.emissiveIntensity = k0;
    return h;
  }

  function paintMat(hex, metal, rough) {
    const key = hex + ':' + metal + ':' + rough;
    let m = paintCache.get(key);
    if (!m) {
      m = new THREE.MeshPhysicalMaterial({
        name: 'vehicle.paint', color: hex, metalness: metal, roughness: rough, clearcoat: 1, clearcoatRoughness: 0.035,
        vertexColors: true, envMapIntensity: 1.05,
      });
      if (flakes) { m.normalMap = flakes; m.normalScale = new THREE.Vector2(0.1, 0.1); }
      reg(m);
      paintCache.set(key, m);
    }
    return m;
  }
  function paintFor(bp, color) {
    // 고정 도색(택시·순찰차·버스)은 지정 색보다 우선한다(blueprints.js: livery = fixed paint scheme)
    if (bp.livery && LIVERY[bp.livery]) { const [h, m, r] = LIVERY[bp.livery]; return paintMat(h, m, r); }
    const hex = hexOf(color) ?? pickPaint(rand);
    const p = PAINTS.find((q) => q[0] === hex);
    return paintMat(hex, p ? p[1] : 0.45, p ? p[2] : 0.33);
  }

  // ---------------------------------------------------------------------------------------------
  // 모델(블루프린트별 지오메트리)
  // ---------------------------------------------------------------------------------------------
  function buckets() {
    return { paint: new Buf(), trim: new Buf({ mr: true }), glass: new Buf({ alpha: true }), head: new Buf(), tail: new Buf(), atlas: new Buf(), interior: true };
  }

  /** 차체(로프트 또는 스쿠터 부품) — 모든 LOD 공통 */
  function buildBody(D, B, hit, lod) {
    if (D.scooter) { X.buildScooter(D, B, lod); return; }
    const lower = buildLower(D, B, hit, { lod });
    if (D.gh) buildGreenhouse(D, B, hit, { lod, lower });
    if (D.bed) X.truckBed(B, D, lod);
    if (D.bumper) X.truckBumper(B, D);
    if (D.roofBox) X.roofBox(B, D);
  }

  function buildModel(bp) {
    const D = designFor(bp);
    const d = bp.dims;
    // ---- LOD0 ----
    const B = buckets();
    const hit = new Hitter();
    buildBody(D, B, hit, 0);
    const T = B.trim;
    if (!D.scooter) {
      // 램프·그릴·패치
      for (const s of [1, -1]) {
        if (D.head) P.headLamp(B, hit, D.head, s);
        if (D.tail) P.tailLamp(B, hit, D.tail, s);
      }
      if (D.tailBar) X.tailBar(B, hit, D.tailBar);
      if (D.grille) P.grille(B, hit, D.grille);
      if (D.intake) P.grille(B, hit, D.intake);
      if (D.frontPatch) P.grille(B, hit, { slats: 0, ...D.frontPatch, face: 'front' });
      if (D.rearPatch) P.grille(B, hit, { face: 'rear', ...D.rearPatch });
      if (D.sidePatches) X.sidePatches(B, hit, D.sidePatches);
      if (D.archTrim) X.archTrim(B, hit, D);
      if (D.roofRails) X.roofRails(B, hit, D);
      if (D.mirror) P.mirrors(B, hit, D.mirror);
      for (const line of D.doorLines || []) P.sideLine(T, hit, line, 0.0045, P.COL.gap, P.MR.plastic, 0, D.lineStep || 0.03, D.doorSide === 'R' ? 'R' : 'LR');
      for (const line of D.hoodLines || []) P.frontLine(T, hit, line, 0.0045, P.COL.gap, P.MR.plastic, 'top');
      for (const line of D.trunkLines || []) P.frontLine(T, hit, line, 0.0045, P.COL.gap, P.MR.plastic, 'top');
      for (const line of D.rearLines || []) P.frontLine(T, hit, line, 0.0045, P.COL.gap, P.MR.plastic, 'rear');
      if (D.handles && D.handles.length) P.handles(B, hit, D.handles, D.chromeHandles);
      if (D.wipers) P.wipers(T, hit, D.wipers);
      if (D.exhaust) P.exhaust(T, D.exhaust);
      if (D.cabin) P.interior(T, { ...D.cabin, z0: D.cabin.holeR, z1: D.cabin.holeF, halfW: D.cabin.halfW });
    }
    // 데칼·지붕 장비(아틀라스)
    const atlasBase = new Buf();
    for (const dc of D.decals || []) P.sideDecal(atlasBase, hit, dc, regionUV(REGIONS[dc.kind]));
    X.faceDecals(atlasBase, hit, D.frontDecals, 'front', (k) => regionUV(REGIONS[k]));
    X.faceDecals(atlasBase, hit, D.rearDecals, 'rear', (k) => regionUV(REGIONS[k]));
    if (D.roofSign) roofSign(D, B, atlasBase, hit);
    // 번호판 변형(아틀라스 UV만 다름)
    const plates = [];
    const commercial = bp.livery === 'taxi' || bp.livery === 'bus';
    for (let k = 0; k < VARIANTS; k++) {
      const A = new Buf();
      A.append(atlasBase);
      const idx = commercial ? COMMERCIAL_FROM + (k % (PLATE_COUNT - COMMERCIAL_FROM)) : (k * 4 + 1) % COMMERCIAL_FROM;
      const pt = new Buf({ mr: true });
      if (D.scooter) X.scooterPlate(A, pt, plateUV(idx));
      else {
        if (D.plateF) P.plate(A, pt, hit, { face: 'front', ...D.plateF }, plateUV(idx));
        if (D.plateR) P.plate(A, pt, hit, { face: 'rear', ...D.plateR }, plateUV(idx));   // 앞뒤 같은 번호
      }
      if (k === 0) T.append(pt);
      plates.push(A.toGeometry());
    }
    // 바퀴(왼쪽 기준, 오른쪽은 메시를 Y축 180° 돌림)
    const wb = new Buf({ mr: true });
    P.buildWheel(wb, { ...D.wheel, lod: 0 });
    /** 바퀴 4개(정지 위치)를 버퍼에 덧붙인다: LOD1/2 의 고정 바퀴, 그림자 대역 */
    const wheelsInto = (dst, lod) => {
      const wl = new Buf({ mr: true });
      P.buildWheel(wl, { ...D.wheel, lod });
      for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        if (d.track === 0 && sx < 0) continue;
        const cx = sx * d.track / 2, cz = sz * d.wheelbase / 2;
        dst.append(wl, (p, n) => {
          if (sx < 0) { p[0] = -p[0]; p[2] = -p[2]; n[0] = -n[0]; n[2] = -n[2]; }
          p[0] += cx; p[1] += d.wheelRadius; p[2] += cz;
        });
      }
    };
    // 바퀴 그림자 대역: 바퀴는 축 대칭이라 굴림은 그림자를 바꾸지 않는다(조향·서스펜션 몇 cm 차이는 무시)
    const shadowWheels = new Buf({ mr: true });
    wheelsInto(shadowWheels, 1);
    // ---- LOD1 / LOD2: 한 덩어리(도장 재질 + 정점색), 바퀴는 고정 ----
    const lodGeo = [1, 2].map((lod) => {
      const one = new Buf();
      const BB = { paint: one, trim: new Buf({ mr: true }), glass: new Buf({ alpha: true }), head: new Buf(), tail: new Buf(), atlas: one, interior: false };
      buildBody(D, BB, null, lod);
      one.append(BB.trim);
      one.append(BB.glass);
      wheelsInto(one, lod);
      return one.toGeometry();
    });
    // 램프 중심(좌우) — 교통·광원 쪽에서 쓸 수 있게
    const centers = (buf) => {
      const acc = [[0, 0, 0, 0], [0, 0, 0, 0]];
      for (let i = 0; i < buf.count; i++) {
        const t = acc[buf.p[i * 3] >= 0 ? 0 : 1];
        t[0] += buf.p[i * 3]; t[1] += buf.p[i * 3 + 1]; t[2] += buf.p[i * 3 + 2]; t[3]++;
      }
      return acc.filter((t) => t[3] > 0).map((t) => [t[0] / t[3], t[1] / t[3], t[2] / t[3]]);
    };
    const lamp = lampGeometry(B.head, B.tail);
    const g = {
      D, lightPoints: { head: centers(B.head), tail: centers(B.tail) },
      paint: B.paint.toGeometry(), glass: B.glass.toGeometry(), trim: T.toGeometry(),
      lamp, plates, wheel: wb.toGeometry(), wheelShadow: shadowWheels.toGeometry(),
      lod1: lodGeo[0], lod2: lodGeo[1],
      ao: aoGeometry(d, D),
      tris: B.paint.tris + B.glass.tris + T.tris + B.head.tris + B.tail.tris + (plates[0] ? plates[0].index.count / 3 : 0) + wb.tris * (d.track === 0 ? 2 : 4),
    };
    return g;
  }

  /** 헤드·테일 버퍼 → 램프 지오메트리 1개: 정점색 = 바탕색 × 원래 정점색(회색 가중), aLamp = [선택, 가중] */
  function lampGeometry(head, tail) {
    const L = new Buf({ mr: true });
    for (const [src, sel, base] of [[head, 0, HEAD_BASE], [tail, 1, TAIL_BASE]]) {
      const b0 = L.count;
      for (let k = 0; k < src.count; k++) {
        const w = src.c[k * 3];
        L.vert([src.p[k * 3], src.p[k * 3 + 1], src.p[k * 3 + 2]], [src.n[k * 3], src.n[k * 3 + 1], src.n[k * 3 + 2]],
          src.t[k * 2], src.t[k * 2 + 1], [base[0] * w, base[1] * w, base[2] * w], [sel, w]);
      }
      for (let k = 0; k < src.i.length; k++) L.i.push(src.i[k] + b0);
    }
    const geo = L.toGeometry();
    if (geo) { geo.setAttribute('aLamp', geo.getAttribute('aMR')); geo.deleteAttribute('aMR'); }
    return geo;
  }

  function aoGeometry(d, D) {
    const w = d.width + (D.scooter ? 0.25 : 0.4), l = d.length + 0.55;
    const geo = new THREE.PlaneGeometry(w, l);
    geo.rotateX(-Math.PI / 2);
    const zc = ((D.zF ?? d.length / 2) + (D.vehZR ?? D.zR ?? -d.length / 2)) / 2;
    geo.translate(0, 0.012, zc);
    return geo;
  }

  function roofSign(D, B, A, hit) {
    const h = hit.cast([0, 30, D.roofSignZ ?? -0.5], 1, -1);
    if (!h) return;
    const y = h.p[1];
    const z = h.p[2];
    if (D.roofSign === 'taxi') {
      // 받침(검정) + 삼각 단면 표시등: 양쪽 경사면에 아틀라스 글씨(밤에 빛남)
      boxTo(B.trim, [0, y + 0.015, z], [0.24, 0.015, 0.1], P.COL.black, P.MR.plastic);
      const uv = regionUV(REGIONS.taxiSign);
      const wv = regionUV(REGIONS.white);
      const hh = 0.17, hw = 0.3, dz = 0.11;
      const base = y + 0.03;
      for (const s of [1, -1]) {
        // 앞(+z)과 뒤(-z) 경사면
        const n = [0, 0.45, s];
        const l = Math.hypot(n[1], n[2]); n[1] /= l; n[2] /= l;
        const b0 = A.count;
        const pts = [[-hw * s, base, z + s * dz], [hw * s, base, z + s * dz], [hw * s, base + hh, z + s * 0.01], [-hw * s, base + hh, z + s * 0.01]];
        const uvs = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
        for (let k = 0; k < 4; k++) A.vert(pts[k], n, uvs[k][0], uvs[k][1], [1, 1, 1]);
        A.quad(b0, b0 + 1, b0 + 2, b0 + 3);
      }
      // 옆 삼각형 마개(흰색)
      for (const s of [1, -1]) {
        const b0 = A.count;
        const n = [s, 0, 0];
        A.vert([s * 0.3, base, z + dz], n, wv[0], wv[1], [1, 1, 1]);
        A.vert([s * 0.3, base, z - dz], n, wv[2], wv[1], [1, 1, 1]);
        A.vert([s * 0.3, base + hh, z], n, wv[2], wv[3], [1, 1, 1]);
        if (s > 0) A.tri(b0 + 1, b0 + 2, b0); else A.tri(b0, b0 + 2, b0 + 1);
      }
    } else if (D.roofSign === 'lightbar') {
      boxTo(B.trim, [0, y + 0.03, z], [0.62, 0.03, 0.14], P.COL.black, P.MR.plastic);
      for (const s of [1, -1]) {
        // 렌즈(빨강·파랑 반투명) + 안쪽 LED 블록(빨강 = 테일 재질은 차마다 바뀌므로 트림 색으로만)
        boxTo(B.trim, [s * 0.3, y + 0.085, z], [0.27, 0.03, 0.1], s > 0 ? [0.5, 0.03, 0.03] : [0.03, 0.08, 0.55], [0, 0.2]);
        boxTo(B.glass, [s * 0.3, y + 0.09, z], [0.29, 0.045, 0.12], s > 0 ? [0.6, 0.05, 0.05, 0.45] : [0.05, 0.15, 0.7, 0.45], null);
      }
    }
  }
  function boxTo(buf, c, s, col, mr) { box(buf, c, s, col, mr); }

  // ---------------------------------------------------------------------------------------------
  // 인스턴스
  // ---------------------------------------------------------------------------------------------
  function getModel(bp) {
    const key = bp.base || bp.id;
    const id = bp.livery || bp.roof ? bp.id : key;
    let m = models.get(id);
    if (!m) { m = buildModel(bp); models.set(id, m); }
    return m;
  }

  function buildVehicle(id, opts = {}) {
    const bp = getBlueprint(id) || BLUEPRINTS.bom;
    const d = bp.dims;
    const G = getModel(bp);
    const root = new THREE.Group();
    root.name = 'vehicle:' + bp.id;
    const paint = paintFor(bp, opts.color);
    const lamp = lampMaterial();
    const layers = gl();
    const noReflect = layers && Number.isInteger(layers.NO_REFLECT) ? layers.NO_REFLECT : -1;
    const shadowOnly = layers && Number.isInteger(layers.SHADOW_ONLY) ? layers.SHADOW_ONLY : -1;
    const lod = new THREE.LOD();
    lod.name = 'vehicle.lod';
    const l0 = new THREE.Group(), l1 = new THREE.Group(), l2 = new THREE.Group();
    /** reflect=false: 젖은 노면 반사 패스에서 뺀다(작거나 반사에 안 보이는 것) */
    const mesh = (geo, mat, parent, shadow, reflect = true) => {
      if (!geo) return null;
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = !!shadow;
      m.receiveShadow = true;
      if (!reflect && noReflect >= 0) m.layers.set(noReflect);
      parent.add(m);
      return m;
    };
    mesh(G.paint, paint, l0, true);
    mesh(G.trim, M.trim, l0, false);
    mesh(G.lamp, lamp.mat, l0, false);
    mesh(G.plates[Math.floor(rand() * G.plates.length)], atlasMat || M.trim, l0, false, false);
    const glassMesh = mesh(G.glass, M.glass, l0, false, false);
    if (glassMesh) glassMesh.renderOrder = 1;
    const ao0 = mesh(G.ao, M.ao, l0, false, false);
    if (ao0) { ao0.receiveShadow = false; ao0.renderOrder = -1; }
    // 바퀴 그림자: 대역 메시 1개(그림자 패스 전용 레이어)가 바퀴 4개 대신 드리운다. 레이어가 없으면(스텁 gfx) 바퀴가 직접.
    const proxy = shadowOnly >= 0 && G.wheelShadow ? new THREE.Mesh(G.wheelShadow, M.trim) : null;
    if (proxy) {
      proxy.name = 'vehicle.wheelShadow';
      proxy.castShadow = true;
      proxy.receiveShadow = false;
      proxy.layers.set(shadowOnly);
      l0.add(proxy);
    }
    // 바퀴: 피벗(조향·서스펜션) → 스핀(굴림) → 메시
    const wheels = [];
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * d.track / 2, d.wheelRadius, sz * d.wheelbase / 2);
      const spin = new THREE.Group();
      if (!(d.track === 0 && sx < 0)) {
        const w = new THREE.Mesh(G.wheel, M.trim);
        if (sx < 0) w.rotation.y = Math.PI;
        w.castShadow = !proxy;
        w.receiveShadow = true;
        if (noReflect >= 0) w.layers.set(noReflect);
        spin.add(w);
      }
      pivot.add(spin);
      l0.add(pivot);
      wheels.push(pivot);
    }
    mesh(G.lod1, paint, l1, true);
    mesh(G.lamp, lamp.mat, l1, false);
    const ao1 = mesh(G.ao, M.ao, l1, false, false);
    if (ao1) { ao1.receiveShadow = false; ao1.renderOrder = -1; }
    mesh(G.lod2, paint, l2, true);
    const farLamp = mesh(G.lamp, lamp.mat, l2, false);
    lod.addLevel(l0, LOD_DIST[0], 0);
    lod.addLevel(l1, LOD_DIST[1], 0.1);
    lod.addLevel(l2, LOD_DIST[2], 0.1);
    root.add(lod);
    // 원경(LOD2, 90 m+)의 램프는 켜져 있을 때만 그린다: 꺼진 렌즈는 몇 픽셀이라 안 보이고, 주차·낮 차의 드로우콜이 준다
    let headH = null, tailH = null;
    const syncFar = () => {
      if (farLamp && headH && tailH) farLamp.visible = headH.emissiveIntensity > FAR_LAMP_MIN || tailH.emissiveIntensity > FAR_LAMP_MIN;
    };
    headH = lampHandle(lamp.uHead, HEAD_EM, 0.2, syncFar);
    tailH = lampHandle(lamp.uTail, TAIL_EM, 0.3, syncFar);
    syncFar();
    const visual = {
      object3d: root, wheels, bp, lod,
      // vehicles.js 는 `.emissiveIntensity` 만 쓴다(예전엔 재질이었다)
      headlights: headH,
      taillights: tailH,
      lampMaterial: lamp.mat,
      tris: G.tris,
      lightPoints: {
        head: G.lightPoints.head.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
        tail: G.lightPoints.tail.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      },
      dispose() {
        lamp.mat.dispose();
        live.delete(visual);
      },
    };
    live.add(visual);
    return visual;
  }

  let readyResolve;
  const ready = new Promise((r) => { readyResolve = r; });
  const self = {
    name: 'vehicleArt',
    blueprints: BLUEPRINTS,
    /** 모든 블루프린트 모델을 다 구웠을 때 끝난다(헤드리스는 init 직후 — 모델은 처음 쓸 때 굽는다) */
    ready,
    /** §9.F1: randomPaint(rng?, blueprintId?) → {color}. rng 를 안 주면 이 시스템의 시드 난수 */
    randomPaint: (rng, blueprintId) => randomPaint(rngFn(rng, rand), blueprintId),
    async init() {
      reg(M.trim);
      reg(M.glass);
      reg(M.ao);          // 안개 패치: 원경(LOD1) 차 밑 접지 그림자가 안개 속에서 검게 남지 않게
      if (!ctx.headless && typeof document !== 'undefined' && ctx.texgen) {
        try { if (ctx.assets && ctx.assets.font) await ctx.assets.font('Do Hyeon', { sample: '별포택시경찰시내버스가나다라마바사아자0123456789' }); } catch (e) { /* 대체 글꼴 */ }
        if (ctx.sys.vehicleArt !== self) return;   // 시간 초과로 스텁이 대신 섰다
        const at = makeAtlas(ctx);
        atlasMat = reg(new THREE.MeshStandardMaterial({
          name: 'vehicle.atlas', map: at.map, emissiveMap: at.emissive, emissive: 0xffffff, emissiveIntensity: 0.2,
          alphaTest: 0.5, roughness: 0.42, metalness: 0,
        }));
        flakes = makeFlakes(ctx);
      } else {
        atlasMat = reg(new THREE.MeshStandardMaterial({ name: 'vehicle.atlas', color: 0xdddddd, roughness: 0.5 }));
      }
      // 모델 지오메트리 미리 굽기(블루프린트당 20–120 ms): 부팅 화면 동안 스케줄러로 한 슬라이스에 하나씩 —
      // 주행 중 처음 보는 차종이 나올 때 히치가 없게. 우선순위가 근경 타일 다음이라 부팅 안에 끝난다
      // (예전 −1 은 타일 빌드에 밀려 부팅 뒤 게임 중에 40 ms 슬라이스 11개로 돌았다).
      if (!ctx.headless && ctx.scheduler && typeof ctx.scheduler.addTask === 'function') {
        warmTask = ctx.scheduler.addTask(function* warm() {
          try {
            for (const id of Object.keys(BLUEPRINTS)) { getModel(BLUEPRINTS[id]); yield; }
          } finally {
            readyResolve();
          }
        }, { priority: WARM_PRIORITY, label: 'vehicleArt.warm' });
      } else readyResolve();
    },
    update() {
      // 번호판 등·택시 표시등·버스 행선판: 밤에 빛남(전역 공유 재질)
      if (atlasMat && ctx.uniforms && ctx.uniforms.uCityLights) atlasMat.emissiveIntensity = 0.15 + 3.2 * ctx.uniforms.uCityLights.value;
    },
    /**
     * @param {string} id
     * @param {{color?: number|string|{color:number}}} [opts]  색이 없으면 시드 난수 도장. 고정 도색 차종은 색을 무시한다.
     */
    build(id, opts) {
      return buildVehicle(id, opts);
    },
    /** 디버그: 블루프린트별 지오메트리 통계 */
    stats(id) {
      const bp = getBlueprint(id);
      if (!bp) return null;
      const G = getModel(bp);
      const tri = (g) => (g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0);
      return { lod0: G.tris, lod1: tri(G.lod1) + tri(G.lamp), lod2: tri(G.lod2) + tri(G.lamp), shadowProxy: tri(G.wheelShadow) };
    },
    dispose() {
      if (warmTask && typeof warmTask.cancel === 'function') warmTask.cancel();
      readyResolve();
      for (const v of [...live]) v.dispose();
      for (const m of paintCache.values()) m.dispose();
      paintCache.clear();
      for (const G of models.values()) {
        for (const k of ['paint', 'glass', 'trim', 'lamp', 'wheel', 'wheelShadow', 'lod1', 'lod2', 'ao']) if (G[k]) G[k].dispose();
        for (const p of G.plates) p.dispose();
      }
      models.clear();
      if (atlasMat) {
        if (atlasMat.map) atlasMat.map.dispose();
        if (atlasMat.emissiveMap) atlasMat.emissiveMap.dispose();
        atlasMat.dispose();
        atlasMat = null;
      }
      if (flakes) { flakes.dispose(); flakes = null; }
      if (M.ao.alphaMap) M.ao.alphaMap.dispose();
      for (const m of Object.values(M)) m.dispose();
    },
  };
  return self;
}

