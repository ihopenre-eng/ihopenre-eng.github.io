// 별포 BYEOLPO — _stubs/ground.js
// Stub of system `ground` (GAME_PROMPT §9.D1, §9.S1, §13.8, §13.17): a flat, grid-textured
// plane with a static collider on every tile, plus the TEST YARD next to the origin — ramps,
// a curb, stairs, a jump, walls, a pile of dynamic boxes and three surface pads — which is
// what vehicles, characters and the camera are tried on before the city exists.
//
// It registers the single height / surface provider slot of the world (§13.8), delegating to
// `city.groundY` / `city.surfaceAt` outside the yard.
//
// Other work packages reuse the yard in their own harnesses and Node tests:
//   import { buildTestYard, YARD, yardHeightAt } from '../src/_stubs/ground.js';
//   const yard = buildTestYard({ colliders: ctx.physics.staticGroup(), physics: ctx.physics });
//
// Yard map (tile 0,0; +X east, +Z south; a heading of 0 looks along +Z):
//   apron  x 4..20,  z 4..20     flat, the spawn points of the stub city are here
//   A      x 22..30, z 30..53    10° ramp up, 1.5 m deck, 10° ramp down
//   B      x 34..42, z 30..47    20° ramp up, 2 m deck, 20° ramp down
//   C      x 46..56, z 30..44    0.15 m curb slab
//   D      x 60..64, z 30..38.6  12 steps of 0.17 × 0.30 m, 2.04 m landing
//   E      x 70..78, z 60..67    15° jump ramp (run-up from z = 0), nothing behind it
//   walls  z 104                 3 m wall (x 22..42) and 1 m wall (x 46..56)
//   boxes  x 86..97, z 34        pyramid of ten 0.8 m crates + six 0.5 m crates (dynamic)
//   pads   z 52..60              grass (x 86..94), sand (x 96..104), dirt (x 106..114)

