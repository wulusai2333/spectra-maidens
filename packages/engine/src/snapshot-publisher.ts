import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_AURA_CIRCLE,
  BEAM_RIBBON,
  BEAM_STRIDE,
  BEAM_TELEGRAPH,
  bigRatio01,
  BoundedRing,
  FIXED_DT,
  INSTANCE_STRIDE,
  SHAPE_DIAMOND,
  SHAPE_ORB,
  SHAPE_PETAL,
  SHAPE_RING,
  SHAPE_SIGIL,
  SHAPE_STAR5,
  SPRITE_AVATAR_A,
  SPRITE_MAJOR_A,
  SPRITE_NONE,
  type CueEvent,
  type RenderSnapshot,
} from '@danmaku/core';
import { packPickupsToSnapshot, type PickupTable } from './pickups';
import { computePrestigeModifiers, type PrestigeState } from './prestige';
import {
  ENEMY_TRAIT_AURA_HASTE,
  ENEMY_TRAIT_BLINK_STEP,
  ENEMY_TRAIT_FRONT_SHIELD,
  ENEMY_TRAIT_PORTAL_SUMMON,
  ENEMY_TRAIT_REFLECT_CYCLE,
  type CompiledCatalog,
} from './registries';
import {
  ANCHOR_MAGIC_SIGIL,
  ANCHOR_PRISM_CRYSTAL,
  ANCHOR_SINGULARITY,
  ANCHOR_TESLA_COIL,
  BEAM_FLAG_HOSTILE_LETHAL,
  type AnchorTable,
  type BeamTable,
  type BulletTable,
  type EnemyTable,
} from './tables';
import { getTouhouStageScript, type TouhouRuntimeState } from './touhou-mode';
import type { CharacterCombatDef, GameMode, LabRuleSim, WeaponBranchDef } from './types';

export function hsvToRgbHex(h: number, s: number, v: number): number {
  const hh = ((h % 1) + 1) % 1;
  const i = Math.floor(hh * 6);
  const f = hh * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0; let g = 0; let b = 0;
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    case 5: r = v; g = p; b = q; break;
  }
  return ((Math.round(r * 255) & 0xff) << 16) | ((Math.round(g * 255) & 0xff) << 8) | (Math.round(b * 255) & 0xff);
}

export function shiftHexHue(hex: number, hueDelta: number): number {
  if (Math.abs(hueDelta) < 0.001) return hex;
  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8) & 0xff) / 255;
  const b = (hex & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  const s = max === 0 ? 0 : d / max;
  return hsvToRgbHex(h + hueDelta, Math.max(0.65, s), Math.max(0.85, max));
}

export interface SnapshotWeaponStateView {
  readonly owned: boolean;
  readonly enabled: boolean;
  readonly level: number;
  readonly branchMask: number;
}

export interface SnapshotPublisherHost {
  readonly catalog: CompiledCatalog;
  readonly playerBullets: BulletTable;
  readonly enemyBullets: BulletTable;
  readonly enemies: EnemyTable;
  readonly beams: BeamTable;
  readonly anchors: AnchorTable;
  readonly pickups: PickupTable;
  readonly cues: BoundedRing<CueEvent>;
  readonly weaponStates: readonly SnapshotWeaponStateView[];
  readonly tick: number;
  readonly mode: GameMode;
  readonly labRuleSim: LabRuleSim;
  readonly depth: number;
  readonly activeBossRow: number;
  readonly screenShake: number;
  readonly edgeFlashColor: number;
  readonly edgeFlashAlpha: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerHitboxRadius: number;
  readonly playerGrazeRadius: number;
  readonly playerFocus: boolean;
  readonly playerTilt: number;
  readonly invulnTicks: number;
  readonly overdriveEnergy: number;
  readonly overdriveTicks: number;
  readonly ceasefireTicks: number;
  readonly ceasefireTotalTicks: number;
  readonly hitWarnCount: number;
  readonly prestige: PrestigeState;
  readonly touhou: TouhouRuntimeState;
  readonly optionPosX: Float32Array;
  readonly optionPosY: Float32Array;
  readonly optionCountVisible: number;
  getActiveCharacter(): CharacterCombatDef;
  isTouhouRulesActive(): boolean;
  resolveMergedOrbitalConfig(
    branches: readonly WeaponBranchDef[],
    branchMask: number,
  ): NonNullable<WeaponBranchDef['orbitalConfig']> | null;
}

