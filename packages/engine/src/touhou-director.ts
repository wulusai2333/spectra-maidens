import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_COLUMN,
  BEAM_FRACTAL_ARC,
  BEAM_PULSE_RING,
  BEAM_REFRACT,
  bigAdd,
  bigFromNumber,
  bigMulScalar,
  bigRatio01,
  BoundedRing,
  RngBank,
  type BigNum,
  type CueEvent,
} from '@danmaku/core';
import {
  PICKUP_BOMB_PIECE,
  PICKUP_GP_ORB,
  PICKUP_LIFE_PIECE,
  PICKUP_POINT,
  PICKUP_POWER_BIG,
  PICKUP_POWER_SMALL,
  PICKUP_PURIFY_ORB,
  stepPickups,
  type PickupKind,
  type PickupTable,
} from './pickups';
import { computePrestigeModifiers, type PrestigeState } from './prestige';
import type { CompiledCatalog } from './registries';
import { BEAM_FLAG_HOSTILE_LETHAL, type BulletTable, type EnemyTable } from './tables';
import {
  getTouhouStageScript,
  MAIN_TOUHOU_STAGE_COUNT,
  rosterSpriteSlot,
  STANDARD_CHARACTER_PROFILE,
  TOUHOU_DIFFICULTIES,
  TOUHOU_MAX_BOMBS,
  TOUHOU_MAX_SPARE_LIVES,
  TOUHOU_PIECES_PER_BOMB,
  TOUHOU_PIECES_PER_EXTEND,
  TOUHOU_RESPAWN_FLY_TICKS,
  TOUHOU_RESPAWN_INVULN_TICKS,
  TOUHOU_SCORE_EXTENDS,
  type BossPhaseDef,
  type BossStageScript,
  type TouhouRuntimeState,
} from './touhou-mode';
import type { CharacterCombatDef, GameMode } from './types';

const touhouHpScratch: BigNum = { m: 0, e: 0 };

interface TouhouBulletIds {
  readonly orb: number;
  readonly sq: number;
  readonly curve: number;
  readonly lance: number;
  readonly kunai: number;
  readonly star: number;
  readonly rosette: number;
  readonly petal: number;
  readonly bounceOrb: number;
  readonly bounceKunai: number;
  readonly pauseAim: number;
  readonly pauseTurn: number;
  readonly curvePetal: number;
}

const touhouBulletIdCache = new WeakMap<CompiledCatalog, TouhouBulletIds>();

function getTouhouBulletIds(catalog: CompiledCatalog): TouhouBulletIds {
  let cached = touhouBulletIdCache.get(catalog);
  if (cached) return cached;
  const orb = catalog.bulletById.get('bullet.enemy_red_orb') ?? 0;
  const sq = catalog.bulletById.get('bullet.enemy_orange_sq') ?? orb;
  const curve = catalog.bulletById.get('bullet.enemy_violet_curve') ?? orb;
  const lance = catalog.bulletById.get('bullet.enemy_sniper_lance') ?? orb;
  const kunai = catalog.bulletById.get('bullet.enemy_boss_kunai') ?? sq;
  const star = catalog.bulletById.get('bullet.enemy_boss_star') ?? orb;
  const rosette = catalog.bulletById.get('bullet.enemy_boss_rosette') ?? sq;
  const petal = catalog.bulletById.get('bullet.enemy_boss_petal') ?? curve;
  cached = {
    orb,
    sq,
    curve,
    lance,
    kunai,
    star,
    rosette,
    petal,
    bounceOrb: catalog.bulletById.get('bullet.enemy_boss_bounce_orb') ?? star,
    bounceKunai: catalog.bulletById.get('bullet.enemy_boss_bounce_kunai') ?? kunai,
    pauseAim: catalog.bulletById.get('bullet.enemy_boss_pause_reaim') ?? kunai,
    pauseTurn: catalog.bulletById.get('bullet.enemy_boss_pause_turn') ?? rosette,
    curvePetal: catalog.bulletById.get('bullet.enemy_boss_curve_petal') ?? petal,
  };
  touhouBulletIdCache.set(catalog, cached);
  return cached;
}

function emitTouhouRing(host: TouhouDirectorHost, bIdx: number, x: number, y: number, n: number, rot: number, spd: number, col: number): void {
  for (let i = 0; i < n; i++) {
    host.spawnEnemyBullet(bIdx, x, y, rot + (i / n) * Math.PI * 2, spd, true, col);
  }
}

function emitTouhouFan(host: TouhouDirectorHost, bIdx: number, x: number, y: number, centerAng: number, n: number, stepRad: number, spd: number, col: number): void {
  for (let i = 0; i < n; i++) {
    const off = (i - (n - 1) * 0.5) * stepRad;
    host.spawnEnemyBullet(bIdx, x, y, centerAng + off, spd, true, col);
  }
}

export interface TouhouDirectorHost {
  readonly catalog: CompiledCatalog;
  readonly rng: RngBank;
  readonly enemies: EnemyTable;
  readonly enemyBullets: BulletTable;
  readonly pickups: PickupTable;
  readonly cues: BoundedRing<CueEvent>;
  readonly mode: GameMode;
  readonly paused: boolean;
  readonly tick: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerFocus: boolean;
  readonly gp: BigNum;
  readonly tmpA: BigNum;
  readonly prestige: PrestigeState;
  readonly touhou: TouhouRuntimeState;
  readonly optionPosX: Float32Array;
  readonly optionPosY: Float32Array;
  optionCountVisible: number;
  purifyMagnetTicks: number;
  ceasefireTicks: number;
  hitWarnCount: number;
  invulnTicks: number;
  overdriveTicks: number;
  screenShake: number;
  edgeFlashColor: number;
  edgeFlashAlpha: number;
  touhouShotCd: number;
  activeBossRow: number;
  spellBannerText: string;
  spellBannerTicks: number;
  getActiveCharacter(): CharacterCombatDef;
  isTouhouRulesActive(): boolean;
  clearHostileBullets(cx: number, cy: number, radius: number, allowYoungBoss?: boolean): number;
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
  advanceTouhouDialogue(): void;
}

export function stepSharedPickupsForWorld(host: TouhouDirectorHost): void {
  const isTouhou = host.isTouhouRulesActive();
  const respawnBlocked = isTouhou && host.touhou.respawnFlyTicks > 0;
  const collectLineY = ARENA_HEIGHT * 0.25;
  const pMods = computePrestigeModifiers(host.prestige);
  stepPickups(host.pickups, {
    playerX: respawnBlocked ? -9999 : host.playerX,
    playerY: respawnBlocked ? -9999 : host.playerY,
    focus: respawnBlocked ? false : host.playerFocus,
    collectLineY: respawnBlocked ? -1 : collectLineY,
    globalMagnetActive: !respawnBlocked && ((!isTouhou && host.purifyMagnetTicks > 0) || (isTouhou && host.touhou.power >= 4.0 && host.playerY <= collectLineY + 60)),
    bottomAutoMagnet: !isTouhou,
    closeMagnetRadius: isTouhou ? 95 : 145,
    onCollect: (kind, valM, valE, magnetMode, pickupY) => {
      if (isTouhou) {
        onCollectTouhouPickupForWorld(host, kind, valM, magnetMode, pickupY);
      } else {
        const ch = host.getActiveCharacter();
        const passivePocBonus = ch.incremental.passiveKind === 'poc_bonus' ? 0.25 : 0;
        onCollectIncrementalPickupForWorld(host, kind, valM, valE, magnetMode, pMods.pocCollectMult + passivePocBonus);
      }
    },
  });
}

export function onCollectIncrementalPickupForWorld(
  host: TouhouDirectorHost,
  kind: PickupKind,
  valM: number,
  valE: number,
  magnetMode: number,
  pocMult: number,
): void {
  if (kind === PICKUP_GP_ORB) {
    const mul = magnetMode >= 2 ? pocMult : 1.0;
    bigMulScalar(valM, valE, mul, host.tmpA);
    bigAdd(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e, host.gp);
    host.cues.push({ kind: 'sfx.pickup_collect', x: host.playerX, y: host.playerY, radius: 0, color: 0xfacc15, intensity: magnetMode >= 2 ? 0.85 : 0.45, priority: 2, pitchScale: magnetMode >= 2 ? 1.25 : 0.95 });
    if (magnetMode >= 2 && host.tick % 12 === 0) {
      host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 36, radius: 0, color: 0xfef08a, intensity: 0.95, priority: 2, label: `MAX ×${pocMult.toFixed(2)}` });
    }
  } else if (kind === PICKUP_PURIFY_ORB) {
    host.purifyMagnetTicks = Math.max(host.purifyMagnetTicks, 360);
    if (host.ceasefireTicks > 0) {
      host.ceasefireTicks = 0;
      host.hitWarnCount = 0;
    } else if (host.hitWarnCount > 0) {
      host.hitWarnCount--;
    }
    host.cues.push({ kind: 'sfx.upgrade_chime', x: host.playerX, y: host.playerY, radius: 0, color: 0x22d3ee, intensity: 0.95, priority: 1 });
    host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 44, radius: 0, color: 0x67e8f9, intensity: 1.15, priority: 0, label: '✦ 星尘净化 & 全屏磁力 6s!' });
  }
}

export function onCollectTouhouPickupForWorld(
  host: TouhouDirectorHost,
  kind: PickupKind,
  val: number,
  magnetMode: number,
  pickupY: number,
): void {
  const th = host.touhou;
  if (kind === PICKUP_POWER_SMALL || kind === PICKUP_POWER_BIG) {
    const add = kind === PICKUP_POWER_BIG ? 0.5 : (val > 0 ? val : 0.05);
    const prevTier = Math.floor(th.power);
    if (th.power >= 4.0) {
      grantTouhouScoreForWorld(host, kind === PICKUP_POWER_BIG ? 10_000 : 2_000);
    } else {
      th.power = Math.min(4.0, Math.round((th.power + add) * 100) / 100);
      if (Math.floor(th.power) > prevTier) {
        host.cues.push({ kind: 'sfx.upgrade_chime', x: host.playerX, y: host.playerY, radius: 0, color: 0xfef08a, intensity: 1.1, priority: 0 });
        host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 46, radius: 0, color: 0xfef08a, intensity: 1.2, priority: 0, label: th.power >= 4.0 ? '✦ FULL POWER!' : `POWER UP! ${Math.floor(th.power)}.00` });
      }
    }
    host.cues.push({ kind: 'sfx.pickup_collect', x: host.playerX, y: host.playerY, radius: 0, color: 0xef4444, intensity: 0.75, priority: 2, pitchScale: 1.05 });
  } else if (kind === PICKUP_POINT) {
    const heightRatio = magnetMode >= 2 ? 1.0 : Math.max(0.25, 1.0 - pickupY / ARENA_HEIGHT);
    const pts = Math.round(10_000 * heightRatio);
    grantTouhouScoreForWorld(host, pts);
    host.cues.push({ kind: 'sfx.pickup_collect', x: host.playerX, y: host.playerY, radius: 0, color: 0x38bdf8, intensity: 0.65, priority: 2, pitchScale: magnetMode >= 2 ? 1.3 : 1.0 });
  } else if (kind === PICKUP_LIFE_PIECE) {
    th.lifePieces++;
    if (th.lifePieces >= TOUHOU_PIECES_PER_EXTEND) {
      th.lifePieces = 0;
      if (th.lives - 1 < TOUHOU_MAX_SPARE_LIVES) {
        th.lives++;
        host.cues.push({ kind: 'sfx.extend_fanfare', x: host.playerX, y: host.playerY, radius: 0, color: 0xf472b6, intensity: 1.2, priority: 0 });
        host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 54, radius: 0, color: 0xf9a8d4, intensity: 1.35, priority: 0, label: '★ EXTEND! +1 残机' });
      } else {
        onCollectTouhouPickupForWorld(host, PICKUP_BOMB_PIECE, 1, 2, pickupY);
      }
    } else {
      host.cues.push({ kind: 'sfx.upgrade_chime', x: host.playerX, y: host.playerY, radius: 0, color: 0xf472b6, intensity: 0.9, priority: 1 });
      host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 40, radius: 0, color: 0xf9a8d4, intensity: 1.05, priority: 1, label: `残机碎片 ${th.lifePieces}/${TOUHOU_PIECES_PER_EXTEND}` });
    }
  } else if (kind === PICKUP_BOMB_PIECE) {
    th.bombPieces++;
    if (th.bombPieces >= TOUHOU_PIECES_PER_BOMB) {
      th.bombPieces = 0;
      if (th.bombs < TOUHOU_MAX_BOMBS) {
        th.bombs++;
        host.cues.push({ kind: 'sfx.upgrade_chime', x: host.playerX, y: host.playerY, radius: 0, color: 0x34d399, intensity: 1.15, priority: 0 });
        host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 48, radius: 0, color: 0x6ee7b7, intensity: 1.2, priority: 0, label: '✦ BOMB +1!' });
      } else {
        grantTouhouScoreForWorld(host, 50_000);
      }
    } else {
      host.cues.push({ kind: 'sfx.pickup_collect', x: host.playerX, y: host.playerY, radius: 0, color: 0x34d399, intensity: 0.85, priority: 1, pitchScale: 1.2 });
      host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 40, radius: 0, color: 0x6ee7b7, intensity: 1.0, priority: 1, label: `灵击碎片 ${th.bombPieces}/${TOUHOU_PIECES_PER_BOMB}` });
    }
  }
}

