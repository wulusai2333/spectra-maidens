import type { BeamRenderKind, BigNum, CueEvent, RenderShapeCode } from '@danmaku/core';
import type { PrestigeState, PrestigeUpgradeKey } from './prestige';
import type { TouhouDifficulty, TouhouStagePhase } from './touhou-mode';

export type GameMode = 'arcade' | 'sandbox' | 'touhou';
export type LabRuleSim = 'invuln' | 'incremental' | 'touhou';
export type EvolutionMode = 'important' | 'auto' | 'manual' | 'modal';
export type BuffStrategy = 'offense' | 'cadence' | 'graze' | 'balanced' | 'random';
export type AutoPlayPreset =
  | 'core_carry'
  | 'balanced'
  | 'ascended_rush'
  | 'manual_hold'
  | 'offense'
  | 'afk_defense'
  | 'prism_tesla';

/** Axis 1: Pure visual recipe (never influences simulation rules). */
export interface VisualRecipe {
  readonly id: string;
  readonly shape: RenderShapeCode;
  readonly coreColor: number;
  readonly rimColor: number;
  readonly glow: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rainbowSpeed?: number;
  readonly spinSpeed?: number;
  readonly trailLength?: number;
  readonly trailWidth?: number;
  readonly hitCue?: CueEvent['kind'];
}

/** Axis 2: Phased bullet trajectory stage. */
export interface BulletPhaseSpec {
  /** 0 means remain in this phase until TTL expires. */
  readonly durationTicks: number;
  readonly motionId: string;
  readonly params?: readonly number[];
  readonly onEnter?: {
    readonly speedMul?: number;
    readonly reAim?: 'none' | 'nearest_enemy' | 'turn_offset' | 'random_spread' | 'player';
    readonly turnOffsetRad?: number;
    readonly cue?: CueEvent['kind'];
    readonly subEmitId?: string;
    readonly subBulletId?: string;
    readonly subCount?: number;
  };
}

/** Axis 4: Declarative payload trigger attached to a bullet recipe. */
export interface PayloadSpec {
  readonly kind:
    | 'aoe_blast'
    | 'sub_emit'
    | 'chain_blast_on_kill'
    | 'singularity_field'
    | 'cancel_enemy_bullets'
    | 'refract_on_hit'
    | 'slow_field'
    | 'resonance_mark';
  readonly trigger: 'onHit' | 'onKill' | 'onExpire' | 'onInterval';
  readonly intervalTicks?: number;
  readonly radius?: number;
  readonly damageMul?: number;
  readonly subEmitId?: string;
  readonly subBulletId?: string;
  readonly subCount?: number;
  readonly subSpeed?: number;
  readonly maxDepth?: number;
  readonly stackThreshold?: number;
  readonly chainOnKill?: boolean;
}

/** Composable Bullet Recipe combining Visual + Phased Motion + Payloads. */
export interface BulletRecipe {
  readonly id: string;
  readonly visualId: string;
  readonly radius: number;
  readonly ttlTicks: number;
  readonly pierce?: number;
  readonly cancelEnemyBullets?: boolean;
  readonly colorOverride?: number;
  readonly returnBuff?: boolean;
  readonly growRate?: number;
  readonly phases: readonly BulletPhaseSpec[];
  readonly payloads?: readonly PayloadSpec[];
}

/** Output descriptor emitted by an EmitterPattern for each spawned projectile. */
export interface EmittedShot {
  offsetX: number;
  offsetY: number;
  angle: number;
  speed: number;
  colorShiftHue: number;
  p0: number;
  p1: number;
}

export interface EmitterContext {
  readonly baseAngle: number;
  readonly count: number;
  readonly speed: number;
  readonly spreadRad: number;
  readonly tick: number;
  readonly volleyIndex: number;
  readonly param0: number;
  readonly param1: number;
  emit(
    offsetX: number,
    offsetY: number,
    angle: number,
    speed: number,
    colorShiftHue?: number,
    p0?: number,
    p1?: number,
  ): void;
}