import {
  Group, Mesh, PlaneGeometry, BoxGeometry, BufferGeometry, Float32BufferAttribute,
  MeshStandardMaterial, Color,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TILE = 128;
/** metres covered by one repeat of the grid texture (divides the tile size) */
const GRID_METRES = 16;
const GRID_PX = 512;
const GROUND_SURFACE = 'asphalt';
const COLLIDER_HALF_THICKNESS = 1;
const PAD_TOP = 0.02;
const CRATE_DENSITY = 45; // kg/m³: a 0.8 m crate weighs about 23 kg — a car goes through the pile

const DEG = Math.PI / 180;
const RAMP_A = { angle: 10, height: 1.5, deck: 6 };
const RAMP_B = { angle: 20, height: 2.0, deck: 6 };
const STAIRS = { steps: 12, rise: 0.17, run: 0.3, landing: 5 };
const KICKER = { angle: 15, length: 7 };

const COLORS = {
  ground: 0x5b5f66, groundMid: 0x565b63, groundFar: 0x5a5f68, line: '#7d838d', lineMajor: '#9aa1ac',
  rampA: 0x3fa89c, rampB: 0x2c8a82, curb: 0xb9b6ad, stairs: 0xd7a24c, kicker: 0xd8695e, wall: 0xd8d5cc,
  crate: 0xb88a57, crateSmall: 0x8f6a43, grass: 0x5f8f4a, sand: 0xd4c08a, dirt: 0x7a5a3c, label: '#F2F0EA',
};

/**
 * @typedef {Object} YardFeature
 * @property {string} id
 * @property {'box'|'ramp'|'stairs'} kind
 * @property {number} x0 @property {number} x1 @property {number} z0 @property {number} z1   footprint (yard-local metres)
 * @property {number} [top]         box: height of the top face
 * @property {number} [h0]          ramp: height at z0
 * @property {number} [h1]          ramp: height at z1
 * @property {number} [rise]        stairs: step height
 * @property {number} [run]         stairs: step depth (along +z)
 * @property {number} [steps]
 * @property {boolean} walkable     counts as ground for heightAt (walls do not)
 * @property {string} surface
 * @property {'ground'|'building'} type   collider userData.type
 * @property {keyof typeof COLORS} color
 * @property {string} [label]       painted on the ground in front of the feature
 */

function layout() {
  /** @type {YardFeature[]} */
  const f = [];
  const box = (id, x0, x1, z0, z1, top, color, extra) => f.push({ id, kind: 'box', x0, x1, z0, z1, top, walkable: true, surface: 'concrete', type: 'ground', color, ...extra });
  const ramp = (id, x0, x1, z0, z1, h0, h1, color, extra) => f.push({ id, kind: 'ramp', x0, x1, z0, z1, h0, h1, walkable: true, surface: 'concrete', type: 'ground', color, ...extra });

  // A / B: ramp up → deck → ramp down
  for (const [id, def, x0, color] of /** @type {any[]} */ ([['A', RAMP_A, 22, 'rampA'], ['B', RAMP_B, 34, 'rampB']])) {
    const len = def.height / Math.tan(def.angle * DEG);
    const z0 = 30;
    ramp('ramp' + id + '.up', x0, x0 + 8, z0, z0 + len, 0, def.height, color, { label: def.angle + '°' });
    box('ramp' + id + '.deck', x0, x0 + 8, z0 + len, z0 + len + def.deck, def.height, color);
    ramp('ramp' + id + '.down', x0, x0 + 8, z0 + len + def.deck, z0 + 2 * len + def.deck, def.height, 0, color);
  }
  // C: curb
  box('curb', 46, 56, 30, 44, 0.15, 'curb', { label: '0.15 m' });
  // D: stairs + landing
  const stairsLen = STAIRS.steps * STAIRS.run;
  f.push({ id: 'stairs', kind: 'stairs', x0: 60, x1: 64, z0: 30, z1: 30 + stairsLen, rise: STAIRS.rise, run: STAIRS.run, steps: STAIRS.steps, walkable: true, surface: 'concrete', type: 'ground', color: 'stairs', label: STAIRS.rise + ' × ' + STAIRS.steps });
  box('stairs.landing', 60, 64, 30 + stairsLen, 30 + stairsLen + STAIRS.landing, STAIRS.steps * STAIRS.rise, 'stairs');
  // E: jump
  ramp('kicker', 70, 78, 60, 60 + KICKER.length, 0, KICKER.length * Math.tan(KICKER.angle * DEG), 'kicker', { label: KICKER.angle + '°' });
  // walls: obstacles, not ground
  box('wall.high', 22, 42, 104, 104.6, 3, 'wall', { walkable: false, type: 'building' });
  box('wall.low', 46, 56, 104, 104.4, 1, 'wall', { walkable: false, type: 'building' });
  // surface pads
  box('pad.grass', 86, 94, 52, 60, PAD_TOP, 'grass', { surface: 'grass' });
  box('pad.sand', 96, 104, 52, 60, PAD_TOP, 'sand', { surface: 'sand' });
  box('pad.dirt', 106, 114, 52, 60, PAD_TOP, 'dirt', { surface: 'dirt' });
  return f;
}

function crates() {
  /** @type {Array<{x: number, y: number, z: number, size: number, color: keyof typeof COLORS}>} */
  const out = [];
  const s = 0.8;
  const gap = 0.02;
  for (let row = 0; row < 4; row++) {
    const n = 4 - row;
    for (let i = 0; i < n; i++) out.push({ x: 88 + (i - (n - 1) / 2) * (s + gap), y: s / 2 + row * s, z: 34, size: s, color: 'crate' });
  }
  const t = 0.5;
  for (let level = 0; level < 3; level++) for (let i = 0; i < 2; i++) out.push({ x: 96 + i * (t + gap), y: t / 2 + level * t, z: 34, size: t, color: 'crateSmall' });
  return out;
}

/** Layout of the test yard in yard-local metres (the stub ground puts its origin at the world origin). */
export const YARD = Object.freeze({
  tile: Object.freeze({ ix: 0, iz: 0 }),
  apron: Object.freeze({ x0: 4, x1: 20, z0: 4, z1: 20 }),
  features: Object.freeze(layout().map((x) => Object.freeze(x))),
  crates: Object.freeze(crates().map((x) => Object.freeze(x))),
});

function featureHeight(f, x, z) {
  if (x < f.x0 || x > f.x1 || z < f.z0 || z > f.z1) return -Infinity;
  if (f.kind === 'box') return /** @type {number} */ (f.top);
  if (f.kind === 'ramp') return f.h0 + ((f.h1 - f.h0) * (z - f.z0)) / (f.z1 - f.z0);
  const i = Math.min(f.steps - 1, Math.floor((z - f.z0) / f.run));
  return (i + 1) * f.rise;
}

/** Height of the yard's walkable surface at yard-local (x, z); 0 on open ground. */
export function yardHeightAt(x, z) {
  let h = 0;
  const fs = YARD.features;
  for (let i = 0; i < fs.length; i++) {
    if (!fs[i].walkable) continue;
    const y = featureHeight(fs[i], x, z);
    if (y > h) h = y;
  }
  return h;
}

/** Surface of the yard at yard-local (x, z), or null on open ground. */
export function yardSurfaceAt(x, z) {
  let h = 0;
  let s = null;
  const fs = YARD.features;
  for (let i = 0; i < fs.length; i++) {
    if (!fs[i].walkable) continue;
    const y = featureHeight(fs[i], x, z);
    if (y > h) {
      h = y;
      s = fs[i].surface;
    }
  }
  return s;
}

// ---- geometry ---------------------------------------------------------------------------------

function boxGeometry(x0, x1, z0, z1, y0, y1) {
  const g = new BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}

/** Wedge whose top goes from h0 at z0 to h1 at z1 (flat shaded, bottom at y = 0). */
function rampGeometry(f) {
  const { x0, x1, z0, z1, h0, h1 } = f;
  const p = [];
  const quad = (a, b, c, d) => p.push(...a, ...b, ...c, ...a, ...c, ...d);
  const A = [x0, 0, z0], B = [x1, 0, z0], C = [x1, 0, z1], D = [x0, 0, z1];
  const At = [x0, h0, z0], Bt = [x1, h0, z0], Ct = [x1, h1, z1], Dt = [x0, h1, z1];
  quad(At, Dt, Ct, Bt);          // top (slope)
  quad(A, B, C, D);              // bottom
  quad(D, C, Ct, Dt);            // +z end
  quad(B, A, At, Bt);            // −z end
  quad(A, D, Dt, At);            // −x side
  quad(C, B, Bt, Ct);            // +x side
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  g.setAttribute('uv', new Float32BufferAttribute(new Float32Array((p.length / 3) * 2), 2));
  return g;
}

function stairsGeometry(f) {
  const parts = [];
  for (let i = 0; i < f.steps; i++) parts.push(boxGeometry(f.x0, f.x1, f.z0 + i * f.run, f.z0 + (i + 1) * f.run, 0, (i + 1) * f.rise));
  const g = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return g;
}

function rampPoints(f, ox, oz) {
  const { x0, x1, z0, z1, h0, h1 } = f;
  const pts = [];
  for (const [x, z, h] of [[x0, z0, h0], [x1, z0, h0], [x0, z1, h1], [x1, z1, h1]]) {
    pts.push(ox + x, 0, oz + z);
    if (h > 1e-6) pts.push(ox + x, h, oz + z);
  }
  return new Float32Array(pts);
}

/**
 * Build the test yard.
 *
 * @param {any} target  where it goes. Either
 *        a THREE.Object3D (the meshes are added to it), or
 *        a static collider group from `physics.staticGroup()` (the colliders are added to it), or
 *        `{ object3d?, colliders?, physics?, materials?, texgen? }` for any combination.
 *        `physics` (ctx.physics) adds the dynamic crates, `materials` (ctx.materials) registers
 *        the yard materials, `texgen` (ctx.texgen) paints the labels.
 * @param {{origin?: {x: number, z: number}, physics?: any, materials?: any, texgen?: any, dynamic?: boolean}} [opts]
 *        `origin` moves the yard (default: yard-local = world). `dynamic: false` leaves the crates out.
 * @returns {{object3d: Group|null, features: readonly YardFeature[],
 *            crates: Array<{body: any, mesh: Mesh|null, size: number, home: {x: number, y: number, z: number}}>,
 *            heightAt: (x: number, z: number) => number, surfaceAt: (x: number, z: number) => string|null,
 *            addColliders: (group: any, physics?: any) => void,
 *            update: () => void, reset: () => void, dispose: () => void}}
 *          `addColliders` adds the static colliders (and, given ctx.physics, the crates) later —
 *          a tile layer calls it from `Built.colliders`. `update()` copies the crate poses to
 *          their meshes once per frame. `dispose()` removes meshes and crates; the static group
 *          belongs to whoever created it.
 */
export function buildTestYard(target, opts = {}) {
  /** @type {any} */
  let parent = null;
  let colliders = null;
  if (target && target.isObject3D) parent = target;
  else if (target && typeof target.addBox === 'function') colliders = target;
  else if (target) {
    parent = target.object3d || null;
    colliders = target.colliders || null;
  }
  let physics = opts.physics || (target && target.physics) || null;
  const materials = opts.materials || (target && target.materials) || null;
  const texgen = opts.texgen || (target && target.texgen) || null;
  const ox = (opts.origin && opts.origin.x) || 0;
  const oz = (opts.origin && opts.origin.z) || 0;
  /** @type {Array<{dispose: () => void}>} */
  const disposables = [];
  /** @type {Group|null} */
  let root = null;

  /** @type {Map<string, MeshStandardMaterial>} */
  const mats = new Map();
  const mat = (key) => {
    let m = mats.get(key);
    if (!m) {
      m = new MeshStandardMaterial({ color: new Color(COLORS[key]), roughness: 0.88, metalness: 0 });
      m.name = 'yard.' + key;
      if (materials) materials.register(m);
      mats.set(key, m);
      disposables.push(m);
    }
    return m;
  };

  if (parent) {
    root = new Group();
    root.name = 'testYard';
    root.position.set(ox, 0, oz);
    for (const f of YARD.features) {
      const g = f.kind === 'ramp' ? rampGeometry(f) : f.kind === 'stairs' ? stairsGeometry(f) : boxGeometry(f.x0, f.x1, f.z0, f.z1, 0, /** @type {number} */ (f.top));
      disposables.push(g);
      const mesh = new Mesh(g, mat(f.color));
      mesh.name = 'yard.' + f.id;
      mesh.castShadow = f.top === undefined || f.top > 0.05;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      root.add(mesh);

      if (f.label && texgen) {
        // painted label on the ground in front of the feature (numbers only: no language)
        const tex = texgen.canvas(256, 128, (c, w, h) => {
          c.clearRect(0, 0, w, h);
          c.fillStyle = COLORS.label;
          c.font = '700 84px system-ui, sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(/** @type {string} */ (f.label), w / 2, h / 2 + 4);
        }, { colorSpace: 'srgb', mipmaps: true, wrap: 'clamp', name: 'yard.label.' + f.id });
        const lm = new MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.35, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
        lm.name = 'yard.label';
        if (materials) materials.register(lm);
        const lg = new PlaneGeometry(4, 2);
        lg.rotateX(-Math.PI / 2);
        lg.rotateY(Math.PI); // readable when approaching along +z
        const label = new Mesh(lg, lm);
        label.name = 'yard.label.' + f.id;
        label.position.set((f.x0 + f.x1) / 2, 0.012, f.z0 - 2.2);
        label.matrixAutoUpdate = false;
        label.updateMatrix();
        label.receiveShadow = true;
        root.add(label);
        disposables.push(tex, lm, lg);
      }
    }
    root.updateMatrixWorld(true);
    parent.add(root);
  }

  /** @type {Array<{body: any, mesh: Mesh|null, size: number, home: {x: number, y: number, z: number}}>} */
  const dyn = [];

  function addColliders(group, phys) {
    if (group) {
      for (const f of YARD.features) {
        const userData = { type: f.type, surface: f.surface };
        if (f.kind === 'box') {
          const top = /** @type {number} */ (f.top);
          // thin pads sit on the ground box below them: give them real thickness downwards
          const y0 = top < 0.1 ? top - 1 : 0;
          group.addBox({ x: ox + (f.x0 + f.x1) / 2, y: (y0 + top) / 2, z: oz + (f.z0 + f.z1) / 2, hx: (f.x1 - f.x0) / 2, hy: (top - y0) / 2, hz: (f.z1 - f.z0) / 2, userData });
        } else if (f.kind === 'ramp') {
          group.addConvex(rampPoints(f, ox, oz), userData);
        } else {
          for (let i = 0; i < f.steps; i++) {
            const top = (i + 1) * f.rise;
            group.addBox({ x: ox + (f.x0 + f.x1) / 2, y: top / 2, z: oz + f.z0 + (i + 0.5) * f.run, hx: (f.x1 - f.x0) / 2, hy: top / 2, hz: f.run / 2, userData });
          }
        }
      }
    }
    if (phys) physics = phys;
    if (!physics || opts.dynamic === false || dyn.length > 0) return;
    const R = physics.RAPIER;
    /** @type {Map<number, BoxGeometry>} */
    const geos = new Map();
    for (const c of YARD.crates) {
      const home = { x: ox + c.x, y: c.y, z: oz + c.z };
      const body = physics.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(home.x, home.y, home.z).setCanSleep(true));
      const h = c.size / 2;
      const col = physics.world.createCollider(
        R.ColliderDesc.cuboid(h, h, h).setDensity(CRATE_DENSITY).setFriction(0.7).setRestitution(0.05)
          .setCollisionGroups(physics.groups(physics.G.PROP, physics.MASK.PROP)),
        body,
      );
      let mesh = null;
      if (root) {
        let g = geos.get(c.size);
        if (!g) {
          g = new BoxGeometry(c.size, c.size, c.size);
          geos.set(c.size, g);
          disposables.push(g);
        }
        mesh = new Mesh(g, mat(c.color));
        mesh.name = 'yard.crate';
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.position.set(c.x, c.y, c.z);
        root.add(mesh);
      }
      const entry = { body, mesh, size: c.size, home };
      physics.setUserData(col, { type: 'prop', ref: entry, surface: 'wood' });
      physics.track(body);
      dyn.push(entry);
    }
  }
  if (colliders || physics) addColliders(colliders, physics);

  const pos = { x: 0, y: 0, z: 0 };
  const quat = { x: 0, y: 0, z: 0, w: 1 };
  return {
    object3d: root,
    features: YARD.features,
    crates: dyn,
    heightAt: (x, z) => yardHeightAt(x - ox, z - oz),
    surfaceAt: (x, z) => yardSurfaceAt(x - ox, z - oz),
    addColliders,
    update() {
      for (let i = 0; i < dyn.length; i++) {
        const d = dyn[i];
        if (!d.mesh || d.body.isSleeping()) continue;
        if (!physics.interpolated(d.body, pos, quat)) continue;
        d.mesh.position.set(pos.x - ox, pos.y, pos.z - oz);
        d.mesh.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      }
    },
    /** put the crates back on their pile */
    reset() {
      for (const d of dyn) {
        d.body.setTranslation(d.home, true);
        d.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        d.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        d.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        physics.resetInterpolation(d.body);
        if (d.mesh) {
          d.mesh.position.set(d.home.x - ox, d.home.y, d.home.z - oz);
          d.mesh.quaternion.set(0, 0, 0, 1);
        }
      }
    },
    dispose() {
      for (const d of dyn) physics.removeBody(d.body);
      dyn.length = 0;
      if (root && root.parent) root.parent.remove(root);
      for (const d of disposables) d.dispose();
      disposables.length = 0;
    },
  };
}