export function grantTouhouScoreForWorld(host: TouhouDirectorHost, basePts: number): void {
  const cfg = TOUHOU_DIFFICULTIES[host.touhou.difficulty];
  const stage = getTouhouStageScript(host.touhou.stageIndex);
  const extraMul = stage.isExtra ? 1.5 : 1.0;
  host.touhou.score += Math.round(basePts * cfg.scoreMul * extraMul);
  while (
    host.touhou.scoreExtendIdx < TOUHOU_SCORE_EXTENDS.length &&
    host.touhou.score >= TOUHOU_SCORE_EXTENDS[host.touhou.scoreExtendIdx]!
  ) {
    host.touhou.scoreExtendIdx++;
    if (host.touhou.lives - 1 < TOUHOU_MAX_SPARE_LIVES) {
      host.touhou.lives++;
      host.cues.push({ kind: 'sfx.extend_fanfare', x: host.playerX, y: host.playerY, radius: 0, color: 0xf472b6, intensity: 1.2, priority: 0 });
      host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 62, radius: 0, color: 0xfef08a, intensity: 1.35, priority: 0, label: '★ 分数奖残 EXTEND!' });
    }
  }
}

export function convertHostileBulletsToPointsForWorld(
  host: TouhouDirectorHost,
  cx: number,
  cy: number,
  radius: number,
): number {
  const r2 = radius * radius;
  const maxRow = host.enemyBullets.pool.maxRow;
  let count = 0;
  for (let r = 0; r < maxRow; r++) {
    if (host.enemyBullets.pool.alive[r] === 0) continue;
    const bx = host.enemyBullets.x[r]!;
    const by = host.enemyBullets.y[r]!;
    if ((bx - cx) * (bx - cx) + (by - cy) * (by - cy) <= r2) {
      host.enemyBullets.pool.freeRow(r);
      if (count < 56 && (count & 1) === 0) {
        const pRow = host.pickups.spawn(PICKUP_POINT, bx, by, 0, -60, 1, 0);
        if (pRow >= 0) host.pickups.magnetMode[pRow] = 2;
      }
      count++;
    }
  }
  // Also purge active lethal warning lasers cleanly during Bomb / Phase Clear!
  host.clearHostileBullets(cx, cy, radius, true);
  return count;
}

export function triggerTouhouBombForWorld(host: TouhouDirectorHost): boolean {
  const th = host.touhou;
  if (host.paused || th.bombs <= 0 || th.bombActiveTicks > 0 || th.respawnFlyTicks > 0) return false;
  if (
    th.stagePhase === 'dialogue' ||
    th.stagePhase === 'game_over' ||
    th.stagePhase === 'victory' ||
    th.stagePhase === 'stage_clear'
  ) {
    return false;
  }
  const ch = host.getActiveCharacter();
  const diff = TOUHOU_DIFFICULTIES[th.difficulty];
  const bombColor = ch.touhou.bombColorHex || STANDARD_CHARACTER_PROFILE.bombColorHex;
  const bombName = ch.touhou.bombName || STANDARD_CHARACTER_PROFILE.bombName;
  const bombStyle = ch.touhou.bombStyle;
  const wasDeathbomb = th.deathbombTicks > 0;
  th.deathbombTicks = 0;
  th.bombs--;
  th.bombActiveTicks = 155;
  th.spellMissedOrBombed = true;
  th.lastBombCutinTick = host.tick;
  th.lastBombCutinName = wasDeathbomb ? `决死 · ${bombName}` : bombName;
  th.lastBombCutinColor = bombColor;
  host.invulnTicks = Math.max(host.invulnTicks, 155);
  host.overdriveTicks = 155;
  host.screenShake = Math.max(host.screenShake, 13);
  host.edgeFlashColor = bombColor;
  host.edgeFlashAlpha = 0.38;

  convertHostileBulletsToPointsForWorld(host, host.playerX, host.playerY, 1600);
  const vfxRng = host.rng.stream('vfx');
  // Signature Bomb Visual Spectacle per Character Style!
  host.spawnBeamRow(BEAM_PULSE_RING, host.playerX, host.playerY, host.playerX, host.playerY, 14, 760, 0xffffff, bombColor, 0, 22, 28, vfxRng.nextU32(), 0, 0, 1);
  if (bombStyle === 'prism_beam') {
    host.spawnBeamRow(BEAM_COLUMN, host.playerX, host.playerY - 12, host.playerX, 0, 42, 72, 0xffffff, bombColor, 3, 34, 24, vfxRng.nextU32(), 0, 0, 1);
    host.spawnBeamRow(BEAM_REFRACT, host.playerX - 105, host.playerY, host.playerX - 220, 0, 14, 28, 0xffffff, ch.secondaryColor, 2, 30, 22, vfxRng.nextU32(), 1, 0, 1);
    host.spawnBeamRow(BEAM_REFRACT, host.playerX + 105, host.playerY, host.playerX + 220, 0, 14, 28, 0xffffff, ch.secondaryColor, 2, 30, 22, vfxRng.nextU32(), 1, 0, 1);
  } else if (bombStyle === 'thunder_cross') {
    host.spawnBeamRow(BEAM_FRACTAL_ARC, host.playerX, host.playerY, host.playerX, 30, 18, 30, 0xffffff, bombColor, 0, 28, 22, vfxRng.nextU32(), 0, 42, 1);
    host.spawnBeamRow(BEAM_FRACTAL_ARC, 30, host.playerY - 210, ARENA_WIDTH - 30, host.playerY - 210, 16, 28, 0xffffff, ch.secondaryColor, 0, 28, 22, vfxRng.nextU32(), 0, 38, 1);
    host.spawnBeamRow(BEAM_FRACTAL_ARC, 90, 90, ARENA_WIDTH - 90, host.playerY, 12, 20, 0xffffff, bombColor, 2, 24, 18, vfxRng.nextU32(), 1, 32, 1);
    host.spawnBeamRow(BEAM_FRACTAL_ARC, ARENA_WIDTH - 90, 90, 90, host.playerY, 12, 20, 0xffffff, bombColor, 2, 24, 18, vfxRng.nextU32(), 1, 32, 1);
  } else if (bombStyle === 'chrono_nova') {
    host.spawnBeamRow(BEAM_PULSE_RING, host.playerX, host.playerY, host.playerX, host.playerY, 12, 520, 0xffffff, ch.secondaryColor, 4, 26, 26, vfxRng.nextU32(), 1, 0, 1);
    host.spawnBeamRow(BEAM_PULSE_RING, host.playerX, host.playerY, host.playerX, host.playerY, 8, 310, 0xe0f2fe, bombColor, 10, 24, 22, vfxRng.nextU32(), 1, 0, 1);
  } else if (bombStyle === 'aegis_wave') {
    host.spawnBeamRow(BEAM_PULSE_RING, host.playerX, host.playerY, host.playerX, host.playerY, 12, 540, 0xffffff, ch.secondaryColor, 3, 24, 24, vfxRng.nextU32(), 1, 0, 1);
    host.spawnBeamRow(BEAM_REFRACT, 120, host.playerY - 120, ARENA_WIDTH - 120, host.playerY - 120, 10, 20, 0xffffff, bombColor, 2, 24, 20, vfxRng.nextU32(), 1, 0, 1);
  } else if (bombStyle === 'petal_vortex' || bombStyle === 'star_burst') {
    const burstBullet = host.catalog.bulletById.get(bombStyle === 'petal_vortex' ? 'bullet.sakura_mini' : 'bullet.aegis_counter_star') ?? 0;
    const count = 20;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      host.spawnPlayerBullet(burstBullet, host.playerX, host.playerY, ang, 540, 32, 0, 0, 0, 0, 0, 0, i % 2 === 0 ? bombColor : ch.secondaryColor);
    }
  }

  host.cues.push({ kind: 'sfx.overdrive_burst', x: host.playerX, y: host.playerY, radius: 740, color: bombColor, intensity: 1.2, priority: 0 });
  host.cues.push({
    kind: 'vfx.float_text',
    x: host.playerX,
    y: host.playerY - 64,
    radius: 0,
    color: 0xe0f2fe,
    intensity: 1.35,
    priority: 0,
    label: wasDeathbomb ? '✦ 决死灵击 DEATHBOMB!' : `✦ ${bombName}`,
  });

  const eMax = host.enemies.pool.maxRow;
  for (let er = 0; er < eMax; er++) {
    if (host.enemies.pool.alive[er] === 0) continue;
    const isBossOrMid = host.enemies.isBoss[er] !== 0 || er === th.midbossRow;
    const bombDmg = isBossOrMid ? diff.bombBossDmgCap : 2800;
    host.damageEnemy(er, bombDmg, 0, 0);
    if (bombStyle === 'thunder_cross') {
      host.spawnBeamRow(BEAM_FRACTAL_ARC, host.playerX, host.playerY, host.enemies.x[er]!, host.enemies.y[er]!, 9, 14, 0xffffff, bombColor, 0, 14, 14, vfxRng.nextU32(), 1, 26, 1);
    }
  }
  return true;
}