/** Axis 3: Pure geometric emitter pattern function. */
export type EmitterPatternFn = (ctx: EmitterContext) => void;

/** Weapon promotion / evolution branch recipe. */
export interface WeaponBranchDef {
  readonly id: string;
  readonly name: string;
  readonly shortTag: string;
  readonly description: string;
  readonly colorHex: number;
  readonly attackKind:
    | 'bullet_emitter'
    | 'prism_refract'
    | 'tesla_arc'
    | 'orbital_ring'
    | 'singularity'
    | 'pulse_wave';
  /** For bullet_emitter: */
  readonly emitterId?: string;
  readonly bulletId?: string;
  readonly baseCount?: number;
  readonly countPerLevels?: number;
  readonly maxCount?: number;
  readonly speed?: number;
  readonly spreadRad?: number;
  readonly emitterParam0?: number;
  readonly emitterParam1?: number;
  readonly mountKind?: 'core' | 'wings' | 'orbitals';
  /** For prism_refract (Cascading Refracting Prism Cannon): */
  readonly prismConfig?: {
    readonly mainWidth: number;
    readonly branchWidth: number;
    readonly baseSplits: number;
    readonly maxDepth: number;
    readonly splitRange: number;
    readonly damageFalloff: number;
    readonly warmupTicks: number;
    readonly fadeTicks: number;
    readonly deployRelayTowers?: boolean;
    readonly orbitalColumn?: boolean;
    readonly rainbowShift?: boolean;
  };
  /** For tesla_arc (High-Voltage Fractal Arc Cannon): */
  readonly teslaConfig?: {
    readonly mainWidth: number;
    readonly branchWidth: number;
    readonly baseBranches: number;
    readonly maxDepth: number;
    readonly jumpRange: number;
    readonly damageFalloff: number;
    readonly warmupTicks: number;
    readonly activeTicks: number;
    readonly fadeTicks: number;
    readonly jitterAmp: number;
    readonly deployCoils?: boolean;
    readonly skyThunder?: boolean;
    readonly shockExplode?: boolean;
  };
  /** For orbital_ring (Spirit Orbs): */
  readonly orbitalConfig?: {
    readonly baseOrbs: number;
    readonly maxOrbs: number;
    readonly orbitRadius: number;
    readonly orbitSpeed: number;
    readonly breatheAmp: number;
    readonly cancelBullets: boolean;
    readonly visualId: string;
    readonly fireBulletId?: string;
    readonly fireIntervalTicks?: number;
  };
  /** For singularity: */
  readonly singularityConfig?: {
    readonly radius: number;
    readonly durationTicks: number;
    readonly pullForce: number;
    readonly dotIntervalTicks: number;
    readonly burstMul: number;
    readonly cancelEnemyBullets?: boolean;
    readonly twinTether?: boolean;
  };
  /** For pulse_wave (Aegis Shield Pulse): */
  readonly pulseConfig?: {
    readonly radius: number;
    readonly pushForce: number;
    readonly cancelBullets: boolean;
    readonly counterBulletId?: string;
    readonly counterMaxPerWave?: number;
    readonly shieldRegenFrac?: number;
    readonly doubleRing?: boolean;
  };
}

/** Axis 6: Modular weapon definition (adding a weapon = adding 1 data file). */
export type WeaponSlotClass = 'sub' | 'ascended';

export interface WeaponDef {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly category: 'signature' | 'astral' | 'classic';
  /** Incremental v3 slot classification: 'sub' (3 slots) or 'ascended' (up to 4 Boss-unlocked low-freq ultimates). */
  readonly slotClass?: WeaponSlotClass;
  readonly colorHex: number;
  readonly description: string;
  readonly unlockCost: number;
  readonly baseDamage: number;
  readonly damageGrowthPerLevel: number;
  readonly fireIntervalTicks: number;
  readonly minFireIntervalTicks: number;
  /** Low-frequency spectacle cadence used in Incremental mode for ascended weapons. */
  readonly ascendedBaseCdTicks?: number;
  readonly ascendedMinCdTicks?: number;
  readonly ascendedImpactMul?: number;
  readonly sfxCue: CueEvent['kind'];
  readonly branches: readonly WeaponBranchDef[];
}

