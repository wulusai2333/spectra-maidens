import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_PULSE_RING,
  bigAdd,
  bigCompare,
  bigFromNumber,
  bigMulScalar,
  bigPowBase,
  bigSub,
  bigToNumber,
  BoundedRing,
  FIXED_DT,
  formatBigNum,
  RngBank,
  type BigNum,
  type CueEvent,
  type RenderSnapshot,
} from '@danmaku/core';
import { type BeamCombatHost } from './beams-and-payloads';
import {
  damagePlayerForWorld,
  stepWorldCollisions,
  triggerBulletPayloadsForWorld,
} from './combat-collision';
import { WaveDirector } from './director';
import { detonateKamikazeForWorld, stepMotionsForWorld } from './enemy-combat';
import { EvolutionManager } from './evolution';
import { buildHudTelemetryForWorld } from './hud-telemetry';
import {
  PICKUP_BOMB_PIECE,
  PICKUP_GP_ORB,
  PICKUP_LIFE_PIECE,
  PICKUP_POINT,
  PICKUP_POWER_BIG,
  PICKUP_POWER_SMALL,
  PICKUP_PURIFY_ORB,
  PickupTable,
  type PickupKind,
} from './pickups';
import {
  calcPrestigeReward,
  computePrestigeModifiers,
  createDefaultPrestigeState,
  getPrestigeUpgradeCost,
  PRESTIGE_UNLOCK_DEPTH,
  PRESTIGE_UPGRADE_DEFS,
  type PrestigeState,
  type PrestigeUpgradeKey,
} from './prestige';
import {
  chooseAscendedRewardForWorld,
  chooseEvolutionForWorld,
  exportSaveStateForWorld,
  hasImportantEvolutionPendingForWorld,
  importSaveStateForWorld,
  manualUpgradeSignatureForWorld,
  manualUpgradeWeaponForWorld,
  MAX_ASCENDED_WEAPONS,
  openBossAscendedCeremonyForWorld,
  openEvolutionModalForWorld,
  stepProgressionAndAutoGrowthForWorld,
} from './progression-save';
import {
  ENEMY_TRAIT_KAMIKAZE_BURST,
  ENEMY_TRAIT_ORBIT_GUARD,
  ENEMY_TRAIT_REFLECT_CYCLE,
  ENEMY_TRAIT_SPLIT_ON_DEATH,
  type CompiledCatalog,
} from './registries';
import { publishWorldSnapshot, shiftHexHue } from './snapshot-publisher';
import {
  ANCHOR_PRISM_CRYSTAL,
  AnchorTable,
  BEAM_FLAG_HOSTILE_LETHAL,
  BeamTable,
  BFLAG_BOSS_BULLET,
  BFLAG_CANCEL_HOSTILE,
  BFLAG_GROW_RADIUS,
  BFLAG_RETURN_BUFF,
  BulletTable,
  EnemyTable,
} from './tables';
import {
  convertHostileBulletsToPointsForWorld,
  executeTouhouMissForWorld,
  fireTouhouBossPatternForWorld,
  getActiveTouhouPhaseDef,
  grantTouhouScoreForWorld,
  onTouhouBossPhaseClearedForWorld,
  proceedNextTouhouStageForWorld,
  spawnTouhouBossForWorld,
  stepSharedPickupsForWorld,
  stepTouhouOptionsForWorld,
  stepTouhouPlayerFireForWorld,
  stepTouhouStageDirectorForWorld,
  triggerTouhouBombForWorld,
} from './touhou-director';
import {
  createInitialTouhouState,
  EXTRA_TOUHOU_STAGE_INDEX,
  findSpellById,
  getTouhouStageScript,
  resolveTouhouPreFightDialogue,
  ROSTER_CHARACTER_IDS,
  rosterSpriteSlot,
  TOUHOU_DIFFICULTIES,
  TOUHOU_RESPAWN_FLY_TICKS,
  TOUHOU_RESPAWN_INVULN_TICKS,
  TOUHOU_STAGE_SCRIPTS,
  type BossStageScript,
  type TouhouDifficulty,
  type TouhouRuntimeState,
} from './touhou-mode';
import type {
  AutoPlayPreset,
  BuffStrategy,
  CharacterCombatDef,
  EvolutionChoiceCard,
  EvolutionMode,
  GameMode,
  GameSaveState,
  HudTelemetry,
  LabRuleSim,
  WeaponBranchDef,
} from './types';
import {
  resolveMergedOrbitalConfig as resolveMergedOrbitalConfigHelper,
  stepWeaponsAndAnchorsForWorld,
} from './weapon-systems';

const FALLBACK_CHARACTER_DEF: CharacterCombatDef = {
  id: 'deepseek',
  displayName: 'DeepSeek 鲸鱼娘',
  title: '深渊思考 · MoE 稀疏行者',
  archetype: 'precision_needle',
  themeColor: 0x38bdf8,
  secondaryColor: 0x67e8f9,
  summary: '标准精准直针与追踪子机。',
  touhou: {
    highSpeedMove: 480,
    focusMove: 215,
    shotIntervalTicks: 5,
    mainBulletId: 'bullet.pulse_rice',
    optionBulletId: 'bullet.shrine_talisman',
    focusOptionBulletId: 'bullet.pulse_rice',
    mainDmgBase: 30,
    mainDmgPerTier: 6,
    optDmgHigh: 19,
    optDmgFocus: 26,
    highSpeedSpreadRad: 0.42,
    lowSpeedSpreadRad: 0.11,
    optionFormation: 'wing',
    bombName: '幻想棱镜 · 灵击解放',
    bombStyle: 'chrono_nova',
    bombColorHex: 0x38bdf8,
  },
  incremental: {
    signatureWeaponName: '鲸潮分裂针',
    signatureShortName: '鲸潮针',
    signatureDescription: '深海蓝白精准主炮。',
    bulletId: 'bullet.pulse_rice',
    emitterId: 'emit.aimed_fan',
    baseDamage: 24,
    damageGrowthPerLevel: 1.22,
    fireIntervalTicks: 16,
    hardMinCdTicks: 11,
    baseCount: 3,
    maxCount: 7,
    speed: 960,
    spreadRad: 0.3,
    sfxCue: 'sfx.shot_pulse',
    passiveTag: '擦弹超载 +25%',
    passiveKind: 'graze_charge',
    recommendedSubIds: ['weapon.starlight_pulse', 'weapon.crimson_seeker', 'weapon.spirit_orbs'],
  },
};

export interface PlayerInputState {
  moveX: number; // -1..1
  moveY: number; // -1..1
  focus: boolean; // Shift slow precision mode + hitbox visible!
  dragActive: boolean;
  dragDeltaX: number;
  dragDeltaY: number;
  triggerOverdrive: boolean;
  confirmAction?: boolean; // Z / Enter (advance dialogue / confirm)
}

export interface WorldConfig {
  readonly seed?: number;
  readonly mode?: GameMode;
  readonly touhouDifficulty?: TouhouDifficulty;
  readonly playerBulletCapacity?: number;
  readonly enemyBulletCapacity?: number;
  readonly enemyCapacity?: number;
  readonly beamCapacity?: number;
}

export interface WeaponRuntimeState {
  owned: boolean;
  enabled: boolean;
  level: number;
  /** Bitmask of unlocked/active promotion branches — cumulative, NEVER overwrites! */
  branchMask: number;
  cooldown: number;
  volleyCount: number;
  deployTimer: number;
}

/**
 * Deterministic 60Hz Fixed-Timestep Simulation World.
 * Completely decoupled from WebGL / DOM / Audio — produces only RenderSnapshot + CueEvents + HudTelemetry.
 */
export class GameWorld {
  readonly catalog: CompiledCatalog;
  readonly rng: RngBank;
  readonly playerBullets: BulletTable;
  readonly enemyBullets: BulletTable;
  readonly enemies: EnemyTable;
  readonly beams: BeamTable;
  readonly anchors: AnchorTable;
  readonly pickups = new PickupTable(512);
  /** @internal */ readonly cues = new BoundedRing<CueEvent>(512);

  tick = 0;
  mode: GameMode;
  labRuleSim: LabRuleSim = 'invuln';
  paused = false;

  // Player state
  playerCharacterId = 'deepseek';
  playerX = ARENA_WIDTH * 0.5;
  playerY = ARENA_HEIGHT * 0.78;
  readonly playerHitboxRadius = 3.2;
  readonly playerGrazeRadius = 52;
  playerFocus = false;
  playerTilt = 0;
  invulnTicks = 0;
  /** @internal */ readonly optionPosX = new Float32Array(4);
  /** @internal */ readonly optionPosY = new Float32Array(4);
  /** @internal */ optionCountVisible = 0;

  // Character Signature Main Weapon (Incremental v3 Slot 0, always active!)
  signatureLevel = 1;
  /** @internal */ signatureCooldown = 0;
  /** @internal */ signatureVolleyCount = 0;
  /** @internal */ signatureDmgM = 0;
  /** @internal */ signatureDmgE = 0;
  /** @internal */ lastSignatureCdTicks = 16;
  /** @internal */ lastSignatureOverflowMul = 1.0;

  // Graze & Overdrive Ritual + Return-Boomerang Resonance Buff
  grazeCount = 0;
  grazeDecayTimer = 0;
  grazeMult = 1.0;
  overdriveEnergy = 0; // 0..100
  overdriveTicks = 0;
  autoOverdrive = true;
  moonBuffTicks = 0;
  /** @internal */ collapseWellCooldown = 0;

  // Endless Incremental Progression (Every 50 / 100 depth = Grand Milestone!)
  depth = 1;
  depthKills = 0;
  depthStayTicks = 0;
  farmCurrentDepth = false;
  hitWarnCount = 0;
  ceasefireTicks = 0;
  ceasefireTotalTicks = 180;
  purifyMagnetTicks = 0;
  /** @internal */ grazeCleanseAccum = 0;
  prestige: PrestigeState = createDefaultPrestigeState();
  touhou: TouhouRuntimeState = createInitialTouhouState('normal');
  /** @internal */ touhouShotCd = 0;
  /** @internal */ runMilestonesCleared = 0;
  totalKills = 0;
  level = 1;
  xp = 0;
  xpNext = 35;
  gp: BigNum = { m: 0, e: 0 };
  totalDamage: BigNum = { m: 0, e: 0 };
  recentDamageWindow: BigNum = { m: 0, e: 0 };
  dpsEstimate: BigNum = { m: 0, e: 0 };
  targetWeaponIdx = -1;
  autoPlayPreset: AutoPlayPreset = 'core_carry';
  autoEvolutionMode: EvolutionMode = 'important';
  buffStrategy: BuffStrategy = 'offense';
  /** @internal */ lastImportantModalTick = -9999;
  pendingAscendedChoices: readonly EvolutionChoiceCard[] | null = null;
  momentumStreak = 0;
  lastAutoPurchaseText = '等待首笔自动投资…';

  // Wave Director, Evolution Manager & Boss State
  readonly director = new WaveDirector();
  readonly evolution = new EvolutionManager();
  /** @internal */ activeBossRow = -1;
  /** @internal */ activeEliteCount = 0;
  milestoneBonusMult = 1.0;
  spellBannerText = '';
  spellBannerTicks = 0;

  // Presentation camera feedback
  /** @internal */ screenShake = 0;
  /** @internal */ edgeFlashColor = 0x38bdf8;
  /** @internal */ edgeFlashAlpha = 0;

  // Weapon runtime array & per-weapon cumulative BigNum damage tracking
  /** @internal */ readonly weaponStates: WeaponRuntimeState[];
  /** @internal */ readonly weaponLastEffectiveCd: Float32Array;
  /** @internal */ readonly weaponDmgM: Float64Array;
  /** @internal */ readonly weaponDmgE: Int32Array;
  /** @internal */ readonly activeSynergies: boolean[];

  // Career stats & cleared milestone badges (50/100/150/200...)
  maxDepthReached = 1;
  maxGrazeCount = 0;
  totalKillsAllTime = 0;
  readonly milestonesCleared = new Set<number>();

  // Sandbox wave & durability controls
  sandboxAutoSpawn = true;
  sandboxHpScale = 1.0;
  sandboxFormation:
    | 'mixed'
    | 'swarm'
    | 'elite'
    | 'boss'
    | 'boss100'
    | 'boss150'
    | 'boss200'
    | 'boss_sugar'
    | 'boss_derp'
    | 'shield_sniper'
    | 'portal_blink'
    | 'dummies' = 'mixed';