export function executeTouhouMissForWorld(host: TouhouDirectorHost): void {
  const th = host.touhou;
  th.spellMissedOrBombed = true;
  th.lives = Math.max(0, th.lives - 1);
  host.screenShake = Math.max(host.screenShake, 14);
  host.edgeFlashColor = 0xff2e63;
  host.edgeFlashAlpha = 0.42;

  host.clearHostileBullets(host.playerX, host.playerY, 1600, true);
  host.spawnBeamRow(BEAM_PULSE_RING, host.playerX, host.playerY, host.playerX, host.playerY, 12, 480, 0xffffff, 0xff2e63, 0, 14, 20, host.rng.stream('vfx').nextU32(), 0, 0, 1);
  host.cues.push({ kind: 'sfx.miss_burst', x: host.playerX, y: host.playerY, radius: 480, color: 0xff2e63, intensity: 1.2, priority: 0 });
  host.cues.push({ kind: 'vfx.float_text', x: host.playerX, y: host.playerY - 48, radius: 0, color: 0xff6b8b, intensity: 1.3, priority: 0, label: '✕ 被弹 MISS!' });

  const prevP = th.power;
  th.power = Math.max(1.0, Math.round((th.power - 0.5) * 100) / 100);
  if (prevP > 1.0) {
    const rng = host.rng.stream('drop');
    host.pickups.spawn(PICKUP_POWER_BIG, host.playerX, Math.max(140, host.playerY - 85), rng.range(-90, 90), -220, 0.5, 0);
    for (let k = 0; k < 4; k++) {
      host.pickups.spawn(PICKUP_POWER_SMALL, host.playerX + rng.range(-64, 64), Math.max(140, host.playerY - 68), rng.range(-150, 150), rng.range(-250, -170), 0.05, 0);
    }
  }

  th.bombs = Math.max(th.bombs, 3);

  if (th.lives <= 0) {
    if (host.mode === 'sandbox') {
      th.lives = 5;
      th.respawnFlyTicks = TOUHOU_RESPAWN_FLY_TICKS;
      host.invulnTicks = TOUHOU_RESPAWN_FLY_TICKS + TOUHOU_RESPAWN_INVULN_TICKS;
    } else {
      th.preGameOverPhase = th.stagePhase;
      th.stagePhase = 'game_over';
    }
    return;
  }

  th.respawnFlyTicks = TOUHOU_RESPAWN_FLY_TICKS;
  host.invulnTicks = TOUHOU_RESPAWN_FLY_TICKS + TOUHOU_RESPAWN_INVULN_TICKS;
}

/** Smoothly updates the 1–4 visible Touhou Option satellite positions per character formation & high/low speed! */
export function stepTouhouOptionsForWorld(host: TouhouDirectorHost): void {
  const powerTier = Math.max(1, Math.min(4, Math.floor(host.touhou.power)));
  host.optionCountVisible = host.touhou.respawnFlyTicks > 0 ? 0 : powerTier;
  const ch = host.getActiveCharacter();
  const formation = ch.touhou.optionFormation;
  const focus = host.playerFocus;
  const px = host.playerX;
  const py = host.playerY;
  const t = host.tick * 0.06;

  for (let i = 0; i < powerTier; i++) {
    const norm = powerTier === 1 ? 0 : (i / (powerTier - 1)) * 2 - 1;
    let tx = px;
    let ty = py;

    if (formation === 'ring') {
      const r = focus ? 30 : 62;
      const ang = t + (i / powerTier) * Math.PI * 2 - Math.PI * 0.5;
      tx = px + Math.cos(ang) * r;
      ty = py + Math.sin(ang) * (focus ? r * 0.72 : r);
    } else if (formation === 'forward') {
      tx = px + norm * (focus ? 24 : 58);
      ty = py + (focus ? -42 - (1 - Math.abs(norm)) * 12 : -28 + Math.abs(norm) * 16);
    } else if (formation === 'column') {
      tx = px + norm * (focus ? 18 : 48);
      ty = py + (focus ? -32 : -6 + Math.abs(norm) * 14);
    } else if (formation === 'spear') {
      tx = px + norm * (focus ? 20 : 62);
      ty = py + (focus ? -48 + Math.abs(norm) * 18 : -16 + Math.abs(norm) * 24);
    } else if (formation === 'twin') {
      const bob = Math.sin(t * 1.4 + i * Math.PI) * (focus ? 3 : 7);
      tx = px + norm * (focus ? 26 : 68);
      ty = py + (focus ? -30 : 4) + bob;
    } else {
      tx = px + norm * (focus ? 26 : 64);
      ty = py + (focus ? -28 : 8 + Math.abs(norm) * 14);
    }

    if (host.optionPosX[i] === 0 && host.optionPosY[i] === 0) {
      host.optionPosX[i] = tx;
      host.optionPosY[i] = ty;
    } else {
      host.optionPosX[i] = host.optionPosX[i]! + (tx - host.optionPosX[i]!) * 0.28;
      host.optionPosY[i] = host.optionPosY[i]! + (ty - host.optionPosY[i]!) * 0.28;
    }
  }
}

export function stepTouhouPlayerFireForWorld(host: TouhouDirectorHost): void {
  stepTouhouOptionsForWorld(host);
  if (host.touhouShotCd > 0) {
    host.touhouShotCd--;
    return;
  }
  const ch = host.getActiveCharacter();
  const thDef = ch.touhou;
  host.touhouShotCd = Math.max(4, thDef.shotIntervalTicks);
  const powerTier = Math.max(1, Math.min(4, Math.floor(host.touhou.power)));
  const focus = host.playerFocus;
  const mainIdx = host.catalog.bulletById.get(thDef.mainBulletId) ?? host.catalog.bulletById.get('bullet.pulse_rice') ?? 0;
  const optHighIdx = host.catalog.bulletById.get(thDef.optionBulletId) ?? mainIdx;
  const optFocusIdx = host.catalog.bulletById.get(thDef.focusOptionBulletId) ?? mainIdx;
  const px = host.playerX;
  const py = host.playerY - 20;

  const mainDmg = thDef.mainDmgBase + powerTier * thDef.mainDmgPerTier;
  const mainOffsets = powerTier >= 3 ? [-16, 0, 16] : [-11, 11];
  for (const ox of mainOffsets) {
    host.spawnPlayerBullet(mainIdx, px + ox, py, -Math.PI * 0.5, 1180, mainDmg, 0, 0, 0, 0, 0, 0, ch.themeColor);
  }

  const optDmg = focus ? thDef.optDmgFocus : thDef.optDmgHigh;
  const spread = focus ? thDef.lowSpeedSpreadRad : thDef.highSpeedSpreadRad;
  for (let i = 0; i < powerTier; i++) {
    const norm = powerTier === 1 ? 0 : (i / (powerTier - 1)) * 2 - 1;
    const ox = host.optionPosX[i]!;
    const oy = host.optionPosY[i]!;
    const ang = -Math.PI * 0.5 + norm * spread * 0.5;
    const bColor = thDef.optionFormation === 'twin' && i % 2 === 1 ? ch.secondaryColor : ch.themeColor;
    host.spawnPlayerBullet(
      focus ? optFocusIdx : optHighIdx,
      ox,
      oy,
      ang,
      focus ? 1240 : 980,
      optDmg,
      0,
      0,
      0,
      0,
      0,
      0,
      bColor,
    );
  }
}

export function stepTouhouStageDirectorForWorld(host: TouhouDirectorHost): void {
  const th = host.touhou;
  const stage = getTouhouStageScript(th.stageIndex);
  th.stagePhaseTicks++;

  if (th.stagePhase === 'stage_intro') {
    if (th.stagePhaseTicks >= 120) {
      th.stagePhase = 'wave_early';
      th.stagePhaseTicks = 0;
      th.waveSpawnCd = 20;
      th.waveIndex = 0;
    }
    return;
  }

  if (th.stagePhase === 'wave_early' || th.stagePhase === 'wave_late') {
    const phaseDur = stage.isExtra ? 720 : 620;
    if (th.waveSpawnCd > 0) {
      th.waveSpawnCd--;
    } else if (th.stagePhaseTicks < phaseDur - 90) {
      spawnTouhouWaveForWorld(host, stage, th.waveIndex++);
      const diff = TOUHOU_DIFFICULTIES[th.difficulty];
      const baseCd = stage.isExtra ? 64 : Math.max(66, 118 - stage.stageNumber * 7);
      th.waveSpawnCd = Math.max(46, Math.round(baseCd / Math.sqrt(diff.fireRateMul)));
    }
    if (th.stagePhaseTicks >= phaseDur && host.enemies.pool.count === 0) {
      if (th.stagePhase === 'wave_early') {
        spawnTouhouMidbossForWorld(host, stage);
        th.stagePhase = 'midboss';
        th.stagePhaseTicks = 0;
      } else {
        th.stagePhase = 'dialogue';
        th.stagePhaseTicks = 0;
        th.dialogueLineIdx = 0;
        host.clearHostileBullets(ARENA_WIDTH * 0.5, ARENA_HEIGHT * 0.5, 1600, true);
      }
    }
    return;
  }

  if (th.stagePhase === 'midboss') {
    // Extra Stage Midboss (降智龙) has 3 full Spell Cards with independent timers!
    if (stage.midboss.extraPhases && stage.midboss.extraPhases.length > 0 && th.midbossRow >= 0 && host.enemies.pool.alive[th.midbossRow] === 1) {
      if (th.bossPhaseTimerTicks > 0) {
        th.bossPhaseTimerTicks--;
        if (th.bossPhaseTimerTicks > 0 && th.bossPhaseTimerTicks <= 600 && th.bossPhaseTimerTicks % 60 === 0) {
          host.cues.push({
            kind: 'sfx.countdown_tick',
            x: ARENA_WIDTH * 0.5,
            y: 120,
            radius: 0,
            color: 0xfef08a,
            intensity: th.bossPhaseTimerTicks <= 180 ? 1.1 : 0.8,
            priority: 1,
            pitchScale: th.bossPhaseTimerTicks <= 180 ? 1.25 : 1.0,
          });
        }
        if (th.bossPhaseTimerTicks === 0) {
          onTouhouBossPhaseClearedForWorld(host, true);
        }
      }
      return;
    }

    if (th.midbossRow < 0 || host.enemies.pool.alive[th.midbossRow] === 0 || th.stagePhaseTicks > 1800) {
      if (th.midbossRow >= 0 && host.enemies.pool.alive[th.midbossRow] === 1) {
        host.enemies.pool.freeRow(th.midbossRow);
      }
      th.midbossRow = -1;
      host.activeBossRow = -1;
      th.stagePhase = 'wave_late';
      th.stagePhaseTicks = 0;
      th.waveSpawnCd = 45;
    }
    return;
  }

  if (th.stagePhase === 'dialogue') {
    // Strictly waits for player confirmation (click / Z / Enter / Space); simulation is paused in World.step!
    return;
  }

  if (th.stagePhase === 'boss') {
    if (host.activeBossRow < 0 || host.enemies.pool.alive[host.activeBossRow] === 0) {
      return;
    }
    const phaseDef = getActiveTouhouPhaseDef(host);
    if (!phaseDef) return;
    if (th.bossPhaseTimerTicks > 0) {
      th.bossPhaseTimerTicks--;
      if (th.bossPhaseTimerTicks > 0 && th.bossPhaseTimerTicks <= 600 && th.bossPhaseTimerTicks % 60 === 0) {
        host.cues.push({
          kind: 'sfx.countdown_tick',
          x: ARENA_WIDTH * 0.5,
          y: 120,
          radius: 0,
          color: 0xfef08a,
          intensity: th.bossPhaseTimerTicks <= 180 ? 1.1 : 0.8,
          priority: 1,
          pitchScale: th.bossPhaseTimerTicks <= 180 ? 1.25 : 1.0,
        });
      }
      if (th.bossPhaseTimerTicks === 0) {
        onTouhouBossPhaseClearedForWorld(host, true);
      }
    }
    return;
  }

  if (th.stagePhase === 'stage_clear') {
    if (th.stagePhaseTicks >= 360) {
      proceedNextTouhouStageForWorld(host);
    }
  }
}

export function getActiveTouhouPhaseDef(host: Pick<TouhouDirectorHost, 'touhou'>): BossPhaseDef | undefined {
  const th = host.touhou;
  const stage = getTouhouStageScript(th.stageIndex);
  if (th.practiceIsMidboss && stage.midboss.extraPhases) {
    return stage.midboss.extraPhases[th.bossPhaseIndex];
  }
  if (th.stagePhase === 'midboss' && stage.midboss.extraPhases) {
    return stage.midboss.extraPhases[th.midbossPhaseIndex];
  }
  return stage.phases[th.bossPhaseIndex];
}

