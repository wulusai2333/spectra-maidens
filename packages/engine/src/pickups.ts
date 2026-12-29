import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  FIXED_DT,
  INSTANCE_STRIDE,
  SHAPE_DIAMOND,
  SHAPE_HEXAGON,
  SHAPE_ORB,
  SHAPE_SQUARE,
  SHAPE_STAR5,
  SlotPool,
  type InstanceLayerBuffer,
} from '@danmaku/core';

export const PICKUP_POWER_SMALL = 1;
export const PICKUP_POWER_BIG = 2;
export const PICKUP_POINT = 3;
export const PICKUP_LIFE_PIECE = 4;
export const PICKUP_BOMB_PIECE = 5;
export const PICKUP_GP_ORB = 6;
export const PICKUP_PURIFY_ORB = 7;

export type PickupKind =
  | typeof PICKUP_POWER_SMALL
  | typeof PICKUP_POWER_BIG
  | typeof PICKUP_POINT
  | typeof PICKUP_LIFE_PIECE
  | typeof PICKUP_BOMB_PIECE
  | typeof PICKUP_GP_ORB
  | typeof PICKUP_PURIFY_ORB;

export interface PickupDropEntry {
  readonly kind: PickupKind;
  readonly count: number;
  readonly value?: number;
}

export class PickupTable {
  readonly pool: SlotPool;
  readonly kind: Uint8Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly valM: Float64Array;
  readonly valE: Float64Array;
  /** 0 = falling freely, 1 = normal/bottom auto-magnet (1.0x), 2 = PoC/close-range MAX magnet! */
  readonly magnetMode: Uint8Array;
  readonly age: Uint16Array;

  constructor(capacity = 512) {
    this.pool = new SlotPool(capacity);
    this.kind = new Uint8Array(capacity);
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.vx = new Float64Array(capacity);
    this.vy = new Float64Array(capacity);
    this.valM = new Float64Array(capacity);
    this.valE = new Float64Array(capacity);
    this.magnetMode = new Uint8Array(capacity);
    this.age = new Uint16Array(capacity);
  }

  clear(): void {
    this.pool.clear();
  }

  spawn(
    kind: PickupKind,
    x: number,
    y: number,
    vx: number,
    vy: number,
    valM: number,
    valE = 0,
  ): number {
    const r = this.pool.alloc();
    if (r < 0) return -1;
    this.kind[r] = kind;
    this.x[r] = Math.max(24, Math.min(ARENA_WIDTH - 24, x));
    this.y[r] = Math.max(20, Math.min(ARENA_HEIGHT - 20, y));
    this.vx[r] = vx;
    this.vy[r] = vy;
    this.valM[r] = valM;
    this.valE[r] = valE;
    this.magnetMode[r] = 0;
    this.age[r] = 0;
    return r;
  }
}

export interface StepPickupsConfig {
  readonly playerX: number;
  readonly playerY: number;
  readonly focus: boolean;
  readonly collectLineY: number;
  readonly globalMagnetActive: boolean;
  /** True in Incremental mode (bottom edge auto-magnets at 1.0x so AFK loses zero GP). False in Touhou (despawns at bottom). */
  readonly bottomAutoMagnet: boolean;
  /** Extra close-range pickup radius for high-value active collection. */
  readonly closeMagnetRadius: number;
  readonly onCollect: (kind: PickupKind, valM: number, valE: number, magnetMode: number, pickupY: number) => void;
}