export type CharacterArchetypeId =
  | 'homing_seeker'
  | 'prism_lance'
  | 'precision_needle'
  | 'storm_axe'
  | 'petal_cadence'
  | 'tactical_anchor';

export type TouhouOptionFormation = 'wing' | 'forward' | 'column' | 'spear' | 'ring' | 'twin';

export type TouhouBombStyle =
  | 'prism_beam'
  | 'star_burst'
  | 'aegis_wave'
  | 'thunder_cross'
  | 'petal_vortex'
  | 'chrono_nova';

export type CharacterPassiveKind =
  | 'graze_charge'
  | 'boss_slayer'
  | 'poc_bonus'
  | 'ceasefire_fast'
  | 'shield_break'
  | 'crit_cadence';

export interface CharacterFeelStats {
  /** 1..5 scale for Holographic Combat Codex bars */
  readonly speed: number;
  readonly focusDps: number;
  readonly coverage: number;
  readonly grazeControl: number;
  readonly crowdClear: number;
  readonly bossPressure: number;
}

/** Unified Phase 4 Character Combat Profile (drives both Touhou fixed-stat mode & Incremental signature weapon). */
export interface CharacterCombatDef {
  readonly id: string;
  readonly displayName: string;
  readonly title: string;
  readonly archetype: CharacterArchetypeId;
  readonly themeColor: number;
  readonly secondaryColor: number;
  readonly summary: string;
  readonly lore?: string;
  readonly quote?: string;
  readonly stats?: CharacterFeelStats;
  readonly touhou: {
    readonly highSpeedMove: number;
    readonly focusMove: number;
    readonly shotIntervalTicks: number;
    readonly mainBulletId: string;
    readonly optionBulletId: string;
    readonly focusOptionBulletId: string;
    readonly mainDmgBase: number;
    readonly mainDmgPerTier: number;
    readonly optDmgHigh: number;
    readonly optDmgFocus: number;
    readonly highSpeedSpreadRad: number;
    readonly lowSpeedSpreadRad: number;
    readonly optionFormation: TouhouOptionFormation;
    readonly bombName: string;
    readonly bombStyle: TouhouBombStyle;
    readonly bombColorHex: number;
  };
  readonly incremental: {
    readonly signatureWeaponName: string;
    readonly signatureShortName: string;
    readonly signatureDescription: string;
    readonly bulletId: string;
    readonly emitterId: string;
    readonly baseDamage: number;
    readonly damageGrowthPerLevel: number;
    readonly fireIntervalTicks: number;
    readonly hardMinCdTicks: number;
    readonly baseCount: number;
    readonly maxCount: number;
    readonly speed: number;
    readonly spreadRad: number;
    readonly sfxCue: CueEvent['kind'];
    readonly passiveTag: string;
    readonly passiveKind: CharacterPassiveKind;
    readonly recommendedSubIds: readonly string[];
  };
}

/** Axis 5: Enemy blueprint (Chassis + Locomotion + Attack + Traits + Visual). */
export interface EnemyDef {
  readonly id: string;
  readonly name: string;
  readonly tier: 'swarm' | 'skirmisher' | 'heavy' | 'elite' | 'boss';
  readonly visualId: string;
  readonly hpWeight: number;
  readonly shieldWeight?: number;
  readonly speed: number;
  readonly radius: number;
  readonly gpWeight: number;
  readonly xpWeight: number;
  readonly threatCost: number;
  readonly locomotionId: string;
  readonly locomotionParams?: readonly number[];
  readonly attack?: {
    readonly emitterId: string;
    readonly bulletId: string;
    readonly intervalTicks: number;
    readonly count: number;
    readonly speed: number;
    readonly spreadRad: number;
    readonly telegraphTicks?: number;
  };
  readonly traits?: readonly (
    | 'split_on_death'
    | 'front_shield'
    | 'aura_haste'
    | 'boss_rituals'
    | 'portal_summon'
    | 'kamikaze_burst'
    | 'sniper_telegraph'
    | 'blink_step'
    | 'reflect_cycle'
    | 'orbit_guard'
    | 'serpent_chain'
  )[];
  readonly phasePatternNames?: readonly string[];
}

