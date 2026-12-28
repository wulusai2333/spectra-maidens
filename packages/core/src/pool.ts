/**
 * Fixed-capacity generational slot allocator for zero-GC SoA tables.
 * Handle layout: row (low 20 bits) + generation (high 32 bits in safe integer space).
 */

export type EntityHandle = number;
export const INVALID_HANDLE: EntityHandle = 0;
const ROW_MASK = 0xfffff; // up to 1,048,575 rows per table
const GEN_SHIFT = 1048576; // 2^20

export function encodeHandle(row: number, generation: number): EntityHandle {
  return generation * GEN_SHIFT + (row & ROW_MASK);
}

export function decodeRow(handle: EntityHandle): number {
  return handle & ROW_MASK;
}

export function decodeGen(handle: EntityHandle): number {
  return Math.floor(handle / GEN_SHIFT);
}

export class SlotPool {
  readonly capacity: number;
  readonly alive: Uint8Array;
  readonly gen: Uint32Array;
  private readonly freeStack: Int32Array;
  private freeTop: number;
  private activeCount = 0;
  private highWater = 0;
  overflowCount = 0;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0 || capacity > ROW_MASK) {
      throw new Error(`Invalid SlotPool capacity: ${capacity}`);
    }
    this.capacity = capacity;
    this.alive = new Uint8Array(capacity);
    this.gen = new Uint32Array(capacity);
    this.freeStack = new Int32Array(capacity);
    this.freeTop = capacity;
    for (let i = 0; i < capacity; i++) {
      // Pop order: 0, 1, 2, ...
      this.freeStack[i] = capacity - 1 - i;
      this.gen[i] = 1;
    }
  }

  get count(): number {
    return this.activeCount;
  }

  get maxRow(): number {
    return this.highWater;
  }

  alloc(): number {
    if (this.freeTop === 0) {
      this.overflowCount++;
      return -1;
    }
    const row = this.freeStack[--this.freeTop]!;
    this.alive[row] = 1;
    this.activeCount++;
    if (row + 1 > this.highWater) this.highWater = row + 1;
    return row;
  }

  handleOf(row: number): EntityHandle {
    if (row < 0 || row >= this.capacity || this.alive[row] === 0) return INVALID_HANDLE;
    return encodeHandle(row, this.gen[row]!);
  }

  resolve(handle: EntityHandle): number {
    if (handle <= 0) return -1;
    const row = decodeRow(handle);
    if (row < 0 || row >= this.capacity || this.alive[row] === 0) return -1;
    return this.gen[row] === decodeGen(handle) ? row : -1;
  }

  freeRow(row: number): boolean {
    if (row < 0 || row >= this.capacity || this.alive[row] === 0) return false;
    this.alive[row] = 0;
    this.gen[row] = ((this.gen[row]! + 1) & 0x7fffffff) || 1;
    this.freeStack[this.freeTop++] = row;
    this.activeCount--;
    while (this.highWater > 0 && this.alive[this.highWater - 1] === 0) {
      this.highWater--;
    }
    return true;
  }

  freeHandle(handle: EntityHandle): boolean {
    const row = this.resolve(handle);
    return row >= 0 ? this.freeRow(row) : false;
  }

  clear(): void {
    this.alive.fill(0);
    this.freeTop = this.capacity;
    for (let i = 0; i < this.capacity; i++) {
      this.freeStack[i] = this.capacity - 1 - i;
      this.gen[i] = ((this.gen[i]! + 1) & 0x7fffffff) || 1;
    }
    this.activeCount = 0;
    this.highWater = 0;
  }
}
