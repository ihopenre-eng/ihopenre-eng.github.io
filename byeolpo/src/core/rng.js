// 별포 BYEOLPO — core/rng.js
// Deterministic seeded random numbers (GAME_PROMPT §7.11). Pure JS, no imports, so it also
// runs in Node tests. World generation must only use these (never Math.random).

/**
 * @typedef {Object} Rng
 * @property {string} seed                                the seed string this generator was made from
 * @property {() => number} next                          float in [0, 1)
 * @property {(a: number, b: number) => number} range     float in [a, b)
 * @property {(a: number, b: number) => number} int       integer in [a, b] (both inclusive)
 * @property {<T>(arr: ArrayLike<T>) => T} pick           uniformly chosen element (undefined if empty)
 * @property {<T>(items: ArrayLike<T>, weights: ArrayLike<number>) => T} weighted
 *           element chosen proportionally to its (non-negative) weight
 * @property {(p: number) => boolean} chance              true with probability p
 * @property {(label: string|number) => Rng} fork         independent child stream. Depends only on
 *           the parent's seed + label, NOT on how many numbers the parent has produced.
 * @property {() => number} sign                          -1 or +1
 * @property {(mean?: number, sd?: number) => number} gauss  normal distribution (Box–Muller)
 * @property {<T>(arr: T[]) => T[]} shuffle               in-place Fisher–Yates, returns arr
 */

/** xmur3 string hash → 32-bit seed generator. */
function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

/**
 * Create a deterministic generator from a seed string.
 * @param {string|number} seedString
 * @returns {Rng}
 */
export function rng(seedString) {
  const seed = String(seedString);
  const h = xmur3(seed);
  // sfc32 state
  let a = h(), b = h(), c = h(), d = h();
  function next() {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  }
  for (let i = 0; i < 12; i++) next(); // warm up

  /** @type {Rng} */
  const self = {
    seed,
    next,
    range(lo, hi) {
      return lo + (hi - lo) * next();
    },
    int(lo, hi) {
      return Math.floor(lo + (hi - lo + 1) * next());
    },
    pick(arr) {
      return arr[Math.floor(next() * arr.length)];
    },
    weighted(items, weights) {
      let total = 0;
      for (let i = 0; i < weights.length; i++) total += weights[i] > 0 ? weights[i] : 0;
      if (!(total > 0)) return items[Math.floor(next() * items.length)];
      let r = next() * total;
      for (let i = 0; i < items.length; i++) {
        const w = weights[i] > 0 ? weights[i] : 0;
        if (r < w) return items[i];
        r -= w;
      }
      return items[items.length - 1];
    },
    chance(p) {
      return next() < p;
    },
    fork(label) {
      return rng(seed + '/' + label);
    },
    sign() {
      return next() < 0.5 ? -1 : 1;
    },
    gauss(mean = 0, sd = 1) {
      let u = 0;
      while (u === 0) u = next();
      const v = next();
      return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    shuffle(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const t = arr[i];
        arr[i] = arr[j];
        arr[j] = t;
      }
      return arr;
    },
  };
  return self;
}

/**
 * Build the `ctx.rng` factory: every stream is salted with the world seed (URL `?seed=`),
 * so one parameter re-rolls the whole world while each label stays independent.
 * @param {string} worldSeed
 * @returns {((label: string|number) => Rng) & {seed: string, raw: typeof rng}}
 */
export function createRngFactory(worldSeed) {
  const f = /** @type {any} */ ((label) => rng(worldSeed + ':' + label));
  f.seed = worldSeed;
  f.raw = rng;
  return f;
}

export default rng;
