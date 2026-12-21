// 별포 BYEOLPO — vehicles/blueprints.js
// Vehicle blueprints (core, read-only for every other work package; GAME_PROMPT §9.F0, §2.5).
// The table below is §9.F0 verbatim. Art (F1) builds bodies to these dimensions, dynamics (F2)
// tunes to these masses and performance figures, traffic (H1) mixes models with spawnWeights.
//
// Vehicle-local frame: origin at the wheelbase midpoint, on the track centre line, AT GROUND
// LEVEL (the bottom of the tyres). Forward = +Z, up = +Y, so +X is the vehicle's left.
//   front axle  z = +wheelbase / 2      wheel centres  x = ± track / 2, y = wheelRadius
// Seats / doors (§13.5): index 0 = driver, front LEFT (left-hand drive), then FR, RL, RR.
// Two-wheelers: hubs / wheels are [front, rear], track = 0.
//
// Pure data: no THREE, no DOM — importable from Node tests and model generators.

/**
 * @typedef {'compact'|'sedan'|'coupe'|'super'|'suv'|'truck'|'van'|'bus'|'scooter'} VehicleClass
 *
 * @typedef {Object} Blueprint
 * @property {string} id
 * @property {string} [base]            id of the model this one is derived from (same body)
 * @property {{ko: string, en: string}} name
 * @property {VehicleClass} class
 * @property {{length: number, width: number, height: number, wheelbase: number, track: number,
 *             wheelRadius: number, wheelWidth: number, groundClearance: number}} dims   metres
 * @property {number} mass              kg, kerb weight
 * @property {number} seats
 * @property {number} doors
 * @property {'FWD'|'RWD'|'AWD'} drive
 * @property {'i3'|'i4'|'v6'|'v8'|'diesel4'|'diesel6'|'single'} engine
 * @property {{topSpeedKmh: number, zeroTo100: number|null, zeroTo60: number|null,
 *             accel: {toKmh: number, sec: number}, brakeG: number, lateralG: number}} perf
 *           `accel` is the figure of the table in one form: 0 → toKmh in sec. The bus and the
 *           scooter are specified as 0–60 (zeroTo100 is null for them); everything else as 0–100.
 * @property {'taxi'|'police'|'bus'} [livery]     fixed paint scheme
 * @property {'taxi_sign'|'lightbar'} [roof]      roof equipment
 * @property {4|2} wheels
 * @property {Record<string, number>} spawnWeights
 *           Relative weight in ambient traffic and parking, per district id (§2.2) with `default`
 *           for the rest. 0 = never ambient (spawned by its own system: police, bus lines).
 * @property {number} price             ₩, list price at a garage (0 = not for sale)
 */

// id, ko, en, class, length, width, height, wheelbase, track, wheelR, mass, seats, top km/h, [accel to km/h, s], drive, engine
/** @type {Array<[string, string, string, VehicleClass, number, number, number, number, number, number, number, number, number, [number, number], string, string]>} */
const TABLE = [
  ['bom', '봄', 'Bom', 'compact', 3.60, 1.60, 1.49, 2.40, 1.42, 0.28, 950, 4, 150, [100, 13.0], 'FWD', 'i3'],
  ['garam', '가람', 'Garam', 'sedan', 4.75, 1.85, 1.45, 2.80, 1.60, 0.33, 1450, 4, 195, [100, 9.5], 'FWD', 'i4'],
  ['narae', '나래 GT', 'Narae GT', 'coupe', 4.40, 1.88, 1.28, 2.60, 1.62, 0.34, 1400, 2, 260, [100, 5.2], 'RWD', 'v6'],
  ['hwarang', '화랑', 'Hwarang', 'super', 4.55, 1.98, 1.16, 2.68, 1.68, 0.35, 1500, 2, 320, [100, 3.2], 'AWD', 'v8'],
  ['taebaek', '태백', 'Taebaek', 'suv', 4.85, 1.95, 1.75, 2.85, 1.66, 0.38, 1950, 4, 190, [100, 9.0], 'AWD', 'v6'],
  ['dure', '두레 1T', 'Dure 1T', 'truck', 5.10, 1.74, 1.97, 2.60, 1.48, 0.31, 1750, 2, 140, [100, 16.0], 'RWD', 'diesel4'],
  ['madi', '마디', 'Madi', 'van', 5.20, 1.95, 2.00, 3.20, 1.68, 0.34, 2050, 2, 160, [100, 13.0], 'RWD', 'diesel4'],
  ['bus', '시내버스', 'City Bus', 'bus', 10.90, 2.49, 3.10, 5.40, 2.05, 0.48, 11000, 1, 100, [60, 14], 'RWD', 'diesel6'],
  ['sori', '소리 125', 'Sori 125', 'scooter', 1.90, 0.70, 1.15, 1.32, 0, 0.23, 115, 1, 105, [60, 6.5], 'RWD', 'single'],
];

