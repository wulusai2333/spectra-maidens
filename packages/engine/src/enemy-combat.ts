import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_PULSE_RING,
  BEAM_TELEGRAPH,
  bigMulScalar,
  BoundedRing,
  FIXED_DT,
  RngBank,
  type BigNum,
  type CueEvent,
} from '@danmaku/core';
import {
  ENEMY_TRAIT_AURA_HASTE,
  ENEMY_TRAIT_BLINK_STEP,
  ENEMY_TRAIT_BOSS_RITUALS,
  ENEMY_TRAIT_KAMIKAZE_BURST,
  ENEMY_TRAIT_PORTAL_SUMMON,
  ENEMY_TRAIT_SNIPER_TELEGRAPH,
  type CompiledCatalog,
  type CompiledEnemyDef,
} from './registries';
import {
  ANCHOR_SINGULARITY,
  BFLAG_GROW_RADIUS,
  BFLAG_RETURN_BUFF,
  BFLAG_SONIC_AMPLIFIED,
  type AnchorTable,
  type BeamTable,
  type BulletTable,
  type EnemyTable,
} from './tables';
import {
  stepTouhouBossTickForWorld,
  stepTouhouMidbossTickForWorld,
  type TouhouDirectorHost,
} from './touhou-director';
import {
  rosterSpriteSlot,
  TOUHOU_DIFFICULTIES,
  type TouhouRuntimeState,
} from './touhou-mode';
import type { SynergyDef } from './types';

export interface EnemyCombatHost extends TouhouDirectorHost {
  readonly catalog: CompiledCatalog;
  readonly rng: RngBank;
  readonly playerBullets: BulletTable;
  readonly enemyBullets: BulletTable;
  readonly enemies: EnemyTable;
  readonly beams: BeamTable;
  readonly anchors: AnchorTable;
  readonly cues: BoundedRing<CueEvent>;
  readonly touhou: TouhouRuntimeState;
  readonly tmpB: BigNum;
  readonly tick: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerHitboxRadius: number;
  readonly activeBossRow: number;
  readonly activeEliteCount: number;
  moonBuffTicks: number;
  screenShake: number;
  rebuildActiveEnemyCache(): void;
  isTouhouRulesActive(): boolean;
  hasSynergy(effectKind: SynergyDef['effectKind']): boolean;
  findNearestEnemy(x: number, y: number, maxRange: number): { x: number; y: number; handle: number } | null;
  damageEnemy(row: number, dmgM: number, dmgE: number, sourceWeaponIdx: number, applyShockTicks?: number): boolean;
  damagePlayer(amount: number): void;
  triggerBulletPayloads(bRow: number, trigger: 'onHit' | 'onKill' | 'onExpire', x: number, y: number, hitEnemyRow?: number): void;
  fireTouhouBossPattern(row: number): void;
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
    colorHexOverride?: number,
  ): number;
  spawnEnemyBullet(
    recipeIdx: number,
    x: number,
    y: number,
    angle: number,
    speed: number,
    isBossBullet?: boolean,
    colorOverride?: number,
  ): number;
  spawnEnemyByIndex(
    defIdx: number,
    x: number,
    y: number,
    elite: boolean,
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

export function detonateKamikazeForWorld(host: EnemyCombatHost, eRow: number): void {
  const ex = host.enemies.x[eRow]!;
  const ey = host.enemies.y[eRow]!;
  const redIdx = host.catalog.bulletById.get('bullet.enemy_red_orb') ?? -1;
  if (redIdx >= 0 && host.enemyBullets.pool.count < 650) {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + host.tick * 0.05;
      host.spawnEnemyBullet(redIdx, ex, ey, a, 165);
    }
  }
  host.cues.push({ kind: 'vfx.ring_burst', x: ex, y: ey, radius: 95, color: 0xff5722, intensity: 0.9, priority: 1 });
}

