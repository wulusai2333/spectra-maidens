import {
  BEAM_PULSE_RING,
  bigMulScalar,
  BoundedRing,
  FIXED_DT,
  formatBigNum,
  RngBank,
  type BigNum,
  type CueEvent,
} from '@danmaku/core';
import type { EvolutionManager } from './evolution';
import { computePrestigeModifiers, type PrestigeState } from './prestige';
import { ENEMY_TRAIT_FRONT_SHIELD, type CompiledCatalog } from './registries';
import {
  ANCHOR_SINGULARITY,
  BEAM_FLAG_HOSTILE_LETHAL,
  BFLAG_BOSS_BULLET,
  BFLAG_CANCEL_HOSTILE,
  BFLAG_GRAZED,
  type BeamTable,
  type BulletTable,
  type EnemyTable,
} from './tables';
import { TOUHOU_DEATHBOMB_TICKS, type TouhouRuntimeState } from './touhou-mode';
import type { CharacterCombatDef, GameMode, LabRuleSim, SynergyDef } from './types';

export interface CombatCollisionHost {
  readonly catalog: CompiledCatalog;
  readonly rng: RngBank;
  readonly playerBullets: BulletTable;
  readonly enemyBullets: BulletTable;
  readonly enemies: EnemyTable;
  readonly beams: BeamTable;
  readonly cues: BoundedRing<CueEvent>;
  readonly evolution: EvolutionManager;
  readonly prestige: PrestigeState;
  readonly touhou: TouhouRuntimeState;
  readonly tmpB: BigNum;
  readonly aeRow: Int32Array;
  readonly aeX: Float64Array;
  readonly aeY: Float64Array;
  readonly aeR: Float32Array;
  readonly aeHandle: Float64Array;
  readonly aeCount: number;
  readonly aeMinY: number;
  readonly aeMaxY: number;
  readonly tick: number;
  readonly mode: GameMode;
  readonly labRuleSim: LabRuleSim;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerHitboxRadius: number;
  readonly playerGrazeRadius: number;
  grazeCount: number;
  maxGrazeCount: number;
  hitWarnCount: number;
  grazeCleanseAccum: number;
  grazeDecayTimer: number;
  grazeMult: number;
  overdriveEnergy: number;
  collapseWellCooldown: number;
  invulnTicks: number;
  ceasefireTicks: number;
  ceasefireTotalTicks: number;
  momentumStreak: number;
  screenShake: number;
  edgeFlashColor: number;
  edgeFlashAlpha: number;
  rebuildActiveEnemyCache(): void;
  clearHostileBullets(cx: number, cy: number, radius: number, allowYoungBoss?: boolean): number;
  damageEnemy(row: number, dmgM: number, dmgE: number, sourceWeaponIdx: number, applyShockTicks?: number): boolean;
  hasSynergy(effectKind: SynergyDef['effectKind']): boolean;
  spawnPlayerBullet(
    recipeIdx: number,
    x: number,
    y: number,
    angle: number,
    speed: number,
    dmgM: number,
    dmgE: number,
    sourceWeaponIdx: number,
    colorShiftHue: number,
    subDepth: number,
    p0: number,
    p1: number,
  ): number;
  isTouhouRulesActive(): boolean;
  getActiveCharacter(): CharacterCombatDef;
  grantTouhouScore(basePts: number): void;
  spawnAnchor(
    kind: number,
    x: number,
    y: number,
    radius: number,
    ttl: number,
    pulseInterval: number,
    colorHex: number,
    dmgM: number,
    dmgE: number,
    sourceWeaponIdx: number,
    p0: number,
    p1: number,
    p2: number,
  ): number;
  spawnBeamRow(
    kind: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    width: number,
    radius: number,
    coreColor: number,
    rimColor: number,
    warmupTicks: number,
    activeTicks: number,
    fadeTicks: number,
    seed: number,
    depthTier: number,
    jitterAmp: number,
    flags?: number,
  ): number;
}