/** Data-driven cross-weapon resonance synergy. */
export interface SynergyDef {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly colorHex: number;
  readonly requiredWeaponIds: readonly string[];
  readonly minLevel: number;
  readonly effectKind:
    | 'prism_tesla_storm'
    | 'sakura_star_river'
    | 'singularity_tesla'
    | 'orb_counter_barrage'
    | 'collapse_well'
    | 'moon_firework'
    | 'prism_canopy'
    | 'symphony_blackhole';
}

export interface MotionBulletContext {
  readonly dt: number;
  readonly arenaWidth: number;
  readonly arenaHeight: number;
  readonly playerX: number;
  readonly playerY: number;
  findNearestEnemy(x: number, y: number, maxRange: number): { x: number; y: number; handle: number } | null;
}

export type BulletMotionOp = (
  row: number,
  table: {
    x: Float64Array;
    y: Float64Array;
    vx: Float64Array;
    vy: Float64Array;
    angle: Float64Array;
    angVel: Float64Array;
    age: Uint16Array;
    phaseTicks: Uint16Array;
    colorHex: Uint32Array;
    p0: Float32Array;
    p1: Float32Array;
    p2: Float32Array;
    p3: Float32Array;
  },
  ctx: MotionBulletContext,
) => void;

export type EnemyMotionOp = (
  row: number,
  table: {
    x: Float64Array;
    y: Float64Array;
    vx: Float64Array;
    vy: Float64Array;
    angle: Float64Array;
    age: Uint16Array;
    speed: Float32Array;
    p0: Float32Array;
    p1: Float32Array;
    p2: Float32Array;
    p3: Float32Array;
  },
  ctx: {
    readonly dt: number;
    readonly arenaWidth: number;
    readonly arenaHeight: number;
    readonly playerX: number;
    readonly playerY: number;
  },
) => void;

export interface HudWeaponState {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly slotClass: WeaponSlotClass;
  readonly colorHex: number;
  readonly owned: boolean;
  readonly enabled: boolean;
  readonly level: number;
  readonly unlockCost: number;
  readonly upgradeCostText: string;
  readonly canAffordUpgrade: boolean;
  readonly isTarget: boolean;
  readonly effectiveCdSec: number;
  readonly lockedReason?: string;
  /** Bitmask of permanently unlocked/enabled branches (bit i = branch i). Never overwrites! */
  readonly branchMask: number;
  readonly branches: readonly { id: string; name: string; shortTag: string; description: string; colorHex: number }[];
}

export interface HudCharacterSignatureState {
  readonly characterId: string;
  readonly displayName: string;
  readonly title: string;
  readonly archetype: CharacterArchetypeId;
  readonly weaponName: string;
  readonly shortName: string;
  readonly description: string;
  readonly passiveTag: string;
  readonly colorHex: number;
  readonly level: number;
  readonly upgradeCostText: string;
  readonly canAffordUpgrade: boolean;
  readonly effectiveCdSec: number;
  readonly overflowDmgMul: number;
  readonly bombName: string;
  readonly summary: string;
}

export interface HudSynergyState {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly colorHex: number;
  readonly active: boolean;
  readonly requirementLabel: string;
}

