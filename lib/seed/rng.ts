/**
 * Deterministic PRNG + distribution helpers for the seed corpus generator.
 *
 * NEVER use `Math.random()` anywhere under lib/seed — every draw must come from a stream
 * created here, seeded from `(demoNow, seed)`, so that the same inputs produce byte-identical
 * output (see tests/seed/invariants.test.ts, "determinism").
 *
 * mulberry32 is used because it is small, fast, and has no external dependency — a seeded
 * PRNG with a documented, stable algorithm we own outright rather than trusting a library's
 * implementation not to change across versions.
 */

export type RNG = () => number; // uniform draw in [0, 1)

/** mulberry32: https://gist.github.com/tommyettinger/46a874533244883189143505d203312a - public domain. */
export function mulberry32(seed: number): RNG {
  let a = seed >>> 0;
  return function rng(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Derive an independent, order-independent sub-stream from a numeric root seed and a human
 * label. Order-independent means: adding a new labeled stream elsewhere in the generator does
 * NOT perturb the sequence any other stream produces, unlike chaining `rng()` calls. This is
 * what keeps `generate(demoNow, seed)` stable as the corpus grows over time.
 */
export function forkRng(rootSeed: number, label: string): RNG {
  let h = 0x811c9dc5 ^ rootSeed;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Mix once more so short labels that only flip a couple of bits still scramble well.
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 16;
  return mulberry32(h >>> 0);
}

// ---------------------------------------------------------------------------
// Primitive distributions
// ---------------------------------------------------------------------------

export function uniform(rng: RNG, min: number, max: number): number {
  return min + rng() * (max - min);
}

/** Inclusive integer range. */
export function int(rng: RNG, min: number, max: number): number {
  return Math.floor(uniform(rng, min, max + 1));
}

export function chance(rng: RNG, p: number): boolean {
  return rng() < p;
}

export function pick<T>(rng: RNG, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pick: empty array');
  return items[int(rng, 0, items.length - 1)];
}

/** Weighted pick; weights need not sum to 1. */
export function pickWeighted<T>(rng: RNG, items: readonly (readonly [T, number])[]): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [item, w] of items) {
    r -= w;
    if (r <= 0) return item;
  }
  return items[items.length - 1][0];
}

/** Non-mutating Fisher-Yates. */
export function shuffle<T>(rng: RNG, items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = int(rng, 0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function sample<T>(rng: RNG, items: readonly T[], n: number): T[] {
  return shuffle(rng, items).slice(0, Math.min(n, items.length));
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Standard normal draw via the Box-Muller transform, consuming exactly two uniform draws. */
export function gaussian(rng: RNG): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Lognormal draw: exp(mu + sigma * Z). Good for views/followers-shaped right-skewed counts. */
export function lognormal(rng: RNG, mu: number, sigma: number): number {
  return Math.exp(mu + sigma * gaussian(rng));
}

/**
 * Zero-inflated draw: with probability `pZero` the value is exactly 0; otherwise it is drawn
 * from `draw(rng)`. Used for shares/saves/comments at low view counts, where most posts get
 * literally none.
 */
export function zeroInflated(rng: RNG, pZero: number, draw: (rng: RNG) => number): number {
  if (chance(rng, pZero)) return 0;
  return draw(rng);
}

/** Symmetric jitter in [-spread, spread]. */
export function jitter(rng: RNG, spread: number): number {
  return uniform(rng, -spread, spread);
}

/** Poisson draw via Knuth's algorithm — small lambda only (fine for our count scales). */
export function poisson(rng: RNG, lambda: number): number {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > L);
  return k - 1;
}

/** Round a float count to a non-negative integer. */
export function toCount(n: number): number {
  return Math.max(0, Math.round(n));
}

/**
 * Deterministic UUID-shaped string (version nibble fixed to '4', variant nibble fixed to one of
 * 8/9/a/b) drawn from an RNG stream. Not cryptographically meaningful — just conforms to the
 * `Uuid` zod schema in lib/contract/ids.ts so seeded rows validate.
 */
export function uuidFrom(rng: RNG): string {
  const hex = () => Math.floor(rng() * 16).toString(16);
  const group = (n: number) => Array.from({ length: n }, hex).join('');
  const variant = pick(rng, ['8', '9', 'a', 'b'] as const);
  return `${group(8)}-${group(4)}-4${group(3)}-${variant}${group(3)}-${group(12)}`;
}