function spawnTouhouWaveForWorld(host: TouhouDirectorHost, stage: BossStageScript, waveIdx: number): void {
  const diff = TOUHOU_DIFFICULTIES[host.touhou.difficulty];
  const stageNum = stage.stageNumber;
  const hpBase = Math.round((130 + stageNum * 65) * (stage.isExtra ? 1.45 : 0.85 + diff.tierLevel * 0.15));
  const poolIds = ['enemy.v_swarmer', 'enemy.zigzag_prism', 'enemy.flank_ranger', 'enemy.orbital_warden', 'enemy.rail_sniper'];
  const eId = poolIds[(waveIdx + stageNum) % poolIds.length]!;
  const defIdx = host.catalog.enemyById.get(eId) ?? 0;
  const count = Math.min(9, 4 + Math.min(3, Math.floor(stageNum / 2)) + (diff.tierLevel >= 2 ? 1 : 0) + (stage.isExtra ? 1 : 0));
  const leftSide = (waveIdx & 1) === 0;
  const mobChars = stage.mobCharacterIds.length > 0 ? stage.mobCharacterIds : ['doubao'];

  for (let i = 0; i < count; i++) {
    const sx = leftSide ? 95 + i * Math.floor(700 / Math.max(1, count - 1)) : ARENA_WIDTH - 95 - i * Math.floor(700 / Math.max(1, count - 1));
    const sy = -30 - i * 28;
    const row = host.spawnEnemyByIndex(defIdx, sx, sy, false, sx, 210 + (i % 2) * 75, 0);
    if (row >= 0) {
      const hp = hpBase * (eId === 'enemy.orbital_warden' ? 1.45 : 1.0);
      bigFromNumber(hp, touhouHpScratch);
      host.enemies.hpM[row] = touhouHpScratch.m;
      host.enemies.hpE[row] = touhouHpScratch.e;
      host.enemies.maxHpM[row] = touhouHpScratch.m;
      host.enemies.maxHpE[row] = touhouHpScratch.e;
      host.enemies.shieldM[row] = 0;
      host.enemies.maxShieldM[row] = 0;
      // Assign Q-tier faction character sprite (54-sprite ecology!)
      const charId = mobChars[(waveIdx + i) % mobChars.length]!;
      host.enemies.spriteSlot[row] = rosterSpriteSlot(charId, 'q');
    }
  }
}

function spawnTouhouMidbossForWorld(host: TouhouDirectorHost, stage: BossStageScript): void {
  const diff = TOUHOU_DIFFICULTIES[host.touhou.difficulty];
  // Extra Stage 7 Midboss (降智龙): spawns as a full 3-Spell-Card Boss actor!
  if (stage.midboss.extraPhases && stage.midboss.extraPhases.length > 0) {
    const bossDefIdx = host.catalog.enemyById.get('enemy.boss_prism_seraph') ?? 0;
    const row = host.spawnEnemyByIndex(bossDefIdx, ARENA_WIDTH * 0.5, -60, false, ARENA_WIDTH * 0.5, 235, 0);
    if (row >= 0) {
      host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.midboss.characterId, stage.midboss.tier);
      host.touhou.midbossRow = row;
      host.touhou.midbossPhaseIndex = 0;
      host.activeBossRow = row;
      applyTouhouBossPhaseDefForWorld(host, row, stage, stage.midboss.extraPhases[0]!, 0, true);
    }
    return;
  }

  const defIdx = host.catalog.enemyById.get('enemy.elite_artillery') ?? 0;
  const row = host.spawnEnemyByIndex(defIdx, ARENA_WIDTH * 0.5, -50, true, ARENA_WIDTH * 0.5, 240, 0);
  if (row >= 0) {
    const scaledHp = Math.round(stage.midboss.hp * diff.bossHpMul);
    bigFromNumber(scaledHp, touhouHpScratch);
    host.enemies.hpM[row] = touhouHpScratch.m;
    host.enemies.hpE[row] = touhouHpScratch.e;
    host.enemies.maxHpM[row] = touhouHpScratch.m;
    host.enemies.maxHpE[row] = touhouHpScratch.e;
    host.enemies.shieldM[row] = 0;
    host.enemies.maxShieldM[row] = 0;
    host.enemies.bossPhase[row] = 0;
    host.enemies.phaseElapsedTicks[row] = 0;
    host.enemies.invulnTicks[row] = 45;
    // Assign Chibi-tier Midboss sprite!
    host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.midboss.characterId, stage.midboss.tier);
    host.touhou.midbossRow = row;
    host.spellBannerText = `MIDBOSS · ${stage.midboss.displayName} · ${stage.midboss.spellTitle}`;
    host.spellBannerTicks = 135;
    host.cues.push({ kind: 'sfx.major_warning', x: ARENA_WIDTH * 0.5, y: 240, radius: 0, color: stage.midboss.primaryColor, intensity: 0.95, priority: 0 });
  }
}

export function spawnTouhouBossForWorld(host: TouhouDirectorHost, stage: BossStageScript, phaseIndex: number, isMidbossPractice = false): void {
  const bossDefIdx = host.catalog.enemyById.get('enemy.boss_prism_seraph') ?? 0;
  const row = host.spawnEnemyByIndex(bossDefIdx, ARENA_WIDTH * 0.5, -60, false, ARENA_WIDTH * 0.5, 240, 0);
  if (row < 0) return;
  host.activeBossRow = row;
  host.touhou.practiceIsMidboss = isMidbossPractice;
  if (isMidbossPractice && stage.midboss.extraPhases?.[phaseIndex]) {
    host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.midboss.characterId, stage.midboss.tier);
    applyTouhouBossPhaseDefForWorld(host, row, stage, stage.midboss.extraPhases[phaseIndex]!, phaseIndex, false);
  } else {
    host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.bossCharacterId, stage.bossTier);
    applyTouhouBossPhaseForWorld(host, row, stage, phaseIndex);
  }
}

export function applyTouhouBossPhaseForWorld(
  host: TouhouDirectorHost,
  row: number,
  stage: BossStageScript,
  phaseIndex: number,
): void {
  const phase = stage.phases[phaseIndex]!;
  applyTouhouBossPhaseDefForWorld(host, row, stage, phase, phaseIndex, false);
}

function applyTouhouBossPhaseDefForWorld(
  host: TouhouDirectorHost,
  row: number,
  stage: BossStageScript,
  phase: BossPhaseDef,
  phaseIndex: number,
  isMidbossPhase: boolean,
): void {
  const diff = TOUHOU_DIFFICULTIES[host.touhou.difficulty];
  const hpMul = stage.isExtra ? 1.25 : diff.bossHpMul;
  const scaledHp = Math.round(phase.hp * hpMul);

  if (isMidbossPhase) {
    host.touhou.midbossPhaseIndex = phaseIndex;
  } else {
    host.touhou.bossPhaseIndex = phaseIndex;
  }
  host.touhou.bossPhaseTotalTicks = phase.durationSec * 60;
  host.touhou.bossPhaseTimerTicks = phase.durationSec * 60;
  host.touhou.spellMissedOrBombed = false;

  bigFromNumber(scaledHp, touhouHpScratch);
  host.enemies.hpM[row] = touhouHpScratch.m;
  host.enemies.hpE[row] = touhouHpScratch.e;
  host.enemies.maxHpM[row] = touhouHpScratch.m;
  host.enemies.maxHpE[row] = touhouHpScratch.e;
  host.enemies.shieldM[row] = 0;
  host.enemies.maxShieldM[row] = 0;
  host.enemies.bossPhase[row] = phaseIndex;
  host.enemies.phaseElapsedTicks[row] = 0;
  host.enemies.invulnTicks[row] = phase.isSpellCard ? 60 : 45;
  host.enemies.fireCd[row] = 24;

  // 糖包 Final Spell 1-second Adult fakeout!
  if (phase.fakeoutAdultTicks && phase.fakeoutAdultTicks > 0) {
    host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.bossCharacterId, 'adult');
    host.cues.push({
      kind: 'vfx.float_text',
      x: ARENA_WIDTH * 0.5,
      y: 210,
      radius: 0,
      color: 0xfef08a,
      intensity: 1.4,
      priority: 0,
      label: '✦ 严肃模式：十亿日活成女真身降临！',
    });
  } else if (isMidbossPhase || host.touhou.practiceIsMidboss) {
    host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.midboss.characterId, stage.midboss.tier);
  } else {
    host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.bossCharacterId, stage.bossTier);
  }

  if (phase.isSpellCard) {
    host.touhou.spellsSeenRun++;
    if (phase.spellId && host.mode === 'touhou') {
      host.touhou.newlySeenSpells.push(phase.spellId);
    }
    host.spellBannerText = `符卡宣言 · ${phase.spellName}`;
    host.spellBannerTicks = 270;
    host.cues.push({ kind: 'sfx.major_warning', x: host.enemies.x[row]!, y: host.enemies.y[row]!, radius: 0, color: phase.primaryColor, intensity: 1.15, priority: 0 });
  } else {
    host.spellBannerText = `${stage.bossDisplayName} · ${phase.spellName}`;
    host.spellBannerTicks = 210;
  }
}

export function onTouhouBossPhaseClearedForWorld(host: TouhouDirectorHost, timedOut: boolean): void {
  const th = host.touhou;
  const stage = getTouhouStageScript(th.stageIndex);
  const isExtraMid = th.stagePhase === 'midboss' && !th.practiceIsMidboss && Boolean(stage.midboss.extraPhases);
  const phase = getActiveTouhouPhaseDef(host);
  const bx = host.activeBossRow >= 0 ? host.enemies.x[host.activeBossRow]! : ARENA_WIDTH * 0.5;
  const by = host.activeBossRow >= 0 ? host.enemies.y[host.activeBossRow]! : 240;

  convertHostileBulletsToPointsForWorld(host, bx, by, 1600);
  host.screenShake = Math.max(host.screenShake, 11);

  if (phase?.isSpellCard) {
    const captured = !timedOut && !th.spellMissedOrBombed;
    if (captured) {
      const timeRatio = Math.max(0.25, th.bossPhaseTimerTicks / Math.max(1, th.bossPhaseTotalTicks));
      const bonus = Math.round(phase.baseBonus * (0.5 + 0.5 * timeRatio));
      grantTouhouScoreForWorld(host, bonus);
      th.spellsCapturedRun++;
      if (phase.spellId && host.mode === 'touhou') {
        th.newlyCapturedSpells.push(phase.spellId);
      }
      th.lastSpellResultText = `GET SPELL CARD BONUS! +${bonus.toLocaleString()}`;
      th.lastSpellResultSuccess = true;
      th.lastSpellResultTicks = 270;
      host.cues.push({ kind: 'sfx.spell_bonus', x: bx, y: by, radius: 0, color: 0xfacc15, intensity: 1.2, priority: 0 });
      host.cues.push({ kind: 'vfx.float_text', x: bx, y: by - 48, radius: 0, color: 0xfef08a, intensity: 1.35, priority: 0, label: '✦ GET SPELL CARD BONUS!' });
      host.pickups.spawn(PICKUP_LIFE_PIECE, bx, by, 0, -180, 1, 0);
    } else {
      th.lastSpellResultText = timedOut ? 'TIME UP · BONUS FAILED' : 'BONUS FAILED';
      th.lastSpellResultSuccess = false;
      th.lastSpellResultTicks = 240;
      host.cues.push({ kind: 'vfx.float_text', x: bx, y: by - 48, radius: 0, color: 0xfca5a5, intensity: 1.1, priority: 0, label: th.lastSpellResultText });
      host.pickups.spawn(PICKUP_BOMB_PIECE, bx, by, 0, -170, 1, 0);
    }
    const rng = host.rng.stream('drop');
    for (let k = 0; k < 6; k++) {
      host.pickups.spawn(PICKUP_POINT, bx + rng.range(-72, 72), by + rng.range(-30, 30), rng.range(-90, 90), rng.range(-200, -120), 1, 0);
    }
  }

  // Standalone single-spell practice repeats cleanly
  if (th.practiceSpellId !== null && host.activeBossRow >= 0 && phase) {
    applyTouhouBossPhaseDefForWorld(host, host.activeBossRow, stage, phase, th.bossPhaseIndex, false);
    return;
  }

  // Extra Midboss (降智龙) 3-Spell sequence
  if (isExtraMid && stage.midboss.extraPhases && host.activeBossRow >= 0) {
    const nextMid = th.midbossPhaseIndex + 1;
    if (nextMid < stage.midboss.extraPhases.length) {
      applyTouhouBossPhaseDefForWorld(host, host.activeBossRow, stage, stage.midboss.extraPhases[nextMid]!, nextMid, true);
      return;
    }
    // 降智龙 defeated! Drop rewards & proceed to late wave
    host.enemies.pool.freeRow(host.activeBossRow);
    host.activeBossRow = -1;
    th.midbossRow = -1;
    host.pickups.spawn(PICKUP_LIFE_PIECE, bx - 30, by, -40, -180, 1, 0);
    host.pickups.spawn(PICKUP_BOMB_PIECE, bx + 30, by, 40, -180, 1, 0);
    host.cues.push({ kind: 'vfx.float_text', x: bx, y: by - 64, radius: 0, color: 0xd4a5ff, intensity: 1.35, priority: 0, label: '✦ 降智龙已击退！' });
    th.stagePhase = 'wave_late';
    th.stagePhaseTicks = 0;
    th.waveSpawnCd = 55;
    return;
  }

  const nextIdx = th.bossPhaseIndex + 1;
  if (nextIdx < stage.phases.length && host.activeBossRow >= 0) {
    applyTouhouBossPhaseForWorld(host, host.activeBossRow, stage, nextIdx);
    return;
  }

  if (host.activeBossRow >= 0) {
    host.enemies.pool.freeRow(host.activeBossRow);
    host.activeBossRow = -1;
  }
  host.cues.push({ kind: 'sfx.extend_fanfare', x: bx, y: by, radius: 0, color: 0xfacc15, intensity: 1.25, priority: 0 });
  const clearBonus = (stage.stageNumber * 120_000) + (th.lives * 30_000) + (th.bombs * 12_000);
  th.stageClearBonus = clearBonus;
  grantTouhouScoreForWorld(host, clearBonus);
  th.stagePhase = 'stage_clear';
  th.stagePhaseTicks = 0;
  host.spellBannerText = stage.isExtra
    ? `★ EXTRA STAGE CLEAR! +${clearBonus.toLocaleString()}`
    : `STAGE ${stage.stageNumber} CLEAR! +${clearBonus.toLocaleString()}`;
  host.spellBannerTicks = 340;
  if (stage.postFightQuote) {
    host.cues.push({
      kind: 'vfx.float_text',
      x: ARENA_WIDTH * 0.5,
      y: Math.max(220, Math.min(520, by)),
      radius: 0,
      color: 0xfef08a,
      intensity: 1.25,
      priority: 0,
      label: stage.postFightQuote,
    });
  }
}

