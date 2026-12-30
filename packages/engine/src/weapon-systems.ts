import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_COLUMN,
  BEAM_PULSE_RING,
  BEAM_REFRACT,
  bigMulScalar,
  bigPowBase,
  BoundedRing,
  FIXED_DT,
  RngBank,
  type BigNum,
  type CueEvent,
} from '@danmaku/core';
import {
  emitSynergyTeslaBurstFrom,
  firePrismRefractWeapon,
  fireTeslaArcWeapon,
  resolveMergedPrismConfig,
  resolveMergedTeslaConfig,
  type BeamCombatHost,
} from './beams-and-payloads';
import type { EvolutionManager } from './evolution';
import type { CompiledCatalog } from './registries';
import { shiftHexHue } from './snapshot-publisher';
import {
  ANCHOR_PRISM_CRYSTAL,
  ANCHOR_SINGULARITY,
  ANCHOR_TESLA_COIL,
  BFLAG_BOSS_BULLET,
  type AnchorTable,
  type BulletTable,
  type EnemyTable,
} from './tables';
import type { TouhouRuntimeState } from './touhou-mode';
import type { CharacterCombatDef, EmitterContext, GameMode, SynergyDef, WeaponBranchDef } from './types';
import type { WeaponRuntimeState } from './world';

export interface WeaponSystemHost {
  readonly catalog: CompiledCatalog;
  readonly rng: RngBank;
  readonly enemies: EnemyTable;
  readonly enemyBullets: BulletTable;
  readonly anchors: AnchorTable;
  readonly cues: BoundedRing<CueEvent>;
  readonly evolution: EvolutionManager;
  readonly touhou: TouhouRuntimeState;
  readonly weaponStates: WeaponRuntimeState[];
  readonly weaponLastEffectiveCd: Float32Array;
  readonly tmpA: BigNum;
  readonly tmpB: BigNum;
  readonly tick: number;
  readonly mode: GameMode;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerFocus: boolean;
  readonly ceasefireTicks: number;
  readonly hitWarnCount: number;
  readonly moonBuffTicks: number;
  readonly overdriveTicks: number;
  readonly milestoneBonusMult: number;
  grazeCount: number;
  grazeDecayTimer: number;
  grazeMult: number;
  signatureLevel: number;
  signatureCooldown: number;
  signatureVolleyCount: number;
  lastSignatureCdTicks: number;
  lastSignatureOverflowMul: number;
  isTouhouRulesActive(): boolean;
  getActiveCharacter(): CharacterCombatDef;
  hasSynergy(effectKind: SynergyDef['effectKind']): boolean;
  makeBeamHost(): BeamCombatHost;
  stepTouhouPlayerFire(): void;
  findNearestEnemy(x: number, y: number, maxRange: number): { x: number; y: number; handle: number } | null;
  clearHostileBullets(cx: number, cy: number, radius: number, allowYoungBoss?: boolean): number;
  damageEnemy(row: number, dmgM: number, dmgE: number, sourceWeaponIdx: number, applyShockTicks?: number): boolean;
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
  spawnAnchor(
    kind: number,
    x: number,
    y: number,
    radius: number,
    ttl: number,
    intervalTicks: number,
    colorHex: number,
    dmgM: number,
    dmgE: number,
    sourceWeaponIdx: number,
    pullForce: number,
    burstMul: number,
    flags?: number,
  ): number;
}

export function resolveMergedOrbitalConfig(
  branches: readonly WeaponBranchDef[],
  branchMask: number,
): NonNullable<WeaponBranchDef['orbitalConfig']> | null {
  const mask = branchMask || 1;
  let base: NonNullable<WeaponBranchDef['orbitalConfig']> | null = null;
  let baseOrbs = 4; let maxOrbs = 10; let orbitRadius = 96; let orbitSpeed = 3.2;
  let breatheAmp = 24; let cancelBullets = false; let fireIntervalTicks = 24;
  let visualId = 'vis.spirit_orb'; let fireBulletId: string | undefined;
  let count = 0;
  for (let i = 0; i < branches.length; i++) {
    const c = branches[i]!.orbitalConfig;
    if (!c) continue;
    if (!base) base = c;
    if ((mask & (1 << i)) === 0) continue;
    count++;
    baseOrbs = Math.max(baseOrbs, c.baseOrbs);
    maxOrbs = Math.max(maxOrbs, c.maxOrbs);
    orbitRadius = Math.max(orbitRadius, c.orbitRadius);
    orbitSpeed = Math.max(orbitSpeed, c.orbitSpeed);
    breatheAmp = Math.max(breatheAmp, c.breatheAmp);
    cancelBullets = cancelBullets || c.cancelBullets;
    visualId = c.visualId;
    if (c.fireBulletId) fireBulletId = c.fireBulletId;
    if (c.fireIntervalTicks) fireIntervalTicks = Math.min(fireIntervalTicks, c.fireIntervalTicks);
  }
  if (!base) return null;
  const bonus = Math.max(0, count - 1);
  return {
    baseOrbs: baseOrbs + bonus * 2,
    maxOrbs: maxOrbs + bonus * 2,
    orbitRadius,
    orbitSpeed,
    breatheAmp,
    cancelBullets,
    visualId,
    fireBulletId,
    fireIntervalTicks: Math.max(10, fireIntervalTicks - bonus * 4),
  };
}

