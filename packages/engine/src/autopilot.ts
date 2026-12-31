import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_TELEGRAPH,
  FIXED_DT,
} from '@danmaku/core';
import {
  PICKUP_BOMB_PIECE,
  PICKUP_GP_ORB,
  PICKUP_LIFE_PIECE,
  PICKUP_POINT,
  PICKUP_POWER_BIG,
  PICKUP_POWER_SMALL,
  PICKUP_PURIFY_ORB,
} from './pickups';
import { ENEMY_TRAIT_KAMIKAZE_BURST } from './registries';
import { BEAM_FLAG_HOSTILE_LETHAL } from './tables';
import type { GameWorld, PlayerInputState } from './world';

const NUM_RADIAL = 16;
// 1 (stay) + 16 (1-tick focus) + 16 (1-tick fast) + 16 (3-tick lookahead) + 16 (7-tick escape) = 65 candidates!
const MAX_CANDIDATES = 1 + NUM_RADIAL * 4;
const COS_TABLE = new Float64Array(NUM_RADIAL);
const SIN_TABLE = new Float64Array(NUM_RADIAL);
for (let i = 0; i < NUM_RADIAL; i++) {
  const a = (i / NUM_RADIAL) * Math.PI * 2;
  COS_TABLE[i] = Math.cos(a);
  SIN_TABLE[i] = Math.sin(a);
}

// Priority-filtered nearby-bullet working set (zero-GC max-heap eviction guarantees closest/lowest-TTC threats are never dropped)
const MAX_NEAR_BULLETS = 384;
const MAX_HOSTILE_BEAMS = 64;

// Multi-frame trajectory sample horizons in ticks: 0, 1, 4, 8, 12, 16, 23
// Matches baseline's 0.27s (~16-tick) curved-bullet lookahead in Boss fights while keeping post-arrival
// horizon symmetric across all rings: Ring 0/1/2 (1..16 = 15t), Ring 3 (4..19.5 = 15.5t), Ring 4 (8..23 = 15t)
const SAMPLE_T1 = 1;
const SAMPLE_T2 = 4;
const SAMPLE_T3 = 8;
const SAMPLE_T4 = 12;
const SAMPLE_T5 = 16;
const SAMPLE_T6 = 23;

const DT_1 = SAMPLE_T1 * FIXED_DT;
const DT_2 = SAMPLE_T2 * FIXED_DT;
const DT_3 = SAMPLE_T3 * FIXED_DT;
const DT_4 = SAMPLE_T4 * FIXED_DT;
const DT_5 = SAMPLE_T5 * FIXED_DT;
const DT_6 = SAMPLE_T6 * FIXED_DT;

export type AutoPilotTactic =
  | '穿弹微操'
  | '激光闪避'
  | '极限擦弹'
  | '对轴集火'
  | '冲顶收点'
  | '绝境决死'
  | '观战读白';

export interface AutoPilotDecision {
  readonly input: PlayerInputState;
  readonly tactic: AutoPilotTactic;
  readonly dangerScore: number;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  dx: number,
  dy: number,
  invLenSq: number,
): number {
  if (invLenSq <= 0) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  let t = ((px - x1) * dx + (py - y1) * dy) * invLenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const ex = px - (x1 + dx * t);
  const ey = py - (y1 + dy * t);
  return ex * ex + ey * ey;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  cdx: number,
  cdy: number,
): boolean {
  const abx = bx - ax;
  const aby = by - ay;
  const denom = abx * cdy - aby * cdx;
  if (denom > -1e-6 && denom < 1e-6) return false;
  const acx = cx - ax;
  const acy = cy - ay;
  const t = (acx * cdy - acy * cdx) / denom;
  if (t < 0 || t > 1) return false;
  const u = (acx * aby - acy * abx) / denom;
  return u >= 0 && u <= 1;
}

function sweptRelativeDistSq(
  rx0: number,
  ry0: number,
  rvx: number,
  rvy: number,
): number {
  const rv2 = rvx * rvx + rvy * rvy;
  if (rv2 < 1e-6) return rx0 * rx0 + ry0 * ry0;
  let u = -(rx0 * rvx + ry0 * rvy) / rv2;
  if (u < 0) u = 0;
  else if (u > 1) u = 1;
  const fx = rx0 + rvx * u;
  const fy = ry0 + rvy * u;
  return fx * fx + fy * fy;
}

/**
 * SuperAutoPilot — Zero-GC Lunatic/Extra TAS Spectator Bot ("电子斗蛐蛐 · 超级 AI 托管").
 *
 * Strictly fair: inspects world state read-only and outputs ONLY a standard
 * PlayerInputState (moveX, moveY, focus, triggerOverdrive, confirmAction).
 *
 * Core algorithms:
 * 1. Distance + TTC priority max-heap filtering (eliminates 512 row-index truncation in dense storms).
 * 2. Pre-packed hostile lasers & telegraphs with baseline-calibrated margins + active-beam crossing guard.
 * 3. Hybrid bullet trajectory prediction: continuous analytical path + 7-waypoint exact nonlinear hard-core
 *    guard (accel/decel, curve, bounce, hover, sine, boomerang, return, orbit, and growing-radius bullets).
 * 4. Boss-centric 16-sector corridor openness & enclosure ("封死 / 必死局") detection with zero interference
 *    during open micro-dodging, early breakout steering when boxed in, and legal Bomb / frame-1 Deathbomb.
 */
export class SuperAutoPilot {
  private readonly candX = new Float64Array(MAX_CANDIDATES);
  private readonly candY = new Float64Array(MAX_CANDIDATES);
  private readonly candNextX = new Float64Array(MAX_CANDIDATES);
  private readonly candNextY = new Float64Array(MAX_CANDIDATES);
  private readonly candFocus = new Uint8Array(MAX_CANDIDATES);
  private readonly candHorizon = new Float64Array(MAX_CANDIDATES);
  private readonly candImmDanger = new Float64Array(MAX_CANDIDATES);
  private readonly candNearDanger = new Float64Array(MAX_CANDIDATES);
  private readonly candFutDanger = new Float64Array(MAX_CANDIDATES);
  private readonly candGrazeBonus = new Float64Array(MAX_CANDIDATES);
  private readonly sectorOpen = new Uint8Array(NUM_RADIAL);

  // Max-heap for top-K most urgent enemy bullets (root = largest priority value = least urgent)
  private readonly heapRow = new Int32Array(MAX_NEAR_BULLETS);
  private readonly heapPrio = new Float64Array(MAX_NEAR_BULLETS);

  // Pre-baked trajectories for tracked bullets (analytical fast path for constant linear, 6-waypoint exact bake for nonlinear/phased/bounce)
  private readonly nbX0 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbY0 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbVx = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbVy = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbIsLinear = new Uint8Array(MAX_NEAR_BULLETS);
  private readonly nbWillBounce = new Uint8Array(MAX_NEAR_BULLETS);
  private readonly nbX1 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbY1 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbX2 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbY2 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbX3 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbY3 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbX4 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbY4 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbX5 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbY5 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbX6 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbY6 = new Float64Array(MAX_NEAR_BULLETS);
  private readonly nbHitR0 = new Float64Array(MAX_NEAR_BULLETS);

  // Pre-packed hostile lasers & telegraphs (zero GC, priority-evicted Top-64, next-tick age-aligned!)
  private readonly hbX1 = new Float64Array(MAX_HOSTILE_BEAMS);
  private readonly hbY1 = new Float64Array(MAX_HOSTILE_BEAMS);
  private readonly hbDx = new Float64Array(MAX_HOSTILE_BEAMS);
  private readonly hbDy = new Float64Array(MAX_HOSTILE_BEAMS);
  private readonly hbInvLenSq = new Float64Array(MAX_HOSTILE_BEAMS);
  private readonly hbHitR = new Float64Array(MAX_HOSTILE_BEAMS);
  private readonly hbTicksToActive = new Int32Array(MAX_HOSTILE_BEAMS);
  private readonly hbActiveNext = new Uint8Array(MAX_HOSTILE_BEAMS);
  private readonly hbIsTele = new Uint8Array(MAX_HOSTILE_BEAMS);
  private readonly hbPrio = new Float32Array(MAX_HOSTILE_BEAMS);