  // Pre-allocated scratch BigNums, compact active-enemy buffers & reusable host adapters (Zero-GC hot path!)
  /** @internal */ readonly tmpA: BigNum = { m: 0, e: 0 };
  /** @internal */ readonly tmpB: BigNum = { m: 0, e: 0 };
  /** @internal */ readonly aeRow = new Int32Array(1024);
  /** @internal */ readonly aeX = new Float64Array(1024);
  /** @internal */ readonly aeY = new Float64Array(1024);
  /** @internal */ readonly aeR = new Float32Array(1024);
  /** @internal */ readonly aeHandle = new Float64Array(1024);
  private readonly directorApi: {
    depth: number;
    enemyCount: number;
    activeBossRow: number;
    activeEliteGateCount: number;
    tempoMul: number;
    spawnById: (enemyId: string, x: number, y: number, elite: boolean, p0?: number, p1?: number, p2?: number) => number;
    linkChain: (prevRow: number, nextRow: number) => void;
    markBossRow: (row: number) => void;
    onBossWarning: (bossName: string) => void;
  };
  private readonly beamHostCache: {
    enemies: EnemyTable;
    beams: BeamTable;
    anchors: AnchorTable;
    tick: number;
    rng: ReturnType<RngBank['stream']>;
    prismTeslaSynergyActive: boolean;
    prismCanopySynergyActive: boolean;
    bonusSplitCount: number;
    damageEnemy: BeamCombatHost['damageEnemy'];
    pushCue: BeamCombatHost['pushCue'];
    spawnCrystalOnKill: BeamCombatHost['spawnCrystalOnKill'];
    spawnBeamRow: BeamCombatHost['spawnBeamRow'];
  };

  constructor(catalog: CompiledCatalog, config: WorldConfig = {}) {
    this.catalog = catalog;
    this.rng = new RngBank(config.seed ?? 2026);
    this.mode = config.mode ?? 'sandbox';
    this.playerBullets = new BulletTable(config.playerBulletCapacity ?? 16384);
    this.enemyBullets = new BulletTable(config.enemyBulletCapacity ?? 4096);
    this.enemies = new EnemyTable(config.enemyCapacity ?? 1024);
    this.beams = new BeamTable(config.beamCapacity ?? 4096);
    this.anchors = new AnchorTable(128);

    this.directorApi = {
      depth: 1,
      enemyCount: 0,
      activeBossRow: -1,
      activeEliteGateCount: 0,
      tempoMul: 1,
      spawnById: (enemyId: string, x: number, y: number, elite: boolean, p0 = 0, p1 = 0, p2 = 0) => {
        const idx = this.catalog.enemyById.get(enemyId) ?? 0;
        return this.spawnEnemyByIndex(idx, x, y, elite, p0, p1, p2);
      },
      linkChain: (prevRow: number, nextRow: number) => {
        if (prevRow >= 0 && nextRow >= 0 && this.enemies.pool.alive[prevRow] === 1 && this.enemies.pool.alive[nextRow] === 1) {
          this.enemies.chainPrevHandle[nextRow] = this.enemies.pool.handleOf(prevRow);
        }
      },
      markBossRow: (row: number) => {
        this.activeBossRow = row;
      },
      onBossWarning: (bossName: string) => {
        this.spellBannerText = `WARNING · ${bossName}`;
        this.spellBannerTicks = 290;
        this.cues.push({
          kind: 'sfx.major_warning',
          x: ARENA_WIDTH * 0.5,
          y: 220,
          radius: 0,
          color: 0xff3b5c,
          intensity: 1.2,
          priority: 0,
        });
      },
    };

    this.beamHostCache = {
      enemies: this.enemies,
      beams: this.beams,
      anchors: this.anchors,
      tick: 0,
      rng: this.rng.stream('beams'),
      prismTeslaSynergyActive: false,
      prismCanopySynergyActive: false,
      bonusSplitCount: 0,
      damageEnemy: (row, dm, de, wIdx, shock) => this.damageEnemy(row, dm, de, wIdx, shock),
      pushCue: (cue) => this.cues.push(cue),
      spawnCrystalOnKill: (cx, cy, dm, de, wIdx) => {
        // Prism Kaleidoscope highlight: slain target leaves a 0.6s floating prism crystal for relay reflection!
        this.spawnAnchor(ANCHOR_PRISM_CRYSTAL, cx, cy, 24, 36, 36, 0xfef08a, dm, de, wIdx, 0, 1, 0);
      },
      spawnBeamRow: (k, x1, y1, x2, y2, w, rad, cc, rc, warm, act, fade, seed, dt, jit, fl) =>
        this.spawnBeamRow(k, x1, y1, x2, y2, w, rad, cc, rc, warm, act, fade, seed, dt, jit, fl),
    };

    this.weaponStates = catalog.weapons.map((w, idx) => ({
      owned: idx === 0 || (this.mode === 'sandbox' && (w.category === 'signature' || idx < 3)),
      enabled: idx === 0 || (this.mode === 'sandbox' && (w.category === 'signature' || idx < 3)),
      level: this.mode === 'sandbox' ? 12 : 1,
      branchMask: 1, // Branch 0 active by default; additional branches stack cumulatively!
      cooldown: (idx * 7) % 15,
      volleyCount: 0,
      deployTimer: 40,
    }));
    this.weaponLastEffectiveCd = new Float32Array(catalog.weapons.length);
    for (let i = 0; i < catalog.weapons.length; i++) {
      const w = catalog.weapons[i]!;
      this.weaponLastEffectiveCd[i] = w.slotClass === 'ascended' ? (w.ascendedBaseCdTicks ?? 220) : w.fireIntervalTicks;
    }
    this.weaponDmgM = new Float64Array(catalog.weapons.length);
    this.weaponDmgE = new Int32Array(catalog.weapons.length);
    this.activeSynergies = catalog.synergies.map(() => false);
    this.recomputeSynergies();

    if (config.touhouDifficulty) {
      this.touhou = createInitialTouhouState(config.touhouDifficulty);
    }
    if (this.mode === 'sandbox') {
      // Seed an immediate dazzling target wave so first frame has action!
      this.spawnSandboxFormation('mixed');
    } else if (this.mode === 'touhou') {
      this.reset('touhou', config.touhouDifficulty ?? 'normal');
    } else if (this.mode === 'arcade') {
      this.reset('arcade');
    }
  }

  // ---- Public Control / Three-Pillar Mode API ----

  getActiveCharacter(): CharacterCombatDef {
    const idx = this.catalog.characterById.get(this.playerCharacterId);
    if (idx !== undefined) return this.catalog.characters[idx]!;
    return this.catalog.characters[0] ?? FALLBACK_CHARACTER_DEF;
  }

  setPlayerCharacter(id: string): void {
    const nextId = this.catalog.characterById.has(id) ? id : (this.catalog.characters[0]?.id ?? 'deepseek');
    if (this.playerCharacterId === nextId) return;
    this.playerCharacterId = nextId;
    this.optionPosX.fill(0);
    this.optionPosY.fill(0);
    this.signatureCooldown = 0;
  }

  getSubWeaponCap(): number {
    if (this.mode !== 'arcade') return 12;
    if (this.depth >= 20) return 3;
    if (this.depth >= 8) return 2;
    return 1;
  }

  getAscendedWeaponCap(): number {
    if (this.mode !== 'arcade') return MAX_ASCENDED_WEAPONS;
    return Math.min(MAX_ASCENDED_WEAPONS, this.runMilestonesCleared);
  }

  /** @internal */ countEquippedBySlotClass(slotClass: 'sub' | 'ascended'): number {
    let count = 0;
    for (let i = 0; i < this.catalog.weapons.length; i++) {
      const st = this.weaponStates[i]!;
      if (!st.owned || !st.enabled) continue;
      const cls = this.catalog.weapons[i]!.slotClass ?? 'sub';
      if (cls === slotClass) count++;
    }
    return count;
  }

  /** @internal */ getWeaponLockReason(idx: number): string | undefined {
    if (this.mode !== 'arcade') return undefined;
    const def = this.catalog.weapons[idx]!;
    const st = this.weaponStates[idx]!;
    if (st.owned && st.enabled) return undefined;
    const cls = def.slotClass ?? 'sub';
    if (cls === 'ascended') {
      const cap = this.getAscendedWeaponCap();
      if (cap <= 0) return '突破 50 层大 Boss 解锁';
      if (this.countEquippedBySlotClass('ascended') >= cap) {
        const nextBoss = (cap + 1) * 50;
        return cap >= MAX_ASCENDED_WEAPONS
          ? `进阶槽已满 (${cap}/${MAX_ASCENDED_WEAPONS})`
          : `进阶槽满 (${cap}/${MAX_ASCENDED_WEAPONS}) · 过 ${nextBoss} 层 Boss +1`;
      }
      return undefined;
    }
    const subCap = this.getSubWeaponCap();
    if (this.countEquippedBySlotClass('sub') >= subCap) {
      if (subCap < 3) {
        const nextUnlock = subCap === 1 ? 8 : 20;
        return `副武槽满 (${subCap}/3) · ${nextUnlock} 层解锁下一槽`;
      }
      return '副武槽已满 (3/3 · 可先卸下已装备副武)';
    }
    return undefined;
  }

  /** @internal */ isTouhouRulesActive(): boolean {
    return this.mode === 'touhou' || (this.mode === 'sandbox' && (this.labRuleSim === 'touhou' || this.touhou.practiceSpellId !== null));
  }

  reset(mode: GameMode = this.mode, touhouDifficulty: TouhouDifficulty = this.touhou.difficulty): void {
    this.mode = mode;
    this.tick = 0;
    this.paused = false;
    this.rng.reset();
    this.playerBullets.pool.clear();
    this.enemyBullets.pool.clear();
    this.enemies.pool.clear();
    this.beams.pool.clear();
    this.anchors.pool.clear();
    this.pickups.clear();
    this.cues.clear();

    this.playerX = ARENA_WIDTH * 0.5;
    this.playerY = ARENA_HEIGHT * 0.78;
    this.invulnTicks = 0;
    this.hitWarnCount = 0;
    this.ceasefireTicks = 0;
    this.purifyMagnetTicks = 0;
    this.grazeCleanseAccum = 0;
    this.farmCurrentDepth = false;
    this.runMilestonesCleared = 0;
    this.touhouShotCd = 0;
    this.optionPosX.fill(0);
    this.optionPosY.fill(0);
    this.optionCountVisible = 0;
    this.grazeCount = 0;
    this.grazeMult = 1.0;
    this.overdriveEnergy = mode === 'sandbox' ? 100 : 0;
    this.overdriveTicks = 0;
    this.moonBuffTicks = 0;
    this.collapseWellCooldown = 0;

    this.depth = 1;
    this.depthKills = 0;
    this.depthStayTicks = 0;
    this.totalKills = 0;
    this.level = 1;
    this.xp = 0;
    this.xpNext = 35;
    this.gp.m = 0; this.gp.e = 0;
    this.totalDamage.m = 0; this.totalDamage.e = 0;
    this.dpsEstimate.m = 0; this.dpsEstimate.e = 0;
    this.weaponDmgM.fill(0);
    this.weaponDmgE.fill(0);
    this.signatureDmgM = 0;
    this.signatureDmgE = 0;
    this.signatureCooldown = 0;
    this.signatureVolleyCount = 0;
    this.lastSignatureOverflowMul = 1.0;
    this.targetWeaponIdx = -1;
    this.lastImportantModalTick = -9999;
    this.pendingAscendedChoices = null;
    this.momentumStreak = 0;
    this.lastAutoPurchaseText = '等待首笔自动投资…';
    this.director.reset();
    this.evolution.reset();
    this.activeBossRow = -1;
    this.activeEliteCount = 0;
    this.milestoneBonusMult = 1.0;
    this.spellBannerText = '';
    this.spellBannerTicks = 0;

    if (mode === 'touhou') {
      this.touhou = createInitialTouhouState(touhouDifficulty);
      const st = TOUHOU_STAGE_SCRIPTS[0]!;
      this.spellBannerText = `${st.stageTitle} · ${st.stageSubtitle}`;
      this.spellBannerTicks = 135;
      return;
    }

    // Clear all Touhou runtime timers/practice state cleanly when leaving Touhou or Spell Practice
    this.touhou = createInitialTouhouState(touhouDifficulty);
    if (mode === 'sandbox') {
      this.labRuleSim = 'invuln';
      this.sandboxAutoSpawn = true;
    }

    const prestigeMods = computePrestigeModifiers(this.prestige);
    this.signatureLevel = 1 + prestigeMods.startWeaponLevelBonus;
    const ch = this.getActiveCharacter();
    this.lastSignatureCdTicks = ch.incremental.fireIntervalTicks;
    // Choose 1 crisp starter sub-weapon matching the character's recommended affinity (Slot 1/1 at Depth 1)
    let starterSubIdx = -1;
    if (mode === 'arcade') {
      for (const recId of ch.incremental.recommendedSubIds) {
        const idx = this.catalog.weaponById.get(recId);
        if (idx !== undefined && (this.catalog.weapons[idx]!.slotClass ?? 'sub') === 'sub') {
          starterSubIdx = idx;
          break;
        }
      }
      if (starterSubIdx < 0) {
        starterSubIdx = this.catalog.weapons.findIndex((w) => (w.slotClass ?? 'sub') === 'sub');
      }
    }

    let ascendedOrdinal = 0;
    for (let i = 0; i < this.weaponStates.length; i++) {
      const w = this.catalog.weapons[i]!;
      const st = this.weaponStates[i]!;
      const isAscended = (w.slotClass ?? 'sub') === 'ascended';
      if (mode === 'sandbox') {
        const defaultOn = w.category === 'signature' || i === 2 || i === 5; // Prism + Tesla + Pulse + Sakura!
        st.owned = true;
        st.enabled = defaultOn;
        st.level = 15;
        st.branchMask = 1; // Branch 0 enabled; player can stack any/all branches in Sandbox!
        st.cooldown = (i * 5) % 12;
      } else {
        st.owned = i === starterSubIdx;
        st.enabled = st.owned;
        st.level = st.owned ? 1 + prestigeMods.startWeaponLevelBonus : 1;
        st.branchMask =
          w.branches[0]?.attackKind === 'bullet_emitter' ||
          w.branches[0]?.attackKind === 'orbital_ring' ||
          w.branches[0]?.attackKind === 'singularity' ||
          w.branches[0]?.attackKind === 'pulse_wave'
            ? 1
            : 0;
        // Stagger Ascended weapons so multiple Boss-unlocked ultimates take turns instead of flashing together!
        st.cooldown = isAscended ? (40 + (ascendedOrdinal++) * 55) : ((i * 7) % 14);
      }
      this.weaponLastEffectiveCd[i] = isAscended && mode === 'arcade'
        ? (w.ascendedBaseCdTicks ?? 220)
        : w.fireIntervalTicks;
      st.volleyCount = 0;
      st.deployTimer = 30;
    }
    this.recomputeSynergies();
    if (mode === 'sandbox') {
      this.spawnSandboxFormation(this.sandboxFormation);
    }
  }