function stepBulletTable(
  host: EnemyCombatHost,
  table: BulletTable,
  isPlayer: boolean,
  motionCtx: {
    dt: number;
    arenaWidth: number;
    arenaHeight: number;
    playerX: number;
    playerY: number;
    findNearestEnemy: (x: number, y: number, r: number) => { x: number; y: number; handle: number } | null;
  },
): void {
  const maxRow = table.pool.maxRow;
  for (let r = 0; r < maxRow; r++) {
    if (table.pool.alive[r] === 0) continue;
    table.prevX[r] = table.x[r]!;
    table.prevY[r] = table.y[r]!;
    const age = (table.age[r] = table.age[r]! + 1);
    const pTicks = (table.phaseTicks[r] = table.phaseTicks[r]! + 1);

    const recipe = host.catalog.bullets[table.recipeId[r]!]!;
    const curPhaseIdx = table.phaseIdx[r]!;
    const curPhase = recipe.phases[curPhaseIdx]!;

    // Check Phased Motion Timeline transition!
    if (curPhase.durationTicks > 0 && pTicks >= curPhase.durationTicks && curPhaseIdx + 1 < recipe.phases.length) {
      const nextIdx = curPhaseIdx + 1;
      const nextPhase = recipe.phases[nextIdx]!;
      table.phaseIdx[r] = nextIdx;
      table.phaseTicks[r] = 0;
      table.motionId[r] = nextPhase.motionIndex;
      table.p0[r] = nextPhase.params[0] ?? 0;
      table.p1[r] = nextPhase.params[1] ?? 0;
      table.p2[r] = nextPhase.params[2] ?? 0;
      table.p3[r] = nextPhase.params[3] ?? 0;

      if (nextPhase.onEnter) {
        const act = nextPhase.onEnter;
        let spd = Math.hypot(table.vx[r]!, table.vy[r]!);
        if (spd < 40) spd = isPlayer ? 380 : 255;
        spd *= act.speedMul;
        let ang = table.angle[r]!;
        if (act.reAim === 'nearest_enemy' && isPlayer) {
          const target = host.findNearestEnemy(table.x[r]!, table.y[r]!, 1200);
          if (target) ang = Math.atan2(target.y - table.y[r]!, target.x - table.x[r]!);
        } else if (act.reAim === 'player') {
          ang = Math.atan2(host.playerY - table.y[r]!, host.playerX - table.x[r]!);
        } else if (act.reAim === 'turn_offset') {
          ang += act.turnOffsetRad;
        } else if (act.reAim === 'random_spread') {
          ang += host.rng.stream('phase').range(-act.turnOffsetRad, act.turnOffsetRad);
        }
        table.angle[r] = ang;
        table.vx[r] = Math.cos(ang) * spd;
        table.vy[r] = Math.sin(ang) * spd;
        if (act.cue) {
          host.cues.push({
            kind: act.cue,
            x: table.x[r]!,
            y: table.y[r]!,
            radius: 22,
            color: table.colorHex[r]!,
            intensity: 0.75,
            priority: 2,
          });
        }
        if (isPlayer && act.subEmitIndex >= 0 && act.subBulletIndex >= 0 && table.subDepth[r]! < 1) {
          const subEmit = host.catalog.emitters[act.subEmitIndex]!;
          const bx = table.x[r]!;
          const by = table.y[r]!;
          const bDmgM = table.dmgM[r]!;
          const bDmgE = table.dmgE[r]!;
          const wIdx = table.sourceWeaponIdx[r]!;
          subEmit({
            baseAngle: ang,
            count: act.subCount || 4,
            speed: 440,
            spreadRad: Math.PI * 2,
            tick: host.tick,
            volleyIndex: r,
            param0: 0,
            param1: 0,
            emit: (ox, oy, sa, sSpd, hue = 0, sp0 = 0, sp1 = 0) => {
              host.spawnPlayerBullet(act.subBulletIndex, bx + ox, by + oy, sa, sSpd, bDmgM * 0.45, bDmgE, wIdx, hue, 1, sp0, sp1);
            },
          });

          // Synergy: 「月华礼花」 — Returning boomerang apex auto-detonates a double geometric firework burst!
          if (host.hasSynergy('moon_firework') && nextIdx === 1) {
            const fwPetalIdx = host.catalog.bulletById.get('bullet.firework_petal') ?? -1;
            const roseIdx = host.catalog.emitterById.get('emit.rose_petal') ?? -1;
            if (fwPetalIdx >= 0 && roseIdx >= 0) {
              const roseEm = host.catalog.emitters[roseIdx]!;
              roseEm({
                baseAngle: ang,
                count: 14,
                speed: 380,
                spreadRad: Math.PI * 2,
                tick: host.tick,
                volleyIndex: r,
                param0: 5,
                param1: 0.34,
                emit: (ox, oy, sa, sSpd, hue = 0, sp0 = 0, sp1 = 0) => {
                  host.spawnPlayerBullet(fwPetalIdx, bx + ox, by + oy, sa, sSpd, bDmgM * 0.55, bDmgE, wIdx, hue, 1, sp0, sp1);
                },
              });
              host.cues.push({ kind: 'vfx.ring_burst', x: bx, y: by, radius: 110, color: 0xe879f9, intensity: 0.9, priority: 1 });
            }
          }
        }
      }
    }

    const motionOp = host.catalog.bulletMotions[table.motionId[r]!]!;
    motionOp(r, table, motionCtx);

    // Expanding sonic wave width & Symphony Blackhole Synergy amplification!
    if (isPlayer) {
      if ((table.flags[r]! & BFLAG_GROW_RADIUS) !== 0) {
        const grow = recipe.def.growRate ?? 34;
        table.radius[r] = Math.min(52, table.radius[r]! + grow * FIXED_DT);
        if (host.hasSynergy('symphony_blackhole') && (table.flags[r]! & BFLAG_SONIC_AMPLIFIED) === 0) {
          const aMax = host.anchors.pool.maxRow;
          for (let a = 0; a < aMax; a++) {
            if (host.anchors.pool.alive[a] === 0 || host.anchors.kind[a] !== ANCHOR_SINGULARITY) continue;
            const ax = host.anchors.x[a]!;
            const ay = host.anchors.y[a]!;
            const dist = Math.hypot(table.x[r]! - ax, table.y[r]! - ay);
            if (dist <= host.anchors.radius[a]! * 0.7) {
              table.flags[r] = table.flags[r]! | BFLAG_SONIC_AMPLIFIED;
              const ampR = host.anchors.radius[a]! * 1.65;
              host.spawnBeamRow(BEAM_PULSE_RING, ax, ay, ax, ay, 8, ampR, 0xe0e7ff, 0x818cf8, 0, 14, 18, host.rng.stream('vfx').nextU32(), 0, 0, 1);
              host.cues.push({ kind: 'vfx.ring_burst', x: ax, y: ay, radius: ampR, color: 0x818cf8, intensity: 0.95, priority: 1 });
              bigMulScalar(table.dmgM[r]!, table.dmgE[r]!, 2.2, host.tmpB);
              const ampM = host.tmpB.m;
              const ampE = host.tmpB.e;
              const eMax = host.enemies.pool.maxRow;
              for (let er = 0; er < eMax; er++) {
                if (host.enemies.pool.alive[er] === 0) continue;
                if (Math.hypot(host.enemies.x[er]! - ax, host.enemies.y[er]! - ay) <= ampR + host.enemies.radius[er]!) {
                  host.damageEnemy(er, ampM, ampE, table.sourceWeaponIdx[r]!);
                }
              }
              break;
            }
          }
        }
      }
      if ((table.flags[r]! & BFLAG_RETURN_BUFF) !== 0 && table.phaseIdx[r]! >= 2) {
        const dPlayer = Math.hypot(table.x[r]! - host.playerX, table.y[r]! - host.playerY);
        if (dPlayer <= 56) {
          host.moonBuffTicks = Math.max(host.moonBuffTicks, 180);
          host.cues.push({ kind: 'vfx.ring_burst', x: host.playerX, y: host.playerY, radius: 64, color: 0x93c5fd, intensity: 0.75, priority: 2 });
          table.pool.freeRow(r);
          continue;
        }
      }
    }

    const x = table.x[r]!;
    const y = table.y[r]!;
    if (age >= table.ttl[r]! || x < -80 || x > ARENA_WIDTH + 80 || y < -100 || y > ARENA_HEIGHT + 100) {
      if (isPlayer && age >= table.ttl[r]! && recipe.def.payloads && table.subDepth[r]! < 2) {
        host.triggerBulletPayloads(r, 'onExpire', x, y);
      }
      table.pool.freeRow(r);
    }
  }
}

