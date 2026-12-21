// 별포 BYEOLPO — world/ground/ground.js (WP-D1, 시범 지구판)
// 노면 시스템: 젖은 아스팔트(웅덩이·빗방울 파문·평면 반사), 배수로, 노면 표시, 전봇대·가로등·전선.
// 지금은 world/district.js 의 옛골 시범 격자를 그린다. 절차적 도시 데이터가 완성되면 그 도로망으로 바꾼다.
//
// 평면 반사: 도로 상면이 전부 y = 0 이므로 카메라를 따라다니는 Reflector 하나로 모든 노면이 반사를 공유한다.
// high/ultra 티어에서만 켠다(반사 패스 = 반 해상도 씬 1회 추가). 그 아래는 환경맵 반사만.

import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getDistrict, GUTTER } from '../district.js';
import { rng, canvas, tex, heightToNormal } from '../../buildings/kit.js';

const SODIUM = new THREE.Color(1.0, 0.52, 0.18);
const REFLECT_SIZE = 700;
const POLE_H = 10.5;
const LAMP_Y = 7.3;

function asphaltTextures() {
  const N = 512;
  const rr = rng(101);
  const col = canvas(N, N), hc = canvas(N, N), rc = canvas(N, N);
  const c = col.getContext('2d'), h = hc.getContext('2d'), r = rc.getContext('2d');
  c.fillStyle = '#2a2a2b'; c.fillRect(0, 0, N, N);
  h.fillStyle = '#808080'; h.fillRect(0, 0, N, N);
  r.fillStyle = '#b0b0b0'; r.fillRect(0, 0, N, N);
  for (let i = 0; i < 26000; i++) {
    const x = rr.next() * N, y = rr.next() * N, s = rr.range(0.6, 2.6), v = rr.next();
    const g = v < 0.55 ? rr.int(18, 34) : rr.int(55, 92);
    c.fillStyle = `rgb(${g},${g},${g + 2})`;
    c.beginPath(); c.arc(x, y, s, 0, 6.283); c.fill();
    h.fillStyle = `rgba(255,255,255,${0.25 + 0.4 * rr.next()})`;
    h.beginPath(); h.arc(x, y, s * 0.9, 0, 6.283); h.fill();
    const rv = v < 0.55 ? 220 : 120;
    r.fillStyle = `rgba(${rv},${rv},${rv},0.5)`;
    r.fillRect(x - s / 2, y - s / 2, s, s);
  }
  c.strokeStyle = 'rgba(8,8,8,0.55)'; h.strokeStyle = 'rgba(0,0,0,0.8)';
  for (let i = 0; i < 14; i++) {
    let x = rr.next() * N, y = rr.next() * N;
    c.lineWidth = h.lineWidth = rr.range(0.6, 1.6);
    c.beginPath(); h.beginPath(); c.moveTo(x, y); h.moveTo(x, y);
    for (let k = 0; k < 12; k++) { x += rr.range(-14, 14); y += rr.range(-14, 14); c.lineTo(x, y); h.lineTo(x, y); }
    c.stroke(); h.stroke();
  }
  return {
    map: tex(col, { repeat: true, aniso: 16 }),
    normalMap: tex(heightToNormal(hc, 3.5), { srgb: false, repeat: true, aniso: 16 }),
    roughnessMap: tex(rc, { srgb: false, repeat: true, aniso: 16 }),
  };
}

// 노면 셰이더 조각(웅덩이·파문·젖음·평면 반사). showcase/yetgol.js 와 같은 식.
const GROUND_PARS = /* glsl */`
  uniform sampler2D tReflect; uniform float uTime; uniform float uWetness; uniform float uPlanar;
  varying vec4 vReflUv; varying vec3 vGWorld;
  float gh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float gn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(gh(i),gh(i+vec2(1,0)),f.x), mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x), f.y); }
  float gfbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*gn(p); p=p*2.07+11.3; a*=0.5; } return s; }
  vec2 ripple(vec2 p, float t){
    vec2 cell = floor(p), f = fract(p);
    float h = gh(cell);
    vec2 c = vec2(gh(cell + 3.7), gh(cell + 9.1)) * 0.6 + 0.2;
    float tt = fract(t * 1.1 + h);
    vec2 d = f - c; float r = length(d);
    float R = tt * 0.42, k = 38.0;
    float e = exp(-pow((r - R) * k, 2.0));
    float amp = (1.0 - tt) * (1.0 - tt);
    return d / max(r, 1e-3) * (-2.0 * k * k * (r - R) * e) * amp * 0.0016;
  }
  float gPuddle; vec2 gRip;`;