export function resolveMergedSingularityConfig(
  branches: readonly WeaponBranchDef[],
  branchMask: number,
): NonNullable<WeaponBranchDef['singularityConfig']> | null {
  const mask = branchMask || 1;
  let base: NonNullable<WeaponBranchDef['singularityConfig']> | null = null;
  let radius = 135; let durationTicks = 140; let pullForce = 210;
  let dotIntervalTicks = 10; let burstMul = 6.5; let cancelEnemyBullets = false;
  let count = 0;
  for (let i = 0; i < branches.length; i++) {
    const c = branches[i]!.singularityConfig;
    if (!c) continue;
    if (!base) base = c;
    if ((mask & (1 << i)) === 0) continue;
    count++;
    radius = Math.max(radius, c.radius);
    durationTicks = Math.max(durationTicks, c.durationTicks);
    pullForce = Math.max(pullForce, c.pullForce);
    dotIntervalTicks = Math.min(dotIntervalTicks, c.dotIntervalTicks);
    burstMul = Math.max(burstMul, c.burstMul);
    cancelEnemyBullets = cancelEnemyBullets || !!c.cancelEnemyBullets;
  }
  if (!base) return null;
  const bonus = Math.max(0, count - 1);
  return {
    radius: radius + bonus * 25,
    durationTicks: durationTicks + bonus * 20,
    pullForce: pullForce + bonus * 50,
    dotIntervalTicks: Math.max(5, dotIntervalTicks - bonus * 2),
    burstMul: burstMul + bonus * 2.5,
    cancelEnemyBullets,
  };
}

export function resolveMergedPulseConfig(
  branches: readonly WeaponBranchDef[],
  branchMask: number,
): NonNullable<WeaponBranchDef['pulseConfig']> | null {
  const mask = branchMask || 1;
  let base: NonNullable<WeaponBranchDef['pulseConfig']> | null = null;
  let radius = 175;
  let pushForce = 120;
  let cancelBullets = false;
  let counterBulletId: string | undefined;
  let counterMaxPerWave = 12;
  let shieldRegenFrac = 0;
  let doubleRing = false;
  let count = 0;
  for (let i = 0; i < branches.length; i++) {
    const c = branches[i]!.pulseConfig;
    if (!c) continue;
    if (!base) base = c;
    if ((mask & (1 << i)) === 0) continue;
    count++;
    radius = Math.max(radius, c.radius);
    pushForce = Math.max(pushForce, c.pushForce);
    cancelBullets = cancelBullets || c.cancelBullets;
    if (c.counterBulletId) counterBulletId = c.counterBulletId;
    if (c.counterMaxPerWave) counterMaxPerWave = Math.max(counterMaxPerWave, c.counterMaxPerWave);
    if (c.shieldRegenFrac) shieldRegenFrac = Math.max(shieldRegenFrac, c.shieldRegenFrac);
    if (c.doubleRing) doubleRing = true;
  }
  if (!base) return null;
  const bonus = Math.max(0, count - 1);
  return {
    radius: radius + bonus * 28,
    pushForce: pushForce + bonus * 35,
    cancelBullets,
    counterBulletId,
    counterMaxPerWave: counterMaxPerWave + bonus * 4,
    shieldRegenFrac,
    doubleRing,
  };
}