function fireEnemyAttack(host: EnemyCombatHost, eRow: number, cdef: CompiledEnemyDef): void {
  const atk = cdef.def.attack!;
  const ex = host.enemies.x[eRow]!;
  const ey = host.enemies.y[eRow]!;
  const isSniper = (cdef.traitMask & ENEMY_TRAIT_SNIPER_TELEGRAPH) !== 0;
  const isBoss = host.enemies.isBoss[eRow] !== 0;
  const isElite = host.enemies.isElite[eRow] !== 0;
  const phase = host.enemies.bossPhase[eRow]!;
  const volley = Math.floor(host.enemies.age[eRow]! / Math.max(1, atk.intervalTicks));
  const aim = Math.atan2(host.playerY - ey, host.playerX - ex);

  const redIdx = host.catalog.bulletById.get('bullet.enemy_red_orb') ?? cdef.attackBulletIndex;
  const sqIdx = host.catalog.bulletById.get('bullet.enemy_orange_sq') ?? cdef.attackBulletIndex;
  const vioIdx = host.catalog.bulletById.get('bullet.enemy_violet_curve') ?? cdef.attackBulletIndex;
  const lanceIdx = host.catalog.bulletById.get('bullet.enemy_sniper_lance') ?? redIdx;
  const kunaiIdx = host.catalog.bulletById.get('bullet.enemy_boss_kunai') ?? sqIdx;
  const starIdx = host.catalog.bulletById.get('bullet.enemy_boss_star') ?? redIdx;
  const rosetteIdx = host.catalog.bulletById.get('bullet.enemy_boss_rosette') ?? sqIdx;
  const petalIdx = host.catalog.bulletById.get('bullet.enemy_boss_petal') ?? vioIdx;

  // ---- GRAND 4-PHASE MULTI-LAYER BOSS RITUAL PATTERNS ----
  if (isBoss && (cdef.traitMask & ENEMY_TRAIT_BOSS_RITUALS) !== 0) {
    const ringEm = host.catalog.emitters[host.catalog.emitterById.get('emit.ring_wave') ?? 0]!;
    const wingEm = host.catalog.emitters[host.catalog.emitterById.get('emit.wing_mirror') ?? 0]!;
    const roseEm = host.catalog.emitters[host.catalog.emitterById.get('emit.rose_petal') ?? 0]!;
    const starEm = host.catalog.emitters[host.catalog.emitterById.get('emit.star_polygon') ?? 0]!;
    const spiralEm = host.catalog.emitters[host.catalog.emitterById.get('emit.multi_spiral') ?? 0]!;
    const isGrand100 =
      cdef.def.id === 'enemy.boss_eclipse_sovereign' ||
      cdef.def.id === 'enemy.boss_astral_chronarch' ||
      cdef.def.id === 'enemy.boss_abyssal_nexus' ||
      cdef.def.id === 'enemy.boss_hidden_sugar_bao' ||
      cdef.def.id === 'enemy.boss_hidden_derp_dragon';
    const isHiddenSugar = cdef.def.id === 'enemy.boss_hidden_sugar_bao';
    const isHiddenDerp = cdef.def.id === 'enemy.boss_hidden_derp_dragon';
    const bounceOrbIdx = host.catalog.bulletById.get('bullet.enemy_boss_bounce_orb') ?? starIdx;
    const curvePetalIdx = host.catalog.bulletById.get('bullet.enemy_boss_curve_petal') ?? petalIdx;
    if (isHiddenSugar && volley % 4 === 0) {
      ringEm({
        baseAngle: aim, count: 14, speed: atk.speed * 0.96, spreadRad: Math.PI * 2,
        tick: host.tick, volleyIndex: volley, param0: 0, param1: 0,
        emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(bounceOrbIdx, ex + ox, ey + oy, ang, spd, true, 0xfacc15); },
      });
    } else if (isHiddenDerp && volley % 4 === 0) {
      ringEm({
        baseAngle: aim + Math.sin(host.tick * 0.08) * 0.4, count: 16, speed: atk.speed * 0.92, spreadRad: Math.PI * 2,
        tick: host.tick, volleyIndex: volley, param0: 0, param1: 0,
        emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(curvePetalIdx, ex + ox, ey + oy, ang, spd, true, 0xd4a5ff); },
      });
    }

    const sideOffset = isGrand100 ? 155 : 130;
    const sideY = ey + 28 + Math.sin(host.tick * 0.05) * 18;
    const emitSideCurtain = (bulletIdx: number, count: number, spd: number, col?: number) => {
      for (const s of [-1, 1] as const) {
        const sx = Math.max(40, Math.min(ARENA_WIDTH - 40, ex + s * sideOffset));
        const sAim = Math.atan2(host.playerY - sideY, host.playerX - sx);
        wingEm({
          baseAngle: sAim, count, speed: spd, spreadRad: 1.4,
          tick: host.tick, volleyIndex: volley, param0: 0, param1: 0,
          emit: (ox, oy, ang, sp) => { host.spawnEnemyBullet(bulletIdx, sx + ox, sideY + oy, ang, sp, true, col); },
        });
      }
    };

    if (phase === 0) {
      spiralEm({
        baseAngle: aim, count: isGrand100 ? 6 : 4, speed: atk.speed * 0.92, spreadRad: Math.PI * 2,
        tick: host.tick, volleyIndex: volley, param0: 0.19, param1: isGrand100 ? 1 : 0,
        emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true, 0xff2247); },
      });
      if (volley % 3 === 0) {
        ringEm({
          baseAngle: aim, count: isGrand100 ? 32 : 28, speed: atk.speed * 1.08, spreadRad: Math.PI * 2,
          tick: host.tick, volleyIndex: volley, param0: Math.PI * 0.25, param1: 0.20,
          emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(rosetteIdx, ex + ox, ey + oy, ang, spd, true, 0xff6b00); },
        });
        ringEm({
          baseAngle: aim + 0.12, count: isGrand100 ? 28 : 24, speed: atk.speed * 0.80, spreadRad: Math.PI * 2,
          tick: host.tick, volleyIndex: volley, param0: Math.PI * 0.25, param1: -0.20,
          emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true, 0xff2247); },
        });
      }
      if (isGrand100 && volley % 2 === 1) {
        emitSideCurtain(kunaiIdx, 6, atk.speed * 1.05, 0xff7b00);
      }
    } else if (phase === 1) {
      wingEm({
        baseAngle: aim, count: isGrand100 ? 12 : 10, speed: atk.speed * 1.12, spreadRad: 1.75,
        tick: host.tick, volleyIndex: volley, param0: 0, param1: 0,
        emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(kunaiIdx, ex + ox, ey + oy, ang, spd, true, 0xff6b00); },
      });
      if (volley % 3 === 0) {
        roseEm({
          baseAngle: aim, count: isGrand100 ? 36 : 30, speed: atk.speed * 0.95, spreadRad: Math.PI * 2,
          tick: host.tick, volleyIndex: volley, param0: 5, param1: 0.36,
          emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(petalIdx, ex + ox, ey + oy, ang, spd, true, 0xff2a55); },
        });
      }
      if (volley % 4 === 0) {
        const lockAng = host.enemies.p3[eRow]! || aim;
        host.spawnEnemyBullet(lanceIdx, ex, ey, lockAng - 0.16, 460, true);
        host.spawnEnemyBullet(lanceIdx, ex, ey, lockAng + 0.16, 460, true);
        if (isGrand100) host.spawnEnemyBullet(lanceIdx, ex, ey, lockAng, 490, true);
      }
      if (volley % 2 === 0) {
        emitSideCurtain(redIdx, isGrand100 ? 6 : 4, atk.speed * 0.92, 0xff2247);
      }
    } else if (phase === 2) {
      spiralEm({
        baseAngle: aim, count: isGrand100 ? 7 : 6, speed: atk.speed * 0.95, spreadRad: Math.PI * 2,
        tick: host.tick, volleyIndex: volley, param0: 0.22, param1: 1,
        emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(volley % 2 === 0 ? redIdx : sqIdx, ex + ox, ey + oy, ang, spd, true); },
      });
      if (volley % 3 === 0) {
        starEm({
          baseAngle: aim, count: isGrand100 ? 40 : 34, speed: atk.speed * 1.02, spreadRad: Math.PI * 2,
          tick: host.tick, volleyIndex: volley, param0: 5, param1: 0.45,
          emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(starIdx, ex + ox, ey + oy, ang, spd, true, 0xff3b30); },
        });
      }
      if (volley % 2 === 1) {
        emitSideCurtain(rosetteIdx, isGrand100 ? 8 : 6, atk.speed * 1.0, 0xff7b00);
      }
    } else {
      spiralEm({
        baseAngle: aim, count: isGrand100 ? 9 : 8, speed: atk.speed * 0.94, spreadRad: Math.PI * 2,
        tick: host.tick, volleyIndex: volley, param0: 0.18, param1: 1,
        emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(starIdx, ex + ox, ey + oy, ang, spd, true, 0xff2247); },
      });
      if (volley % 3 === 0) {
        ringEm({
          baseAngle: aim, count: isGrand100 ? 36 : 30, speed: atk.speed * 0.84, spreadRad: Math.PI * 2,
          tick: host.tick, volleyIndex: volley, param0: Math.PI * 0.24, param1: 0.17,
          emit: (ox, oy, ang, spd) => { host.spawnEnemyBullet(rosetteIdx, ex + ox, ey + oy, ang, spd, true, 0xff6b00); },
        });
      }
      if (volley % 2 === 0) {
        emitSideCurtain(kunaiIdx, isGrand100 ? 8 : 6, atk.speed * 0.98, 0xff2e63);
      }
      if (volley % 4 === 0) {
        const lockAng = host.enemies.p3[eRow]! || aim;
        host.spawnEnemyBullet(lanceIdx, ex, ey, lockAng, 480, true);
        host.spawnEnemyBullet(lanceIdx, ex, ey, lockAng - 0.24, 450, true);
        host.spawnEnemyBullet(lanceIdx, ex, ey, lockAng + 0.24, 450, true);
      }
    }
    return;
  }

  // ---- 2-PHASE WIDE-COVERAGE ELITE BARRAGES ----
  const emitter = host.catalog.emitters[cdef.attackEmitterIndex]!;
  const finalAim = isSniper && host.enemies.p3[eRow] !== 0 ? host.enemies.p3[eRow]! : aim;
  const count = isElite && phase >= 1 ? Math.round(atk.count * 1.45) : atk.count;

  emitter({
    baseAngle: finalAim,
    count,
    speed: atk.speed * (isElite && phase >= 1 ? 1.08 : 1.0),
    spreadRad: isElite && phase >= 1 ? Math.min(Math.PI * 2, atk.spreadRad * 1.3) : atk.spreadRad,
    tick: host.tick,
    volleyIndex: volley,
    param0: isElite ? 5 : 0,
    param1: 0.32,
    emit: (ox, oy, ang, spd) => {
      host.spawnEnemyBullet(cdef.attackBulletIndex, ex + ox, ey + oy, ang, spd);
    },
  });

  if (isElite && phase >= 1) {
    const wingEm = host.catalog.emitters[host.catalog.emitterById.get('emit.wing_mirror') ?? 0]!;
    wingEm({
      baseAngle: aim,
      count: 8,
      speed: atk.speed * 0.92,
      spreadRad: 1.7,
      tick: host.tick,
      volleyIndex: volley,
      param0: 0,
      param1: 0,
      emit: (ox, oy, ang, spd) => {
        host.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd);
      },
    });
  }
}

