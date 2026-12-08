/**
 * Deterministic seeded Mulberry32 pseudorandom number generator.
 */
export interface Prng {
  /** Initial normalized 32-bit unsigned seed. */
  readonly seed: number;
  /** Returns a deterministic float in `[0, 1)`. */
  next: () => number;
  /** Returns a deterministic integer in `[min, max]` inclusive. */
  int: (min: number, max: number) => number;
  /** Returns `true` with the given probability in `[0, 1]`. */
  chance: (probability: number) => boolean;
  /** Picks a deterministic element from a non-empty readonly array. */
  pick: <T>(items: readonly T[]) => T;
}

/**
 * Creates a deterministic Mulberry32 PRNG from a numeric seed.
 */
export function createPrng(seed: number): Prng {
  if (!Number.isFinite(seed)) {
    throw new RangeError(`PRNG seed must be a finite number, received ${String(seed)}`);
  }

  const normalizedSeed = Math.trunc(seed) >>> 0;
  let state = normalizedSeed;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    if (!Number.isInteger(min) || !Number.isInteger(max)) {
      throw new RangeError(`int(min, max) requires integer bounds, received (${min}, ${max})`);
    }
    if (min > max) {
      throw new RangeError(`int(min, max) requires min <= max, received (${min}, ${max})`);
    }
    const span = max - min + 1;
    return min + Math.floor(next() * span);
  };

  const chance = (probability: number): boolean => {
    if (probability <= 0) {
      return false;
    }
    if (probability >= 1) {
      return true;
    }
    return next() < probability;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new RangeError('Cannot pick an element from an empty array');
    }
    const index = Math.floor(next() * items.length);
    const item = items[index];
    if (item === undefined && !(index in items)) {
      throw new Error(`PRNG index ${index} out of range`);
    }
    return item as T;
  };

  return {
    seed: normalizedSeed,
    next,
    int,
    chance,
    pick,
  };
}