// Derived models: the body of `base`, the columns of §9.F0 that differ.
// id, base, ko, en, mass, seats, top km/h, [accel to km/h, s], drive, engine
const DERIVED = [
  ['garam_taxi', 'garam', '별포택시', 'Byeolpo Taxi', 1480, 4, 185, [100, 10.5], 'FWD', 'i4'],
  ['garam_police', 'garam', '순찰차', 'Patrol Car', 1560, 4, 220, [100, 7.0], 'AWD', 'v6'],
];

// What §9.F0 leaves to the core: per-class and per-model details.
const BY_CLASS = {
  compact: { wheelWidth: 0.175, groundClearance: 0.15, doors: 4, brakeG: 0.9, lateralG: 0.8 },
  sedan: { wheelWidth: 0.215, groundClearance: 0.15, doors: 4, brakeG: 0.92, lateralG: 0.85 },
  coupe: { wheelWidth: 0.245, groundClearance: 0.12, doors: 2, brakeG: 1.0, lateralG: 0.95 },
  super: { wheelWidth: 0.285, groundClearance: 0.1, doors: 2, brakeG: 1.1, lateralG: 1.05 },
  suv: { wheelWidth: 0.255, groundClearance: 0.21, doors: 4, brakeG: 0.88, lateralG: 0.78 },
  truck: { wheelWidth: 0.185, groundClearance: 0.19, doors: 2, brakeG: 0.78, lateralG: 0.68 },
  van: { wheelWidth: 0.215, groundClearance: 0.18, doors: 2, brakeG: 0.8, lateralG: 0.7 },
  bus: { wheelWidth: 0.3, groundClearance: 0.3, doors: 1, brakeG: 0.6, lateralG: 0.5 },
  scooter: { wheelWidth: 0.11, groundClearance: 0.13, doors: 0, brakeG: 0.8, lateralG: 0.75 },
};

const EXTRA = {
  bom: { price: 9800000, spawnWeights: { default: 10, yetgol: 16, gaon: 12, jungang: 7, musoe: 5 } },
  garam: { price: 24000000, spawnWeights: { default: 14, jungang: 16, gaon: 16, musoe: 8 } },
  garam_taxi: { price: 0, livery: 'taxi', roof: 'taxi_sign', spawnWeights: { default: 4, jungang: 9, eunmorae: 6, saebyeok: 5, musoe: 1 } },
  garam_police: { price: 0, livery: 'police', roof: 'lightbar', perf: { brakeG: 1.0, lateralG: 0.92 }, spawnWeights: { default: 0 } },
  narae: { price: 46000000, spawnWeights: { default: 2, jungang: 4, eunmorae: 5, byeolseom: 6, yetgol: 1, musoe: 0.5 } },
  hwarang: { price: 180000000, spawnWeights: { default: 0.4, jungang: 1.2, eunmorae: 1.5, byeolseom: 2.5, yetgol: 0.1, musoe: 0 } },
  taebaek: { price: 39000000, spawnWeights: { default: 8, gaon: 12, eunmorae: 9, jungang: 9 } },
  dure: { price: 17000000, spawnWeights: { default: 5, yetgol: 8, saebyeok: 12, musoe: 14, jungang: 2, byeolseom: 1 } },
  madi: { price: 26000000, spawnWeights: { default: 4, saebyeok: 9, musoe: 10, jungang: 3, byeolseom: 1 } },
  bus: { price: 0, livery: 'bus', spawnWeights: { default: 0 } },
  sori: { price: 2400000, spawnWeights: { default: 3, yetgol: 8, eunmorae: 4, saebyeok: 4, musoe: 2 } },
};

