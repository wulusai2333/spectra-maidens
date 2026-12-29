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
import { BEAM_FLAG_HOSTILE_LETHAL } from './tables';
import type { GameWorld, PlayerInputState } from './world';

const NUM_RADIAL = 16;
const MAX_CANDIDATES = 1 + NUM_RADIAL * 2 + 4; // 37 pre-allocated candidates (zero GC!)
const COS_TABLE = new Float64Array(NUM_RADIAL);
const SIN_TABLE = new Float64Array(NUM_RADIAL);
for (let i = 0; i < NUM_RADIAL; i++) {
  const a = (i / NUM_RADIAL) * Math.PI * 2;
  COS_TABLE[i] = Math.cos(a);
  SIN_TABLE[i] = Math.sin(a);
}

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

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-4) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

/**
 * TAS-grade Zero-GC Autonomous Spectator Bot ("电子斗蛐蛐 · 超级 AI 托管").
 *
 * Strictly fair: inspects world state read-only and outputs ONLY a standard
 * PlayerInputState (moveX, moveY, focus, triggerOverdrive, confirmAction).
 * Never mutates stats, never bypasses hitboxes, never cheats!
 */
export class SuperAutoPilot {
  private readonly candX = new Float64Array(MAX_CANDIDATES);
  private readonly candY = new Float64Array(MAX_CANDIDATES);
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

  private dialogueHoldTicks = 0;
  private lastDialogueKey = '';
  private stageClearHoldTicks = 0;
  private pocCooldownTicks = 0;
  private lastMoveX = 0;
  private lastMoveY = 0;

  tactic: AutoPilotTactic = '对轴集火';
  lastDanger = 0;

  /** Readable pause duration per Touhou dialogue line (default ~2.1s at 60Hz; tests can set lower). */
  dialogueReadTicks = 126;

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

  computeInput(world: GameWorld): AutoPilotDecision {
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

    // 1. Handle Touhou paused pre-fight dialogue gracefully (let spectators read banter, then advance!)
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
      return { input: out, tactic: this.tactic, dangerScore: 0 };
    }
    this.dialogueHoldTicks = 0;
    this.lastDialogueKey = '';

    // Auto-advance Touhou stage clear banner after brief celebration
    if (world.mode === 'touhou' && world.touhou.stagePhase === 'stage_clear') {
      this.stageClearHoldTicks++;
      if (this.stageClearHoldTicks >= 80) {
        out.confirmAction = true;
        this.stageClearHoldTicks = 0;
      }
    } else {
      this.stageClearHoldTicks = 0;
    }

    if (this.pocCooldownTicks > 0) this.pocCooldownTicks--;

    // 2. Frame-perfect 10-frame Clutch Deathbomb!
    if (isTouhou && world.touhou.deathbombTicks > 0 && world.touhou.bombs > 0) {
      out.triggerOverdrive = true;
      this.tactic = '绝境决死';
      this.lastDanger = 100_000;
      return { input: out, tactic: this.tactic, dangerScore: this.lastDanger };
    }

    const px = world.playerX;
    const py = world.playerY;
    const ch = world.getActiveCharacter();
    const fastSpeed = isTouhou ? ch.touhou.highSpeedMove : 480;
    const focusSpeed = isTouhou ? ch.touhou.focusMove : 216;
    const hitboxR = isTouhou ? 4.2 : 5.8;

    // 3. Identify primary combat target (Boss > Midboss > Elite > lowest threatening enemy)
    const enemies = world.enemies;
    let targetX = ARENA_WIDTH * 0.5;
    let targetY = 260;
    let hasBoss = false;
    let hasTarget = false;
    let bestTargetScore = -1e9;

