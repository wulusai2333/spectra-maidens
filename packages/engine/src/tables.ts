import { SlotPool } from '@danmaku/core';

/** Bullet bitflags */
export const BFLAG_GRAZED = 1 << 0;
export const BFLAG_CANCEL_HOSTILE = 1 << 1;
export const BFLAG_SUB_BULLET = 1 << 2;
export const BFLAG_BOSS_BULLET = 1 << 3;
export const BFLAG_RETURN_BUFF = 1 << 4;
export const BFLAG_SONIC_AMPLIFIED = 1 << 5;
export const BFLAG_GROW_RADIUS = 1 << 6;

/** Beam bitflags */
export const BEAM_FLAG_ALLIED_VFX = 1 << 0;
export const BEAM_FLAG_HOSTILE_LETHAL = 1 << 2;

export class BulletTable {
  readonly pool: SlotPool;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly prevX: Float64Array;
  readonly prevY: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly angle: Float64Array;
  readonly angVel: Float64Array;
  readonly radius: Float32Array;
  readonly age: Uint16Array;
  readonly ttl: Uint16Array;
  readonly phaseIdx: Uint8Array;
  readonly phaseTicks: Uint16Array;
  readonly recipeId: Uint16Array;
  readonly motionId: Uint16Array;
  readonly visualId: Uint16Array;
  readonly colorHex: Uint32Array;
  readonly dmgM: Float64Array;
  readonly dmgE: Int32Array;
  readonly pierceLeft: Uint16Array;
  readonly sourceWeaponIdx: Uint16Array;
  readonly lastHitHandle: Float64Array;
  readonly flags: Uint32Array;
  readonly subDepth: Uint8Array;
  readonly p0: Float32Array;
  readonly p1: Float32Array;
  readonly p2: Float32Array;
  readonly p3: Float32Array;

  constructor(capacity: number) {
    this.pool = new SlotPool(capacity);
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.prevX = new Float64Array(capacity);
    this.prevY = new Float64Array(capacity);
    this.vx = new Float64Array(capacity);
    this.vy = new Float64Array(capacity);
    this.angle = new Float64Array(capacity);
    this.angVel = new Float64Array(capacity);
    this.radius = new Float32Array(capacity);
    this.age = new Uint16Array(capacity);
    this.ttl = new Uint16Array(capacity);
    this.phaseIdx = new Uint8Array(capacity);
    this.phaseTicks = new Uint16Array(capacity);
    this.recipeId = new Uint16Array(capacity);
    this.motionId = new Uint16Array(capacity);
    this.visualId = new Uint16Array(capacity);
    this.colorHex = new Uint32Array(capacity);
    this.dmgM = new Float64Array(capacity);
    this.dmgE = new Int32Array(capacity);
    this.pierceLeft = new Uint16Array(capacity);
    this.sourceWeaponIdx = new Uint16Array(capacity);
    this.lastHitHandle = new Float64Array(capacity);
    this.flags = new Uint32Array(capacity);
    this.subDepth = new Uint8Array(capacity);
    this.p0 = new Float32Array(capacity);
    this.p1 = new Float32Array(capacity);
    this.p2 = new Float32Array(capacity);
    this.p3 = new Float32Array(capacity);
  }
}

export class EnemyTable {
  readonly pool: SlotPool;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly angle: Float64Array;
  readonly radius: Float32Array;
  readonly speed: Float32Array;
  readonly hpM: Float64Array;
  readonly hpE: Int32Array;
  readonly maxHpM: Float64Array;
  readonly maxHpE: Int32Array;
  readonly shieldM: Float64Array;
  readonly shieldE: Int32Array;
  readonly maxShieldM: Float64Array;
  readonly maxShieldE: Int32Array;
  readonly defId: Uint16Array;
  readonly locomotionId: Uint16Array;
  readonly visualId: Uint16Array;
  readonly spriteSlot: Uint16Array;
  readonly age: Uint16Array;
  readonly fireCd: Uint16Array;
  readonly telegraphTicks: Uint16Array;
  readonly hitFlash: Uint8Array;
  readonly shockTicks: Uint16Array; // Electrified by High-Voltage Fractal Arc!
  readonly resonanceStacks: Uint8Array; // Stacked by Sonic Resonance waves!
  readonly chainPrevHandle: Float64Array; // Serpent Chain parent segment handle (0 = head)
  readonly satMask: Uint8Array; // Bitmask of alive orbiting satellite shield spheres (0..7)
  readonly satDurability: Uint8Array; // Remaining intercepts for current satellite spheres
  readonly eliteAffix: Uint8Array; // Random Elite Affix (0=none, 1=haste, 2=fortified, 3=reflect, 4=blink)
  readonly invulnTicks: Uint16Array; // Phase-transition invulnerability window!
  readonly phaseElapsedTicks: Uint16Array; // Ticks spent in current phase
  readonly tickDmgAccumM: Float64Array; // Per-tick damage budget accumulator (prevents phase skipping!)
  readonly tickDmgAccumE: Int32Array;
  readonly isElite: Uint8Array;
  readonly isBoss: Uint8Array;
  readonly bossPhase: Uint8Array;
  readonly gpWeight: Float32Array;
  readonly xpWeight: Float32Array;
  readonly p0: Float32Array;
  readonly p1: Float32Array;
  readonly p2: Float32Array;
  readonly p3: Float32Array;