  private readonly outInput: {
    moveX: number;
    moveY: number;
    focus: boolean;
    dragActive: boolean;
    dragDeltaX: number;
    dragDeltaY: number;
    triggerOverdrive: boolean;
    confirmAction: boolean;
  } = {
    moveX: 0,
    moveY: 0,
    focus: false,
    dragActive: false,
    dragDeltaX: 0,
    dragDeltaY: 0,
    triggerOverdrive: false,
    confirmAction: false,
  };
  private readonly decisionOut: {
    input: PlayerInputState;
    tactic: AutoPilotTactic;
    dangerScore: number;
  };

  private dialogueHoldTicks = 0;
  private lastDialogueKey = '';
  private stageClearHoldTicks = 0;
  private pocCooldownTicks = 0;
  private lastMoveX = 0;
  private lastMoveY = 0;

  // Cached motion IDs (resolved lazily per catalog)
  private cachedMotionCatalog: unknown = null;
  private mLinear = -1;
  private mCurve = -1;
  private mEnemyCurve = -1;
  private mEnemyBounce = -1;
  private mPauseHover = -1;

  tactic: AutoPilotTactic = '对轴集火';
  lastDanger = 0;

  /** Readable pause duration per Touhou dialogue line (~2.1s at 60Hz; tests can set lower). */
  dialogueReadTicks = 126;

  constructor() {
    this.decisionOut = {
      input: this.outInput,
      tactic: this.tactic,
      dangerScore: 0,
    };
  }

  private packDecision(dangerScore: number): AutoPilotDecision {
    this.decisionOut.tactic = this.tactic;
    this.decisionOut.dangerScore = dangerScore;
    return this.decisionOut;
  }

  reset(): void {
    this.dialogueHoldTicks = 0;
    this.lastDialogueKey = '';
    this.stageClearHoldTicks = 0;
    this.pocCooldownTicks = 0;
    this.lastMoveX = 0;
    this.lastMoveY = 0;
    this.tactic = '对轴集火';
    this.lastDanger = 0;
  }

  private ensureMotionIds(world: GameWorld): void {
    if (this.cachedMotionCatalog === world.catalog) return;
    this.cachedMotionCatalog = world.catalog;
    const map = world.catalog.bulletMotionById;
    this.mLinear = map.get('motion.linear') ?? -1;
    this.mCurve = map.get('motion.curve') ?? -1;
    this.mEnemyCurve = map.get('motion.enemy_curve_accel') ?? -1;
    this.mEnemyBounce = map.get('motion.enemy_bounce') ?? -1;
    this.mPauseHover = map.get('motion.pause_hover') ?? -1;
  }

