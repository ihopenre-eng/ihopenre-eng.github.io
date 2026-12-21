// Reference generator for the model pipeline (group "_sample").
//
//   node tools/build-models.mjs --group _sample        → assets/models/_sample/{cube,tube}.glb + manifest.json
//                                                         assets/textures/_sample/sample_tiles.png
//
// It is deliberately tiny, but touches every feature the pipeline promises to keep intact:
//   cube  - node hierarchy + names + userData, two materials on one mesh, vertex colours, a custom
//           "_ao" attribute, an embedded texture, LOD nodes (LOD0 / LOD1), an empty attach node and
//           two AnimationClips ("spin": rotation, "bob": position)
//   tube  - a SkinnedMesh with a bone chain and a "bend" clip
// Copy the structure, not the shapes.

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
const PALETTE = { navy: 0x0b1220, teal: 0x19c3b1, amber: 0xffb547, coral: 0xff5a4f, bone: 0xf2f0ea };
const CUBE_SIZE = 1.0;
const CUBE_RADIUS = 0.12;
const SPIN_SECONDS = 4;
const BOB_SECONDS = 1.2;
const TUBE = { height: 2.0, radius: 0.14, bones: 5, heightSegments: 24, radialSegments: 14 };
const BEND_SECONDS = 2;
const BEND_ANGLE = 0.38; // rad per joint at the extreme pose

export async function build({ THREE, addons, want }) {
  const items = [];
  if (want('cube')) items.push(makeCube(THREE, addons));
  if (want('tube')) items.push(makeTube(THREE));
  return items;
}

// ---------------------------------------------------------------------------------------------
// cube
// ---------------------------------------------------------------------------------------------
function tilesCanvas() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  g.fillStyle = '#d9d6cf';
  g.fillRect(0, 0, size, size);
  const cell = size / 4;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      // deterministic per-tile tint (no Math.random: builds must be reproducible)
      const v = 200 + (((x * 7 + y * 13) % 5) - 2) * 7;
      g.fillStyle = `rgb(${v}, ${v - 3}, ${v - 9})`;
      g.fillRect(x * cell + 2, y * cell + 2, cell - 4, cell - 4);
    }
  }
  // a five-pointed star so that flipped or rotated UVs are obvious
  g.fillStyle = '#19c3b1';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 44 : 19;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    g.lineTo(size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  g.fillStyle = '#ffb547';
  g.fillRect(24, size - 40, size - 48, 8);
  return canvas;
}

/** Adds "color" (albedo tint by height) and "_ao" (darker towards the ground contact). */
function addVertexData(THREE, geometry, halfHeight) {
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const ao = new Float32Array(position.count);
  const low = new THREE.Color(0.55, 0.57, 0.6);
  const high = new THREE.Color(0.86, 0.85, 0.82);
  const c = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const t = THREE.MathUtils.clamp((position.getY(i) + halfHeight) / (2 * halfHeight), 0, 1);
    c.copy(low).lerp(high, t);
    colors.set([c.r, c.g, c.b], i * 3);
    ao[i] = 0.45 + 0.55 * THREE.MathUtils.smoothstep(t, 0, 0.6);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // Custom attributes must start with "_". They are stored as _AO in the file and come back from
  // GLTFLoader in lower case: geometry.getAttribute('_ao').
  geometry.setAttribute('_ao', new THREE.BufferAttribute(ao, 1));
}

/** Splits a geometry into two material groups: faces pointing up or down → 1, the rest → 0. */
function groupByFacing(THREE, geometry) {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const normal = source.getAttribute('normal');
  const order = [[], []];
  for (let tri = 0; tri < normal.count / 3; tri++) {
    const ny = (normal.getY(tri * 3) + normal.getY(tri * 3 + 1) + normal.getY(tri * 3 + 2)) / 3;
    order[Math.abs(ny) > 0.9 ? 1 : 0].push(tri * 3, tri * 3 + 1, tri * 3 + 2);
  }
  source.setIndex([...order[0], ...order[1]]);
  source.clearGroups();
  source.addGroup(0, order[0].length, 0);
  source.addGroup(order[0].length, order[1].length, 1);
  return source;
}