export function stepWorldCollisions(host: CombatCollisionHost): void {
  // 1. Player Bullets vs Enemies (compact active-enemy cache + vertical AABB early reject — Zero-GC!)
  const pbMax = host.playerBullets.pool.maxRow;
  host.rebuildActiveEnemyCache();
  const aeCount = host.aeCount;
  const minEY = host.aeMinY;
  const maxEY = host.aeMaxY;

  if (aeCount > 0) {
    for (let b = 0; b < pbMax; b++) {
      if (host.playerBullets.pool.alive[b] === 0) continue;
      const bx = host.playerBullets.x[b]!;
      const by = host.playerBullets.y[b]!;
      const br = host.playerBullets.radius[b]!;

      if ((host.playerBullets.flags[b]! & BFLAG_CANCEL_HOSTILE) !== 0) {
        host.clearHostileBullets(bx, by, br + 12);
      }

      if (by + br < minEY || by - br > maxEY) continue;
      const lastHit = host.playerBullets.lastHitHandle[b]!;

      for (let ai = 0; ai < aeCount; ai++) {
        const e = host.aeRow[ai]!;
        if (host.enemies.pool.alive[e] === 0) continue;
        const eHandle = host.aeHandle[ai]!;
        if (eHandle === lastHit) continue;
        const dx = host.aeX[ai]! - bx;
        const dy = host.aeY[ai]! - by;

        // Physical Orbiting Satellite Shield Spheres (orbit_guard)
        const satMask = host.enemies.satMask[e]!;
        if (satMask !== 0 && host.playerBullets.pierceLeft[b] === 0) {
          const satOrbitR = host.aeR[ai]! + 28;
          if (dx * dx + dy * dy <= (satOrbitR + br + 14) * (satOrbitR + br + 14)) {
            const baseAng = host.tick * FIXED_DT * 3.1 + e * 0.9;
            let blockedBySat = false;
            for (let s = 0; s < 3; s++) {
              if ((satMask & (1 << s)) === 0) continue;
              const sAng = baseAng + (s * Math.PI * 2) / 3;
              const sx = host.aeX[ai]! + Math.cos(sAng) * satOrbitR;
              const sy = host.aeY[ai]! + Math.sin(sAng) * satOrbitR;
              const sHit = br + 11;
              if ((sx - bx) * (sx - bx) + (sy - by) * (sy - by) <= sHit * sHit) {
                blockedBySat = true;
                const rem = Math.max(0, host.enemies.satDurability[e]! - 1);
                host.enemies.satDurability[e] = rem;
                host.cues.push({ kind: 'vfx.spark_burst', x: sx, y: sy, radius: 14, color: 0x60a5fa, intensity: 0.7, priority: 2 });
                if (rem % 4 === 0) {
                  host.enemies.satMask[e] = satMask & ~(1 << s);
                  host.cues.push({ kind: 'vfx.ring_burst', x: sx, y: sy, radius: 34, color: 0x38bdf8, intensity: 0.85, priority: 1 });
                }
                host.playerBullets.pool.freeRow(b);
                break;
              }
            }
            if (blockedBySat) break;
          }
        }

        const hitR = br + host.aeR[ai]!;
        if (dx * dx + dy * dy <= hitR * hitR) {
          let dmgMul = 1.0;
          if ((host.catalog.enemies[host.enemies.defId[e]!]!.traitMask & ENEMY_TRAIT_FRONT_SHIELD) !== 0 && by > host.aeY[ai]! + 4 && host.enemies.shieldM[e]! > 0) {
            dmgMul = 0.45;
          }
          const killed = host.damageEnemy(
            e,
            host.playerBullets.dmgM[b]! * dmgMul,
            host.playerBullets.dmgE[b]!,
            host.playerBullets.sourceWeaponIdx[b]!,
          );
          host.playerBullets.lastHitHandle[b] = eHandle;

          const recipe = host.catalog.bullets[host.playerBullets.recipeId[b]!]!;
          const vis = host.catalog.visuals[recipe.visualIndex]!;
          if (vis.hitCue && (b & 1) === 0) {
            host.cues.push({
              kind: vis.hitCue,
              x: bx,
              y: by,
              radius: 16,
              color: host.playerBullets.colorHex[b]!,
              intensity: 0.7,
              priority: 2,
            });
          }

          if (recipe.def.payloads) {
            triggerBulletPayloadsForWorld(host, b, 'onHit', bx, by, e);
            if (killed) triggerBulletPayloadsForWorld(host, b, 'onKill', bx, by, e);
          }

          // Synergy: 「樱雪星河」 — Sakura petals refract rainbow stars on hit!
          if (host.hasSynergy('sakura_star_river') && recipe.def.id.includes('sakura') && host.playerBullets.subDepth[b]! === 0) {
            const starIdx = host.catalog.bulletById.get('bullet.rainbow_star') ?? -1;
            if (starIdx >= 0) {
              const ang = host.playerBullets.angle[b]! + host.rng.stream('syn').range(-0.6, 0.6);
              host.spawnPlayerBullet(starIdx, bx, by, ang, 520, host.playerBullets.dmgM[b]! * 0.5, host.playerBullets.dmgE[b]!, host.playerBullets.sourceWeaponIdx[b]!, 0.35, 1, 0, 0);
            }
          }

          const pierce = host.playerBullets.pierceLeft[b]!;
          if (pierce > 0) {
            host.playerBullets.pierceLeft[b] = pierce - 1;
          } else {
            host.playerBullets.pool.freeRow(b);
            break;
          }
        }
      }
    }
  }

  // 2. Hostile Bullets vs Player Hitbox & Precision Graze Ring!
  const ebMax = host.enemyBullets.pool.maxRow;
  const grazeR2 = host.playerGrazeRadius * host.playerGrazeRadius;
  for (let b = 0; b < ebMax; b++) {
    if (host.enemyBullets.pool.alive[b] === 0) continue;
    const dx = host.enemyBullets.x[b]! - host.playerX;
    const dy = host.enemyBullets.y[b]! - host.playerY;
    const d2 = dx * dx + dy * dy;

    if ((host.enemyBullets.flags[b]! & BFLAG_GRAZED) === 0 && d2 <= grazeR2) {
      host.enemyBullets.flags[b] = host.enemyBullets.flags[b]! | BFLAG_GRAZED;
      host.grazeCount++;
      if (host.mode !== 'sandbox' && host.grazeCount > host.maxGrazeCount) host.maxGrazeCount = host.grazeCount;
      if (host.isTouhouRulesActive()) {
        host.grantTouhouScore(500);
      } else if (host.hitWarnCount > 0) {
        host.grazeCleanseAccum++;
        if (host.grazeCleanseAccum >= 30) {
          host.grazeCleanseAccum = 0;
          host.hitWarnCount = Math.max(0, host.hitWarnCount - 1);
          host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 40, radius: 0, color: 0x38f2ff, intensity: 0.95, priority: 1, label: '✦ 擦弹净化 -1' });
        }
      }
      host.grazeDecayTimer = 150;
      const gMul = host.evolution.getGrazeOverdriveMultiplier();
      const chPassiveGraze = !host.isTouhouRulesActive() && host.getActiveCharacter().incremental.passiveKind === 'graze_charge' ? 1.25 : 1.0;
      const maxGraze = 2.5 + host.evolution.buffs.grazeOverdriveStacks * 0.35;
      host.grazeMult = Math.min(maxGraze, host.grazeMult + 0.045 * gMul);
      host.overdriveEnergy = Math.min(100, host.overdriveEnergy + 2.6 * gMul * chPassiveGraze);
      host.cues.push({
        kind: 'vfx.brush_spark',
        x: (host.playerX + host.enemyBullets.x[b]!) * 0.5,
        y: (host.playerY + host.enemyBullets.y[b]!) * 0.5,
        radius: 14,
        color: 0xffffff,
        intensity: 0.9,
        priority: 1,
      });
      host.cues.push({
        kind: 'sfx.brush',
        x: host.playerX,
        y: host.playerY,
        radius: 0,
        color: 0xffffff,
        intensity: 0.85,
        priority: 1,
        pitchScale: 0.95 + Math.min(0.45, (host.grazeMult - 1) * 0.25),
      });
    }

    const hitR = host.playerHitboxRadius + host.enemyBullets.radius[b]! * 0.42;
    if (d2 <= hitR * hitR) {
      host.enemyBullets.pool.freeRow(b);
      damagePlayerForWorld(host, 18);
    }
  }

  // 3. Hostile Lethal Warning Lasers vs Player Hitbox & Laser Graze!
  const beamMax = host.beams.pool.maxRow;
  for (let r = 0; r < beamMax; r++) {
    if (host.beams.pool.alive[r] === 0) continue;
    if ((host.beams.flags[r]! & BEAM_FLAG_HOSTILE_LETHAL) === 0) continue;
    const age = host.beams.age[r]!;
    const warm = host.beams.warmupTicks[r]!;
    const act = host.beams.activeTicks[r]!;
    if (age < warm || age > warm + act) continue;

    const x1 = host.beams.x1[r]!;
    const y1 = host.beams.y1[r]!;
    const x2 = host.beams.x2[r]!;
    const y2 = host.beams.y2[r]!;
    const sx = x2 - x1;
    const sy = y2 - y1;
    const segLen2 = sx * sx + sy * sy;
    if (segLen2 < 1) continue;
    const proj = Math.max(0, Math.min(1, ((host.playerX - x1) * sx + (host.playerY - y1) * sy) / segLen2));
    const cx = x1 + sx * proj;
    const cy = y1 + sy * proj;
    const dist = Math.hypot(host.playerX - cx, host.playerY - cy);
    const beamHalf = host.beams.width[r]! * 0.48;

    if (dist <= beamHalf + host.playerHitboxRadius) {
      damagePlayerForWorld(host, 24);
      break;
    } else if (dist <= beamHalf + host.playerGrazeRadius && host.tick % 6 === 0) {
      host.grazeCount++;
      if (host.mode !== 'sandbox' && host.grazeCount > host.maxGrazeCount) host.maxGrazeCount = host.grazeCount;
      if (host.isTouhouRulesActive()) {
        host.grantTouhouScore(500);
      } else if (host.hitWarnCount > 0) {
        host.grazeCleanseAccum++;
        if (host.grazeCleanseAccum >= 30) {
          host.grazeCleanseAccum = 0;
          host.hitWarnCount = Math.max(0, host.hitWarnCount - 1);
          host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 40, radius: 0, color: 0x38f2ff, intensity: 0.95, priority: 1, label: '✦ 擦弹净化 -1' });
        }
      }
      host.grazeDecayTimer = 150;
      const gMul = host.evolution.getGrazeOverdriveMultiplier();
      const chPassiveGraze = !host.isTouhouRulesActive() && host.getActiveCharacter().incremental.passiveKind === 'graze_charge' ? 1.25 : 1.0;
      const maxGraze = 2.5 + host.evolution.buffs.grazeOverdriveStacks * 0.35;
      host.grazeMult = Math.min(maxGraze, host.grazeMult + 0.045 * gMul);
      host.overdriveEnergy = Math.min(100, host.overdriveEnergy + 2.6 * gMul * chPassiveGraze);
      host.cues.push({ kind: 'vfx.brush_spark', x: (host.playerX + cx) * 0.5, y: (host.playerY + cy) * 0.5, radius: 14, color: 0xfef08a, intensity: 0.9, priority: 1 });
      host.cues.push({ kind: 'sfx.brush', x: host.playerX, y: host.playerY, radius: 0, color: 0xffffff, intensity: 0.7, priority: 2, pitchScale: 0.95 + Math.min(0.45, (host.grazeMult - 1) * 0.25) });
    }
  }
}