function stepSignatureMainWeapon(host: WeaponSystemHost, rateMul: number, totalDmgMul: number): void {
  const ch = host.getActiveCharacter();
  const sig = ch.incremental;
  const levelSpeedDecay = Math.pow(0.975, Math.min(28, host.signatureLevel - 1));
  const rawCd = (sig.fireIntervalTicks * levelSpeedDecay) / Math.max(0.5, rateMul);
  const actualCd = Math.max(sig.hardMinCdTicks, Math.round(rawCd));
  const overflowMul = rawCd < sig.hardMinCdTicks ? Math.min(3.2, sig.hardMinCdTicks / Math.max(1, rawCd)) : 1.0;
  host.lastSignatureCdTicks = actualCd;
  host.lastSignatureOverflowMul = overflowMul;

  if (host.signatureCooldown > 0) {
    host.signatureCooldown -= 1;
    return;
  }

  const emitterIdx = host.catalog.emitterById.get(sig.emitterId) ?? -1;
  const bulletIdx = host.catalog.bulletById.get(sig.bulletId) ?? -1;
  if (emitterIdx < 0 || bulletIdx < 0) return;

  const isCritVolley = sig.passiveKind === 'crit_cadence' && (host.signatureVolleyCount % 4 === 3);
  const critMul = isCritVolley ? 1.8 : 1.0;
  if (isCritVolley) {
    host.cues.push({
      kind: 'vfx.spark_burst',
      x: host.playerX,
      y: host.playerY - 18,
      radius: 26,
      color: ch.secondaryColor,
      intensity: 0.72,
      priority: 2,
    });
  }
  bigPowBase(sig.damageGrowthPerLevel, host.signatureLevel - 1, host.tmpA);
  bigMulScalar(host.tmpA.m, host.tmpA.e, sig.baseDamage * totalDmgMul * overflowMul * critMul, host.tmpA);
  const dmgM = host.tmpA.m;
  const dmgE = host.tmpA.e;

  const emitter = host.catalog.emitters[emitterIdx]!;
  const nearest = host.findNearestEnemy(host.playerX, host.playerY, 1400);
  const aimAngle = nearest
    ? Math.atan2(nearest.y - host.playerY, nearest.x - host.playerX)
    : -Math.PI * 0.5;
  const count = Math.min(sig.maxCount, Math.round(sig.baseCount + (host.signatureLevel - 1) * 0.22));
  const originX = host.playerX;
  const originY = host.playerY - 16;

  const ectx: EmitterContext = {
    baseAngle: aimAngle,
    count: Math.max(1, count),
    speed: sig.speed,
    spreadRad: sig.spreadRad,
    tick: host.tick,
    volleyIndex: host.signatureVolleyCount,
    param0: 110,
    param1: 0,
    emit: (ox, oy, angle, spd, colorShiftHue = 0, p0 = 0, p1 = 0) => {
      const tint = (host.signatureVolleyCount & 1) === 1 && ch.touhou.optionFormation === 'twin'
        ? ch.secondaryColor
        : ch.themeColor;
      host.spawnPlayerBullet(
        bulletIdx,
        originX + ox,
        originY + oy,
        angle,
        spd,
        dmgM,
        dmgE,
        -1, // -1 marks Character Signature Main Weapon
        colorShiftHue,
        0,
        p0,
        p1,
        tint,
      );
    },
  };
  emitter(ectx);
  host.signatureCooldown = actualCd;
  host.signatureVolleyCount++;
  if ((host.signatureVolleyCount & 1) === 0) {
    host.cues.push({
      kind: sig.sfxCue,
      x: host.playerX,
      y: host.playerY,
      radius: 0,
      color: ch.themeColor,
      intensity: 0.42,
      priority: 2,
    });
  }
}

function fireStarMegaBeam(host: WeaponSystemHost, wIdx: number, dmgM: number, dmgE: number): void {
  const px = host.playerX;
  const py = host.playerY - 18;
  const hueHex = shiftHexHue(0xfacc15, (host.tick * 0.04) % 1);
  const rimHex = shiftHexHue(0x38f2ff, (host.tick * 0.04 + 0.35) % 1);
  host.spawnBeamRow(BEAM_COLUMN, px, py, px, 0, 26, 48, 0xffffff, hueHex, 4, 14, 18, host.rng.stream('vfx').nextU32(), 0, 0, 1);
  host.spawnBeamRow(BEAM_COLUMN, px, py, px, 0, 14, 28, 0xfef08a, rimHex, 2, 16, 16, host.rng.stream('vfx').nextU32(), 1, 0, 1);
  host.cues.push({
    kind: 'vfx.float_text',
    x: px,
    y: Math.max(120, py - 90),
    radius: 0,
    color: 0xfef08a,
    intensity: 1.2,
    priority: 0,
    label: '✦ 究极星芒炮!',
  });
  host.cues.push({
    kind: 'sfx.overdrive_burst',
    x: px,
    y: py,
    radius: 0,
    color: hueHex,
    intensity: 0.75,
    priority: 1,
    pitchScale: 1.25,
  });

  bigMulScalar(dmgM, dmgE, 5.2, host.tmpB);
  const megaM = host.tmpB.m;
  const megaE = host.tmpB.e;
  const eMax = host.enemies.pool.maxRow;
  for (let er = 0; er < eMax; er++) {
    if (host.enemies.pool.alive[er] === 0) continue;
    if (host.enemies.y[er]! <= py + 24 && Math.abs(host.enemies.x[er]! - px) <= 58 + host.enemies.radius[er]!) {
      host.damageEnemy(er, megaM, megaE, wIdx);
    }
  }
}