export function stepMotionsForWorld(host: EnemyCombatHost): void {
  host.rebuildActiveEnemyCache();
  const motionCtx = {
    dt: FIXED_DT,
    arenaWidth: ARENA_WIDTH,
    arenaHeight: ARENA_HEIGHT,
    playerX: host.playerX,
    playerY: host.playerY,
    findNearestEnemy: (x: number, y: number, r: number) => host.findNearestEnemy(x, y, r),
  };

  // 1. Player Bullets
  stepBulletTable(host, host.playerBullets, true, motionCtx);

  // 2. Enemy Bullets
  stepBulletTable(host, host.enemyBullets, false, motionCtx);

  // 3. Enemies + M2 Mechanical Traits + Attacks
  const eMax = host.enemies.pool.maxRow;
  const auraX: number[] = [];
  const auraY: number[] = [];
  for (let r = 0; r < eMax; r++) {
    if (host.enemies.pool.alive[r] === 0) continue;
    if ((host.catalog.enemies[host.enemies.defId[r]!]!.traitMask & ENEMY_TRAIT_AURA_HASTE) !== 0 || host.enemies.eliteAffix[r] === 1) {
      auraX.push(host.enemies.x[r]!);
      auraY.push(host.enemies.y[r]!);
    }
  }

  for (let r = 0; r < eMax; r++) {
    if (host.enemies.pool.alive[r] === 0) continue;
    const age = (host.enemies.age[r] = host.enemies.age[r]! + 1);
    if (host.enemies.hitFlash[r]! > 0) host.enemies.hitFlash[r] = host.enemies.hitFlash[r]! - 1;
    if (host.enemies.shockTicks[r]! > 0) host.enemies.shockTicks[r] = host.enemies.shockTicks[r]! - 1;

    const cdef = host.catalog.enemies[host.enemies.defId[r]!]!;
    const tMask = cdef.traitMask;
    const affix = host.enemies.eliteAffix[r]!;

    let hasted = affix === 1;
    for (let a = 0; a < auraX.length && !hasted; a++) {
      const dx = host.enemies.x[r]! - auraX[a]!;
      const dy = host.enemies.y[r]! - auraY[a]!;
      if (dx * dx + dy * dy <= 195 * 195 && dx * dx + dy * dy > 1) {
        hasted = true;
      }
    }

    const prevHandle = host.enemies.chainPrevHandle[r]!;
    if (prevHandle !== 0) {
      const parentRow = host.enemies.pool.resolve(prevHandle);
      if (parentRow >= 0) {
        const px = host.enemies.x[parentRow]!;
        const py = host.enemies.y[parentRow]!;
        const dx = px - host.enemies.x[r]!;
        const dy = py - host.enemies.y[r]!;
        const d = Math.hypot(dx, dy);
        const spacing = 36;
        if (d > spacing) {
          const pull = (d - spacing) * 0.42;
          host.enemies.x[r] = host.enemies.x[r]! + (dx / d) * pull;
          host.enemies.y[r] = host.enemies.y[r]! + (dy / d) * pull;
          host.enemies.angle[r] = Math.atan2(dy, dx);
        }
      } else {
        host.enemies.chainPrevHandle[r] = 0;
        host.enemies.p0[r] = host.enemies.x[r]!;
        host.enemies.p1[r] = (r * 0.7) % 6.28;
        host.enemies.speed[r] = host.enemies.speed[r]! * 1.15;
        host.cues.push({ kind: 'vfx.ring_burst', x: host.enemies.x[r]!, y: host.enemies.y[r]!, radius: 44, color: 0x34d399, intensity: 0.85, priority: 1 });
        host.cues.push({ kind: 'vfx.float_text', x: host.enemies.x[r]!, y: host.enemies.y[r]! - 18, radius: 0, color: 0x34d399, intensity: 0.9, priority: 2, label: '断节分裂!' });
        const op = host.catalog.enemyMotions[host.enemies.locomotionId[r]!]!;
        op(r, host.enemies, motionCtx);
      }
    } else if (!(host.isTouhouRulesActive() && host.enemies.isBoss[r] !== 0 && host.activeBossRow === r)) {
      const op = host.catalog.enemyMotions[host.enemies.locomotionId[r]!]!;
      op(r, host.enemies, motionCtx);
    }
    if (hasted) {
      host.enemies.x[r] = Math.max(24, Math.min(ARENA_WIDTH - 24, host.enemies.x[r]! + host.enemies.vx[r]! * FIXED_DT * 0.3));
      host.enemies.y[r] = host.enemies.y[r]! + host.enemies.vy[r]! * FIXED_DT * 0.3;
    }

    if ((tMask & ENEMY_TRAIT_PORTAL_SUMMON) !== 0 && age % 165 === 90 && host.enemies.pool.count < 76) {
      const swId = host.catalog.enemyById.get('enemy.v_swarmer') ?? 0;
      const px = host.enemies.x[r]!;
      const py = host.enemies.y[r]!;
      host.spawnEnemyByIndex(swId, px - 26, py + 16, false, -0.5, 0, 0);
      host.spawnEnemyByIndex(swId, px + 26, py + 16, false, 0.5, 0, 0);
      host.cues.push({ kind: 'vfx.ring_burst', x: px, y: py, radius: 56, color: 0xa855f7, intensity: 0.75, priority: 1 });
    }

    if ((tMask & ENEMY_TRAIT_BLINK_STEP) !== 0 || affix === 4) {
      const cycle = age % 180;
      if (cycle === 144) {
        const rng = host.rng.stream('blink');
        host.enemies.p0[r] = rng.range(110, ARENA_WIDTH - 110);
        host.enemies.p1[r] = rng.range(150, 480);
        host.enemies.telegraphTicks[r] = 36;
      } else if (cycle === 0 && age > 0) {
        host.enemies.x[r] = host.enemies.p0[r]! || ARENA_WIDTH * 0.5;
        host.enemies.y[r] = host.enemies.p1[r]! || 260;
        host.enemies.telegraphTicks[r] = 0;
        host.cues.push({ kind: 'vfx.ring_burst', x: host.enemies.x[r]!, y: host.enemies.y[r]!, radius: 48, color: 0xd946ef, intensity: 0.85, priority: 1 });
      } else if (host.enemies.telegraphTicks[r]! > 0) {
        host.enemies.telegraphTicks[r] = host.enemies.telegraphTicks[r]! - 1;
      }
    }

    if ((tMask & ENEMY_TRAIT_KAMIKAZE_BURST) !== 0 && host.enemies.isElite[r] === 0) {
      const dPlayer = Math.hypot(host.enemies.x[r]! - host.playerX, host.enemies.y[r]! - host.playerY);
      const kamikazeHitR = host.playerHitboxRadius + host.enemies.radius[r]! * 0.55;
      if (dPlayer <= kamikazeHitR) {
        host.damagePlayer(14);
        detonateKamikazeForWorld(host, r);
        host.enemies.pool.freeRow(r);
        continue;
      }
    }

    if (host.enemies.isBoss[r] === 0 && host.enemies.y[r]! > ARENA_HEIGHT + 90) {
      host.enemies.pool.freeRow(r);
      continue;
    }

    if (host.isTouhouRulesActive() && host.enemies.isBoss[r] !== 0 && host.activeBossRow === r) {
      stepTouhouBossTickForWorld(host, r);
      continue;
    }
    if (host.isTouhouRulesActive() && host.enemies.isElite[r] !== 0 && host.touhou.midbossRow === r) {
      stepTouhouMidbossTickForWorld(host, r);
      continue;
    }

    if (
      !host.isTouhouRulesActive() &&
      cdef.def.id === 'enemy.boss_hidden_sugar_bao' &&
      host.enemies.bossPhase[r] === 3 &&
      host.enemies.phaseElapsedTicks[r] === 60
    ) {
      host.enemies.spriteSlot[r] = rosterSpriteSlot('doubao', 'q');
      host.screenShake = Math.max(host.screenShake, 10);
      host.cues.push({ kind: 'vfx.ring_burst', x: host.enemies.x[r]!, y: host.enemies.y[r]!, radius: 240, color: 0xfacc15, intensity: 1.15, priority: 0 });
      host.cues.push({
        kind: 'vfx.float_text',
        x: host.enemies.x[r]!,
        y: host.enemies.y[r]! - 56,
        radius: 0,
        color: 0xfef08a,
        intensity: 1.35,
        priority: 0,
        label: '✦ 假装正经结束！奶龙宇宙大爆发！',
      });
    }

    if (
      host.enemies.invulnTicks[r] === 0 &&
      cdef.def.attack &&
      cdef.attackEmitterIndex >= 0 &&
      cdef.attackBulletIndex >= 0 &&
      host.enemies.y[r]! > 30
    ) {
      const cd = host.enemies.fireCd[r]!;
      const tele = cdef.def.attack.telegraphTicks ?? 0;
      const isSniper = (tMask & ENEMY_TRAIT_SNIPER_TELEGRAPH) !== 0;

      if (cd > 0) {
        const stepDown = hasted ? 2 : 1;
        const nextCd = Math.max(0, cd - stepDown);
        host.enemies.fireCd[r] = nextCd;
        if (isSniper && tele > 0 && nextCd > 0) {
          const isBossUnit = host.enemies.isBoss[r] !== 0;
          const sx = host.enemies.x[r]!;
          const sy = host.enemies.y[r]!;
          if (isBossUnit) {
            const phaseIdx = host.enemies.bossPhase[r]!;
            const nextVolley = Math.floor((host.enemies.age[r]! + nextCd) / Math.max(1, cdef.def.attack.intervalTicks));
            const bossTele = Math.min(8, Math.max(4, Math.floor(cdef.def.attack.intervalTicks * 0.5)));
            if ((phaseIdx === 1 || phaseIdx === 3) && nextVolley % 4 === 0 && nextCd <= bossTele) {
              if (cd > bossTele) {
                host.enemies.p3[r] = Math.atan2(host.playerY - sy, host.playerX - sx);
              }
              const lockAng = host.enemies.p3[r]!;
              host.spawnBeamRow(
                BEAM_TELEGRAPH,
                sx,
                sy,
                sx + Math.cos(lockAng) * 1400,
                sy + Math.sin(lockAng) * 1400,
                2.4,
                0,
                0xff4d6d,
                0xff1e42,
                0,
                1,
                1,
                r,
                0,
                0,
                0,
              );
            }
          } else if (nextCd <= tele) {
            if (cd > tele) {
              host.enemies.p3[r] = Math.atan2(host.playerY - sy, host.playerX - sx);
            }
            const lockAng = host.enemies.p3[r]!;
            host.spawnBeamRow(
              BEAM_TELEGRAPH,
              sx,
              sy,
              sx + Math.cos(lockAng) * 1400,
              sy + Math.sin(lockAng) * 1400,
              2.4,
              0,
              0xff4d6d,
              0xff1e42,
              0,
              1,
              1,
              r,
              0,
              0,
              0,
            );
          }
        }
      } else {
        const hostileCap = (host.activeBossRow >= 0 || host.activeEliteCount > 0) ? 1450 : 750;
        if (host.enemyBullets.pool.count < hostileCap) {
          if (host.isTouhouRulesActive() && host.enemies.isBoss[r] !== 0 && host.activeBossRow === r) {
            host.fireTouhouBossPattern(r);
          } else {
            fireEnemyAttack(host, r, cdef);
          }
        }
        const phaseIdx = host.enemies.bossPhase[r]!;
        if (host.isTouhouRulesActive() && host.enemies.isBoss[r] !== 0 && host.activeBossRow === r) {
          const diffCfg = TOUHOU_DIFFICULTIES[host.touhou.difficulty];
          host.enemies.fireCd[r] = Math.max(12, Math.round(34 / diffCfg.fireRateMul));
        } else {
          const tempoMul = host.enemies.isBoss[r] !== 0
            ? (1 - phaseIdx * 0.10)
            : (host.enemies.isElite[r] !== 0 ? (1 - phaseIdx * 0.22) : 1);
          const touhouRate = host.isTouhouRulesActive() ? TOUHOU_DIFFICULTIES[host.touhou.difficulty].fireRateMul : 1.0;
          host.enemies.fireCd[r] = Math.max(10, Math.round((cdef.def.attack.intervalTicks * tempoMul) / touhouRate));
        }
      }
    }
  }

  // 4. Beams aging & cleanup
  const bMax = host.beams.pool.maxRow;
  for (let r = 0; r < bMax; r++) {
    if (host.beams.pool.alive[r] === 0) continue;
    const age = (host.beams.age[r] = host.beams.age[r]! + 1);
    const totalLife = host.beams.warmupTicks[r]! + host.beams.activeTicks[r]! + host.beams.fadeTicks[r]!;
    if (age >= totalLife) {
      host.beams.pool.freeRow(r);
    }
  }
}