function make(id, base, ko, en, cls, dims6, mass, seats, top, accel, drive, engine) {
  const c = BY_CLASS[cls];
  const x = EXTRA[id] || {};
  const [length, width, height, wheelbase, track, wheelRadius] = dims6;
  /** @type {any} */
  const bp = {
    id,
    name: Object.freeze({ ko, en }),
    class: cls,
    dims: Object.freeze({ length, width, height, wheelbase, track, wheelRadius, wheelWidth: c.wheelWidth, groundClearance: c.groundClearance }),
    mass,
    seats,
    doors: c.doors,
    drive,
    engine,
    perf: Object.freeze({
      topSpeedKmh: top,
      zeroTo100: accel[0] === 100 ? accel[1] : null,
      zeroTo60: accel[0] === 60 ? accel[1] : null,
      accel: Object.freeze({ toKmh: accel[0], sec: accel[1] }),
      brakeG: (x.perf && x.perf.brakeG) || c.brakeG,
      lateralG: (x.perf && x.perf.lateralG) || c.lateralG,
    }),
    wheels: cls === 'scooter' ? 2 : 4,
    spawnWeights: Object.freeze({ ...(x.spawnWeights || { default: 0 }) }),
    price: x.price || 0,
  };
  if (base) bp.base = base;
  if (x.livery) bp.livery = x.livery;
  if (x.roof) bp.roof = x.roof;
  return Object.freeze(bp);
}

/** @type {Record<string, Blueprint>} */
const map = {};
for (const r of TABLE) map[r[0]] = make(r[0], null, r[1], r[2], r[3], r.slice(4, 10), r[10], r[11], r[12], r[13], r[14], r[15]);
for (const d of DERIVED) {
  const b = map[/** @type {string} */ (d[1])];
  const t = b.dims;
  map[/** @type {string} */ (d[0])] = make(d[0], d[1], d[2], d[3], b.class, [t.length, t.width, t.height, t.wheelbase, t.track, t.wheelRadius], d[4], d[5], d[6], d[7], d[8], d[9]);
}

/** Order of §9.F0. */
export const BLUEPRINT_IDS = Object.freeze(['bom', 'garam', 'garam_taxi', 'garam_police', 'narae', 'hwarang', 'taebaek', 'dure', 'madi', 'bus', 'sori']);

/** id → blueprint (frozen). */
export const BLUEPRINTS = /** @type {Readonly<Record<string, Blueprint>>} */ (Object.freeze(Object.fromEntries(BLUEPRINT_IDS.map((id) => [id, map[id]]))));

/** @param {string} id @returns {Blueprint|null} */
export function getBlueprint(id) {
  return Object.prototype.hasOwnProperty.call(BLUEPRINTS, id) ? BLUEPRINTS[id] : null;
}

/**
 * Weight of a model in the ambient mix of a district.
 * @param {Blueprint} bp @param {string|null} [districtId]
 */
export function spawnWeight(bp, districtId) {
  const w = bp.spawnWeights;
  return districtId && Object.prototype.hasOwnProperty.call(w, districtId) ? w[districtId] : w.default || 0;
}

export default BLUEPRINTS;
