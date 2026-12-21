// 별포 BYEOLPO — buildings/buildings.js (WP-E, 시범 지구판)
// 건물 시스템: world/district.js 의 필지마다 buildings/kit.js 로 상가 건물을 짓는다.
// 타일 단위로 재질별 병합해 드로우콜을 줄이고(실내 매핑 유리만 따로), 레벨 0에서 상자 콜라이더를 단다.
// 간판·창문·가로등 광원은 world.lightSources 에 들어가고, 여기서 카메라 근처 것을 env 광원 풀에 제출한다.

import * as THREE from 'three';
import { getDistrict } from '../world/district.js';
import { makeBuilding, mergeByMaterial, nightMats, rng } from './kit.js';

const SUBMIT_RADIUS = 70;
const SUBMIT_MAX = 24;
const FLICKER_RATE = [23, 7.3];

export default function create(ctx) {
  const headless = !!ctx.headless;
  const D = getDistrict();
  /** 타일 키 → 필지 목록 */
  const byTile = new Map();
  const registered = new WeakSet();
  const flickerMats = new Set();
  const near = [];
  let t = 0;

  function register(root) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      if (!registered.has(o.material)) { ctx.materials.register(o.material); registered.add(o.material); }
    });
  }

  const buildings = {
    name: 'buildings',
    styles: ['tile', 'brick', 'paint'],
    facadeMaterial: () => null,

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
        await Promise.all([ctx.assets.font('Black Han Sans', { sample: '별빛분식옛골호프' }), ctx.assets.font('Do Hyeon', { sample: '영업시간당기세요' })]);
      }
      world.registerLayer({
        name: 'buildings',
        levels: [0, 1],
        *build(tile, level) {
          const lots = byTile.get(Math.floor(tile.cx / ts) + ',' + Math.floor(tile.cz / ts)) || [];
          const lights = [];
          if (headless || lots.length === 0) {
            return { colliders: (sg) => addColliders(sg, lots, level), lights };
          }
          const raw = new THREE.Group();
          for (const lot of lots) {
            const b = makeBuilding(lot.w, lot.floors, rng('lot' + lot.seed), { depth: lot.depth, closed: lot.closed, signLeft: lot.signLeft, shopIdx: lot.shopIdx, signIdx: lot.signIdx });
            b.group.position.set(lot.x, 0, lot.z);
            b.group.rotation.y = lot.ry;
            raw.add(b.group);
            lot.height = b.height;
            const c = Math.cos(lot.ry), s = Math.sin(lot.ry);
            for (const L of b.lights) {
              // 로컬(x, z) → 월드: ry 회전(로컬 +Z가 바깥 법선)
              lights.push({ x: lot.x + L.x * c + L.z * s, y: L.y, z: lot.z - L.x * s + L.z * c, color: L.color, intensity: L.intensity, radius: L.radius, kind: L.kind });
            }
            for (const m of b.flicker) flickerMats.add(m);
            yield;
          }
          const merged = mergeByMaterial(raw);
          raw.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
          register(merged);
          return {
            object3d: merged,
            colliders: (sg) => addColliders(sg, lots, level),
            lights,
            dispose() { merged.traverse((o) => { if (o.isMesh) o.geometry.dispose(); }); },
          };
        },
      });
    },

    update(dt) {
      t += ctx.time.realDt || 0;
      const k = ctx.uniforms.uCityLights.value;
      for (const e of nightMats) {
        let f = e.min + (1 - e.min) * k;
        if (flickerMats.has(e.mat)) {
          const n = Math.sin(t * FLICKER_RATE[0] + e.base * 13) * Math.sin(t * FLICKER_RATE[1] + e.base * 7);
          if (n > 0.82) f *= 0.08;
        }
        e.mat.emissiveIntensity = e.base * f;
      }
    },

    lateUpdate() {
      const cam = ctx.camera, env = ctx.sys.env;
      if (!cam || !env || !env.lights || typeof env.lights.submit !== 'function') return;
      const k = ctx.uniforms.uCityLights.value;
      if (k < 0.02) return;
      ctx.sys.world.lightSources.query(cam.position, SUBMIT_RADIUS, near);
      near.sort((a, b) => ((a.x - cam.position.x) ** 2 + (a.z - cam.position.z) ** 2) - ((b.x - cam.position.x) ** 2 + (b.z - cam.position.z) ** 2));
      for (let i = 0; i < Math.min(near.length, SUBMIT_MAX); i++) {
        const L = near[i];
        env.lights.submit({ type: 'point', position: L, color: L.color, intensity: L.intensity * k, distance: L.radius, priority: L.kind === 'lamp' ? 1 : 0 });
      }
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
