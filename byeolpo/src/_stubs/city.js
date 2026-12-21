// 별포 BYEOLPO — _stubs/city.js
// Stub of system `city` (GAME_PROMPT §9.C, §13.13, §13.16): an EMPTY CityData — bounds, tile
// grid and spawn points only — and every query of the public API answering "nothing here":
// null, an empty array, flat ground at y = 0, asphalt, green lights. Pure JS: no THREE, no DOM.
//
// The spawn points sit on the open apron of the stub ground's test yard (src/_stubs/ground.js).

const TILE = 128;
const BOUNDS = Object.freeze({ minX: -1900, maxX: 1900, minZ: -1500, maxZ: 1500 });
const SPAWN_PLAYER = Object.freeze({ x: 10, y: 0, z: 8, heading: 0 });
const SPAWN_VEHICLE = Object.freeze({ x: 15, y: 0, z: 13, heading: 0 });
const SIGNAL_GREEN = 2;
const DEFAULT_SURFACE = 'asphalt';

export default function create(ctx) {
  const cols = Math.ceil((BOUNDS.maxX - BOUNDS.minX) / TILE);
  const rows = Math.ceil((BOUNDS.maxZ - BOUNDS.minZ) / TILE);
  const originX = Math.floor(BOUNDS.minX / TILE) * TILE;
  const originZ = Math.floor(BOUNDS.minZ / TILE) * TILE;

  const data = {
    seed: ctx.config.seed,
    bounds: { ...BOUNDS },
    tileSize: TILE,
    districts: [],
    roads: { nodes: [], edges: [] },
    lanes: [],
    connectors: [],
    signals: [],
    crosswalks: [],
    walk: { nodes: new Float32Array(0), edges: [], adj: [] },
    blocks: [],
    lots: [],
    buildings: [],
    props: [],
    wires: [],
    parking: [],
    pois: [],
    spawn: { player: { ...SPAWN_PLAYER }, starterVehicle: { ...SPAWN_VEHICLE }, safehouse: null },
    water: { level: ctx.config.world.waterLevel, coast: [], river: [] },
    terrain: {},
    tiles: { cols, rows, originX, originZ, index: [] },
  };

  return {
    name: 'city',
    isStub: true,
    data,
    ready: Promise.resolve(),

    // ---- lanes / routing ----
    nearestLane() {
      return null;
    },
    lanePos(lane, s, out) {
      return out;
    },
    laneDir(lane, s, out) {
      if (out) {
        out.x = 0;
        out.y = 0;
        out.z = 1;
      }
      return out;
    },
    route() {
      return null;
    },
    signalState() {
      return SIGNAL_GREEN;
    },
    walkSignal() {
      return true;
    },
    randomLanePoint() {
      return null;
    },

    // ---- pedestrians ----
    nearestWalkNode() {
      return null;
    },
    walkPath() {
      return [];
    },
    randomWalkNode() {
      return null;
    },

    // ---- places ----
    districtAt() {
      return null;
    },
    surfaceAt() {
      return DEFAULT_SURFACE;
    },
    groundY() {
      return 0;
    },
    terrainHeight() {
      return 0;
    },
    isRoad() {
      return false;
    },
    poi() {
      return null;
    },
    poisOfType() {
      return [];
    },
    nearestPoi() {
      return null;
    },
  };
}