export function proceedNextTouhouStageForWorld(host: TouhouDirectorHost): void {
  const th = host.touhou;
  const curStage = getTouhouStageScript(th.stageIndex);
  if (curStage.isExtra) {
    th.stagePhase = 'victory';
    th.stagePhaseTicks = 0;
    host.spellBannerText = th.continued ? 'EXTRA CLEAR! (续关通关)' : '★ EXTRA 1CC · 传说达成!';
    host.spellBannerTicks = 320;
    return;
  }
  if (th.stageIndex + 1 >= MAIN_TOUHOU_STAGE_COUNT) {
    th.stagePhase = 'victory';
    th.stagePhaseTicks = 0;
    host.spellBannerText = th.continued ? 'ALL CLEAR! (续关通关)' : '★ ALL CLEAR · 1CC 达成!';
    host.spellBannerTicks = 300;
    return;
  }
  th.stageIndex++;
  th.stagePhase = 'stage_intro';
  th.stagePhaseTicks = 0;
  th.waveIndex = 0;
  th.midbossRow = -1;
  const nextStage = getTouhouStageScript(th.stageIndex);
  host.spellBannerText = `${nextStage.stageTitle} · ${nextStage.stageSubtitle}`;
  host.spellBannerTicks = 135;
}

/**
 * Stage 1..6 Chibi Midboss themed attack patterns (strictly gentler than Stage Bosses,
 * eliminating the old inversion where midboss artillery out-pressured the main Boss!).
 */
export function stepTouhouMidbossTickForWorld(host: TouhouDirectorHost, row: number): void {
  const stage = getTouhouStageScript(host.touhou.stageIndex);
  if (stage.midboss.extraPhases) {
    // Extra Midboss (降智龙) runs full Boss multi-track patterns!
    stepTouhouBossTickForWorld(host, row);
    return;
  }
  if (host.enemies.invulnTicks[row]! > 0) return;

  const diff = TOUHOU_DIFFICULTIES[host.touhou.difficulty];
  const t = host.enemies.phaseElapsedTicks[row]!;
  const bx = host.enemies.x[row]!;
  const by = host.enemies.y[row]!;
  const aim = Math.atan2(host.playerY - by, host.playerX - bx);
  const bIds = getTouhouBulletIds(host.catalog);
  const orbIdx = bIds.orb;
  const kunaiIdx = bIds.kunai;
  const petalIdx = bIds.petal;
  const pauseIdx = bIds.pauseAim;
  const colA = stage.midboss.primaryColor;
  const colB = stage.midboss.secondaryColor;
  const spd = (155 + stage.stageNumber * 12) * diff.speedMul;
  const cd = Math.max(22, Math.round(46 / diff.fireRateMul));

  if (t % cd !== 0) return;
  if (host.enemyBullets.pool.count >= 900) return;

  const ringN = Math.max(8, Math.round((9 + stage.stageNumber) * diff.densityMul));
  const rot = t * 0.04;
  for (let i = 0; i < ringN; i++) {
    const a = rot + (i / ringN) * Math.PI * 2;
    const bIdx = stage.stageNumber === 2 || stage.stageNumber === 4 ? petalIdx : orbIdx;
    host.spawnEnemyBullet(bIdx, bx, by, a, spd, true, colA);
  }
  // Stage-flavored secondary flourish (Seed / Kimi / Hunyuan / Qwen / Gemini Pro / DeepSeek)
  if (t % (cd * 2) === 0) {
    const fanN = Math.max(3, Math.round(3 + diff.tierLevel));
    for (let i = 0; i < fanN; i++) {
      const off = (i - (fanN - 1) * 0.5) * 0.17;
      const bIdx = stage.stageNumber === 6 && diff.tierLevel >= 2 ? pauseIdx : kunaiIdx;
      host.spawnEnemyBullet(bIdx, bx, by, aim + off, spd * 1.15, true, colB);
    }
  }
}

/**
 * Per-tick Multi-Track Touhou Boss Choreography + Danmaku Engine!
 * Replaces the old slow single-cadence switch with authentic Touhou-grade multi-layer curtains,
 * wall bounces, pause-and-reaim formations, lethal warning lasers, dual-source mirrors, and <30% rage.
 */