    const eMax = enemies.pool.maxRow;
    for (let r = 0; r < eMax; r++) {
      if (enemies.pool.alive[r] === 0) continue;
      const ex = enemies.x[r]!;
      const ey = enemies.y[r]!;
      if (ey < -30 || ey > ARENA_HEIGHT + 20) continue;
      const isB = enemies.isBoss[r] === 1;
      const isE = enemies.isElite[r] === 1;
      if (isB) hasBoss = true;
      const score = (isB ? 10_000 : isE ? 2_500 : 0) + ey * 1.1 - Math.abs(ex - px) * 0.45;
      if (score > bestTargetScore) {
        bestTargetScore = score;
        targetX = ex;
        targetY = ey;
        hasTarget = true;
      }
    }

    // 4. Evaluate Pickups & Opportunistic PoC Dash!
    const pickups = world.pickups;
    const pMax = pickups.pool.maxRow;
    let pickupValueSum = 0;
    let highValuePickupX = -1;
    let highValuePickupY = -1;
    let bestPickupW = 0;

    for (let r = 0; r < pMax; r++) {
      if (pickups.pool.alive[r] === 0) continue;
      if (pickups.magnetMode[r]! >= 2) continue; // Already PoC-vacuuming!
      const kind = pickups.kind[r]!;
      const ux = pickups.x[r]!;
      const uy = pickups.y[r]!;
      let w = 0;
      if (isTouhou) {
        if (kind === PICKUP_LIFE_PIECE) w = 110;
        else if (kind === PICKUP_BOMB_PIECE) w = 85;
        else if (kind === PICKUP_POWER_BIG) w = world.touhou.power < 4.0 ? 60 : 12;
        else if (kind === PICKUP_POWER_SMALL) w = world.touhou.power < 4.0 ? 18 : 6;
        else if (kind === PICKUP_POINT) w = 10;
      } else {
        if (kind === PICKUP_PURIFY_ORB) w = world.hitWarnCount > 0 ? 110 : 35;
        else if (kind === PICKUP_GP_ORB) w = 12;
      }
      pickupValueSum += w;
      const distPenalty = Math.hypot(ux - px, uy - py) * 0.08;
      if (w - distPenalty > bestPickupW) {
        bestPickupW = w - distPenalty;
        highValuePickupX = ux;
        highValuePickupY = uy;
      }
    }

    // Count upper-arena bullets to know whether a PoC dash is clean and safe
    const eBullets = world.enemyBullets;
    const ebMax = eBullets.pool.maxRow;
    let nearBulletCount = 0;
    let upperBulletCount = 0;
    let laserNearby = false;

    for (let r = 0; r < ebMax; r++) {
      if (eBullets.pool.alive[r] === 0) continue;
      const bx = eBullets.x[r]!;
      const by = eBullets.y[r]!;
      const dx = bx - px;
      const dy = by - py;
      if (dx * dx + dy * dy <= 165 * 165) nearBulletCount++;
      if (by < ARENA_HEIGHT * 0.56) upperBulletCount++;
    }

    // Check hostile lasers / telegraphs
    const beams = world.beams;
    const bMax = beams.pool.maxRow;
    let hasHostileBeam = false;
    for (let b = 0; b < bMax; b++) {
      if (beams.pool.alive[b] === 0) continue;
      const isLethal = (beams.flags[b]! & BEAM_FLAG_HOSTILE_LETHAL) !== 0;
      const isTele = beams.kind[b] === BEAM_TELEGRAPH;
      if (!isLethal && !isTele) continue;
      hasHostileBeam = true;
      const d = pointToSegmentDist(px, py, beams.x1[b]!, beams.y1[b]!, beams.x2[b]!, beams.y2[b]!);
      if (d < 130) laserNearby = true;
    }

    const collectLineY = ARENA_HEIGHT * 0.25;
    const wantPocDash =
      this.pocCooldownTicks === 0 &&
      pickupValueSum >= (isTouhou ? 68 : 84) &&
      upperBulletCount <= (hasBoss ? 10 : 18) &&
      !laserNearby &&
      (!hasBoss || targetY > 360 || upperBulletCount <= 6);

    if (py <= collectLineY + 12) {
      this.pocCooldownTicks = 95; // Drop right back into combat after triggering PoC vacuum!
    }