  /**
   * Pre-bakes exact 6-waypoint trajectory (t = 1, 4, 8, 12, 16, 23 ticks) for one enemy bullet,
   * matching enemy-combat.ts phased transitions (pause_reaim / pause_turn) & motions.ts with zero GC.
   */
  private bakeBulletTrajectory(
    slot: number,
    world: GameWorld,
    row: number,
    playerHitR: number,
    px: number,
    py: number,
  ): void {
    const eb = world.enemyBullets;
    const x0 = eb.x[row]!;
    const y0 = eb.y[row]!;
    let vx = eb.vx[row]!;
    let vy = eb.vy[row]!;
    const br = eb.radius[row]!;
    let mid = eb.motionId[row]!;

    const hitR0 = playerHitR + br * 0.42;
    this.nbX0[slot] = x0;
    this.nbY0[slot] = y0;
    this.nbVx[slot] = vx;
    this.nbVy[slot] = vy;
    this.nbIsLinear[slot] = 0;
    this.nbWillBounce[slot] = 0;
    this.nbHitR0[slot] = hitR0;

    // Check if this bullet has an upcoming phased motion transition within SAMPLE_T6 (e.g., pause_reaim / pause_turn!)
    const recipe = world.catalog.bullets[eb.recipeId[row]!];
    const phases = recipe?.phases;
    let pIdx = eb.phaseIdx[row]!;
    let pTicks = eb.phaseTicks[row]!;
    const curPhase = phases ? phases[pIdx] : undefined;
    const hasPendingTransition =
      curPhase !== undefined &&
      phases !== undefined &&
      curPhase.durationTicks > 0 &&
      pIdx + 1 < phases.length &&
      curPhase.durationTicks - pTicks <= SAMPLE_T6;

    // Fast path 1: Constant-velocity linear (including enemy_bounce bullets that won't hit a wall within DT_6)
    if (!hasPendingTransition) {
      if (mid === this.mEnemyBounce) {
        const bouncesLeft = eb.p0[row]!;
        const endX = x0 + vx * DT_6;
        const endY = y0 + vy * DT_6;
        if (bouncesLeft <= 0 || (endX > 20 && endX < ARENA_WIDTH - 20 && endY > 20)) {
          this.nbIsLinear[slot] = 1;
          this.nbX1[slot] = x0 + vx * DT_1;
          this.nbY1[slot] = y0 + vy * DT_1;
          return;
        }
        this.nbWillBounce[slot] = 1;
      } else if (mid === this.mLinear || mid === -1) {
        const accel = eb.p0[row]!;
        if (accel === 0) {
          this.nbIsLinear[slot] = 1;
          this.nbX1[slot] = x0 + vx * DT_1;
          this.nbY1[slot] = y0 + vy * DT_1;
          return;
        }
        const a = eb.angle[row]!;
        const ax = Math.cos(a) * accel;
        const ay = Math.sin(a) * accel;
        const dt = FIXED_DT;
        const dt2 = dt * dt;
        this.nbX1[slot] = x0 + vx * DT_1 + ax * dt2;
        this.nbY1[slot] = y0 + vy * DT_1 + ay * dt2;
        this.nbX2[slot] = x0 + vx * DT_2 + 10 * ax * dt2;
        this.nbY2[slot] = y0 + vy * DT_2 + 10 * ay * dt2;
        this.nbX3[slot] = x0 + vx * DT_3 + 36 * ax * dt2;
        this.nbY3[slot] = y0 + vy * DT_3 + 36 * ay * dt2;
        this.nbX4[slot] = x0 + vx * DT_4 + 78 * ax * dt2;
        this.nbY4[slot] = y0 + vy * DT_4 + 78 * ay * dt2;
        this.nbX5[slot] = x0 + vx * DT_5 + 136 * ax * dt2;
        this.nbY5[slot] = y0 + vy * DT_5 + 136 * ay * dt2;
        this.nbX6[slot] = x0 + vx * DT_6 + 276 * ax * dt2;
        this.nbY6[slot] = y0 + vy * DT_6 + 276 * ay * dt2;
        return;
      } else if (mid === this.mPauseHover) {
        // Pure hover with no phase transition within SAMPLE_T6
        const drag = eb.p0[row]! > 0 ? eb.p0[row]! : 0.86;
        const inv1mD = Math.abs(1 - drag) > 1e-4 ? drag / (1 - drag) : 1;
        const s1 = drag;
        const s2 = inv1mD * (1 - Math.pow(drag, SAMPLE_T2));
        const s3 = inv1mD * (1 - Math.pow(drag, SAMPLE_T3));
        const s4 = inv1mD * (1 - Math.pow(drag, SAMPLE_T4));
        const s5 = inv1mD * (1 - Math.pow(drag, SAMPLE_T5));
        const s6 = inv1mD * (1 - Math.pow(drag, SAMPLE_T6));
        this.nbX1[slot] = x0 + vx * FIXED_DT * s1;
        this.nbY1[slot] = y0 + vy * FIXED_DT * s1;
        this.nbX2[slot] = x0 + vx * FIXED_DT * s2;
        this.nbY2[slot] = y0 + vy * FIXED_DT * s2;
        this.nbX3[slot] = x0 + vx * FIXED_DT * s3;
        this.nbY3[slot] = y0 + vy * FIXED_DT * s3;
        this.nbX4[slot] = x0 + vx * FIXED_DT * s4;
        this.nbY4[slot] = y0 + vy * FIXED_DT * s4;
        this.nbX5[slot] = x0 + vx * FIXED_DT * s5;
        this.nbY5[slot] = y0 + vy * FIXED_DT * s5;
        this.nbX6[slot] = x0 + vx * FIXED_DT * s6;
        this.nbY6[slot] = y0 + vy * FIXED_DT * s6;
        return;
      }
    }

    // Exact tick-by-tick integration up to SAMPLE_T6 (23 ticks) for enemy nonlinear & phased-transition bullets
    let x = x0;
    let y = y0;
    let a = eb.angle[row]!;
    let p0 = eb.p0[row]!;
    let p1 = eb.p1[row]!;
    let p2 = eb.p2[row]!;
    let phase = curPhase;

    for (let k = 1; k <= SAMPLE_T6; k++) {
      // Exact enemy-combat.ts phased transition check BEFORE motion op!
      pTicks++;
      if (
        phase !== undefined &&
        phases !== undefined &&
        phase.durationTicks > 0 &&
        pTicks >= phase.durationTicks &&
        pIdx + 1 < phases.length
      ) {
        pIdx++;
        phase = phases[pIdx]!;
        pTicks = 0;
        mid = phase.motionIndex;
        p0 = phase.params[0] ?? 0;
        p1 = phase.params[1] ?? 0;
        p2 = phase.params[2] ?? 0;
        if (phase.onEnter) {
          const act = phase.onEnter;
          let spd = Math.hypot(vx, vy);
          if (spd < 40) spd = 255;
          spd *= act.speedMul;
          if (act.reAim === 'player') {
            a = Math.atan2(py - y, px - x);
          } else if (act.reAim === 'turn_offset') {
            a += act.turnOffsetRad;
          }
          vx = Math.cos(a) * spd;
          vy = Math.sin(a) * spd;
        }
      }

      if (mid === this.mLinear || mid === -1) {
        if (p0 !== 0) {
          vx += Math.cos(a) * p0 * FIXED_DT;
          vy += Math.sin(a) * p0 * FIXED_DT;
        }
        x += vx * FIXED_DT;
        y += vy * FIXED_DT;
      } else if (mid === this.mCurve || mid === this.mEnemyCurve) {
        const isEnemyCurve = mid === this.mEnemyCurve;
        const turn = isEnemyCurve ? (p0 || 0.72) : (p0 || 1.6);
        const accel = isEnemyCurve ? (p1 || 55) : p1;
        const maxSpd = isEnemyCurve ? (p2 || 420) : 1e9;
        const minSpd = isEnemyCurve ? 40 : 20;
        const spd = Math.min(maxSpd, Math.max(minSpd, Math.hypot(vx, vy) + accel * FIXED_DT));
        a += turn * FIXED_DT;
        vx = Math.cos(a) * spd;
        vy = Math.sin(a) * spd;
        x += vx * FIXED_DT;
        y += vy * FIXED_DT;
      } else if (mid === this.mEnemyBounce) {
        let nx = x + vx * FIXED_DT;
        let ny = y + vy * FIXED_DT;
        if (p0 > 0) {
          let bounced = false;
          if (nx <= 18 && vx < 0) {
            nx = 18;
            vx = -vx;
            bounced = true;
          } else if (nx >= ARENA_WIDTH - 18 && vx > 0) {
            nx = ARENA_WIDTH - 18;
            vx = -vx;
            bounced = true;
          }
          if (ny <= 18 && vy < 0) {
            ny = 18;
            vy = -vy;
            bounced = true;
          }
          if (bounced) {
            p0 -= 1;
            const mul = p2 > 0 ? p2 : 1.04;
            vx *= mul;
            vy *= mul;
            a = Math.atan2(vy, vx);
          }
        }
        x = nx;
        y = ny;
      } else if (mid === this.mPauseHover) {
        const drag = p0 > 0 ? p0 : 0.86;
        vx *= drag;
        vy *= drag;
        x += vx * FIXED_DT;
        y += vy * FIXED_DT;
        a += (p1 || 4.0) * FIXED_DT;
      } else {
        x += vx * FIXED_DT;
        y += vy * FIXED_DT;
      }

      if (k === SAMPLE_T1) {
        this.nbX1[slot] = x;
        this.nbY1[slot] = y;
      } else if (k === SAMPLE_T2) {
        this.nbX2[slot] = x;
        this.nbY2[slot] = y;
      } else if (k === SAMPLE_T3) {
        this.nbX3[slot] = x;
        this.nbY3[slot] = y;
      } else if (k === SAMPLE_T4) {
        this.nbX4[slot] = x;
        this.nbY4[slot] = y;
      } else if (k === SAMPLE_T5) {
        this.nbX5[slot] = x;
        this.nbY5[slot] = y;
      } else if (k === SAMPLE_T6) {
        this.nbX6[slot] = x;
        this.nbY6[slot] = y;
      }
    }
  }