export function stepTouhouBossTickForWorld(host: TouhouDirectorHost, row: number): void {
  const stage = getTouhouStageScript(host.touhou.stageIndex);
  const phase = getActiveTouhouPhaseDef(host);
  if (!phase) return;

  const t = host.enemies.phaseElapsedTicks[row]!;

  // 1. 糖包 Final Spell: 1-second Adult fakeout -> instant snap back to Q-tier Milky Dragon!
  if (phase.fakeoutAdultTicks && phase.fakeoutAdultTicks > 0 && t === phase.fakeoutAdultTicks) {
    host.enemies.spriteSlot[row] = rosterSpriteSlot(stage.bossCharacterId, 'q');
    host.screenShake = Math.max(host.screenShake, 14);
    host.edgeFlashColor = 0xfacc15;
    host.edgeFlashAlpha = 0.36;
    host.spawnBeamRow(BEAM_PULSE_RING, host.enemies.x[row]!, host.enemies.y[row]!, host.enemies.x[row]!, host.enemies.y[row]!, 14, 540, 0xffffff, 0xfacc15, 0, 18, 20, host.rng.stream('vfx').nextU32(), 0, 0, 1);
    host.cues.push({ kind: 'sfx.overdrive_burst', x: host.enemies.x[row]!, y: host.enemies.y[row]!, radius: 540, color: 0xfacc15, intensity: 1.2, priority: 0 });
    host.cues.push({
      kind: 'vfx.float_text',
      x: ARENA_WIDTH * 0.5,
      y: 220,
      radius: 0,
      color: 0xfde047,
      intensity: 1.45,
      priority: 0,
      label: '★ 才怪！假装正经 1 秒结束，Q 版奶龙本体开砸！',
    });
  }

  // 2. Per-Phase Boss Movement Choreography!
  stepTouhouBossChoreography(host, row, phase, t);

  if (host.enemies.invulnTicks[row]! > 0) return;
  if (phase.fakeoutAdultTicks && t < phase.fakeoutAdultTicks) {
    // Dramatic golden warning beams during the 1-second Adult serious pose!
    if (t === 12) {
      const bx0 = host.enemies.x[row]!;
      const by0 = host.enemies.y[row]!;
      for (const a of [0.35, Math.PI * 0.5, Math.PI - 0.35]) {
        spawnHostileLaser(host, bx0, by0, a, 1450, 26, 0xffffff, 0xfde047, 46, 36, 16);
      }
    }
    return;
  }

  const diff = TOUHOU_DIFFICULTIES[host.touhou.difficulty];
  // Effective structural difficulty tier: 0=Easy, 1=Normal, 2=Hard, 3=Lunatic, 4=Extra (TAS-tier!)
  const tier = stage.isExtra ? 4 : diff.tierLevel;
  const hpFrac = host.enemies.maxHpM[row]! > 0
    ? bigRatio01(host.enemies.hpM[row]!, host.enemies.hpE[row]!, host.enemies.maxHpM[row]!, host.enemies.maxHpE[row]!)
    : 1;
  const rage = (tier >= 3 || stage.isExtra) && phase.isSpellCard && hpFrac < (stage.isExtra ? 0.38 : 0.30);

  const dens = (stage.isExtra ? 2.15 : diff.densityMul) * (rage ? 1.18 : 1.0);
  const spdMul = (stage.isExtra ? 1.32 : diff.speedMul) * (rage ? 1.10 : 1.0);
  const rateMul = (stage.isExtra ? 1.58 : diff.fireRateMul) * (rage ? 1.22 : 1.0);
  const cap = tier >= 3 ? 2350 : (tier === 2 ? 1750 : 1300);
  if (host.enemyBullets.pool.count >= cap) return;

  const bx = host.enemies.x[row]!;
  const by = host.enemies.y[row]!;
  const aim = Math.atan2(host.playerY - by, host.playerX - bx);
  const baseSpd = (172 + Math.min(6, stage.stageNumber) * 14) * spdMul;

  const {
    orb, sq, curve, lance, kunai, star, rosette, petal,
    bounceOrb, bounceKunai, pauseAim, pauseTurn, curvePetal,
  } = getTouhouBulletIds(host.catalog);

  const colA = phase.primaryColor;
  const colB = phase.secondaryColor;
  const beat = (baseTicks: number, offset = 0): boolean => {
    const iv = Math.max(5, Math.round(baseTicks / rateMul));
    return (t + offset) % iv === 0;
  };
  const emitRing = (bIdx: number, x: number, y: number, n: number, rot: number, spd: number, col: number) =>
    emitTouhouRing(host, bIdx, x, y, n, rot, spd, col);
  const emitFan = (bIdx: number, x: number, y: number, centerAng: number, n: number, stepRad: number, spd: number, col: number) =>
    emitTouhouFan(host, bIdx, x, y, centerAng, n, stepRad, spd, col);

  switch (phase.patternId) {
    // =========================================================================
    // STAGE 1 · DOUBAO (奶龙守门员)
    // =========================================================================
    case 's1_non1': {
      if (beat(28)) {
        emitRing(orb, bx, by, Math.max(10, Math.round(14 * dens)), t * 0.04, baseSpd * 0.94, colA);
      }
      if (tier >= 1 && beat(54, 12)) {
        emitFan(kunai, bx, by, aim, 3 + tier * 2, 0.14, baseSpd * 1.18, colB);
      }
      break;
    }
    case 's1_spell1_star_rain': {
      // 奶符「圆滚滚星光雨」: rotating star rings + dual-speed cascading showers + Hard/Lunatic aimed kunai
      if (beat(20)) {
        const n = Math.max(10, Math.round(16 * dens));
        const rot = Math.sin(t * 0.03) * 1.4 + t * 0.025;
        emitRing(star, bx, by, n, rot, baseSpd * 0.90, colA);
        if (tier >= 2) {
          emitRing(orb, bx, by, Math.max(8, Math.round(10 * dens)), -rot, baseSpd * 0.72, colB);
        }
      }
      if (beat(46, 10)) {
        emitFan(kunai, bx, by, aim, 3 + tier * 2, 0.13, baseSpd * 1.24, colB);
        if (tier >= 3) {
          emitFan(star, bx, by, aim + 0.065, 4 + tier, 0.13, baseSpd * 1.05, colA);
        }
      }
      break;
    }
    case 's1_non2': {
      if (beat(14)) {
        const arms = Math.max(4, Math.round(5 * dens));
        const rot = t * 0.085;
        emitRing(orb, bx, by, arms, rot, baseSpd * 0.96, colA);
        if (tier >= 2) emitRing(sq, bx, by, arms, -rot, baseSpd * 0.84, colB);
      }
      break;
    }
    case 's1_spell2_donut_bounce': {
      // 豆符「全自动甜甜圈旋风」: iconic wall-bouncing donut rings + inner spiral!
      if (beat(34)) {
        const n = Math.max(10, Math.round(14 * dens));
        emitRing(bounceOrb, bx, by, n, t * 0.055, baseSpd * 0.95, colA);
      }
      if (beat(16)) {
        const arms = Math.max(3, Math.round(4 * dens));
        emitRing(petal, bx, by, arms, -t * 0.09, baseSpd * 0.85, colB);
      }
      if (tier >= 2 && beat(60, 20)) {
        emitFan(kunai, bx, by, aim, 3 + tier * 2, 0.11, baseSpd * 1.32, 0xfef08a);
      }
      break;
    }

    // =========================================================================
    // STAGE 2 · GLM (阔耳狐娘)
    // =========================================================================
    case 's2_non1': {
      if (beat(22)) {
        const n = Math.max(12, Math.round(16 * dens));
        for (let i = 0; i < n; i++) {
          const a = t * 0.03 + (i / n) * Math.PI * 2;
          const s = baseSpd * (0.76 + 0.34 * Math.abs(Math.sin(a * 5)));
          host.spawnEnemyBullet(petal, bx, by, a, s, true, colA);
        }
      }
      if (tier >= 2 && beat(50)) {
        emitFan(rosette, bx, by, aim, 5 + tier, 0.15, baseSpd * 1.15, colB);
      }
      break;
    }
    case 's2_spell1_fox_twin_petal': {
      // 狐符「绯樱阔耳双旋幕」: Twin fox-ear flanking emitters weaving swirling sakura petals!
      const earOff = 125;
      if (beat(18)) {
        const arms = Math.max(5, Math.round(6 * dens));
        const rot = t * 0.07;
        emitRing(curvePetal, bx - earOff, by - 14, arms, rot, baseSpd * 0.82, colA);
        emitRing(petal, bx + earOff, by - 14, arms, -rot, baseSpd * 0.86, colB);
      }
      if (tier >= 1 && beat(44, 8)) {
        emitFan(kunai, bx, by, aim, 3 + tier * 2, 0.12, baseSpd * 1.25, 0xfef08a);
      }
      if (tier >= 3 && beat(68)) {
        emitRing(rosette, bx, by, Math.round(16 * dens), aim, baseSpd * 0.78, colB);
      }
      break;
    }
    case 's2_non2': {
      if (beat(24)) {
        const n = Math.max(12, Math.round(16 * dens));
        const rot = Math.sin(t * 0.025) * 1.3;
        emitRing(rosette, bx, by, n, rot, baseSpd * 0.92, colA);
        emitRing(sq, bx, by, n, rot + 0.12, baseSpd * 1.16, colB);
      }
      break;
    }
    case 's2_spell2_waltz_lattice': {
      // 谱符「千瓣星屑华尔兹」: Counter-rotating waltz lattice + pause-turn blooming notes!
      if (beat(20)) {
        const n = Math.max(12, Math.round(16 * dens));
        const rot = t * 0.045;
        emitRing(petal, bx, by, n, rot, baseSpd * 0.94, colA);
        if (tier >= 1) emitRing(star, bx, by, Math.max(8, Math.round(12 * dens)), -rot * 1.2, baseSpd * 0.80, colB);
      }
      if (tier >= 2 && beat(58, 15)) {
        emitRing(pauseTurn, bx, by, Math.max(10, Math.round(12 * dens)), aim, baseSpd * 1.05, 0xf472b6);
      }
      break;
    }

    // =========================================================================
    // STAGE 3 · GROK (战斧吸血鬼)
    // =========================================================================
    case 's3_non1': {
      if (beat(18)) {
        emitRing(orb, bx, by, Math.max(10, Math.round(14 * dens)), aim + t * 0.03, baseSpd * 0.92, colA);
      }
      if (beat(34, 8)) {
        emitFan(kunai, bx, by, aim, 5 + tier * 2, 0.10, baseSpd * 1.38, colB);
      }
      break;
    }
    case 's3_spell1_crimson_cross_laser': {
      // 斧符「猩红十字斩光网」: Lethal crimson warning cross lasers + dense aimed kunai volleys!
      if (tier >= 1 && beat(108, 20)) {
        const baseA = aim + (tier >= 3 ? 0 : 0.25);
        const laserCount = tier >= 3 ? 6 : (tier >= 2 ? 4 : 2);
        for (let i = 0; i < laserCount; i++) {
          const ang = baseA + (i / laserCount) * Math.PI * 2;
          spawnHostileLaser(host, bx, by, ang, 1400, 18, 0xffffff, colA, 42, 34, 14);
        }
      }
      if (beat(18)) {
        const n = Math.max(12, Math.round(16 * dens));
        emitRing(kunai, bx, by, n, t * 0.055, baseSpd * 1.02, colA);
      }
      if (beat(40, 10)) {
        emitFan(lance, bx, by, aim, 3 + tier * 2, 0.11, baseSpd * 1.42, colB);
      }
      break;
    }
    case 's3_non2': {
      if (beat(16)) {
        const n = Math.max(10, Math.round(14 * dens));
        const rot = Math.sin(t * 0.04) * 1.6;
        emitRing(rosette, bx, by, n, rot, baseSpd * 1.02, colA);
        emitRing(kunai, bx, by, Math.max(8, Math.round(10 * dens)), -rot, baseSpd * 1.24, colB);
      }
      break;
    }
    case 's3_spell2_thunder_surge': {
      // 血符「午夜高压雷霆狂潮」: High-speed alternating thunder curtains + lightning lanes!
      if (beat(14)) {
        const arms = Math.max(6, Math.round(8 * dens));
        const sway = Math.sin(t * 0.05) * 0.9;
        emitRing(kunai, bx, by, arms, sway + t * 0.04, baseSpd * 1.15, colA);
        if (tier >= 2) emitRing(orb, bx, by, arms, -sway - t * 0.04, baseSpd * 0.92, colB);
      }
      if (tier >= 2 && beat(90, 30)) {
        // Flanking vertical thunder seal lasers!
        const lx1 = Math.max(90, host.playerX - 150);
        const lx2 = Math.min(ARENA_WIDTH - 90, host.playerX + 150);
        spawnHostileLaser(host, lx1, 40, Math.PI * 0.5, ARENA_HEIGHT, 18, 0xffffff, 0x38bdf8, 44, 34, 14);
        spawnHostileLaser(host, lx2, 40, Math.PI * 0.5, ARENA_HEIGHT, 18, 0xffffff, 0x38bdf8, 44, 34, 14);
      }
      if (beat(44)) {
        emitFan(lance, bx, by, aim, 3 + tier * 2, 0.14, baseSpd * 1.48, 0xfef08a);
      }
      break;
    }
    case 's3_spell3_axe_ricochet': {
      // 狂宴「赤月战斧回旋阵」: Wall-bouncing crimson axe kunai + aggressive spiral!
      if (beat(26)) {
        const n = Math.max(12, Math.round(16 * dens));
        emitRing(bounceKunai, bx, by, n, aim + t * 0.04, baseSpd * 1.10, colA);
      }
      if (beat(14)) {
        const arms = Math.max(5, Math.round(6 * dens));
        emitRing(star, bx, by, arms, t * 0.095, baseSpd * 0.94, colB);
      }
      if (tier >= 3 && beat(50, 12)) {
        emitRing(pauseAim, bx, by, 10, t * 0.07, baseSpd * 1.12, 0xf43f5e);
      }
      break;
    }

    // =========================================================================
    // STAGE 4 · CLAUDE (琥珀司书娘)
    // =========================================================================
    case 's4_non1': {
      if (beat(20)) {
        const n = Math.max(14, Math.round(18 * dens));
        const rot = t * 0.035;
        for (let i = 0; i < n; i++) {
          const a = rot + (i / n) * Math.PI * 2;
          const starMod = 0.72 + 0.42 * (1 - Math.abs(((i % 4) - 2) / 2));
          host.spawnEnemyBullet(i % 2 === 0 ? star : rosette, bx, by, a, baseSpd * starMod, true, i % 2 === 0 ? colA : colB);
        }
      }
      break;
    }
    case 's4_spell1_amber_order_star': {
      // 章符「琥珀秩序星芒阵」: Crisp 5-point star geometry + pause-and-reaim bookmark needles!
      if (beat(22)) {
        const n = Math.max(15, Math.round(20 * dens));
        const rot = t * 0.03;
        for (let i = 0; i < n; i++) {
          const a = rot + (i / n) * Math.PI * 2;
          const mod = 0.70 + 0.45 * (1 - Math.abs(((i % 5) - 2.5) / 2.5));
          host.spawnEnemyBullet(star, bx, by, a, baseSpd * mod, true, colA);
        }
      }
      if (beat(62, 16)) {
        const pn = Math.max(6, Math.round(8 * dens));
        emitRing(pauseAim, bx, by, pn, aim, baseSpd * 1.15, colB);
      }
      if (tier >= 3 && beat(28, 10)) {
        emitRing(rosette, bx, by, Math.round(14 * dens), -t * 0.05, baseSpd * 0.84, 0xfef08a);
      }
      break;
    }
    case 's4_non2': {
      if (beat(16)) {
        const n = Math.max(10, Math.round(14 * dens));
        emitRing(petal, bx, by, n, t * 0.05, baseSpd * 0.96, colA);
        emitRing(orb, bx, by, Math.max(8, Math.round(10 * dens)), -t * 0.05, baseSpd * 1.12, colB);
      }
      break;
    }
    case 's4_spell2_golden_spiral_pause': {
      // 典符「黄金比例双螺旋」: Golden-angle spiral + pause-turn bookmark grids!
      if (beat(10)) {
        const goldenAngle = t * 2.39996;
        const strands = Math.max(3, Math.round(4 * dens));
        for (let i = 0; i < strands; i++) {
          const a = goldenAngle + (i / strands) * Math.PI * 2;
          host.spawnEnemyBullet(i % 2 === 0 ? orb : kunai, bx, by, a, baseSpd * (0.86 + (i % 2) * 0.22), true, i % 2 === 0 ? colA : colB);
        }
      }
      if (tier >= 1 && beat(54, 18)) {
        emitRing(pauseTurn, bx, by, Math.max(10, Math.round(14 * dens)), t * 0.04, baseSpd * 1.05, colB);
      }
      break;
    }
    case 's4_spell3_charter_kaleidoscope': {
      // 宪章「无尽逻辑万花筒」: Interlocking counter-rotating lattice + warning charter laser columns!
      if (beat(18)) {
        const n = Math.max(14, Math.round(18 * dens));
        const rot = Math.sin(t * 0.025) * 1.5;
        emitRing(rosette, bx, by, n, rot, baseSpd * 0.92, colA);
        emitRing(petal, bx, by, n, -rot, baseSpd * 1.08, colB);
      }
      if (tier >= 2 && beat(96, 24)) {
        const k = tier >= 3 ? 6 : 4;
        for (let i = 0; i < k; i++) {
          const ang = (t * 0.01) + (i / k) * Math.PI * 2;
          spawnHostileLaser(host, bx, by, ang, 1450, 17, 0xffffff, colA, 46, 36, 14);
        }
      }
      if (tier >= 2 && beat(48)) {
        emitFan(pauseAim, bx, by, aim, 3 + tier * 2, 0.16, baseSpd * 1.18, 0xfef08a);
      }
      break;
    }

    // =========================================================================
    // STAGE 5 · GEMINI (双子星辉猫耳)
    // =========================================================================
    case 's5_non1': {
      const off = 135;
      if (beat(16)) {
        const n = Math.max(8, Math.round(11 * dens));
        emitRing(star, bx - off, by + 18, n, t * 0.055, baseSpd * 0.96, colA);
        emitRing(orb, bx + off, by + 18, n, -t * 0.055, baseSpd * 0.96, colB);
      }
      break;
    }
    case 's5_spell1_twin_prism_mirror': {
      // 双星「紫曜棱镜交错界」: Twin mirrored prism anchors + wall-bouncing cyan/purple refraction!
      const off = 155;
      if (beat(16)) {
        const n = Math.max(10, Math.round(12 * dens));
        emitRing(star, bx - off, by + 20, n, t * 0.05, baseSpd * 0.98, colA);
        emitRing(rosette, bx + off, by + 20, n, -t * 0.05, baseSpd * 0.98, colB);
      }
      if (tier >= 1 && beat(44, 12)) {
        emitRing(bounceOrb, bx, by, Math.max(8, Math.round(10 * dens)), aim, baseSpd * 1.06, colB);
      }
      if (tier >= 3 && beat(92, 20)) {
        spawnHostileLaser(host, bx - off, by + 20, Math.atan2(host.playerY - (by + 20), host.playerX - (bx - off)), 1450, 18, 0xffffff, colA, 40, 34, 14);
        spawnHostileLaser(host, bx + off, by + 20, Math.atan2(host.playerY - (by + 20), host.playerX - (bx + off)), 1450, 18, 0xffffff, colB, 40, 34, 14);
      }
      break;
    }
    case 's5_non2': {
      if (beat(16)) {
        emitRing(orb, bx, by, Math.max(12, Math.round(16 * dens)), aim + t * 0.03, baseSpd * 0.94, colA);
      }
      if (beat(30, 6)) {
        emitFan(kunai, bx, by, aim, 5 + tier * 2, 0.10, baseSpd * 1.38, colB);
      }
      break;
    }
    case 's5_spell2_nine_lives_snipe': {
      // 幻猫「九命星轨连环狙」: High-speed aimed kunai salvos + pause-reaim ambush stars!
      if (beat(22)) {
        emitFan(kunai, bx, by, aim, 5 + tier * 2, 0.09, baseSpd * 1.42, colB);
        emitRing(orb, bx, by, Math.max(10, Math.round(14 * dens)), t * 0.06, baseSpd * 0.88, colA);
      }
      if (beat(50, 15)) {
        emitRing(pauseAim, bx, by, Math.max(8, Math.round(10 * dens)), t * 0.05, baseSpd * 1.16, 0xfacc15);
      }
      break;
    }
    case 's5_spell3_spectrum_bloom': {
      // 彩幕「七色光谱大绽放」: Rainbow 7-hue swirling petal blooms + counter spiral!
      const palette = [0xf43f5e, 0xf97316, 0xfacc15, 0x4ade80, 0x22d3ee, 0x818cf8, 0xe879f9];
      if (beat(15)) {
        const n = Math.max(14, Math.round(18 * dens));
        const rot = t * 0.04;
        for (let i = 0; i < n; i++) {
          const a = rot + (i / n) * Math.PI * 2;
          const c = palette[i % palette.length]!;
          const spd = baseSpd * (0.76 + 0.36 * Math.abs(Math.sin(a * 3.5 + t * 0.02)));
          host.spawnEnemyBullet(i % 2 === 0 ? curvePetal : star, bx, by, a, spd, true, c);
        }
      }
      if (tier >= 2 && beat(44)) {
        emitRing(pauseTurn, bx, by, Math.round(12 * dens), -t * 0.04, baseSpd * 1.0, 0x22d3ee);
      }
      break;
    }
    case 's5_spell4_celestial_twin_dance': {
      // 双子「苍穹星海镜像舞」: Twin orbiting mirror sources + cross lasers + dense vortex!
      const ang = t * 0.035;
      const sx1 = Math.max(70, Math.min(ARENA_WIDTH - 70, bx + Math.cos(ang) * 170));
      const sy1 = Math.max(90, Math.min(480, by + Math.sin(ang) * 65));
      const sx2 = Math.max(70, Math.min(ARENA_WIDTH - 70, bx - Math.cos(ang) * 170));
      const sy2 = Math.max(90, Math.min(480, by - Math.sin(ang) * 65));
      if (beat(14)) {
        const n = Math.max(8, Math.round(10 * dens));
        emitRing(star, sx1, sy1, n, t * 0.07, baseSpd * 0.96, colA);
        emitRing(petal, sx2, sy2, n, -t * 0.07, baseSpd * 0.96, colB);
      }
      if (tier >= 2 && beat(48, 10)) {
        emitRing(bounceKunai, bx, by, Math.round(12 * dens), aim, baseSpd * 1.12, 0x22d3ee);
      }
      if (tier >= 3 && beat(96)) {
        for (let k = 0; k < 4; k++) {
          spawnHostileLaser(host, bx, by, aim + (k / 4) * Math.PI * 2, 1450, 18, 0xffffff, k % 2 === 0 ? colA : colB, 42, 34, 14);
        }
      }
      break;
    }

    // =========================================================================
    // STAGE 6 · GPT (终焉白紫龙娘)
    // =========================================================================
    case 's6_non1': {
      if (beat(13)) {
        const n = Math.max(12, Math.round(16 * dens));
        const rot = t * 0.055;
        emitRing(star, bx, by, n, rot, baseSpd * 0.94, colA);
        emitRing(kunai, bx, by, Math.max(8, Math.round(10 * dens)), -rot * 1.15, baseSpd * 1.18, colB);
      }
      break;
    }
    case 's6_spell1_dawn_star_vault': {
      // 龙符「白紫星穹破晓阵」: Grand star vault + sweeping dawn laser rays + pause-reaim bursts!
      if (beat(18)) {
        const n = Math.max(16, Math.round(20 * dens));
        const rot = t * 0.035;
        for (let i = 0; i < n; i++) {
          const a = rot + (i / n) * Math.PI * 2;
          const m = 0.72 + 0.44 * (1 - Math.abs(((i % 5) - 2.5) / 2.5));
          host.spawnEnemyBullet(i % 2 === 0 ? star : rosette, bx, by, a, baseSpd * m, true, i % 2 === 0 ? colA : colB);
        }
      }
      if (tier >= 1 && beat(92, 16)) {
        const rays = tier >= 3 ? 6 : 4;
        for (let i = 0; i < rays; i++) {
          spawnHostileLaser(host, bx, by, aim + (i - (rays - 1) * 0.5) * 0.34, 1450, 20, 0xffffff, colA, 44, 34, 14);
        }
      }
      if (tier >= 2 && beat(54, 10)) {
        emitRing(pauseAim, bx, by, Math.round(10 * dens), t * 0.05, baseSpd * 1.15, colB);
      }
      break;
    }
    case 's6_non2': {
      if (beat(14)) {
        const n = Math.max(14, Math.round(18 * dens));
        const rot = Math.sin(t * 0.03) * 1.4;
        emitRing(rosette, bx, by, n, rot, baseSpd * 0.96, colA);
        emitRing(orb, bx, by, n, -rot, baseSpd * 1.14, colB);
      }
      break;
    }
    case 's6_spell2_inverse_geometry_wheel': {
      // 宙符「万象几何逆旋轮」: Dual inverse wheels + pause-turn rings + bouncing rim stars!
      if (beat(14)) {
        const n = Math.max(14, Math.round(18 * dens));
        emitRing(rosette, bx, by, n, t * 0.05, baseSpd * 0.94, colA);
        emitRing(kunai, bx, by, Math.max(10, Math.round(14 * dens)), -t * 0.065, baseSpd * 1.16, colB);
      }
      if (beat(52, 14)) {
        emitRing(pauseTurn, bx, by, Math.max(12, Math.round(16 * dens)), t * 0.03, baseSpd * 1.06, 0xfef08a);
      }
      if (tier >= 3 && beat(44)) {
        emitRing(bounceOrb, bx, by, 12, aim, baseSpd * 1.02, colB);
      }
      break;
    }
    case 's6_spell3_crimson_snow_judgment': {
      // 天罚「绯雪雷鸣双星界」: Dual thunder pillars + crimson snowfalls + high-speed lances!
      if (beat(14)) {
        const n = Math.max(12, Math.round(16 * dens));
        emitRing(petal, bx, by, n, t * 0.045, baseSpd * 0.90, colA);
        emitFan(kunai, bx, by, aim, 5 + tier * 2, 0.11, baseSpd * 1.38, colB);
      }
      if (tier >= 1 && beat(84, 20)) {
        const count = tier >= 3 ? 5 : 3;
        for (let i = 0; i < count; i++) {
          const lx = 110 + (i / Math.max(1, count - 1)) * (ARENA_WIDTH - 220) + Math.sin(t * 0.07 + i) * 45;
          spawnHostileLaser(host, lx, 30, Math.PI * 0.5, ARENA_HEIGHT, 19, 0xffffff, i % 2 === 0 ? colA : colB, 42, 34, 14);
        }
      }
      break;
    }
    case 's6_spell4_prism_eternal_galaxy': {
      // 终符「幻想棱镜 · 银河永恒」: Grand finale! Rotating multi-layer prism galaxy + bounce + pause-reaim + lasers!
      const prismColors = [0xfde047, 0xc084fc, 0x38bdf8, 0xf472b6, 0x4ade80];
      if (beat(12)) {
        const n = Math.max(16, Math.round(22 * dens));
        const rot = t * 0.06;
        for (let i = 0; i < n; i++) {
          const a = rot + (i / n) * Math.PI * 2;
          host.spawnEnemyBullet(i % 2 === 0 ? star : orb, bx, by, a, baseSpd * 0.92, true, prismColors[i % prismColors.length]!);
        }
        if (tier >= 2) {
          emitRing(kunai, bx, by, Math.max(10, Math.round(14 * dens)), -rot * 1.2, baseSpd * 1.18, colB);
        }
      }
      if (tier >= 1 && beat(46, 12)) {
        emitRing(bounceOrb, bx, by, Math.max(10, Math.round(12 * dens)), aim, baseSpd * 1.04, colA);
      }
      if (tier >= 2 && beat(68, 22)) {
        emitRing(pauseAim, bx, by, Math.round(12 * dens), t * 0.04, baseSpd * 1.16, 0x38bdf8);
      }
      if (tier >= 2 && beat(100, 30)) {
        const k = rage ? 8 : (tier >= 3 ? 6 : 4);
        for (let i = 0; i < k; i++) {
          spawnHostileLaser(host, bx, by, t * 0.02 + (i / k) * Math.PI * 2, 1450, 20, 0xffffff, prismColors[i % prismColors.length]!, 44, 34, 14);
        }
      }
      break;
    }

    // =========================================================================
    // EXTRA STAGE 7 · 降智龙 (Midboss 3 Extreme Spells) + 糖包 (Final Boss 5 TAS-tier Spells!)
    // =========================================================================
    case 'ex_mid1_int4_hallucination': {
      // 降智「INT4 量化丢失 · 幻觉星雨」
      if (beat(10)) {
        const arms = Math.round(12 * dens);
        const jitter = Math.sin(t * 0.17) * 0.35;
        emitRing(star, bx, by, arms, t * 0.08 + jitter, baseSpd * 1.04, colA);
        emitRing(orb, bx, by, Math.round(9 * dens), -t * 0.07, baseSpd * 0.86, colB);
      }
      if (beat(38, 12)) {
        emitRing(pauseAim, bx, by, 14, aim, baseSpd * 1.22, 0xfef08a);
      }
      break;
    }
    case 'ex_mid2_rate_limit_laser': {
      // 降智「429 限流风暴 · 猩红封锁线」
      if (beat(72, 10)) {
        const cols = rage ? 7 : 5;
        for (let i = 0; i < cols; i++) {
          const lx = 85 + (i / (cols - 1)) * (ARENA_WIDTH - 170) + Math.sin(t * 0.05 + i * 1.7) * 35;
          spawnHostileLaser(host, lx, 20, Math.PI * 0.5, ARENA_HEIGHT, 19, 0xffffff, colA, 38, 34, 14);
        }
      }
      if (beat(18)) {
        emitRing(bounceKunai, bx, by, Math.round(14 * dens), aim + t * 0.04, baseSpd * 1.12, colB);
      }
      if (beat(30, 8)) {
        emitFan(lance, bx, by, aim, 9, 0.09, baseSpd * 1.44, colA);
      }
      break;
    }
    case 'ex_mid3_context_overflow': {
      // 降智「上下文溢出 · 遗忘漩涡」
      if (beat(9)) {
        const n = Math.round(14 * dens);
        emitRing(curvePetal, bx, by, n, t * 0.085, baseSpd * 0.94, colA);
        emitRing(rosette, bx, by, Math.round(10 * dens), -t * 0.065, baseSpd * 1.15, colB);
      }
      if (beat(44, 15)) {
        emitRing(pauseTurn, bx, by, 18, t * 0.05, baseSpd * 1.08, 0xfde047);
      }
      break;
    }
    case 'ex_non1': {
      if (beat(11)) {
        emitRing(star, bx, by, Math.round(16 * dens), t * 0.075, baseSpd * 1.02, colA);
        emitRing(kunai, bx, by, Math.round(12 * dens), -t * 0.09, baseSpd * 1.24, colB);
      }
      if (beat(34)) {
        emitFan(lance, bx, by, aim, 9, 0.085, baseSpd * 1.42, 0xfef08a);
      }
      break;
    }
    case 'ex_spell1_billion_dau_bounce': {
      // 糖符「十亿日活 · 奶龙弹跳乐园」
      if (beat(20)) {
        emitRing(bounceOrb, bx, by, Math.round(18 * dens), t * 0.06, baseSpd * 1.04, colA);
      }
      if (beat(14, 5)) {
        emitRing(bounceKunai, bx, by, Math.round(10 * dens), -t * 0.08, baseSpd * 1.18, colB);
      }
      if (beat(36, 10)) {
        emitFan(kunai, bx - 160, by + 20, Math.atan2(host.playerY - by, host.playerX - (bx - 160)), 7, 0.10, baseSpd * 1.36, 0xf472b6);
        emitFan(kunai, bx + 160, by + 20, Math.atan2(host.playerY - by, host.playerX - (bx + 160)), 7, 0.10, baseSpd * 1.36, 0xf472b6);
      }
      break;
    }
    case 'ex_non2': {
      if (beat(10)) {
        emitRing(rosette, bx, by, Math.round(16 * dens), Math.sin(t * 0.04) * 1.8, baseSpd * 1.02, colA);
        emitRing(petal, bx, by, Math.round(12 * dens), -t * 0.08, baseSpd * 1.18, colB);
      }
      break;
    }
    case 'ex_spell2_donut_singularity': {
      // 糖符「甜甜圈奇点 · 绝对糖分结界」
      if (beat(12)) {
        const n = Math.round(18 * dens);
        emitRing(curvePetal, bx, by, n, t * 0.065, baseSpd * 0.94, colA);
        emitRing(star, bx, by, Math.round(14 * dens), -t * 0.075, baseSpd * 1.08, colB);
      }
      if (beat(40, 12)) {
        emitRing(pauseTurn, bx, by, 20, aim, baseSpd * 1.12, 0x38bdf8);
      }
      if (beat(52, 24)) {
        emitRing(pauseAim, bx, by, 14, t * 0.05, baseSpd * 1.24, 0xfde047);
      }
      break;
    }
    case 'ex_spell3_dimension_cross_prison': {
      // 龙威「降维打击 · 棱镜十字星狱」
      if (beat(76, 12)) {
        const rays = rage ? 10 : 8;
        for (let i = 0; i < rays; i++) {
          spawnHostileLaser(host, bx, by, t * 0.025 + (i / rays) * Math.PI * 2, 1500, 19, 0xffffff, i % 2 === 0 ? colA : colB, 38, 36, 14);
        }
      }
      if (beat(14)) {
        emitRing(kunai, bx, by, Math.round(16 * dens), t * 0.06, baseSpd * 1.14, colB);
      }
      if (beat(28, 7)) {
        emitFan(lance, bx, by, aim, 9, 0.075, baseSpd * 1.46, 0xfef08a);
      }
      break;
    }
    case 'ex_spell4_infinite_refill_storm': {
      // 幻糖「无限续杯 · 星河万华暴雨」
      const off = 165;
      if (beat(10)) {
        const n = Math.round(12 * dens);
        emitRing(star, bx - off, by + 16, n, t * 0.09, baseSpd * 1.04, colA);
        emitRing(rosette, bx + off, by + 16, n, -t * 0.09, baseSpd * 1.04, colB);
      }
      if (beat(28, 8)) {
        emitRing(bounceKunai, bx, by, Math.round(14 * dens), aim, baseSpd * 1.16, 0xfacc15);
      }
      if (beat(46, 16)) {
        emitRing(pauseAim, bx, by, 16, t * 0.04, baseSpd * 1.24, 0x38bdf8);
      }
      break;
    }
    case 'ex_spell5_serious_1sec_milky_dragon': {
      // 终符「假装正经 1 秒 · 宇宙级奶龙大爆发！」— True TAS-tier Finale!
      const colors = [0xfde047, 0xf43f5e, 0x38bdf8, 0xe879f9, 0x4ade80];
      if (beat(9)) {
        const n = Math.round(20 * dens);
        const rot = t * 0.085;
        for (let i = 0; i < n; i++) {
          const a = rot + (i / n) * Math.PI * 2;
          host.spawnEnemyBullet(i % 2 === 0 ? star : curvePetal, bx, by, a, baseSpd * 0.98, true, colors[i % colors.length]!);
        }
        emitRing(kunai, bx, by, Math.round(12 * dens), -rot * 1.25, baseSpd * 1.26, colB);
      }
      if (beat(26, 6)) {
        emitRing(bounceOrb, bx, by, Math.round(14 * dens), aim + t * 0.03, baseSpd * 1.12, 0xfacc15);
      }
      if (beat(42, 14)) {
        emitRing(pauseAim, bx, by, 16, t * 0.06, baseSpd * 1.28, 0x38bdf8);
      }
      if (beat(78, 22)) {
        const rays = rage ? 10 : 8;
        for (let i = 0; i < rays; i++) {
          spawnHostileLaser(host, bx, by, aim + (i / rays) * Math.PI * 2, 1500, 20, 0xffffff, colors[i % colors.length]!, 38, 34, 14);
        }
      }
      break;
    }
  }
}