/**
 * Packs the current deterministic simulation state into a strictly read-only RenderSnapshot
 * for WebGL2 & WebAudio presentation consumers.
 */
export function publishWorldSnapshot(host: SnapshotPublisherHost, out: RenderSnapshot): void {
  const isTouhou = host.isTouhouRulesActive();
  const pMods = computePrestigeModifiers(host.prestige);
  out.tick = host.tick;
  out.timeSec = host.tick * FIXED_DT;
  out.arenaWidth = ARENA_WIDTH;
  out.arenaHeight = ARENA_HEIGHT;
  out.paletteHue = isTouhou
    ? getTouhouStageScript(host.touhou.stageIndex).paletteHue
    : (0.60 + Math.floor((host.depth - 1) / 50) * 0.14) % 1;
  out.tierLevel = isTouhou ? Math.min(3, Math.floor(host.touhou.stageIndex / 2)) : Math.min(3, Math.floor(host.depth / 50));
  out.majorEncounterActive = host.activeBossRow >= 0;
  out.collectLineFrac = (host.mode === 'sandbox' && host.labRuleSim === 'invuln' && !host.touhou.practiceSpellId) ? 0 : 0.25;
  out.screenShake = host.screenShake;
  out.edgeFlashColor = host.edgeFlashColor;
  out.edgeFlashAlpha = host.edgeFlashAlpha;

  out.avatar.x = host.playerX;
  out.avatar.y = host.playerY;
  out.avatar.hitboxRadius = host.playerHitboxRadius;
  out.avatar.senseRadius = host.playerGrazeRadius;
  out.avatar.focusActive = host.playerFocus;
  out.avatar.invulnFrac = Math.min(1, host.invulnTicks / 48);
  out.avatar.shieldFrac = 0;
  out.avatar.hpFrac = 1;
  out.avatar.overdriveFrac = isTouhou
    ? Math.min(1, host.touhou.bombs / 3)
    : (host.overdriveTicks > 0 ? host.overdriveTicks / 300 : host.overdriveEnergy / 100);
  out.avatar.overdriveActive = isTouhou ? host.touhou.bombActiveTicks > 0 : host.overdriveTicks > 0;
  out.avatar.ceasefireFrac = host.ceasefireTicks > 0 ? host.ceasefireTicks / Math.max(1, host.ceasefireTotalTicks) : 0;
  out.avatar.hitWarnCount = host.hitWarnCount;
  out.avatar.hitWarnMax = pMods.hitToleranceMax;
  out.avatar.angle = -Math.PI * 0.5 + host.playerTilt;
  out.avatar.tilt = host.playerTilt;
  out.avatar.spriteId = SPRITE_AVATAR_A;

  // 1. Ground Sigils (Overdrive Magic Circle, Boss Spell Circle, Deployed Anchors)
  let sg = 0;
  const sgBuf = out.groundSigils.data;
  const pushSigil = (x: number, y: number, r: number, ang: number, shape: number, cc: number, rc: number, alpha: number, glow: number, phase: number, extra: number) => {
    if (sg >= out.groundSigils.capacity) return;
    const o = sg * INSTANCE_STRIDE;
    sgBuf[o] = x; sgBuf[o + 1] = y; sgBuf[o + 2] = r; sgBuf[o + 3] = r;
    sgBuf[o + 4] = ang; sgBuf[o + 5] = shape; sgBuf[o + 6] = cc; sgBuf[o + 7] = rc;
    sgBuf[o + 8] = alpha; sgBuf[o + 9] = glow; sgBuf[o + 10] = phase; sgBuf[o + 11] = extra;
    sg++;
  };

  if (host.overdriveTicks > 0) {
    pushSigil(host.playerX, host.playerY, 210, host.tick * 0.03, SHAPE_SIGIL, 0xffffff, 0xff70d9, 0.55, 1.0, host.tick * 0.05, 6);
  }
  if (host.ceasefireTicks > 0) {
    pushSigil(host.playerX, host.playerY, 64, -host.tick * 0.09, SHAPE_RING, 0xffe4e6, 0xff4560, 0.82, 1.15, host.tick * 0.1, 0);
  }
  if (host.activeBossRow >= 0 && host.enemies.pool.alive[host.activeBossRow]) {
    const bx = host.enemies.x[host.activeBossRow]!;
    const by = host.enemies.y[host.activeBossRow]!;
    pushSigil(bx, by, 185, -host.tick * 0.025, SHAPE_SIGIL, 0xffe4e6, 0xff2244, 0.50, 0.9, host.tick * 0.04, 5);
    const bDefId = host.catalog.enemies[host.enemies.defId[host.activeBossRow]!]!.def.id;
    const isGrand =
      bDefId === 'enemy.boss_eclipse_sovereign' ||
      bDefId === 'enemy.boss_astral_chronarch' ||
      bDefId === 'enemy.boss_abyssal_nexus' ||
      bDefId === 'enemy.boss_hidden_sugar_bao' ||
      bDefId === 'enemy.boss_hidden_derp_dragon';
    const showSides = isGrand || host.enemies.bossPhase[host.activeBossRow]! >= 1;
    if (showSides) {
      const off = isGrand ? 155 : 130;
      const sy = by + 28 + Math.sin(host.tick * 0.05) * 18;
      pushSigil(Math.max(40, bx - off), sy, 52, host.tick * 0.07, SHAPE_SIGIL, 0xffedd5, 0xff3b30, 0.52, 0.9, host.tick * 0.08, 4);
      pushSigil(Math.min(ARENA_WIDTH - 40, bx + off), sy, 52, -host.tick * 0.07, SHAPE_SIGIL, 0xffedd5, 0xff3b30, 0.52, 0.9, host.tick * 0.08, 4);
    }
  }
  // Mechanical Enemy Ground Sigils & Phase-Transition Invulnerability Halos
  for (let r = 0; r < host.enemies.pool.maxRow; r++) {
    if (host.enemies.pool.alive[r] === 0) continue;
    const ex = host.enemies.x[r]!;
    const ey = host.enemies.y[r]!;
    if (host.enemies.invulnTicks[r]! > 0) {
      const rad = host.enemies.radius[r]! * 1.95;
      pushSigil(ex, ey, rad, host.tick * 0.10, SHAPE_SIGIL, 0xfef08a, 0xfacc15, 0.78, 1.1, host.tick * 0.12, 6);
      pushSigil(ex, ey, rad * 1.12, -host.tick * 0.08, SHAPE_RING, 0xffffff, 0xf59e0b, 0.75, 1.0, 0, 0);
    }
    const tMask = host.catalog.enemies[host.enemies.defId[r]!]!.traitMask;
    const affix = host.enemies.eliteAffix[r]!;
    if ((tMask & ENEMY_TRAIT_AURA_HASTE) !== 0 || affix === 1) {
      pushSigil(ex, ey, 195, host.tick * 0.015, SHAPE_SIGIL, 0xd9f99d, 0x84cc16, 0.30, 0.7, host.tick * 0.03, 6);
    }
    if ((tMask & ENEMY_TRAIT_PORTAL_SUMMON) !== 0) {
      pushSigil(ex, ey, 62, -host.tick * 0.05, SHAPE_SIGIL, 0xf3e8ff, 0xa855f7, 0.55, 1.0, host.tick * 0.06, 6);
    }
    if (((tMask & ENEMY_TRAIT_BLINK_STEP) !== 0 || affix === 4) && host.enemies.telegraphTicks[r]! > 0) {
      pushSigil(host.enemies.p0[r]!, host.enemies.p1[r]!, 36, host.tick * 0.12, SHAPE_RING, 0xf5d0fe, 0xd946ef, 0.65, 1.0, 0, 0);
    }
    if ((tMask & ENEMY_TRAIT_FRONT_SHIELD) !== 0 && host.enemies.shieldM[r]! > 0) {
      pushSigil(ex, ey + 8, host.enemies.radius[r]! * 1.45, 0, SHAPE_RING, 0xbae6fd, 0x38bdf8, 0.55, 0.9, 0, 0);
    }
    if (((tMask & ENEMY_TRAIT_REFLECT_CYCLE) !== 0 || affix === 3) && (host.enemies.age[r]! % 240) >= 150) {
      pushSigil(ex, ey, host.enemies.radius[r]! * 1.5, host.tick * 0.08, SHAPE_RING, 0xffffff, 0xe2e8f0, 0.65, 1.0, 0, 0);
    }
    const satMask = host.enemies.satMask[r]!;
    if (satMask !== 0) {
      const satOrbitR = host.enemies.radius[r]! + 28;
      const baseAng = host.tick * FIXED_DT * 3.1 + r * 0.9;
      pushSigil(ex, ey, satOrbitR, baseAng, SHAPE_RING, 0xbae6fd, 0x38bdf8, 0.28, 0.7, 0, 0);
      for (let s = 0; s < 3; s++) {
        if ((satMask & (1 << s)) === 0) continue;
        const sAng = baseAng + (s * Math.PI * 2) / 3;
        pushSigil(ex + Math.cos(sAng) * satOrbitR, ey + Math.sin(sAng) * satOrbitR, 11, sAng, SHAPE_ORB, 0xffffff, 0x38bdf8, 0.95, 1.35, 0, 0);
      }
    }
  }
  for (let a = 0; a < host.anchors.pool.maxRow; a++) {
    if (host.anchors.pool.alive[a] === 0) continue;
    const kind = host.anchors.kind[a]!;
    const ax = host.anchors.x[a]!;
    const ay = host.anchors.y[a]!;
    const ar = host.anchors.radius[a]!;
    if (kind === ANCHOR_SINGULARITY) {
      pushSigil(ax, ay, ar, host.tick * 0.04, SHAPE_SIGIL, 0xffffff, 0xbae6fd, 0.42, 0.85, host.tick * 0.07, 4);
      pushSigil(ax, ay, 24, -host.tick * 0.09, SHAPE_ORB, 0xffffff, 0x38bdf8, 0.95, 1.2, 0, 0);
    } else if (kind === ANCHOR_PRISM_CRYSTAL) {
      pushSigil(ax, ay, 42, host.tick * 0.05, SHAPE_RING, 0xffffff, 0xfff5b8, 0.45, 0.8, 0, 0);
      pushSigil(ax, ay, 18, host.tick * 0.08, SHAPE_DIAMOND, 0xffffff, 0xfef08a, 0.95, 1.3, 0, 0);
    } else if (kind === ANCHOR_TESLA_COIL) {
      pushSigil(ax, ay, 48, -host.tick * 0.06, SHAPE_SIGIL, 0xe0f2fe, 0x38bdf8, 0.45, 0.9, host.tick * 0.1, 3);
      pushSigil(ax, ay, 16, host.tick * 0.15, SHAPE_ORB, 0xffffff, 0x60a5fa, 0.95, 1.4, 0, 0);
    } else if (kind === ANCHOR_MAGIC_SIGIL) {
      pushSigil(ax, ay, ar, host.tick * 0.03, SHAPE_SIGIL, 0xffffff, host.anchors.colorHex[a]!, 0.45, 0.8, 0, 5);
    }
  }
  out.groundSigils.count = sg;

  // 2. Enemies (Units)
  let uc = 0;
  const uBuf = out.units.data;
  const eMax = host.enemies.pool.maxRow;
  for (let r = 0; r < eMax && uc < out.units.capacity; r++) {
    if (host.enemies.pool.alive[r] === 0) continue;
    const vis = host.catalog.visuals[host.enemies.visualId[r]!]!;
    const rad = host.enemies.radius[r]!;
    const hpFrac = bigRatio01(host.enemies.hpM[r]!, host.enemies.hpE[r]!, host.enemies.maxHpM[r]!, host.enemies.maxHpE[r]!);
    const shock = host.enemies.shockTicks[r]! > 0 ? 1 : 0;
    const o = uc * INSTANCE_STRIDE;
    uBuf[o] = host.enemies.x[r]!;
    uBuf[o + 1] = host.enemies.y[r]!;
    uBuf[o + 2] = rad * vis.scaleX;
    uBuf[o + 3] = rad * vis.scaleY;
    uBuf[o + 4] = host.enemies.angle[r]!;
    uBuf[o + 5] = vis.shape;
    uBuf[o + 6] = host.enemies.hitFlash[r]! > 0 ? 0x3b4861 : (shock ? 0x172554 : vis.coreColor);
    uBuf[o + 7] = shock ? 0x3b82f6 : (host.enemies.hitFlash[r]! > 0 ? 0xf59e0b : vis.rimColor);
    uBuf[o + 8] = 1.0;
    uBuf[o + 9] = vis.glow + (host.enemies.isElite[r]! ? 0.25 : 0) + (shock ? 0.22 : 0);
    uBuf[o + 10] = hpFrac;
    uBuf[o + 11] = host.enemies.isBoss[r]! ? 2 : (host.enemies.isElite[r]! ? 1 : 0);
    const customSlot = host.enemies.spriteSlot[r]!;
    out.units.spriteIds[uc] = customSlot > 0 ? customSlot : (host.enemies.isBoss[r]! ? SPRITE_MAJOR_A : SPRITE_NONE);
    uc++;
  }
  out.units.count = uc;

  // 3. Beams / Prism Lasers / Fractal Arc Lightning / Shock Rings
  let bc = 0;
  const bBuf = out.beams.data;
  const bMax = host.beams.pool.maxRow;
  for (let r = 0; r < bMax && bc < out.beams.capacity; r++) {
    if (host.beams.pool.alive[r] === 0) continue;
    const age = host.beams.age[r]!;
    const warm = host.beams.warmupTicks[r]!;
    const act = host.beams.activeTicks[r]!;
    const fade = Math.max(1, host.beams.fadeTicks[r]!);
    const isHostileLaser = (host.beams.flags[r]! & BEAM_FLAG_HOSTILE_LETHAL) !== 0;
    const isWarmupTelegraph = isHostileLaser && age < warm;
    let alpha = 1.0;
    let widthScale = 1.0;
    let warmupFrac = 0;
    if (age < warm) {
      warmupFrac = age / Math.max(1, warm);
      alpha = isHostileLaser ? (0.48 + 0.45 * warmupFrac) : (0.45 + 0.55 * warmupFrac);
      widthScale = isHostileLaser ? (0.14 + 0.16 * warmupFrac) : (0.45 + 0.55 * warmupFrac);
    } else if (age > warm + act) {
      const f = Math.min(1, (age - warm - act) / fade);
      alpha = (1 - f) * (1 - f);
      widthScale = 1 - f * 0.72;
    }
    const total = Math.max(1, warm + act + fade);
    const o = bc * BEAM_STRIDE;
    bBuf[o] = isWarmupTelegraph ? BEAM_TELEGRAPH : host.beams.kind[r]!;
    bBuf[o + 1] = host.beams.x1[r]!;
    bBuf[o + 2] = host.beams.y1[r]!;
    bBuf[o + 3] = host.beams.x2[r]!;
    bBuf[o + 4] = host.beams.y2[r]!;
    bBuf[o + 5] = isWarmupTelegraph ? Math.max(2.2, host.beams.width[r]! * widthScale) : host.beams.width[r]! * widthScale;
    bBuf[o + 6] = host.beams.radius[r]!;
    bBuf[o + 7] = host.beams.coreColor[r]!;
    bBuf[o + 8] = host.beams.rimColor[r]!;
    bBuf[o + 9] = alpha;
    bBuf[o + 10] = age / total;
    bBuf[o + 11] = host.beams.seed[r]!;
    bBuf[o + 12] = host.beams.depthTier[r]!;
    bBuf[o + 13] = warmupFrac;
    bBuf[o + 14] = host.beams.jitterAmp[r]!;
    bBuf[o + 15] = host.beams.flags[r]!;
    bc++;
  }
  for (let a = 0; a < host.anchors.pool.maxRow && bc < out.beams.capacity; a++) {
    if (host.anchors.pool.alive[a] === 0 || host.anchors.kind[a] !== ANCHOR_SINGULARITY) continue;
    const o = bc * BEAM_STRIDE;
    bBuf[o] = BEAM_AURA_CIRCLE;
    bBuf[o + 1] = host.anchors.x[a]!;
    bBuf[o + 2] = host.anchors.y[a]!;
    bBuf[o + 3] = host.anchors.x[a]!;
    bBuf[o + 4] = host.anchors.y[a]!;
    bBuf[o + 5] = 2.8;
    bBuf[o + 6] = host.anchors.radius[a]!;
    bBuf[o + 7] = 0xffffff;
    bBuf[o + 8] = 0x7dd3fc;
    bBuf[o + 9] = 0.55;
    bBuf[o + 10] = host.anchors.age[a]! / Math.max(1, host.anchors.ttl[a]!);
    bBuf[o + 11] = a;
    bBuf[o + 12] = 0;
    bBuf[o + 13] = 0;
    bBuf[o + 14] = 0;
    bBuf[o + 15] = 0;
    bc++;
  }
  if (out.collectLineFrac > 0 && bc < out.beams.capacity) {
    const pocY = out.arenaHeight * out.collectLineFrac;
    const nearPoc = host.playerY <= pocY + 90;
    const o = bc * BEAM_STRIDE;
    bBuf[o] = BEAM_TELEGRAPH;
    bBuf[o + 1] = 24;
    bBuf[o + 2] = pocY;
    bBuf[o + 3] = ARENA_WIDTH - 24;
    bBuf[o + 4] = pocY;
    bBuf[o + 5] = nearPoc ? 2.4 : 1.5;
    bBuf[o + 6] = 0;
    bBuf[o + 7] = nearPoc ? 0xfef08a : 0xbae6fd;
    bBuf[o + 8] = nearPoc ? 0xfacc15 : 0x38bdf8;
    bBuf[o + 9] = nearPoc ? 0.55 : 0.22;
    bBuf[o + 10] = (host.tick % 60) / 60;
    bBuf[o + 11] = 0;
    bBuf[o + 12] = 0;
    bBuf[o + 13] = 0;
    bBuf[o + 14] = 0;
    bBuf[o + 15] = 0;
    bc++;
  }

  // 4. Allied Projectiles (Player Astral Danmaku) + GPU Tapered Ribbon Trails
  let ap = 0;
  let ribbonsPacked = 0;
  const apBuf = out.alliedProjectiles.data;
  const pbMax = host.playerBullets.pool.maxRow;
  const curveMotionIdx = host.catalog.bulletMotionById.get('motion.curve') ?? -1;
  for (let r = 0; r < pbMax && ap < out.alliedProjectiles.capacity; r++) {
    if (host.playerBullets.pool.alive[r] === 0) continue;
    const vis = host.catalog.visuals[host.playerBullets.visualId[r]!]!;
    const rad = host.playerBullets.radius[r]!;
    let rim = host.playerBullets.colorHex[r]!;
    if (vis.rainbowSpeed && vis.rainbowSpeed > 0) {
      rim = shiftHexHue(rim, host.playerBullets.age[r]! * FIXED_DT * vis.rainbowSpeed);
    }
    const bx = host.playerBullets.x[r]!;
    const by = host.playerBullets.y[r]!;
    const o = ap * INSTANCE_STRIDE;
    apBuf[o] = bx;
    apBuf[o + 1] = by;
    apBuf[o + 2] = rad * vis.scaleX;
    apBuf[o + 3] = rad * vis.scaleY;
    apBuf[o + 4] = host.playerBullets.angle[r]! + (vis.spinSpeed ? host.playerBullets.age[r]! * FIXED_DT * vis.spinSpeed : 0);
    apBuf[o + 5] = vis.shape;
    apBuf[o + 6] = vis.coreColor;
    apBuf[o + 7] = rim;
    apBuf[o + 8] = 1.0;
    apBuf[o + 9] = vis.glow;
    apBuf[o + 10] = host.playerBullets.age[r]! * FIXED_DT;
    apBuf[o + 11] = 0;
    ap++;

    if (vis.trailLength && vis.trailLength > 0 && ribbonsPacked < 550 && bc < out.beams.capacity) {
      const vx = host.playerBullets.vx[r]!;
      const vy = host.playerBullets.vy[r]!;
      const spd = Math.hypot(vx, vy);
      if (spd > 65) {
        const tLen = Math.min(82, spd * vis.trailLength);
        const invSpd = tLen / spd;
        const bo = bc * BEAM_STRIDE;
        bBuf[bo] = BEAM_RIBBON;
        bBuf[bo + 1] = bx;
        bBuf[bo + 2] = by;
        bBuf[bo + 3] = bx - vx * invSpd;
        bBuf[bo + 4] = by - vy * invSpd;
        bBuf[bo + 5] = rad * (vis.trailWidth ?? 0.78);
        bBuf[bo + 6] = 0;
        bBuf[bo + 7] = vis.coreColor;
        bBuf[bo + 8] = rim;
        bBuf[bo + 9] = 0.54;
        bBuf[bo + 10] = 0;
        bBuf[bo + 11] = r;
        bBuf[bo + 12] = 0;
        bBuf[bo + 13] = 0;
        bBuf[bo + 14] = host.playerBullets.motionId[r] === curveMotionIdx ? host.playerBullets.p0[r]! : 0;
        bBuf[bo + 15] = 0;
        bc++;
        ribbonsPacked++;
      }
    }
  }
  out.beams.count = bc;
  out.alliedProjectiles.count = ap;

  // 5. Hostile Projectiles (Symmetrical Touhou Jewels + Crisp Dark Outline)
  let hp = 0;
  const hpBuf = out.hostileProjectiles.data;
  const ebMax = host.enemyBullets.pool.maxRow;
  for (let r = 0; r < ebMax && hp < out.hostileProjectiles.capacity; r++) {
    if (host.enemyBullets.pool.alive[r] === 0) continue;
    const vis = host.catalog.visuals[host.enemyBullets.visualId[r]!]!;
    const rad = host.enemyBullets.radius[r]!;
    const o = hp * INSTANCE_STRIDE;
    hpBuf[o] = host.enemyBullets.x[r]!;
    hpBuf[o + 1] = host.enemyBullets.y[r]!;
    hpBuf[o + 2] = rad * vis.scaleX;
    hpBuf[o + 3] = rad * vis.scaleY;
    hpBuf[o + 4] = host.enemyBullets.angle[r]! + (vis.spinSpeed ? host.enemyBullets.age[r]! * FIXED_DT * vis.spinSpeed : 0);
    hpBuf[o + 5] = vis.shape;
    hpBuf[o + 6] = vis.coreColor;
    hpBuf[o + 7] = host.enemyBullets.colorHex[r]! || vis.rimColor;
    hpBuf[o + 8] = 1.0;
    hpBuf[o + 9] = vis.glow;
    hpBuf[o + 10] = host.enemyBullets.age[r]! * FIXED_DT;
    hpBuf[o + 11] = 1;
    hp++;
  }
  out.hostileProjectiles.count = hp;

  // 6. Player Orbitals / Familiars (Touhou 1..4 Character-Styled Options OR Incremental Yin-Yang Orbs)
  let oc = 0;
  const oBuf = out.orbitals.data;
  if (isTouhou) {
    const ch = host.getActiveCharacter();
    const optCount = Math.min(4, host.optionCountVisible);
    const optShape =
      ch.touhou.optionFormation === 'ring' ? SHAPE_ORB :
      ch.touhou.optionFormation === 'spear' ? SHAPE_STAR5 :
      ch.touhou.optionFormation === 'twin' ? SHAPE_DIAMOND :
      ch.archetype === 'petal_cadence' ? SHAPE_PETAL :
      SHAPE_DIAMOND;
    for (let i = 0; i < optCount && oc < out.orbitals.capacity; i++) {
      const ox = host.optionPosX[i]! || host.playerX;
      const oy = host.optionPosY[i]! || host.playerY - 24;
      const rimColor = (ch.touhou.optionFormation === 'twin' && i % 2 === 1)
        ? ch.secondaryColor
        : (host.playerFocus ? ch.secondaryColor : ch.themeColor);
      // Soft rotating sigil halo under each Option satellite
      if (sg < out.groundSigils.capacity) {
        pushSigil(ox, oy, host.playerFocus ? 16 : 20, host.tick * FIXED_DT * 3.0 * (i % 2 === 0 ? 1 : -1), SHAPE_RING, 0xffffff, rimColor, 0.45, 0.9, 0, 0);
      }
      const o = oc * INSTANCE_STRIDE;
      oBuf[o] = ox;
      oBuf[o + 1] = oy;
      oBuf[o + 2] = host.playerFocus ? 11.5 : 13.0;
      oBuf[o + 3] = host.playerFocus ? 11.5 : 13.0;
      oBuf[o + 4] = host.tick * FIXED_DT * 4.2 * (i % 2 === 0 ? 1 : -1);
      oBuf[o + 5] = optShape;
      oBuf[o + 6] = 0xffffff;
      oBuf[o + 7] = rimColor;
      oBuf[o + 8] = 0.98;
      oBuf[o + 9] = 1.45;
      oBuf[o + 10] = host.tick * FIXED_DT;
      oBuf[o + 11] = 0;
      oc++;
    }
    out.groundSigils.count = sg;
  } else {
    for (let i = 0; i < host.catalog.weapons.length; i++) {
      const st = host.weaponStates[i]!;
      if (!st.owned || !st.enabled) continue;
      const def = host.catalog.weapons[i]!;
      if (def.branches[0]?.attackKind === 'orbital_ring') {
        const cfg = host.resolveMergedOrbitalConfig(def.branches, st.branchMask);
        if (!cfg) continue;
        const visIdx = host.catalog.visualById.get(cfg.visualId) ?? 0;
        const vis = host.catalog.visuals[visIdx]!;
        const n = Math.min(cfg.maxOrbs, cfg.baseOrbs + Math.floor((st.level - 1) / 3));
        const rad = cfg.orbitRadius + Math.sin(host.tick * 0.045) * cfg.breatheAmp;
        const baseTheta = host.tick * FIXED_DT * cfg.orbitSpeed;
        for (let k = 0; k < n && oc < out.orbitals.capacity; k++) {
          const theta = baseTheta + (k / n) * Math.PI * 2;
          const o = oc * INSTANCE_STRIDE;
          oBuf[o] = host.playerX + Math.cos(theta) * rad;
          oBuf[o + 1] = host.playerY + Math.sin(theta) * rad;
          oBuf[o + 2] = 16 * vis.scaleX;
          oBuf[o + 3] = 16 * vis.scaleY;
          oBuf[o + 4] = -theta * 2;
          oBuf[o + 5] = vis.shape;
          oBuf[o + 6] = vis.coreColor;
          oBuf[o + 7] = vis.rimColor;
          oBuf[o + 8] = 0.96;
          oBuf[o + 9] = vis.glow;
          oBuf[o + 10] = host.tick * FIXED_DT;
          oBuf[o + 11] = 0;
          oc++;
        }
      }
    }
  }
  out.orbitals.count = oc;

  // 6.5 Pack Shared Pickups (Red P / Blue Point / Life & Bomb Pieces / GP & Purify Orbs)
  packPickupsToSnapshot(host.pickups, out.pickups, out.timeSec);

  // 7. Drain bounded cue events
  out.cues.length = 0;
  host.cues.drain(out.cues);
}