export default function create(ctx) {
  const headless = !!ctx.headless;
  const D = getDistrict();
  let mat = null, gutterMat = null, lineMat = null, whiteMat = null, poleMats = null, poolMat = null, haloMat = null;
  let reflector = null;
  const groundMeshes = new Set();
  const reflUniforms = {
    tReflect: { value: null }, uTexMatrix: { value: new THREE.Matrix4() }, uPlanar: { value: 0 },
  };
  const tmpM = new THREE.Matrix4();

  function makeMaterials() {
    const t = asphaltTextures();
    for (const k of ['map', 'normalMap', 'roughnessMap']) t[k].repeat.set(1 / 3.2, 1 / 3.2);
    mat = new THREE.MeshStandardMaterial({
      map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap,
      roughness: 1, metalness: 0, envMapIntensity: 0.35, normalScale: new THREE.Vector2(0.9, 0.9),
    });
    ctx.materials.register(mat);
    ctx.materials.patch(mat, 'ground.wet', (sh) => {
      sh.uniforms.tReflect = reflUniforms.tReflect;
      sh.uniforms.uTexMatrix = reflUniforms.uTexMatrix;
      sh.uniforms.uPlanar = reflUniforms.uPlanar;
      sh.uniforms.uTime = ctx.uniforms.uTime;
      sh.uniforms.uWetness = ctx.uniforms.uWetness;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uTexMatrix; varying vec4 vReflUv; varying vec3 vGWorld;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGWorld = (modelMatrix * vec4(position, 1.0)).xyz; vReflUv = uTexMatrix * vec4(vGWorld, 1.0);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + GROUND_PARS)
        .replace('#include <color_fragment>', `#include <color_fragment>
          {
            vec2 wp = vGWorld.xz;
            float macro = gfbm(wp * 0.11);
            float patchv = smoothstep(0.62, 0.64, gfbm(wp * 0.045 + 7.0));
            diffuseColor.rgb *= mix(0.8, 1.18, macro);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.62, patchv);
            float n = gfbm(wp * 0.28 + vec2(3.1, 0.0)) - patchv * 0.05;
            gPuddle = smoothstep(0.60, 0.66, n) * smoothstep(0.3, 0.9, uWetness);
            diffuseColor.rgb *= mix(1.0, mix(0.62, 0.30, gPuddle), uWetness);
            gRip = (ripple(wp * 2.6, uTime) + ripple(wp * 3.7 + 5.3, uTime * 1.23 + 0.4)) * step(0.05, uWetness);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, mix(roughnessFactor * 0.52, 0.035, gPuddle), uWetness);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            vec3 nw = normalize(vec3(-gRip.x * 30.0, 1.0, -gRip.y * 30.0));
            vec3 nv = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
            normal = normalize(mix(normal, nv, gPuddle));
          }`)
        .replace('#include <opaque_fragment>', `
          if (uPlanar > 0.5 && uWetness > 0.01) {
            vec3 V = normalize(cameraPosition - vGWorld);
            float F = 0.02 + 0.98 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
            vec2 uv = vReflUv.xy / vReflUv.w;
            vec3 nWorld = (vec4(normal, 0.0) * viewMatrix).xyz;
            uv += nWorld.xz * mix(0.045, 0.012, gPuddle) + gRip * 1.6 * gPuddle;
            float spread = mix(0.020, 0.0012, gPuddle);
            vec3 refl = vec3(0.0); float wsum = 0.0;
            for (int i = -4; i <= 4; i++) {
              float fi = float(i); float w = exp(-fi * fi * 0.18);
              refl += texture2D(tReflect, clamp(uv + vec2(fi * spread * 0.25, fi * spread), 0.001, 0.999)).rgb * w;
              wsum += w;
            }
            refl /= wsum;
            float k = mix(0.55, 1.0, gPuddle) * uWetness;
            outgoingLight = outgoingLight * (1.0 - F * k * 0.5) + refl * F * k;
          }
          #include <opaque_fragment>`);
    });

    gutterMat = ctx.materials.register(new THREE.MeshStandardMaterial({ color: 0x55534f, roughness: 0.35 }));
    lineMat = ctx.materials.register(new THREE.MeshStandardMaterial({ color: 0xd9a514, roughness: 0.3 }));
    whiteMat = ctx.materials.register(new THREE.MeshStandardMaterial({ color: 0xc8c8c0, roughness: 0.3 }));
    const cc = canvas(64, 256);
    const cx = cc.getContext('2d');
    cx.fillStyle = '#8d8b86'; cx.fillRect(0, 0, 64, 256);
    for (let i = 0; i < 9; i++) { cx.fillStyle = 'rgba(240,240,230,0.5)'; cx.fillRect(0, 150 + i * 4, 64, 2); }
    poleMats = {
      concrete: ctx.materials.register(new THREE.MeshStandardMaterial({ map: tex(cc), roughness: 0.65 })),
      dark: ctx.materials.register(new THREE.MeshStandardMaterial({ color: 0x232426, roughness: 0.6, metalness: 0.5 })),
      ins: ctx.materials.register(new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.3 })),
      trans: ctx.materials.register(new THREE.MeshStandardMaterial({ color: 0x8e9599, roughness: 0.45, metalness: 0.4 })),
      wire: ctx.materials.register(new THREE.MeshStandardMaterial({ color: 0x101112, roughness: 0.5, metalness: 0.3 })),
      bulb: new THREE.MeshBasicMaterial({ color: SODIUM.clone().multiplyScalar(45) }),
    };
    ctx.materials.register(poleMats.bulb);
    // 바닥 빛 웅덩이(가산 데칼): 가까운 몇 개만 실제 광원을 받으니, 먼 가로등도 노면을 밝혀 보이게 한다
    const pc = canvas(128, 128);
    const px = pc.getContext('2d');
    const pg = px.createRadialGradient(64, 64, 0, 64, 64, 64);
    pg.addColorStop(0, 'rgba(255,255,255,1)'); pg.addColorStop(0.5, 'rgba(255,255,255,0.35)'); pg.addColorStop(1, 'rgba(255,255,255,0)');
    px.fillStyle = pg; px.fillRect(0, 0, 128, 128);
    const poolTex = tex(pc);
    poolMat = new THREE.MeshBasicMaterial({ map: poolTex, color: SODIUM.clone().multiplyScalar(0.18), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    haloMat = new THREE.MeshBasicMaterial({ map: poolTex, color: SODIUM.clone().multiplyScalar(1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    ctx.materials.register(poolMat, { fog: true });
    ctx.materials.register(haloMat, { fog: true });
  }

  /** 가로등 밝기(밤에만). 광원 풀 배정과 데칼 밝기에 쓴다. */
  const cityLights = () => ctx.uniforms.uCityLights.value;

  // 타일 하나의 노면 장식(배수로·차선·횡단보도·전봇대·전선)을 재질별로 모은다
  function* buildDetails(tile, level, add, lights) {
    const inTile = (x, z) => x >= tile.x0 && x < tile.x1 && z >= tile.z0 && z < tile.z1;
    // 배수로: 블록 가장자리 띠(타일 경계로 자른다)
    for (const b of D.blocks) {
      const segs = [
        [b.x0 - GUTTER, b.x1 + GUTTER, b.z0 - GUTTER, b.z0], [b.x0 - GUTTER, b.x1 + GUTTER, b.z1, b.z1 + GUTTER],
        [b.x0 - GUTTER, b.x0, b.z0, b.z1], [b.x1, b.x1 + GUTTER, b.z0, b.z1],
      ];
      for (const [ax, bx, az, bz] of segs) {
        const x0 = Math.max(ax, tile.x0), x1 = Math.min(bx, tile.x1), z0 = Math.max(az, tile.z0), z1 = Math.min(bz, tile.z1);
        if (x1 - x0 < 0.01 || z1 - z0 < 0.01) continue;
        add(gutterMat, new THREE.BoxGeometry(x1 - x0, 0.08, z1 - z0).translate((x0 + x1) / 2, 0.04, (z0 + z1) / 2));
      }
      // 블록 안쪽(건물 사이 빈 땅)은 콘크리트 판으로 덮는다
      const ix0 = Math.max(b.x0, tile.x0), ix1 = Math.min(b.x1, tile.x1), iz0 = Math.max(b.z0, tile.z0), iz1 = Math.min(b.z1, tile.z1);
      if (ix1 - ix0 > 0.01 && iz1 - iz0 > 0.01) add(gutterMat, new THREE.BoxGeometry(ix1 - ix0, 0.1, iz1 - iz0).translate((ix0 + ix1) / 2, 0.05, (iz0 + iz1) / 2));
    }
    yield;
    // 간선: 중앙 황색 복선, 교차로 횡단보도
    for (const s of D.streets) {
      if (!s.main) continue;
      for (let t = s.from; t < s.to; t += 4) {
        const crossing = (s.axis === 'z' ? D.zs : D.xs).some((c) => Math.abs(t + 2 - c) < 9);
        if (crossing) continue;
        for (const o of [-0.12, 0.12]) {
          const x = s.axis === 'z' ? s.c + o : t + 2, z = s.axis === 'z' ? t + 2 : s.c + o;
          if (!inTile(x, z)) continue;
          add(lineMat, s.axis === 'z' ? new THREE.BoxGeometry(0.12, 0.01, 4).translate(x, 0.006, z) : new THREE.BoxGeometry(4, 0.01, 0.12).translate(x, 0.006, z));
        }
      }
      for (const c of s.axis === 'z' ? D.zs : D.xs) {
        for (const sgn of [-1, 1]) {
          const along = c + sgn * (s.axis === 'z' ? (c === 8 ? 7 : 4) + 2.2 : (c === 10 ? 7 : 4) + 2.2);
          for (let k = -s.w / 2 + 0.8; k < s.w / 2 - 0.5; k += 0.9) {
            const x = s.axis === 'z' ? s.c + k : along, z = s.axis === 'z' ? along : s.c + k;
            if (!inTile(x, z)) continue;
            add(whiteMat, s.axis === 'z' ? new THREE.BoxGeometry(0.45, 0.01, 3).translate(x, 0.007, z) : new THREE.BoxGeometry(3, 0.01, 0.45).translate(x, 0.007, z));
          }
        }
      }
    }
    yield;
    // 전봇대·가로등
    const tips = [];
    for (let i = 0; i < D.poles.length; i++) {
      const p = D.poles[i];
      if (!inTile(p.x, p.z)) continue;
      const ry = Math.atan2(p.ax, p.az);     // 로컬 +Z = 도로 중앙 방향
      const m4 = new THREE.Matrix4().makeRotationY(ry).setPosition(p.x, 0, p.z);
      const put = (m, geo) => add(m, geo.applyMatrix4(m4));
      put(poleMats.concrete, new THREE.CylinderGeometry(0.13, 0.2, POLE_H, 10).translate(0, POLE_H / 2, 0));
      put(poleMats.dark, new THREE.BoxGeometry(2.2, 0.1, 0.1).translate(0, 9.9, 0));
      for (const dx of [-0.95, 0, 0.95]) put(poleMats.ins, new THREE.CylinderGeometry(0.05, 0.07, 0.22, 6).translate(dx, 10.06, 0));
      if ((i * 7) % 5 < 3) put(poleMats.trans, new THREE.CylinderGeometry(0.32, 0.32, 0.95, 12).translate(0, 8.1, -0.42));
      if (level === 0 || level === 1) {
        put(poleMats.dark, new THREE.CylinderGeometry(0.04, 0.05, 1.7, 6).rotateX(Math.PI / 2).translate(0, LAMP_Y + 0.05, 0.85));
        put(poleMats.dark, new THREE.BoxGeometry(0.3, 0.14, 0.55).translate(0, LAMP_Y, 1.65));
        put(poleMats.bulb, new THREE.PlaneGeometry(0.22, 0.45).rotateX(Math.PI / 2).translate(0, LAMP_Y - 0.08, 1.65));
        const lx = p.x + p.ax * 1.65, lz = p.z + p.az * 1.65;
        add(poolMat, new THREE.PlaneGeometry(13, 13).rotateX(-Math.PI / 2).translate(lx, 0.02, lz));
        add(haloMat, new THREE.PlaneGeometry(1.6, 1.6).rotateX(Math.PI / 2).translate(lx, LAMP_Y - 0.12, lz));
        lights.push({ x: lx, y: LAMP_Y - 0.2, z: lz, color: SODIUM, intensity: 55, radius: 34, kind: 'lamp' });
      }
      tips.push({ i, p });
    }
    // 전선: 같은 도로의 다음 전봇대까지(시작 전봇대가 이 타일에 있을 때만 → 중복 없음)
    if (level === 0 || level === 1) {
      for (const { i, p } of tips) {
        const q = D.poles[i + 1];
        if (!q || q.street !== p.street) continue;
        for (const [ya, r, sag] of [[10.15, 0.012, 0.55], [10.15, 0.012, 0.6], [6.6, 0.03, 0.8], [6.35, 0.022, 0.9]]) {
          const a = new THREE.Vector3(p.x, ya, p.z), b = new THREE.Vector3(q.x, ya, q.z);
          const pts = [];
          for (let k = 0; k <= 12; k++) { const t = k / 12; const v = a.clone().lerp(b, t); v.y -= sag * 4 * t * (1 - t); pts.push(v); }
          add(poleMats.wire, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, r, 4, false));
        }
        // 건물 인입선 2가닥
        const rr = rng('drop' + i);
        for (let k = 0; k < 2; k++) {
          const sideSign = rr.chance(0.5) ? 1 : -1;
          const s = p.street;
          const target = s.axis === 'z'
            ? new THREE.Vector3(s.c + sideSign * (s.w / 2 + GUTTER), rr.range(4.5, 8), p.z + rr.range(-8, 8))
            : new THREE.Vector3(p.x + rr.range(-8, 8), rr.range(4.5, 8), s.c + sideSign * (s.w / 2 + GUTTER));
          const a = new THREE.Vector3(p.x, 6.5, p.z);
          const pts = [];
          for (let j = 0; j <= 8; j++) { const t = j / 8; const v = a.clone().lerp(target, t); v.y -= 0.4 * 4 * t * (1 - t); pts.push(v); }
          add(poleMats.wire, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.01, 4, false));
        }
      }
    }
  }

  const ground = {
    name: 'ground',
    get reflector() { return reflector; },

    async init() {
      const world = ctx.sys.world;
      world.setHeightProvider(() => 0);
      world.setSurfaceProvider(() => 'asphalt');
      if (!headless) {
        makeMaterials();
        if ((ctx.quality.tier === 'high' || ctx.quality.tier === 'ultra') && ctx.renderer) {
          const v = ctx.viewport;
          reflector = new Reflector(new THREE.PlaneGeometry(REFLECT_SIZE, REFLECT_SIZE), {
            textureWidth: Math.max(256, Math.floor(v.width * v.dpr * 0.5)), textureHeight: Math.max(256, Math.floor(v.height * v.dpr * 0.5)),
            clipBias: 0.002, multisample: 0,
          });
          reflector.name = 'ground.reflector';
          reflector.rotation.x = -Math.PI / 2;
          reflector.position.y = 0;
          reflector.material.colorWrite = false;
          reflector.material.depthWrite = false;
          reflector.renderOrder = -5;
          reflector.frustumCulled = false;
          const orig = reflector.onBeforeRender;
          const texM = reflector.material.uniforms.textureMatrix.value;
          reflector.onBeforeRender = function (r, sc, cam) {
            if (ctx.uniforms.uWetness.value < 0.01) return;
            for (const m of groundMeshes) m.visible = false;
            orig.call(this, r, sc, cam);
            for (const m of groundMeshes) m.visible = true;
            reflUniforms.uTexMatrix.value.multiplyMatrices(texM, tmpM.copy(reflector.matrixWorld).invert());
          };
          reflUniforms.tReflect.value = reflector.getRenderTarget().texture;
          reflUniforms.uPlanar.value = 1;
          ctx.scene.add(reflector);
        }
      }

      world.registerLayer({
        name: 'ground',
        levels: [0, 1, 2],
        *build(tile, level) {
          const size = tile.x1 - tile.x0;
          const group = new THREE.Group();
          group.name = 'ground:' + tile.key;
          const buckets = new Map();
          const add = (m, geo) => {
            for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
            const g = geo.index ? geo.toNonIndexed() : geo;
            const b = buckets.get(m) || [];
            b.push(g);
            buckets.set(m, b);
          };
          const lights = [];
          if (mat) {
            const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), mat);
            plane.position.set(tile.cx, 0, tile.cz);
            plane.receiveShadow = true;
            // 월드 좌표 기반 UV: 타일 경계에서 무늬가 이어진다
            const uv = plane.geometry.attributes.uv, pos = plane.geometry.attributes.position;
            for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + tile.cx), -(pos.getZ(i) + tile.cz));
            plane.matrixAutoUpdate = false;
            plane.updateMatrix();
            group.add(plane);
            groundMeshes.add(plane);
            yield;
            yield* buildDetails(tile, level, add, lights);
            for (const [m, geos] of buckets) {
              const merged = mergeGeometries(geos, false);
              for (const gg of geos) gg.dispose();
              if (!merged) continue;
              const mesh = new THREE.Mesh(merged, m);
              mesh.matrixAutoUpdate = false;
              mesh.receiveShadow = true;
              mesh.castShadow = m !== poolMat && m !== haloMat;
              group.add(mesh);
            }
          }
          return {
            object3d: group,
            colliders(sg) {
              sg.addBox({ x: tile.cx, y: -0.5, z: tile.cz, hx: size / 2, hy: 0.5, hz: size / 2, userData: { type: 'ground', surface: 'asphalt' } });
              for (const p of D.poles) {
                if (p.x >= tile.x0 && p.x < tile.x1 && p.z >= tile.z0 && p.z < tile.z1) sg.addCylinder({ x: p.x, y: POLE_H / 2, z: p.z, halfHeight: POLE_H / 2, radius: 0.18, userData: { type: 'prop' } });
              }
            },
            lights,
            dispose() {
              group.traverse((o) => { if (o.isMesh) { groundMeshes.delete(o); o.geometry.dispose(); } });
            },
          };
        },
      });
    },

    update() {
      const k = cityLights();
      if (poolMat) poolMat.color.copy(SODIUM).multiplyScalar(0.18 * k);
      if (haloMat) haloMat.color.copy(SODIUM).multiplyScalar(1.6 * k);
      if (poleMats) poleMats.bulb.color.copy(SODIUM).multiplyScalar(0.3 + 45 * k);
    },

    lateUpdate() {
      if (reflector && ctx.camera) {
        reflector.position.x = Math.round(ctx.camera.position.x);
        reflector.position.z = Math.round(ctx.camera.position.z);
        reflector.updateMatrixWorld();
      }
    },

    onResize() {
      if (!reflector) return;
      const v = ctx.viewport;
      reflector.getRenderTarget().setSize(Math.max(256, Math.floor(v.width * v.dpr * 0.5)), Math.max(256, Math.floor(v.height * v.dpr * 0.5)));
    },

    dispose() {
      if (reflector) { ctx.scene.remove(reflector); reflector.dispose(); reflector = null; }
      ctx.sys.world.setHeightProvider(null);
      ctx.sys.world.setSurfaceProvider(null);
    },
  };
  return ground;
}