export interface EvolutionChoiceCard {
  readonly choiceId: string;
  readonly kind: 'branch_promote' | 'universal_buff' | 'ascended_unlock';
  readonly title: string;
  readonly tag: string;
  readonly description: string;
  readonly colorHex: number;
  readonly weaponId?: string;
  readonly branchIndex?: number;
  readonly buffKey?: 'damage' | 'fire_rate' | 'shield' | 'graze_overdrive' | 'beam_split';
}

export interface EvolutionBuffSummary {
  readonly damageStacks: number;
  readonly fireRateStacks: number;
  readonly shieldStacks: number;
  readonly grazeOverdriveStacks: number;
  readonly beamSplitStacks: number;
}

export interface WeaponDpsStat {
  readonly id: string;
  readonly shortName: string;
  readonly colorHex: number;
  readonly damageText: string;
  readonly shareFrac: number;
}

export interface CareerStats {
  readonly maxDepthReached: number;
  readonly maxGrazeCount: number;
  readonly totalKillsAllTime: number;
  readonly milestonesCleared: readonly number[];
}

export interface PrestigeHudState {
  readonly shards: number;
  readonly totalShardsEarned: number;
  readonly rebirthCount: number;
  readonly pendingShards: number;
  readonly canRebirth: boolean;
  readonly upgrades: Readonly<Record<PrestigeUpgradeKey, number>>;
}

export interface TouhouHudState {
  readonly difficulty: TouhouDifficulty;
  readonly difficultyLabel: string;
  readonly stageNumber: number;
  readonly stageTitle: string;
  readonly stageSubtitle: string;
  readonly stagePhase: TouhouStagePhase;
  readonly lives: number;
  readonly spareLives: number;
  readonly bombs: number;
  readonly lifePieces: number;
  readonly bombPieces: number;
  readonly power: number;
  readonly score: number;
  readonly continued: boolean;
  readonly continueCount: number;
  readonly deathbombActive: boolean;
  readonly respawning: boolean;
  readonly bombActive: boolean;
  readonly bossCharacterId: string;
  readonly bossDisplayName: string;
  readonly bossTier: 'q' | 'chibi' | 'adult';
  readonly isExtra: boolean;
  readonly dialogueSpeaker: 'boss' | 'player' | null;
  readonly dialogueText: string;
  readonly dialogueLineIndex: number;
  readonly dialogueTotalLines: number;
  readonly endingBadge: string;
  readonly endingTitle: string;
  readonly endingLines: readonly string[];
  readonly isSpellCard: boolean;
  readonly spellId: string | null;
  readonly spellName: string;
  readonly spellTimerSec: number;
  readonly spellBonusValue: number;
  readonly spellFailed: boolean;
  readonly lastSpellResultText: string;
  readonly lastSpellResultSuccess: boolean;
  readonly spellsSeenRun: number;
  readonly spellsCapturedRun: number;
  readonly stageClearBonus: number;
  readonly practiceSpellId: string | null;
  readonly lastBombCutinTick: number;
  readonly lastBombCutinName: string;
  readonly lastBombCutinColor: number;
}