export function triggerBulletPayloadsForWorld(
  host: CombatCollisionHost,
  bRow: number,
  trigger: 'onHit' | 'onKill' | 'onExpire',
  x: number,
  y: number,
  hitEnemyRow = -1,
): void {
  const recipe = host.catalog.bullets[host.playerBullets.recipeId[bRow]!]!;
  if (!recipe.def.payloads) return;
  for (const p of recipe.def.payloads) {
    if (p.trigger !== trigger) continue;
    if (p.kind === 'aoe_blast' || p.kind === 'chain_blast_on_kill') {
      const rad = p.radius ?? 75;
      bigMulScalar(host.playerBullets.dmgM[bRow]!, host.playerBullets.dmgE[bRow]!, p.damageMul ?? 0.65, host.tmpB);
      const aoeM = host.tmpB.m;
      const aoeE = host.tmpB.e;
      const eMax = host.enemies.pool.maxRow;
      for (let er = 0; er < eMax; er++) {
        if (host.enemies.pool.alive[er] === 0) continue;
        if (Math.hypot(host.enemies.x[er]! - x, host.enemies.y[er]! - y) <= rad + host.enemies.radius[er]!) {
          host.damageEnemy(er, aoeM, aoeE, host.playerBullets.sourceWeaponIdx[bRow]!);
        }
      }
      host.cues.push({
        kind: 'vfx.ring_burst',
        x,
        y,
        radius: rad,
        color: host.playerBullets.colorHex[bRow]!,
        intensity: 0.85,
        priority: 1,
      });
      if (p.kind === 'aoe_blast' && host.hasSynergy('collapse_well') && host.collapseWellCooldown <= 0) {
        host.collapseWellCooldown = 48;
        host.spawnAnchor(
          ANCHOR_SINGULARITY,
          x,
          y,
          95,
          105,
          14,
          0xf43f5e,
          host.playerBullets.dmgM[bRow]! * 0.45,
          host.playerBullets.dmgE[bRow]!,
          host.playerBullets.sourceWeaponIdx[bRow]!,
          165,
          3.5,
          0,
        );
      }
    } else if (p.kind === 'slow_field') {
      const rad = p.radius ?? 155;
      const r2 = rad * rad;
      const eMax = host.enemies.pool.maxRow;
      for (let er = 0; er < eMax; er++) {
        if (host.enemies.pool.alive[er] === 0 || host.enemies.isBoss[er] !== 0) continue;
        const dx = host.enemies.x[er]! - x;
        const dy = host.enemies.y[er]! - y;
        if (dx * dx + dy * dy <= r2) {
          host.enemies.vx[er] = host.enemies.vx[er]! * 0.45;
          host.enemies.vy[er] = host.enemies.vy[er]! * 0.45;
        }
      }
      const ebMax = host.enemyBullets.pool.maxRow;
      for (let eb = 0; eb < ebMax; eb++) {
        if (host.enemyBullets.pool.alive[eb] === 0) continue;
        if ((host.enemyBullets.flags[eb]! & BFLAG_BOSS_BULLET) !== 0 && host.enemyBullets.age[eb]! < 45) continue;
        const dx = host.enemyBullets.x[eb]! - x;
        const dy = host.enemyBullets.y[eb]! - y;
        if (dx * dx + dy * dy <= r2) {
          host.enemyBullets.vx[eb] = host.enemyBullets.vx[eb]! * 0.58;
          host.enemyBullets.vy[eb] = host.enemyBullets.vy[eb]! * 0.58;
        }
      }
      host.spawnBeamRow(BEAM_PULSE_RING, x, y, x, y, 6, rad, 0xfef08a, 0xc084fc, 0, 14, 18, host.rng.stream('vfx').nextU32(), 0, 0, 1);
    } else if (p.kind === 'resonance_mark') {
      const threshold = p.stackThreshold ?? 4;
      const rad = p.radius ?? 140;
      if (trigger === 'onHit' && hitEnemyRow >= 0 && host.enemies.pool.alive[hitEnemyRow] === 1) {
        const nextStacks = host.enemies.resonanceStacks[hitEnemyRow]! + 1;
        if (nextStacks >= threshold) {
          host.enemies.resonanceStacks[hitEnemyRow] = 0;
          bigMulScalar(host.playerBullets.dmgM[bRow]!, host.playerBullets.dmgE[bRow]!, p.damageMul ?? 2.6, host.tmpB);
          const boomM = host.tmpB.m;
          const boomE = host.tmpB.e;
          const eMax = host.enemies.pool.maxRow;
          for (let er = 0; er < eMax; er++) {
            if (host.enemies.pool.alive[er] === 0) continue;
            if (Math.hypot(host.enemies.x[er]! - x, host.enemies.y[er]! - y) <= rad + host.enemies.radius[er]!) {
              host.damageEnemy(er, boomM, boomE, host.playerBullets.sourceWeaponIdx[bRow]!);
            }
          }
          host.spawnBeamRow(BEAM_PULSE_RING, x, y, x, y, 6, rad, 0xe0e7ff, 0x818cf8, 0, 10, 14, host.rng.stream('vfx').nextU32(), 0, 0, 1);
          host.cues.push({ kind: 'vfx.ring_burst', x, y, radius: rad, color: 0x818cf8, intensity: 0.9, priority: 1 });
          host.cues.push({ kind: 'sfx.resonance_ping', x, y, radius: 0, color: 0x818cf8, intensity: 0.85, priority: 1, pitchScale: 1.2 });
          host.cues.push({ kind: 'vfx.float_text', x, y: y - 18, radius: 0, color: 0xc7d2fe, intensity: 1.0, priority: 1, label: `音爆 ${formatBigNum(boomM, boomE)}` });
        } else {
          host.enemies.resonanceStacks[hitEnemyRow] = nextStacks;
        }
      } else if (trigger === 'onKill' && p.chainOnKill) {
        const chainR = rad * 1.25;
        bigMulScalar(host.playerBullets.dmgM[bRow]!, host.playerBullets.dmgE[bRow]!, (p.damageMul ?? 2.2) * 0.75, host.tmpB);
        const chainM = host.tmpB.m;
        const chainE = host.tmpB.e;
        const eMax = host.enemies.pool.maxRow;
        for (let er = 0; er < eMax; er++) {
          if (host.enemies.pool.alive[er] === 0) continue;
          if (Math.hypot(host.enemies.x[er]! - x, host.enemies.y[er]! - y) <= chainR + host.enemies.radius[er]!) {
            host.enemies.resonanceStacks[er] = Math.min(threshold, host.enemies.resonanceStacks[er]! + 2);
            host.damageEnemy(er, chainM, chainE, host.playerBullets.sourceWeaponIdx[bRow]!);
          }
        }
        host.spawnBeamRow(BEAM_PULSE_RING, x, y, x, y, 7, chainR, 0xc7d2fe, 0x6366f1, 0, 12, 16, host.rng.stream('vfx').nextU32(), 0, 0, 1);
      }
    } else if (p.kind === 'sub_emit' && host.playerBullets.subDepth[bRow]! < (p.maxDepth ?? 1)) {
      const eIdx = p.subEmitId ? (host.catalog.emitterById.get(p.subEmitId) ?? -1) : -1;
      const bIdx = p.subBulletId ? (host.catalog.bulletById.get(p.subBulletId) ?? -1) : -1;
      if (eIdx >= 0 && bIdx >= 0) {
        const em = host.catalog.emitters[eIdx]!;
        const wIdx = host.playerBullets.sourceWeaponIdx[bRow]!;
        const nextDepth = host.playerBullets.subDepth[bRow]! + 1;
        bigMulScalar(host.playerBullets.dmgM[bRow]!, host.playerBullets.dmgE[bRow]!, p.damageMul ?? 0.5, host.tmpB);
        const subM = host.tmpB.m;
        const subE = host.tmpB.e;
        em({
          baseAngle: host.playerBullets.angle[bRow]!,
          count: p.subCount ?? 6,
          speed: p.subSpeed ?? 420,
          spreadRad: Math.PI * 2,
          tick: host.tick,
          volleyIndex: bRow,
          param0: 5,
          param1: 0.3,
          emit: (ox, oy, ang, spd, hue = 0, sp0 = 0, sp1 = 0) => {
            host.spawnPlayerBullet(bIdx, x + ox, y + oy, ang, spd, subM, subE, wIdx, hue, nextDepth, sp0, sp1);
          },
        });
      }
    }
  }
}

