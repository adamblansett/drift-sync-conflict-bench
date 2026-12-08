import { describe, expect, it } from 'vitest';
import { createPrng } from '../src/index.js';

describe('createPrng', () => {
  it('produces identical sequences for the same seed', () => {
    const a = createPrng(42);
    const b = createPrng(42);

    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());

    expect(seqA).toEqual(seqB);
    expect(a.int(1, 100)).toBe(b.int(1, 100));
    expect(a.pick(['a', 'b', 'c', 'd'])).toBe(b.pick(['a', 'b', 'c', 'd']));
  });

  it('produces distinct sequences for different seeds', () => {
    const a = createPrng(42);
    const b = createPrng(99);

    const seqA = Array.from({ length: 5 }, () => a.next());
    const seqB = Array.from({ length: 5 }, () => b.next());

    expect(seqA).not.toEqual(seqB);
  });

  it('validates seed, integer bounds, and non-empty pick input', () => {
    expect(() => createPrng(Number.NaN)).toThrow(RangeError);
    const rng = createPrng(7);
    expect(() => rng.int(10, 5)).toThrow(RangeError);
    expect(() => rng.pick([])).toThrow(RangeError);
  });
});