function fireEmitterWeapon(
  host: WeaponSystemHost,
  wIdx: number,
  st: WeaponRuntimeState,
  branch: WeaponBranchDef,
  dmgM: number,
  dmgE: number,
  sfxCue: CueEvent['kind'],
): boolean {
  const emitterIdx = branch.emitterId ? (host.catalog.emitterById.get(branch.emitterId) ?? -1) : -1;
  const bulletIdx = branch.bulletId ? (host.catalog.bulletById.get(branch.bulletId) ?? -1) : -1;
  if (emitterIdx < 0 || bulletIdx < 0) return false;

  const emitter = host.catalog.emitters[emitterIdx]!;
  const nearest = host.findNearestEnemy(host.playerX, host.playerY, 1400);
  const aimAngle = nearest
    ? Math.atan2(nearest.y - host.playerY, nearest.x - host.playerX)
    : -Math.PI * 0.5;

  const baseCount = branch.baseCount ?? 3;
  const perLv = branch.countPerLevels ?? 0.5;
  const maxCount = branch.maxCount ?? 24;
  const splitBonus = 1 + host.evolution.getBonusSplitCount() * 0.15;
  const count = Math.min(Math.round(maxCount * 1.5), Math.round((baseCount + (st.level - 1) * perLv) * splitBonus));
  const speed = branch.speed ?? 650;
  const spread = branch.spreadRad ?? 0.85;

  const mountOffsets: [number, number][] =
    branch.mountKind === 'wings'
      ? [[-34, 8], [34, 8]]
      : branch.mountKind === 'orbitals'
        ? [
            [Math.cos(host.tick * 0.06) * 58, Math.sin(host.tick * 0.06) * 58],
            [Math.cos(host.tick * 0.06 + Math.PI) * 58, Math.sin(host.tick * 0.06 + Math.PI) * 58],
          ]
        : [[0, -14]];

  for (const [mx, my] of mountOffsets) {
    const originX = host.playerX + mx;
    const originY = host.playerY + my;
    const ectx: EmitterContext = {
      baseAngle: aimAngle,
      count: Math.max(1, Math.round(count / mountOffsets.length)),
      speed,
      spreadRad: spread,
      tick: host.tick,
      volleyIndex: st.volleyCount,
      param0: branch.emitterParam0 ?? 0,
      param1: branch.emitterParam1 ?? 0,
      emit: (ox, oy, angle, spd, colorShiftHue = 0, p0 = 0, p1 = 0) => {
        host.spawnPlayerBullet(
          bulletIdx,
          originX + ox,
          originY + oy,
          angle,
          spd,
          dmgM,
          dmgE,
          wIdx,
          colorShiftHue,
          0,
          p0,
          p1,
        );
      },
    };
    emitter(ectx);
  }

  host.cues.push({
    kind: sfxCue,
    x: host.playerX,
    y: host.playerY,
    radius: 0,
    color: branch.colorHex,
    intensity: 0.45,
    priority: 2,
  });
  return true;
}

function firePulseWaveWeapon(
  host: WeaponSystemHost,
  wIdx: number,
  st: WeaponRuntimeState,
  cfg: NonNullable<WeaponBranchDef['pulseConfig']>,
  dmgM: number,
  dmgE: number,
): boolean {
  const rad = Math.min(260, cfg.radius + Math.min(45, (st.level - 1) * 2.5));
  const px = host.playerX;
  const py = host.playerY;

  host.spawnBeamRow(BEAM_PULSE_RING, px, py, px, py, 7, rad, 0xe0f2fe, 0x38bdf8, 0, 12, 16, host.rng.stream('vfx').nextU32(), 0, 0, 1);
  if (cfg.doubleRing) {
    host.spawnBeamRow(BEAM_PULSE_RING, px, py, px, py, 5, rad * 1.18, 0xffffff, 0x0ea5e9, 4, 12, 18, host.rng.stream('vfx').nextU32(), 1, 0, 1);
  }
  host.cues.push({ kind: 'sfx.shield_nova', x: px, y: py, radius: rad, color: 0x38bdf8, intensity: 0.65, priority: 2 });

  const eMax = host.enemies.pool.maxRow;
  for (let er = 0; er < eMax; er++) {
    if (host.enemies.pool.alive[er] === 0) continue;
    const dx = host.enemies.x[er]! - px;
    const dy = host.enemies.y[er]! - py;
    const d = Math.hypot(dx, dy);
    if (d <= rad + host.enemies.radius[er]!) {
      host.damageEnemy(er, dmgM, dmgE, wIdx);
      if (host.enemies.pool.alive[er] === 1 && host.enemies.isBoss[er] === 0 && d > 1) {
        const push = Math.min(85, cfg.pushForce * (1 - d / (rad + 40)));
        host.enemies.x[er] = Math.max(24, Math.min(ARENA_WIDTH - 24, host.enemies.x[er]! + (dx / d) * push));
        host.enemies.y[er] = Math.max(40, Math.min(ARENA_HEIGHT - 60, host.enemies.y[er]! + (dy / d) * push));
      }
    }
  }

  if (cfg.cancelBullets) {
    const cleared = host.clearHostileBullets(px, py, Math.min(220, rad), false);
    if (cleared > 0 && cfg.counterBulletId) {
      const bIdx = host.catalog.bulletById.get(cfg.counterBulletId) ?? -1;
      if (bIdx >= 0) {
        const spawnCnt = Math.min(cfg.counterMaxPerWave ?? 12, cleared);
        for (let i = 0; i < spawnCnt; i++) {
          const a = -Math.PI * 0.5 + ((i / Math.max(1, spawnCnt - 1)) - 0.5) * 2.2;
          host.spawnPlayerBullet(bIdx, px + Math.cos(a) * 28, py + Math.sin(a) * 28, a, 580, dmgM, dmgE, wIdx, (i / spawnCnt) * 0.15, 0, 0, 0);
        }
      }
    }
  }

  return true;
}