export function damagePlayerForWorld(host: CombatCollisionHost, _amount: number): void {
  // 1. Pure Lab Invulnerable Mode
  if (host.mode === 'sandbox' && host.labRuleSim === 'invuln' && host.touhou.practiceSpellId === null) {
    host.invulnTicks = 20;
    host.clearHostileBullets(host.playerX, host.playerY, 75, true);
    return;
  }

  // 2. Touhou STG Rules: One-hit pinpoint hitbox -> 10-frame Deathbomb window!
  if (host.isTouhouRulesActive()) {
    if (host.invulnTicks > 0 || host.touhou.bombActiveTicks > 0 || host.touhou.respawnFlyTicks > 0 || host.touhou.deathbombTicks > 0) {
      return;
    }
    host.touhou.deathbombTicks = TOUHOU_DEATHBOMB_TICKS;
    host.edgeFlashColor = 0xff2e63;
    host.edgeFlashAlpha = 0.32;
    host.screenShake = Math.max(host.screenShake, 5);
    return;
  }

  // 3. Incremental v2 Rules: NO HP/Shield, NEVER retreats depth!
  if (host.invulnTicks > 0 || host.ceasefireTicks > 0) {
    return;
  }
  const pMods = computePrestigeModifiers(host.prestige);
  const hitMax = pMods.hitToleranceMax;
  host.hitWarnCount = Math.min(hitMax, host.hitWarnCount + 1);
  host.screenShake = Math.max(host.screenShake, 7);
  host.edgeFlashColor = 0xff4560;
  host.edgeFlashAlpha = 0.28;

  if (host.hitWarnCount >= hitMax) {
    const chCeaseMul = host.getActiveCharacter().incremental.passiveKind === 'ceasefire_fast' ? 0.75 : 1.0;
    const cfTicks = Math.max(72, Math.round(pMods.ceasefireTicks * chCeaseMul));
    host.ceasefireTicks = cfTicks;
    host.ceasefireTotalTicks = cfTicks;
    host.momentumStreak = Math.max(0, host.momentumStreak - 1);
    host.grazeMult = Math.max(1.0, host.grazeMult * 0.6);
    host.clearHostileBullets(host.playerX, host.playerY, 220, true);
    host.spawnBeamRow(BEAM_PULSE_RING, host.playerX, host.playerY, host.playerX, host.playerY, 9, 220, 0xffffff, 0xff4560, 0, 14, 18, host.rng.stream('vfx').nextU32(), 0, 0, 1);
    host.cues.push({ kind: 'sfx.ceasefire_alert', x: host.playerX, y: host.playerY, radius: 220, color: 0xff4560, intensity: 1.0, priority: 0 });
    host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 46, radius: 0, color: 0xff6b8b, intensity: 1.25, priority: 0, label: `⚡ 过载停火 ${(cfTicks / 60).toFixed(1)}s` });
  } else {
    host.invulnTicks = 36;
    host.grazeMult = Math.max(1.0, host.grazeMult * 0.78);
    host.clearHostileBullets(host.playerX, host.playerY, 75, true);
    host.spawnBeamRow(BEAM_PULSE_RING, host.playerX, host.playerY, host.playerX, host.playerY, 6, 95, 0xffe4e6, 0xff4560, 0, 8, 12, host.rng.stream('vfx').nextU32(), 0, 0, 1);
    host.cues.push({ kind: 'sfx.shield_nova', x: host.playerX, y: host.playerY, radius: 95, color: 0xff4560, intensity: 0.75, priority: 1 });
    host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 42, radius: 0, color: 0xfca5a5, intensity: 1.0, priority: 1, label: `紊乱 ${host.hitWarnCount}/${hitMax} (-${host.hitWarnCount * 10}%攻)` });
  }
}