function makeCube(THREE, addons) {
  const half = CUBE_SIZE / 2;
  const canvas = tilesCanvas();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.name = 'sample_tiles';

  const paint = new THREE.MeshStandardMaterial({ name: 'sample_paint', map, vertexColors: true, roughness: 0.55, metalness: 0.0 });
  // Naming convention used across the project: emissive parts end in "_emit".
  const cap = new THREE.MeshStandardMaterial({
    name: 'sample_cap_emit',
    color: PALETTE.navy,
    emissive: PALETTE.teal,
    emissiveIntensity: 2.5,
    roughness: 0.35,
  });

  const root = new THREE.Group();
  root.name = 'cube';
  root.userData = { kind: 'sample', sizeM: CUBE_SIZE };

  // Animated node: clips address nodes by *name*, so animated nodes need unique names.
  const pivot = new THREE.Group();
  pivot.name = 'Pivot';
  pivot.position.y = half;
  root.add(pivot);

  const detailed = groupByFacing(THREE, new addons.RoundedBoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE, 5, CUBE_RADIUS));
  addVertexData(THREE, detailed, half);
  const lod0 = new THREE.Group();
  lod0.name = 'LOD0';
  const body0 = new THREE.Mesh(detailed, [paint, cap]);
  body0.name = 'Body';
  body0.userData = { part: 'body', lod: 0 };
  lod0.add(body0);

  const coarse = groupByFacing(THREE, new THREE.BoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE));
  addVertexData(THREE, coarse, half);
  const lod1 = new THREE.Group();
  lod1.name = 'LOD1';
  const body1 = new THREE.Mesh(coarse, [paint, cap]);
  body1.name = 'Body_low';
  body1.userData = { part: 'body', lod: 1 };
  lod1.add(body1);
  pivot.add(lod0, lod1);

  const antenna = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.03, 0.5, 10).translate(0, 0.25, 0),
    new THREE.MeshStandardMaterial({ name: 'sample_metal', color: 0x8a8f98, roughness: 0.3, metalness: 1.0 }),
  );
  antenna.name = 'Antenna';
  antenna.position.set(0.25, half, 0.25);
  pivot.add(antenna);

  // Empty nodes survive too: use them for attach points, light positions, seats ...
  const attach = new THREE.Object3D();
  attach.name = 'Attach_Top';
  attach.position.set(0, half, 0);
  attach.userData = { slot: 'top' };
  pivot.add(attach);

  // glTF stores rotation as quaternions only: use QuaternionKeyframeTrack, never ".rotation[y]".
  const up = new THREE.Vector3(0, 1, 0);
  const times = [];
  const quats = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    times.push((i / steps) * SPIN_SECONDS);
    quats.push(...new THREE.Quaternion().setFromAxisAngle(up, (i / steps) * Math.PI * 2).toArray());
  }
  const spin = new THREE.AnimationClip('spin', SPIN_SECONDS, [new THREE.QuaternionKeyframeTrack('Pivot.quaternion', times, quats)]);
  spin.userData = { loop: true };

  const y = antenna.position.y;
  const bob = new THREE.AnimationClip('bob', BOB_SECONDS, [
    new THREE.VectorKeyframeTrack(
      'Antenna.position',
      [0, BOB_SECONDS / 2, BOB_SECONDS],
      [0.25, y, 0.25, 0.25, y + 0.12, 0.25, 0.25, y, 0.25],
    ),
  ]);
  bob.userData = { loop: true };

  return {
    name: 'cube',
    scene: root,
    animations: [spin, bob],
    // → manifest.json "extras": free-form data for the runtime (dimensions, LOD list, clip meta ...)
    extras: { sizeM: CUBE_SIZE, lods: ['LOD0', 'LOD1'], clips: [{ name: 'spin', loop: true }, { name: 'bob', loop: true }] },
    // → assets/textures/_sample/sample_tiles.png (for textures the runtime loads on its own)
    textures: [{ name: 'sample_tiles', image: canvas }],
  };
}

// ---------------------------------------------------------------------------------------------
// tube (skinned)
// ---------------------------------------------------------------------------------------------
function makeTube(THREE) {
  const { height, radius, bones: boneCount, heightSegments, radialSegments } = TUBE;
  const segment = height / (boneCount - 1);

  const geometry = new THREE.CylinderGeometry(radius * 0.7, radius, height, radialSegments, heightSegments).translate(0, height / 2, 0);
  const position = geometry.getAttribute('position');
  const skinIndex = new Uint16Array(position.count * 4);
  const skinWeight = new Float32Array(position.count * 4);
  const colors = new Float32Array(position.count * 3);
  const a = new THREE.Color(PALETTE.coral);
  const b = new THREE.Color(PALETTE.amber);
  const c = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const f = THREE.MathUtils.clamp(position.getY(i) / segment, 0, boneCount - 1);
    const lower = Math.min(Math.floor(f), boneCount - 2);
    // smooth blend across each joint instead of a hard switch
    const w = THREE.MathUtils.smoothstep(f - lower, 0, 1);
    skinIndex.set([lower, lower + 1, 0, 0], i * 4);
    skinWeight.set([1 - w, w, 0, 0], i * 4);
    c.copy(a).lerp(b, position.getY(i) / height);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const bones = [];
  for (let i = 0; i < boneCount; i++) {
    const bone = new THREE.Bone();
    bone.name = `Bone_${i}`;
    bone.position.y = i === 0 ? 0 : segment;
    if (i > 0) bones[i - 1].add(bone);
    bones.push(bone);
  }
  const tip = new THREE.Object3D();
  tip.name = 'Attach_Tip';
  bones[boneCount - 1].add(tip);

  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ name: 'sample_rubber', vertexColors: true, roughness: 0.7 }));
  mesh.name = 'Skin';
  const root = new THREE.Group();
  root.name = 'tube';
  root.userData = { kind: 'sample', bones: boneCount };
  // The bone hierarchy must be part of the exported scene, next to (not below) the skinned mesh.
  root.add(bones[0], mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));

  const axis = new THREE.Vector3(0, 0, 1);
  const keys = [0, 0.25, 0.5, 0.75, 1].map((t) => t * BEND_SECONDS);
  const tracks = [];
  for (let i = 1; i < boneCount; i++) {
    const values = [];
    for (const angle of [0, BEND_ANGLE, 0, -BEND_ANGLE, 0]) values.push(...new THREE.Quaternion().setFromAxisAngle(axis, angle).toArray());
    tracks.push(new THREE.QuaternionKeyframeTrack(`Bone_${i}.quaternion`, keys, values));
  }
  const bend = new THREE.AnimationClip('bend', BEND_SECONDS, tracks);
  bend.userData = { loop: true };

  return { name: 'tube', scene: root, animations: [bend], extras: { bones: bones.map((bone) => bone.name), clips: [{ name: 'bend', loop: true }] } };
}