function spawnHostileLaser(
  host: TouhouDirectorHost,
  x: number,
  y: number,
  angle: number,
  length: number,
  width: number,
  coreColor: number,
  rimColor: number,
  warmupTicks: number,
  activeTicks: number,
  fadeTicks: number,
): void {
  const x2 = x + Math.cos(angle) * length;
  const y2 = y + Math.sin(angle) * length;
  host.spawnBeamRow(
    BEAM_REFRACT,
    x,
    y,
    x2,
    y2,
    width,
    0,
    coreColor,
    rimColor,
    warmupTicks,
    activeTicks,
    fadeTicks,
    host.rng.stream('vfx').nextU32(),
    0,
    0,
    BEAM_FLAG_HOSTILE_LETHAL,
  );
}

function stepTouhouBossChoreography(host: TouhouDirectorHost, row: number, phase: BossPhaseDef, t: number): void {
  const sec = t / 60;
  const style = phase.choreo ?? 'figure8';
  let tx = ARENA_WIDTH * 0.5;
  let ty = ARENA_HEIGHT * 0.22;

  if (style === 'center_anchor') {
    tx = ARENA_WIDTH * 0.5 + Math.sin(sec * 0.55) * 48;
    ty = ARENA_HEIGHT * 0.21 + Math.cos(sec * 0.85) * 20;
  } else if (style === 'pendulum') {
    tx = ARENA_WIDTH * 0.5 + Math.sin(sec * 0.9) * (ARENA_WIDTH * 0.28);
    ty = ARENA_HEIGHT * 0.21 + Math.abs(Math.sin(sec * 0.9)) * 42;
  } else if (style === 'bouncy_arc') {
    tx = ARENA_WIDTH * 0.5 + Math.sin(sec * 1.15) * (ARENA_WIDTH * 0.30);
    ty = ARENA_HEIGHT * 0.22 - Math.abs(Math.sin(sec * 2.3)) * 55 + 25;
  } else if (style === 'aggressive_lunge') {
    const lunge = Math.pow(Math.max(0, Math.sin(sec * 0.85)), 3);
    tx = ARENA_WIDTH * 0.5 + Math.sin(sec * 1.25) * (ARENA_WIDTH * 0.29);
    ty = ARENA_HEIGHT * 0.20 + lunge * 165;
  } else if (style === 'twin_sway') {
    tx = ARENA_WIDTH * 0.5 + Math.sin(sec * 0.72) * (ARENA_WIDTH * 0.20);
    ty = ARENA_HEIGHT * 0.22 + Math.cos(sec * 1.44) * 34;
  } else if (style === 'rage_orbit') {
    tx = ARENA_WIDTH * 0.5 + Math.sin(sec * 1.1) * (ARENA_WIDTH * 0.26);
    ty = ARENA_HEIGHT * 0.23 + Math.sin(sec * 2.2) * 58;
  } else {
    // figure8
    tx = ARENA_WIDTH * 0.5 + Math.sin(sec * 0.8) * (ARENA_WIDTH * 0.26);
    ty = ARENA_HEIGHT * 0.22 + Math.sin(sec * 1.6) * 52;
  }

  const dx = tx - host.enemies.x[row]!;
  const dy = ty - host.enemies.y[row]!;
  host.enemies.vx[row] = dx * 2.8;
  host.enemies.vy[row] = dy * 2.8;
  host.enemies.x[row] = host.enemies.x[row]! + host.enemies.vx[row]! * (1 / 60);
  host.enemies.y[row] = host.enemies.y[row]! + host.enemies.vy[row]! * (1 / 60);
}

/** Backwards-compatible wrapper for legacy callers. */
export function fireTouhouBossPatternForWorld(host: TouhouDirectorHost, row: number): void {
  stepTouhouBossTickForWorld(host, row);
}