  setFarmCurrentDepth(farm: boolean): void {
    this.farmCurrentDepth = farm;
  }

  setLabRuleSim(sim: LabRuleSim): void {
    this.labRuleSim = sim;
    this.overdriveTicks = 0;
    this.invulnTicks = 0;
    if (sim === 'touhou') {
      this.touhou = createInitialTouhouState(this.touhou.difficulty);
      this.touhou.power = 4.0;
      this.touhou.lives = 5;
      this.touhou.bombs = 5;
    } else {
      this.hitWarnCount = 0;
      this.ceasefireTicks = 0;
      this.touhou = createInitialTouhouState(this.touhou.difficulty);
    }
  }

  buyPrestigeUpgrade(key: PrestigeUpgradeKey): boolean {
    const def = PRESTIGE_UPGRADE_DEFS.find((d) => d.key === key);
    if (!def) return false;
    const cur = this.prestige.upgrades[key] ?? 0;
    if (cur >= def.maxLevel) return false;
    const cost = getPrestigeUpgradeCost(def, cur);
    if (this.prestige.shards < cost) return false;
    this.prestige.shards -= cost;
    this.prestige.upgrades[key] = cur + 1;
    this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: def.colorHex, intensity: 1.15, priority: 0 });
    return true;
  }

  performPrestigeRebirth(): number {
    if (this.mode !== 'arcade') return 0;
    const reward = calcPrestigeReward(this.depth, this.runMilestonesCleared);
    if (reward <= 0) return 0;
    this.prestige.shards += reward;
    this.prestige.totalShardsEarned += reward;
    this.prestige.rebirthCount++;
    this.reset('arcade');
    this.spellBannerText = `✦ 棱镜重构完成！获得 ${reward} 棱镜结晶`;
    this.spellBannerTicks = 160;
    this.cues.push({ kind: 'sfx.extend_fanfare', x: this.playerX, y: this.playerY, radius: 0, color: 0xfacc15, intensity: 1.2, priority: 0 });
    return reward;
  }

  /** Launches Hidden Extra Stage 7 (深夜降智星海 · 降智龙 & 糖包)! */
  startTouhouExtraStage(difficulty: TouhouDifficulty = 'lunatic'): void {
    this.reset('touhou', difficulty);
    this.touhou.stageIndex = EXTRA_TOUHOU_STAGE_INDEX;
    this.touhou.stagePhase = 'stage_intro';
    this.touhou.stagePhaseTicks = 0;
    this.touhou.lives = 3;
    this.touhou.bombs = 3;
    this.touhou.power = 2.0;
    const extraStage = getTouhouStageScript(EXTRA_TOUHOU_STAGE_INDEX);
    this.spellBannerText = `${extraStage.stageTitle} · ${extraStage.stageSubtitle}`;
    this.spellBannerTicks = 180;
  }

  /** Launches a single Touhou Spell Card (Main 18 or Hidden Extra 8) directly inside Lab for focused practice! */
  startSpellPractice(spellId: string, difficulty: TouhouDifficulty = 'normal'): boolean {
    const found = findSpellById(spellId);
    if (!found) return false;
    this.reset('sandbox');
    this.labRuleSim = 'touhou';
    this.sandboxAutoSpawn = false;
    this.enemies.pool.clear();
    this.enemyBullets.pool.clear();
    this.beams.pool.clear();
    this.pickups.clear();
    this.touhou = createInitialTouhouState(difficulty);
    this.touhou.practiceSpellId = spellId;
    this.touhou.practiceIsMidboss = Boolean(found.isMidbossPractice);
    this.touhou.stageIndex = found.stageIndex;
    this.touhou.power = 4.0;
    this.touhou.lives = 6;
    this.touhou.bombs = 5;
    this.touhou.stagePhase = 'boss';
    this.touhou.bossPhaseIndex = found.phaseIndex;
    this.spawnTouhouBoss(found.stage, found.phaseIndex, Boolean(found.isMidbossPractice));
    return true;
  }

  advanceTouhouDialogue(): void {
    if (this.mode !== 'touhou') return;
    if (this.touhou.stagePhase === 'dialogue') {
      const stage = getTouhouStageScript(this.touhou.stageIndex);
      const lines = resolveTouhouPreFightDialogue(stage, this.playerCharacterId);
      this.touhou.dialogueLineIdx++;
      if (this.touhou.dialogueLineIdx >= lines.length) {
        this.touhou.stagePhase = 'boss';
        this.touhou.stagePhaseTicks = 0;
        this.touhou.bossPhaseIndex = 0;
        this.spawnTouhouBoss(stage, 0, false);
      }
    } else if (this.touhou.stagePhase === 'stage_clear') {
      this.proceedNextTouhouStage();
    }
  }

  continueTouhouRun(): boolean {
    if (this.mode !== 'touhou' || this.touhou.stagePhase !== 'game_over') return false;
    const cfg = TOUHOU_DIFFICULTIES[this.touhou.difficulty];
    this.touhou.continued = true;
    this.touhou.continueCount++;
    this.touhou.score = 0;
    this.touhou.scoreExtendIdx = 0;
    this.touhou.lives = cfg.startLives;
    this.touhou.bombs = cfg.startBombs;
    this.touhou.power = 4.0;
    this.touhou.deathbombTicks = 0;
    this.touhou.respawnFlyTicks = 0;
    this.invulnTicks = TOUHOU_RESPAWN_INVULN_TICKS;
    this.enemyBullets.pool.clear();
    const bMax = this.beams.pool.maxRow;
    for (let b = 0; b < bMax; b++) {
      if (this.beams.pool.alive[b] === 0) continue;
      if ((this.beams.flags[b]! & BEAM_FLAG_HOSTILE_LETHAL) !== 0) {
        this.beams.pool.freeRow(b);
      }
    }
    const prevPhase = this.touhou.preGameOverPhase;
    this.touhou.preGameOverPhase = null;
    const midbossAlive =
      this.touhou.midbossRow >= 0 && this.enemies.pool.alive[this.touhou.midbossRow] === 1;
    const mainBossAlive =
      this.activeBossRow >= 0 &&
      this.activeBossRow !== this.touhou.midbossRow &&
      this.enemies.pool.alive[this.activeBossRow] === 1;
    this.touhou.stagePhase = midbossAlive
      ? 'midboss'
      : mainBossAlive
        ? 'boss'
        : (prevPhase && prevPhase !== 'game_over' ? prevPhase : 'wave_late');
    this.spellBannerText = 'CONTINUE · 满火力再战！';
    this.spellBannerTicks = 120;
    return true;
  }

  drainTouhouArchiveEvents(): { seen: string[]; captured: string[] } {
    const seen = this.touhou.newlySeenSpells.splice(0);
    const captured = this.touhou.newlyCapturedSpells.splice(0);
    return { seen, captured };
  }

  toggleWeapon(weaponId: string): void {
    const idx = this.catalog.weaponById.get(weaponId);
    if (idx === undefined) return;
    const st = this.weaponStates[idx]!;
    if (this.mode === 'sandbox') {
      st.owned = true;
      st.enabled = !st.enabled;
    } else if (!st.owned) {
      if (this.getWeaponLockReason(idx)) return;
      this.targetWeaponIdx = this.targetWeaponIdx === idx ? -1 : idx;
    } else if (st.enabled) {
      // Allow unequipping to free a sub/ascended slot for another weapon
      st.enabled = false;
    } else {
      if (this.getWeaponLockReason(idx)) return;
      st.enabled = true;
    }
    this.recomputeSynergies();
  }

  /**
   * Unlocks (Arcade) or toggles (Sandbox) a promotion branch bit CUMULATIVELY.
   * NEVER overwrites previously unlocked branches!
   */
  unlockWeaponBranch(weaponId: string, branchIdx: number, toggleInSandbox = false): void {
    const idx = this.catalog.weaponById.get(weaponId);
    if (idx === undefined) return;
    const def = this.catalog.weapons[idx]!;
    if (branchIdx < 0 || branchIdx >= def.branches.length) return;
    const st = this.weaponStates[idx]!;
    const bit = 1 << branchIdx;
    if (toggleInSandbox && this.mode === 'sandbox') {
      const next = st.branchMask ^ bit;
      // Keep at least one branch active for emitter/orbital/singularity weapons when toggled
      const firstKind = def.branches[0]?.attackKind;
      const needsOne = firstKind === 'bullet_emitter' || firstKind === 'orbital_ring' || firstKind === 'singularity' || firstKind === 'pulse_wave';
      st.branchMask = (next === 0 && needsOne) ? bit : next;
      st.owned = true;
      st.enabled = true;
    } else {
      st.branchMask = st.branchMask | bit;
      st.owned = true;
      if (this.mode !== 'arcade' || st.enabled || !this.getWeaponLockReason(idx)) {
        st.enabled = true;
      }
    }
    this.cues.push({
      kind: 'sfx.upgrade_chime',
      x: this.playerX,
      y: this.playerY,
      radius: 0,
      color: def.colorHex,
      intensity: 1,
      priority: 1,
    });
    this.recomputeSynergies();
  }

  /** Backward-compatible alias that permanently adds the branch without overwriting others. */
  setWeaponBranch(weaponId: string, branchIdx: number): void {
    this.unlockWeaponBranch(weaponId, branchIdx, false);
  }

  setSandboxHpScale(scale: number): void {
    this.sandboxHpScale = Math.max(0.25, Math.min(20, scale));
  }

  setAllWeaponLevels(level: number): void {
    const lv = Math.max(1, Math.min(99, Math.round(level)));
    for (const st of this.weaponStates) {
      st.level = lv;
    }
    this.recomputeSynergies();
  }

  enableAllWeapons(enabled: boolean): void {
    for (const st of this.weaponStates) {
      st.owned = true;
      st.enabled = enabled;
    }
    this.recomputeSynergies();
  }

  triggerOverdriveRitual(manualTrigger = false): boolean {
    if (this.paused) return false;
    if (this.isTouhouRulesActive()) {
      return this.triggerTouhouBomb();
    }
    if (this.overdriveTicks > 0) return false;
    if (this.mode !== 'sandbox' && this.overdriveEnergy < 100) return false;
    this.overdriveEnergy = 0;
    this.overdriveTicks = 300; // 5 full seconds of Astral Overdrive Ritual glory!
    // Active cleanse: Overdrive immediately ends Ceasefire or removes 1 Debuff warning stack!
    if (this.ceasefireTicks > 0) {
      this.ceasefireTicks = 0;
      this.hitWarnCount = 0;
      this.invulnTicks = Math.max(this.invulnTicks, 45);
      this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: this.playerY - 46, radius: 0, color: 0x38f2ff, intensity: 1.15, priority: 0, label: '✦ 秘仪解除停火!' });
    } else if (this.hitWarnCount > 0) {
      this.hitWarnCount--;
      this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: this.playerY - 46, radius: 0, color: 0x38f2ff, intensity: 1.0, priority: 1, label: '✦ 秘仪净化 -1' });
    }
    // Active-Play Reward: manual Overdrive refreshes all equipped Ascended ultimates + triggers 3s full-screen magnet!
    if (manualTrigger && this.mode === 'arcade') {
      this.purifyMagnetTicks = Math.max(this.purifyMagnetTicks, 180);
      let cascade = 0;
      for (let i = 0; i < this.catalog.weapons.length; i++) {
        const st = this.weaponStates[i]!;
        if (st.owned && st.enabled && (this.catalog.weapons[i]!.slotClass ?? 'sub') === 'ascended') {
          st.cooldown = Math.min(st.cooldown, cascade * 14);
          cascade++;
        }
      }
      this.cues.push({
        kind: 'vfx.float_text',
        x: this.playerX,
        y: this.playerY - 68,
        radius: 0,
        color: 0xfef08a,
        intensity: 1.3,
        priority: 0,
        label: cascade > 0 ? '✦ 手操秘仪 · 进阶齐射 & 磁暴!' : '✦ 手操秘仪 · 3s全屏磁力!',
      });
    }
    this.screenShake = Math.max(this.screenShake, 10);
    this.edgeFlashColor = 0xff70d9;
    this.edgeFlashAlpha = 0.28;

    // Clear hostile bullets ONLY in a personal defense zone around the player (never wipes Boss spectacle far away!)
    const cleared = this.clearHostileBullets(this.playerX, this.playerY, 240, false);
    if (cleared > 0) {
      bigFromNumber(cleared * 16 * this.depth, this.tmpA);
      bigAdd(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e, this.gp);
    }

    // Deploy giant cosmetic/buff magic sigil under player
    this.spawnBeamRow(
      BEAM_PULSE_RING,
      this.playerX,
      this.playerY,
      this.playerX,
      this.playerY,
      10,
      280,
      0xffffff,
      0xff70d9,
      0,
      18,
      20,
      this.rng.stream('vfx').nextU32(),
      0,
      0,
      1,
    );
    this.cues.push({
      kind: 'sfx.overdrive_burst',
      x: this.playerX,
      y: this.playerY,
      radius: 400,
      color: 0xff70d9,
      intensity: 1.2,
      priority: 0,
    });
    return true;
  }

  setAutoPlayPreset(preset: AutoPlayPreset): void {
    this.autoPlayPreset = preset;
  }

  /** Manually spend GP to upgrade the active Character Signature Main Weapon! */
  manualUpgradeSignature(times = 1): number {
    return manualUpgradeSignatureForWorld(this, times);
  }

  /** Manually spend GP to unlock or upgrade a Sub / Ascended weapon in Incremental Mode! */
  manualUpgradeWeapon(weaponId: string, times = 1): number {
    return manualUpgradeWeaponForWorld(this, weaponId, times);
  }

  /** Builds a celebratory 3-choice Ascended Weapon Ceremony when defeating a 50/100/150/200 Boss! */
  private openBossAscendedCeremony(): boolean {
    return openBossAscendedCeremonyForWorld(this);
  }

  /** Equips the player's chosen Ascended Ultimate from the Boss Ceremony for FREE and resumes combat! */
  chooseAscendedReward(index: number): boolean {
    return chooseAscendedRewardForWorld(this, index);
  }

  setAutoEvolutionMode(mode: EvolutionMode): void {
    this.autoEvolutionMode = mode;
  }

  setBuffStrategy(strategy: BuffStrategy): void {
    this.buffStrategy = strategy;
  }

  hasImportantEvolutionPending(): boolean {
    return hasImportantEvolutionPendingForWorld(this);
  }

  /** Open the 3-choice Evolution modal (pauses simulation cleanly unless pauseGame is false). */
  openEvolutionModal(grantSandboxCredit = false, pauseGame = true): boolean {
    return openEvolutionModalForWorld(this, grantSandboxCredit, pauseGame);
  }

  /** Select one of the 3 evolution choices (0, 1, or 2) and resume combat. */
  chooseEvolution(index: number): boolean {
    return chooseEvolutionForWorld(this, index);
  }

  spawnSandboxFormation(
    kind:
      | 'mixed'
      | 'swarm'
      | 'elite'
      | 'boss'
      | 'boss100'
      | 'boss150'
      | 'boss200'
      | 'boss_sugar'
      | 'boss_derp'
      | 'shield_sniper'
      | 'portal_blink'
      | 'dummies',
  ): void {
    this.sandboxFormation = kind;
    if (
      kind === 'dummies' ||
      kind === 'boss' ||
      kind === 'boss100' ||
      kind === 'boss150' ||
      kind === 'boss200' ||
      kind === 'boss_sugar' ||
      kind === 'boss_derp'
    ) {
      this.enemies.pool.clear();
      this.enemyBullets.pool.clear();
      this.activeBossRow = -1;
    }
    this.director.spawnSandboxPreset(kind, this.rng.stream('sandbox'), this.makeDirectorApi(), this.catalog);
  }

  /** Export clean JSON-safe Endless Arcade save state for localStorage persistence. */
  exportSaveState(): GameSaveState {
    return exportSaveStateForWorld(this);
  }

  /** Restore an Endless Arcade save snapshot safely (validates fields & resets arena cleanly). */
  importSaveState(save: GameSaveState): boolean {
    return importSaveStateForWorld(this, save);
  }

  private makeDirectorApi() {
    const api = this.directorApi;
    api.depth = this.depth;
    api.enemyCount = this.enemies.pool.count;
    api.activeBossRow = this.activeBossRow;
    api.activeEliteGateCount = this.activeEliteCount;
    api.tempoMul = this.grazeMult + (this.playerY < ARENA_HEIGHT * 0.66 ? 0.65 : 0);
    return api;
  }

  // ---- Fixed 60Hz Simulation Step ----

  step(input: PlayerInputState): void {
    if (this.paused) return;
    if (this.mode === 'touhou' && (this.touhou.stagePhase === 'game_over' || this.touhou.stagePhase === 'victory')) {
      return;
    }
    // Pause full simulation during Touhou Boss pre-fight dialogue so players can read calmly!
    if (this.mode === 'touhou' && this.touhou.stagePhase === 'dialogue') {
      if (input.confirmAction || input.triggerOverdrive) {
        this.advanceTouhouDialogue();
      }
      return;
    }
    this.tick++;
    this.depthStayTicks++;

    // Handle Touhou stage_clear confirm skip
    if (this.mode === 'touhou' && input.confirmAction) {
      if (this.touhou.stagePhase === 'stage_clear') {
        this.advanceTouhouDialogue();
      }
    }

    // 1. Player Movement (with Precision Shift Focus Mode!)
    this.stepPlayer(input);

    // Reset per-tick Boss/Elite phase damage caps at start of each tick
    const eMaxReset = this.enemies.pool.maxRow;
    for (let r = 0; r < eMaxReset; r++) {
      if (this.enemies.pool.alive[r] === 0) continue;
      this.enemies.tickDmgAccumM[r] = 0;
      this.enemies.tickDmgAccumE[r] = 0;
      this.enemies.phaseElapsedTicks[r] = this.enemies.phaseElapsedTicks[r]! + 1;
      if (this.enemies.invulnTicks[r]! > 0) {
        this.enemies.invulnTicks[r] = this.enemies.invulnTicks[r]! - 1;
      }
    }

    // 2. Auto-Defense / Ceasefire / Touhou Deathbomb & Overdrive
    this.stepDefenseAndOverdrive(input);

    // 3. Wave Director / Touhou 6-Stage Director / Sandbox Spawner
    this.stepDirector();

    // 4. Weapons, Sub-Orbitals & Battlefield Anchors (or Touhou Fixed-Power Shot)
    this.stepWeaponsAndAnchors();

    // 5. Orthogonal Motion Pipeline (Phased Bullets + Enemies + Beams)
    this.stepMotions();

    // 6. Detection & Resolution (Player Bullets vs Enemies, Enemy Bullets vs Player & Graze)
    this.stepCollisions();

    // 6.5 Shared Pickups & Top PoC Magnet Physics (Incremental & Touhou!)
    this.stepSharedPickups();

    // 7. Endless Progression & Automatic Incremental GP Growth
    this.stepProgressionAndAutoGrowth();

    // 8. Decay camera feedback, spell banner & DPS window
    if (this.spellBannerTicks > 0) this.spellBannerTicks--;
    if (this.touhou.lastSpellResultTicks > 0) this.touhou.lastSpellResultTicks--;
    this.screenShake *= 0.86;
    if (this.screenShake < 0.05) this.screenShake = 0;
    this.edgeFlashAlpha *= 0.90;
    if (this.edgeFlashAlpha < 0.005) this.edgeFlashAlpha = 0;

    if (this.tick % 30 === 0) {
      bigMulScalar(this.recentDamageWindow.m, this.recentDamageWindow.e, 2.0, this.dpsEstimate);
      this.recentDamageWindow.m = 0;
      this.recentDamageWindow.e = 0;
    }
  }

  private stepPlayer(input: PlayerInputState): void {
    // During Touhou respawn fly-in, smoothly glide avatar from bottom edge into arena
    if (this.isTouhouRulesActive() && this.touhou.respawnFlyTicks > 0) {
      this.touhou.respawnFlyTicks--;
      this.playerFocus = false;
      this.playerTilt *= 0.85;
      const frac = 1 - this.touhou.respawnFlyTicks / TOUHOU_RESPAWN_FLY_TICKS;
      this.playerX = ARENA_WIDTH * 0.5;
      this.playerY = ARENA_HEIGHT + 40 - frac * (ARENA_HEIGHT * 0.22 + 40);
      return;
    }
    this.playerFocus = input.focus;
    const ch = this.getActiveCharacter();
    const speed = this.isTouhouRulesActive()
      ? (input.focus ? ch.touhou.focusMove : ch.touhou.highSpeedMove)
      : (input.focus ? 216 : 480);

    let mx = input.moveX;
    let my = input.moveY;
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    const prevX = this.playerX;
    this.playerX += mx * speed * FIXED_DT;
    this.playerY += my * speed * FIXED_DT;

    if (input.dragActive) {
      const dragMul = input.focus ? 0.5 : 1.0;
      this.playerX += input.dragDeltaX * dragMul;
      this.playerY += input.dragDeltaY * dragMul;
    }

    const margin = 24;
    this.playerX = Math.max(margin, Math.min(ARENA_WIDTH - margin, this.playerX));
    this.playerY = Math.max(margin + 40, Math.min(ARENA_HEIGHT - margin - 20, this.playerY));

    // Smooth gentle bank/tilt on horizontal movement, always facing UP toward enemies
    const velX = (this.playerX - prevX) / FIXED_DT;
    const targetTilt = Math.max(-0.18, Math.min(0.18, velX * 0.00038));
    this.playerTilt += (targetTilt - this.playerTilt) * 0.22;

    if (this.isTouhouRulesActive()) {
      stepTouhouOptionsForWorld(this);
    }
  }

  private stepDefenseAndOverdrive(input: PlayerInputState): void {
    if (this.invulnTicks > 0) this.invulnTicks--;
    if (this.moonBuffTicks > 0) this.moonBuffTicks--;
    if (this.collapseWellCooldown > 0) this.collapseWellCooldown--;
    if (this.purifyMagnetTicks > 0) this.purifyMagnetTicks--;

    // Touhou mode: 10-frame Deathbomb rescue window + Bomb active invuln!
    if (this.isTouhouRulesActive()) {
      if (this.touhou.bombActiveTicks > 0) {
        this.touhou.bombActiveTicks--;
        if (this.touhou.bombActiveTicks % 6 === 0) {
          this.convertHostileBulletsToPoints(this.playerX, this.playerY, 960);
        }
      }
      if (this.touhou.deathbombTicks > 0) {
        if (input.triggerOverdrive && this.touhou.bombs > 0) {
          this.triggerTouhouBomb();
          return;
        }
        this.touhou.deathbombTicks--;
        if (this.touhou.deathbombTicks === 0) {
          this.executeTouhouMiss();
        }
        return;
      }
      if (input.triggerOverdrive && this.touhou.respawnFlyTicks === 0 && this.touhou.stagePhase !== 'dialogue') {
        this.triggerTouhouBomb();
      }
      return;
    }

    // Incremental v2: Ceasefire countdown & automatic full recovery!
    if (this.ceasefireTicks > 0) {
      this.ceasefireTicks--;
      if (this.ceasefireTicks === 0) {
        this.hitWarnCount = 0;
        this.invulnTicks = Math.max(this.invulnTicks, 60);
        this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: 0x38bdf8, intensity: 0.9, priority: 1 });
        this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: this.playerY - 40, radius: 0, color: 0x38f2ff, intensity: 1.1, priority: 0, label: '✦ 火力全面恢复!' });
      }
    }

    // Graze multiplier gentle decay when not grazing
    if (this.grazeDecayTimer > 0) {
      this.grazeDecayTimer--;
    } else if (this.grazeMult > 1.0) {
      this.grazeMult = Math.max(1.0, this.grazeMult - 0.12 * FIXED_DT);
    }

    // Overdrive timer & auto/manual trigger
    if (this.overdriveTicks > 0) {
      this.overdriveTicks--;
      if (this.overdriveTicks % 30 === 0) {
        // Tight personal safety ring near player; leaves Boss danmaku blooming across the arena!
        this.clearHostileBullets(this.playerX, this.playerY, 130, false);
      }
    } else {
      const odRate = 1.8 * this.evolution.getGrazeOverdriveMultiplier();
      this.overdriveEnergy = Math.min(100, this.overdriveEnergy + odRate * FIXED_DT);
      if (input.triggerOverdrive) {
        this.triggerOverdriveRitual(true);
      } else if (this.autoOverdrive && this.overdriveEnergy >= 100 && this.enemies.pool.count >= 4) {
        this.triggerOverdriveRitual(false);
      }
    }
  }

  private stepDirector(): void {
    if (this.mode === 'touhou' || (this.mode === 'sandbox' && this.touhou.practiceSpellId !== null)) {
      this.stepTouhouStageDirector();
      return;
    }
    if (this.mode === 'sandbox') {
      if (!this.sandboxAutoSpawn) return;
      if (this.sandboxFormation === 'dummies') {
        if (this.enemies.pool.count < 8) this.spawnSandboxFormation('dummies');
        return;
      }
      if (
        this.sandboxFormation === 'boss' ||
        this.sandboxFormation === 'boss100' ||
        this.sandboxFormation === 'boss150' ||
        this.sandboxFormation === 'boss200' ||
        this.sandboxFormation === 'boss_sugar' ||
        this.sandboxFormation === 'boss_derp'
      ) {
        if (this.activeBossRow < 0 && this.tick % 90 === 0) this.spawnSandboxFormation(this.sandboxFormation);
        return;
      }
      if (this.enemies.pool.count < 14 && this.tick % 45 === 0) {
        this.spawnSandboxFormation(this.sandboxFormation);
      }
      return;
    }

    // Recount active elites for Elite Gate detection
    let elites = 0;
    for (let r = 0; r < this.enemies.pool.maxRow; r++) {
      if (this.enemies.pool.alive[r] === 1 && this.enemies.isElite[r] !== 0) elites++;
    }
    this.activeEliteCount = elites;

    this.director.step(this.tick, this.catalog, this.rng.stream('director'), this.makeDirectorApi());
  }

  private stepWeaponsAndAnchors(): void {
    stepWeaponsAndAnchorsForWorld(this);
  }

  /** @internal */ resolveMergedOrbitalConfig(
    branches: readonly WeaponBranchDef[],
    branchMask: number,
  ): NonNullable<WeaponBranchDef['orbitalConfig']> | null {
    return resolveMergedOrbitalConfigHelper(branches, branchMask);
  }

  // Build compact active-enemy table ONCE per tick (reused by findNearestEnemy & stepCollisions — Zero-GC!)
  /** @internal */ aeCount = 0;
  /** @internal */ aeMinY = 1e9;
  /** @internal */ aeMaxY = -1e9;

  /** @internal */ rebuildActiveEnemyCache(): void {
    const eMax = this.enemies.pool.maxRow;
    let cnt = 0;
    let minEY = 1e9;
    let maxEY = -1e9;
    for (let e = 0; e < eMax; e++) {
      if (this.enemies.pool.alive[e] === 0) continue;
      const ey = this.enemies.y[e]!;
      const er = this.enemies.radius[e]!;
      this.aeRow[cnt] = e;
      this.aeX[cnt] = this.enemies.x[e]!;
      this.aeY[cnt] = ey;
      this.aeR[cnt] = er;
      this.aeHandle[cnt] = this.enemies.pool.handleOf(e);
      if (ey - er < minEY) minEY = ey - er;
      if (ey + er > maxEY) maxEY = ey + er;
      cnt++;
    }
    this.aeCount = cnt;
    this.aeMinY = minEY;
    this.aeMaxY = maxEY;
  }

  private stepMotions(): void {
    stepMotionsForWorld(this);
  }

  private detonateKamikaze(eRow: number): void {
    detonateKamikazeForWorld(this, eRow);
  }

  private stepCollisions(): void {
    stepWorldCollisions(this);
  }

  /** @internal */ triggerBulletPayloads(bRow: number, trigger: 'onHit' | 'onKill' | 'onExpire', x: number, y: number, hitEnemyRow = -1): void {
    triggerBulletPayloadsForWorld(this, bRow, trigger, x, y, hitEnemyRow);
  }

  /** @internal */ damagePlayer(amount: number): void {
    damagePlayerForWorld(this, amount);
  }

  private stepProgressionAndAutoGrowth(): void {
    stepProgressionAndAutoGrowthForWorld(this);
  }

  // ---- Combat & Entity Helpers ----

  /** @internal */ makeBeamHost(): BeamCombatHost {
    const h = this.beamHostCache;
    h.tick = this.tick;
    h.rng = this.rng.stream('beams');
    h.prismTeslaSynergyActive = this.hasSynergy('prism_tesla_storm');
    h.prismCanopySynergyActive = this.hasSynergy('prism_canopy');
    h.bonusSplitCount = this.evolution.getBonusSplitCount();
    return h;
  }

  damageEnemy(row: number, dmgM: number, dmgE: number, sourceWeaponIdx: number, applyShockTicks = 0): boolean {
    if (this.enemies.pool.alive[row] === 0) return false;

    // Phase-Transition Invulnerability: Boss & Elite take ZERO damage while switching phases!
    if (this.enemies.invulnTicks[row]! > 0) {
      return false;
    }

    const isBoss = this.enemies.isBoss[row] !== 0;
    const isElite = this.enemies.isElite[row] !== 0;

    // Per-Tick Phase Damage Budget for Incremental/Lab Boss & Elite (disabled in fixed-number Touhou mode!)
    let effDmgM = dmgM;
    let effDmgE = dmgE;
    if (this.mode === 'arcade') {
      const passive = this.getActiveCharacter().incremental.passiveKind;
      let passiveMul = 1.0;
      if (passive === 'boss_slayer' && (isBoss || isElite)) passiveMul *= 1.18;
      if (passive === 'shield_break' && this.enemies.shieldM[row]! > 0) passiveMul *= 1.30;
      if (passiveMul !== 1.0) {
        bigMulScalar(effDmgM, effDmgE, passiveMul, this.tmpA);
        effDmgM = this.tmpA.m;
        effDmgE = this.tmpA.e;
      }
    }
    // Touhou Opening Spell Armor: guarantees every Boss phase & Spell Card completes 1-2 showcase cycles!
    if (this.isTouhouRulesActive() && isBoss && this.activeBossRow === row) {
      const activePhase = getActiveTouhouPhaseDef(this);
      const diffCfg = TOUHOU_DIFFICULTIES[this.touhou.difficulty];
      const armorTicks = activePhase?.isSpellCard ? diffCfg.spellArmorTicks : Math.round(diffCfg.spellArmorTicks * 0.55);
      const elapsed = this.enemies.phaseElapsedTicks[row]!;
      if (armorTicks > 0 && elapsed < armorTicks) {
        const armorScale = 0.25 + 0.75 * (elapsed / armorTicks);
        effDmgM *= armorScale;
      }
    }

    if ((isBoss || isElite) && !this.isTouhouRulesActive()) {
      // Boss: 4 phases of 0.25 HP, min 840 ticks active per phase (scales with Lab hpScale in sandbox!)
      // Elite: 2 phases of 0.50 HP, min 285 ticks active per phase
      const labScale = this.mode === 'sandbox' ? Math.max(0.2, this.sandboxHpScale) : 1.0;
      const perTickFrac = (isBoss ? (0.25 / 840) : (0.50 / 285)) / labScale;
      bigMulScalar(this.enemies.maxHpM[row]!, this.enemies.maxHpE[row]!, perTickFrac, this.tmpA);
      // Remaining budget for this tick = cap - tickDmgAccum
      bigSub(this.tmpA.m, this.tmpA.e, this.enemies.tickDmgAccumM[row]!, this.enemies.tickDmgAccumE[row]!, this.tmpB);
      if (this.tmpB.m <= 0) {
        return false; // Per-tick phase damage budget exhausted; wait for next tick!
      }
      if (bigCompare(effDmgM, effDmgE, this.tmpB.m, this.tmpB.e) > 0) {
        effDmgM = this.tmpB.m;
        effDmgE = this.tmpB.e;
      }
      bigAdd(this.enemies.tickDmgAccumM[row]!, this.enemies.tickDmgAccumE[row]!, effDmgM, effDmgE, this.tmpA);
      this.enemies.tickDmgAccumM[row] = this.tmpA.m;
      this.enemies.tickDmgAccumE[row] = this.tmpA.e;
    }

    if (applyShockTicks > 0) {
      this.enemies.shockTicks[row] = Math.max(this.enemies.shockTicks[row]!, applyShockTicks);
    }
    this.enemies.hitFlash[row] = 4;

    bigAdd(this.totalDamage.m, this.totalDamage.e, effDmgM, effDmgE, this.totalDamage);
    bigAdd(this.recentDamageWindow.m, this.recentDamageWindow.e, effDmgM, effDmgE, this.recentDamageWindow);
    if (sourceWeaponIdx === -1) {
      bigAdd(this.signatureDmgM, this.signatureDmgE, effDmgM, effDmgE, this.tmpA);
      this.signatureDmgM = this.tmpA.m;
      this.signatureDmgE = this.tmpA.e;
    } else if (sourceWeaponIdx >= 0 && sourceWeaponIdx < this.weaponDmgM.length) {
      bigAdd(this.weaponDmgM[sourceWeaponIdx]!, this.weaponDmgE[sourceWeaponIdx]!, effDmgM, effDmgE, this.tmpA);
      this.weaponDmgM[sourceWeaponIdx] = this.tmpA.m;
      this.weaponDmgE[sourceWeaponIdx] = this.tmpA.e;
    }

    // Merged crisp floating damage numbers for Boss / Elite / Heavy hits (throttled cleanly)
    if ((isBoss || isElite || this.enemies.radius[row]! >= 26) && (this.tick + row * 5) % 14 === 0 && effDmgM > 0) {
      this.cues.push({
        kind: 'vfx.float_text',
        x: this.enemies.x[row]! + ((row & 3) - 1.5) * 14,
        y: this.enemies.y[row]! - this.enemies.radius[row]! * 0.7,
        radius: 0,
        color: isBoss ? 0xfef08a : isElite ? 0xfbbf24 : 0xe0f2fe,
        intensity: isBoss ? 1.05 : 0.85,
        priority: 2,
        label: formatBigNum(effDmgM, effDmgE),
      });
    }

    // Shield absorbs first
    if (this.enemies.shieldM[row]! > 0) {
      bigSub(this.enemies.shieldM[row]!, this.enemies.shieldE[row]!, effDmgM, effDmgE, this.tmpA);
      if (this.tmpA.m > 0) {
        this.enemies.shieldM[row] = this.tmpA.m;
        this.enemies.shieldE[row] = this.tmpA.e;
        return false;
      }
      this.enemies.shieldM[row] = 0;
      this.enemies.shieldE[row] = 0;
      if (!this.isTouhouRulesActive() && this.getActiveCharacter().incremental.passiveKind === 'shield_break') {
        this.cues.push({
          kind: 'vfx.spark_burst',
          x: this.enemies.x[row]!,
          y: this.enemies.y[row]!,
          radius: 38,
          color: 0xfde047,
          intensity: 0.9,
          priority: 1,
        });
        this.cues.push({
          kind: 'vfx.float_text',
          x: this.enemies.x[row]!,
          y: this.enemies.y[row]! - 34,
          radius: 0,
          color: 0xfde047,
          intensity: 1.0,
          priority: 2,
          label: '✦ 破盾 +30%',
        });
      }
    }

    // Trait: reflect_cycle (or Reflect Elite Affix #3!) — emits slow counter-sparks when hit during reflective stance
    const hitCompiled = this.catalog.enemies[this.enemies.defId[row]!]!;
    const hitDef = hitCompiled.def;
    if (((hitCompiled.traitMask & ENEMY_TRAIT_REFLECT_CYCLE) !== 0 || this.enemies.eliteAffix[row] === 3) && (this.enemies.age[row]! % 240) >= 150 && (this.tick % 14 === 0)) {
      const redIdx = this.catalog.bulletById.get('bullet.enemy_red_orb') ?? -1;
      if (redIdx >= 0 && this.enemyBullets.pool.count < 600) {
        const a = Math.atan2(this.playerY - this.enemies.y[row]!, this.playerX - this.enemies.x[row]!);
        this.spawnEnemyBullet(redIdx, this.enemies.x[row]!, this.enemies.y[row]!, a + 0.25, 165);
        this.spawnEnemyBullet(redIdx, this.enemies.x[row]!, this.enemies.y[row]!, a - 0.25, 165);
      }
    }

    bigSub(this.enemies.hpM[row]!, this.enemies.hpE[row]!, effDmgM, effDmgE, this.tmpA);

    // ---- PHASE GATE CLAMPING & INVULNERABLE TRANSITIONS ----
    const curPhase = this.enemies.bossPhase[row]!;
    if (this.isTouhouRulesActive() && isBoss && this.activeBossRow === row) {
      if (this.tmpA.m <= 0) {
        this.onTouhouBossPhaseCleared(false);
        return false;
      }
      this.enemies.hpM[row] = this.tmpA.m;
      this.enemies.hpE[row] = this.tmpA.e;
      return false;
    }
    if (isBoss && curPhase < 3) {
      const nextGateFrac = curPhase === 0 ? 0.75 : curPhase === 1 ? 0.50 : 0.25;
      bigMulScalar(this.enemies.maxHpM[row]!, this.enemies.maxHpE[row]!, nextGateFrac, this.tmpB);
      if (this.tmpA.m <= 0 || bigCompare(this.tmpA.m, this.tmpA.e, this.tmpB.m, this.tmpB.e) <= 0) {
        // Clamp HP cleanly to exact phase gate and trigger Invulnerable Spell Card Transition!
        this.enemies.hpM[row] = this.tmpB.m;
        this.enemies.hpE[row] = this.tmpB.e;
        const nextPhase = curPhase + 1;
        this.enemies.bossPhase[row] = nextPhase;
        this.enemies.phaseElapsedTicks[row] = 0;
        this.enemies.invulnTicks[row] = nextPhase === 3 ? 105 : 90; // 1.5s–1.75s invulnerable spell shift!
        this.enemies.fireCd[row] = 18;
        this.screenShake = Math.max(this.screenShake, 9);
        this.clearHostileBullets(this.enemies.x[row]!, this.enemies.y[row]!, 900);
        const scNames = hitDef.phasePatternNames;
        if (hitDef.id === 'enemy.boss_hidden_sugar_bao' && nextPhase === 3) {
          this.enemies.spriteSlot[row] = rosterSpriteSlot('doubao', 'adult');
          this.cues.push({
            kind: 'vfx.float_text',
            x: this.enemies.x[row]!,
            y: this.enemies.y[row]! - 72,
            radius: 0,
            color: 0xfef08a,
            intensity: 1.4,
            priority: 0,
            label: '✦ 严肃模式：十亿日活成女真身降临！',
          });
        }
        this.spellBannerText = `秘阵宣言 · ${scNames?.[nextPhase] ?? `阶段 ${nextPhase + 1}/4`}`;
        this.spellBannerTicks = 270;
        this.spawnBeamRow(BEAM_PULSE_RING, this.enemies.x[row]!, this.enemies.y[row]!, this.enemies.x[row]!, this.enemies.y[row]!, 10, 320, 0xfef08a, 0xff3b5c, 0, 14, 18, this.rng.stream('vfx').nextU32(), 0, 0, 1);
        this.cues.push({ kind: 'vfx.ring_burst', x: this.enemies.x[row]!, y: this.enemies.y[row]!, radius: 260, color: 0xfacc15, intensity: 1.0, priority: 0 });
        this.cues.push({ kind: 'vfx.float_text', x: this.enemies.x[row]!, y: this.enemies.y[row]! - 48, radius: 0, color: 0xfef08a, intensity: 1.3, priority: 0, label: `✦ 秘阵破阶 ${nextPhase + 1}/4` });
        this.cues.push({ kind: 'sfx.overdrive_burst', x: this.enemies.x[row]!, y: this.enemies.y[row]!, radius: 0, color: 0xff3b5c, intensity: 0.9, priority: 0 });
        return false;
      }
    } else if (isElite && curPhase < 1) {
      bigMulScalar(this.enemies.maxHpM[row]!, this.enemies.maxHpE[row]!, 0.50, this.tmpB);
      if (this.tmpA.m <= 0 || bigCompare(this.tmpA.m, this.tmpA.e, this.tmpB.m, this.tmpB.e) <= 0) {
        // Elite 2-Phase Shift at 50% HP with 1.0s invulnerability + enraged barrage!
        this.enemies.hpM[row] = this.tmpB.m;
        this.enemies.hpE[row] = this.tmpB.e;
        this.enemies.bossPhase[row] = 1;
        this.enemies.phaseElapsedTicks[row] = 0;
        this.enemies.invulnTicks[row] = 60; // 1.0s invulnerability!
        this.enemies.fireCd[row] = 12;
        this.spawnBeamRow(BEAM_PULSE_RING, this.enemies.x[row]!, this.enemies.y[row]!, this.enemies.x[row]!, this.enemies.y[row]!, 7, 190, 0xfef08a, 0xf59e0b, 0, 12, 16, this.rng.stream('vfx').nextU32(), 0, 0, 1);
        this.cues.push({ kind: 'vfx.ring_burst', x: this.enemies.x[row]!, y: this.enemies.y[row]!, radius: 170, color: 0xfacc15, intensity: 0.9, priority: 0 });
        return false;
      }
    }

    if (this.tmpA.m > 0) {
      this.enemies.hpM[row] = this.tmpA.m;
      this.enemies.hpE[row] = this.tmpA.e;
      return false;
    }

    // Enemy destroyed!
    const ex = this.enemies.x[row]!;
    const ey = this.enemies.y[row]!;
    const cdef = this.catalog.enemies[this.enemies.defId[row]!]!;
    const vis = this.catalog.visuals[cdef.visualIndex]!;

    this.totalKills++;
    if (this.mode !== 'sandbox') {
      this.totalKillsAllTime++;
    }
    // Active grazing + aggressive close-quarters point-blank kills accelerate depth progress directly!
    const distToPlayer = Math.hypot(ex - this.playerX, ey - this.playerY);
    const pointBlankBonus = distToPlayer <= 380 ? 1.45 : 1.0;
    this.depthKills += this.grazeMult * pointBlankBonus;
    this.overdriveEnergy = Math.min(100, this.overdriveEnergy + (isBoss ? 45 : 1.1) * this.evolution.getGrazeOverdriveMultiplier());

    // Evolution Credit Sources (low-frequency, momentous milestones only: Bosses, Elite Gates, and every 12 Levels!)
    if (this.mode === 'arcade') {
      if (isBoss || isElite) {
        this.evolution.grantCredit(1);
      }
    }

    if (this.isTouhouRulesActive()) {
      // Touhou Fixed-Number Drops (Red P, Blue Point, Midboss Life/Bomb Piece!)
      const dropRng = this.rng.stream('drop');
      const isMidboss = this.touhou.midbossRow === row;
      this.grantTouhouScore(isMidboss ? 35_000 : 1_800);
      if (isMidboss) {
        this.touhou.midbossRow = -1;
        this.convertHostileBulletsToPoints(ex, ey, 900);
        const pieceKind: PickupKind = this.touhou.stageIndex % 2 === 0 ? PICKUP_LIFE_PIECE : PICKUP_BOMB_PIECE;
        this.pickups.spawn(pieceKind, ex, ey, 0, -180, 1, 0);
        for (let k = 0; k < 4; k++) {
          this.pickups.spawn(PICKUP_POWER_SMALL, ex + dropRng.range(-48, 48), ey + dropRng.range(-24, 24), dropRng.range(-70, 70), dropRng.range(-190, -120), 0.05, 0);
          this.pickups.spawn(PICKUP_POINT, ex + dropRng.range(-56, 56), ey + dropRng.range(-24, 24), dropRng.range(-80, 80), dropRng.range(-190, -120), 1, 0);
        }
        this.touhou.stagePhase = 'wave_late';
        this.touhou.stagePhaseTicks = 0;
        this.touhou.waveSpawnCd = 45;
      } else {
        this.pickups.spawn(PICKUP_POWER_SMALL, ex - 10, ey, dropRng.range(-45, 45), dropRng.range(-160, -110), 0.05, 0);
        this.pickups.spawn(PICKUP_POINT, ex + 10, ey, dropRng.range(-45, 45), dropRng.range(-160, -110), 1, 0);
      }
    } else {
      // Synchronized Exponential GP Reward (55% instant + 45% golden GP orbs for tactile PoC/close-range boost!)
      const pMods = computePrestigeModifiers(this.prestige);
      bigPowBase(1.16, this.depth - 1, this.tmpB);
      const momentumGpMul = 1 + this.momentumStreak * 0.04;
      const totalGpScalar = 12 * this.enemies.gpWeight[row]! * this.grazeMult * momentumGpMul * pMods.gpMult * (distToPlayer <= 380 ? 1.25 : 1.0);
      bigMulScalar(this.tmpB.m, this.tmpB.e, totalGpScalar, this.tmpB);
      const fullGpM = this.tmpB.m;
      const fullGpE = this.tmpB.e;
      // 55% instant GP
      bigMulScalar(fullGpM, fullGpE, 0.55, this.tmpA);
      bigAdd(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e, this.gp);
      // 45% dropped as GP Orbs (bottom edge auto-magnets at 1.0x for AFK; PoC/close-range grants 1.6x..2.6x!)
      const orbCount = isBoss ? 10 : isElite ? 5 : 2;
      bigMulScalar(fullGpM, fullGpE, 0.45 / orbCount, this.tmpA);
      const orbM = this.tmpA.m;
      const orbE = this.tmpA.e;
      const dropRng = this.rng.stream('drop');
      for (let k = 0; k < orbCount; k++) {
        this.pickups.spawn(
          PICKUP_GP_ORB,
          ex + dropRng.range(-22, 22),
          ey + dropRng.range(-16, 16),
          dropRng.range(-85, 85),
          dropRng.range(-180, -110),
          orbM,
          orbE,
        );
      }
      // Purify / Magnet Star Orb on Elites or 4% normal kills
      if (isElite || (this.mode === 'arcade' && dropRng.chance(0.04))) {
        this.pickups.spawn(PICKUP_PURIFY_ORB, ex, ey, dropRng.range(-40, 40), -170, 1, 0);
      }
    }

    this.xp += 6 * this.enemies.xpWeight[row]! * this.grazeMult;
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level++;
      this.xpNext = Math.round(this.xpNext * 1.26 + 15);
      // Level Milestone Evolution Credit every 12 levels (keeps pacing smooth!)
      if (this.mode === 'arcade' && this.level % 12 === 0) {
        this.evolution.grantCredit(1);
      }
    }

    this.cues.push({
      kind: 'vfx.spark_burst',
      x: ex,
      y: ey,
      radius: isBoss ? 140 : 28 + this.enemies.radius[row]!,
      color: vis.rimColor,
      intensity: isBoss ? 1.2 : 0.75,
      priority: isBoss ? 0 : 1,
    });
    this.cues.push({
      kind: 'sfx.kill_pop',
      x: ex,
      y: ey,
      radius: 0,
      color: vis.rimColor,
      intensity: isBoss ? 1.2 : 0.65,
      priority: isBoss ? 0 : 2,
      pitchScale: isBoss ? 0.6 : isElite ? 0.78 : 1.0,
    });

    // Trait: split_on_death
    if ((cdef.traitMask & ENEMY_TRAIT_SPLIT_ON_DEATH) !== 0) {
      const swarmerId = this.catalog.enemyById.get('enemy.v_swarmer') ?? 0;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        this.spawnEnemyByIndex(swarmerId, ex + Math.cos(a) * 28, ey + Math.sin(a) * 28, false, a, 0, 0);
      }
    }
    // Trait: kamikaze_burst on death
    if ((cdef.traitMask & ENEMY_TRAIT_KAMIKAZE_BURST) !== 0) {
      this.detonateKamikaze(row);
    }

    if (isBoss && this.activeBossRow === row) {
      this.activeBossRow = -1;
      this.screenShake = 12;
      if (this.mode === 'arcade') {
        // Permanent Grand Milestone Bonus + Boss-Gated Ascended Weapon Slot Unlock (up to 4 slots at 50/100/150/200)!
        this.milestonesCleared.add(this.depth);
        const prevAscCap = this.getAscendedWeaponCap();
        this.runMilestonesCleared++;
        const nextAscCap = this.getAscendedWeaponCap();
        const isHiddenBoss =
          cdef.def.id === 'enemy.boss_hidden_sugar_bao' || cdef.def.id === 'enemy.boss_hidden_derp_dragon';
        this.milestoneBonusMult *= isHiddenBoss ? 1.45 : (this.depth % 100 === 0 ? 1.35 : 1.20);
        if (isHiddenBoss) {
          this.prestige.shards += 3;
          this.prestige.totalShardsEarned += 3;
          this.cues.push({
            kind: 'vfx.float_text',
            x: ex,
            y: ey - 58,
            radius: 0,
            color: 0xfef08a,
            intensity: 1.4,
            priority: 0,
            label: '★ 隐藏 Boss 奇袭赏金：+3 棱镜结晶!',
          });
        }
        if (nextAscCap > prevAscCap) {
          this.spellBannerText = isHiddenBoss
            ? `★ 击破隐藏终主！解锁进阶大招槽 (${nextAscCap}/${MAX_ASCENDED_WEAPONS}) · +3 结晶`
            : `✦ 突破 ${this.depth} 层大 Boss！解锁进阶大招槽 (${nextAscCap}/${MAX_ASCENDED_WEAPONS})`;
          this.cues.push({ kind: 'sfx.extend_fanfare', x: ex, y: ey, radius: 0, color: 0xfacc15, intensity: 1.25, priority: 0 });
          this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: this.playerY - 64, radius: 0, color: 0xfef08a, intensity: 1.35, priority: 0, label: `★ 解锁进阶大招槽 ${nextAscCap}/${MAX_ASCENDED_WEAPONS}!` });
          // Open celebratory 3-choice Boss Ascended Ceremony unless running in pure AFK 'auto' mode!
          if (this.autoEvolutionMode !== 'auto') {
            this.openBossAscendedCeremony();
          }
        } else {
          this.spellBannerText = isHiddenBoss
            ? `★ 隐藏 Boss 击破！全火力 ×1.45 · 赏金 +3 棱镜结晶`
            : (this.depth % 100 === 0 ? `${this.depth}层大里程碑达成！全火力 ×1.35` : `${this.depth}层里程碑突破！全火力 ×1.20`);
        }
        this.spellBannerTicks = 320;
        this.depth++;
        if (this.depth > this.maxDepthReached) this.maxDepthReached = this.depth;
        this.depthKills = 0;
        this.depthStayTicks = 0;
        this.hitWarnCount = 0;
        this.ceasefireTicks = 0;
        this.momentumStreak = Math.min(10, this.momentumStreak + 1);
      } else {
        this.spellBannerText = `实验室 Boss 击破！`;
        this.spellBannerTicks = 240;
      }
    }

    this.enemies.pool.freeRow(row);
    return true;
  }

  /** @internal */ clearHostileBullets(cx: number, cy: number, radius: number, allowYoungBoss = true): number {
    const r2 = radius * radius;
    const maxRow = this.enemyBullets.pool.maxRow;
    let cleared = 0;
    for (let r = 0; r < maxRow; r++) {
      if (this.enemyBullets.pool.alive[r] === 0) continue;
      // Protect freshly emitted Boss spell-card bullets while blooming outward!
      if (!allowYoungBoss && (this.enemyBullets.flags[r]! & BFLAG_BOSS_BULLET) !== 0 && this.enemyBullets.age[r]! < 45) {
        continue;
      }
      const dx = this.enemyBullets.x[r]! - cx;
      const dy = this.enemyBullets.y[r]! - cy;
      if (dx * dx + dy * dy <= r2) {
        if ((cleared & 3) === 0) {
          this.cues.push({
            kind: 'vfx.spark_burst',
            x: this.enemyBullets.x[r]!,
            y: this.enemyBullets.y[r]!,
            radius: 14,
            color: 0x38bdf8,
            intensity: 0.6,
            priority: 2,
          });
        }
        this.enemyBullets.pool.freeRow(r);
        cleared++;
      }
    }
    if (allowYoungBoss && radius >= 600) {
      const bMax = this.beams.pool.maxRow;
      for (let b = 0; b < bMax; b++) {
        if (this.beams.pool.alive[b] === 0) continue;
        if ((this.beams.flags[b]! & BEAM_FLAG_HOSTILE_LETHAL) !== 0) {
          this.beams.pool.freeRow(b);
          cleared++;
        }
      }
    }
    return cleared;
  }

  /** @internal */ spawnPlayerBullet(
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
  ): number {
    const row = this.playerBullets.pool.alloc();
    if (row < 0) return -1;
    const compiled = this.catalog.bullets[recipeIdx]!;
    const vis = this.catalog.visuals[compiled.visualIndex]!;
    const phase0 = compiled.phases[0]!;

    this.playerBullets.x[row] = x;
    this.playerBullets.y[row] = y;
    this.playerBullets.prevX[row] = x;
    this.playerBullets.prevY[row] = y;
    this.playerBullets.angle[row] = angle;
    this.playerBullets.angVel[row] = vis.spinSpeed ?? 0;
    this.playerBullets.vx[row] = Math.cos(angle) * speed;
    this.playerBullets.vy[row] = Math.sin(angle) * speed;
    this.playerBullets.radius[row] = compiled.def.radius;
    this.playerBullets.age[row] = 0;
    this.playerBullets.ttl[row] = compiled.def.ttlTicks;
    this.playerBullets.phaseIdx[row] = 0;
    this.playerBullets.phaseTicks[row] = 0;
    this.playerBullets.recipeId[row] = recipeIdx;
    this.playerBullets.motionId[row] = phase0.motionIndex;
    this.playerBullets.visualId[row] = compiled.visualIndex;
    const baseHex = colorHexOverride ?? compiled.def.colorOverride ?? vis.rimColor;
    this.playerBullets.colorHex[row] = shiftHexHue(baseHex, colorShiftHue);
    this.playerBullets.dmgM[row] = dmgM;
    this.playerBullets.dmgE[row] = dmgE;
    this.playerBullets.pierceLeft[row] = compiled.def.pierce ?? 0;
    this.playerBullets.sourceWeaponIdx[row] = sourceWeaponIdx;
    this.playerBullets.lastHitHandle[row] = 0;
    let bFlags = compiled.def.cancelEnemyBullets ? BFLAG_CANCEL_HOSTILE : 0;
    if (compiled.def.returnBuff) bFlags |= BFLAG_RETURN_BUFF;
    if (compiled.def.growRate && compiled.def.growRate > 0) bFlags |= BFLAG_GROW_RADIUS;
    this.playerBullets.flags[row] = bFlags;
    this.playerBullets.subDepth[row] = subDepth;
    this.playerBullets.p0[row] = p0 !== 0 ? p0 : (phase0.params[0] ?? 0);
    this.playerBullets.p1[row] = p1 !== 0 ? p1 : (phase0.params[1] ?? 0);
    this.playerBullets.p2[row] = phase0.params[2] ?? 0;
    this.playerBullets.p3[row] = phase0.params[3] ?? 0;
    return row;
  }

  /** @internal */ spawnEnemyBullet(
    recipeIdx: number,
    x: number,
    y: number,
    angle: number,
    speed: number,
    isBossBullet = false,
    colorOverride?: number,
  ): number {
    const row = this.enemyBullets.pool.alloc();
    if (row < 0) return -1;
    const compiled = this.catalog.bullets[recipeIdx]!;
    const vis = this.catalog.visuals[compiled.visualIndex]!;
    const phase0 = compiled.phases[0]!;

    this.enemyBullets.x[row] = x;
    this.enemyBullets.y[row] = y;
    this.enemyBullets.prevX[row] = x;
    this.enemyBullets.prevY[row] = y;
    this.enemyBullets.angle[row] = angle;
    this.enemyBullets.angVel[row] = vis.spinSpeed ?? 0;
    this.enemyBullets.vx[row] = Math.cos(angle) * speed;
    this.enemyBullets.vy[row] = Math.sin(angle) * speed;
    this.enemyBullets.radius[row] = compiled.def.radius;
    this.enemyBullets.age[row] = 0;
    this.enemyBullets.ttl[row] = compiled.def.ttlTicks;
    this.enemyBullets.phaseIdx[row] = 0;
    this.enemyBullets.phaseTicks[row] = 0;
    this.enemyBullets.recipeId[row] = recipeIdx;
    this.enemyBullets.motionId[row] = phase0.motionIndex;
    this.enemyBullets.visualId[row] = compiled.visualIndex;
    this.enemyBullets.colorHex[row] = colorOverride ?? vis.rimColor;
    this.enemyBullets.flags[row] = isBossBullet ? BFLAG_BOSS_BULLET : 0;
    this.enemyBullets.p0[row] = phase0.params[0] ?? 0;
    this.enemyBullets.p1[row] = phase0.params[1] ?? 0;
    this.enemyBullets.p2[row] = phase0.params[2] ?? 0;
    this.enemyBullets.p3[row] = phase0.params[3] ?? 0;
    return row;
  }

  spawnEnemyByIndex(
    defIdx: number,
    x: number,
    y: number,
    elite: boolean,
    p0: number,
    p1: number,
    p2: number,
  ): number {
    const row = this.enemies.pool.alloc();
    if (row < 0) return -1;
    const cdef = this.catalog.enemies[defIdx]!;
    const isBoss = cdef.def.tier === 'boss';

    // Synchronized Exponential EHP scaling!
    // Calibrated so enemies live long enough to showcase their shields, telegraphs, portals & Prism/Tesla refraction webs!
    if (this.mode === 'sandbox') {
      const maxLv = Math.max(1, ...this.weaponStates.map((w) => (w.enabled ? w.level : 1)));
      const activeWeapons = Math.max(1, this.weaponStates.filter((w) => w.enabled).length);
      bigPowBase(1.24, maxLv - 1, this.tmpA);
      // Scales cleanly with active weapon count and level so Sandbox enemies NEVER evaporate in 1 frame!
      const mult = 460 * cdef.def.hpWeight * (0.65 + activeWeapons * 0.45) * (elite ? 3.2 : 1.0) * this.sandboxHpScale;
      bigMulScalar(this.tmpA.m, this.tmpA.e, mult, this.tmpA);
    } else {
      bigPowBase(1.16, this.depth - 1, this.tmpA);
      // Calibrated for Incremental v3 (1 Signature + 1..3 Sub + 0..4 low-freq Ascended, tightened multipliers)
      const mult = 175 * cdef.def.hpWeight * (elite ? 3.0 : 1.0);
      bigMulScalar(this.tmpA.m, this.tmpA.e, mult, this.tmpA);
    }

    this.enemies.x[row] = x;
    this.enemies.y[row] = y;
    this.enemies.vx[row] = 0;
    this.enemies.vy[row] = 0;
    this.enemies.angle[row] = Math.PI * 0.5;
    this.enemies.radius[row] = cdef.def.radius * (elite ? 1.25 : 1.0);
    this.enemies.speed[row] = cdef.def.speed;
    this.enemies.hpM[row] = this.tmpA.m;
    this.enemies.hpE[row] = this.tmpA.e;
    this.enemies.maxHpM[row] = this.tmpA.m;
    this.enemies.maxHpE[row] = this.tmpA.e;

    if (cdef.def.shieldWeight && cdef.def.shieldWeight > 0) {
      const shieldFrac = cdef.def.shieldWeight / Math.max(0.1, cdef.def.hpWeight);
      bigMulScalar(this.tmpA.m, this.tmpA.e, shieldFrac, this.tmpB);
      this.enemies.shieldM[row] = this.tmpB.m;
      this.enemies.shieldE[row] = this.tmpB.e;
      this.enemies.maxShieldM[row] = this.tmpB.m;
      this.enemies.maxShieldE[row] = this.tmpB.e;
    } else {
      this.enemies.shieldM[row] = 0;
      this.enemies.shieldE[row] = 0;
      this.enemies.maxShieldM[row] = 0;
      this.enemies.maxShieldE[row] = 0;
    }

    this.enemies.defId[row] = defIdx;
    this.enemies.locomotionId[row] = cdef.locomotionIndex;
    this.enemies.visualId[row] = cdef.visualIndex;
    // 54-Sprite Multi-Tier Ecology: Q mobs / Chibi elites / Adult milestone bosses in Incremental mode!
    if (this.mode === 'arcade') {
      if (isBoss) {
        this.enemies.spriteSlot[row] = 0; // Handled by SPRITE_MAJOR_A (Adult milestone boss rotation)
      } else if (elite) {
        const chId = ROSTER_CHARACTER_IDS[Math.floor(this.depth / 10) % ROSTER_CHARACTER_IDS.length]!;
        this.enemies.spriteSlot[row] = rosterSpriteSlot(chId, 'chibi');
      } else {
        const bucket = Math.floor((this.depth - 1) / 5) * 3;
        const chId = ROSTER_CHARACTER_IDS[(bucket + (defIdx % 3)) % ROSTER_CHARACTER_IDS.length]!;
        this.enemies.spriteSlot[row] = rosterSpriteSlot(chId, 'q');
      }
    } else {
      this.enemies.spriteSlot[row] = 0;
    }
    this.enemies.age[row] = 0;
    this.enemies.fireCd[row] = cdef.def.attack ? Math.round(cdef.def.attack.intervalTicks * 0.6) : 9999;
    this.enemies.telegraphTicks[row] = 0;
    this.enemies.hitFlash[row] = 0;
    this.enemies.shockTicks[row] = 0;
    this.enemies.resonanceStacks[row] = 0;
    this.enemies.chainPrevHandle[row] = 0;
    const hasOrbitGuard = (cdef.traitMask & ENEMY_TRAIT_ORBIT_GUARD) !== 0;
    this.enemies.satMask[row] = hasOrbitGuard ? 0b111 : 0;
    this.enemies.satDurability[row] = hasOrbitGuard ? 12 : 0;
    // Assign deterministic random Elite Affix (1=迅捷, 2=双盾, 3=反射, 4=瞬影)
    let affix = 0;
    if (elite && !isBoss) {
      affix = this.rng.stream('director').int(1, 4);
      if (affix === 2) {
        bigMulScalar(this.enemies.shieldM[row]!, this.enemies.shieldE[row]!, 2.0, this.tmpB);
        this.enemies.shieldM[row] = this.tmpB.m;
        this.enemies.shieldE[row] = this.tmpB.e;
        this.enemies.maxShieldM[row] = this.tmpB.m;
        this.enemies.maxShieldE[row] = this.tmpB.e;
      }
      const affixNames = ['', '✦ 迅捷词条', '✦ 坚盾词条', '✦ 反射词条', '✦ 瞬影词条'];
      this.cues.push({ kind: 'vfx.float_text', x, y: Math.max(90, y + 70), radius: 0, color: 0xfacc15, intensity: 1.15, priority: 0, label: affixNames[affix]! });
    }
    this.enemies.eliteAffix[row] = affix;
    // Entrance invulnerability so Bosses & Elites always enter arena cleanly before taking hits!
    this.enemies.invulnTicks[row] = isBoss ? 45 : (elite ? 30 : 0);
    this.enemies.phaseElapsedTicks[row] = 0;
    this.enemies.tickDmgAccumM[row] = 0;
    this.enemies.tickDmgAccumE[row] = 0;
    this.enemies.isElite[row] = elite ? 1 : 0;
    this.enemies.isBoss[row] = isBoss ? 1 : 0;
    this.enemies.bossPhase[row] = 0;
    if (cdef.def.id === 'enemy.boss_hidden_sugar_bao') {
      this.enemies.spriteSlot[row] = rosterSpriteSlot('doubao', 'q');
    } else if (cdef.def.id === 'enemy.boss_hidden_derp_dragon') {
      this.enemies.spriteSlot[row] = rosterSpriteSlot('gpt', 'q');
    } else if (isBoss) {
      // Standard Milestone / Lab Bosses use SPRITE_MAJOR_A bound to the active Boss character
      this.enemies.spriteSlot[row] = 0;
    } else if (elite) {
      // Elites in Incremental & Lab use 8-frame Chibi (少女版) roster sprites!
      const charIdx = (defIdx + Math.floor(this.depth / 10)) % ROSTER_CHARACTER_IDS.length;
      this.enemies.spriteSlot[row] = rosterSpriteSlot(ROSTER_CHARACTER_IDS[charIdx]!, 'chibi');
    } else {
      // Regular mobs & Lab targets use 8-frame Q-tier roster sprites (zero geometric squares!)
      const charIdx = (defIdx + Math.floor(this.depth / 5)) % ROSTER_CHARACTER_IDS.length;
      this.enemies.spriteSlot[row] = rosterSpriteSlot(ROSTER_CHARACTER_IDS[charIdx]!, 'q');
    }
    this.enemies.gpWeight[row] = cdef.def.gpWeight * (elite ? 4 : 1);
    this.enemies.xpWeight[row] = cdef.def.xpWeight * (elite ? 4 : 1);
    this.enemies.p0[row] = p0;
    this.enemies.p1[row] = p1;
    this.enemies.p2[row] = p2;
    this.enemies.p3[row] = 0;
    return row;
  }

  /** @internal */ spawnBeamRow(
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
    flags = 0,
  ): number {
    const row = this.beams.pool.alloc();
    if (row < 0) return -1;
    this.beams.kind[row] = kind;
    this.beams.x1[row] = x1;
    this.beams.y1[row] = y1;
    this.beams.x2[row] = x2;
    this.beams.y2[row] = y2;
    this.beams.width[row] = width;
    this.beams.radius[row] = radius;
    this.beams.coreColor[row] = coreColor;
    this.beams.rimColor[row] = rimColor;
    this.beams.age[row] = 0;
    this.beams.warmupTicks[row] = warmupTicks;
    this.beams.activeTicks[row] = activeTicks;
    this.beams.fadeTicks[row] = fadeTicks;
    this.beams.seed[row] = seed;
    this.beams.depthTier[row] = depthTier;
    this.beams.jitterAmp[row] = jitterAmp;
    this.beams.flags[row] = flags;
    return row;
  }

  /** @internal */ spawnAnchor(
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
    flags = 0,
  ): number {
    // Keep anchor count tidy per kind (max 3 Prism Crystals, max 3 Tesla Coils, max 3 Singularities)
    let existing = 0;
    let oldestRow = -1;
    let oldestAge = -1;
    for (let r = 0; r < this.anchors.pool.maxRow; r++) {
      if (this.anchors.pool.alive[r] === 0 || this.anchors.kind[r] !== kind) continue;
      existing++;
      if (this.anchors.age[r]! > oldestAge) {
        oldestAge = this.anchors.age[r]!;
        oldestRow = r;
      }
    }
    if (existing >= 3 && oldestRow >= 0) {
      this.anchors.pool.freeRow(oldestRow);
    }

    const row = this.anchors.pool.alloc();
    if (row < 0) return -1;
    this.anchors.kind[row] = kind;
    this.anchors.x[row] = x;
    this.anchors.y[row] = y;
    this.anchors.radius[row] = radius;
    this.anchors.age[row] = 0;
    this.anchors.ttl[row] = ttl;
    this.anchors.intervalTicks[row] = intervalTicks;
    this.anchors.colorHex[row] = colorHex;
    this.anchors.dmgM[row] = dmgM;
    this.anchors.dmgE[row] = dmgE;
    this.anchors.sourceWeaponIdx[row] = sourceWeaponIdx;
    this.anchors.pullForce[row] = pullForce;
    this.anchors.burstMul[row] = burstMul;
    this.anchors.flags[row] = flags;
    return row;
  }

  private readonly nearestEnemyScratch = { x: 0, y: 0, handle: 0 };

  /** @internal */ findNearestEnemy(x: number, y: number, maxRange: number): { x: number; y: number; handle: number } | null {
    let bestD2 = maxRange * maxRange;
    let bestAi = -1;
    // Fast path using compact active-enemy cache if populated, else fallback scan
    if (this.aeCount > 0) {
      for (let i = 0; i < this.aeCount; i++) {
        const row = this.aeRow[i]!;
        if (this.enemies.pool.alive[row] === 0) continue;
        const dx = this.aeX[i]! - x;
        const dy = this.aeY[i]! - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestAi = i;
        }
      }
      if (bestAi < 0) return null;
      this.nearestEnemyScratch.x = this.aeX[bestAi]!;
      this.nearestEnemyScratch.y = this.aeY[bestAi]!;
      this.nearestEnemyScratch.handle = this.aeHandle[bestAi]!;
      return this.nearestEnemyScratch;
    }
    let bestRow = -1;
    const maxRow = this.enemies.pool.maxRow;
    for (let r = 0; r < maxRow; r++) {
      if (this.enemies.pool.alive[r] === 0) continue;
      const dx = this.enemies.x[r]! - x;
      const dy = this.enemies.y[r]! - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestRow = r;
      }
    }
    if (bestRow < 0) return null;
    this.nearestEnemyScratch.x = this.enemies.x[bestRow]!;
    this.nearestEnemyScratch.y = this.enemies.y[bestRow]!;
    this.nearestEnemyScratch.handle = this.enemies.pool.handleOf(bestRow);
    return this.nearestEnemyScratch;
  }

  /** @internal */ recomputeSynergies(): void {
    for (let i = 0; i < this.catalog.synergies.length; i++) {
      const syn = this.catalog.synergies[i]!;
      let ok = true;
      for (const wid of syn.requiredWeaponIds) {
        const wIdx = this.catalog.weaponById.get(wid);
        if (wIdx === undefined) {
          ok = false;
          break;
        }
        const st = this.weaponStates[wIdx]!;
        if (!st.owned || !st.enabled || st.level < syn.minLevel) {
          ok = false;
          break;
        }
      }
      const prev = this.activeSynergies[i]!;
      this.activeSynergies[i] = ok;
      if (ok && !prev && this.tick > 5 && !this.isTouhouRulesActive()) {
        this.cues.push({ kind: 'sfx.spell_bonus', x: this.playerX, y: this.playerY, radius: 0, color: syn.colorHex, intensity: 1.0, priority: 0 });
        this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: Math.max(120, this.playerY - 68), radius: 0, color: syn.colorHex, intensity: 1.25, priority: 0, label: `✦ 共鸣激活 · ${syn.name}` });
      }
    }
  }

  // ---- Shared Pickups & Touhou 6-Stage Arcade Mode Helpers (delegated to touhou-director.ts) ----

  private stepSharedPickups(): void {
    stepSharedPickupsForWorld(this);
  }

  /** @internal */ grantTouhouScore(basePts: number): void {
    grantTouhouScoreForWorld(this, basePts);
  }

  private convertHostileBulletsToPoints(cx: number, cy: number, radius: number): number {
    return convertHostileBulletsToPointsForWorld(this, cx, cy, radius);
  }

  private triggerTouhouBomb(): boolean {
    return triggerTouhouBombForWorld(this);
  }

  private executeTouhouMiss(): void {
    executeTouhouMissForWorld(this);
  }

  /** @internal */ stepTouhouPlayerFire(): void {
    stepTouhouPlayerFireForWorld(this);
  }

  private stepTouhouStageDirector(): void {
    stepTouhouStageDirectorForWorld(this);
  }

  private spawnTouhouBoss(stage: BossStageScript, phaseIndex: number, isMidbossPractice = false): void {
    spawnTouhouBossForWorld(this, stage, phaseIndex, isMidbossPractice);
  }

  private onTouhouBossPhaseCleared(timedOut: boolean): void {
    onTouhouBossPhaseClearedForWorld(this, timedOut);
  }

  private proceedNextTouhouStage(): void {
    proceedNextTouhouStageForWorld(this);
  }

  /** @internal */ fireTouhouBossPattern(row: number): void {
    fireTouhouBossPatternForWorld(this, row);
  }

  /** @internal */ hasSynergy(effectKind: import('./types').SynergyDef['effectKind']): boolean {
    for (let i = 0; i < this.catalog.synergies.length; i++) {
      if (this.activeSynergies[i] && this.catalog.synergies[i]!.effectKind === effectKind) return true;
    }
    return false;
  }

  // ---- Read-Only Presentation Snapshot Publishing (delegated to snapshot-publisher.ts) ----

  publishSnapshot(out: RenderSnapshot): void {
    publishWorldSnapshot(this, out);
  }

  getHudTelemetry(): HudTelemetry {
    return buildHudTelemetryForWorld(this);
  }

  /** Deterministic state digest for automated double-run verification. */
  digest(): number {
    let h = 2166136261 >>> 0;
    const mix = (n: number) => {
      h ^= Math.trunc(n) >>> 0;
      h = Math.imul(h, 16777619) >>> 0;
    };
    mix(this.tick);
    mix(this.rng.digest());
    mix(Math.round(this.playerX * 100));
    mix(Math.round(this.playerY * 100));
    mix(this.playerBullets.pool.count);
    mix(this.enemyBullets.pool.count);
    mix(this.enemies.pool.count);
    mix(this.beams.pool.count);
    mix(this.totalKills);
    mix(this.grazeCount);
    mix(Math.round(bigToNumber(this.totalDamage.m, Math.min(6, this.totalDamage.e))));
    return h >>> 0;
  }
}