function stepOrbitalWeapon(
  host: WeaponSystemHost,
  wIdx: number,
  st: WeaponRuntimeState,
  cfg: NonNullable<WeaponBranchDef['orbitalConfig']>,
  dmgM: number,
  dmgE: number,
): void {
  const orbCount = Math.min(cfg.maxOrbs, cfg.baseOrbs + Math.floor((st.level - 1) / 3));
  const breathe = Math.sin(host.tick * 0.045) * cfg.breatheAmp;
  const rad = cfg.orbitRadius + breathe;
  const baseTheta = host.tick * FIXED_DT * cfg.orbitSpeed;
  const orbHitR = 22;

  for (let i = 0; i < orbCount; i++) {
    const theta = baseTheta + (i / orbCount) * Math.PI * 2;
    const ox = host.playerX + Math.cos(theta) * rad;
    const oy = host.playerY + Math.sin(theta) * rad;

    if (cfg.cancelBullets && Math.hypot(ox - host.playerX, oy - host.playerY) <= 155) {
      const cleared = host.clearHostileBullets(ox, oy, orbHitR + 6, false);
      if (cleared > 0 && host.playerFocus) {
        host.grazeCount += cleared;
        host.grazeDecayTimer = 150;
        const gMul = host.evolution.getGrazeOverdriveMultiplier();
        const maxGraze = 2.5 + host.evolution.buffs.grazeOverdriveStacks * 0.35;
        host.grazeMult = Math.min(maxGraze, host.grazeMult + 0.025 * cleared * gMul);
      }
      if (cleared > 0 && host.hasSynergy('orb_counter_barrage') && cfg.fireBulletId) {
        const bIdx = host.catalog.bulletById.get(cfg.fireBulletId) ?? -1;
        if (bIdx >= 0) {
          host.spawnPlayerBullet(bIdx, ox, oy, theta, 560, dmgM, dmgE, wIdx, 0, 0, 0, 0);
        }
      }
    }

    if (host.tick % 8 === 0) {
      const eMax = host.enemies.pool.maxRow;
      for (let er = 0; er < eMax; er++) {
        if (host.enemies.pool.alive[er] === 0) continue;
        const dist = Math.hypot(host.enemies.x[er]! - ox, host.enemies.y[er]! - oy);
        if (dist <= orbHitR + host.enemies.radius[er]!) {
          host.damageEnemy(er, dmgM, dmgE, wIdx);
        }
      }
    }

    if (cfg.fireBulletId && cfg.fireIntervalTicks && (host.tick + i * 9) % cfg.fireIntervalTicks === 0) {
      const bIdx = host.catalog.bulletById.get(cfg.fireBulletId) ?? -1;
      if (bIdx >= 0) {
        host.spawnPlayerBullet(bIdx, ox, oy, theta, 440, dmgM, dmgE, wIdx, 0, 0, 0, 0);
      }
    }
  }
}

