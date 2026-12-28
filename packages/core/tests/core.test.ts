import { describe, expect, it } from 'vitest';
import {
  bigAdd,
  bigCompare,
  bigFromNumber,
  bigMul,
  bigPowBase,
  bigSub,
  BoundedRing,
  formatBigNum,
  RngBank,
  SlotPool,
} from '@danmaku/core';

describe('@danmaku/core primitives', () => {
  it('handles exponential BigNum arithmetic far beyond f64 without NaN/Infinity', () => {
    const a = bigPowBase(1.18, 2500); // > 10^179
    const b = bigPowBase(1.18, 5000); // > 10^359 (exceeds JS Number.MAX_VALUE!)
    expect(Number.isFinite(b.m)).toBe(true);
    expect(b.e).toBeGreaterThan(350);

    const sum = { m: 0, e: 0 };
    bigAdd(b.m, b.e, a.m, a.e, sum);
    expect(bigCompare(sum.m, sum.e, b.m, b.e)).toBe(0);

    const prod = { m: 0, e: 0 };
    bigMul(a.m, a.e, b.m, b.e, prod);
    expect(prod.e).toBeGreaterThan(530);
    expect(formatBigNum(prod.m, prod.e)).toContain('e');

    const zero = { m: 0, e: 0 };
    bigSub(a.m, a.e, a.m, a.e, zero);
    expect(zero.m).toBe(0);
    expect(zero.e).toBe(0);

    const n = bigFromNumber(123456);
    expect(formatBigNum(n.m, n.e)).toBe('123K');
  });

  it('produces identical deterministic sequences per named PRNG stream', () => {
    const r1 = new RngBank(42);
    const r2 = new RngBank(42);
    const s1 = r1.stream('beams');
    const s2 = r2.stream('beams');
    for (let i = 0; i < 50; i++) {
      expect(s1.nextU32()).toBe(s2.nextU32());
    }
    expect(r1.digest()).toBe(r2.digest());
  });

  it('rejects stale generational handles in SlotPool and counts overflows', () => {
    const pool = new SlotPool(2);
    const r0 = pool.alloc();
    const h0 = pool.handleOf(r0);
    const r1 = pool.alloc();
    expect(r0).toBe(0);
    expect(r1).toBe(1);
    expect(pool.alloc()).toBe(-1);
    expect(pool.overflowCount).toBe(1);

    expect(pool.freeHandle(h0)).toBe(true);
    expect(pool.resolve(h0)).toBe(-1);
    const reused = pool.alloc();
    expect(reused).toBe(0);
    expect(pool.resolve(h0)).toBe(-1); // Generation bumped!
    expect(pool.handleOf(reused)).not.toBe(h0);
  });

  it('drops oldest entries cleanly on BoundedRing overflow', () => {
    const ring = new BoundedRing<number>(3);
    ring.push(1);
    ring.push(2);
    ring.push(3);
    ring.push(4);
    expect(ring.dropCount).toBe(1);
    const out: number[] = [];
    ring.drain(out);
    expect(out).toEqual([2, 3, 4]);
  });
});