    // 5. Compute desired strategic anchor (desX, desY)
    let desX = hasTarget ? Math.max(85, Math.min(ARENA_WIDTH - 85, targetX)) : ARENA_WIDTH * 0.5;
    let desY = hasBoss
      ? Math.max(660, Math.min(1150, targetY + 460))
      : hasTarget
        ? Math.max(640, Math.min(1120, targetY + 340))
        : 980;

    if (wantPocDash) {
      desX = highValuePickupX >= 0 ? Math.max(120, Math.min(ARENA_WIDTH - 120, highValuePickupX)) : px;
      desY = collectLineY - 22;
    } else if (highValuePickupX >= 0 && bestPickupW >= 42 && highValuePickupY > 420 && nearBulletCount < 14) {
      // Opportunistic intercept of high-value Life/Bomb/Purify piece
      desX = highValuePickupX;
      desY = Math.min(ARENA_HEIGHT - 85, highValuePickupY + 35);
    }

    // 6. Populate 37 multi-scale zero-GC candidate positions
    const minX = 34;
    const maxX = ARENA_WIDTH - 34;
    const minY = 92;
    const maxY = ARENA_HEIGHT - 44;

    const microStep = Math.max(12, focusSpeed * FIXED_DT * 3.8);
    const macroStep = Math.max(38, fastSpeed * FIXED_DT * 6.5);

    this.candX[0] = px;
    this.candY[0] = py;
    let count = 1;

    for (let i = 0; i < NUM_RADIAL; i++) {
      const cx = px + COS_TABLE[i]! * microStep;
      const cy = py + SIN_TABLE[i]! * microStep;
      this.candX[count] = cx < minX ? minX : cx > maxX ? maxX : cx;
      this.candY[count] = cy < minY ? minY : cy > maxY ? maxY : cy;
      count++;
    }
    for (let i = 0; i < NUM_RADIAL; i++) {
      const cx = px + COS_TABLE[i]! * macroStep;
      const cy = py + SIN_TABLE[i]! * macroStep;
      this.candX[count] = cx < minX ? minX : cx > maxX ? maxX : cx;
      this.candY[count] = cy < minY ? minY : cy > maxY ? maxY : cy;
      count++;
    }

    // 4 Tactical jump anchors (direct toward desired, center safe-zone, lateral escapes)
    const toDesDist = Math.hypot(desX - px, desY - py);
    const hop = Math.min(toDesDist, 120);
    this.candX[count] = Math.max(minX, Math.min(maxX, px + (toDesDist > 1 ? ((desX - px) / toDesDist) * hop : 0)));
    this.candY[count] = Math.max(minY, Math.min(maxY, py + (toDesDist > 1 ? ((desY - py) / toDesDist) * hop : 0)));
    count++;
    this.candX[count] = Math.max(minX, Math.min(maxX, px - 125));
    this.candY[count] = Math.max(minY, Math.min(maxY, py));
    count++;
    this.candX[count] = Math.max(minX, Math.min(maxX, px + 125));
    this.candY[count] = Math.max(minY, Math.min(maxY, py));
    count++;
    this.candX[count] = ARENA_WIDTH * 0.5;
    this.candY[count] = 980;
    count++;

    // 7. Score every candidate (Danger + Strategic Goal + Continuity)
    let bestIdx = 0;
    let bestTotalCost = 1e18;
    let bestDanger = 1e18;
    let curPosDanger = 0;
    let bestGrazing = false;

    const invulnFree = world.invulnTicks > 18 || (isTouhou && world.touhou.bombActiveTicks > 12);