export interface HudTelemetry {
  readonly tick: number;
  readonly mode: GameMode;
  readonly labRuleSim: LabRuleSim;
  readonly paused: boolean;
  readonly playerCharacterId: string;
  readonly characterSignature: HudCharacterSignatureState;
  readonly subWeaponCap: number;
  readonly subWeaponsEquipped: number;
  readonly ascendedWeaponCap: number;
  readonly ascendedWeaponsEquipped: number;
  readonly ascendedWeaponMax: number;
  readonly nextAscendedBossDepth: number;
  readonly depth: number;
  readonly nextMilestone: number;
  readonly depthProgress01: number;
  readonly farmCurrentDepth: boolean;
  readonly directorPhase: 'breath' | 'escalate' | 'climax' | 'elite_gate' | 'boss_showdown';
  readonly kills: number;
  readonly level: number;
  readonly xpFrac: number;
  readonly hpFrac: number;
  readonly shieldFrac: number;
  readonly hitWarnCount: number;
  readonly hitWarnMax: number;
  readonly ceasefireTicks: number;
  readonly ceasefireTotalTicks: number;
  readonly debuffDamagePenaltyFrac: number;
  readonly purifyMagnetTicks: number;
  readonly gpText: string;
  readonly dpsText: string;
  readonly grazeCount: number;
  readonly grazeMult: number;
  readonly overdriveFrac: number;
  readonly overdriveActive: boolean;
  readonly autoOverdrive: boolean;
  readonly focusActive: boolean;
  readonly autoPlayPreset: AutoPlayPreset;
  readonly autoEvolutionMode: EvolutionMode;
  readonly buffStrategy: BuffStrategy;
  readonly hasImportantEvolution: boolean;
  readonly momentumStreak: number;
  readonly lastAutoPurchaseText: string;
  readonly nextAutoPurchaseText: string;
  readonly targetSaveProgress01: number;
  readonly milestoneBonusMult: number;
  readonly evolutionCredits: number;
  readonly maxEvolutionCredits: number;
  readonly pendingEvolutionChoices: readonly EvolutionChoiceCard[] | null;
  readonly pendingAscendedChoices: readonly EvolutionChoiceCard[] | null;
  readonly buffs: EvolutionBuffSummary;
  readonly playerBulletCount: number;
  readonly enemyBulletCount: number;
  readonly beamCount: number;
  readonly enemyCount: number;
  readonly pickupCount: number;
  readonly bossActive: boolean;
  readonly bossName: string;
  readonly bossHpFrac: number;
  readonly bossPhaseLabel: string;
  readonly bossPhaseIndex: number;
  readonly bossTotalPhases: number;
  readonly bossInvulnerable: boolean;
  readonly spellBannerText: string;
  readonly spellBannerAlpha: number;
  readonly weapons: readonly HudWeaponState[];
  readonly synergies: readonly HudSynergyState[];
  readonly weaponStats: readonly WeaponDpsStat[];
  readonly career: CareerStats;
  readonly prestige: PrestigeHudState;
  readonly touhou: TouhouHudState | null;
  readonly totalDamageDealt: BigNum;
  readonly beamKindSample?: BeamRenderKind;
}

/** Portable JSON-serializable Endless Arcade Save Snapshot (localStorage persistence). */
export interface GameSaveState {
  readonly version: 1;
  readonly savedAtMs: number;
  readonly playerCharacterId?: string;
  readonly signatureLevel?: number;
  readonly runMilestonesCleared?: number;
  readonly depth: number;
  readonly level: number;
  readonly xp: number;
  readonly xpNext: number;
  readonly gp: { readonly m: number; readonly e: number };
  readonly totalKills: number;
  readonly milestoneBonusMult: number;
  readonly momentumStreak: number;
  readonly maxHp?: number;
  readonly maxShield?: number;
  readonly farmCurrentDepth?: boolean;
  readonly grazeCount?: number;
  readonly overdriveEnergy?: number;
  readonly prestige?: PrestigeState;
  readonly autoPlayPreset: AutoPlayPreset;
  readonly autoEvolutionMode: EvolutionMode;
  readonly buffStrategy?: BuffStrategy;
  readonly autoOverdrive: boolean;
  readonly targetWeaponId: string | null;
  readonly career?: CareerStats;
  readonly weapons: readonly {
    readonly id: string;
    readonly owned: boolean;
    readonly enabled: boolean;
    readonly level: number;
    readonly branchMask: number;
  }[];
  readonly evolution: {
    readonly credits: number;
    readonly totalEarned: number;
    readonly buffs: EvolutionBuffSummary;
  };
  /** Optional deterministic PRNG root seed so lazily initialized post-load streams remain identical across worlds. */
  readonly rngSeed?: number;
  /** Optional deterministic PRNG stream states for exact post-load reproducibility. */
  readonly rngState?: Record<string, readonly [number, number, number, number]>;
}