function stepAnchors(host: WeaponSystemHost, beamHost: BeamCombatHost): void {
  const aMax = host.anchors.pool.maxRow;
  const singTesla = host.hasSynergy('singularity_tesla');
  let prevSingX = -1;
  let prevSingY = -1;
  let prevSingRow = -1;

  for (let a = 0; a < aMax; a++) {
    if (host.anchors.pool.alive[a] === 0) continue;
    const age = (host.anchors.age[a] = host.anchors.age[a]! + 1);
    const ttl = host.anchors.ttl[a]!;
    const kind = host.anchors.kind[a]!;
    const ax = host.anchors.x[a]!;
    const ay = host.anchors.y[a]!;
    const rad = host.anchors.radius[a]!;

    if (kind === ANCHOR_SINGULARITY) {
      if (prevSingRow >= 0 && host.tick % 8 === 0) {
        host.spawnBeamRow(BEAM_REFRACT, prevSingX, prevSingY, ax, ay, 7.5, 14, 0xffffff, 0x7dd3fc, 0, 5, 10, host.rng.stream('vfx').nextU32(), 0, 0, 1);
        const segDx = ax - prevSingX;
        const segDy = ay - prevSingY;
        const segLen2 = Math.max(1, segDx * segDx + segDy * segDy);
        const eMaxT = host.enemies.pool.maxRow;
        bigMulScalar(host.anchors.dmgM[a]!, host.anchors.dmgE[a]!, 1.35, host.tmpB);
        const tetherM = host.tmpB.m;
        const tetherE = host.tmpB.e;
        for (let er = 0; er < eMaxT; er++) {
          if (host.enemies.pool.alive[er] === 0) continue;
          const ex = host.enemies.x[er]!;
          const ey = host.enemies.y[er]!;
          const tProj = Math.max(0, Math.min(1, ((ex - prevSingX) * segDx + (ey - prevSingY) * segDy) / segLen2));
          const cx = prevSingX + segDx * tProj;
          const cy = prevSingY + segDy * tProj;
          const hitR = 26 + host.enemies.radius[er]!;
          if ((ex - cx) * (ex - cx) + (ey - cy) * (ey - cy) <= hitR * hitR) {
            host.damageEnemy(er, tetherM, tetherE, host.anchors.sourceWeaponIdx[a]!);
          }
        }
      }
      prevSingX = ax;
      prevSingY = ay;
      prevSingRow = a;

      const eMax = host.enemies.pool.maxRow;
      const pull = host.anchors.pullForce[a]!;
      for (let er = 0; er < eMax; er++) {
        if (host.enemies.pool.alive[er] === 0 || host.enemies.isBoss[er] !== 0) continue;
        const dx = ax - host.enemies.x[er]!;
        const dy = ay - host.enemies.y[er]!;
        const d = Math.hypot(dx, dy);
        if (d > 8 && d <= rad) {
          const f = (pull * FIXED_DT) / d;
          host.enemies.x[er] = host.enemies.x[er]! + dx * f;
          host.enemies.y[er] = host.enemies.y[er]! + dy * f;
        }
      }

      if ((host.anchors.flags[a]! & 1) !== 0 && age % 6 === 0) {
        const ebMax = host.enemyBullets.pool.maxRow;
        const slowR2 = (rad * 0.72) * (rad * 0.72);
        for (let b = 0; b < ebMax; b++) {
          if (host.enemyBullets.pool.alive[b] === 0) continue;
          if ((host.enemyBullets.flags[b]! & BFLAG_BOSS_BULLET) !== 0) continue;
          const dx = host.enemyBullets.x[b]! - ax;
          const dy = host.enemyBullets.y[b]! - ay;
          if (dx * dx + dy * dy <= slowR2) {
            host.enemyBullets.vx[b] = host.enemyBullets.vx[b]! * 0.92;
            host.enemyBullets.vy[b] = host.enemyBullets.vy[b]! * 0.92;
          }
        }
      }

      if (age % Math.max(4, host.anchors.intervalTicks[a]!) === 0) {
        for (let er = 0; er < eMax; er++) {
          if (host.enemies.pool.alive[er] === 0) continue;
          if (Math.hypot(host.enemies.x[er]! - ax, host.enemies.y[er]! - ay) <= rad + host.enemies.radius[er]!) {
            host.damageEnemy(er, host.anchors.dmgM[a]!, host.anchors.dmgE[a]!, host.anchors.sourceWeaponIdx[a]!);
          }
        }
        if (singTesla) {
          emitSynergyTeslaBurstFrom(beamHost, ax, ay, host.anchors.dmgM[a]!, host.anchors.dmgE[a]!, host.anchors.sourceWeaponIdx[a]!, 3, rad * 1.6);
        }
      }

      if (age >= ttl) {
        const burstR = rad * 1.25;
        bigMulScalar(host.anchors.dmgM[a]!, host.anchors.dmgE[a]!, host.anchors.burstMul[a]!, host.tmpB);
        const burstM = host.tmpB.m;
        const burstE = host.tmpB.e;
        for (let er = 0; er < eMax; er++) {
          if (host.enemies.pool.alive[er] === 0) continue;
          if (Math.hypot(host.enemies.x[er]! - ax, host.enemies.y[er]! - ay) <= burstR + host.enemies.radius[er]!) {
            host.damageEnemy(er, burstM, burstE, host.anchors.sourceWeaponIdx[a]!);
          }
        }
        host.spawnBeamRow(BEAM_PULSE_RING, ax, ay, ax, ay, 8, burstR, 0xffffff, 0xe0f2fe, 0, 12, 16, host.rng.stream('vfx').nextU32(), 0, 0, 1);
        host.cues.push({ kind: 'vfx.ring_burst', x: ax, y: ay, radius: burstR, color: 0xe0f2fe, intensity: 1.0, priority: 1 });
        host.anchors.pool.freeRow(a);
        continue;
      }
    } else if (kind === ANCHOR_TESLA_COIL) {
      if (age % Math.max(18, host.anchors.intervalTicks[a]!) === 0) {
        emitSynergyTeslaBurstFrom(beamHost, ax, ay, host.anchors.dmgM[a]!, host.anchors.dmgE[a]!, host.anchors.sourceWeaponIdx[a]!, 2, 340);
      }
      if (age >= ttl) {
        host.anchors.pool.freeRow(a);
        continue;
      }
    } else if (age >= ttl) {
      host.anchors.pool.freeRow(a);
      continue;
    }
  }
}

