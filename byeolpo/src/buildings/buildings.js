// 별포 BYEOLPO — buildings/buildings.js (WP-E, 시범 지구판)
// 건물 시스템: world/district.js 의 필지마다 buildings/kit.js 로 상가 건물을 짓는다.
//
// 배칭: 타일 하나 = 메시 두 개.
//  - 외피(shell, 패치한 MeshStandardMaterial 하나): 파사드·측벽·옥상·소품·간판·셔터. 그림자를 드리운다.
//  - 유리 실내(glass, ShaderMaterial 하나): 상점 유리 전부. 그림자 없음.
//  → 본 패스·반사 패스 타일당 2콜, 그림자 패스 타일당 1콜(외피 인덱스 앞쪽의 몸체·옥탑·물탱크·간판 몸통·셔터 상자·실외기·입간판만).
//    재질·텍스처는 모든 타일이 공유하고, 타일이 버려질 때는 그 타일의 지오메트리만 해제한다.
// 레벨 0: 전부 + 상자 콜라이더. 레벨 1(중경): 작은 소품(창틀·실외기·가스관·안테나·입간판)을 뺀다.
// 밤 밝기(uCityLights)·간판 깜빡임(uBldTime + 정점 시드)은 셰이더가 계산한다.
// 간판·창문 광원은 world.lightSources 에 들어가고, 여기서 카메라 근처 것을 env 광원 풀에 제출한다.

import * as THREE from 'three';
import { getDistrict } from '../world/district.js';
import { createAssets, createWriters, makeBuilding, rng, WALL_STYLES } from './kit.js';
import {
  SHELL_VERT_PARS, SHELL_VERT_MAIN, SHELL_FRAG_PARS, SHELL_FRAG_MAP, SHELL_FRAG_ROUGH, SHELL_FRAG_METAL,
  SHELL_FRAG_NORMAL, SHELL_FRAG_EMISSIVE, GLASS_VS, GLASS_FS,
} from './shaders.js';

const SUBMIT_RADIUS = 70;
const SUBMIT_MAX = 24;

// 그림자 패스: 외피 인덱스 앞쪽(몸체·옥탑·물탱크·간판 몸통·셔터 상자·실외기·입간판)만 그린다. 같은 메시·같은 드로우콜, 삼각형만 줄어든다.
function castRangeOn(renderer, object, camera, shadowCamera, geometry) { geometry.setDrawRange(0, geometry.userData.castCount); }
function castRangeOff(renderer, object, camera, shadowCamera, geometry) { geometry.setDrawRange(0, Infinity); }

/** 필지 rr. 예전 코드는 rng('lot' + seed) 로 문자열을 넘겨(→ 시드 0) 모든 필지가 같은 벽·상점·간판 결정을 했다. 필지 시드를 그대로 쓴다. */
const lotRng = (lot) => rng(lot.seed);

