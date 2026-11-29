// Deterministic seeded PRNG (mulberry32). State lives inside GameState so
// snapshots restore the exact future random sequence.
export interface RngState { s: number }

export function createRng(seed: number): RngState {
  return { s: seed >>> 0 };
}

export function nextFloat(rng: RngState): number {
  rng.s = (rng.s + 0x6d2b79f5) >>> 0;
  let t = rng.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function nextRange(rng: RngState, min: number, max: number): number {
  return min + nextFloat(rng) * (max - min);
}

export function nextInt(rng: RngState, minInclusive: number, maxExclusive: number): number {
  return minInclusive + Math.floor(nextFloat(rng) * (maxExclusive - minInclusive));
}
