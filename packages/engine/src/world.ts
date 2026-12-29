import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_COLUMN,
  BEAM_PULSE_RING,
  BEAM_REFRACT,
  BEAM_TELEGRAPH,
  bigAdd,
  bigCompare,
  bigFromNumber,
  bigMulScalar,
  bigPowBase,
  bigRatio01,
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
import {
  emitSynergyTeslaBurstFrom,
  firePrismRefractWeapon,
  fireTeslaArcWeapon,
  resolveMergedPrismConfig,
  resolveMergedTeslaConfig,
  type BeamCombatHost,
} from './beams-and-payloads';
import {
  damagePlayerForWorld,
  stepWorldCollisions,
  triggerBulletPayloadsForWorld,
} from './combat-collision';
import { WaveDirector } from './director';
import { EvolutionManager, MAX_EVOLUTION_CREDITS } from './evolution';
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
  clonePrestigeState,
  computePrestigeModifiers,
  createDefaultPrestigeState,
  getPrestigeUpgradeCost,
  PRESTIGE_UNLOCK_DEPTH,
  PRESTIGE_UPGRADE_DEFS,
  type PrestigeState,
  type PrestigeUpgradeKey,
} from './prestige';
import type { CompiledCatalog } from './registries';
import { publishWorldSnapshot, shiftHexHue } from './snapshot-publisher';
import {
  ANCHOR_MAGIC_SIGIL,
  ANCHOR_PRISM_CRYSTAL,
  ANCHOR_SINGULARITY,
  ANCHOR_TESLA_COIL,
  AnchorTable,
  BEAM_FLAG_HOSTILE_LETHAL,
  BeamTable,
  BFLAG_BOSS_BULLET,
  BFLAG_CANCEL_HOSTILE,
  BFLAG_GROW_RADIUS,
  BFLAG_RETURN_BUFF,
  BFLAG_SONIC_AMPLIFIED,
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
  stepTouhouBossTickForWorld,
  stepTouhouMidbossTickForWorld,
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
  resolveTouhouEndingScript,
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
  EmitterContext,
  EvolutionChoiceCard,
  EvolutionMode,
  GameMode,
  HudCharacterSignatureState,
  HudSynergyState,
  HudTelemetry,
  HudWeaponState,
  LabRuleSim,
  TouhouHudState,
} from './types';

const MAX_ASCENDED_WEAPONS = 4;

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

interface WeaponRuntimeState {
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
  private signatureCooldown = 0;
  private signatureVolleyCount = 0;
  private signatureDmgM = 0;
  private signatureDmgE = 0;
  private lastSignatureCdTicks = 16;
  private lastSignatureOverflowMul = 1.0;

  // Dual-layer AFK-viable defense (HP + Auto-Regen Shield)
  hp = 100;
  maxHp = 100;
  shield = 100;
  maxShield = 100;
  shieldRegenDelay = 0;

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
  private runMilestonesCleared = 0;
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
  private lastImportantModalTick = -9999;
  pendingAscendedChoices: readonly EvolutionChoiceCard[] | null = null;
  momentumStreak = 0;
  lastAutoPurchaseText = '等待首笔自动投资…';

  // Wave Director, Evolution Manager & Boss State
  readonly director = new WaveDirector();
  readonly evolution = new EvolutionManager();
  /** @internal */ activeBossRow = -1;
  private activeEliteCount = 0;
  milestoneBonusMult = 1.0;
  spellBannerText = '';
  spellBannerTicks = 0;

  // Presentation camera feedback
  /** @internal */ screenShake = 0;
  /** @internal */ edgeFlashColor = 0x38bdf8;
  /** @internal */ edgeFlashAlpha = 0;

  // Weapon runtime array & per-weapon cumulative BigNum damage tracking
  /** @internal */ readonly weaponStates: WeaponRuntimeState[];
  private readonly weaponLastEffectiveCd: Float32Array;
  private readonly weaponDmgM: Float64Array;
  private readonly weaponDmgE: Int32Array;
  private readonly activeSynergies: boolean[];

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

  // Pre-allocated scratch BigNums & compact active-enemy collision buffers (Zero-GC hot path!)
  /** @internal */ readonly tmpA: BigNum = { m: 0, e: 0 };
  /** @internal */ readonly tmpB: BigNum = { m: 0, e: 0 };
  /** @internal */ readonly aeRow = new Int32Array(1024);
  /** @internal */ readonly aeX = new Float64Array(1024);
  /** @internal */ readonly aeY = new Float64Array(1024);
  /** @internal */ readonly aeR = new Float32Array(1024);
  /** @internal */ readonly aeHandle = new Float64Array(1024);

  constructor(catalog: CompiledCatalog, config: WorldConfig = {}) {
    this.catalog = catalog;
    this.rng = new RngBank(config.seed ?? 2026);
    this.mode = config.mode ?? 'sandbox';
    this.playerBullets = new BulletTable(config.playerBulletCapacity ?? 16384);
    this.enemyBullets = new BulletTable(config.enemyBulletCapacity ?? 4096);
    this.enemies = new EnemyTable(config.enemyCapacity ?? 1024);
    this.beams = new BeamTable(config.beamCapacity ?? 4096);
    this.anchors = new AnchorTable(128);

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

  private countEquippedBySlotClass(slotClass: 'sub' | 'ascended'): number {
    let count = 0;
    for (let i = 0; i < this.catalog.weapons.length; i++) {
      const st = this.weaponStates[i]!;
      if (!st.owned || !st.enabled) continue;
      const cls = this.catalog.weapons[i]!.slotClass ?? 'sub';
      if (cls === slotClass) count++;
    }
    return count;
  }

  private getWeaponLockReason(idx: number): string | undefined {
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
    this.hp = this.maxHp = 100;
    this.shield = this.maxShield = 100;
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

    if (mode === 'sandbox') {
      this.touhou.practiceSpellId = null;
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
    if (sim === 'touhou') {
      this.touhou = createInitialTouhouState(this.touhou.difficulty);
      this.touhou.power = 4.0;
      this.touhou.lives = 5;
      this.touhou.bombs = 5;
    } else {
      this.hitWarnCount = 0;
      this.ceasefireTicks = 0;
      this.touhou.practiceSpellId = null;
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
    this.touhou.lives = cfg.startLives;
    this.touhou.bombs = cfg.startBombs;
    this.touhou.power = 4.0;
    this.touhou.deathbombTicks = 0;
    this.touhou.respawnFlyTicks = 0;
    this.invulnTicks = TOUHOU_RESPAWN_INVULN_TICKS;
    this.enemyBullets.pool.clear();
    this.touhou.stagePhase = this.activeBossRow >= 0 ? 'boss' : (this.touhou.midbossRow >= 0 ? 'midboss' : 'wave_late');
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
      st.enabled = true;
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

  private computeSignatureCost(level: number, out: BigNum): void {
    bigPowBase(1.22, Math.max(0, level - 1), out);
    bigMulScalar(out.m, out.e, 16, out);
  }

  private computeWeaponLevelCost(level: number, out: BigNum): void {
    bigPowBase(1.22, Math.max(0, level - 1), out);
    bigMulScalar(out.m, out.e, 18, out);
  }

  /** Manually spend GP to upgrade the active Character Signature Main Weapon! */
  manualUpgradeSignature(times = 1): number {
    if (this.mode !== 'arcade') return 0;
    let gained = 0;
    for (let k = 0; k < times; k++) {
      this.computeSignatureCost(this.signatureLevel, this.tmpA);
      if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) < 0) break;
      bigSub(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e, this.gp);
      this.signatureLevel++;
      gained++;
    }
    if (gained > 0) {
      const ch = this.getActiveCharacter();
      this.lastAutoPurchaseText = `手动升级 · ★${ch.incremental.signatureShortName} → Lv.${this.signatureLevel}`;
      this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: ch.themeColor, intensity: 0.95, priority: 1 });
    }
    return gained;
  }