export function stepPickups(table: PickupTable, cfg: StepPickupsConfig): void {
  const maxRow = table.pool.maxRow;
  const px = cfg.playerX;
  const py = cfg.playerY;
  const pocTriggered = cfg.globalMagnetActive || (cfg.collectLineY > 0 && py <= cfg.collectLineY);
  const closeR = cfg.focus ? cfg.closeMagnetRadius * 1.45 : cfg.closeMagnetRadius;
  const closeR2 = closeR * closeR;

  for (let r = 0; r < maxRow; r++) {
    if (table.pool.alive[r] === 0) continue;
    const age = (table.age[r] = table.age[r]! + 1);
    let x = table.x[r]!;
    let y = table.y[r]!;
    let vx = table.vx[r]!;
    let vy = table.vy[r]!;
    let mode = table.magnetMode[r]!;

    if (pocTriggered && mode < 2) {
      mode = 2;
      table.magnetMode[r] = 2;
    }

    const dx = px - x;
    const dy = py - y;
    const d2 = dx * dx + dy * dy;

    if (mode === 0 && d2 <= closeR2) {
      // Fresh close-range interception awards PoC-tier bonus in Incremental; normal smooth magnet in Touhou
      mode = age < 110 ? 2 : 1;
      table.magnetMode[r] = mode;
    }

    if (mode === 0) {
      // Classic Touhou pop-up arc then gentle terminal fall
      vx *= 0.94;
      vy = Math.min(205, vy + 340 * FIXED_DT);
      x += vx * FIXED_DT;
      y += vy * FIXED_DT;
      if (x < 22) { x = 22; vx = Math.abs(vx) * 0.5; }
      if (x > ARENA_WIDTH - 22) { x = ARENA_WIDTH - 22; vx = -Math.abs(vx) * 0.5; }

      if (y >= ARENA_HEIGHT - 38) {
        if (cfg.bottomAutoMagnet) {
          mode = 1;
          table.magnetMode[r] = 1;
        } else if (y > ARENA_HEIGHT + 32) {
          table.pool.freeRow(r);
          continue;
        }
      }
    } else {
      const dist = Math.max(1, Math.sqrt(d2));
      const spd = mode >= 2 ? 760 : 540;
      vx = (dx / dist) * spd;
      vy = (dy / dist) * spd;
      x += vx * FIXED_DT;
      y += vy * FIXED_DT;
    }

    table.x[r] = x;
    table.y[r] = y;
    table.vx[r] = vx;
    table.vy[r] = vy;

    // Collection radius
    const cdx = px - x;
    const cdy = py - y;
    if (cdx * cdx + cdy * cdy <= 30 * 30 || age > 900) {
      const kind = table.kind[r]! as PickupKind;
      const vm = table.valM[r]!;
      const ve = table.valE[r]!;
      table.pool.freeRow(r);
      cfg.onCollect(kind, vm, ve, mode, y);
    }
  }
}

export function packPickupsToSnapshot(
  table: PickupTable,
  layer: InstanceLayerBuffer | undefined,
  timeSec: number,
): void {
  if (!layer || !layer.data) return;
  const d = layer.data;
  const maxRow = table.pool.maxRow;
  let c = 0;

  for (let r = 0; r < maxRow && c < layer.capacity; r++) {
    if (table.pool.alive[r] === 0) continue;
    const kind = table.kind[r]!;
    let shape: number = SHAPE_ORB;
    let core = 0xfef9c3;
    let rim = 0xfacc15;
    let sz = 12.5;
    let glow = 1.2;
    let tokenCode = 15; // Dedicated arcade reward shader codes (10..16)

    switch (kind) {
      case PICKUP_POWER_SMALL:
        shape = SHAPE_SQUARE;
        core = 0xffe4e6;
        rim = 0xef4444;
        sz = 12.5;
        tokenCode = 10;
        break;
      case PICKUP_POWER_BIG:
        shape = SHAPE_SQUARE;
        core = 0xffffff;
        rim = 0xf59e0b;
        sz = 16.0;
        glow = 1.45;
        tokenCode = 11;
        break;
      case PICKUP_POINT:
        shape = SHAPE_DIAMOND;
        core = 0xe0f2fe;
        rim = 0x38bdf8;
        sz = 12.5;
        tokenCode = 12;
        break;
      case PICKUP_LIFE_PIECE:
        shape = SHAPE_STAR5;
        core = 0xfff1f2;
        rim = 0xf472b6;
        sz = 16.5;
        glow = 1.65;
        tokenCode = 13;
        break;
      case PICKUP_BOMB_PIECE:
        shape = SHAPE_HEXAGON;
        core = 0xecfdf5;
        rim = 0x10b981;
        sz = 16.0;
        glow = 1.55;
        tokenCode = 14;
        break;
      case PICKUP_GP_ORB:
        shape = SHAPE_ORB;
        core = 0xfef9c3;
        rim = 0xf59e0b;
        sz = 12.0;
        glow = 1.25;
        tokenCode = 15;
        break;
      case PICKUP_PURIFY_ORB:
        shape = SHAPE_STAR5;
        core = 0xffffff;
        rim = 0x22d3ee;
        sz = 16.5;
        glow = 1.75;
        tokenCode = 16;
        break;
    }

    const pulse = table.magnetMode[r]! >= 2 ? 1.14 : 1.0;
    const o = c * INSTANCE_STRIDE;
    d[o] = table.x[r]!;
    d[o + 1] = table.y[r]!;
    d[o + 2] = sz * pulse;
    d[o + 3] = sz * pulse;
    d[o + 4] = 0; // Strictly upright so "P", "B", Heart, and Coin tokens are immediately readable!
    d[o + 5] = shape;
    d[o + 6] = core;
    d[o + 7] = rim;
    d[o + 8] = 0.98;
    d[o + 9] = glow;
    d[o + 10] = timeSec * 2.5 + r * 0.3;
    d[o + 11] = tokenCode;
    c++;
  }
  layer.count = c;
}