    for (let ci = 0; ci < count; ci++) {
      const cx = this.candX[ci]!;
      const cy = this.candY[ci]!;

      // Also verify 1-tick step midpoint along vector so bot doesn't tunnel through a bullet
      const stepDx = cx - px;
      const stepDy = cy - py;
      const stepDist = Math.hypot(stepDx, stepDy);
      const midX = stepDist > 18 ? px + (stepDx / stepDist) * Math.min(stepDist * 0.45, 16) : cx;
      const midY = stepDist > 18 ? py + (stepDy / stepDist) * Math.min(stepDist * 0.45, 16) : cy;

      let danger = 0;
      let grazeBonus = 0;

      if (!invulnFree) {
        // Enemy bullet swept closest-approach evaluation
        for (let r = 0; r < ebMax; r++) {
          if (eBullets.pool.alive[r] === 0) continue;
          const bx = eBullets.x[r]!;
          const by = eBullets.y[r]!;
          const rx = bx - cx;
          const ry = by - cy;
          if (rx > 340 || rx < -340 || ry > 380 || ry < -380) continue;

          const bvx = eBullets.vx[r]!;
          const bvy = eBullets.vy[r]!;
          const br = eBullets.radius[r]!;
          const safeR = br + hitboxR + 11;

          const d0Sq = rx * rx + ry * ry;
          const v2 = bvx * bvx + bvy * bvy;
          let tca = 0;
          if (v2 > 1) {
            tca = -(rx * bvx + ry * bvy) / v2;
            if (tca < 0) tca = 0;
            else if (tca > 0.50) tca = 0.50;
          }
          const fx = rx + bvx * tca;
          const fy = ry + bvy * tca;
          const dMin = Math.sqrt(fx * fx + fy * fy);

          if (d0Sq < safeR * safeR) {
            const d0 = Math.sqrt(d0Sq);
            danger += 130_000 + (safeR - d0) * 6_500;
          } else if (dMin < safeR) {
            danger += (92_000 + (safeR - dMin) * 3_200) / (1 + tca * 4.5);
          } else if (dMin < safeR + 52) {
            const gap = dMin - safeR + 4;
            danger += 2_600 / (gap * gap * (1 + tca * 2.2));
            // Stylish graze sweet spot when safely outside lethal shell
            if (d0Sq >= (safeR + 5) * (safeR + 5) && d0Sq <= (safeR + 30) * (safeR + 30)) {
              grazeBonus -= 18;
            }
          }

          // Check midpoint crossing to prevent jumping right across an imminent bullet
          if (stepDist > 18) {
            const mrx = bx - midX;
            const mry = by - midY;
            const mdSq = mrx * mrx + mry * mry;
            if (mdSq < (br + hitboxR + 6) * (br + hitboxR + 6)) {
              danger += 58_000;
            }
          }
        }

        // Hostile lethal lasers & telegraph warnings
        if (hasHostileBeam) {
          for (let b = 0; b < bMax; b++) {
            if (beams.pool.alive[b] === 0) continue;
            const isLethal = (beams.flags[b]! & BEAM_FLAG_HOSTILE_LETHAL) !== 0;
            const isTele = beams.kind[b] === BEAM_TELEGRAPH;
            if (!isLethal && !isTele) continue;

            const dist = pointToSegmentDist(cx, cy, beams.x1[b]!, beams.y1[b]!, beams.x2[b]!, beams.y2[b]!);
            const bw = Math.max(9, beams.width[b]! * 0.55) + hitboxR + 15;
            const isActiveNow = isLethal && beams.age[b]! >= beams.warmupTicks[b]!;
            if (dist < bw) {
              danger += isActiveNow ? 160_000 : 72_000;
            } else if (dist < bw + 65) {
              const gap = dist - bw + 4;
              danger += (isActiveNow ? 5_500 : 2_800) / (gap * gap);
            }
          }
        }

        // Enemy body collision avoidance
        for (let r = 0; r < eMax; r++) {
          if (enemies.pool.alive[r] === 0) continue;
          const ex = enemies.x[r]!;
          const ey = enemies.y[r]!;
          const er = enemies.radius[r]! + hitboxR + 16;
          const d = Math.hypot(ex - cx, ey - cy);
          if (d < er) {
            danger += 88_000 + (er - d) * 1_800;
          } else if (d < er + 58) {
            const gap = d - er + 4;
            danger += 1_800 / (gap * gap);
          }
        }
      }

      if (ci === 0) curPosDanger = danger;

      // Wall & corner anti-trap bias (keep room to maneuver!)
      let posCost = 0;
      if (cx < 88) posCost += (88 - cx) * 1.4;
      if (cx > ARENA_WIDTH - 88) posCost += (cx - (ARENA_WIDTH - 88)) * 1.4;
      if (cy > ARENA_HEIGHT - 115) posCost += (cy - (ARENA_HEIGHT - 115)) * 1.8;
      if (cy < 150 && !wantPocDash) posCost += (150 - cy) * 1.1;

      // Strategic alignment cost (Boss X-lock matters heavily for focused DPS!)
      const dxGoal = cx - desX;
      const dyGoal = cy - desY;
      posCost += Math.abs(dxGoal) * (hasBoss ? 0.52 : 0.34) + Math.abs(dyGoal) * (wantPocDash ? 0.65 : 0.24);

      // Gentle motion continuity to avoid micro-jitter
      if (ci === 0 && danger < 80) posCost -= 4;
      if (stepDist > 1) {
        const dot = (stepDx / stepDist) * this.lastMoveX + (stepDy / stepDist) * this.lastMoveY;
        posCost -= dot * 3.5;
      }

      const totalCost = danger + posCost + (danger < 250 ? grazeBonus : 0);
      if (totalCost < bestTotalCost) {
        bestTotalCost = totalCost;
        bestIdx = ci;
        bestDanger = danger;
        bestGrazing = danger < 250 && grazeBonus < 0;
      }
    }