  /** Manually spend GP to unlock or upgrade a Sub / Ascended weapon in Incremental Mode! */
  manualUpgradeWeapon(weaponId: string, times = 1): number {
    if (this.mode !== 'arcade') return 0;
    const idx = this.catalog.weaponById.get(weaponId);
    if (idx === undefined) return 0;
    const def = this.catalog.weapons[idx]!;
    const st = this.weaponStates[idx]!;
    let gained = 0;

    if (!st.owned) {
      if (this.getWeaponLockReason(idx)) return 0;
      bigFromNumber(def.unlockCost, this.tmpA);
      if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) < 0) return 0;
      bigSub(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e, this.gp);
      st.owned = true;
      st.enabled = true;
      st.level = 1;
      if (this.targetWeaponIdx === idx) this.targetWeaponIdx = -1;
      gained++;
      this.recomputeSynergies();
      this.lastAutoPurchaseText = `手动解锁 · ${def.shortName}`;
      this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: def.colorHex, intensity: 1.05, priority: 1 });
      return gained;
    }

    for (let k = 0; k < times; k++) {
      this.computeWeaponLevelCost(st.level, this.tmpA);
      if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) < 0) break;
      bigSub(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e, this.gp);
      st.level++;
      gained++;
    }
    if (gained > 0) {
      this.recomputeSynergies();
      this.lastAutoPurchaseText = `手动升级 · ${def.shortName} → Lv.${st.level}`;
      this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: def.colorHex, intensity: 0.9, priority: 1 });
    }
    return gained;
  }

  /** Builds a celebratory 3-choice Ascended Weapon Ceremony when defeating a 50/100/150/200 Boss! */
  private openBossAscendedCeremony(): boolean {
    const candidates: EvolutionChoiceCard[] = [];
    for (let i = 0; i < this.catalog.weapons.length; i++) {
      const w = this.catalog.weapons[i]!;
      if ((w.slotClass ?? 'sub') !== 'ascended') continue;
      if (this.weaponStates[i]!.owned) continue;
      const cdSec = ((w.ascendedBaseCdTicks ?? 230) / 60).toFixed(1);
      candidates.push({
        choiceId: `ascended:${w.id}`,
        kind: 'ascended_unlock',
        title: `★ 进阶重装 · ${w.name}`,
        tag: `低频大招 ${cdSec}s · 免费入槽`,
        description: w.description,
        colorHex: w.colorHex,
        weaponId: w.id,
      });
    }
    if (candidates.length === 0) return false;
    const rng = this.rng.stream('evolution');
    const picked: EvolutionChoiceCard[] = [];
    while (picked.length < 3 && candidates.length > 0) {
      const idx = rng.int(0, candidates.length - 1);
      picked.push(candidates.splice(idx, 1)[0]!);
    }
    this.pendingAscendedChoices = picked;
    this.paused = true;
    return true;
  }

  /** Equips the player's chosen Ascended Ultimate from the Boss Ceremony for FREE and resumes combat! */
  chooseAscendedReward(index: number): boolean {
    if (!this.pendingAscendedChoices || index < 0 || index >= this.pendingAscendedChoices.length) return false;
    const card = this.pendingAscendedChoices[index]!;
    this.pendingAscendedChoices = null;
    this.paused = false;
    if (card.weaponId) {
      const wIdx = this.catalog.weaponById.get(card.weaponId);
      if (wIdx !== undefined) {
        const st = this.weaponStates[wIdx]!;
        const prestigeMods = computePrestigeModifiers(this.prestige);
        st.owned = true;
        st.enabled = true;
        st.level = Math.max(st.level, 1 + prestigeMods.startWeaponLevelBonus);
        st.branchMask = st.branchMask || 1;
        st.cooldown = 18; // Dramatic immediate debut volley!
        this.recomputeSynergies();
        const def = this.catalog.weapons[wIdx]!;
        this.lastAutoPurchaseText = `★ 进阶入槽 · ${def.shortName}`;
        this.cues.push({ kind: 'sfx.extend_fanfare', x: this.playerX, y: this.playerY, radius: 0, color: def.colorHex, intensity: 1.2, priority: 0 });
        this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: this.playerY - 60, radius: 0, color: 0xfef08a, intensity: 1.35, priority: 0, label: `★ 装备进阶重装: ${def.shortName}!` });
      }
    }
    return true;
  }

  setAutoEvolutionMode(mode: EvolutionMode): void {
    this.autoEvolutionMode = mode;
  }

  setBuffStrategy(strategy: BuffStrategy): void {
    this.buffStrategy = strategy;
  }

  private buildEvolutionWeaponSnapshots() {
    return this.catalog.weapons.map((w, i) => ({
      id: w.id,
      owned: this.weaponStates[i]!.owned,
      level: this.weaponStates[i]!.level,
      branchMask: this.weaponStates[i]!.branchMask,
    }));
  }

  hasImportantEvolutionPending(): boolean {
    if (this.mode !== 'arcade' || this.evolution.credits <= 0 || this.evolution.pendingChoices !== null) {
      return false;
    }
    if (this.tick - this.lastImportantModalTick < 900) return false;
    return this.evolution.hasUnlockableBranch(this.catalog, this.buildEvolutionWeaponSnapshots());
  }

  /** Open the 3-choice Evolution modal (pauses simulation cleanly unless pauseGame is false). */
  openEvolutionModal(grantSandboxCredit = false, pauseGame = true): boolean {
    if (grantSandboxCredit && this.evolution.credits <= 0) {
      this.evolution.grantCredit(1);
    }
    const snaps = this.buildEvolutionWeaponSnapshots();
    const opened = this.evolution.openOffer(this.catalog, snaps, this.rng.stream('evolution'));
    if (opened && pauseGame) {
      this.paused = true;
      this.lastImportantModalTick = this.tick;
    }
    return opened;
  }

  /** Select one of the 3 evolution choices (0, 1, or 2) and resume combat. */
  chooseEvolution(index: number): boolean {
    const picked = this.evolution.applyChoice(index, (weaponId, branchIndex) => {
      this.unlockWeaponBranch(weaponId, branchIndex, false);
    });
    if (!picked) return false;
    // Apply immediate defense boost if shield buff was picked
    const defMul = this.evolution.getDefenseMultiplier();
    this.maxShield = Math.round(100 * defMul + (this.level - 1) * 4);
    this.maxHp = Math.round(100 * defMul + (this.level - 1) * 8);
    this.shield = Math.min(this.maxShield, this.shield + this.maxShield * 0.35);
    this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.35);
    this.cues.push({
      kind: 'sfx.upgrade_chime',
      x: this.playerX,
      y: this.playerY,
      radius: 0,
      color: picked.colorHex,
      intensity: 1.15,
      priority: 0,
    });
    this.paused = false;
    return true;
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
  exportSaveState(): import('./types').GameSaveState {
    return {
      version: 1,
      savedAtMs: Date.now(),
      playerCharacterId: this.playerCharacterId,
      signatureLevel: this.signatureLevel,
      runMilestonesCleared: this.runMilestonesCleared,
      depth: this.depth,
      level: this.level,
      xp: this.xp,
      xpNext: this.xpNext,
      gp: { m: this.gp.m, e: this.gp.e },
      totalKills: this.totalKills,
      milestoneBonusMult: this.milestoneBonusMult,
      momentumStreak: this.momentumStreak,
      maxHp: this.maxHp,
      maxShield: this.maxShield,
      farmCurrentDepth: this.farmCurrentDepth,
      grazeCount: this.grazeCount,
      overdriveEnergy: this.overdriveEnergy,
      prestige: clonePrestigeState(this.prestige),
      autoPlayPreset: this.autoPlayPreset,
      autoEvolutionMode: this.autoEvolutionMode,
      buffStrategy: this.buffStrategy,
      autoOverdrive: this.autoOverdrive,
      targetWeaponId: this.targetWeaponIdx >= 0 ? (this.catalog.weapons[this.targetWeaponIdx]?.id ?? null) : null,
      career: {
        maxDepthReached: this.mode === 'sandbox' ? this.maxDepthReached : Math.max(this.maxDepthReached, this.depth),
        maxGrazeCount: this.mode === 'sandbox' ? this.maxGrazeCount : Math.max(this.maxGrazeCount, this.grazeCount),
        totalKillsAllTime: this.mode === 'sandbox' ? this.totalKillsAllTime : Math.max(this.totalKillsAllTime, this.totalKills),
        milestonesCleared: Array.from(this.milestonesCleared).sort((a, b) => a - b),
      },
      weapons: this.catalog.weapons.map((w, i) => ({
        id: w.id,
        owned: this.weaponStates[i]!.owned,
        enabled: this.weaponStates[i]!.enabled,
        level: this.weaponStates[i]!.level,
        branchMask: this.weaponStates[i]!.branchMask,
      })),
      evolution: {
        credits: this.evolution.credits,
        totalEarned: this.evolution.totalEarned,
        buffs: this.evolution.getBuffSummary(),
      },
    };
  }

  /** Restore an Endless Arcade save snapshot safely (validates fields & resets arena cleanly). */
  importSaveState(save: import('./types').GameSaveState): boolean {
    if (!save || save.version !== 1 || !Number.isFinite(save.depth) || save.depth < 1) return false;
    if (save.playerCharacterId) this.setPlayerCharacter(save.playerCharacterId);
    this.reset('arcade');
    this.depth = Math.max(1, Math.floor(save.depth));
    this.signatureLevel = Math.max(1, Math.floor(save.signatureLevel || Math.max(1, Math.floor(save.depth / 2))));
    this.runMilestonesCleared = Math.max(
      0,
      Math.floor(save.runMilestonesCleared ?? Math.floor((this.depth - 1) / 50)),
    );
    this.level = Math.max(1, Math.floor(save.level || 1));
    this.xp = Math.max(0, Number.isFinite(save.xp) ? save.xp : 0);
    this.xpNext = Math.max(20, Number.isFinite(save.xpNext) ? save.xpNext : 35);
    if (save.gp && Number.isFinite(save.gp.m) && Number.isFinite(save.gp.e)) {
      this.gp.m = save.gp.m;
      this.gp.e = Math.trunc(save.gp.e);
    }
    this.totalKills = Math.max(0, Math.floor(save.totalKills || 0));
    this.milestoneBonusMult = Math.max(1, Number.isFinite(save.milestoneBonusMult) ? save.milestoneBonusMult : 1);
    this.momentumStreak = Math.max(0, Math.min(10, Math.floor(save.momentumStreak || 0)));
    this.maxHp = Math.max(100, Number.isFinite(save.maxHp) ? save.maxHp : 100);
    this.hp = this.maxHp;
    this.maxShield = Math.max(100, Number.isFinite(save.maxShield) ? save.maxShield : 100);
    this.shield = this.maxShield;
    this.farmCurrentDepth = !!save.farmCurrentDepth;
    if (Number.isFinite(save.grazeCount)) this.grazeCount = Math.max(0, Math.floor(save.grazeCount!));
    if (Number.isFinite(save.overdriveEnergy)) this.overdriveEnergy = Math.max(0, Math.min(100, save.overdriveEnergy!));
    if (save.prestige) {
      this.prestige = {
        shards: Math.max(0, Math.floor(save.prestige.shards || 0)),
        totalShardsEarned: Math.max(0, Math.floor(save.prestige.totalShardsEarned || 0)),
        rebirthCount: Math.max(0, Math.floor(save.prestige.rebirthCount || 0)),
        upgrades: {
          gp_gain: Math.max(0, Math.floor(save.prestige.upgrades?.gp_gain || 0)),
          start_level: Math.max(0, Math.floor(save.prestige.upgrades?.start_level || 0)),
          hit_tolerance: Math.max(0, Math.floor(save.prestige.upgrades?.hit_tolerance || 0)),
          collect_bonus: Math.max(0, Math.floor(save.prestige.upgrades?.collect_bonus || 0)),
          ceasefire_recovery: Math.max(0, Math.floor(save.prestige.upgrades?.ceasefire_recovery || 0)),
        },
      };
    }
    this.autoPlayPreset = save.autoPlayPreset || 'prism_tesla';
    this.autoEvolutionMode = save.autoEvolutionMode || 'important';
    this.buffStrategy = save.buffStrategy || 'offense';
    this.autoOverdrive = save.autoOverdrive ?? true;
    this.targetWeaponIdx = save.targetWeaponId ? (this.catalog.weaponById.get(save.targetWeaponId) ?? -1) : -1;

    if (Array.isArray(save.weapons)) {
      for (const ws of save.weapons) {
        const idx = this.catalog.weaponById.get(ws.id);
        if (idx === undefined) continue;
        const st = this.weaponStates[idx]!;
        st.owned = !!ws.owned;
        st.enabled = !!ws.enabled;
        st.level = Math.max(1, Math.floor(ws.level || 1));
        st.branchMask = Math.max(0, Math.trunc(ws.branchMask || 0));
      }
    }

    if (save.evolution) {
      this.evolution.credits = Math.max(0, Math.min(MAX_EVOLUTION_CREDITS, Math.floor(save.evolution.credits || 0)));
      this.evolution.totalEarned = Math.max(0, Math.floor(save.evolution.totalEarned || 0));
      const b = save.evolution.buffs;
      if (b) {
        this.evolution.buffs.damageStacks = Math.max(0, Math.floor(b.damageStacks || 0));
        this.evolution.buffs.fireRateStacks = Math.max(0, Math.floor(b.fireRateStacks || 0));
        this.evolution.buffs.shieldStacks = Math.max(0, Math.floor(b.shieldStacks || 0));
        this.evolution.buffs.grazeOverdriveStacks = Math.max(0, Math.floor(b.grazeOverdriveStacks || 0));
        this.evolution.buffs.beamSplitStacks = Math.max(0, Math.floor(b.beamSplitStacks || 0));
      }
    }

    if (save.career) {
      this.maxDepthReached = Math.max(this.maxDepthReached, Math.floor(save.career.maxDepthReached || this.depth));
      this.maxGrazeCount = Math.max(this.maxGrazeCount, Math.floor(save.career.maxGrazeCount || 0));
      this.totalKillsAllTime = Math.max(this.totalKillsAllTime, Math.floor(save.career.totalKillsAllTime || this.totalKills));
      if (Array.isArray(save.career.milestonesCleared)) {
        for (const m of save.career.milestonesCleared) {
          if (Number.isFinite(m) && m > 0) this.milestonesCleared.add(Math.floor(m));
        }
      }
    }

    this.invulnTicks = 60;
    this.lastAutoPurchaseText = `已恢复第 ${this.depth} 层进度`;
    this.recomputeSynergies();
    return true;
  }

  private makeDirectorApi() {
    return {
      depth: this.depth,
      enemyCount: this.enemies.pool.count,
      activeBossRow: this.activeBossRow,
      activeEliteGateCount: this.activeEliteCount,
      tempoMul: this.grazeMult + (this.playerY < ARENA_HEIGHT * 0.66 ? 0.65 : 0),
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
    // Touhou Mode: Fixed-number 1.00–4.00 Power + High/Low Shift Options firing!
    if (this.isTouhouRulesActive()) {
      if (this.touhou.respawnFlyTicks === 0 && this.touhou.stagePhase !== 'dialogue' && this.touhou.stagePhase !== 'stage_clear') {
        this.stepTouhouPlayerFire();
      }
      this.stepAnchors(this.makeBeamHost());
      return;
    }

    // Incremental v2: Ceasefire pauses all weapon fire until recovery!
    if (this.ceasefireTicks > 0) {
      this.stepAnchors(this.makeBeamHost());
      return;
    }

    const debuffDmgMul = Math.max(0.40, 1.0 - this.hitWarnCount * 0.10);
    const moonFireMul = this.moonBuffTicks > 0 ? 1.15 : 1.0;
    const moonDmgMul = this.moonBuffTicks > 0 ? 1.20 : 1.0;
    const overdriveFireMul = (this.overdriveTicks > 0 ? (this.mode === 'sandbox' ? 1.8 : 1.35) : 1.0)
      * this.evolution.getFireRateMultiplier()
      * moonFireMul;
    const overdriveDmgMul = this.overdriveTicks > 0 ? (this.mode === 'sandbox' ? 1.45 : 1.35) : 1.0;
    const grazeDmgMul = (1.0 + (this.grazeMult - 1.0) * 0.40)
      * this.evolution.getDamageMultiplier()
      * this.milestoneBonusMult
      * moonDmgMul
      * debuffDmgMul;
    const beamHost = this.makeBeamHost();

    // 4.0 Character Signature Main Weapon (Incremental Mode Slot 0 — always active, defines character identity!)
    if (this.mode === 'arcade') {
      this.stepSignatureMainWeapon(overdriveFireMul, grazeDmgMul * overdriveDmgMul);
    }

    for (let wIdx = 0; wIdx < this.catalog.weapons.length; wIdx++) {
      const st = this.weaponStates[wIdx]!;
      if (!st.owned || !st.enabled) continue;
      const def = this.catalog.weapons[wIdx]!;
      const primaryKind = def.branches[0]?.attackKind;
      if (!primaryKind) continue;

      const isAscendedInArcade = this.mode === 'arcade' && (def.slotClass ?? 'sub') === 'ascended';
      const levelSpeedDecay = Math.pow(0.975, Math.min(30, st.level - 1));
      const baseInterval = isAscendedInArcade ? (def.ascendedBaseCdTicks ?? 230) : def.fireIntervalTicks;
      const hardMinCd = isAscendedInArcade
        ? (def.ascendedMinCdTicks ?? 175)
        : (this.mode === 'sandbox' ? def.minFireIntervalTicks : Math.max(def.minFireIntervalTicks, 10));
      const rawCd = (baseInterval * levelSpeedDecay) / Math.max(0.5, overdriveFireMul);
      const actualCd = Math.max(hardMinCd, Math.round(rawCd));
      const overflowRateDmgMul = rawCd < hardMinCd ? Math.min(3.2, hardMinCd / Math.max(1, rawCd)) : 1.0;
      const ascendedImpactMul = isAscendedInArcade ? (def.ascendedImpactMul ?? 4.2) : 1.0;
      this.weaponLastEffectiveCd[wIdx] = actualCd;

      // Compute BigNum weapon damage = base * growth^(lv-1) * grazeDmgMul * overdriveDmgMul * overflowRateDmgMul * ascendedImpactMul
      bigPowBase(def.damageGrowthPerLevel, st.level - 1, this.tmpA);
      bigMulScalar(
        this.tmpA.m,
        this.tmpA.e,
        def.baseDamage * grazeDmgMul * overdriveDmgMul * overflowRateDmgMul * ascendedImpactMul,
        this.tmpA,
      );
      const dmgM = this.tmpA.m;
      const dmgE = this.tmpA.e;

      // Handle Orbital Ring continuously (merges ALL unlocked branches!)
      if (primaryKind === 'orbital_ring') {
        const mergedOrb = this.resolveMergedOrbitalConfig(def.branches, st.branchMask);
        if (mergedOrb) this.stepOrbitalWeapon(wIdx, st, mergedOrb, dmgM, dmgE);
        continue;
      }

      // Deploy Prism Relay Crystals / High-Voltage Arc Coils if any unlocked branch enables them!
      if (primaryKind === 'prism_refract') {
        const pCfg = resolveMergedPrismConfig(def.branches, st.branchMask);
        if (pCfg?.deployRelayTowers) {
          st.deployTimer--;
          if (st.deployTimer <= 0) {
            st.deployTimer = isAscendedInArcade ? 260 : 175;
            const rng = this.rng.stream('deploy');
            this.spawnAnchor(
              ANCHOR_PRISM_CRYSTAL,
              Math.max(120, Math.min(ARENA_WIDTH - 120, this.playerX + rng.range(-230, 230))),
              Math.max(220, Math.min(ARENA_HEIGHT - 260, this.playerY - rng.range(120, 320))),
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
            const rng = this.rng.stream('deploy');
            this.spawnAnchor(
              ANCHOR_TESLA_COIL,
              Math.max(110, Math.min(ARENA_WIDTH - 110, this.playerX + rng.range(-250, 250))),
              Math.max(200, Math.min(ARENA_HEIGHT - 240, this.playerY - rng.range(140, 340))),
              36, 450, 45, 0x38bdf8, dmgM, dmgE, wIdx, 0, 1,
            );
          }
        }
      }

      // True 1-tick decrement: rate multipliers NEVER pierce hard visual cooldown floor!
      if (st.cooldown > 0) {
        st.cooldown -= 1;
        continue;
      }

      let fired = false;
      if (primaryKind === 'prism_refract') {
        fired = firePrismRefractWeapon(beamHost, this.playerX, this.playerY - 16, st.level, dmgM, dmgE, wIdx, def.branches, st.branchMask);
      } else if (primaryKind === 'tesla_arc') {
        fired = fireTeslaArcWeapon(beamHost, this.playerX, this.playerY - 14, st.level, dmgM, dmgE, wIdx, def.branches, st.branchMask);
      } else if (primaryKind === 'singularity') {
        const sc = this.resolveMergedSingularityConfig(def.branches, st.branchMask);
        if (sc) {
          const target = this.findNearestEnemy(this.playerX, this.playerY, 1300);
          const sx = target ? target.x : this.playerX;
          const sy = target ? target.y : Math.max(240, this.playerY - 360);
          const rad = sc.radius + Math.min(90, (st.level - 1) * 4.5);
          this.spawnAnchor(
            ANCHOR_SINGULARITY, sx, sy, rad, sc.durationTicks, sc.dotIntervalTicks,
            0xe0f2fe, dmgM, dmgE, wIdx, sc.pullForce, sc.burstMul, sc.cancelEnemyBullets ? 1 : 0,
          );
          fired = true;
        }
      } else if (primaryKind === 'pulse_wave') {
        const pc = this.resolveMergedPulseConfig(def.branches, st.branchMask);
        if (pc) {
          fired = this.firePulseWaveWeapon(wIdx, st, pc, dmgM, dmgE);
        }
      } else if (primaryKind === 'bullet_emitter') {
        const mask = st.branchMask || 1;
        if (this.mode === 'sandbox') {
          // Lab Sandbox: fire ALL unlocked branches simultaneously for full showcase
          for (let b = 0; b < def.branches.length; b++) {
            if ((mask & (1 << b)) === 0) continue;
            if (this.fireEmitterWeapon(wIdx, st, def.branches[b]!, dmgM, dmgE, def.sfxCue)) {
              fired = true;
            }
          }
        } else {
          // Incremental v3: crisp visual cadence! Fire primary branch + alternate extra branches with +22% synergy dmg
          const unlocked: number[] = [];
          for (let b = 0; b < def.branches.length; b++) {
            if ((mask & (1 << b)) !== 0) unlocked.push(b);
          }
          if (unlocked.length === 0) unlocked.push(0);
          const branchBonusMul = 1 + Math.max(0, unlocked.length - 1) * 0.22;
          const pickedBranchIdx = unlocked[st.volleyCount % unlocked.length]!;
          if (this.fireEmitterWeapon(wIdx, st, def.branches[pickedBranchIdx]!, dmgM * branchBonusMul, dmgE, def.sfxCue)) {
            fired = true;
          }
        }
        // Highlight Special: 「极彩·究极星芒炮」 — Star Kaleidoscope converges familiars every 4th/5th volley into a full-screen rainbow mega-column!
        const megaEvery = isAscendedInArcade ? 2 : 5;
        if (fired && def.id === 'weapon.star_kaleidoscope' && st.volleyCount > 0 && st.volleyCount % megaEvery === 0 && (st.level >= 5 || (mask & 2) !== 0)) {
          this.fireStarMegaBeam(wIdx, dmgM, dmgE);
        }
      }

      st.cooldown = fired ? actualCd : 12;
      if (fired) st.volleyCount++;
    }

    // Update deployed battlefield anchors (Singularities, Tesla Coils, Prism Crystals)
    this.stepAnchors(beamHost);
  }

  /** Fires the active character's Exclusive Signature Main Weapon in Incremental Mode (Slot 0). */
  private stepSignatureMainWeapon(rateMul: number, totalDmgMul: number): void {
    const ch = this.getActiveCharacter();
    const sig = ch.incremental;
    const levelSpeedDecay = Math.pow(0.975, Math.min(28, this.signatureLevel - 1));
    const rawCd = (sig.fireIntervalTicks * levelSpeedDecay) / Math.max(0.5, rateMul);
    const actualCd = Math.max(sig.hardMinCdTicks, Math.round(rawCd));
    const overflowMul = rawCd < sig.hardMinCdTicks ? Math.min(3.2, sig.hardMinCdTicks / Math.max(1, rawCd)) : 1.0;
    this.lastSignatureCdTicks = actualCd;
    this.lastSignatureOverflowMul = overflowMul;

    if (this.signatureCooldown > 0) {
      this.signatureCooldown -= 1;
      return;
    }

    const emitterIdx = this.catalog.emitterById.get(sig.emitterId) ?? -1;
    const bulletIdx = this.catalog.bulletById.get(sig.bulletId) ?? -1;
    if (emitterIdx < 0 || bulletIdx < 0) return;

    const isCritVolley = sig.passiveKind === 'crit_cadence' && (this.signatureVolleyCount % 4 === 3);
    const critMul = isCritVolley ? 1.8 : 1.0;
    if (isCritVolley) {
      this.cues.push({
        kind: 'vfx.spark_burst',
        x: this.playerX,
        y: this.playerY - 18,
        radius: 26,
        color: ch.secondaryColor,
        intensity: 0.72,
        priority: 2,
      });
    }
    bigPowBase(sig.damageGrowthPerLevel, this.signatureLevel - 1, this.tmpA);
    bigMulScalar(this.tmpA.m, this.tmpA.e, sig.baseDamage * totalDmgMul * overflowMul * critMul, this.tmpA);
    const dmgM = this.tmpA.m;
    const dmgE = this.tmpA.e;

    const emitter = this.catalog.emitters[emitterIdx]!;
    const nearest = this.findNearestEnemy(this.playerX, this.playerY, 1400);
    const aimAngle = nearest
      ? Math.atan2(nearest.y - this.playerY, nearest.x - this.playerX)
      : -Math.PI * 0.5;
    const count = Math.min(sig.maxCount, Math.round(sig.baseCount + (this.signatureLevel - 1) * 0.22));
    const originX = this.playerX;
    const originY = this.playerY - 16;

    const ectx: EmitterContext = {
      baseAngle: aimAngle,
      count: Math.max(1, count),
      speed: sig.speed,
      spreadRad: sig.spreadRad,
      tick: this.tick,
      volleyIndex: this.signatureVolleyCount,
      param0: 110,
      param1: 0,
      emit: (ox, oy, angle, spd, colorShiftHue = 0, p0 = 0, p1 = 0) => {
        const tint = (this.signatureVolleyCount & 1) === 1 && ch.touhou.optionFormation === 'twin'
          ? ch.secondaryColor
          : ch.themeColor;
        this.spawnPlayerBullet(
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
    this.signatureCooldown = actualCd;
    this.signatureVolleyCount++;
    if ((this.signatureVolleyCount & 1) === 0) {
      this.cues.push({
        kind: sig.sfxCue,
        x: this.playerX,
        y: this.playerY,
        radius: 0,
        color: ch.themeColor,
        intensity: 0.42,
        priority: 2,
      });
    }
  }

  /** Highlight Special: 「极彩·究极星芒炮」 — full-height prismatic rainbow star column! */
  private fireStarMegaBeam(wIdx: number, dmgM: number, dmgE: number): void {
    const px = this.playerX;
    const py = this.playerY - 18;
    const hueHex = shiftHexHue(0xfacc15, (this.tick * 0.04) % 1);
    const rimHex = shiftHexHue(0x38f2ff, (this.tick * 0.04 + 0.35) % 1);
    this.spawnBeamRow(BEAM_COLUMN, px, py, px, 0, 26, 48, 0xffffff, hueHex, 4, 14, 18, this.rng.stream('vfx').nextU32(), 0, 0, 1);
    this.spawnBeamRow(BEAM_COLUMN, px, py, px, 0, 14, 28, 0xfef08a, rimHex, 2, 16, 16, this.rng.stream('vfx').nextU32(), 1, 0, 1);
    this.cues.push({ kind: 'vfx.float_text', x: px, y: Math.max(120, py - 90), radius: 0, color: 0xfef08a, intensity: 1.2, priority: 0, label: '✦ 究极星芒炮!' });
    this.cues.push({ kind: 'sfx.overdrive_burst', x: px, y: py, radius: 0, color: hueHex, intensity: 0.75, priority: 1, pitchScale: 1.25 });

    bigMulScalar(dmgM, dmgE, 5.2, this.tmpB);
    const megaM = this.tmpB.m;
    const megaE = this.tmpB.e;
    const eMax = this.enemies.pool.maxRow;
    for (let er = 0; er < eMax; er++) {
      if (this.enemies.pool.alive[er] === 0) continue;
      if (this.enemies.y[er]! <= py + 24 && Math.abs(this.enemies.x[er]! - px) <= 58 + this.enemies.radius[er]!) {
        this.damageEnemy(er, megaM, megaE, wIdx);
      }
    }
  }

  private fireEmitterWeapon(
    wIdx: number,
    st: WeaponRuntimeState,
    branch: import('./types').WeaponBranchDef,
    dmgM: number,
    dmgE: number,
    sfxCue: CueEvent['kind'],
  ): boolean {
    const emitterIdx = branch.emitterId ? (this.catalog.emitterById.get(branch.emitterId) ?? -1) : -1;
    const bulletIdx = branch.bulletId ? (this.catalog.bulletById.get(branch.bulletId) ?? -1) : -1;
    if (emitterIdx < 0 || bulletIdx < 0) return false;

    const emitter = this.catalog.emitters[emitterIdx]!;
    const nearest = this.findNearestEnemy(this.playerX, this.playerY, 1400);
    const aimAngle = nearest
      ? Math.atan2(nearest.y - this.playerY, nearest.x - this.playerX)
      : -Math.PI * 0.5;

    const baseCount = branch.baseCount ?? 3;
    const perLv = branch.countPerLevels ?? 0.5;
    const maxCount = branch.maxCount ?? 24;
    const splitBonus = 1 + this.evolution.getBonusSplitCount() * 0.15;
    const count = Math.min(Math.round(maxCount * 1.5), Math.round((baseCount + (st.level - 1) * perLv) * splitBonus));
    const speed = branch.speed ?? 650;
    const spread = branch.spreadRad ?? 0.85;

    const mountOffsets: [number, number][] =
      branch.mountKind === 'wings'
        ? [[-34, 8], [34, 8]]
        : branch.mountKind === 'orbitals'
          ? [
              [Math.cos(this.tick * 0.06) * 58, Math.sin(this.tick * 0.06) * 58],
              [Math.cos(this.tick * 0.06 + Math.PI) * 58, Math.sin(this.tick * 0.06 + Math.PI) * 58],
            ]
          : [[0, -14]];

    for (const [mx, my] of mountOffsets) {
      const originX = this.playerX + mx;
      const originY = this.playerY + my;
      const ectx: EmitterContext = {
        baseAngle: aimAngle,
        count: Math.max(1, Math.round(count / mountOffsets.length)),
        speed,
        spreadRad: spread,
        tick: this.tick,
        volleyIndex: st.volleyCount,
        param0: branch.emitterParam0 ?? 0,
        param1: branch.emitterParam1 ?? 0,
        emit: (ox, oy, angle, spd, colorShiftHue = 0, p0 = 0, p1 = 0) => {
          this.spawnPlayerBullet(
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

    this.cues.push({
      kind: sfxCue,
      x: this.playerX,
      y: this.playerY,
      radius: 0,
      color: branch.colorHex,
      intensity: 0.45,
      priority: 2,
    });
    return true;
  }

  /** @internal */ resolveMergedOrbitalConfig(
    branches: readonly import('./types').WeaponBranchDef[],
    branchMask: number,
  ): NonNullable<import('./types').WeaponBranchDef['orbitalConfig']> | null {
    const mask = branchMask || 1;
    let base: NonNullable<import('./types').WeaponBranchDef['orbitalConfig']> | null = null;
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

  private resolveMergedSingularityConfig(
    branches: readonly import('./types').WeaponBranchDef[],
    branchMask: number,
  ): NonNullable<import('./types').WeaponBranchDef['singularityConfig']> | null {
    const mask = branchMask || 1;
    let base: NonNullable<import('./types').WeaponBranchDef['singularityConfig']> | null = null;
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

  private resolveMergedPulseConfig(
    branches: readonly import('./types').WeaponBranchDef[],
    branchMask: number,
  ): NonNullable<import('./types').WeaponBranchDef['pulseConfig']> | null {
    const mask = branchMask || 1;
    let base: NonNullable<import('./types').WeaponBranchDef['pulseConfig']> | null = null;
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

  private firePulseWaveWeapon(
    wIdx: number,
    st: WeaponRuntimeState,
    cfg: NonNullable<import('./types').WeaponBranchDef['pulseConfig']>,
    dmgM: number,
    dmgE: number,
  ): boolean {
    const rad = Math.min(260, cfg.radius + Math.min(45, (st.level - 1) * 2.5));
    const px = this.playerX;
    const py = this.playerY;

    // Emit crisp cyan-blue Aegis Pulse Ring (and secondary resonance ring if unlocked)
    this.spawnBeamRow(BEAM_PULSE_RING, px, py, px, py, 7, rad, 0xe0f2fe, 0x38bdf8, 0, 12, 16, this.rng.stream('vfx').nextU32(), 0, 0, 1);
    if (cfg.doubleRing) {
      this.spawnBeamRow(BEAM_PULSE_RING, px, py, px, py, 5, rad * 1.18, 0xffffff, 0x0ea5e9, 4, 12, 18, this.rng.stream('vfx').nextU32(), 1, 0, 1);
    }
    this.cues.push({ kind: 'sfx.shield_nova', x: px, y: py, radius: rad, color: 0x38bdf8, intensity: 0.65, priority: 2 });

    // Damage & push back non-boss enemies inside the personal shield perimeter
    const eMax = this.enemies.pool.maxRow;
    for (let er = 0; er < eMax; er++) {
      if (this.enemies.pool.alive[er] === 0) continue;
      const dx = this.enemies.x[er]! - px;
      const dy = this.enemies.y[er]! - py;
      const d = Math.hypot(dx, dy);
      if (d <= rad + this.enemies.radius[er]!) {
        this.damageEnemy(er, dmgM, dmgE, wIdx);
        if (this.enemies.pool.alive[er] === 1 && this.enemies.isBoss[er] === 0 && d > 1) {
          const push = Math.min(85, cfg.pushForce * (1 - d / (rad + 40)));
          this.enemies.x[er] = Math.max(24, Math.min(ARENA_WIDTH - 24, this.enemies.x[er]! + (dx / d) * push));
          this.enemies.y[er] = Math.max(40, Math.min(ARENA_HEIGHT - 60, this.enemies.y[er]! + (dy / d) * push));
        }
      }
    }

    // Close-range defensive bullet clear around player (ALWAYS protects young Boss bullets!)
    if (cfg.cancelBullets) {
      const cleared = this.clearHostileBullets(px, py, Math.min(220, rad), false);
      if (cleared > 0 && cfg.counterBulletId) {
        const bIdx = this.catalog.bulletById.get(cfg.counterBulletId) ?? -1;
        if (bIdx >= 0) {
          const spawnCnt = Math.min(cfg.counterMaxPerWave ?? 12, cleared);
          for (let i = 0; i < spawnCnt; i++) {
            const a = -Math.PI * 0.5 + ((i / Math.max(1, spawnCnt - 1)) - 0.5) * 2.2;
            this.spawnPlayerBullet(bIdx, px + Math.cos(a) * 28, py + Math.sin(a) * 28, a, 580, dmgM, dmgE, wIdx, (i / spawnCnt) * 0.15, 0, 0, 0);
          }
        }
      }
    }

    if (cfg.shieldRegenFrac && cfg.shieldRegenFrac > 0 && this.shield < this.maxShield) {
      this.shield = Math.min(this.maxShield, this.shield + this.maxShield * cfg.shieldRegenFrac);
    }

    return true;
  }

  private stepOrbitalWeapon(
    wIdx: number,
    st: WeaponRuntimeState,
    cfg: NonNullable<import('./types').WeaponBranchDef['orbitalConfig']>,
    dmgM: number,
    dmgE: number,
  ): void {
    const orbCount = Math.min(cfg.maxOrbs, cfg.baseOrbs + Math.floor((st.level - 1) / 3));
    const breathe = Math.sin(this.tick * 0.045) * cfg.breatheAmp;
    const rad = cfg.orbitRadius + breathe;
    const baseTheta = this.tick * FIXED_DT * cfg.orbitSpeed;
    const orbHitR = 22;

    for (let i = 0; i < orbCount; i++) {
      const theta = baseTheta + (i / orbCount) * Math.PI * 2;
      const ox = this.playerX + Math.cos(theta) * rad;
      const oy = this.playerY + Math.sin(theta) * rad;

      // Close-range defensive bullet shredding near the player (never erases freshly-spawned Boss barrages far away!)
      // Only shred bullets after they have had a chance to graze, or award partial graze when Shift-focusing!
      if (cfg.cancelBullets && Math.hypot(ox - this.playerX, oy - this.playerY) <= 155) {
        const cleared = this.clearHostileBullets(ox, oy, orbHitR + 6, false);
        if (cleared > 0 && this.playerFocus) {
          this.grazeCount += cleared;
          this.grazeDecayTimer = 150;
          const gMul = this.evolution.getGrazeOverdriveMultiplier();
          const maxGraze = 2.5 + this.evolution.buffs.grazeOverdriveStacks * 0.35;
          this.grazeMult = Math.min(maxGraze, this.grazeMult + 0.025 * cleared * gMul);
        }
        if (cleared > 0 && this.hasSynergy('orb_counter_barrage') && cfg.fireBulletId) {
          const bIdx = this.catalog.bulletById.get(cfg.fireBulletId) ?? -1;
          if (bIdx >= 0) {
            this.spawnPlayerBullet(bIdx, ox, oy, theta, 560, dmgM, dmgE, wIdx, 0, 0, 0, 0);
          }
        }
      }

      // Periodic contact damage to enemies near orb
      if (this.tick % 8 === 0) {
        const eMax = this.enemies.pool.maxRow;
        for (let er = 0; er < eMax; er++) {
          if (this.enemies.pool.alive[er] === 0) continue;
          const dist = Math.hypot(this.enemies.x[er]! - ox, this.enemies.y[er]! - oy);
          if (dist <= orbHitR + this.enemies.radius[er]!) {
            this.damageEnemy(er, dmgM, dmgE, wIdx);
          }
        }
      }

      // Optional homing talisman firing from each Yin-Yang Orb!
      if (cfg.fireBulletId && cfg.fireIntervalTicks && (this.tick + i * 9) % cfg.fireIntervalTicks === 0) {
        const bIdx = this.catalog.bulletById.get(cfg.fireBulletId) ?? -1;
        if (bIdx >= 0) {
          this.spawnPlayerBullet(bIdx, ox, oy, theta, 440, dmgM, dmgE, wIdx, 0, 0, 0, 0);
        }
      }
    }
  }

  private stepAnchors(beamHost: BeamCombatHost): void {
    const aMax = this.anchors.pool.maxRow;
    const singTesla = this.hasSynergy('singularity_tesla');
    let prevSingX = -1;
    let prevSingY = -1;
    let prevSingRow = -1;

    for (let a = 0; a < aMax; a++) {
      if (this.anchors.pool.alive[a] === 0) continue;
      const age = (this.anchors.age[a] = this.anchors.age[a]! + 1);
      const ttl = this.anchors.ttl[a]!;
      const kind = this.anchors.kind[a]!;
      const ax = this.anchors.x[a]!;
      const ay = this.anchors.y[a]!;
      const rad = this.anchors.radius[a]!;

      if (kind === ANCHOR_SINGULARITY) {
        // Highlight Special: 「双星引力潮汐光带」 — paired Singularities link with a slicing tidal beam!
        if (prevSingRow >= 0 && this.tick % 8 === 0) {
          this.spawnBeamRow(BEAM_REFRACT, prevSingX, prevSingY, ax, ay, 7.5, 14, 0xffffff, 0x7dd3fc, 0, 5, 10, this.rng.stream('vfx').nextU32(), 0, 0, 1);
          const segDx = ax - prevSingX;
          const segDy = ay - prevSingY;
          const segLen2 = Math.max(1, segDx * segDx + segDy * segDy);
          const eMaxT = this.enemies.pool.maxRow;
          bigMulScalar(this.anchors.dmgM[a]!, this.anchors.dmgE[a]!, 1.35, this.tmpB);
          const tetherM = this.tmpB.m;
          const tetherE = this.tmpB.e;
          for (let er = 0; er < eMaxT; er++) {
            if (this.enemies.pool.alive[er] === 0) continue;
            const ex = this.enemies.x[er]!;
            const ey = this.enemies.y[er]!;
            const tProj = Math.max(0, Math.min(1, ((ex - prevSingX) * segDx + (ey - prevSingY) * segDy) / segLen2));
            const cx = prevSingX + segDx * tProj;
            const cy = prevSingY + segDy * tProj;
            const hitR = 26 + this.enemies.radius[er]!;
            if ((ex - cx) * (ex - cx) + (ey - cy) * (ey - cy) <= hitR * hitR) {
              this.damageEnemy(er, tetherM, tetherE, this.anchors.sourceWeaponIdx[a]!);
            }
          }
        }
        prevSingX = ax;
        prevSingY = ay;
        prevSingRow = a;
        // Pull non-boss enemies inward
        const eMax = this.enemies.pool.maxRow;
        const pull = this.anchors.pullForce[a]!;
        for (let er = 0; er < eMax; er++) {
          if (this.enemies.pool.alive[er] === 0 || this.enemies.isBoss[er] !== 0) continue;
          const dx = ax - this.enemies.x[er]!;
          const dy = ay - this.enemies.y[er]!;
          const d = Math.hypot(dx, dy);
          if (d > 8 && d <= rad) {
            const f = (pull * FIXED_DT) / d;
            this.enemies.x[er] = this.enemies.x[er]! + dx * f;
            this.enemies.y[er] = this.enemies.y[er]! + dy * f;
          }
        }
        // Event Horizon gently slows nearby non-boss enemy bullets instead of spawn-camping & deleting Boss danmaku!
        if ((this.anchors.flags[a]! & 1) !== 0 && age % 6 === 0) {
          const ebMax = this.enemyBullets.pool.maxRow;
          const slowR2 = (rad * 0.72) * (rad * 0.72);
          for (let b = 0; b < ebMax; b++) {
            if (this.enemyBullets.pool.alive[b] === 0) continue;
            if ((this.enemyBullets.flags[b]! & BFLAG_BOSS_BULLET) !== 0) continue;
            const dx = this.enemyBullets.x[b]! - ax;
            const dy = this.enemyBullets.y[b]! - ay;
            if (dx * dx + dy * dy <= slowR2) {
              this.enemyBullets.vx[b] = this.enemyBullets.vx[b]! * 0.92;
              this.enemyBullets.vy[b] = this.enemyBullets.vy[b]! * 0.92;
            }
          }
        }
        // Periodic DoT pulse + Synergy Singularity Tesla discharge!
        if (age % Math.max(4, this.anchors.intervalTicks[a]!) === 0) {
          for (let er = 0; er < eMax; er++) {
            if (this.enemies.pool.alive[er] === 0) continue;
            if (Math.hypot(this.enemies.x[er]! - ax, this.enemies.y[er]! - ay) <= rad + this.enemies.radius[er]!) {
              this.damageEnemy(er, this.anchors.dmgM[a]!, this.anchors.dmgE[a]!, this.anchors.sourceWeaponIdx[a]!);
            }
          }
          if (singTesla) {
            emitSynergyTeslaBurstFrom(beamHost, ax, ay, this.anchors.dmgM[a]!, this.anchors.dmgE[a]!, this.anchors.sourceWeaponIdx[a]!, 3, rad * 1.6);
          }
        }
        // White-hole collapse burst on expire!
        if (age >= ttl) {
          const burstR = rad * 1.25;
          bigMulScalar(this.anchors.dmgM[a]!, this.anchors.dmgE[a]!, this.anchors.burstMul[a]!, this.tmpB);
          const burstM = this.tmpB.m;
          const burstE = this.tmpB.e;
          for (let er = 0; er < eMax; er++) {
            if (this.enemies.pool.alive[er] === 0) continue;
            if (Math.hypot(this.enemies.x[er]! - ax, this.enemies.y[er]! - ay) <= burstR + this.enemies.radius[er]!) {
              this.damageEnemy(er, burstM, burstE, this.anchors.sourceWeaponIdx[a]!);
            }
          }
          this.spawnBeamRow(BEAM_PULSE_RING, ax, ay, ax, ay, 8, burstR, 0xffffff, 0xe0f2fe, 0, 12, 16, this.rng.stream('vfx').nextU32(), 0, 0, 1);
          this.cues.push({ kind: 'vfx.ring_burst', x: ax, y: ay, radius: burstR, color: 0xe0f2fe, intensity: 1.0, priority: 1 });
          this.anchors.pool.freeRow(a);
          continue;
        }
      } else if (kind === ANCHOR_TESLA_COIL) {
        if (age % Math.max(18, this.anchors.intervalTicks[a]!) === 0) {
          emitSynergyTeslaBurstFrom(beamHost, ax, ay, this.anchors.dmgM[a]!, this.anchors.dmgE[a]!, this.anchors.sourceWeaponIdx[a]!, 2, 340);
        }
        if (age >= ttl) {
          this.anchors.pool.freeRow(a);
          continue;
        }
      } else if (age >= ttl) {
        this.anchors.pool.freeRow(a);
        continue;
      }
    }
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
    this.rebuildActiveEnemyCache();
    const motionCtx = {
      dt: FIXED_DT,
      arenaWidth: ARENA_WIDTH,
      arenaHeight: ARENA_HEIGHT,
      playerX: this.playerX,
      playerY: this.playerY,
      findNearestEnemy: (x: number, y: number, r: number) => this.findNearestEnemy(x, y, r),
    };

    // 1. Player Bullets (with Phased Motion Timeline transitions!)
    this.stepBulletTable(this.playerBullets, true, motionCtx);

    // 2. Enemy Bullets
    this.stepBulletTable(this.enemyBullets, false, motionCtx);

    // 3. Enemies + M2 Mechanical Traits + Attacks
    const eMax = this.enemies.pool.maxRow;
    // Collect active Aura Commanders first (radius 195px speed & fire-rate boost!)
    const auraX: number[] = [];
    const auraY: number[] = [];
    for (let r = 0; r < eMax; r++) {
      if (this.enemies.pool.alive[r] === 0) continue;
      const eTraits = this.catalog.enemies[this.enemies.defId[r]!]!.def.traits;
      if (eTraits?.includes('aura_haste') || this.enemies.eliteAffix[r] === 1) {
        auraX.push(this.enemies.x[r]!);
        auraY.push(this.enemies.y[r]!);
      }
    }

    for (let r = 0; r < eMax; r++) {
      if (this.enemies.pool.alive[r] === 0) continue;
      const age = (this.enemies.age[r] = this.enemies.age[r]! + 1);
      if (this.enemies.hitFlash[r]! > 0) this.enemies.hitFlash[r] = this.enemies.hitFlash[r]! - 1;
      if (this.enemies.shockTicks[r]! > 0) this.enemies.shockTicks[r] = this.enemies.shockTicks[r]! - 1;

      const cdef = this.catalog.enemies[this.enemies.defId[r]!]!;
      const traits = cdef.def.traits;
      const affix = this.enemies.eliteAffix[r]!;

      // Check if buffed by an Aura Commander or Haste Elite
      let hasted = affix === 1;
      for (let a = 0; a < auraX.length && !hasted; a++) {
        const dx = this.enemies.x[r]! - auraX[a]!;
        const dy = this.enemies.y[r]! - auraY[a]!;
        if (dx * dx + dy * dy <= 195 * 195 && dx * dx + dy * dy > 1) {
          hasted = true;
        }
      }

      // True Linked Serpent Chain Follow & Mid-Body Sever Split!
      const prevHandle = this.enemies.chainPrevHandle[r]!;
      if (prevHandle !== 0) {
        const parentRow = this.enemies.pool.resolve(prevHandle);
        if (parentRow >= 0) {
          const px = this.enemies.x[parentRow]!;
          const py = this.enemies.y[parentRow]!;
          const dx = px - this.enemies.x[r]!;
          const dy = py - this.enemies.y[r]!;
          const d = Math.hypot(dx, dy);
          const spacing = 36;
          if (d > spacing) {
            const pull = (d - spacing) * 0.42;
            this.enemies.x[r] = this.enemies.x[r]! + (dx / d) * pull;
            this.enemies.y[r] = this.enemies.y[r]! + (dy / d) * pull;
            this.enemies.angle[r] = Math.atan2(dy, dx);
          }
        } else {
          // Parent segment was destroyed -> SEVERED! Promote this segment into an independent new Serpent Head!
          this.enemies.chainPrevHandle[r] = 0;
          this.enemies.p0[r] = this.enemies.x[r]!;
          this.enemies.p1[r] = (r * 0.7) % 6.28;
          this.enemies.speed[r] = this.enemies.speed[r]! * 1.15;
          this.cues.push({ kind: 'vfx.ring_burst', x: this.enemies.x[r]!, y: this.enemies.y[r]!, radius: 44, color: 0x34d399, intensity: 0.85, priority: 1 });
          this.cues.push({ kind: 'vfx.float_text', x: this.enemies.x[r]!, y: this.enemies.y[r]! - 18, radius: 0, color: 0x34d399, intensity: 0.9, priority: 2, label: '断节分裂!' });
          const op = this.catalog.enemyMotions[this.enemies.locomotionId[r]!]!;
          op(r, this.enemies, motionCtx);
        }
      } else if (!(this.isTouhouRulesActive() && this.enemies.isBoss[r] !== 0 && this.activeBossRow === r)) {
        const op = this.catalog.enemyMotions[this.enemies.locomotionId[r]!]!;
        op(r, this.enemies, motionCtx);
      }
      if (hasted) {
        // Extra 30% movement impulse from Aura Commander / Haste Affix
        this.enemies.x[r] = Math.max(24, Math.min(ARENA_WIDTH - 24, this.enemies.x[r]! + this.enemies.vx[r]! * FIXED_DT * 0.3));
        this.enemies.y[r] = this.enemies.y[r]! + this.enemies.vy[r]! * FIXED_DT * 0.3;
      }

      // Trait: portal_summon (summons swarmers periodically!)
      if (traits?.includes('portal_summon') && age % 165 === 90 && this.enemies.pool.count < 76) {
        const swId = this.catalog.enemyById.get('enemy.v_swarmer') ?? 0;
        const px = this.enemies.x[r]!;
        const py = this.enemies.y[r]!;
        this.spawnEnemyByIndex(swId, px - 26, py + 16, false, -0.5, 0, 0);
        this.spawnEnemyByIndex(swId, px + 26, py + 16, false, 0.5, 0, 0);
        this.cues.push({ kind: 'vfx.ring_burst', x: px, y: py, radius: 56, color: 0xa855f7, intensity: 0.75, priority: 1 });
      }

      // Trait: blink_step (or Blink Elite Affix #4!)
      if (traits?.includes('blink_step') || affix === 4) {
        const cycle = age % 180;
        if (cycle === 144) {
          const rng = this.rng.stream('blink');
          this.enemies.p0[r] = rng.range(110, ARENA_WIDTH - 110);
          this.enemies.p1[r] = rng.range(150, 480);
          this.enemies.telegraphTicks[r] = 36;
        } else if (cycle === 0 && age > 0) {
          this.enemies.x[r] = this.enemies.p0[r]! || ARENA_WIDTH * 0.5;
          this.enemies.y[r] = this.enemies.p1[r]! || 260;
          this.enemies.telegraphTicks[r] = 0;
          this.cues.push({ kind: 'vfx.ring_burst', x: this.enemies.x[r]!, y: this.enemies.y[r]!, radius: 48, color: 0xd946ef, intensity: 0.85, priority: 1 });
        } else if (this.enemies.telegraphTicks[r]! > 0) {
          this.enemies.telegraphTicks[r] = this.enemies.telegraphTicks[r]! - 1;
        }
      }

      // Trait: kamikaze_burst proximity detonation (only hits if enemy core reaches player pinpoint Shift hitbox!)
      if (traits?.includes('kamikaze_burst') && this.enemies.isElite[r] === 0) {
        const dPlayer = Math.hypot(this.enemies.x[r]! - this.playerX, this.enemies.y[r]! - this.playerY);
        const kamikazeHitR = this.playerHitboxRadius + this.enemies.radius[r]! * 0.55;
        if (dPlayer <= kamikazeHitR) {
          this.damagePlayer(14);
          this.detonateKamikaze(r);
          this.enemies.pool.freeRow(r);
          continue;
        }
      }

      // Clean up escaped non-boss enemies far below arena
      if (this.enemies.isBoss[r] === 0 && this.enemies.y[r]! > ARENA_HEIGHT + 90) {
        this.enemies.pool.freeRow(r);
        continue;
      }

      // Touhou Boss & Midboss run dedicated per-tick multi-track choreography & danmaku!
      if (this.isTouhouRulesActive() && this.enemies.isBoss[r] !== 0 && this.activeBossRow === r) {
        stepTouhouBossTickForWorld(this, r);
        continue;
      }
      if (this.isTouhouRulesActive() && this.enemies.isElite[r] !== 0 && this.touhou.midbossRow === r) {
        stepTouhouMidbossTickForWorld(this, r);
        continue;
      }

      // Incremental Hidden Final Boss 糖包 Phase 4: 1-second Adult serious fakeout -> snap back to Q-tier Milky Dragon!
      if (
        !this.isTouhouRulesActive() &&
        cdef.def.id === 'enemy.boss_hidden_sugar_bao' &&
        this.enemies.bossPhase[r] === 3 &&
        this.enemies.phaseElapsedTicks[r] === 60
      ) {
        this.enemies.spriteSlot[r] = rosterSpriteSlot('doubao', 'q');
        this.screenShake = Math.max(this.screenShake, 10);
        this.cues.push({ kind: 'vfx.ring_burst', x: this.enemies.x[r]!, y: this.enemies.y[r]!, radius: 240, color: 0xfacc15, intensity: 1.15, priority: 0 });
        this.cues.push({
          kind: 'vfx.float_text',
          x: this.enemies.x[r]!,
          y: this.enemies.y[r]! - 56,
          radius: 0,
          color: 0xfef08a,
          intensity: 1.35,
          priority: 0,
          label: '✦ 假装正经结束！奶龙宇宙大爆发！',
        });
      }

      // Enemy firing + Sniper Crimson Telegraph Lines!
      // Suppress attacks during brief phase-transition invulnerability so players can breathe & read the Spell Card Declaration!
      if (
        this.enemies.invulnTicks[r] === 0 &&
        cdef.def.attack &&
        cdef.attackEmitterIndex >= 0 &&
        cdef.attackBulletIndex >= 0 &&
        this.enemies.y[r]! > 30
      ) {
        const cd = this.enemies.fireCd[r]!;
        const tele = cdef.def.attack.telegraphTicks ?? 0;
        const isSniper = traits?.includes('sniper_telegraph') ?? false;

        if (cd > 0) {
          const stepDown = hasted ? 2 : 1;
          const nextCd = Math.max(0, cd - stepDown);
          this.enemies.fireCd[r] = nextCd;
          // Emit crimson laser sight telegraph during warmup window!
          if (isSniper && tele > 0 && nextCd > 0) {
            const isBossUnit = this.enemies.isBoss[r] !== 0;
            const sx = this.enemies.x[r]!;
            const sy = this.enemies.y[r]!;
            if (isBossUnit) {
              // Bosses only fire aimed sniper lances on Phase 1 & Phase 3 every 4th volley;
              // keep telegraph window strictly shorter than Boss attack cadence so aim always locks toward the player.
              const phaseIdx = this.enemies.bossPhase[r]!;
              const nextVolley = Math.floor((this.enemies.age[r]! + nextCd) / Math.max(1, cdef.def.attack.intervalTicks));
              const bossTele = Math.min(8, Math.max(4, Math.floor(cdef.def.attack.intervalTicks * 0.5)));
              if ((phaseIdx === 1 || phaseIdx === 3) && nextVolley % 4 === 0 && nextCd <= bossTele) {
                if (cd > bossTele) {
                  this.enemies.p3[r] = Math.atan2(this.playerY - sy, this.playerX - sx);
                }
                const lockAng = this.enemies.p3[r]!;
                this.spawnBeamRow(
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
                // Lock aim angle at start of telegraph so player has a fair window to dodge or Shift-Graze!
                this.enemies.p3[r] = Math.atan2(this.playerY - sy, this.playerX - sx);
              }
              const lockAng = this.enemies.p3[r]!;
              this.spawnBeamRow(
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
          // Generous bullet headroom during Boss/Elite encounters so wide geometric curtains shine!
          const hostileCap = (this.activeBossRow >= 0 || this.activeEliteCount > 0) ? 1450 : 750;
          if (this.enemyBullets.pool.count < hostileCap) {
            if (this.isTouhouRulesActive() && this.enemies.isBoss[r] !== 0 && this.activeBossRow === r) {
              this.fireTouhouBossPattern(r);
            } else {
              this.fireEnemyAttack(r, cdef);
            }
          }
          const phaseIdx = this.enemies.bossPhase[r]!;
          if (this.isTouhouRulesActive() && this.enemies.isBoss[r] !== 0 && this.activeBossRow === r) {
            const diffCfg = TOUHOU_DIFFICULTIES[this.touhou.difficulty];
            this.enemies.fireCd[r] = Math.max(12, Math.round(34 / diffCfg.fireRateMul));
          } else {
            const tempoMul = this.enemies.isBoss[r] !== 0
              ? (1 - phaseIdx * 0.10)
              : (this.enemies.isElite[r] !== 0 ? (1 - phaseIdx * 0.22) : 1);
            const touhouRate = this.isTouhouRulesActive() ? TOUHOU_DIFFICULTIES[this.touhou.difficulty].fireRateMul : 1.0;
            this.enemies.fireCd[r] = Math.max(10, Math.round((cdef.def.attack.intervalTicks * tempoMul) / touhouRate));
          }
        }
      }
    }

    // 4. Beams aging & cleanup
    const bMax = this.beams.pool.maxRow;
    for (let r = 0; r < bMax; r++) {
      if (this.beams.pool.alive[r] === 0) continue;
      const age = (this.beams.age[r] = this.beams.age[r]! + 1);
      const totalLife = this.beams.warmupTicks[r]! + this.beams.activeTicks[r]! + this.beams.fadeTicks[r]!;
      if (age >= totalLife) {
        this.beams.pool.freeRow(r);
      }
    }
  }

  private stepBulletTable(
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

      const recipe = this.catalog.bullets[table.recipeId[r]!]!;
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
            const target = this.findNearestEnemy(table.x[r]!, table.y[r]!, 1200);
            if (target) ang = Math.atan2(target.y - table.y[r]!, target.x - table.x[r]!);
          } else if (act.reAim === 'player') {
            ang = Math.atan2(this.playerY - table.y[r]!, this.playerX - table.x[r]!);
          } else if (act.reAim === 'turn_offset') {
            ang += act.turnOffsetRad;
          } else if (act.reAim === 'random_spread') {
            ang += this.rng.stream('phase').range(-act.turnOffsetRad, act.turnOffsetRad);
          }
          table.angle[r] = ang;
          table.vx[r] = Math.cos(ang) * spd;
          table.vy[r] = Math.sin(ang) * spd;
          if (act.cue) {
            this.cues.push({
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
            const subEmit = this.catalog.emitters[act.subEmitIndex]!;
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
              tick: this.tick,
              volleyIndex: r,
              param0: 0,
              param1: 0,
              emit: (ox, oy, sa, sSpd, hue = 0, sp0 = 0, sp1 = 0) => {
                this.spawnPlayerBullet(act.subBulletIndex, bx + ox, by + oy, sa, sSpd, bDmgM * 0.45, bDmgE, wIdx, hue, 1, sp0, sp1);
              },
            });

            // Synergy: 「月华礼花」 — Returning boomerang apex auto-detonates a double geometric firework burst!
            if (this.hasSynergy('moon_firework') && nextIdx === 1) {
              const fwPetalIdx = this.catalog.bulletById.get('bullet.firework_petal') ?? -1;
              const roseIdx = this.catalog.emitterById.get('emit.rose_petal') ?? -1;
              if (fwPetalIdx >= 0 && roseIdx >= 0) {
                const roseEm = this.catalog.emitters[roseIdx]!;
                roseEm({
                  baseAngle: ang,
                  count: 14,
                  speed: 380,
                  spreadRad: Math.PI * 2,
                  tick: this.tick,
                  volleyIndex: r,
                  param0: 5,
                  param1: 0.34,
                  emit: (ox, oy, sa, sSpd, hue = 0, sp0 = 0, sp1 = 0) => {
                    this.spawnPlayerBullet(fwPetalIdx, bx + ox, by + oy, sa, sSpd, bDmgM * 0.55, bDmgE, wIdx, hue, 1, sp0, sp1);
                  },
                });
                this.cues.push({ kind: 'vfx.ring_burst', x: bx, y: by, radius: 110, color: 0xe879f9, intensity: 0.9, priority: 1 });
              }
            }
          }
        }
      }

      const motionOp = this.catalog.bulletMotions[table.motionId[r]!]!;
      motionOp(r, table, motionCtx);

      // Expanding sonic wave width & Symphony Blackhole Synergy amplification!
      if (isPlayer) {
        if ((table.flags[r]! & BFLAG_GROW_RADIUS) !== 0) {
          const grow = recipe.def.growRate ?? 34;
          table.radius[r] = Math.min(52, table.radius[r]! + grow * FIXED_DT);
          // Synergy: 「交响黑洞」 — Sonic wave passing through a Singularity amplifies into a 360° indigo sonic ring!
          if (this.hasSynergy('symphony_blackhole') && (table.flags[r]! & BFLAG_SONIC_AMPLIFIED) === 0) {
            const aMax = this.anchors.pool.maxRow;
            for (let a = 0; a < aMax; a++) {
              if (this.anchors.pool.alive[a] === 0 || this.anchors.kind[a] !== ANCHOR_SINGULARITY) continue;
              const ax = this.anchors.x[a]!;
              const ay = this.anchors.y[a]!;
              const dist = Math.hypot(table.x[r]! - ax, table.y[r]! - ay);
              if (dist <= this.anchors.radius[a]! * 0.7) {
                table.flags[r] = table.flags[r]! | BFLAG_SONIC_AMPLIFIED;
                const ampR = this.anchors.radius[a]! * 1.65;
                this.spawnBeamRow(BEAM_PULSE_RING, ax, ay, ax, ay, 8, ampR, 0xe0e7ff, 0x818cf8, 0, 14, 18, this.rng.stream('vfx').nextU32(), 0, 0, 1);
                this.cues.push({ kind: 'vfx.ring_burst', x: ax, y: ay, radius: ampR, color: 0x818cf8, intensity: 0.95, priority: 1 });
                bigMulScalar(table.dmgM[r]!, table.dmgE[r]!, 2.2, this.tmpB);
                const ampM = this.tmpB.m;
                const ampE = this.tmpB.e;
                const eMax = this.enemies.pool.maxRow;
                for (let er = 0; er < eMax; er++) {
                  if (this.enemies.pool.alive[er] === 0) continue;
                  if (Math.hypot(this.enemies.x[er]! - ax, this.enemies.y[er]! - ay) <= ampR + this.enemies.radius[er]!) {
                    this.damageEnemy(er, ampM, ampE, table.sourceWeaponIdx[r]!);
                  }
                }
                break;
              }
            }
          }
        }
        // Returning boomerang passing across player grants short fire-rate & damage buff!
        if ((table.flags[r]! & BFLAG_RETURN_BUFF) !== 0 && table.phaseIdx[r]! >= 2) {
          const dPlayer = Math.hypot(table.x[r]! - this.playerX, table.y[r]! - this.playerY);
          if (dPlayer <= 56) {
            this.moonBuffTicks = Math.max(this.moonBuffTicks, 180);
            this.cues.push({ kind: 'vfx.ring_burst', x: this.playerX, y: this.playerY, radius: 64, color: 0x93c5fd, intensity: 0.75, priority: 2 });
            table.pool.freeRow(r);
            continue;
          }
        }
      }

      // TTL or out-of-bounds expiration
      const x = table.x[r]!;
      const y = table.y[r]!;
      if (age >= table.ttl[r]! || x < -80 || x > ARENA_WIDTH + 80 || y < -100 || y > ARENA_HEIGHT + 100) {
        if (isPlayer && age >= table.ttl[r]! && recipe.def.payloads && table.subDepth[r]! < 2) {
          this.triggerBulletPayloads(r, 'onExpire', x, y);
        }
        table.pool.freeRow(r);
      }
    }
  }

  private fireEnemyAttack(eRow: number, cdef: import('./registries').CompiledEnemyDef): void {
    const atk = cdef.def.attack!;
    const ex = this.enemies.x[eRow]!;
    const ey = this.enemies.y[eRow]!;
    const isSniper = cdef.def.traits?.includes('sniper_telegraph') ?? false;
    const isBoss = this.enemies.isBoss[eRow] !== 0;
    const isElite = this.enemies.isElite[eRow] !== 0;
    const phase = this.enemies.bossPhase[eRow]!;
    const volley = Math.floor(this.enemies.age[eRow]! / Math.max(1, atk.intervalTicks));
    const aim = Math.atan2(this.playerY - ey, this.playerX - ex);

    const redIdx = this.catalog.bulletById.get('bullet.enemy_red_orb') ?? cdef.attackBulletIndex;
    const sqIdx = this.catalog.bulletById.get('bullet.enemy_orange_sq') ?? cdef.attackBulletIndex;
    const vioIdx = this.catalog.bulletById.get('bullet.enemy_violet_curve') ?? cdef.attackBulletIndex;
    const lanceIdx = this.catalog.bulletById.get('bullet.enemy_sniper_lance') ?? redIdx;
    const kunaiIdx = this.catalog.bulletById.get('bullet.enemy_boss_kunai') ?? sqIdx;
    const starIdx = this.catalog.bulletById.get('bullet.enemy_boss_star') ?? redIdx;
    const rosetteIdx = this.catalog.bulletById.get('bullet.enemy_boss_rosette') ?? sqIdx;
    const petalIdx = this.catalog.bulletById.get('bullet.enemy_boss_petal') ?? vioIdx;

    // ---- GRAND 4-PHASE MULTI-LAYER BOSS RITUAL PATTERNS (Symmetrical Touhou Jewels in warm Danger Palette!) ----
    if (isBoss && cdef.def.traits?.includes('boss_rituals')) {
      const ringEm = this.catalog.emitters[this.catalog.emitterById.get('emit.ring_wave') ?? 0]!;
      const wingEm = this.catalog.emitters[this.catalog.emitterById.get('emit.wing_mirror') ?? 0]!;
      const roseEm = this.catalog.emitters[this.catalog.emitterById.get('emit.rose_petal') ?? 0]!;
      const starEm = this.catalog.emitters[this.catalog.emitterById.get('emit.star_polygon') ?? 0]!;
      const spiralEm = this.catalog.emitters[this.catalog.emitterById.get('emit.multi_spiral') ?? 0]!;
      const isGrand100 =
        cdef.def.id === 'enemy.boss_eclipse_sovereign' ||
        cdef.def.id === 'enemy.boss_astral_chronarch' ||
        cdef.def.id === 'enemy.boss_abyssal_nexus' ||
        cdef.def.id === 'enemy.boss_hidden_sugar_bao' ||
        cdef.def.id === 'enemy.boss_hidden_derp_dragon';
      const isHiddenSugar = cdef.def.id === 'enemy.boss_hidden_sugar_bao';
      const isHiddenDerp = cdef.def.id === 'enemy.boss_hidden_derp_dragon';
      const bounceOrbIdx = this.catalog.bulletById.get('bullet.enemy_boss_bounce_orb') ?? starIdx;
      const curvePetalIdx = this.catalog.bulletById.get('bullet.enemy_boss_curve_petal') ?? petalIdx;
      if (isHiddenSugar && volley % 4 === 0) {
        ringEm({
          baseAngle: aim, count: 14, speed: atk.speed * 0.96, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0, param1: 0,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(bounceOrbIdx, ex + ox, ey + oy, ang, spd, true, 0xfacc15); },
        });
      } else if (isHiddenDerp && volley % 4 === 0) {
        ringEm({
          baseAngle: aim + Math.sin(this.tick * 0.08) * 0.4, count: 16, speed: atk.speed * 0.92, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0, param1: 0,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(curvePetalIdx, ex + ox, ey + oy, ang, spd, true, 0xd4a5ff); },
        });
      }

      // Flanking Twin Spell-Card Side Anchors for 100-Floor Boss (and Phase 2/3 of 50-Floor Boss)!
      const sideOffset = isGrand100 ? 155 : 130;
      const sideY = ey + 28 + Math.sin(this.tick * 0.05) * 18;
      const emitSideCurtain = (bulletIdx: number, count: number, spd: number, col?: number) => {
        for (const s of [-1, 1] as const) {
          const sx = Math.max(40, Math.min(ARENA_WIDTH - 40, ex + s * sideOffset));
          const sAim = Math.atan2(this.playerY - sideY, this.playerX - sx);
          wingEm({
            baseAngle: sAim, count, speed: spd, spreadRad: 1.4,
            tick: this.tick, volleyIndex: volley, param0: 0, param1: 0,
            emit: (ox, oy, ang, sp) => { this.spawnEnemyBullet(bulletIdx, sx + ox, sideY + oy, ang, sp, true, col); },
          });
        }
      };

      if (phase === 0) {
        // Phase 0 (Spell Card I): Symmetrical 4-arm crimson spiral + concentric Safe-Gap Rosette & Pearl Rings!
        spiralEm({
          baseAngle: aim, count: isGrand100 ? 6 : 4, speed: atk.speed * 0.92, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0.19, param1: isGrand100 ? 1 : 0,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true, 0xff2247); },
        });
        if (volley % 3 === 0) {
          ringEm({
            baseAngle: aim, count: isGrand100 ? 32 : 28, speed: atk.speed * 1.08, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: Math.PI * 0.25, param1: 0.20,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(rosetteIdx, ex + ox, ey + oy, ang, spd, true, 0xff6b00); },
          });
          ringEm({
            baseAngle: aim + 0.12, count: isGrand100 ? 28 : 24, speed: atk.speed * 0.80, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: Math.PI * 0.25, param1: -0.20,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true, 0xff2247); },
          });
        }
        if (isGrand100 && volley % 2 === 1) {
          emitSideCurtain(kunaiIdx, 6, atk.speed * 1.05, 0xff7b00);
        }
      } else if (phase === 1) {
        // Phase 1 (Spell Card II): Sweeping Amber Kunai Wing Curtains + Full-Arena 5-Petal Rose Blooms + Dual Sniper Lances!
        wingEm({
          baseAngle: aim, count: isGrand100 ? 12 : 10, speed: atk.speed * 1.12, spreadRad: 1.75,
          tick: this.tick, volleyIndex: volley, param0: 0, param1: 0,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(kunaiIdx, ex + ox, ey + oy, ang, spd, true, 0xff6b00); },
        });
        if (volley % 3 === 0) {
          roseEm({
            baseAngle: aim, count: isGrand100 ? 36 : 30, speed: atk.speed * 0.95, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: 5, param1: 0.36,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(petalIdx, ex + ox, ey + oy, ang, spd, true, 0xff2a55); },
          });
        }
        if (volley % 4 === 0) {
          const lockAng = this.enemies.p3[eRow]! || aim;
          this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng - 0.16, 460, true);
          this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng + 0.16, 460, true);
          if (isGrand100) this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng, 490, true);
        }
        if (volley % 2 === 0) {
          emitSideCurtain(redIdx, isGrand100 ? 6 : 4, atk.speed * 0.92, 0xff2247);
        }
      } else if (phase === 2) {
        // Phase 2 (Spell Card III): Counter-Rotating Crimson/Amber Spiral + Symmetrical 5-Point Star Polygon Waves!
        spiralEm({
          baseAngle: aim, count: isGrand100 ? 7 : 6, speed: atk.speed * 0.95, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0.22, param1: 1,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(volley % 2 === 0 ? redIdx : sqIdx, ex + ox, ey + oy, ang, spd, true); },
        });
        if (volley % 3 === 0) {
          starEm({
            baseAngle: aim, count: isGrand100 ? 40 : 34, speed: atk.speed * 1.02, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: 5, param1: 0.45,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(starIdx, ex + ox, ey + oy, ang, spd, true, 0xff3b30); },
          });
        }
        if (volley % 2 === 1) {
          emitSideCurtain(rosetteIdx, isGrand100 ? 8 : 6, atk.speed * 1.0, 0xff7b00);
        }
      } else {
        // Phase 3 (Final Ritual IV): GRAND FINALE — 8-Arm Dual Star/Pearl Spiral + Safe-Gap Rosette Rings + Twin Anchors + Tri-Lance!
        spiralEm({
          baseAngle: aim, count: isGrand100 ? 9 : 8, speed: atk.speed * 0.94, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0.18, param1: 1,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(starIdx, ex + ox, ey + oy, ang, spd, true, 0xff2247); },
        });
        if (volley % 3 === 0) {
          ringEm({
            baseAngle: aim, count: isGrand100 ? 36 : 30, speed: atk.speed * 0.84, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: Math.PI * 0.24, param1: 0.17,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(rosetteIdx, ex + ox, ey + oy, ang, spd, true, 0xff6b00); },
          });
        }
        if (volley % 2 === 0) {
          emitSideCurtain(kunaiIdx, isGrand100 ? 8 : 6, atk.speed * 0.98, 0xff2e63);
        }
        if (volley % 4 === 0) {
          const lockAng = this.enemies.p3[eRow]! || aim;
          this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng, 480, true);
          this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng - 0.24, 450, true);
          this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng + 0.24, 450, true);
        }
      }
      return;
    }

    // ---- 2-PHASE WIDE-COVERAGE ELITE BARRAGES ----
    const emitter = this.catalog.emitters[cdef.attackEmitterIndex]!;
    const finalAim = isSniper && this.enemies.p3[eRow] !== 0 ? this.enemies.p3[eRow]! : aim;
    const count = isElite && phase >= 1 ? Math.round(atk.count * 1.45) : atk.count;

    emitter({
      baseAngle: finalAim,
      count,
      speed: atk.speed * (isElite && phase >= 1 ? 1.08 : 1.0),
      spreadRad: isElite && phase >= 1 ? Math.min(Math.PI * 2, atk.spreadRad * 1.3) : atk.spreadRad,
      tick: this.tick,
      volleyIndex: volley,
      param0: isElite ? 5 : 0,
      param1: 0.32,
      emit: (ox, oy, ang, spd) => {
        this.spawnEnemyBullet(cdef.attackBulletIndex, ex + ox, ey + oy, ang, spd);
      },
    });

    // Elite Phase 1 (Enraged): add sweeping counter-wing / spiral secondary layer for big screen pressure!
    if (isElite && phase >= 1) {
      const wingEm = this.catalog.emitters[this.catalog.emitterById.get('emit.wing_mirror') ?? 0]!;
      wingEm({
        baseAngle: aim,
        count: 8,
        speed: atk.speed * 0.92,
        spreadRad: 1.7,
        tick: this.tick,
        volleyIndex: volley,
        param0: 0,
        param1: 0,
        emit: (ox, oy, ang, spd) => {
          this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd);
        },
      });
    }
  }

  private detonateKamikaze(eRow: number): void {
    const ex = this.enemies.x[eRow]!;
    const ey = this.enemies.y[eRow]!;
    const redIdx = this.catalog.bulletById.get('bullet.enemy_red_orb') ?? -1;
    if (redIdx >= 0 && this.enemyBullets.pool.count < 650) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + this.tick * 0.05;
        this.spawnEnemyBullet(redIdx, ex, ey, a, 165);
      }
    }
    this.cues.push({ kind: 'vfx.ring_burst', x: ex, y: ey, radius: 95, color: 0xff5722, intensity: 0.9, priority: 1 });
  }

  private stepCollisions(): void {
    stepWorldCollisions(this);
  }

  private triggerBulletPayloads(bRow: number, trigger: 'onHit' | 'onKill' | 'onExpire', x: number, y: number, hitEnemyRow = -1): void {
    triggerBulletPayloadsForWorld(this, bRow, trigger, x, y, hitEnemyRow);
  }

  private damagePlayer(amount: number): void {
    damagePlayerForWorld(this, amount);
  }

  private computeNeedKills(): number {
    const reduction = Math.min(0.30, this.momentumStreak * 0.03);
    return Math.max(8, Math.round((18 + Math.floor(this.depth * 1.4)) * (1 - reduction)));
  }

  private stepProgressionAndAutoGrowth(): void {
    if (this.mode !== 'arcade') return;

    // Evolution automation:
    // - 'auto': picks branches & routine buffs seamlessly without pausing (pure AFK)
    // - 'important' (default): ONLY lets important weapon-branch promotions trigger a 3-choice modal (with 15s cooldown);
    //   repetitive routine stat buffs auto-execute silently via player's chosen buffStrategy!
    if (this.evolution.credits > 0 && !this.evolution.pendingChoices) {
      const hasImportantBranch = this.evolution.hasUnlockableBranch(this.catalog, this.buildEvolutionWeaponSnapshots());
      if (this.autoEvolutionMode === 'auto') {
        if (hasImportantBranch) {
          if (this.openEvolutionModal(false, false)) {
            const choices: readonly import('./types').EvolutionChoiceCard[] = this.evolution.pendingChoices ?? [];
            let bestIdx = 0;
            let bestScore = -1;
            for (let i = 0; i < choices.length; i++) {
              const c = choices[i]!;
              let s = c.kind === 'branch_promote' ? 12 : 4;
              if (this.buffStrategy === 'offense' && c.buffKey === 'damage') s += 5;
              if (this.buffStrategy === 'cadence' && (c.buffKey === 'fire_rate' || c.buffKey === 'beam_split')) s += 5;
              if (this.buffStrategy === 'graze' && c.buffKey === 'graze_overdrive') s += 5;
              if (this.autoPlayPreset === 'prism_tesla' && (c.weaponId === 'weapon.prism_cannon' || c.weaponId === 'weapon.arc_cannon')) s += 4;
              if (s > bestScore) {
                bestScore = s;
                bestIdx = i;
              }
            }
            const picked = choices[bestIdx];
            if (this.chooseEvolution(bestIdx) && picked) {
              this.lastAutoPurchaseText = `自动进化 · ${picked.title}`;
            }
          }
        } else {
          const applied = this.evolution.applyAutoBuffByStrategy(this.buffStrategy, this.rng.stream('evolution'));
          if (applied) {
            this.lastAutoPurchaseText = `流派强化 · ${applied.title} (${applied.tag})`;
            this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: this.playerY - 52, radius: 0, color: applied.colorHex, intensity: 0.95, priority: 1, label: `✦ ${applied.tag}` });
          }
        }
      } else if (this.autoEvolutionMode === 'important' && !hasImportantBranch) {
        // No important weapon branch available -> auto-apply routine buff by strategy without breaking combat flow!
        const applied = this.evolution.applyAutoBuffByStrategy(this.buffStrategy, this.rng.stream('evolution'));
        if (applied) {
          this.lastAutoPurchaseText = `流派强化 · ${applied.title} (${applied.tag})`;
          this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: applied.colorHex, intensity: 0.55, priority: 2 });
          this.cues.push({ kind: 'vfx.float_text', x: this.playerX, y: this.playerY - 52, radius: 0, color: applied.colorHex, intensity: 1.0, priority: 1, label: `✦ 流派自动: ${applied.tag}` });
        }
      }
    }

    // Advance depth smoothly on non-gate depths (Elite Gate every 10, Boss Gate every 50/100)
    const needKills = this.computeNeedKills();
    const activeTempo = Math.max(1, this.grazeMult + (this.playerY < ARENA_HEIGHT * 0.66 ? 0.45 : 0));
    const minStay = Math.max(30, Math.round((180 - this.momentumStreak * 8) / activeTempo));
    const bossBlocking = this.depth % 50 === 0 && this.activeBossRow >= 0;
    const eliteBlocking = this.depth % 10 === 0 && this.depth % 50 !== 0 && this.activeEliteCount > 0;
    if (!this.farmCurrentDepth && !bossBlocking && !eliteBlocking && this.depthKills >= needKills && this.depthStayTicks >= minStay) {
      this.depth++;
      if (this.depth > this.maxDepthReached) this.maxDepthReached = this.depth;
      this.depthKills = 0;
      this.depthStayTicks = 0;
      // Advancing to a new floor clears all hit warnings & ceasefire immediately!
      this.hitWarnCount = 0;
      this.ceasefireTicks = 0;
      this.momentumStreak = Math.min(10, this.momentumStreak + 1);
      this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: 0x38bdf8, intensity: 0.7, priority: 1 });
    }

    // Automatic GP Growth (every 20 ticks — skipped cleanly when player chooses 'manual_hold'!)
    if (this.tick % 20 !== 0) return;
    if (this.autoPlayPreset === 'manual_hold') return;

    // 1. If player chose a target weapon to unlock, save GP specifically for it (if slot available)!
    if (this.targetWeaponIdx >= 0) {
      const targetDef = this.catalog.weapons[this.targetWeaponIdx]!;
      const targetSt = this.weaponStates[this.targetWeaponIdx]!;
      if (!targetSt.owned && !this.getWeaponLockReason(this.targetWeaponIdx)) {
        bigFromNumber(targetDef.unlockCost, this.tmpA);
        if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0) {
          bigSub(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e, this.gp);
          targetSt.owned = true;
          targetSt.enabled = true;
          targetSt.level = 1;
          this.targetWeaponIdx = -1;
          this.lastAutoPurchaseText = `解锁目标 · ${targetDef.shortName}`;
          this.recomputeSynergies();
          this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: targetDef.colorHex, intensity: 1.1, priority: 0 });
        }
        return; // Hold GP while saving for player's chosen weapon!
      }
      this.targetWeaponIdx = -1;
    }

    // 2. Auto-unlock affordable weapons ONLY within open Sub (max 3) & Boss-unlocked Ascended (max 4) slots!
    const ch = this.getActiveCharacter();
    let autoUnlockIdx = -1;
    let bestUnlockPriority = Infinity;
    for (let i = 0; i < this.weaponStates.length; i++) {
      const st = this.weaponStates[i]!;
      if (st.owned) continue;
      if (this.getWeaponLockReason(i)) continue;
      const wDef = this.catalog.weapons[i]!;
      bigFromNumber(wDef.unlockCost * 1.1, this.tmpA);
      if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0) {
        let pri = wDef.unlockCost;
        if ((wDef.slotClass ?? 'sub') === 'ascended') pri *= 0.25; // Prioritize filling newly Boss-unlocked Ascended slot!
        if (ch.incremental.recommendedSubIds.includes(wDef.id)) pri *= 0.55;
        if ((this.autoPlayPreset === 'ascended_rush' || this.autoPlayPreset === 'prism_tesla') && (wDef.slotClass === 'ascended' || wDef.id === 'weapon.abyssal_tuning')) pri *= 0.45;
        else if (this.autoPlayPreset === 'afk_defense' && (wDef.id === 'weapon.spirit_orbs' || wDef.id === 'weapon.aegis_pulse')) pri *= 0.35;
        else if (this.autoPlayPreset === 'offense' && (wDef.id === 'weapon.sakura_dance' || wDef.id === 'weapon.moon_boomerang')) pri *= 0.45;
        if (pri < bestUnlockPriority) {
          bestUnlockPriority = pri;
          autoUnlockIdx = i;
        }
      }
    }
    if (autoUnlockIdx >= 0) {
      const wDef = this.catalog.weapons[autoUnlockIdx]!;
      const st = this.weaponStates[autoUnlockIdx]!;
      bigFromNumber(wDef.unlockCost, this.tmpA);
      bigSub(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e, this.gp);
      st.owned = true;
      st.enabled = true;
      st.level = 1;
      const slotTag = (wDef.slotClass ?? 'sub') === 'ascended' ? '进阶大招' : '副武器';
      this.lastAutoPurchaseText = `装备${slotTag} · ${wDef.shortName}`;
      this.recomputeSynergies();
      this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: wDef.colorHex, intensity: 1.0, priority: 1 });
      return;
    }

    // 3. Auto-upgrade Character Signature Main Weapon + equipped Sub/Ascended weapons weighted by strategy!
    let bestIdx = -2; // -1 = Signature Main Weapon, >=0 = pool weapon
    let bestScore = Infinity;
    let bestCostM = 9.9;
    let bestCostE = 999999;

    const sigWeight =
      this.autoPlayPreset === 'core_carry' ? 0.52 :
      this.autoPlayPreset === 'ascended_rush' || this.autoPlayPreset === 'prism_tesla' ? 0.92 :
      0.78;
    this.computeSignatureCost(this.signatureLevel, this.tmpA);
    if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0) {
      bestIdx = -1;
      bestScore = this.signatureLevel * sigWeight;
      bestCostM = this.tmpA.m;
      bestCostE = this.tmpA.e;
    }

    for (let i = 0; i < this.weaponStates.length; i++) {
      const st = this.weaponStates[i]!;
      if (!st.owned || !st.enabled) continue;
      const wDef = this.catalog.weapons[i]!;
      this.computeWeaponLevelCost(st.level, this.tmpA);
      if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0) {
        let weight = 1.0;
        const isAsc = (wDef.slotClass ?? 'sub') === 'ascended';
        if (this.autoPlayPreset === 'ascended_rush' || this.autoPlayPreset === 'prism_tesla') {
          weight = isAsc ? 0.52 : 1.05;
        } else if (this.autoPlayPreset === 'core_carry') {
          weight = isAsc ? 0.82 : 1.15;
        } else if (this.autoPlayPreset === 'offense') {
          weight = wDef.baseDamage >= 24 ? 0.78 : 1.0;
        } else if (this.autoPlayPreset === 'afk_defense') {
          weight = (wDef.id === 'weapon.spirit_orbs' || wDef.id === 'weapon.aegis_pulse') ? 0.65 : 1.0;
        } else {
          // 'balanced'
          weight = isAsc ? 0.82 : 0.95;
        }
        const score = st.level * weight;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
          bestCostM = this.tmpA.m;
          bestCostE = this.tmpA.e;
        }
      }
    }
    if (bestIdx === -1) {
      bigSub(this.gp.m, this.gp.e, bestCostM, bestCostE, this.gp);
      this.signatureLevel++;
      this.lastAutoPurchaseText = `升级专属 · ${ch.incremental.signatureShortName} → Lv.${this.signatureLevel}`;
      this.recomputeSynergies();
    } else if (bestIdx >= 0) {
      bigSub(this.gp.m, this.gp.e, bestCostM, bestCostE, this.gp);
      const upgraded = this.weaponStates[bestIdx]!;
      upgraded.level++;
      const wDef = this.catalog.weapons[bestIdx]!;
      this.lastAutoPurchaseText = `升级 ${wDef.shortName} → Lv.${upgraded.level}`;
      this.recomputeSynergies();
    }
  }

  // ---- Combat & Entity Helpers ----

  private makeBeamHost(): BeamCombatHost {
    return {
      enemies: this.enemies,
      beams: this.beams,
      anchors: this.anchors,
      tick: this.tick,
      rng: this.rng.stream('beams'),
      prismTeslaSynergyActive: this.hasSynergy('prism_tesla_storm'),
      prismCanopySynergyActive: this.hasSynergy('prism_canopy'),
      bonusSplitCount: this.evolution.getBonusSplitCount(),
      damageEnemy: (row, dm, de, wIdx, shock) => this.damageEnemy(row, dm, de, wIdx, shock),
      pushCue: (cue) => this.cues.push(cue),
      spawnCrystalOnKill: (cx, cy, dm, de, wIdx) => {
        // Prism Kaleidoscope highlight: slain target leaves a 0.6s floating prism crystal for relay reflection!
        this.spawnAnchor(ANCHOR_PRISM_CRYSTAL, cx, cy, 24, 36, 36, 0xfef08a, dm, de, wIdx, 0, 1, 0);
      },
      spawnBeamRow: (k, x1, y1, x2, y2, w, rad, cc, rc, warm, act, fade, seed, dt, jit, fl) =>
        this.spawnBeamRow(k, x1, y1, x2, y2, w, rad, cc, rc, warm, act, fade, seed, dt, jit, fl),
    };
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
    const hitDef = this.catalog.enemies[this.enemies.defId[row]!]!.def;
    if ((hitDef.traits?.includes('reflect_cycle') || this.enemies.eliteAffix[row] === 3) && (this.enemies.age[row]! % 240) >= 150 && (this.tick % 14 === 0)) {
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
      this.maxHp += 8;
      this.hp = Math.min(this.maxHp, this.hp + 15);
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
    if (cdef.def.traits?.includes('split_on_death')) {
      const swarmerId = this.catalog.enemyById.get('enemy.v_swarmer') ?? 0;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        this.spawnEnemyByIndex(swarmerId, ex + Math.cos(a) * 28, ey + Math.sin(a) * 28, false, a, 0, 0);
      }
    }
    // Trait: kamikaze_burst on death
    if (cdef.def.traits?.includes('kamikaze_burst')) {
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
    const hasOrbitGuard = cdef.def.traits?.includes('orbit_guard') ?? false;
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

  private findNearestEnemy(x: number, y: number, maxRange: number): { x: number; y: number; handle: number } | null {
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

  private recomputeSynergies(): void {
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

  private stepTouhouPlayerFire(): void {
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

  private fireTouhouBossPattern(row: number): void {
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
    const ch = this.getActiveCharacter();
    const subWeaponCap = this.getSubWeaponCap();
    const subWeaponsEquipped = this.countEquippedBySlotClass('sub');
    const ascendedWeaponCap = this.getAscendedWeaponCap();
    const ascendedWeaponsEquipped = this.countEquippedBySlotClass('ascended');
    const nextAscendedBossDepth = ascendedWeaponCap < MAX_ASCENDED_WEAPONS ? (ascendedWeaponCap + 1) * 50 : 0;

    this.computeSignatureCost(this.signatureLevel, this.tmpA);
    const sigCostText = formatBigNum(this.tmpA.m, this.tmpA.e);
    const sigCanAfford = bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0;

    const characterSignature: HudCharacterSignatureState = {
      characterId: ch.id,
      displayName: ch.displayName,
      title: ch.title,
      archetype: ch.archetype,
      weaponName: ch.incremental.signatureWeaponName,
      shortName: ch.incremental.signatureShortName,
      description: ch.incremental.signatureDescription,
      passiveTag: ch.incremental.passiveTag,
      colorHex: ch.themeColor,
      level: this.signatureLevel,
      upgradeCostText: sigCostText,
      canAffordUpgrade: sigCanAfford,
      effectiveCdSec: Math.round((this.lastSignatureCdTicks / 60) * 100) / 100,
      overflowDmgMul: Math.round(this.lastSignatureOverflowMul * 100) / 100,
      bombName: ch.touhou.bombName,
      summary: ch.summary,
    };

    const weapons: HudWeaponState[] = this.catalog.weapons.map((def, i) => {
      const st = this.weaponStates[i]!;
      if (st.owned) {
        this.computeWeaponLevelCost(st.level, this.tmpA);
      } else {
        bigFromNumber(def.unlockCost, this.tmpA);
      }
      const upCostText = formatBigNum(this.tmpA.m, this.tmpA.e);
      const canAfford = bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0;
      return {
        id: def.id,
        name: def.name,
        shortName: def.shortName,
        slotClass: def.slotClass ?? 'sub',
        colorHex: def.colorHex,
        owned: st.owned,
        enabled: st.enabled,
        level: st.level,
        unlockCost: def.unlockCost,
        upgradeCostText: upCostText,
        canAffordUpgrade: canAfford,
        isTarget: this.targetWeaponIdx === i,
        effectiveCdSec: Math.round(((this.weaponLastEffectiveCd[i] ?? def.fireIntervalTicks) / 60) * 100) / 100,
        lockedReason: this.getWeaponLockReason(i),
        branchMask: st.branchMask,
        branches: def.branches.map((b) => ({
          id: b.id,
          name: b.name,
          shortTag: b.shortTag,
          description: b.description,
          colorHex: b.colorHex,
        })),
      };
    });

    const synergies: HudSynergyState[] = this.catalog.synergies.map((syn, i) => ({
      id: syn.id,
      name: syn.name,
      description: syn.description,
      colorHex: syn.colorHex,
      active: this.activeSynergies[i]!,
      requirementLabel: syn.requiredWeaponIds
        .map((id) => this.catalog.weapons[this.catalog.weaponById.get(id) ?? 0]?.shortName ?? id)
        .join(' + '),
    }));

    const isTouhou = this.isTouhouRulesActive();
    const bossActive = this.activeBossRow >= 0 && this.enemies.pool.alive[this.activeBossRow] === 1;
    let bossName = '';
    let bossHpFrac = 0;
    let bossPhaseLabel = '';
    let bossPhaseIndex = 0;
    let bossTotalPhases = 4;
    let bossInvulnerable = false;
    if (bossActive) {
      const r = this.activeBossRow;
      bossHpFrac = bigRatio01(this.enemies.hpM[r]!, this.enemies.hpE[r]!, this.enemies.maxHpM[r]!, this.enemies.maxHpE[r]!);
      bossPhaseIndex = this.enemies.bossPhase[r]!;
      bossInvulnerable = this.enemies.invulnTicks[r]! > 0;
      if (isTouhou) {
        const stg = getTouhouStageScript(this.touhou.stageIndex);
        const ph = getActiveTouhouPhaseDef(this) ?? stg.phases[0]!;
        const isExtraMid = (this.touhou.stagePhase === 'midboss' && !this.touhou.practiceIsMidboss && Boolean(stg.midboss.extraPhases))
          || this.touhou.practiceIsMidboss;
        bossName = isExtraMid ? stg.midboss.displayName : stg.bossDisplayName;
        const totalPhases = isExtraMid ? (stg.midboss.extraPhases?.length ?? 1) : stg.phases.length;
        const phasePos = isExtraMid ? (this.touhou.practiceIsMidboss ? this.touhou.bossPhaseIndex : this.touhou.midbossPhaseIndex) : this.touhou.bossPhaseIndex;
        bossTotalPhases = totalPhases;
        const secLeft = Math.ceil(this.touhou.bossPhaseTimerTicks / 60);
        bossPhaseLabel = ph.isSpellCard
          ? `✦ ${ph.spellName} · ${secLeft}s`
          : `${ph.spellName} (${phasePos + 1}/${totalPhases}) · ${secLeft}s`;
      } else {
        const bDef = this.catalog.enemies[this.enemies.defId[r]!]!.def;
        const isHiddenInc =
          bDef.id === 'enemy.boss_hidden_sugar_bao' || bDef.id === 'enemy.boss_hidden_derp_dragon';
        bossName = (this.mode === 'arcade' && this.depth >= 250 && !isHiddenInc)
          ? `${this.depth}层大主宰 · 幻界星主`
          : bDef.name;
        const phaseNames = bDef.phasePatternNames ?? ['秘阵 I', '秘阵 II', '秘阵 III', '终末秘阵 IV'];
        const baseLabel = phaseNames[bossPhaseIndex] ?? phaseNames[0]!;
        bossPhaseLabel = bossInvulnerable
          ? `✦ 无敌转阶段 (${bossPhaseIndex + 1}/4) · ${baseLabel}`
          : `阶段 ${bossPhaseIndex + 1}/4 · ${baseLabel}`;
      }
    }

    const needKills = this.computeNeedKills();
    const nextMilestone = Math.ceil(this.depth / 50) * 50;

    // Compute next planned auto-purchase & target weapon saving progress
    let nextAutoPurchaseText = this.autoPlayPreset === 'manual_hold' ? '攒钱手操中 · 点击 +1 手动升级' : '自动均衡升级中';
    let targetSaveProgress01 = 0;
    if (this.autoPlayPreset === 'manual_hold') {
      targetSaveProgress01 = 1;
    } else if (this.targetWeaponIdx >= 0 && !this.weaponStates[this.targetWeaponIdx]!.owned) {
      const td = this.catalog.weapons[this.targetWeaponIdx]!;
      bigFromNumber(td.unlockCost, this.tmpA);
      targetSaveProgress01 = bigRatio01(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e);
      nextAutoPurchaseText = `攒钱解锁 ${td.shortName} (${Math.round(targetSaveProgress01 * 100)}%)`;
    } else {
      let nextIdx = -1;
      let bestScore = Infinity;
      let nextCostText = '';
      for (let i = 0; i < this.weaponStates.length; i++) {
        const st = this.weaponStates[i]!;
        if (!st.owned) continue;
        const wDef = this.catalog.weapons[i]!;
        let weight = 1.0;
        if (this.autoPlayPreset === 'prism_tesla' && wDef.category === 'signature') weight = 0.55;
        else if (this.autoPlayPreset === 'offense' && wDef.baseDamage >= 24) weight = 0.72;
        else if (
          this.autoPlayPreset === 'afk_defense' &&
          (wDef.id === 'weapon.spirit_orbs' || wDef.id === 'weapon.pale_singularity' || wDef.id === 'weapon.aegis_pulse')
        ) weight = 0.55;
        const score = st.level * weight;
        if (score < bestScore) {
          bestScore = score;
          nextIdx = i;
          bigPowBase(1.22, st.level - 1, this.tmpA);
          bigMulScalar(this.tmpA.m, this.tmpA.e, 18, this.tmpA);
          nextCostText = formatBigNum(this.tmpA.m, this.tmpA.e);
          targetSaveProgress01 = bigRatio01(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e);
        }
      }
      if (nextIdx >= 0) {
        const nw = this.catalog.weapons[nextIdx]!;
        nextAutoPurchaseText = `下笔: ${nw.shortName} Lv.${this.weaponStates[nextIdx]!.level + 1} (${nextCostText}GP)`;
      }
    }

    const pMods = computePrestigeModifiers(this.prestige);
    const pendingShards = this.mode === 'arcade' ? calcPrestigeReward(this.depth, this.runMilestonesCleared) : 0;
    let touhouHud: TouhouHudState | null = null;
    if (isTouhou) {
      const th = this.touhou;
      const stg = getTouhouStageScript(th.stageIndex);
      const ph = getActiveTouhouPhaseDef(this) ?? stg.phases[0]!;
      const dlgLines = resolveTouhouPreFightDialogue(stg, this.playerCharacterId);
      const dlg = th.stagePhase === 'dialogue' ? dlgLines[th.dialogueLineIdx] : undefined;
      const isExtraMid = (th.stagePhase === 'midboss' && !th.practiceIsMidboss && Boolean(stg.midboss.extraPhases))
        || th.practiceIsMidboss;
      const activeCharId = isExtraMid ? stg.midboss.characterId : stg.bossCharacterId;
      const activeDisplayName = isExtraMid ? stg.midboss.displayName : stg.bossDisplayName;
      const fakeoutActive = bossActive && Boolean(ph.fakeoutAdultTicks && this.enemies.phaseElapsedTicks[this.activeBossRow]! < ph.fakeoutAdultTicks);
      const activeTier: 'q' | 'chibi' | 'adult' = fakeoutActive ? 'adult' : (isExtraMid ? stg.midboss.tier : stg.bossTier);
      const endingScript = th.stagePhase === 'victory'
        ? resolveTouhouEndingScript({
            isExtra: Boolean(stg.isExtra),
            continued: th.continued,
            difficulty: th.difficulty,
            playerCharacterId: this.playerCharacterId,
            spellsCaptured: th.spellsCapturedRun,
            spellsSeen: th.spellsSeenRun,
          })
        : null;
      touhouHud = {
        difficulty: th.difficulty,
        difficultyLabel: stg.isExtra ? 'Extra · 极限' : TOUHOU_DIFFICULTIES[th.difficulty].label,
        stageNumber: stg.stageNumber,
        stageTitle: stg.stageTitle,
        stageSubtitle: stg.stageSubtitle,
        stagePhase: th.stagePhase,
        lives: th.lives,
        spareLives: Math.max(0, th.lives - 1),
        bombs: th.bombs,
        lifePieces: th.lifePieces,
        bombPieces: th.bombPieces,
        power: th.power,
        score: th.score,
        continued: th.continued,
        continueCount: th.continueCount,
        deathbombActive: th.deathbombTicks > 0,
        respawning: th.respawnFlyTicks > 0,
        bombActive: th.bombActiveTicks > 0,
        bossCharacterId: activeCharId,
        bossDisplayName: activeDisplayName,
        bossTier: activeTier,
        isExtra: Boolean(stg.isExtra),
        dialogueSpeaker: dlg?.speaker ?? null,
        dialogueText: dlg?.text ?? '',
        dialogueLineIndex: th.stagePhase === 'dialogue' ? th.dialogueLineIdx : 0,
        dialogueTotalLines: dlgLines.length,
        endingBadge: endingScript?.badge ?? '',
        endingTitle: endingScript?.title ?? '',
        endingLines: endingScript?.lines ?? [],
        isSpellCard: bossActive && ph.isSpellCard,
        spellId: bossActive && ph.isSpellCard ? (ph.spellId ?? null) : null,
        spellName: ph.spellName,
        spellTimerSec: Math.ceil(th.bossPhaseTimerTicks / 60),
        spellBonusValue: ph.baseBonus,
        spellFailed: th.spellMissedOrBombed,
        lastSpellResultText: th.lastSpellResultTicks > 0 ? th.lastSpellResultText : '',
        lastSpellResultSuccess: th.lastSpellResultSuccess,
        spellsSeenRun: th.spellsSeenRun,
        spellsCapturedRun: th.spellsCapturedRun,
        stageClearBonus: th.stageClearBonus,
        practiceSpellId: th.practiceSpellId,
        lastBombCutinTick: th.lastBombCutinTick,
        lastBombCutinName: th.lastBombCutinName,
        lastBombCutinColor: th.lastBombCutinColor,
      };
    }

    return {
      tick: this.tick,
      mode: this.mode,
      labRuleSim: this.labRuleSim,
      paused: this.paused,
      playerCharacterId: ch.id,
      characterSignature,
      subWeaponCap,
      subWeaponsEquipped,
      ascendedWeaponCap,
      ascendedWeaponsEquipped,
      ascendedWeaponMax: MAX_ASCENDED_WEAPONS,
      nextAscendedBossDepth,
      depth: this.depth,
      nextMilestone,
      depthProgress01: Math.min(1, this.depthKills / Math.max(1, needKills)),
      farmCurrentDepth: this.farmCurrentDepth,
      directorPhase: this.director.phase,
      kills: this.totalKills,
      level: this.level,
      xpFrac: Math.min(1, this.xp / Math.max(1, this.xpNext)),
      hpFrac: 1,
      shieldFrac: 0,
      hitWarnCount: this.hitWarnCount,
      hitWarnMax: pMods.hitToleranceMax,
      ceasefireTicks: this.ceasefireTicks,
      ceasefireTotalTicks: this.ceasefireTotalTicks,
      debuffDamagePenaltyFrac: Math.min(0.6, this.hitWarnCount * 0.10),
      purifyMagnetTicks: this.purifyMagnetTicks,
      gpText: formatBigNum(this.gp.m, this.gp.e),
      dpsText: formatBigNum(this.dpsEstimate.m, this.dpsEstimate.e),
      grazeCount: this.grazeCount,
      grazeMult: this.grazeMult,
      overdriveFrac: this.overdriveTicks > 0 ? this.overdriveTicks / 300 : this.overdriveEnergy / 100,
      overdriveActive: this.overdriveTicks > 0,
      autoOverdrive: this.autoOverdrive,
      focusActive: this.playerFocus,
      autoPlayPreset: this.autoPlayPreset,
      autoEvolutionMode: this.autoEvolutionMode,
      buffStrategy: this.buffStrategy,
      hasImportantEvolution: this.hasImportantEvolutionPending(),
      momentumStreak: this.momentumStreak,
      lastAutoPurchaseText: this.lastAutoPurchaseText,
      nextAutoPurchaseText,
      targetSaveProgress01,
      milestoneBonusMult: this.milestoneBonusMult,
      evolutionCredits: this.evolution.credits,
      maxEvolutionCredits: MAX_EVOLUTION_CREDITS,
      pendingEvolutionChoices: this.evolution.pendingChoices,
      pendingAscendedChoices: this.pendingAscendedChoices,
      buffs: this.evolution.getBuffSummary(),
      playerBulletCount: this.playerBullets.pool.count,
      enemyBulletCount: this.enemyBullets.pool.count,
      beamCount: this.beams.pool.count,
      enemyCount: this.enemies.pool.count,
      pickupCount: this.pickups.pool.count,
      bossActive,
      bossName,
      bossHpFrac,
      bossPhaseLabel,
      bossPhaseIndex,
      bossTotalPhases,
      bossInvulnerable,
      spellBannerText: this.spellBannerText,
      spellBannerAlpha: Math.min(1, this.spellBannerTicks / 30),
      weapons,
      synergies,
      weaponStats: [
        ...(this.mode === 'arcade'
          ? [{
              id: `signature.${ch.id}`,
              shortName: `★${ch.incremental.signatureShortName}`,
              colorHex: ch.themeColor,
              damageText: formatBigNum(this.signatureDmgM, this.signatureDmgE),
              shareFrac: this.totalDamage.m > 0
                ? bigRatio01(this.signatureDmgM, this.signatureDmgE, this.totalDamage.m, this.totalDamage.e)
                : 0,
            }]
          : []),
        ...this.catalog.weapons.map((w, i) => ({
          id: w.id,
          shortName: w.shortName,
          colorHex: w.colorHex,
          damageText: formatBigNum(this.weaponDmgM[i]!, this.weaponDmgE[i]!),
          shareFrac: this.totalDamage.m > 0
            ? bigRatio01(this.weaponDmgM[i]!, this.weaponDmgE[i]!, this.totalDamage.m, this.totalDamage.e)
            : 0,
        })),
      ].sort((a, b) => b.shareFrac - a.shareFrac),
      career: {
        maxDepthReached: this.mode === 'sandbox' ? this.maxDepthReached : Math.max(this.maxDepthReached, this.depth),
        maxGrazeCount: this.mode === 'sandbox' ? this.maxGrazeCount : Math.max(this.maxGrazeCount, this.grazeCount),
        totalKillsAllTime: this.mode === 'sandbox' ? this.totalKillsAllTime : Math.max(this.totalKillsAllTime, this.totalKills),
        milestonesCleared: Array.from(this.milestonesCleared).sort((a, b) => a - b),
      },
      prestige: {
        shards: this.prestige.shards,
        totalShardsEarned: this.prestige.totalShardsEarned,
        rebirthCount: this.prestige.rebirthCount,
        pendingShards,
        canRebirth: this.mode === 'arcade' && this.depth >= PRESTIGE_UNLOCK_DEPTH && pendingShards > 0,
        upgrades: { ...this.prestige.upgrades },
      },
      touhou: touhouHud,
      totalDamageDealt: { m: this.totalDamage.m, e: this.totalDamage.e },
    };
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
