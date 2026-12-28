/**
 * Bounded ring buffer for presentation/audio cues and tick-ordered command queue.
 */

export class BoundedRing<T> {
  readonly capacity: number;
  private readonly items: (T | undefined)[];
  private head = 0;
  private tail = 0;
  private size = 0;
  dropCount = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.items = new Array<T | undefined>(capacity);
  }

  get length(): number {
    return this.size;
  }

  push(item: T): void {
    if (this.size === this.capacity) {
      // Drop oldest on overflow
      this.head = (this.head + 1) % this.capacity;
      this.size--;
      this.dropCount++;
    }
    this.items[this.tail] = item;
    this.tail = (this.tail + 1) % this.capacity;
    this.size++;
  }

  drain(out: T[]): number {
    const n = this.size;
    for (let i = 0; i < n; i++) {
      const idx = (this.head + i) % this.capacity;
      out.push(this.items[idx]!);
      this.items[idx] = undefined;
    }
    this.head = 0;
    this.tail = 0;
    this.size = 0;
    return n;
  }

  clear(): void {
    this.items.fill(undefined);
    this.head = 0;
    this.tail = 0;
    this.size = 0;
  }
}

export interface QueuedCommand<TPayload = unknown> {
  readonly type: string;
  readonly applyTick: number;
  readonly seq: number;
  readonly payload: TPayload;
}

export class TickCommandQueue {
  private readonly pending: QueuedCommand[] = [];
  private seqCounter = 0;

  enqueue<T>(type: string, applyTick: number, payload: T): void {
    this.pending.push({
      type,
      applyTick,
      seq: ++this.seqCounter,
      payload,
    });
  }

  drainDue(tick: number, out: QueuedCommand[]): void {
    let writeIdx = 0;
    for (let i = 0; i < this.pending.length; i++) {
      const cmd = this.pending[i]!;
      if (cmd.applyTick <= tick) {
        out.push(cmd);
      } else {
        this.pending[writeIdx++] = cmd;
      }
    }
    this.pending.length = writeIdx;
    out.sort((a, b) => (a.applyTick - b.applyTick) || (a.seq - b.seq));
  }

  clear(): void {
    this.pending.length = 0;
  }
}