  computeInput(world: GameWorld): AutoPilotDecision {
    this.ensureMotionIds(world);

    const out = this.outInput;
    out.moveX = 0;
    out.moveY = 0;
    out.focus = false;
    out.dragActive = false;
    out.dragDeltaX = 0;
    out.dragDeltaY = 0;
    out.triggerOverdrive = false;
    out.confirmAction = false;

    const isTouhou = world.isTouhouRulesActive();

    // 1. Touhou paused dialogue auto-advance (comfortable read pause per line)
    if (world.mode === 'touhou' && world.touhou.stagePhase === 'dialogue') {
      const dlgKey = `${world.touhou.stageIndex}:${world.touhou.dialogueLineIdx}`;
      if (dlgKey !== this.lastDialogueKey) {
        this.lastDialogueKey = dlgKey;
        this.dialogueHoldTicks = 0;
      }
      this.dialogueHoldTicks++;
      this.tactic = '观战读白';
      if (this.dialogueHoldTicks >= this.dialogueReadTicks) {
        out.confirmAction = true;
        this.dialogueHoldTicks = 0;
      }
      this.lastDanger = 0;
      return this.packDecision(0);
    }
    this.dialogueHoldTicks = 0;
    this.lastDialogueKey = '';

    if (world.mode === 'touhou' && world.touhou.stagePhase === 'stage_clear') {
      this.stageClearHoldTicks++;
      if (this.stageClearHoldTicks >= 75) {
        out.confirmAction = true;
        this.stageClearHoldTicks = 0;
      }
    } else {
      this.stageClearHoldTicks = 0;
    }

    if (this.pocCooldownTicks > 0) this.pocCooldownTicks--;

    // 2. Frame-1 Clutch Deathbomb rescue (100% reliable!)
    if (isTouhou && world.touhou.deathbombTicks > 0 && world.touhou.bombs > 0) {
      out.triggerOverdrive = true;
      this.tactic = '绝境决死';
      this.lastDanger = 10_000_000;
      return this.packDecision(this.lastDanger);
    }

    const px = world.playerX;
    const py = world.playerY;
    const ch = world.getActiveCharacter();
    const fastSpeed = isTouhou ? ch.touhou.highSpeedMove : 480;
    const focusSpeed = isTouhou ? ch.touhou.focusMove : 216;
    const fastStep = fastSpeed * FIXED_DT;
    const focusStep = focusSpeed * FIXED_DT;
    const playerHitR = world.playerHitboxRadius; // Exact 3.2px!
    const isHighDiff = isTouhou && (world.touhou.difficulty === 'lunatic' || world.touhou.difficulty === 'hard' || world.touhou.stageIndex === 6);

    // 3. Identify primary combat target (Boss > Midboss > Elite > lowest threatening enemy)
    const enemies = world.enemies;
    let targetX = ARENA_WIDTH * 0.5;
    let targetY = 250;
    let hasBoss = false;
    let hasTarget = false;
    let bestTargetScore = -1e9;
    let kamikazeNear = false;

    const eMax = enemies.pool.maxRow;
    for (let r = 0; r < eMax; r++) {
      if (enemies.pool.alive[r] === 0) continue;
      const ex = enemies.x[r]!;
      const ey = enemies.y[r]!;
      if (ey < -30 || ey > ARENA_HEIGHT + 20) continue;
      const isB = enemies.isBoss[r] === 1;
      const isE = enemies.isElite[r] === 1;
      if (isB) hasBoss = true;
      if (((world.catalog.enemies[enemies.defId[r]!]?.traitMask ?? 0) & ENEMY_TRAIT_KAMIKAZE_BURST) !== 0 && Math.hypot(ex - px, ey - py) < 220) {
        kamikazeNear = true;
      }
      const score = (isB ? 10_000 : isE ? 2_500 : 0) + ey * 1.1 - Math.abs(ex - px) * 0.4;
      if (score > bestTargetScore) {
        bestTargetScore = score;
        targetX = ex;
        targetY = ey;
        hasTarget = true;
      }
    }

    // 4. Priority-filtered enemy bullet selection (distance + TTC max-heap, zero row-index bias!)
    const eBullets = world.enemyBullets;
    const ebMax = eBullets.pool.maxRow;
    let heapSize = 0;
    let closeBulletCount = 0;
    let upperBulletCount = 0;

    for (let r = 0; r < ebMax; r++) {
      if (eBullets.pool.alive[r] === 0) continue;
      const bx = eBullets.x[r]!;
      const by = eBullets.y[r]!;
      if (by < ARENA_HEIGHT * 0.56) upperBulletCount++;

      const rx = bx - px;
      const ry = by - py;
      if (rx > 340 || rx < -340 || ry > 380 || ry < -380) continue;

      const dSq = rx * rx + ry * ry;
      if (dSq <= 145 * 145) closeBulletCount++;

      const vx = eBullets.vx[r]!;
      const vy = eBullets.vy[r]!;
      const mid = eBullets.motionId[r]!;
      const isLinearConst = mid === this.mLinear && eBullets.p0[r]! === 0;
      const isHovering = mid === this.mPauseHover;

      const dist = Math.sqrt(dSq);
      const hitR = playerHitR + eBullets.radius[r]! * 0.42;
      const clearance = dist > hitR ? dist - hitR : 0;

      const closing = dist > 1 ? -(rx * vx + ry * vy) / dist : 200;
      const extraSpd = isHovering ? 260 : isLinearConst ? 0 : 120;
      const effClosing = closing + extraSpd;
      const ttc =
        effClosing > 25
          ? clearance / effClosing
          : clearance / Math.max(85, Math.hypot(vx, vy) + 85);

      // Lower priority number = MORE urgent threat
      const prio = ttc * 100 + clearance * 0.14;

      if (heapSize < MAX_NEAR_BULLETS) {
        let idx = heapSize++;
        while (idx > 0) {
          const parent = (idx - 1) >> 1;
          if (this.heapPrio[parent]! >= prio) break;
          this.heapRow[idx] = this.heapRow[parent]!;
          this.heapPrio[idx] = this.heapPrio[parent]!;
          idx = parent;
        }
        this.heapRow[idx] = r;
        this.heapPrio[idx] = prio;
      } else if (prio < this.heapPrio[0]!) {
        let idx = 0;
        while (true) {
          const left = (idx << 1) + 1;
          if (left >= MAX_NEAR_BULLETS) break;
          const right = left + 1;
          const largest =
            right < MAX_NEAR_BULLETS && this.heapPrio[right]! > this.heapPrio[left]!
              ? right
              : left;
          if (prio >= this.heapPrio[largest]!) break;
          this.heapRow[idx] = this.heapRow[largest]!;
          this.heapPrio[idx] = this.heapPrio[largest]!;
          idx = largest;
        }
        this.heapRow[idx] = r;
        this.heapPrio[idx] = prio;
      }
    }

    // Pre-bake trajectories for all selected urgent bullets
    const nbCount = heapSize;
    for (let i = 0; i < nbCount; i++) {
      this.bakeBulletTrajectory(i, world, this.heapRow[i]!, playerHitR, px, py);
    }

    // 4B. Pre-pack Top-64 most urgent active & warming hostile lasers / telegraphs (aligned to next tick age + 1!)
    // Prioritize beams inside the 65-candidate spatial influence radius (active OR imminent warming) strictly above
    // distant beams outside candidate reach so 64 far-away active lasers can NEVER evict a nearby warming laser!
    const beams = world.beams;
    const bMax = beams.pool.maxRow;
    const candInfluenceGap = fastStep * 7.2 + 65;
    let hbCount = 0;
    let laserNearby = false;
    for (let b = 0; b < bMax; b++) {
      if (beams.pool.alive[b] === 0) continue;
      const isLethal = (beams.flags[b]! & BEAM_FLAG_HOSTILE_LETHAL) !== 0;
      const isTele = beams.kind[b] === BEAM_TELEGRAPH;
      if (!isLethal && !isTele) continue;

      const age = beams.age[b]!;
      const warm = beams.warmupTicks[b]!;
      const act = beams.activeTicks[b]!;
      const fade = beams.fadeTicks[b]!;
      // stepMotions() increments beams.age BEFORE stepCollisions() checks age >= warm && age <= warm + act!
      const nextAge = age + 1;
      if (nextAge > warm + act + fade) continue;

      const x1 = beams.x1[b]!;
      const y1 = beams.y1[b]!;
      const dx = beams.x2[b]! - x1;
      const dy = beams.y2[b]! - y1;
      const l2 = dx * dx + dy * dy;
      const invL2 = l2 > 1e-4 ? 1 / l2 : 0;
      const hitR = beams.width[b]! * 0.48 + playerHitR + 3.8;
      const activeNext = isLethal && nextAge >= warm && nextAge <= warm + act ? 1 : 0;
      const ticksToActive = isLethal ? (nextAge < warm ? warm - nextAge : nextAge <= warm + act ? 0 : 999) : 999;

      const dSq = pointToSegmentDistSq(px, py, x1, y1, dx, dy, invL2);
      const alertR = hitR + 80 > 120 ? hitR + 80 : 120;
      if (dSq < alertR * alertR) laserNearby = true;

      const distGap = Math.max(0, Math.sqrt(dSq) - hitR);
      const overlapMargin = fastStep + 4;
      let prio: number;
      if (distGap <= candInfluenceGap) {
        // Tier A: Inside the 65-candidate spatial reach.
        // Any lethal beam overlapping the player (or within 1-tick step) — whether active OR warming —
        // MUST outrank nearby non-overlapping active beams so 64 adjacent active beams can NEVER starve
        // evacuation from a warming laser cutting through the player!
        if (activeNext === 1 && distGap <= overlapMargin) {
          prio = 300_000 - distGap * 500;
        } else if (isLethal && ticksToActive <= 45 && distGap <= overlapMargin) {
          prio = 260_000 - ticksToActive * 500 - distGap * 400;
        } else if (isLethal && (activeNext === 1 || ticksToActive < 999)) {
          // Unified spatio-temporal urgency for non-overlapping Tier A lethal beams
          const effectiveDist = distGap + (activeNext === 1 ? 0 : ticksToActive * 2.5);
          prio = 150_000 - effectiveDist * 250;
        } else {
          prio = 50_000 - distGap * 150;
        }
      } else {
        // Tier B: Outside all 65 candidate positions' reach — strictly lower than any Tier A threat
        if (activeNext === 1) {
          prio = 5_000 - distGap * 2;
        } else if (isLethal && ticksToActive < 999) {
          prio = 3_000 - Math.min(120, ticksToActive) * 10 - distGap * 2;
        } else {
          prio = 1_000 - distGap;
        }
      }

      let slot = -1;
      if (hbCount < MAX_HOSTILE_BEAMS) {
        slot = hbCount++;
      } else {
        let minSlot = 0;
        let minPrio = this.hbPrio[0]!;
        for (let k = 1; k < MAX_HOSTILE_BEAMS; k++) {
          const kp = this.hbPrio[k]!;
          if (kp < minPrio) {
            minPrio = kp;
            minSlot = k;
          }
        }
        if (prio > minPrio) {
          slot = minSlot;
        }
      }

      if (slot >= 0) {
        this.hbX1[slot] = x1;
        this.hbY1[slot] = y1;
        this.hbDx[slot] = dx;
        this.hbDy[slot] = dy;
        this.hbInvLenSq[slot] = invL2;
        this.hbHitR[slot] = hitR;
        this.hbTicksToActive[slot] = ticksToActive;
        this.hbActiveNext[slot] = activeNext;
        this.hbIsTele[slot] = isTele ? 1 : 0;
        this.hbPrio[slot] = prio;
      }
    }

    // 5. Pickups & Safe Opportunistic PoC Dash (conservative on Hard/Lunatic/Extra so never suicides!)
    const pickups = world.pickups;
    const pMax = pickups.pool.maxRow;
    let pickupValueSum = 0;
    let highValuePickupX = -1;
    let highValuePickupY = -1;
    let bestPickupW = 0;

    for (let r = 0; r < pMax; r++) {
      if (pickups.pool.alive[r] === 0) continue;
      if (pickups.magnetMode[r]! >= 2) continue;
      const kind = pickups.kind[r]!;
      const ux = pickups.x[r]!;
      const uy = pickups.y[r]!;
      let w = 0;
      if (isTouhou) {
        if (kind === PICKUP_LIFE_PIECE) w = 130;
        else if (kind === PICKUP_BOMB_PIECE) w = 95;
        else if (kind === PICKUP_POWER_BIG) w = world.touhou.power < 3.0 ? 88 : world.touhou.power < 4.0 ? 64 : 10;
        else if (kind === PICKUP_POWER_SMALL) w = world.touhou.power < 4.0 ? 18 : 5;
        else if (kind === PICKUP_POINT) w = 8;
      } else {
        if (kind === PICKUP_PURIFY_ORB) w = world.hitWarnCount > 0 ? 115 : 35;
        else if (kind === PICKUP_GP_ORB) w = 12;
      }
      pickupValueSum += w;
      const distPenalty = Math.hypot(ux - px, uy - py) * (isTouhou && world.touhou.power < 4.0 && kind === PICKUP_POWER_BIG ? 0.04 : 0.09);
      if (w - distPenalty > bestPickupW) {
        bestPickupW = w - distPenalty;
        highValuePickupX = ux;
        highValuePickupY = uy;
      }
    }

    const collectLineY = ARENA_HEIGHT * 0.25;
    const safeForPoc = isHighDiff
      ? (upperBulletCount <= 6 && closeBulletCount <= 4 && !hasBoss && !laserNearby)
      : (upperBulletCount <= (hasBoss ? 10 : 16) && !laserNearby);
    const wantPocDash =
      this.pocCooldownTicks === 0 &&
      pickupValueSum >= (isTouhou ? 72 : 84) &&
      safeForPoc;

    if (py <= collectLineY + 14) {
      this.pocCooldownTicks = isTouhou && !hasBoss && world.touhou.power < 4.0 ? 55 : 110;
    }

    // 6. Strategic Combat Anchor (stays comfortably in golden mid-lower arena with 360° escape space!)
    const safeMinX = 140;
    const safeMaxX = ARENA_WIDTH - 140;
    let desX = hasTarget ? Math.max(safeMinX, Math.min(safeMaxX, targetX)) : ARENA_WIDTH * 0.5;
    let desY = hasBoss
      ? Math.max(650, Math.min(990, targetY + 410))
      : hasTarget
        ? Math.max(700, Math.min(1060, targetY + 370))
        : 940;

    if (wantPocDash) {
      desX = highValuePickupX >= 0 ? Math.max(130, Math.min(ARENA_WIDTH - 130, highValuePickupX)) : px;
      desY = collectLineY - 22;
    } else if (
      highValuePickupX >= 0 &&
      bestPickupW >= (isHighDiff ? (!hasBoss && isTouhou && world.touhou.power < 4.0 ? 48 : 75) : 44) &&
      highValuePickupY > 520 &&
      closeBulletCount <= (isHighDiff ? 6 : 12)
    ) {
      desX = highValuePickupX;
      desY = Math.min(1150, highValuePickupY + 28);
    }

    // 7. Build 65 Exact Reachable Candidates across 4 Velocity Rings (zero-GC inline bounds!)
    const boundMinX = 32;
    const boundMaxX = ARENA_WIDTH - 32;
    const boundMinY = 92;
    const boundMaxY = ARENA_HEIGHT - 44;

    // Candidate 0: Stay put (Focus if bullets nearby or aligned on Boss)
    this.candX[0] = px;
    this.candY[0] = py;
    this.candNextX[0] = px;
    this.candNextY[0] = py;
    this.candFocus[0] = closeBulletCount >= 4 || hasBoss ? 1 : 0;
    this.candHorizon[0] = 0;
    let count = 1;

    // Ring 1: Exact 1-tick Focus micro-steps (pixel-precise Lunatic weaving!)
    for (let i = 0; i < NUM_RADIAL; i++) {
      const rx = px + COS_TABLE[i]! * focusStep;
      const ry = py + SIN_TABLE[i]! * focusStep;
      const nx = rx < boundMinX ? boundMinX : rx > boundMaxX ? boundMaxX : rx;
      const ny = ry < boundMinY ? boundMinY : ry > boundMaxY ? boundMaxY : ry;
      this.candX[count] = nx;
      this.candY[count] = ny;
      this.candNextX[count] = nx;
      this.candNextY[count] = ny;
      this.candFocus[count] = 1;
      this.candHorizon[count] = FIXED_DT;
      count++;
    }

    // Ring 2: Exact 1-tick High-Speed sidesteps
    for (let i = 0; i < NUM_RADIAL; i++) {
      const rx = px + COS_TABLE[i]! * fastStep;
      const ry = py + SIN_TABLE[i]! * fastStep;
      const nx = rx < boundMinX ? boundMinX : rx > boundMaxX ? boundMaxX : rx;
      const ny = ry < boundMinY ? boundMinY : ry > boundMaxY ? boundMaxY : ry;
      this.candX[count] = nx;
      this.candY[count] = ny;
      this.candNextX[count] = nx;
      this.candNextY[count] = ny;
      this.candFocus[count] = 0;
      this.candHorizon[count] = FIXED_DT;
      count++;
    }

    // Ring 3: 3.2-tick Short Lookahead Corridor
    const r3Dist = fastStep * 3.2;
    for (let i = 0; i < NUM_RADIAL; i++) {
      const cxRaw = px + COS_TABLE[i]! * r3Dist;
      const cyRaw = py + SIN_TABLE[i]! * r3Dist;
      const nxRaw = px + COS_TABLE[i]! * fastStep;
      const nyRaw = py + SIN_TABLE[i]! * fastStep;
      this.candX[count] = cxRaw < boundMinX ? boundMinX : cxRaw > boundMaxX ? boundMaxX : cxRaw;
      this.candY[count] = cyRaw < boundMinY ? boundMinY : cyRaw > boundMaxY ? boundMaxY : cyRaw;
      this.candNextX[count] = nxRaw < boundMinX ? boundMinX : nxRaw > boundMaxX ? boundMaxX : nxRaw;
      this.candNextY[count] = nyRaw < boundMinY ? boundMinY : nyRaw > boundMaxY ? boundMaxY : nyRaw;
      this.candFocus[count] = 0;
      this.candHorizon[count] = FIXED_DT * 3.2;
      count++;
    }

    // Ring 4: 7.2-tick Escape Corridor (breaks out of collapsing rings & laser cages early!)
    const r4Dist = fastStep * 7.2;
    for (let i = 0; i < NUM_RADIAL; i++) {
      const cxRaw = px + COS_TABLE[i]! * r4Dist;
      const cyRaw = py + SIN_TABLE[i]! * r4Dist;
      const nxRaw = px + COS_TABLE[i]! * fastStep;
      const nyRaw = py + SIN_TABLE[i]! * fastStep;
      this.candX[count] = cxRaw < boundMinX ? boundMinX : cxRaw > boundMaxX ? boundMaxX : cxRaw;
      this.candY[count] = cyRaw < boundMinY ? boundMinY : cyRaw > boundMaxY ? boundMaxY : cyRaw;
      this.candNextX[count] = nxRaw < boundMinX ? boundMinX : nxRaw > boundMaxX ? boundMaxX : nxRaw;
      this.candNextY[count] = nyRaw < boundMinY ? boundMinY : nyRaw > boundMaxY ? boundMaxY : nyRaw;
      this.candFocus[count] = 0;
      this.candHorizon[count] = FIXED_DT * 7.2;
      count++;
    }

    // 8. Pass 1: Evaluate Raw Threat across All 65 Candidates
    const invulnFree = world.invulnTicks > 14 || (isTouhou && world.touhou.bombActiveTicks > 10);
    const lookaheadSec = hasBoss ? 0.36 : (isHighDiff ? 0.48 : 0.44);
    const midT12 = (DT_1 + DT_2) * 0.5;
    const midT23 = (DT_2 + DT_3) * 0.5;
    const midT34 = (DT_3 + DT_4) * 0.5;
    const midT45 = (DT_4 + DT_5) * 0.5;
    const midT56 = (DT_5 + DT_6) * 0.5;

    for (let ci = 0; ci < count; ci++) {
      const cx = this.candX[ci]!;
      const cy = this.candY[ci]!;
      const nx = this.candNextX[ci]!;
      const ny = this.candNextY[ci]!;
      const arriveT = this.candHorizon[ci]!;
      const isRing3 = ci >= 1 + NUM_RADIAL * 2 && ci < 1 + NUM_RADIAL * 3;
      const isRing4 = ci >= 1 + NUM_RADIAL * 3;
      const isMultiTick = isRing3 || isRing4;
      const mx = (px + cx) * 0.5;
      const my = (py + cy) * 0.5;

      let immediateDanger = 0;
      let nearDanger = 0;
      let futureDanger = 0;
      let grazeBonus = 0;

      if (!invulnFree) {
        // A. Nearby enemy bullets (exact 1-tick check + analytical linear fast path + 6-waypoint nonlinear bake)
        for (let bi = 0; bi < nbCount; bi++) {
          const hitR0 = this.nbHitR0[bi]!;
          const hardNextR = hitR0 + 2.2;
          const bx0 = this.nbX0[bi]!;
          const by0 = this.nbY0[bi]!;
          const bx1 = this.nbX1[bi]!;
          const by1 = this.nbY1[bi]!;

          // 1) Exact 1-tick discrete endpoint collision check at (nx, ny) vs bullet's next-tick (bx1, by1)
          const nrx = bx1 - nx;
          const nry = by1 - ny;
          const ndSq = nrx * nrx + nry * nry;
          if (ndSq < hardNextR * hardNextR) {
            const nd = Math.sqrt(ndSq);
            immediateDanger += 8_000_000 + (hardNextR - nd) * 200_000;
            continue;
          }

          const hardFutureR = hitR0 + (isMultiTick ? 3.8 : 2.8);
          const hardFutureRSq = hardFutureR * hardFutureR;
          const softR = hitR0 + 26;
          const softRSq = softR * softR;

          // 2A) Continuous analytical path (with wall-bounce reflection preserved for enemy_bounce!)
          const vx = this.nbVx[bi]!;
          const vy = this.nbVy[bi]!;
          let bxAt = bx0 + vx * arriveT;
          let byAt = by0 + vy * arriveT;
          if (this.nbWillBounce[bi] === 1) {
            if (bxAt < 18) bxAt = 36 - bxAt;
            else if (bxAt > ARENA_WIDTH - 18) bxAt = 2 * (ARENA_WIDTH - 18) - bxAt;
            if (byAt < 18) byAt = 36 - byAt;
          }
          const rx = bxAt - cx;
          const ry = byAt - cy;

          const d0Sq = rx * rx + ry * ry;
          if (d0Sq < hardFutureRSq) {
            const d0 = Math.sqrt(d0Sq);
            const v = (950_000 + (hardFutureR - d0) * 45_000) / (1 + arriveT * 3.0);
            futureDanger += v;
            nearDanger += v;
          }

          const v2 = vx * vx + vy * vy;
          let tca = 0;
          if (v2 > 1) {
            tca = -(rx * vx + ry * vy) / v2;
            if (tca < 0) tca = 0;
            else if (tca > lookaheadSec) tca = lookaheadSec;
          }
          const fx = rx + vx * tca;
          const fy = ry + vy * tca;
          const dMinSq = fx * fx + fy * fy;

          if (dMinSq < hardFutureRSq) {
            const dMin = Math.sqrt(dMinSq);
            const totalT = arriveT + tca;
            const timeWeight = 1 / (1 + totalT * 6.5);
            const v = (340_000 + (hardFutureR - dMin) * 24_000) * timeWeight;
            futureDanger += v;
            if (totalT <= 0.14) nearDanger += v;
          } else if (dMinSq < softRSq) {
            const dMin = Math.sqrt(dMinSq);
            const norm = (softR - dMin) / (softR - hardFutureR);
            futureDanger += (240 * norm * norm * norm) / (1 + (arriveT + tca) * 3.0);
            if (ci <= NUM_RADIAL * 2 && ndSq >= (hitR0 + 7) * (hitR0 + 7) && ndSq <= (hitR0 + 26) * (hitR0 + 26)) {
              grazeBonus -= 14;
            }
          }

          if (isMultiTick) {
            const midT = arriveT * 0.5;
            const mdx = bx0 + vx * midT - mx;
            const mdy = by0 + vy * midT - my;
            const midHard = hitR0 + 3.0;
            if (mdx * mdx + mdy * mdy < midHard * midHard) {
              futureDanger += 550_000;
              nearDanger += 550_000;
            }
          }

          // 2B) Additive 7-waypoint exact nonlinear/phased hard-core guard (accel, curve, bounce, pause_reaim, pause_turn)
          if (this.nbIsLinear[bi] === 0) {
            const bx2 = this.nbX2[bi]!;
            const by2 = this.nbY2[bi]!;
            const bx3 = this.nbX3[bi]!;
            const by3 = this.nbY3[bi]!;
            const bx4 = this.nbX4[bi]!;
            const by4 = this.nbY4[bi]!;
            const bx5 = this.nbX5[bi]!;
            const by5 = this.nbY5[bi]!;
            const nlHardR = hardFutureR + 1.5;
            const nlHardRSq = nlHardR * nlHardR;
            let nlHardDanger = 0;

            if (!isMultiTick) {
              const d12Sq = sweptRelativeDistSq(bx1 - cx, by1 - cy, bx2 - bx1, by2 - by1);
              if (d12Sq < nlHardRSq) {
                const v = 340_000 / (1 + midT12 * 4.5);
                if (v > nlHardDanger) nlHardDanger = v;
                nearDanger += v;
              }
            }
            if (!isRing4) {
              const d23Sq = sweptRelativeDistSq(bx2 - cx, by2 - cy, bx3 - bx2, by3 - by2);
              if (d23Sq < nlHardRSq) {
                const v = 320_000 / (1 + midT23 * 4.5);
                if (v > nlHardDanger) nlHardDanger = v;
                nearDanger += v;
              }
            }
            const d34Sq = sweptRelativeDistSq(bx3 - cx, by3 - cy, bx4 - bx3, by4 - by3);
            if (d34Sq < nlHardRSq) {
              const v = 260_000 / (1 + midT34 * 4.5);
              if (v > nlHardDanger) nlHardDanger = v;
            }
            const d45Sq = sweptRelativeDistSq(bx4 - cx, by4 - cy, bx5 - bx4, by5 - by4);
            if (d45Sq < nlHardRSq) {
              const v = 260_000 / (1 + midT45 * 4.5);
              if (v > nlHardDanger) nlHardDanger = v;
            }
            if (isMultiTick) {
              const bx6 = this.nbX6[bi]!;
              const by6 = this.nbY6[bi]!;
              const segDx = isRing3 ? (bx6 - bx5) * 0.5 : bx6 - bx5;
              const segDy = isRing3 ? (by6 - by5) * 0.5 : by6 - by5;
              const d56Sq = sweptRelativeDistSq(bx5 - cx, by5 - cy, segDx, segDy);
              if (d56Sq < nlHardRSq) {
                const v = 260_000 / (1 + midT56 * 4.5);
                if (v > nlHardDanger) nlHardDanger = v;
              }
            }
            futureDanger += nlHardDanger;
          }
        }

        // B. Pre-packed hostile lethal lasers & warmup telegraphs (exact next-tick age + ignition-aware crossing guard!)
        if (hbCount > 0) {
          const arriveTicks = isRing4 ? 7 : isRing3 ? 3 : 1;
          for (let b = 0; b < hbCount; b++) {
            const x1 = this.hbX1[b]!;
            const y1 = this.hbY1[b]!;
            const bdx = this.hbDx[b]!;
            const bdy = this.hbDy[b]!;
            const invL2 = this.hbInvLenSq[b]!;
            const beamHitR = this.hbHitR[b]!;
            const beamHardNextR = beamHitR - 2.6; // Exact width*0.48 + playerHitR + 1.2px for next-tick bomb check
            const isActiveNext = this.hbActiveNext[b] === 1;
            const isTele = this.hbIsTele[b] === 1;
            const ticksToAct = this.hbTicksToActive[b]!;
            const imminentFire = !isActiveNext && ticksToAct <= 8;
            const aboutToFire = !isActiveNext && ticksToAct <= 26;

            const distCurSq = pointToSegmentDistSq(px, py, x1, y1, bdx, bdy, invL2);
            const distNextSq = pointToSegmentDistSq(nx, ny, x1, y1, bdx, bdy, invL2);
            const distCandSq = pointToSegmentDistSq(cx, cy, x1, y1, bdx, bdy, invL2);
            const alreadyInside = distCurSq < beamHitR * beamHitR;

            // Prevent multi-tick escape rings from crossing a laser that is lethal now OR will ignite during traversal
            // (ONLY when currently outside the beam — never block evacuating OUT of a warming beam!)
            const lethalOnPath = isActiveNext || (!isTele && ticksToAct <= arriveTicks);
            let crossesLethal = false;
            if (lethalOnPath && isMultiTick && !alreadyInside) {
              const midDistSq = pointToSegmentDistSq(mx, my, x1, y1, bdx, bdy, invL2);
              if (
                midDistSq < beamHitR * beamHitR ||
                segmentsIntersect(px, py, cx, cy, x1, y1, bdx, bdy)
              ) {
                crossesLethal = true;
              }
            }

            if (isActiveNext && distNextSq < beamHardNextR * beamHardNextR) {
              immediateDanger += 9_000_000 + (beamHardNextR - Math.sqrt(distNextSq)) * 200_000;
            } else if (crossesLethal) {
              futureDanger += 2_200_000;
              nearDanger += 2_200_000;
            } else {
              // If already inside a warming beam about to ignite, reward moving strictly farther away on next tick!
              if (!isTele && ticksToAct <= 3 && distNextSq < beamHitR * beamHitR) {
                if (!alreadyInside || distNextSq <= distCurSq + 1) {
                  futureDanger += 1_800_000;
                  nearDanger += 1_800_000;
                } else {
                  // Evacuating outward: smaller penalty inversely proportional to progress
                  futureDanger += 350_000 * (beamHitR - Math.sqrt(distNextSq)) / Math.max(1, beamHitR);
                }
              }
              const safeMargin = beamHitR + (isTele || aboutToFire ? 11 : 4.5);
              if (distCandSq < safeMargin * safeMargin) {
                const beamUrgency = isActiveNext
                  ? 1_200_000
                  : imminentFire
                    ? 1_050_000
                    : aboutToFire
                      ? 650_000
                      : 180_000;
                futureDanger += beamUrgency;
                if (isActiveNext || ticksToAct <= 10) nearDanger += beamUrgency;
              } else {
                const haloR = beamHitR + 58;
                if (distCandSq < haloR * haloR) {
                  const gap = Math.sqrt(distCandSq) - beamHitR + 3;
                  futureDanger += (isActiveNext || imminentFire ? 6_500 : 2_400) / (gap * gap);
                }
              }
            }
          }
        }

        // C. Kamikaze enemy body avoidance (normal enemies don't collide-kill, only kamikaze bursts!)
        if (kamikazeNear) {
          for (let r = 0; r < eMax; r++) {
            if (enemies.pool.alive[r] === 0) continue;
            if (((world.catalog.enemies[enemies.defId[r]!]?.traitMask ?? 0) & ENEMY_TRAIT_KAMIKAZE_BURST) === 0) continue;
            const kr = playerHitR + enemies.radius[r]! * 0.55 + 14;
            const d = Math.hypot(enemies.x[r]! - cx, enemies.y[r]! - cy);
            if (d < kr) {
              immediateDanger += 2_000_000;
            } else if (d < kr + 60) {
              futureDanger += 2_400 / Math.max(4, d - kr);
            }
          }
        }
      }

      this.candImmDanger[ci] = immediateDanger;
      this.candNearDanger[ci] = nearDanger;
      this.candFutDanger[ci] = futureDanger;
      this.candGrazeBonus[ci] = grazeBonus;
    }

    // 8B. Pass 2: 16-Sector Corridor Openness & Enclosure ("封死 / 必死局") Analysis
    // Zero interference when open corridors exist; only activates when truly boxed in (<= 2 open corridors).
    let openCorridors = 0;
    let safe1TickCount = this.candImmDanger[0]! < 5_000_000 ? 1 : 0;
    const minR3ReachSq = (r3Dist * 0.65) * (r3Dist * 0.65);
    const minR4ReachSq = (r4Dist * 0.55) * (r4Dist * 0.55);

    for (let d = 0; d < NUM_RADIAL; d++) {
      const iFocus = 1 + d;
      const iFast = 1 + NUM_RADIAL + d;
      const iRing3 = 1 + NUM_RADIAL * 2 + d;
      const iRing4 = 1 + NUM_RADIAL * 3 + d;

      if (this.candImmDanger[iFocus]! < 5_000_000) safe1TickCount++;
      if (this.candImmDanger[iFast]! < 5_000_000) safe1TickCount++;

      const r3x = this.candX[iRing3]!;
      const r3y = this.candY[iRing3]!;
      const r4x = this.candX[iRing4]!;
      const r4y = this.candY[iRing4]!;
      const r3ReachSq = (r3x - px) * (r3x - px) + (r3y - py) * (r3y - py);
      const r4ReachSq = (r4x - px) * (r4x - px) + (r4y - py) * (r4y - py);
      const r3NotWallTrap =
        r3ReachSq >= minR3ReachSq && r3x >= 64 && r3x <= ARENA_WIDTH - 64 && r3y <= 1195;
      const r4NotWallTrap =
        r4ReachSq >= minR4ReachSq && r4x >= 64 && r4x <= ARENA_WIDTH - 64 && r4y <= 1195;

      const r3Clear =
        r3NotWallTrap &&
        this.candImmDanger[iRing3]! < 5_000_000 &&
        this.candNearDanger[iRing3]! < 500_000;
      const r4Clear =
        r4NotWallTrap &&
        this.candImmDanger[iRing4]! < 5_000_000 &&
        this.candNearDanger[iRing4]! < 500_000;
      const isOpen = r3Clear || r4Clear ? 1 : 0;
      this.sectorOpen[d] = isOpen;
      if (isOpen) {
        openCorridors++;
      }
    }

    const enclosedPressure =
      !invulnFree &&
      openCorridors <= 2 &&
      (this.candImmDanger[0]! >= 5_000_000 || this.candNearDanger[0]! >= 500_000);
    const totalEnclosure = !invulnFree && openCorridors === 0 && safe1TickCount === 0;

    // 8C. Pass 3: Combine Threat + Boss-Centric Enclosure Breakout + Anti-Corner + Strategic Goal
    let bestIdx = 0;
    let bestTotalCost = 1e18;
    let bestImmediateDanger = 1e18;
    const curPosDanger = this.candImmDanger[0]! + this.candFutDanger[0]!;
    let bestGrazing = false;

    for (let ci = 0; ci < count; ci++) {
      const cx = this.candX[ci]!;
      const cy = this.candY[ci]!;
      const nx = this.candNextX[ci]!;
      const ny = this.candNextY[ci]!;
      const immediateDanger = this.candImmDanger[ci]!;
      const futureDanger = this.candFutDanger[ci]!;
      const grazeBonus = this.candGrazeBonus[ci]!;
      const combinedDanger = immediateDanger + futureDanger;

      let posCost = 0;

      // Gentle enclosure breakout nudge ONLY when boxed in (<= 2 open corridors & current tile threatened);
      // never overrides bullet-avoidance hard shells or causes laser jitter!
      if (ci > 0 && !invulnFree && enclosedPressure) {
        const dir = (ci - 1) & (NUM_RADIAL - 1);
        const leftDir = (dir + NUM_RADIAL - 1) & (NUM_RADIAL - 1);
        const rightDir = (dir + 1) & (NUM_RADIAL - 1);
        const localOpen =
          this.sectorOpen[dir]! + this.sectorOpen[leftDir]! + this.sectorOpen[rightDir]!;
        if (localOpen === 0) {
          posCost += 1_800;
        } else if (this.sectorOpen[dir] === 0) {
          posCost += 600;
        } else {
          posCost -= localOpen * 120;
        }
      }

      // D. Strong Anti-Corner / Anti-Bottom-Wall Centering (amplified when getting boxed in!)
      const wallMult = enclosedPressure ? 1.8 : 1.0;
      if (cx < 135) posCost += (135 - cx) * (135 - cx) * 0.045 * wallMult;
      if (cx > ARENA_WIDTH - 135) posCost += (cx - (ARENA_WIDTH - 135)) * (cx - (ARENA_WIDTH - 135)) * 0.045 * wallMult;
      if (cy > 1150) posCost += (cy - 1150) * (cy - 1150) * 0.075 * wallMult;
      if (cy < 220 && !wantPocDash) posCost += (220 - cy) * 1.4 * wallMult;

      // E. Strategic Goal (Relentless Boss X-axis DPS lock — beats soft halo, never overrides hard lethal shell!)
      const dxGoal = cx - desX;
      const dyGoal = cy - desY;
      const goalScale = enclosedPressure ? 0.65 : 1.0;
      const yWeight = wantPocDash ? 5.0 : hasBoss && cy > 820 ? 2.4 : 0.85;
      posCost += (Math.abs(dxGoal) * (hasBoss ? 26.0 : 4.2) + Math.abs(dyGoal) * yWeight) * goalScale;
      // Strong Focus-column firing lane bonus directly underneath active Boss
      if (hasBoss && !enclosedPressure && Math.abs(cx - targetX) < 55) {
        posCost -= (55 - Math.abs(cx - targetX)) * 8.0;
      }

      // Gentle stability & anti-oscillation bias (prefer smooth flow when safe)
      if (ci === 0 && combinedDanger < 35) posCost -= 4.0;
      const stepDx = nx - px;
      const stepDy = ny - py;
      const stepLen = Math.hypot(stepDx, stepDy);
      if (stepLen > 0.5) {
        const dot = (stepDx / stepLen) * this.lastMoveX + (stepDy / stepLen) * this.lastMoveY;
        posCost -= dot * 3.0;
      }

      // Prefer 1-tick Focus ring when safe & lined up under Boss for max focused DPS!
      if (this.candFocus[ci] === 1 && hasBoss && Math.abs(cx - targetX) < 62 && combinedDanger < 260) {
        posCost -= 32;
      }

      const totalCost = combinedDanger + posCost + (combinedDanger < 120 ? grazeBonus : 0);
      if (totalCost < bestTotalCost) {
        bestTotalCost = totalCost;
        bestIdx = ci;
        bestImmediateDanger = immediateDanger;
        bestGrazing = combinedDanger < 120 && grazeBonus < 0;
      }
    }

    // 9. Emit Exact Normalized Input for the Winning Candidate
    const winNextX = this.candNextX[bestIdx]!;
    const winNextY = this.candNextY[bestIdx]!;
    const useFocus = this.candFocus[bestIdx] === 1;
    const dx = winNextX - px;
    const dy = winNextY - py;
    const dist = Math.hypot(dx, dy);
    const chosenStep = useFocus ? focusStep : fastStep;

    if (dist > 0.35) {
      const mag = Math.min(1, dist / Math.max(0.5, chosenStep));
      out.moveX = (dx / dist) * mag;
      out.moveY = (dy / dist) * mag;
    } else {
      out.moveX = 0;
      out.moveY = 0;
    }
    out.focus = useFocus;
    this.lastMoveX = out.moveX;
    this.lastMoveY = out.moveY;

    // 10. Zero-Waste Emergency Bomb (ONLY when every candidate guarantees next-tick hit — preserves Spell Captures!)
    if (isTouhou) {
      const unavoidableNextHit = bestImmediateDanger >= 5_000_000;
      if (!invulnFree && world.touhou.bombs > 0 && unavoidableNextHit) {
        out.triggerOverdrive = true;
      }
    } else {
      if (world.overdriveEnergy >= 100 && world.overdriveTicks <= 0) {
        if (
          bestImmediateDanger >= 5_000_000 ||
          totalEnclosure ||
          world.ceasefireTicks > 0 ||
          world.hitWarnCount >= 3 ||
          hasBoss ||
          enemies.pool.count >= 12
        ) {
          out.triggerOverdrive = true;
        }
      }
    }

    // 11. Live Tactical Status Label
    if (out.triggerOverdrive && isTouhou) {
      this.tactic = '绝境决死';
    } else if (laserNearby) {
      this.tactic = '激光闪避';
    } else if (wantPocDash) {
      this.tactic = '冲顶收点';
    } else if (curPosDanger >= 150 || closeBulletCount >= 8 || enclosedPressure) {
      this.tactic = '穿弹微操';
    } else if (bestGrazing) {
      this.tactic = '极限擦弹';
    } else {
      this.tactic = '对轴集火';
    }

    this.lastDanger = bestTotalCost;
    return this.packDecision(bestTotalCost);
  }
}