export function stepWeaponsAndAnchorsForWorld(host: WeaponSystemHost): void {
  // Touhou Mode: Fixed-number 1.00–4.00 Power + High/Low Shift Options firing!
  if (host.isTouhouRulesActive()) {
    if (host.touhou.respawnFlyTicks === 0 && host.touhou.stagePhase !== 'dialogue' && host.touhou.stagePhase !== 'stage_clear') {
      host.stepTouhouPlayerFire();
    }
    stepAnchors(host, host.makeBeamHost());
    return;
  }

  // Incremental v2: Ceasefire pauses all weapon fire until recovery!
  if (host.ceasefireTicks > 0) {
    stepAnchors(host, host.makeBeamHost());
    return;
  }

  const debuffDmgMul = Math.max(0.40, 1.0 - host.hitWarnCount * 0.10);
  const moonFireMul = host.moonBuffTicks > 0 ? 1.15 : 1.0;
  const moonDmgMul = host.moonBuffTicks > 0 ? 1.20 : 1.0;
  const overdriveFireMul = (host.overdriveTicks > 0 ? (host.mode === 'sandbox' ? 1.8 : 1.35) : 1.0)
    * host.evolution.getFireRateMultiplier()
    * moonFireMul;
  const overdriveDmgMul = host.overdriveTicks > 0 ? (host.mode === 'sandbox' ? 1.45 : 1.35) : 1.0;
  const grazeDmgMul = (1.0 + (host.grazeMult - 1.0) * 0.40)
    * host.evolution.getDamageMultiplier()
    * host.milestoneBonusMult
    * moonDmgMul
    * debuffDmgMul;
  const beamHost = host.makeBeamHost();

  // 4.0 Character Signature Main Weapon (Incremental Mode Slot 0 — always active, defines character identity!)
  if (host.mode === 'arcade') {
    stepSignatureMainWeapon(host, overdriveFireMul, grazeDmgMul * overdriveDmgMul);
  }

  for (let wIdx = 0; wIdx < host.catalog.weapons.length; wIdx++) {
    const st = host.weaponStates[wIdx]!;
    if (!st.owned || !st.enabled) continue;
    const def = host.catalog.weapons[wIdx]!;
    const primaryKind = def.branches[0]?.attackKind;
    if (!primaryKind) continue;

    const isAscendedInArcade = host.mode === 'arcade' && (def.slotClass ?? 'sub') === 'ascended';
    const levelSpeedDecay = Math.pow(0.975, Math.min(30, st.level - 1));
    const baseInterval = isAscendedInArcade ? (def.ascendedBaseCdTicks ?? 230) : def.fireIntervalTicks;
    const hardMinCd = isAscendedInArcade
      ? (def.ascendedMinCdTicks ?? 175)
      : (host.mode === 'sandbox' ? def.minFireIntervalTicks : Math.max(def.minFireIntervalTicks, 10));
    const rawCd = (baseInterval * levelSpeedDecay) / Math.max(0.5, overdriveFireMul);
    const actualCd = Math.max(hardMinCd, Math.round(rawCd));
    const overflowRateDmgMul = rawCd < hardMinCd ? Math.min(3.2, hardMinCd / Math.max(1, rawCd)) : 1.0;
    const ascendedImpactMul = isAscendedInArcade ? (def.ascendedImpactMul ?? 4.2) : 1.0;
    host.weaponLastEffectiveCd[wIdx] = actualCd;

    bigPowBase(def.damageGrowthPerLevel, st.level - 1, host.tmpA);
    bigMulScalar(
      host.tmpA.m,
      host.tmpA.e,
      def.baseDamage * grazeDmgMul * overdriveDmgMul * overflowRateDmgMul * ascendedImpactMul,
      host.tmpA,
    );
    const dmgM = host.tmpA.m;
    const dmgE = host.tmpA.e;

    if (primaryKind === 'orbital_ring') {
      const mergedOrb = resolveMergedOrbitalConfig(def.branches, st.branchMask);
      if (mergedOrb) stepOrbitalWeapon(host, wIdx, st, mergedOrb, dmgM, dmgE);
      continue;
    }

    if (primaryKind === 'prism_refract') {
      const pCfg = resolveMergedPrismConfig(def.branches, st.branchMask);
      if (pCfg?.deployRelayTowers) {
        st.deployTimer--;
        if (st.deployTimer <= 0) {
          st.deployTimer = isAscendedInArcade ? 260 : 175;
          const rng = host.rng.stream('deploy');
          host.spawnAnchor(
            ANCHOR_PRISM_CRYSTAL,
            Math.max(120, Math.min(ARENA_WIDTH - 120, host.playerX + rng.range(-230, 230))),
            Math.max(220, Math.min(ARENA_HEIGHT - 260, host.playerY - rng.range(120, 320))),
            32, 420, 60, 0xf59e0b, dmgM, dmgE, wIdx, 0, 1,
          );
        }
      }
    }
    if (primaryKind === 'tesla_arc') {
      const tCfg = resolveMergedTeslaConfig(def.branches, st.branchMask);
      if (tCfg?.deployCoils) {
        st.deployTimer--;
        if (st.deployTimer <= 0) {
          st.deployTimer = isAscendedInArcade ? 250 : 165;
          const rng = host.rng.stream('deploy');
          host.spawnAnchor(
            ANCHOR_TESLA_COIL,
            Math.max(110, Math.min(ARENA_WIDTH - 110, host.playerX + rng.range(-250, 250))),
            Math.max(200, Math.min(ARENA_HEIGHT - 240, host.playerY - rng.range(140, 340))),
            36, 450, 45, 0x38bdf8, dmgM, dmgE, wIdx, 0, 1,
          );
        }
      }
    }

    if (st.cooldown > 0) {
      st.cooldown -= 1;
      continue;
    }

    let fired = false;
    if (primaryKind === 'prism_refract') {
      fired = firePrismRefractWeapon(beamHost, host.playerX, host.playerY - 16, st.level, dmgM, dmgE, wIdx, def.branches, st.branchMask);
    } else if (primaryKind === 'tesla_arc') {
      fired = fireTeslaArcWeapon(beamHost, host.playerX, host.playerY - 14, st.level, dmgM, dmgE, wIdx, def.branches, st.branchMask);
    } else if (primaryKind === 'singularity') {
      const sc = resolveMergedSingularityConfig(def.branches, st.branchMask);
      if (sc) {
        const target = host.findNearestEnemy(host.playerX, host.playerY, 1300);
        const sx = target ? target.x : host.playerX;
        const sy = target ? target.y : Math.max(240, host.playerY - 360);
        const rad = sc.radius + Math.min(90, (st.level - 1) * 4.5);
        host.spawnAnchor(
          ANCHOR_SINGULARITY, sx, sy, rad, sc.durationTicks, sc.dotIntervalTicks,
          0xe0f2fe, dmgM, dmgE, wIdx, sc.pullForce, sc.burstMul, sc.cancelEnemyBullets ? 1 : 0,
        );
        fired = true;
      }
    } else if (primaryKind === 'pulse_wave') {
      const pc = resolveMergedPulseConfig(def.branches, st.branchMask);
      if (pc) {
        fired = firePulseWaveWeapon(host, wIdx, st, pc, dmgM, dmgE);
      }
    } else if (primaryKind === 'bullet_emitter') {
      const mask = st.branchMask || 1;
      if (host.mode === 'sandbox') {
        for (let b = 0; b < def.branches.length; b++) {
          if ((mask & (1 << b)) === 0) continue;
          if (fireEmitterWeapon(host, wIdx, st, def.branches[b]!, dmgM, dmgE, def.sfxCue)) {
            fired = true;
          }
        }
      } else {
        const unlocked: number[] = [];
        for (let b = 0; b < def.branches.length; b++) {
          if ((mask & (1 << b)) !== 0) unlocked.push(b);
        }
        if (unlocked.length === 0) unlocked.push(0);
        const branchBonusMul = 1 + Math.max(0, unlocked.length - 1) * 0.22;
        const pickedBranchIdx = unlocked[st.volleyCount % unlocked.length]!;
        if (fireEmitterWeapon(host, wIdx, st, def.branches[pickedBranchIdx]!, dmgM * branchBonusMul, dmgE, def.sfxCue)) {
          fired = true;
        }
      }
      const megaEvery = isAscendedInArcade ? 2 : 5;
      if (fired && def.id === 'weapon.star_kaleidoscope' && st.volleyCount > 0 && st.volleyCount % megaEvery === 0 && (st.level >= 5 || (mask & 2) !== 0)) {
        fireStarMegaBeam(host, wIdx, dmgM, dmgE);
      }
    }

    st.cooldown = fired ? actualCd : 12;
    if (fired) st.volleyCount++;
  }

  stepAnchors(host, beamHost);
}