  constructor(capacity: number) {
    this.pool = new SlotPool(capacity);
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.vx = new Float64Array(capacity);
    this.vy = new Float64Array(capacity);
    this.angle = new Float64Array(capacity);
    this.radius = new Float32Array(capacity);
    this.speed = new Float32Array(capacity);
    this.hpM = new Float64Array(capacity);
    this.hpE = new Int32Array(capacity);
    this.maxHpM = new Float64Array(capacity);
    this.maxHpE = new Int32Array(capacity);
    this.shieldM = new Float64Array(capacity);
    this.shieldE = new Int32Array(capacity);
    this.maxShieldM = new Float64Array(capacity);
    this.maxShieldE = new Int32Array(capacity);
    this.defId = new Uint16Array(capacity);
    this.locomotionId = new Uint16Array(capacity);
    this.visualId = new Uint16Array(capacity);
    this.spriteSlot = new Uint16Array(capacity);
    this.age = new Uint16Array(capacity);
    this.fireCd = new Uint16Array(capacity);
    this.telegraphTicks = new Uint16Array(capacity);
    this.hitFlash = new Uint8Array(capacity);
    this.shockTicks = new Uint16Array(capacity);
    this.resonanceStacks = new Uint8Array(capacity);
    this.chainPrevHandle = new Float64Array(capacity);
    this.satMask = new Uint8Array(capacity);
    this.satDurability = new Uint8Array(capacity);
    this.eliteAffix = new Uint8Array(capacity);
    this.invulnTicks = new Uint16Array(capacity);
    this.phaseElapsedTicks = new Uint16Array(capacity);
    this.tickDmgAccumM = new Float64Array(capacity);
    this.tickDmgAccumE = new Int32Array(capacity);
    this.isElite = new Uint8Array(capacity);
    this.isBoss = new Uint8Array(capacity);
    this.bossPhase = new Uint8Array(capacity);
    this.gpWeight = new Float32Array(capacity);
    this.xpWeight = new Float32Array(capacity);
    this.p0 = new Float32Array(capacity);
    this.p1 = new Float32Array(capacity);
    this.p2 = new Float32Array(capacity);
    this.p3 = new Float32Array(capacity);
  }
}

/**
 * First-class table for Beams, Fractal Lightning Bolts, Orbital Columns, Fields & Shock Rings.
 */
export class BeamTable {
  readonly pool: SlotPool;
  readonly kind: Uint8Array;
  readonly x1: Float64Array;
  readonly y1: Float64Array;
  readonly x2: Float64Array;
  readonly y2: Float64Array;
  readonly width: Float32Array;
  readonly radius: Float32Array;
  readonly coreColor: Uint32Array;
  readonly rimColor: Uint32Array;
  readonly age: Uint16Array;
  readonly warmupTicks: Uint16Array;
  readonly activeTicks: Uint16Array;
  readonly fadeTicks: Uint16Array;
  readonly seed: Uint32Array;
  readonly depthTier: Uint8Array;
  readonly jitterAmp: Float32Array;
  readonly flags: Uint32Array;

  constructor(capacity: number) {
    this.pool = new SlotPool(capacity);
    this.kind = new Uint8Array(capacity);
    this.x1 = new Float64Array(capacity);
    this.y1 = new Float64Array(capacity);
    this.x2 = new Float64Array(capacity);
    this.y2 = new Float64Array(capacity);
    this.width = new Float32Array(capacity);
    this.radius = new Float32Array(capacity);
    this.coreColor = new Uint32Array(capacity);
    this.rimColor = new Uint32Array(capacity);
    this.age = new Uint16Array(capacity);
    this.warmupTicks = new Uint16Array(capacity);
    this.activeTicks = new Uint16Array(capacity);
    this.fadeTicks = new Uint16Array(capacity);
    this.seed = new Uint32Array(capacity);
    this.depthTier = new Uint8Array(capacity);
    this.jitterAmp = new Float32Array(capacity);
    this.flags = new Uint32Array(capacity);
  }
}

/** Deployed battlefield anchors: Prism Relay Crystals, High-Voltage Arc Coils, White Singularities, Magic Sigils. */
export const ANCHOR_PRISM_CRYSTAL = 1;
export const ANCHOR_TESLA_COIL = 2;
export const ANCHOR_SINGULARITY = 3;
export const ANCHOR_MAGIC_SIGIL = 4;

export class AnchorTable {
  readonly pool: SlotPool;
  readonly kind: Uint8Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly radius: Float32Array;
  readonly age: Uint16Array;
  readonly ttl: Uint16Array;
  readonly intervalTicks: Uint16Array;
  readonly colorHex: Uint32Array;
  readonly dmgM: Float64Array;
  readonly dmgE: Int32Array;
  readonly sourceWeaponIdx: Uint16Array;
  readonly pullForce: Float32Array;
  readonly burstMul: Float32Array;
  readonly flags: Uint32Array;

  constructor(capacity: number) {
    this.pool = new SlotPool(capacity);
    this.kind = new Uint8Array(capacity);
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.radius = new Float32Array(capacity);
    this.age = new Uint16Array(capacity);
    this.ttl = new Uint16Array(capacity);
    this.intervalTicks = new Uint16Array(capacity);
    this.colorHex = new Uint32Array(capacity);
    this.dmgM = new Float64Array(capacity);
    this.dmgE = new Int32Array(capacity);
    this.sourceWeaponIdx = new Uint16Array(capacity);
    this.pullForce = new Float32Array(capacity);
    this.burstMul = new Float32Array(capacity);
    this.flags = new Uint32Array(capacity);
  }
}