export default function create(ctx) {
  const headless = !!ctx.headless;
  const D = getDistrict();
  /** 타일 키 → 필지 목록 */
  const byTile = new Map();
  const near = [];
  // 광원 제출: 매 프레임 객체를 만들지 않는다. env 는 다음 lateUpdate 에서 요청을 다 읽고 비우므로(env 가 buildings 보다 먼저 돈다) 재사용해도 안전하다
  const submits = [];
  let camX = 0, camZ = 0;
  const byCamDist = (a, b) => ((a.x - camX) ** 2 + (a.z - camZ) ** 2) - ((b.x - camX) ** 2 + (b.z - camZ) ** 2);
  let assets = null, shellMat = null, glassMat = null, U = null, assetKey = '';
  const uTime = { value: 0 };
  const stats = { tiles: 0, meshes: 0, vertices: 0, triangles: 0, textureBytes: 0, buildSliceMaxMs: 0 };
  /** 타일 키 → {level, calls, shellTris, castTris, glassTris, vertices} (계측용) */
  const tileInfo = new Map();

  function makeAssets(q) {
    assets = createAssets({ textureScale: q.textureScale, anisotropy: q.anisotropy });
    assetKey = q.textureScale + ':' + q.anisotropy;
    stats.textureBytes = assets.bytes.total;
  }

  function makeMaterials() {
    makeAssets(ctx.quality);
    U = {
      tBldWall: { value: assets.wall },
      tBldSide: { value: assets.side },
      tBldSign: { value: assets.atlas },
      uBldSwatch: { value: assets.swatchM },
      uBldWord: { value: assets.wordRect },
      uBldWordA: { value: assets.wordA },
      uBldWordT: { value: assets.wordT },
      uBldTime: uTime,
    };
    shellMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    shellMat.name = 'buildings.shell';
    ctx.materials.patch(shellMat, 'buildings.shell', (sh) => {
      Object.assign(sh.uniforms, U);
      sh.uniforms.uCityLights = ctx.uniforms.uCityLights;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + SHELL_VERT_PARS)
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n' + SHELL_VERT_MAIN);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + SHELL_FRAG_PARS)
        .replace('#include <map_fragment>', SHELL_FRAG_MAP)
        .replace('#include <roughnessmap_fragment>', SHELL_FRAG_ROUGH)
        .replace('#include <metalnessmap_fragment>', SHELL_FRAG_METAL)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + SHELL_FRAG_NORMAL)
        .replace('#include <emissivemap_fragment>', SHELL_FRAG_EMISSIVE);
    });
    ctx.materials.register(shellMat);
    glassMat = new THREE.ShaderMaterial({
      uniforms: { tInt: { value: assets.interior } },
      vertexShader: GLASS_VS, fragmentShader: GLASS_FS,
    });
    glassMat.name = 'buildings.glass';
    ctx.materials.register(glassMat);
  }

  function addMesh(group, geo, mat, shadow) {
    if (!geo) return;
    const m = new THREE.Mesh(geo, mat);
    m.matrixAutoUpdate = false;
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    if (shadow && geo.userData.castCount < geo.index.count) {
      m.onBeforeShadow = castRangeOn;
      m.onAfterShadow = castRangeOff;
    }
    group.add(m);
    stats.meshes++;
    stats.vertices += geo.attributes.position.count;
    stats.triangles += geo.index ? geo.index.count / 3 : 0;
  }

  function disposeGroup(group) {
    group.traverse((o) => {
      if (!o.isMesh) return;
      stats.meshes--;
      stats.vertices -= o.geometry.attributes.position.count;
      stats.triangles -= o.geometry.index ? o.geometry.index.count / 3 : 0;
      o.geometry.dispose();
    });
    group.clear();
  }

  const buildings = {
    name: 'buildings',
    styles: WALL_STYLES.map((s, i) => s.kind + i),
    facadeMaterial: () => null,
    /** 계측: 살아 있는 타일·메시·정점·삼각형, 공유 텍스처 추정 바이트(밉맵 포함) */
    stats,
    /** 살아 있는 타일별 표(레벨, 메시 수, 외피/그림자/유리 삼각형, 정점) */
    tileInfo: () => [...tileInfo.entries()].map(([key, v]) => ({ key, ...v })),
    get materials() { return { shell: shellMat, glass: glassMat }; },

    async init() {
      const world = ctx.sys.world;
      const ts = world.tileSize;
      for (const lot of D.lots) {
        const key = Math.floor(lot.x / ts) + ',' + Math.floor(lot.z / ts);
        const list = byTile.get(key) || [];
        list.push(lot);
        byTile.set(key, list);
      }
      if (!headless) {
        await Promise.all([
          ctx.assets.font('Black Han Sans', { sample: '별빛분식옛골호프당구장노래연습장' }),
          ctx.assets.font('Do Hyeon', { sample: '영업시간당기세요떡볶이' }),
        ]);
        if (ctx.sys.buildings && ctx.sys.buildings !== buildings) return;   // init 시간 초과로 교체됨
        makeMaterials();
      }
      world.registerLayer({
        name: 'buildings',
        levels: [0, 1],
        *build(tile, level) {
          const lots = byTile.get(Math.floor(tile.cx / ts) + ',' + Math.floor(tile.cz / ts)) || [];
          const lights = [];
          if (headless || !assets || lots.length === 0) {
            return { colliders: (sg) => addColliders(sg, lots, level), lights };
          }
          const W = createWriters();
          let t0 = performance.now();
          const slice = () => { const t = performance.now(); if (t - t0 > stats.buildSliceMaxMs) stats.buildSliceMaxMs = t - t0; t0 = t; };
          for (const lot of lots) {
            const b = makeBuilding(W, lot, level, lotRng(lot), assets);
            lot.height = b.height;
            const c = Math.cos(lot.ry), s = Math.sin(lot.ry);
            for (const L of b.lights) {
              // 로컬(x, z) → 월드: ry 회전(로컬 +Z가 바깥 법선)
              lights.push({ x: lot.x + L.x * c + L.z * s, y: L.y, z: lot.z - L.x * s + L.z * c, color: L.color, intensity: L.intensity, radius: L.radius, kind: L.kind });
            }
            slice();
            yield;
            t0 = performance.now();
          }
          const group = new THREE.Group();
          group.name = 'bld:' + tile.key + ':L' + level;
          group.matrixAutoUpdate = false;
          const shellGeo = W.shell.toGeometry();
          slice();
          yield;
          t0 = performance.now();
          const glassGeo = W.glass.toGeometry();
          addMesh(group, shellGeo, shellMat, true);
          addMesh(group, glassGeo, glassMat, false);
          slice();
          stats.tiles++;
          const info = {
            level, calls: group.children.length,
            shellTris: shellGeo ? shellGeo.index.count / 3 : 0, castTris: shellGeo ? shellGeo.userData.castCount / 3 : 0,
            glassTris: glassGeo ? glassGeo.index.count / 3 : 0,
            vertices: (shellGeo ? shellGeo.attributes.position.count : 0) + (glassGeo ? glassGeo.attributes.position.count : 0),
          };
          tileInfo.set(tile.key + ':L' + level, info);
          let alive = true;
          return {
            object3d: group,
            colliders: (sg) => addColliders(sg, lots, level),
            lights,
            dispose() {
              if (!alive) return;
              alive = false;
              stats.tiles--;
              tileInfo.delete(tile.key + ':L' + level);
              disposeGroup(group);
            },
          };
        },
      });
    },

    update() {
      // 깜빡임 시계: 셰이더의 sin(t × 23) 정밀도를 지키려고 한 시간마다 되감는다(되감는 순간 한 번 튀는 것은 깜빡임과 구별되지 않는다)
      uTime.value = (uTime.value + (ctx.time.realDt || 0)) % 3600;
    },

    /** 티어가 바뀌면 공유 텍스처를 새 textureScale 로 다시 만든다(아틀라스 배치는 해상도와 무관 → 지은 타일 그대로) */
    onQuality(q) {
      if (headless || !assets || !U || !q || assetKey === q.textureScale + ':' + q.anisotropy) return;
      const old = assets;
      makeAssets(q);
      U.tBldWall.value = assets.wall;
      U.tBldSide.value = assets.side;
      U.tBldSign.value = assets.atlas;
      glassMat.uniforms.tInt.value = assets.interior;
      old.dispose();
    },

    lateUpdate() {
      const cam = ctx.camera, env = ctx.sys.env;
      if (!cam || !env || !env.lights || typeof env.lights.submit !== 'function') return;
      const k = ctx.uniforms.uCityLights.value;
      if (k < 0.02) return;
      ctx.sys.world.lightSources.query(cam.position, SUBMIT_RADIUS, near);
      camX = cam.position.x; camZ = cam.position.z;
      near.sort(byCamDist);
      const n = Math.min(near.length, SUBMIT_MAX);
      for (let i = 0; i < n; i++) {
        const L = near[i];
        const r = submits[i] || (submits[i] = { type: 'point', position: null, color: null, intensity: 0, distance: 0, priority: 0 });
        r.position = L; r.color = L.color; r.intensity = L.intensity * k; r.distance = L.radius; r.priority = L.kind === 'lamp' ? 1 : 0;
        env.lights.submit(r);
      }
    },

    dispose() {
      if (shellMat) shellMat.dispose();
      if (glassMat) glassMat.dispose();
      if (assets) assets.dispose();
      shellMat = glassMat = assets = null;
    },
  };

  function addColliders(sg, lots, level) {
    if (level !== 0) return;
    for (const lot of lots) {
      const H = lot.height || (3.9 + lot.floors * 3 + 0.6);
      const c = Math.cos(lot.ry), s = Math.sin(lot.ry);
      // 상자 중심: 파사드에서 안쪽(로컬 −Z)으로 depth/2
      sg.addBox({ x: lot.x - s * lot.depth / 2, y: H / 2, z: lot.z - c * lot.depth / 2, hx: lot.w / 2, hy: H / 2, hz: lot.depth / 2, rotY: lot.ry, userData: { type: 'building' } });
    }
  }

  return buildings;
}
