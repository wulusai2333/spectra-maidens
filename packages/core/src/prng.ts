/**
 * Deterministic named PRNG streams using xoshiro128** seeded via splitmix32.
 * Never touches Math.random or wall-clock time.
 */

export interface RandomStream {
  readonly name: string;
  nextU32(): number;
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Returns true with probability p in [0, 1]. */
  chance(p: number): boolean;
  /** Snapshot internal 128-bit state. */
  getState(): readonly [number, number, number, number];
  /** Restore internal 128-bit state. */
  setState(state: readonly [number, number, number, number]): void;
}

function hashString(str: string, seed: number): number {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function splitmix32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 16), 0x21f0aaad) >>> 0;
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97) >>> 0;
    return (t ^ (t >>> 15)) >>> 0;
  };
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

class XoshiroStream implements RandomStream {
  readonly name: string;
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(name: string, seed: number) {
    this.name = name;
    const gen = splitmix32(hashString(name, seed));
    this.s0 = gen();
    this.s1 = gen();
    this.s2 = gen();
    this.s3 = gen();
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) {
      this.s0 = 0x9e3779b9;
    }
  }

  nextU32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 ^= this.s0;
    this.s3 ^= this.s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rotl(this.s3, 11);
    return result;
  }

  next(): number {
    return this.nextU32() / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, max: number): number {
    if (max <= min) return min;
    return min + (this.nextU32() % (max - min + 1));
  }

  chance(p: number): boolean {
    if (p <= 0) return false;
    if (p >= 1) return true;
    return this.next() < p;
  }

  getState(): readonly [number, number, number, number] {
    return [this.s0, this.s1, this.s2, this.s3];
  }

  setState(state: readonly [number, number, number, number]): void {
    this.s0 = state[0] >>> 0;
    this.s1 = state[1] >>> 0;
    this.s2 = state[2] >>> 0;
    this.s3 = state[3] >>> 0;
  }
}

export class RngBank {
  private readonly initialSeed: number;
  private _seed: number;
  private readonly streams = new Map<string, XoshiroStream>();

  constructor(seed: number) {
    this.initialSeed = seed >>> 0;
    this._seed = this.initialSeed;
  }

  get seed(): number {
    return this._seed;
  }

  stream(name: string): RandomStream {
    let s = this.streams.get(name);
    if (!s) {
      s = new XoshiroStream(name, this._seed);
      this.streams.set(name, s);
    }
    return s;
  }

  /** Rewind all streams and bank seed back to this bank's initial seed state. */
  reset(): void {
    this._seed = this.initialSeed;
    this.streams.clear();
  }

  /** Capture deterministic 128-bit state for all initialized named streams. */
  snapshot(): Record<string, readonly [number, number, number, number]> {
    const out: Record<string, readonly [number, number, number, number]> = {};
    const names = Array.from(this.streams.keys()).sort();
    for (const name of names) {
      out[name] = this.streams.get(name)!.getState();
    }
    return out;
  }

  /** Restore named streams (and optional bank seed for future lazily created streams) from a snapshot. */
  restore(state: Record<string, readonly [number, number, number, number]>, seed?: number): void {
    if (seed !== undefined && Number.isFinite(seed)) {
      this._seed = seed >>> 0;
    }
    this.streams.clear();
    const names = Object.keys(state).sort();
    for (const name of names) {
      const tuple = state[name];
      if (!Array.isArray(tuple) || tuple.length !== 4) continue;
      const s0 = tuple[0]! >>> 0;
      const s1 = tuple[1]! >>> 0;
      const s2 = tuple[2]! >>> 0;
      const s3 = tuple[3]! >>> 0;
      if ((s0 | s1 | s2 | s3) === 0) continue;
      this.stream(name).setState([s0, s1, s2, s3]);
    }
  }

  /** Compute a deterministic 32-bit FNV-1a digest of the bank seed and all initialized stream states. */
  digest(): number {
    const names = Array.from(this.streams.keys()).sort();
    let h = 2166136261 >>> 0;
    h ^= this._seed;
    h = Math.imul(h, 16777619) >>> 0;
    for (const name of names) {
      const st = this.streams.get(name)!.getState();
      for (let i = 0; i < 4; i++) {
        h ^= st[i]!;
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    return h >>> 0;
  }
}