// ---- the system -------------------------------------------------------------------------------

export default function create(ctx) {
  /** @type {PlaneGeometry|null} */
  let plane = null;
  /** @type {MeshStandardMaterial[]} one per level */
  let levelMats = [];
  let gridTex = null;
  /** live yards (normally one: tile 0,0 at level 0 or 1) */
  const yards = new Set();

  function gridTexture() {
    const px = GRID_PX / GRID_METRES;
    return ctx.texgen.canvas(GRID_PX, GRID_PX, (c, w, h) => {
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, w, h);
      // fine speckle so the plane does not look like a flat fill up close
      const img = c.getImageData(0, 0, w, h);
      let seed = 1234567;
      for (let i = 0; i < img.data.length; i += 4) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const v = 232 + ((seed >>> 24) % 24);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      }
      c.putImageData(img, 0, 0);
      const line = (pos, width, style, vertical) => {
        c.fillStyle = style;
        if (vertical) c.fillRect(pos - width / 2, 0, width, h);
        else c.fillRect(0, pos - width / 2, w, width);
      };
      for (let m = 0; m <= GRID_METRES; m++) {
        const major = m % 8 === 0;
        const mid = m % 4 === 0;
        const style = major ? 'rgba(255,255,255,0.95)' : mid ? 'rgba(255,255,255,0.5)' : 'rgba(40,44,52,0.28)';
        const width = major ? 4 : mid ? 2 : 1.5;
        line(m * px, width, style, true);
        line(m * px, width, style, false);
      }
    }, { colorSpace: 'srgb', mipmaps: true, wrap: 'repeat', name: 'ground.grid' });
  }

  function ensureShared() {
    if (plane) return;
    plane = new PlaneGeometry(TILE, TILE);
    plane.rotateX(-Math.PI / 2);
    gridTex = gridTexture();
    gridTex.repeat.set(TILE / GRID_METRES, TILE / GRID_METRES);
    const make = (name, color, map) => {
      const m = new MeshStandardMaterial({ color: new Color(color), map, roughness: 0.92, metalness: 0 });
      m.name = name;
      return ctx.materials.register(m, { tags: ['ground'] });
    };
    // the three levels differ a little on purpose: the streaming rings are visible in a screenshot
    levelMats = [make('ground.L0', COLORS.ground, gridTex), make('ground.L1', COLORS.groundMid, gridTex), make('ground.L2', COLORS.groundFar, null)];
  }

  function cityCall(method, x, z, yHint, fallback) {
    const c = ctx.sys.city;
    if (!c || typeof c[method] !== 'function') return fallback;
    const v = c[method](x, z, yHint);
    return v === undefined || v === null ? fallback : v;
  }

  return {
    name: 'ground',
    isStub: true,

    init() {
      const world = ctx.sys.world;
      world.registerLayer({
        name: 'ground',
        levels: [0, 1, 2],
        *build(tile, level) {
          ensureShared();
          yield;
          const mesh = new Mesh(/** @type {PlaneGeometry} */ (plane), levelMats[level]);
          mesh.name = 'ground.' + tile.key;
          mesh.position.set(tile.cx, 0, tile.cz);
          mesh.receiveShadow = true;
          mesh.matrixAutoUpdate = false;
          mesh.updateMatrix();
          return {
            object3d: mesh,
            colliders(group) {
              group.addBox({
                x: tile.cx, y: -COLLIDER_HALF_THICKNESS, z: tile.cz,
                hx: TILE / 2, hy: COLLIDER_HALF_THICKNESS, hz: TILE / 2,
                userData: { type: 'ground', surface: GROUND_SURFACE },
              });
            },
          };
        },
      });

      world.registerLayer({
        name: 'yard',
        levels: [0, 1],
        *build(tile) {
          if (tile.ix !== YARD.tile.ix || tile.iz !== YARD.tile.iz) return null;
          yield;
          const holder = new Group();
          holder.name = 'yard.' + tile.key;
          const yard = buildTestYard({ object3d: holder, materials: ctx.materials, texgen: ctx.texgen });
          yards.add(yard);
          return {
            object3d: holder,
            // level 0 only: static colliders + the dynamic crates
            colliders(group) {
              yard.addColliders(group, ctx.physics);
            },
            dispose() {
              yards.delete(yard);
              yard.dispose();
            },
          };
        },
      });

      world.setHeightProvider((x, z, yHint) => {
        const g = cityCall('groundY', x, z, yHint, 0);
        const y = yardHeightAt(x, z);
        return y > g ? y : g;
      });
      world.setSurfaceProvider((x, z, yHint) => yardSurfaceAt(x, z) || cityCall('surfaceAt', x, z, yHint, GROUND_SURFACE));
    },

    update() {
      for (const y of yards) y.update();
    },

    dispose() {
      for (const y of yards) y.dispose();
      yards.clear();
      if (plane) plane.dispose();
      if (gridTex) gridTex.dispose();
      for (const m of levelMats) m.dispose();
      plane = null;
      gridTex = null;
      levelMats = [];
    },
  };
}