    // 8. Convert winning candidate into clean normalized PlayerInputState
    const winX = this.candX[bestIdx]!;
    const winY = this.candY[bestIdx]!;
    const dx = winX - px;
    const dy = winY - py;
    const dist = Math.hypot(dx, dy);

    // Choose Focus (Shift) vs High-Speed cleanly
    const tightDodge = curPosDanger >= 180 || nearBulletCount >= 8;
    const alignedOnBoss = hasBoss && Math.abs(px - targetX) < 55 && !wantPocDash && !laserNearby;
    const needFastEscape = laserNearby || curPosDanger >= 24_000 || wantPocDash || dist > 62;
    const useFocus = !needFastEscape && (tightDodge || alignedOnBoss);

    const stepSpeed = (useFocus ? focusSpeed : fastSpeed) * FIXED_DT;
    if (dist > 1.8) {
      const mag = Math.min(1, dist / Math.max(1, stepSpeed));
      out.moveX = (dx / dist) * mag;
      out.moveY = (dy / dist) * mag;
    } else {
      out.moveX = 0;
      out.moveY = 0;
    }
    out.focus = useFocus;
    this.lastMoveX = out.moveX;
    this.lastMoveY = out.moveY;

    // 9. Smart Tactical Bomb (Touhou) or Overdrive (Incremental)
    if (isTouhou) {
      // Only panic-bomb if completely boxed in with unavoidable lethal danger & not already invuln
      if (!invulnFree && world.touhou.bombs > 0 && bestDanger >= 88_000) {
        out.triggerOverdrive = true;
      }
    } else {
      // Incremental mode: fire Overdrive to cleanse Ceasefire / high warning stacks, burst Bosses, or clear big crowds
      if (world.overdriveEnergy >= 100 && world.overdriveTicks <= 0) {
        if (
          world.ceasefireTicks > 0 ||
          world.hitWarnCount >= 3 ||
          hasBoss ||
          enemies.pool.count >= 12
        ) {
          out.triggerOverdrive = true;
        }
      }
    }

    // 10. Determine live tactical HUD status label
    if (out.triggerOverdrive && isTouhou) {
      this.tactic = '绝境决死';
    } else if (laserNearby) {
      this.tactic = '激光闪避';
    } else if (wantPocDash) {
      this.tactic = '冲顶收点';
    } else if (curPosDanger >= 300 || nearBulletCount >= 10) {
      this.tactic = '穿弹微操';
    } else if (bestGrazing) {
      this.tactic = '极限擦弹';
    } else {
      this.tactic = '对轴集火';
    }

    this.lastDanger = bestDanger;
    return { input: out, tactic: this.tactic, dangerScore: bestDanger };
  }
}
