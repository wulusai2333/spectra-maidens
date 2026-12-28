import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_AURA_CIRCLE,
  BEAM_COLUMN,
  BEAM_PULSE_RING,
  BEAM_REFRACT,
  BEAM_RIBBON,
  BEAM_STRIDE,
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
  INSTANCE_STRIDE,
  RngBank,
  SHAPE_DIAMOND,
  SHAPE_ORB,
  SHAPE_RING,
  SHAPE_SIGIL,
  SPRITE_AVATAR_A,
  SPRITE_MAJOR_A,
  SPRITE_NONE,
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
import { WaveDirector } from './director';
import { EvolutionManager, MAX_EVOLUTION_CREDITS } from './evolution';
import type { CompiledCatalog } from './registries';
import {
  ANCHOR_MAGIC_SIGIL,
  ANCHOR_PRISM_CRYSTAL,
  ANCHOR_SINGULARITY,
  ANCHOR_TESLA_COIL,
  AnchorTable,
  BeamTable,
  BFLAG_BOSS_BULLET,
  BFLAG_CANCEL_HOSTILE,
  BFLAG_GRAZED,
  BFLAG_GROW_RADIUS,
  BFLAG_RETURN_BUFF,
  BFLAG_SONIC_AMPLIFIED,
  BulletTable,
  EnemyTable,
} from './tables';
import type { EmitterContext, HudSynergyState, HudTelemetry, HudWeaponState } from './types';

export interface PlayerInputState {
  moveX: number; // -1..1
  moveY: number; // -1..1
  focus: boolean; // Shift slow precision mode + hitbox visible!
  dragActive: boolean;
  dragDeltaX: number;
  dragDeltaY: number;
  triggerOverdrive: boolean;
}

export interface WorldConfig {
  readonly seed?: number;
  readonly mode?: 'arcade' | 'sandbox';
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

function hsvToRgbHex(h: number, s: number, v: number): number {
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

function shiftHexHue(hex: number, hueDelta: number): number {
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
  private readonly cues = new BoundedRing<CueEvent>(512);

  tick = 0;
  mode: 'arcade' | 'sandbox';
  paused = false;

  // Player state
  playerX = ARENA_WIDTH * 0.5;
  playerY = ARENA_HEIGHT * 0.78;
  readonly playerHitboxRadius = 4.5;
  readonly playerGrazeRadius = 52;
  playerFocus = false;
  playerTilt = 0;
  invulnTicks = 0;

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
  private collapseWellCooldown = 0;

  // Endless Incremental Progression (Every 50 / 100 depth = Grand Milestone!)
  depth = 1;
  depthKills = 0;
  depthStayTicks = 0;
  totalKills = 0;
  level = 1;
  xp = 0;
  xpNext = 35;
  gp: BigNum = { m: 0, e: 0 };
  totalDamage: BigNum = { m: 0, e: 0 };
  recentDamageWindow: BigNum = { m: 0, e: 0 };
  dpsEstimate: BigNum = { m: 0, e: 0 };
  targetWeaponIdx = -1;
  autoPlayPreset: 'balanced' | 'offense' | 'afk_defense' | 'prism_tesla' = 'prism_tesla';
  autoEvolutionMode: 'modal' | 'auto' | 'manual' = 'modal';
  momentumStreak = 0;
  lastAutoPurchaseText = '等待首笔自动投资…';

  // Wave Director, Evolution Manager & Boss State
  readonly director = new WaveDirector();
  readonly evolution = new EvolutionManager();
  private activeBossRow = -1;
  private activeEliteCount = 0;
  milestoneBonusMult = 1.0;
  spellBannerText = '';
  spellBannerTicks = 0;

  // Presentation camera feedback
  private screenShake = 0;
  private edgeFlashColor = 0x38bdf8;
  private edgeFlashAlpha = 0;

  // Weapon runtime array & per-weapon cumulative BigNum damage tracking
  private readonly weaponStates: WeaponRuntimeState[];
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
  sandboxFormation: 'mixed' | 'swarm' | 'elite' | 'boss' | 'boss100' | 'boss150' | 'boss200' | 'shield_sniper' | 'portal_blink' | 'dummies' = 'mixed';

  // Pre-allocated scratch BigNums & compact active-enemy collision buffers (Zero-GC hot path!)
  private readonly tmpA: BigNum = { m: 0, e: 0 };
  private readonly tmpB: BigNum = { m: 0, e: 0 };
  private readonly aeRow = new Int32Array(1024);
  private readonly aeX = new Float64Array(1024);
  private readonly aeY = new Float64Array(1024);
  private readonly aeR = new Float32Array(1024);
  private readonly aeHandle = new Float64Array(1024);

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
    this.weaponDmgM = new Float64Array(catalog.weapons.length);
    this.weaponDmgE = new Int32Array(catalog.weapons.length);
    this.activeSynergies = catalog.synergies.map(() => false);
    this.recomputeSynergies();

    if (this.mode === 'sandbox') {
      // Seed an immediate dazzling target wave so first frame has action!
      this.spawnSandboxFormation('mixed');
    }
  }

  // ---- Public Control / Sandbox API ----

  reset(mode: 'arcade' | 'sandbox' = this.mode): void {
    this.mode = mode;
    this.tick = 0;
    this.playerBullets.pool.clear();
    this.enemyBullets.pool.clear();
    this.enemies.pool.clear();
    this.beams.pool.clear();
    this.anchors.pool.clear();
    this.cues.clear();

    this.playerX = ARENA_WIDTH * 0.5;
    this.playerY = ARENA_HEIGHT * 0.78;
    this.invulnTicks = 0;
    this.hp = this.maxHp = 100;
    this.shield = this.maxShield = 100;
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
    this.targetWeaponIdx = -1;
    this.momentumStreak = 0;
    this.lastAutoPurchaseText = '等待首笔自动投资…';
    this.director.reset();
    this.evolution.reset();
    this.activeBossRow = -1;
    this.activeEliteCount = 0;
    this.milestoneBonusMult = 1.0;
    this.spellBannerText = '';
    this.spellBannerTicks = 0;

    for (let i = 0; i < this.weaponStates.length; i++) {
      const w = this.catalog.weapons[i]!;
      const st = this.weaponStates[i]!;
      if (mode === 'sandbox') {
        const defaultOn = w.category === 'signature' || i === 2 || i === 5; // Prism + Tesla + Pulse + Sakura!
        st.owned = true;
        st.enabled = defaultOn;
        st.level = 15;
        st.branchMask = 1; // Branch 0 enabled; player can stack any/all branches in Sandbox!
      } else {
        st.owned = i === 0 || i === 2; // Start with Pulse + Prism Lv1
        st.enabled = st.owned;
        st.level = 1;
        // Start in base form (bit 0 = 0 for signature/multi-branch weapons or 1 for base emitter)
        st.branchMask =
          w.branches[0]?.attackKind === 'bullet_emitter' ||
          w.branches[0]?.attackKind === 'orbital_ring' ||
          w.branches[0]?.attackKind === 'singularity' ||
          w.branches[0]?.attackKind === 'pulse_wave'
            ? 1
            : 0;
      }
      st.cooldown = (i * 5) % 12;
      st.volleyCount = 0;
      st.deployTimer = 30;
    }
    this.recomputeSynergies();
    if (mode === 'sandbox') {
      this.spawnSandboxFormation(this.sandboxFormation);
    }
  }

  toggleWeapon(weaponId: string): void {
    const idx = this.catalog.weaponById.get(weaponId);
    if (idx === undefined) return;
    const st = this.weaponStates[idx]!;
    if (this.mode === 'sandbox') {
      st.owned = true;
      st.enabled = !st.enabled;
    } else if (!st.owned) {
      this.targetWeaponIdx = this.targetWeaponIdx === idx ? -1 : idx;
    } else {
      st.enabled = !st.enabled;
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
      const needsOne = firstKind === 'bullet_emitter' || firstKind === 'orbital_ring' || firstKind === 'singularity';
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

  triggerOverdriveRitual(): boolean {
    if (this.overdriveTicks > 0) return false;
    if (this.mode !== 'sandbox' && this.overdriveEnergy < 100) return false;
    this.overdriveEnergy = 0;
    this.overdriveTicks = 300; // 5 full seconds of Astral Overdrive Ritual glory!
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

  setAutoPlayPreset(preset: 'balanced' | 'offense' | 'afk_defense' | 'prism_tesla'): void {
    this.autoPlayPreset = preset;
  }

  setAutoEvolutionMode(mode: 'modal' | 'auto' | 'manual'): void {
    this.autoEvolutionMode = mode;
  }

  /** Open the 3-choice Evolution modal (pauses simulation cleanly unless pauseGame is false). */
  openEvolutionModal(grantSandboxCredit = false, pauseGame = true): boolean {
    if (grantSandboxCredit && this.evolution.credits <= 0) {
      this.evolution.grantCredit(1);
    }
    const snaps = this.catalog.weapons.map((w, i) => ({
      id: w.id,
      owned: this.weaponStates[i]!.owned,
      level: this.weaponStates[i]!.level,
      branchMask: this.weaponStates[i]!.branchMask,
    }));
    const opened = this.evolution.openOffer(this.catalog, snaps, this.rng.stream('evolution'));
    if (opened && pauseGame) {
      this.paused = true;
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

  spawnSandboxFormation(kind: 'mixed' | 'swarm' | 'elite' | 'boss' | 'boss100' | 'boss150' | 'boss200' | 'shield_sniper' | 'portal_blink' | 'dummies'): void {
    this.sandboxFormation = kind;
    if (kind === 'dummies' || kind === 'boss' || kind === 'boss100' || kind === 'boss150' || kind === 'boss200') {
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
      autoPlayPreset: this.autoPlayPreset,
      autoEvolutionMode: this.autoEvolutionMode,
      autoOverdrive: this.autoOverdrive,
      targetWeaponId: this.targetWeaponIdx >= 0 ? (this.catalog.weapons[this.targetWeaponIdx]?.id ?? null) : null,
      career: {
        maxDepthReached: Math.max(this.maxDepthReached, this.depth),
        maxGrazeCount: Math.max(this.maxGrazeCount, this.grazeCount),
        totalKillsAllTime: Math.max(this.totalKillsAllTime, this.totalKills),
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
    this.reset('arcade');
    this.depth = Math.max(1, Math.floor(save.depth));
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
    this.autoPlayPreset = save.autoPlayPreset || 'prism_tesla';
    this.autoEvolutionMode = save.autoEvolutionMode || 'modal';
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
        this.spellBannerTicks = 150;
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
    this.tick++;
    this.depthStayTicks++;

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

    // 2. Auto-Defense Shield Regen & Overdrive Countdown
    this.stepDefenseAndOverdrive(input);

    // 3. Wave Director / Sandbox Spawner
    this.stepDirector();

    // 4. Weapons, Sub-Orbitals & Battlefield Anchors (Prism Crystals / Tesla Coils / Singularities)
    this.stepWeaponsAndAnchors();

    // 5. Orthogonal Motion Pipeline (Phased Bullets + Enemies + Beams)
    this.stepMotions();

    // 6. Detection & Resolution (Player Bullets vs Enemies, Enemy Bullets vs Player & Graze)
    this.stepCollisions();

    // 7. Endless Progression & Automatic Incremental GP Growth
    this.stepProgressionAndAutoGrowth();

    // 8. Decay camera feedback, spell banner & DPS window
    if (this.spellBannerTicks > 0) this.spellBannerTicks--;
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
    this.playerFocus = input.focus;
    const baseSpeed = 480;
    const speed = input.focus ? baseSpeed * 0.45 : baseSpeed;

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
  }

  private stepDefenseAndOverdrive(input: PlayerInputState): void {
    if (this.invulnTicks > 0) this.invulnTicks--;
    if (this.moonBuffTicks > 0) this.moonBuffTicks--;
    if (this.collapseWellCooldown > 0) this.collapseWellCooldown--;

    // Auto-regenerating shield (ensures AFK playability!)
    if (this.shieldRegenDelay > 0) {
      this.shieldRegenDelay--;
    } else if (this.shield < this.maxShield) {
      const regenRate = (0.085 + this.evolution.buffs.shieldStacks * 0.025) * (this.autoPlayPreset === 'afk_defense' ? 1.35 : 1.0);
      this.shield = Math.min(this.maxShield, this.shield + this.maxShield * regenRate * FIXED_DT);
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
      if (input.triggerOverdrive || (this.autoOverdrive && this.overdriveEnergy >= 100 && this.enemies.pool.count >= 4)) {
        this.triggerOverdriveRitual();
      }
    }
  }

  private stepDirector(): void {
    if (this.mode === 'sandbox') {
      if (!this.sandboxAutoSpawn) return;
      if (this.sandboxFormation === 'dummies') {
        if (this.enemies.pool.count < 8) this.spawnSandboxFormation('dummies');
        return;
      }
      if (this.sandboxFormation === 'boss' || this.sandboxFormation === 'boss100' || this.sandboxFormation === 'boss150' || this.sandboxFormation === 'boss200') {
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
    const moonFireMul = this.moonBuffTicks > 0 ? 1.24 : 1.0;
    const moonDmgMul = this.moonBuffTicks > 0 ? 1.28 : 1.0;
    const overdriveFireMul = (this.overdriveTicks > 0 ? 2.15 : 1.0) * this.evolution.getFireRateMultiplier() * moonFireMul;
    const grazeDmgMul = (1.0 + (this.grazeMult - 1.0) * 0.45) * this.evolution.getDamageMultiplier() * this.milestoneBonusMult * moonDmgMul;
    const beamHost = this.makeBeamHost();

    for (let wIdx = 0; wIdx < this.catalog.weapons.length; wIdx++) {
      const st = this.weaponStates[wIdx]!;
      if (!st.owned || !st.enabled) continue;
      const def = this.catalog.weapons[wIdx]!;
      const primaryKind = def.branches[0]?.attackKind;
      if (!primaryKind) continue;

      // Compute BigNum weapon damage = base * growth^(lv-1) * grazeDmgMul * (1 + overdrive)
      bigPowBase(def.damageGrowthPerLevel, st.level - 1, this.tmpA);
      bigMulScalar(this.tmpA.m, this.tmpA.e, def.baseDamage * grazeDmgMul * (this.overdriveTicks > 0 ? 1.45 : 1.0), this.tmpA);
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
            st.deployTimer = 175;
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
            st.deployTimer = 165;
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

      if (st.cooldown > 0) {
        st.cooldown -= overdriveFireMul;
        continue;
      }

      const targetCd = Math.max(
        def.minFireIntervalTicks,
        def.fireIntervalTicks * Math.pow(0.965, Math.min(35, st.level - 1)),
      );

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
        // Fire ALL unlocked branches simultaneously — true cumulative evolution stacking!
        const mask = st.branchMask || 1;
        for (let b = 0; b < def.branches.length; b++) {
          if ((mask & (1 << b)) === 0) continue;
          if (this.fireEmitterWeapon(wIdx, st, def.branches[b]!, dmgM, dmgE, def.sfxCue)) {
            fired = true;
          }
        }
        // Highlight Special: 「极彩·究极星芒炮」 — Star Kaleidoscope converges familiars every 5th volley into a full-screen rainbow mega-column!
        if (fired && def.id === 'weapon.star_kaleidoscope' && st.volleyCount > 0 && st.volleyCount % 5 === 0 && (st.level >= 5 || (mask & 2) !== 0)) {
          this.fireStarMegaBeam(wIdx, dmgM, dmgE);
        }
      }

      st.cooldown = fired ? targetCd : 10;
      if (fired) st.volleyCount++;
    }

    // Update deployed battlefield anchors (Singularities, Tesla Coils, Prism Crystals)
    this.stepAnchors(beamHost);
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
    const eMax = this.enemies.pool.maxRow;
    for (let er = 0; er < eMax; er++) {
      if (this.enemies.pool.alive[er] === 0) continue;
      if (this.enemies.y[er]! <= py + 24 && Math.abs(this.enemies.x[er]! - px) <= 58 + this.enemies.radius[er]!) {
        this.damageEnemy(er, this.tmpB.m, this.tmpB.e, wIdx);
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

  private resolveMergedOrbitalConfig(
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
          for (let er = 0; er < eMaxT; er++) {
            if (this.enemies.pool.alive[er] === 0) continue;
            const ex = this.enemies.x[er]!;
            const ey = this.enemies.y[er]!;
            const tProj = Math.max(0, Math.min(1, ((ex - prevSingX) * segDx + (ey - prevSingY) * segDy) / segLen2));
            const cx = prevSingX + segDx * tProj;
            const cy = prevSingY + segDy * tProj;
            const hitR = 26 + this.enemies.radius[er]!;
            if ((ex - cx) * (ex - cx) + (ey - cy) * (ey - cy) <= hitR * hitR) {
              this.damageEnemy(er, this.tmpB.m, this.tmpB.e, this.anchors.sourceWeaponIdx[a]!);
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
          for (let er = 0; er < eMax; er++) {
            if (this.enemies.pool.alive[er] === 0) continue;
            if (Math.hypot(this.enemies.x[er]! - ax, this.enemies.y[er]! - ay) <= burstR + this.enemies.radius[er]!) {
              this.damageEnemy(er, this.tmpB.m, this.tmpB.e, this.anchors.sourceWeaponIdx[a]!);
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
  private aeCount = 0;
  private aeMinY = 1e9;
  private aeMaxY = -1e9;

  private rebuildActiveEnemyCache(): void {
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
      } else {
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

      // Trait: kamikaze_burst proximity detonation
      if (traits?.includes('kamikaze_burst') && this.enemies.isElite[r] === 0) {
        const dPlayer = Math.hypot(this.enemies.x[r]! - this.playerX, this.enemies.y[r]! - this.playerY);
        if (dPlayer <= 68) {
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
          if (isSniper && tele > 0 && nextCd <= tele && nextCd > 0) {
            if (cd > tele) {
              // Lock aim angle at start of telegraph so player has a fair window to dodge or Shift-Graze!
              this.enemies.p3[r] = Math.atan2(this.playerY - this.enemies.y[r]!, this.playerX - this.enemies.x[r]!);
            }
            const lockAng = this.enemies.p3[r]!;
            const sx = this.enemies.x[r]!;
            const sy = this.enemies.y[r]!;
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
        } else {
          // Generous bullet headroom during Boss/Elite encounters so wide geometric curtains shine!
          const hostileCap = (this.activeBossRow >= 0 || this.activeEliteCount > 0) ? 1450 : 750;
          if (this.enemyBullets.pool.count < hostileCap) {
            this.fireEnemyAttack(r, cdef);
          }
          const phaseIdx = this.enemies.bossPhase[r]!;
          const tempoMul = this.enemies.isBoss[r] !== 0
            ? (1 - phaseIdx * 0.10)
            : (this.enemies.isElite[r] !== 0 ? (1 - phaseIdx * 0.22) : 1);
          this.enemies.fireCd[r] = Math.max(10, Math.round(cdef.def.attack.intervalTicks * tempoMul));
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
          if (spd < 40) spd = 380;
          spd *= act.speedMul;
          let ang = table.angle[r]!;
          if (act.reAim === 'nearest_enemy' && isPlayer) {
            const target = this.findNearestEnemy(table.x[r]!, table.y[r]!, 1200);
            if (target) ang = Math.atan2(target.y - table.y[r]!, target.x - table.x[r]!);
          } else if (act.reAim === 'player' && isPlayer) {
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
                const eMax = this.enemies.pool.maxRow;
                for (let er = 0; er < eMax; er++) {
                  if (this.enemies.pool.alive[er] === 0) continue;
                  if (Math.hypot(this.enemies.x[er]! - ax, this.enemies.y[er]! - ay) <= ampR + this.enemies.radius[er]!) {
                    this.damageEnemy(er, this.tmpB.m, this.tmpB.e, table.sourceWeaponIdx[r]!);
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

    // ---- GRAND 4-PHASE MULTI-LAYER BOSS RITUAL PATTERNS (3x–4x denser than 3 Elites, strictly Red/Orange danger palette!) ----
    if (isBoss && cdef.def.traits?.includes('boss_rituals')) {
      const ringEm = this.catalog.emitters[this.catalog.emitterById.get('emit.ring_wave') ?? 0]!;
      const wingEm = this.catalog.emitters[this.catalog.emitterById.get('emit.wing_mirror') ?? 0]!;
      const roseEm = this.catalog.emitters[this.catalog.emitterById.get('emit.rose_petal') ?? 0]!;
      const starEm = this.catalog.emitters[this.catalog.emitterById.get('emit.star_polygon') ?? 0]!;
      const spiralEm = this.catalog.emitters[this.catalog.emitterById.get('emit.multi_spiral') ?? 0]!;
      const isGrand100 =
        cdef.def.id === 'enemy.boss_eclipse_sovereign' ||
        cdef.def.id === 'enemy.boss_astral_chronarch' ||
        cdef.def.id === 'enemy.boss_abyssal_nexus';

      // Flanking Twin Spell-Card Side Anchors for 100-Floor Boss (and Phase 2/3 of 50-Floor Boss)!
      const sideOffset = isGrand100 ? 155 : 130;
      const sideY = ey + 28 + Math.sin(this.tick * 0.05) * 18;
      const emitSideCurtain = (bulletIdx: number, count: number, spd: number) => {
        for (const s of [-1, 1] as const) {
          const sx = Math.max(40, Math.min(ARENA_WIDTH - 40, ex + s * sideOffset));
          const sAim = Math.atan2(this.playerY - sideY, this.playerX - sx);
          wingEm({
            baseAngle: sAim, count, speed: spd, spreadRad: 1.4,
            tick: this.tick, volleyIndex: volley, param0: 0, param1: 0,
            emit: (ox, oy, ang, sp) => { this.spawnEnemyBullet(bulletIdx, sx + ox, sideY + oy, ang, sp, true); },
          });
        }
      };

      if (phase === 0) {
        // Phase 0 (Spell Card I): Continuous 4-arm crimson spiral stream + every 3rd beat double concentric 28-bullet Safe-Gap Rings + Twin Orange Fans!
        spiralEm({
          baseAngle: aim, count: isGrand100 ? 6 : 4, speed: atk.speed * 0.92, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0.19, param1: isGrand100 ? 1 : 0,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true); },
        });
        if (volley % 3 === 0) {
          ringEm({
            baseAngle: aim, count: isGrand100 ? 32 : 28, speed: atk.speed * 1.08, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: Math.PI * 0.25, param1: 0.20,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(sqIdx, ex + ox, ey + oy, ang, spd, true); },
          });
          ringEm({
            baseAngle: aim + 0.12, count: isGrand100 ? 28 : 24, speed: atk.speed * 0.80, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: Math.PI * 0.25, param1: -0.20,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true); },
          });
        }
        if (isGrand100 && volley % 2 === 1) {
          emitSideCurtain(sqIdx, 6, atk.speed * 1.05);
        }
      } else if (phase === 1) {
        // Phase 1 (Spell Card II): Sweeping Orange Wing Curtains every beat + Full-Arena 5-Petal Crimson Rose Blooms + Dual Sniper Lances!
        wingEm({
          baseAngle: aim, count: isGrand100 ? 12 : 10, speed: atk.speed * 1.12, spreadRad: 1.75,
          tick: this.tick, volleyIndex: volley, param0: 0, param1: 0,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(sqIdx, ex + ox, ey + oy, ang, spd, true); },
        });
        if (volley % 3 === 0) {
          roseEm({
            baseAngle: aim, count: isGrand100 ? 36 : 30, speed: atk.speed * 0.95, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: 5, param1: 0.36,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true); },
          });
        }
        if (volley % 4 === 0) {
          const lockAng = this.enemies.p3[eRow]! || aim;
          this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng - 0.16, 460, true);
          this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng + 0.16, 460, true);
          if (isGrand100) this.spawnEnemyBullet(lanceIdx, ex, ey, lockAng, 490, true);
        }
        if (volley % 2 === 0) {
          emitSideCurtain(redIdx, isGrand100 ? 6 : 4, atk.speed * 0.92);
        }
      } else if (phase === 2) {
        // Phase 2 (Spell Card III): Dense 6-Arm Counter-Rotating Crimson/Orange Spiral + 36-Bullet Red Star Polygon Waves!
        spiralEm({
          baseAngle: aim, count: isGrand100 ? 7 : 6, speed: atk.speed * 0.95, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0.22, param1: 1,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(volley % 2 === 0 ? redIdx : sqIdx, ex + ox, ey + oy, ang, spd, true); },
        });
        if (volley % 3 === 0) {
          starEm({
            baseAngle: aim, count: isGrand100 ? 40 : 34, speed: atk.speed * 1.02, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: 5, param1: 0.45,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true); },
          });
        }
        if (volley % 2 === 1) {
          emitSideCurtain(sqIdx, isGrand100 ? 8 : 6, atk.speed * 1.0);
        }
      } else {
        // Phase 3 (Final Ritual IV): GRAND FINALE — 8-Arm Dual Spiral + Concentric Safe-Gap Rings + Twin Side Anchors + Tri-Lance!
        spiralEm({
          baseAngle: aim, count: isGrand100 ? 9 : 8, speed: atk.speed * 0.94, spreadRad: Math.PI * 2,
          tick: this.tick, volleyIndex: volley, param0: 0.18, param1: 1,
          emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(redIdx, ex + ox, ey + oy, ang, spd, true); },
        });
        if (volley % 3 === 0) {
          ringEm({
            baseAngle: aim, count: isGrand100 ? 36 : 30, speed: atk.speed * 0.84, spreadRad: Math.PI * 2,
            tick: this.tick, volleyIndex: volley, param0: Math.PI * 0.24, param1: 0.17,
            emit: (ox, oy, ang, spd) => { this.spawnEnemyBullet(sqIdx, ex + ox, ey + oy, ang, spd, true); },
          });
        }
        if (volley % 2 === 0) {
          emitSideCurtain(redIdx, isGrand100 ? 8 : 6, atk.speed * 0.98);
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
    // 1. Player Bullets vs Enemies (compact active-enemy cache + vertical AABB early reject — Zero-GC!)
    const pbMax = this.playerBullets.pool.maxRow;
    this.rebuildActiveEnemyCache();
    const aeCount = this.aeCount;
    const minEY = this.aeMinY;
    const maxEY = this.aeMaxY;

    if (aeCount > 0) {
      for (let b = 0; b < pbMax; b++) {
        if (this.playerBullets.pool.alive[b] === 0) continue;
        const bx = this.playerBullets.x[b]!;
        const by = this.playerBullets.y[b]!;
        const br = this.playerBullets.radius[b]!;

        // Optional enemy bullet cancellation (special bullets)
        if ((this.playerBullets.flags[b]! & BFLAG_CANCEL_HOSTILE) !== 0) {
          this.clearHostileBullets(bx, by, br + 12);
        }

        if (by + br < minEY || by - br > maxEY) continue;
        const lastHit = this.playerBullets.lastHitHandle[b]!;

        for (let ai = 0; ai < aeCount; ai++) {
          const e = this.aeRow[ai]!;
          if (this.enemies.pool.alive[e] === 0) continue;
          const eHandle = this.aeHandle[ai]!;
          if (eHandle === lastHit) continue;
          const dx = this.aeX[ai]! - bx;
          const dy = this.aeY[ai]! - by;

          // Physical Orbiting Satellite Shield Spheres (orbit_guard): intercept non-piercing direct bullets!
          const satMask = this.enemies.satMask[e]!;
          if (satMask !== 0 && this.playerBullets.pierceLeft[b] === 0) {
            const satOrbitR = this.aeR[ai]! + 28;
            if (dx * dx + dy * dy <= (satOrbitR + br + 14) * (satOrbitR + br + 14)) {
              const baseAng = this.tick * FIXED_DT * 3.1 + e * 0.9;
              let blockedBySat = false;
              for (let s = 0; s < 3; s++) {
                if ((satMask & (1 << s)) === 0) continue;
                const sAng = baseAng + (s * Math.PI * 2) / 3;
                const sx = this.aeX[ai]! + Math.cos(sAng) * satOrbitR;
                const sy = this.aeY[ai]! + Math.sin(sAng) * satOrbitR;
                const sHit = br + 11;
                if ((sx - bx) * (sx - bx) + (sy - by) * (sy - by) <= sHit * sHit) {
                  blockedBySat = true;
                  const rem = Math.max(0, this.enemies.satDurability[e]! - 1);
                  this.enemies.satDurability[e] = rem;
                  this.cues.push({ kind: 'vfx.spark_burst', x: sx, y: sy, radius: 14, color: 0x60a5fa, intensity: 0.7, priority: 2 });
                  // Every 4 intercepts shatters the struck satellite sphere!
                  if (rem % 4 === 0) {
                    this.enemies.satMask[e] = satMask & ~(1 << s);
                    this.cues.push({ kind: 'vfx.ring_burst', x: sx, y: sy, radius: 34, color: 0x38bdf8, intensity: 0.85, priority: 1 });
                  }
                  this.playerBullets.pool.freeRow(b);
                  break;
                }
              }
              if (blockedBySat) break;
            }
          }

          const hitR = br + this.aeR[ai]!;
          if (dx * dx + dy * dy <= hitR * hitR) {
            // Trait: front_shield (Phalanx reduces frontal bullet damage from below by 55%!)
            let dmgMul = 1.0;
            const eDef = this.catalog.enemies[this.enemies.defId[e]!]!.def;
            if (eDef.traits?.includes('front_shield') && by > this.aeY[ai]! + 4 && this.enemies.shieldM[e]! > 0) {
              dmgMul = 0.45;
            }
            const killed = this.damageEnemy(
              e,
              this.playerBullets.dmgM[b]! * dmgMul,
              this.playerBullets.dmgE[b]!,
              this.playerBullets.sourceWeaponIdx[b]!,
            );
            this.playerBullets.lastHitHandle[b] = eHandle;

            const recipe = this.catalog.bullets[this.playerBullets.recipeId[b]!]!;
            const vis = this.catalog.visuals[recipe.visualIndex]!;
            if (vis.hitCue && (b & 1) === 0) {
              this.cues.push({
                kind: vis.hitCue,
                x: bx,
                y: by,
                radius: 16,
                color: this.playerBullets.colorHex[b]!,
                intensity: 0.7,
                priority: 2,
              });
            }

            if (recipe.def.payloads) {
              this.triggerBulletPayloads(b, 'onHit', bx, by, e);
              if (killed) this.triggerBulletPayloads(b, 'onKill', bx, by, e);
            }

            // Synergy: 「樱雪星河」 — Sakura petals refract rainbow stars on hit!
            if (this.hasSynergy('sakura_star_river') && recipe.def.id.includes('sakura') && this.playerBullets.subDepth[b]! === 0) {
              const starIdx = this.catalog.bulletById.get('bullet.rainbow_star') ?? -1;
              if (starIdx >= 0) {
                const ang = this.playerBullets.angle[b]! + this.rng.stream('syn').range(-0.6, 0.6);
                this.spawnPlayerBullet(starIdx, bx, by, ang, 520, this.playerBullets.dmgM[b]! * 0.5, this.playerBullets.dmgE[b]!, this.playerBullets.sourceWeaponIdx[b]!, 0.35, 1, 0, 0);
              }
            }

            const pierce = this.playerBullets.pierceLeft[b]!;
            if (pierce > 0) {
              this.playerBullets.pierceLeft[b] = pierce - 1;
            } else {
              this.playerBullets.pool.freeRow(b);
              break;
            }
          }
        }
      }
    }

    // 2. Hostile Bullets vs Player Hitbox & Precision Graze Ring!
    const ebMax = this.enemyBullets.pool.maxRow;
    const grazeR2 = this.playerGrazeRadius * this.playerGrazeRadius;
    for (let b = 0; b < ebMax; b++) {
      if (this.enemyBullets.pool.alive[b] === 0) continue;
      const dx = this.enemyBullets.x[b]! - this.playerX;
      const dy = this.enemyBullets.y[b]! - this.playerY;
      const d2 = dx * dx + dy * dy;

      // Graze check!
      if ((this.enemyBullets.flags[b]! & BFLAG_GRAZED) === 0 && d2 <= grazeR2) {
        this.enemyBullets.flags[b] = this.enemyBullets.flags[b]! | BFLAG_GRAZED;
        this.grazeCount++;
        if (this.grazeCount > this.maxGrazeCount) this.maxGrazeCount = this.grazeCount;
        this.grazeDecayTimer = 150;
        const gMul = this.evolution.getGrazeOverdriveMultiplier();
        const maxGraze = 2.5 + this.evolution.buffs.grazeOverdriveStacks * 0.35;
        this.grazeMult = Math.min(maxGraze, this.grazeMult + 0.045 * gMul);
        this.overdriveEnergy = Math.min(100, this.overdriveEnergy + 2.6 * gMul); // 4x faster Overdrive charge!
        this.cues.push({
          kind: 'vfx.brush_spark',
          x: (this.playerX + this.enemyBullets.x[b]!) * 0.5,
          y: (this.playerY + this.enemyBullets.y[b]!) * 0.5,
          radius: 14,
          color: 0xffffff,
          intensity: 0.9,
          priority: 1,
        });
        this.cues.push({
          kind: 'sfx.brush',
          x: this.playerX,
          y: this.playerY,
          radius: 0,
          color: 0xffffff,
          intensity: 0.85,
          priority: 1,
          pitchScale: 0.95 + Math.min(0.45, (this.grazeMult - 1) * 0.25),
        });
      }

      // Hitbox collision check
      const hitR = this.playerHitboxRadius + this.enemyBullets.radius[b]! * 0.72;
      if (d2 <= hitR * hitR) {
        this.enemyBullets.pool.freeRow(b);
        this.damagePlayer(18);
      }
    }
  }

  private triggerBulletPayloads(bRow: number, trigger: 'onHit' | 'onKill' | 'onExpire', x: number, y: number, hitEnemyRow = -1): void {
    const recipe = this.catalog.bullets[this.playerBullets.recipeId[bRow]!]!;
    if (!recipe.def.payloads) return;
    for (const p of recipe.def.payloads) {
      if (p.trigger !== trigger) continue;
      if (p.kind === 'aoe_blast' || p.kind === 'chain_blast_on_kill') {
        const rad = p.radius ?? 75;
        bigMulScalar(this.playerBullets.dmgM[bRow]!, this.playerBullets.dmgE[bRow]!, p.damageMul ?? 0.65, this.tmpB);
        const eMax = this.enemies.pool.maxRow;
        for (let er = 0; er < eMax; er++) {
          if (this.enemies.pool.alive[er] === 0) continue;
          if (Math.hypot(this.enemies.x[er]! - x, this.enemies.y[er]! - y) <= rad + this.enemies.radius[er]!) {
            this.damageEnemy(er, this.tmpB.m, this.tmpB.e, this.playerBullets.sourceWeaponIdx[bRow]!);
          }
        }
        this.cues.push({
          kind: 'vfx.ring_burst',
          x,
          y,
          radius: rad,
          color: this.playerBullets.colorHex[bRow]!,
          intensity: 0.85,
          priority: 1,
        });
        // Synergy: 「坍缩引力井」 — AoE blast spawns a mini persistent gravity well!
        if (p.kind === 'aoe_blast' && this.hasSynergy('collapse_well') && this.collapseWellCooldown <= 0) {
          this.collapseWellCooldown = 48;
          this.spawnAnchor(
            ANCHOR_SINGULARITY,
            x,
            y,
            95,
            105,
            14,
            0xf43f5e,
            this.playerBullets.dmgM[bRow]! * 0.45,
            this.playerBullets.dmgE[bRow]!,
            this.playerBullets.sourceWeaponIdx[bRow]!,
            165,
            3.5,
            0,
          );
        }
      } else if (p.kind === 'slow_field') {
        const rad = p.radius ?? 155;
        const r2 = rad * rad;
        const eMax = this.enemies.pool.maxRow;
        for (let er = 0; er < eMax; er++) {
          if (this.enemies.pool.alive[er] === 0 || this.enemies.isBoss[er] !== 0) continue;
          const dx = this.enemies.x[er]! - x;
          const dy = this.enemies.y[er]! - y;
          if (dx * dx + dy * dy <= r2) {
            this.enemies.vx[er] = this.enemies.vx[er]! * 0.45;
            this.enemies.vy[er] = this.enemies.vy[er]! * 0.45;
          }
        }
        const ebMax = this.enemyBullets.pool.maxRow;
        for (let eb = 0; eb < ebMax; eb++) {
          if (this.enemyBullets.pool.alive[eb] === 0) continue;
          if ((this.enemyBullets.flags[eb]! & BFLAG_BOSS_BULLET) !== 0 && this.enemyBullets.age[eb]! < 45) continue;
          const dx = this.enemyBullets.x[eb]! - x;
          const dy = this.enemyBullets.y[eb]! - y;
          if (dx * dx + dy * dy <= r2) {
            this.enemyBullets.vx[eb] = this.enemyBullets.vx[eb]! * 0.58;
            this.enemyBullets.vy[eb] = this.enemyBullets.vy[eb]! * 0.58;
          }
        }
        this.spawnBeamRow(BEAM_PULSE_RING, x, y, x, y, 6, rad, 0xfef08a, 0xc084fc, 0, 14, 18, this.rng.stream('vfx').nextU32(), 0, 0, 1);
      } else if (p.kind === 'resonance_mark') {
        const threshold = p.stackThreshold ?? 4;
        const rad = p.radius ?? 140;
        if (trigger === 'onHit' && hitEnemyRow >= 0 && this.enemies.pool.alive[hitEnemyRow] === 1) {
          const nextStacks = this.enemies.resonanceStacks[hitEnemyRow]! + 1;
          if (nextStacks >= threshold) {
            this.enemies.resonanceStacks[hitEnemyRow] = 0;
            bigMulScalar(this.playerBullets.dmgM[bRow]!, this.playerBullets.dmgE[bRow]!, p.damageMul ?? 2.6, this.tmpB);
            const eMax = this.enemies.pool.maxRow;
            for (let er = 0; er < eMax; er++) {
              if (this.enemies.pool.alive[er] === 0) continue;
              if (Math.hypot(this.enemies.x[er]! - x, this.enemies.y[er]! - y) <= rad + this.enemies.radius[er]!) {
                this.damageEnemy(er, this.tmpB.m, this.tmpB.e, this.playerBullets.sourceWeaponIdx[bRow]!);
              }
            }
            this.spawnBeamRow(BEAM_PULSE_RING, x, y, x, y, 6, rad, 0xe0e7ff, 0x818cf8, 0, 10, 14, this.rng.stream('vfx').nextU32(), 0, 0, 1);
            this.cues.push({ kind: 'vfx.ring_burst', x, y, radius: rad, color: 0x818cf8, intensity: 0.9, priority: 1 });
            this.cues.push({ kind: 'sfx.resonance_ping', x, y, radius: 0, color: 0x818cf8, intensity: 0.85, priority: 1, pitchScale: 1.2 });
            this.cues.push({ kind: 'vfx.float_text', x, y: y - 18, radius: 0, color: 0xc7d2fe, intensity: 1.0, priority: 1, label: `音爆 ${formatBigNum(this.tmpB.m, this.tmpB.e)}` });
          } else {
            this.enemies.resonanceStacks[hitEnemyRow] = nextStacks;
          }
        } else if (trigger === 'onKill' && p.chainOnKill) {
          // Finale Aftershock: spread sonic shockwave & +2 stacks to surrounding enemies!
          const chainR = rad * 1.25;
          bigMulScalar(this.playerBullets.dmgM[bRow]!, this.playerBullets.dmgE[bRow]!, (p.damageMul ?? 2.2) * 0.75, this.tmpB);
          const eMax = this.enemies.pool.maxRow;
          for (let er = 0; er < eMax; er++) {
            if (this.enemies.pool.alive[er] === 0) continue;
            if (Math.hypot(this.enemies.x[er]! - x, this.enemies.y[er]! - y) <= chainR + this.enemies.radius[er]!) {
              this.enemies.resonanceStacks[er] = Math.min(threshold, this.enemies.resonanceStacks[er]! + 2);
              this.damageEnemy(er, this.tmpB.m, this.tmpB.e, this.playerBullets.sourceWeaponIdx[bRow]!);
            }
          }
          this.spawnBeamRow(BEAM_PULSE_RING, x, y, x, y, 7, chainR, 0xc7d2fe, 0x6366f1, 0, 12, 16, this.rng.stream('vfx').nextU32(), 0, 0, 1);
        }
      } else if (p.kind === 'sub_emit' && this.playerBullets.subDepth[bRow]! < (p.maxDepth ?? 1)) {
        const eIdx = p.subEmitId ? (this.catalog.emitterById.get(p.subEmitId) ?? -1) : -1;
        const bIdx = p.subBulletId ? (this.catalog.bulletById.get(p.subBulletId) ?? -1) : -1;
        if (eIdx >= 0 && bIdx >= 0) {
          const em = this.catalog.emitters[eIdx]!;
          const wIdx = this.playerBullets.sourceWeaponIdx[bRow]!;
          const nextDepth = this.playerBullets.subDepth[bRow]! + 1;
          bigMulScalar(this.playerBullets.dmgM[bRow]!, this.playerBullets.dmgE[bRow]!, p.damageMul ?? 0.5, this.tmpB);
          em({
            baseAngle: this.playerBullets.angle[bRow]!,
            count: p.subCount ?? 6,
            speed: p.subSpeed ?? 420,
            spreadRad: Math.PI * 2,
            tick: this.tick,
            volleyIndex: bRow,
            param0: 5,
            param1: 0.3,
            emit: (ox, oy, ang, spd, hue = 0, sp0 = 0, sp1 = 0) => {
              this.spawnPlayerBullet(bIdx, x + ox, y + oy, ang, spd, this.tmpB.m, this.tmpB.e, wIdx, hue, nextDepth, sp0, sp1);
            },
          });
        }
      }
    }
  }

  private damagePlayer(amount: number): void {
    if (this.invulnTicks > 0 || this.mode === 'sandbox') {
      // In sandbox, clear ONLY bullets touching the immediate player core (75px) so Boss patterns stay 100% visible!
      if (this.mode === 'sandbox') {
        this.invulnTicks = 20;
        this.clearHostileBullets(this.playerX, this.playerY, 75, true);
      }
      return;
    }

    this.invulnTicks = 48;
    this.shieldRegenDelay = 160;
    this.screenShake = Math.max(this.screenShake, 7);
    this.edgeFlashColor = 0xff4560;
    this.edgeFlashAlpha = 0.25;

    // Reactive Personal Bullet-Clear Pulse (220px safety bubble around player — preserves Boss spectacle above!)
    this.clearHostileBullets(this.playerX, this.playerY, 220, true);
    this.spawnBeamRow(BEAM_PULSE_RING, this.playerX, this.playerY, this.playerX, this.playerY, 8, 220, 0xffffff, 0x38bdf8, 0, 12, 16, this.rng.stream('vfx').nextU32(), 0, 0, 1);
    this.cues.push({ kind: 'sfx.shield_nova', x: this.playerX, y: this.playerY, radius: 220, color: 0x38bdf8, intensity: 1, priority: 0 });

    if (this.shield > 0) {
      this.shield = Math.max(0, this.shield - amount);
      return;
    }

    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      // Safe Retreat-and-Farm: NEVER Game Over! Keep all growth, step back 1 depth and clear!
      this.depth = Math.max(1, this.depth - 1);
      this.depthKills = 0;
      this.depthStayTicks = 0;
      this.momentumStreak = 0;
      this.hp = this.maxHp;
      this.shield = this.maxShield;
      this.enemies.pool.clear();
      this.enemyBullets.pool.clear();
      this.activeBossRow = -1;
      this.invulnTicks = 90;
    }
  }

  private computeNeedKills(): number {
    const reduction = Math.min(0.30, this.momentumStreak * 0.03);
    return Math.max(8, Math.round((18 + Math.floor(this.depth * 1.4)) * (1 - reduction)));
  }

  private stepProgressionAndAutoGrowth(): void {
    if (this.mode !== 'arcade') return;

    // Auto-pick evolution cleanly without pausing when autoEvolutionMode === 'auto' (essential for AFK!)
    if (this.autoEvolutionMode === 'auto' && this.evolution.credits > 0 && !this.evolution.pendingChoices) {
      if (this.openEvolutionModal(false, false)) {
        const choices: readonly import('./types').EvolutionChoiceCard[] = this.evolution.pendingChoices ?? [];
        let bestIdx = 0;
        let bestScore = -1;
        for (let i = 0; i < choices.length; i++) {
          const c = choices[i]!;
          let s = c.kind === 'branch_promote' ? 10 : 5;
          if (this.autoPlayPreset === 'afk_defense' && c.buffKey === 'shield') s += 6;
          if (this.autoPlayPreset === 'offense' && (c.buffKey === 'damage' || c.buffKey === 'fire_rate')) s += 4;
          if (this.autoPlayPreset === 'prism_tesla' && (c.buffKey === 'beam_split' || c.weaponId === 'weapon.prism_cannon' || c.weaponId === 'weapon.arc_cannon')) s += 6;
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
    }

    // Advance depth smoothly on non-gate depths (Elite Gate every 10, Boss Gate every 50/100)
    const needKills = this.computeNeedKills();
    const activeTempo = Math.max(1, this.grazeMult + (this.playerY < ARENA_HEIGHT * 0.66 ? 0.45 : 0));
    const minStay = Math.max(30, Math.round((180 - this.momentumStreak * 8) / activeTempo));
    const bossBlocking = this.depth % 50 === 0 && this.activeBossRow >= 0;
    const eliteBlocking = this.depth % 10 === 0 && this.depth % 50 !== 0 && this.activeEliteCount > 0;
    if (!bossBlocking && !eliteBlocking && this.depthKills >= needKills && this.depthStayTicks >= minStay) {
      this.depth++;
      if (this.depth > this.maxDepthReached) this.maxDepthReached = this.depth;
      this.depthKills = 0;
      this.depthStayTicks = 0;
      this.momentumStreak = Math.min(10, this.momentumStreak + 1);
      this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: 0x38bdf8, intensity: 0.7, priority: 1 });
    }

    // Automatic GP Growth (every 20 ticks, honoring player's chosen preset + manual target!)
    if (this.tick % 20 !== 0) return;

    // 1. If player chose a target weapon to unlock, save GP specifically for it!
    if (this.targetWeaponIdx >= 0) {
      const targetDef = this.catalog.weapons[this.targetWeaponIdx]!;
      const targetSt = this.weaponStates[this.targetWeaponIdx]!;
      if (!targetSt.owned) {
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

    // 2. If no manual target is locked, naturally unlock affordable new weapons by preset priority!
    let autoUnlockIdx = -1;
    let bestUnlockPriority = Infinity;
    for (let i = 0; i < this.weaponStates.length; i++) {
      const st = this.weaponStates[i]!;
      if (st.owned) continue;
      const wDef = this.catalog.weapons[i]!;
      bigFromNumber(wDef.unlockCost * 1.15, this.tmpA);
      if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0) {
        let pri = wDef.unlockCost;
        if (this.autoPlayPreset === 'prism_tesla' && (wDef.id === 'weapon.arc_cannon' || wDef.id === 'weapon.aegis_pulse')) pri *= 0.4;
        else if (this.autoPlayPreset === 'afk_defense' && (wDef.id === 'weapon.spirit_orbs' || wDef.id === 'weapon.aegis_pulse' || wDef.id === 'weapon.pale_singularity')) pri *= 0.35;
        else if (this.autoPlayPreset === 'offense' && (wDef.id === 'weapon.arc_cannon' || wDef.id === 'weapon.sakura_dance' || wDef.id === 'weapon.moon_boomerang')) pri *= 0.45;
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
      this.lastAutoPurchaseText = `自动解锁 · ${wDef.shortName}`;
      this.recomputeSynergies();
      this.cues.push({ kind: 'sfx.upgrade_chime', x: this.playerX, y: this.playerY, radius: 0, color: wDef.colorHex, intensity: 1.0, priority: 1 });
      return;
    }

    // 3. Auto-upgrade owned weapons weighted by autoPlayPreset!
    let bestIdx = -1;
    let bestScore = Infinity;
    let bestCostM = 9.9;
    let bestCostE = 999999;
    for (let i = 0; i < this.weaponStates.length; i++) {
      const st = this.weaponStates[i]!;
      if (!st.owned) continue;
      const wDef = this.catalog.weapons[i]!;
      bigPowBase(1.22, st.level - 1, this.tmpA);
      bigMulScalar(this.tmpA.m, this.tmpA.e, 18, this.tmpA);
      if (bigCompare(this.gp.m, this.gp.e, this.tmpA.m, this.tmpA.e) >= 0) {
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
          bestIdx = i;
          bestCostM = this.tmpA.m;
          bestCostE = this.tmpA.e;
        }
      }
    }
    if (bestIdx >= 0) {
      bigSub(this.gp.m, this.gp.e, bestCostM, bestCostE, this.gp);
      const upgraded = this.weaponStates[bestIdx]!;
      upgraded.level++;
      const wDef = this.catalog.weapons[bestIdx]!;
      this.lastAutoPurchaseText = `升级 ${wDef.shortName} → Lv.${upgraded.level}`;
      const shieldGain = this.autoPlayPreset === 'afk_defense' ? 12 : 6;
      this.maxShield += shieldGain;
      this.shield = Math.min(this.maxShield, this.shield + shieldGain);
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

    // Per-Tick Phase Damage Budget for Boss (>=60s across 4 phases) & Elite (>=10s across 2 phases):
    // Guarantees that high incremental DPS can NEVER 1-shot skip a Spell Card or Elite phase!
    let effDmgM = dmgM;
    let effDmgE = dmgE;
    if (isBoss || isElite) {
      // Boss: 4 phases of 0.25 HP, min 840 ticks (14.0s) active per phase + 90-105t invuln -> >= 61.5s total!
      // Elite: 2 phases of 0.50 HP, min 285 ticks (4.75s) active per phase + 60t invuln -> >= 11.0s total!
      const perTickFrac = isBoss ? (0.25 / 840) : (0.50 / 285);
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
    if (sourceWeaponIdx >= 0 && sourceWeaponIdx < this.weaponDmgM.length) {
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

    // ---- PHASE GATE CLAMPING & INVULNERABLE TRANSITIONS (Boss: 4 Phases @ 75/50/25%, Elite: 2 Phases @ 50%) ----
    const curPhase = this.enemies.bossPhase[row]!;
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
        this.spellBannerText = `秘阵宣言 · ${scNames?.[nextPhase] ?? `阶段 ${nextPhase + 1}/4`}`;
        this.spellBannerTicks = 140;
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
    this.totalKillsAllTime++;
    // Active grazing + aggressive close-quarters point-blank kills accelerate depth progress directly!
    const distToPlayer = Math.hypot(ex - this.playerX, ey - this.playerY);
    const pointBlankBonus = distToPlayer <= 380 ? 1.45 : 1.0;
    this.depthKills += this.grazeMult * pointBlankBonus;
    this.overdriveEnergy = Math.min(100, this.overdriveEnergy + (isBoss ? 45 : 1.1) * this.evolution.getGrazeOverdriveMultiplier());

    // Evolution Credit Sources: Boss (guaranteed 1), Elite (guaranteed 1), Normal kill (soft low chance)
    if (this.mode === 'arcade') {
      if (isBoss || isElite) {
        this.evolution.grantCredit(1);
      } else {
        this.evolution.onNormalKill(this.rng.stream('evo_drop'), this.momentumStreak);
      }
    }

    // Synchronized Exponential GP Reward (matched 1:1 with 1.16^d Enemy EHP slope!)
    bigPowBase(1.16, this.depth - 1, this.tmpB);
    const momentumGpMul = 1 + this.momentumStreak * 0.04;
    bigMulScalar(this.tmpB.m, this.tmpB.e, 12 * this.enemies.gpWeight[row]! * this.grazeMult * momentumGpMul * (distToPlayer <= 380 ? 1.25 : 1.0), this.tmpB);
    bigAdd(this.gp.m, this.gp.e, this.tmpB.m, this.tmpB.e, this.gp);

    this.xp += 6 * this.enemies.xpWeight[row]! * this.grazeMult;
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level++;
      this.xpNext = Math.round(this.xpNext * 1.26 + 15);
      this.maxHp += 8;
      this.hp = Math.min(this.maxHp, this.hp + 15);
      // Level Milestone Evolution Credit every 6 levels!
      if (this.mode === 'arcade' && this.level % 6 === 0) {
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
      // Permanent Grand Milestone Bonus! (+25% for 50-depth, +50% for 100-depth!)
      this.milestonesCleared.add(this.depth);
      this.milestoneBonusMult *= this.depth % 100 === 0 ? 1.5 : 1.25;
      this.spellBannerText = this.depth % 100 === 0 ? `${this.depth}层大里程碑达成！全火力 ×1.50` : `${this.depth}层里程碑突破！全火力 ×1.25`;
      this.spellBannerTicks = 160;
      this.depth++;
      if (this.depth > this.maxDepthReached) this.maxDepthReached = this.depth;
      this.depthKills = 0;
      this.depthStayTicks = 0;
      this.momentumStreak = Math.min(10, this.momentumStreak + 1);
    }

    this.enemies.pool.freeRow(row);
    return true;
  }

  private clearHostileBullets(cx: number, cy: number, radius: number, allowYoungBoss = true): number {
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
    return cleared;
  }

  private spawnPlayerBullet(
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
    const baseHex = compiled.def.colorOverride ?? vis.rimColor;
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

  private spawnEnemyBullet(recipeIdx: number, x: number, y: number, angle: number, speed: number, isBossBullet = false): number {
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
    this.enemyBullets.colorHex[row] = vis.rimColor;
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
      const mult = 195 * cdef.def.hpWeight * (elite ? 3.2 : 1.0);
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
    this.enemies.gpWeight[row] = cdef.def.gpWeight * (elite ? 4 : 1);
    this.enemies.xpWeight[row] = cdef.def.xpWeight * (elite ? 4 : 1);
    this.enemies.p0[row] = p0;
    this.enemies.p1[row] = p1;
    this.enemies.p2[row] = p2;
    this.enemies.p3[row] = 0;
    return row;
  }

  private spawnBeamRow(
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

  private spawnAnchor(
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
      this.activeSynergies[i] = ok;
    }
  }

  private hasSynergy(effectKind: import('./types').SynergyDef['effectKind']): boolean {
    for (let i = 0; i < this.catalog.synergies.length; i++) {
      if (this.activeSynergies[i] && this.catalog.synergies[i]!.effectKind === effectKind) return true;
    }
    return false;
  }

  // ---- Read-Only Presentation Snapshot Publishing ----

  publishSnapshot(out: RenderSnapshot): void {
    out.tick = this.tick;
    out.timeSec = this.tick * FIXED_DT;
    out.arenaWidth = ARENA_WIDTH;
    out.arenaHeight = ARENA_HEIGHT;
    out.paletteHue = (0.60 + Math.floor((this.depth - 1) / 50) * 0.14) % 1;
    out.tierLevel = Math.min(3, Math.floor(this.depth / 50));
    out.majorEncounterActive = this.activeBossRow >= 0;
    out.screenShake = this.screenShake;
    out.edgeFlashColor = this.edgeFlashColor;
    out.edgeFlashAlpha = this.edgeFlashAlpha;

    out.avatar.x = this.playerX;
    out.avatar.y = this.playerY;
    out.avatar.hitboxRadius = this.playerHitboxRadius;
    out.avatar.senseRadius = this.playerGrazeRadius;
    out.avatar.focusActive = this.playerFocus;
    out.avatar.invulnFrac = Math.min(1, this.invulnTicks / 48);
    out.avatar.shieldFrac = this.maxShield > 0 ? this.shield / this.maxShield : 0;
    out.avatar.hpFrac = this.maxHp > 0 ? this.hp / this.maxHp : 0;
    out.avatar.overdriveFrac = this.overdriveTicks > 0 ? this.overdriveTicks / 300 : this.overdriveEnergy / 100;
    out.avatar.overdriveActive = this.overdriveTicks > 0;
    out.avatar.angle = -Math.PI * 0.5 + this.playerTilt;
    out.avatar.tilt = this.playerTilt;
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

    if (this.overdriveTicks > 0) {
      pushSigil(this.playerX, this.playerY, 210, this.tick * 0.03, SHAPE_SIGIL, 0xffffff, 0xff70d9, 0.55, 1.0, this.tick * 0.05, 6);
    }
    if (this.activeBossRow >= 0 && this.enemies.pool.alive[this.activeBossRow]) {
      const bx = this.enemies.x[this.activeBossRow]!;
      const by = this.enemies.y[this.activeBossRow]!;
      pushSigil(bx, by, 185, -this.tick * 0.025, SHAPE_SIGIL, 0xffe4e6, 0xff2244, 0.50, 0.9, this.tick * 0.04, 5);
      // Visible flanking twin crimson spell-card anchors for the Boss!
      const bDefId = this.catalog.enemies[this.enemies.defId[this.activeBossRow]!]!.def.id;
      const isGrand =
        bDefId === 'enemy.boss_eclipse_sovereign' ||
        bDefId === 'enemy.boss_astral_chronarch' ||
        bDefId === 'enemy.boss_abyssal_nexus';
      const showSides = isGrand || this.enemies.bossPhase[this.activeBossRow]! >= 1;
      if (showSides) {
        const off = isGrand ? 155 : 130;
        const sy = by + 28 + Math.sin(this.tick * 0.05) * 18;
        pushSigil(Math.max(40, bx - off), sy, 52, this.tick * 0.07, SHAPE_SIGIL, 0xffedd5, 0xff3b30, 0.52, 0.9, this.tick * 0.08, 4);
        pushSigil(Math.min(ARENA_WIDTH - 40, bx + off), sy, 52, -this.tick * 0.07, SHAPE_SIGIL, 0xffedd5, 0xff3b30, 0.52, 0.9, this.tick * 0.08, 4);
      }
    }
    // Mechanical Enemy Ground Sigils & Phase-Transition Invulnerability Halos!
    for (let r = 0; r < this.enemies.pool.maxRow; r++) {
      if (this.enemies.pool.alive[r] === 0) continue;
      const ex = this.enemies.x[r]!;
      const ey = this.enemies.y[r]!;
      // Bright rotating gold-white Invulnerability Shield Sigil during Boss/Elite phase transitions!
      if (this.enemies.invulnTicks[r]! > 0) {
        const rad = this.enemies.radius[r]! * 1.95;
        pushSigil(ex, ey, rad, this.tick * 0.10, SHAPE_SIGIL, 0xfef08a, 0xfacc15, 0.78, 1.1, this.tick * 0.12, 6);
        pushSigil(ex, ey, rad * 1.12, -this.tick * 0.08, SHAPE_RING, 0xffffff, 0xf59e0b, 0.75, 1.0, 0, 0);
      }
      const traits = this.catalog.enemies[this.enemies.defId[r]!]!.def.traits;
      const affix = this.enemies.eliteAffix[r]!;
      if (traits?.includes('aura_haste') || affix === 1) {
        pushSigil(ex, ey, 195, this.tick * 0.015, SHAPE_SIGIL, 0xd9f99d, 0x84cc16, 0.30, 0.7, this.tick * 0.03, 6);
      }
      if (traits?.includes('portal_summon')) {
        pushSigil(ex, ey, 62, -this.tick * 0.05, SHAPE_SIGIL, 0xf3e8ff, 0xa855f7, 0.55, 1.0, this.tick * 0.06, 6);
      }
      if ((traits?.includes('blink_step') || affix === 4) && this.enemies.telegraphTicks[r]! > 0) {
        pushSigil(this.enemies.p0[r]!, this.enemies.p1[r]!, 36, this.tick * 0.12, SHAPE_RING, 0xf5d0fe, 0xd946ef, 0.65, 1.0, 0, 0);
      }
      if (traits?.includes('front_shield') && this.enemies.shieldM[r]! > 0) {
        pushSigil(ex, ey + 8, this.enemies.radius[r]! * 1.45, 0, SHAPE_RING, 0xbae6fd, 0x38bdf8, 0.55, 0.9, 0, 0);
      }
      if ((traits?.includes('reflect_cycle') || affix === 3) && (this.enemies.age[r]! % 240) >= 150) {
        pushSigil(ex, ey, this.enemies.radius[r]! * 1.5, this.tick * 0.08, SHAPE_RING, 0xffffff, 0xe2e8f0, 0.65, 1.0, 0, 0);
      }
      // Visible 3 physical orbiting satellite shield spheres for orbit_guard enemies!
      const satMask = this.enemies.satMask[r]!;
      if (satMask !== 0) {
        const satOrbitR = this.enemies.radius[r]! + 28;
        const baseAng = this.tick * FIXED_DT * 3.1 + r * 0.9;
        pushSigil(ex, ey, satOrbitR, baseAng, SHAPE_RING, 0xbae6fd, 0x38bdf8, 0.28, 0.7, 0, 0);
        for (let s = 0; s < 3; s++) {
          if ((satMask & (1 << s)) === 0) continue;
          const sAng = baseAng + (s * Math.PI * 2) / 3;
          pushSigil(ex + Math.cos(sAng) * satOrbitR, ey + Math.sin(sAng) * satOrbitR, 11, sAng, SHAPE_ORB, 0xffffff, 0x38bdf8, 0.95, 1.35, 0, 0);
        }
      }
    }
    for (let a = 0; a < this.anchors.pool.maxRow; a++) {
      if (this.anchors.pool.alive[a] === 0) continue;
      const kind = this.anchors.kind[a]!;
      const ax = this.anchors.x[a]!;
      const ay = this.anchors.y[a]!;
      const ar = this.anchors.radius[a]!;
      if (kind === ANCHOR_SINGULARITY) {
        // Real logical radius visible aura + glowing core!
        pushSigil(ax, ay, ar, this.tick * 0.04, SHAPE_SIGIL, 0xffffff, 0xbae6fd, 0.42, 0.85, this.tick * 0.07, 4);
        pushSigil(ax, ay, 24, -this.tick * 0.09, SHAPE_ORB, 0xffffff, 0x38bdf8, 0.95, 1.2, 0, 0);
      } else if (kind === ANCHOR_PRISM_CRYSTAL) {
        pushSigil(ax, ay, 42, this.tick * 0.05, SHAPE_RING, 0xffffff, 0xfff5b8, 0.45, 0.8, 0, 0);
        pushSigil(ax, ay, 18, this.tick * 0.08, SHAPE_DIAMOND, 0xffffff, 0xfef08a, 0.95, 1.3, 0, 0);
      } else if (kind === ANCHOR_TESLA_COIL) {
        pushSigil(ax, ay, 48, -this.tick * 0.06, SHAPE_SIGIL, 0xe0f2fe, 0x38bdf8, 0.45, 0.9, this.tick * 0.1, 3);
        pushSigil(ax, ay, 16, this.tick * 0.15, SHAPE_ORB, 0xffffff, 0x60a5fa, 0.95, 1.4, 0, 0);
      } else if (kind === ANCHOR_MAGIC_SIGIL) {
        pushSigil(ax, ay, ar, this.tick * 0.03, SHAPE_SIGIL, 0xffffff, this.anchors.colorHex[a]!, 0.45, 0.8, 0, 5);
      }
    }
    out.groundSigils.count = sg;

    // 2. Enemies (Units)
    let uc = 0;
    const uBuf = out.units.data;
    const eMax = this.enemies.pool.maxRow;
    for (let r = 0; r < eMax && uc < out.units.capacity; r++) {
      if (this.enemies.pool.alive[r] === 0) continue;
      const vis = this.catalog.visuals[this.enemies.visualId[r]!]!;
      const rad = this.enemies.radius[r]!;
      const hpFrac = bigRatio01(this.enemies.hpM[r]!, this.enemies.hpE[r]!, this.enemies.maxHpM[r]!, this.enemies.maxHpE[r]!);
      const shock = this.enemies.shockTicks[r]! > 0 ? 1 : 0;
      const o = uc * INSTANCE_STRIDE;
      uBuf[o] = this.enemies.x[r]!;
      uBuf[o + 1] = this.enemies.y[r]!;
      uBuf[o + 2] = rad * vis.scaleX;
      uBuf[o + 3] = rad * vis.scaleY;
      uBuf[o + 4] = this.enemies.angle[r]!;
      uBuf[o + 5] = vis.shape;
      uBuf[o + 6] = this.enemies.hitFlash[r]! > 0 ? 0x3b4861 : (shock ? 0x172554 : vis.coreColor);
      uBuf[o + 7] = shock ? 0x3b82f6 : (this.enemies.hitFlash[r]! > 0 ? 0xf59e0b : vis.rimColor);
      uBuf[o + 8] = 1.0;
      uBuf[o + 9] = vis.glow + (this.enemies.isElite[r]! ? 0.25 : 0) + (shock ? 0.22 : 0);
      uBuf[o + 10] = hpFrac;
      uBuf[o + 11] = this.enemies.isBoss[r]! ? 2 : (this.enemies.isElite[r]! ? 1 : 0);
      out.units.spriteIds[uc] = this.enemies.isBoss[r]! ? SPRITE_MAJOR_A : SPRITE_NONE;
      uc++;
    }
    out.units.count = uc;

    // 3. Beams / Prism Lasers / Fractal Arc Lightning / Shock Rings
    let bc = 0;
    const bBuf = out.beams.data;
    const bMax = this.beams.pool.maxRow;
    for (let r = 0; r < bMax && bc < out.beams.capacity; r++) {
      if (this.beams.pool.alive[r] === 0) continue;
      const age = this.beams.age[r]!;
      const warm = this.beams.warmupTicks[r]!;
      const act = this.beams.activeTicks[r]!;
      const fade = Math.max(1, this.beams.fadeTicks[r]!);
      let alpha = 1.0;
      let widthScale = 1.0;
      let warmupFrac = 0;
      if (age < warm) {
        warmupFrac = age / Math.max(1, warm);
        alpha = 0.45 + 0.55 * warmupFrac;
        widthScale = 0.45 + 0.55 * warmupFrac;
      } else if (age > warm + act) {
        const f = Math.min(1, (age - warm - act) / fade);
        alpha = (1 - f) * (1 - f);
        widthScale = 1 - f * 0.72;
      }
      const total = Math.max(1, warm + act + fade);
      const o = bc * BEAM_STRIDE;
      bBuf[o] = this.beams.kind[r]!;
      bBuf[o + 1] = this.beams.x1[r]!;
      bBuf[o + 2] = this.beams.y1[r]!;
      bBuf[o + 3] = this.beams.x2[r]!;
      bBuf[o + 4] = this.beams.y2[r]!;
      bBuf[o + 5] = this.beams.width[r]! * widthScale;
      bBuf[o + 6] = this.beams.radius[r]!;
      bBuf[o + 7] = this.beams.coreColor[r]!;
      bBuf[o + 8] = this.beams.rimColor[r]!;
      bBuf[o + 9] = alpha;
      bBuf[o + 10] = age / total;
      bBuf[o + 11] = this.beams.seed[r]!;
      bBuf[o + 12] = this.beams.depthTier[r]!;
      bBuf[o + 13] = warmupFrac;
      bBuf[o + 14] = this.beams.jitterAmp[r]!;
      bBuf[o + 15] = this.beams.flags[r]!;
      bc++;
    }
    // Also add singularity aura rings into beams layer if needed
    for (let a = 0; a < this.anchors.pool.maxRow && bc < out.beams.capacity; a++) {
      if (this.anchors.pool.alive[a] === 0 || this.anchors.kind[a] !== ANCHOR_SINGULARITY) continue;
      const o = bc * BEAM_STRIDE;
      bBuf[o] = BEAM_AURA_CIRCLE;
      bBuf[o + 1] = this.anchors.x[a]!;
      bBuf[o + 2] = this.anchors.y[a]!;
      bBuf[o + 3] = this.anchors.x[a]!;
      bBuf[o + 4] = this.anchors.y[a]!;
      bBuf[o + 5] = 2.8;
      bBuf[o + 6] = this.anchors.radius[a]!;
      bBuf[o + 7] = 0xffffff;
      bBuf[o + 8] = 0x7dd3fc;
      bBuf[o + 9] = 0.55;
      bBuf[o + 10] = this.anchors.age[a]! / Math.max(1, this.anchors.ttl[a]!);
      bBuf[o + 11] = a;
      bBuf[o + 12] = 0;
      bBuf[o + 13] = 0;
      bBuf[o + 14] = 0;
      bBuf[o + 15] = 0;
      bc++;
    }
    // 4. Allied Projectiles (Player Astral Danmaku!) + GPU Tapered Ribbon Trails!
    let ap = 0;
    let ribbonsPacked = 0;
    const apBuf = out.alliedProjectiles.data;
    const pbMax = this.playerBullets.pool.maxRow;
    for (let r = 0; r < pbMax && ap < out.alliedProjectiles.capacity; r++) {
      if (this.playerBullets.pool.alive[r] === 0) continue;
      const vis = this.catalog.visuals[this.playerBullets.visualId[r]!]!;
      const rad = this.playerBullets.radius[r]!;
      let rim = this.playerBullets.colorHex[r]!;
      if (vis.rainbowSpeed && vis.rainbowSpeed > 0) {
        rim = shiftHexHue(rim, this.playerBullets.age[r]! * FIXED_DT * vis.rainbowSpeed);
      }
      const bx = this.playerBullets.x[r]!;
      const by = this.playerBullets.y[r]!;
      const o = ap * INSTANCE_STRIDE;
      apBuf[o] = bx;
      apBuf[o + 1] = by;
      apBuf[o + 2] = rad * vis.scaleX;
      apBuf[o + 3] = rad * vis.scaleY;
      apBuf[o + 4] = this.playerBullets.angle[r]! + (vis.spinSpeed ? this.playerBullets.age[r]! * FIXED_DT * vis.spinSpeed : 0);
      apBuf[o + 5] = vis.shape;
      apBuf[o + 6] = vis.coreColor;
      apBuf[o + 7] = rim;
      apBuf[o + 8] = 1.0;
      apBuf[o + 9] = vis.glow;
      apBuf[o + 10] = this.playerBullets.age[r]! * FIXED_DT;
      apBuf[o + 11] = 0;
      ap++;

      // Pack smooth GPU curved ribbon trail into beams buffer (capped at 550 ribbons for 60 FPS headroom!)
      if (vis.trailLength && vis.trailLength > 0 && ribbonsPacked < 550 && bc < out.beams.capacity) {
        const vx = this.playerBullets.vx[r]!;
        const vy = this.playerBullets.vy[r]!;
        const spd = Math.hypot(vx, vy);
        if (spd > 65) {
          const tLen = Math.min(92, spd * vis.trailLength);
          const invSpd = tLen / spd;
          const bo = bc * BEAM_STRIDE;
          bBuf[bo] = BEAM_RIBBON;
          bBuf[bo + 1] = bx;
          bBuf[bo + 2] = by;
          bBuf[bo + 3] = bx - vx * invSpd;
          bBuf[bo + 4] = by - vy * invSpd;
          bBuf[bo + 5] = rad * (vis.trailWidth ?? 0.9);
          bBuf[bo + 6] = 0;
          bBuf[bo + 7] = vis.coreColor;
          bBuf[bo + 8] = rim;
          bBuf[bo + 9] = 0.72;
          bBuf[bo + 10] = 0;
          bBuf[bo + 11] = r;
          bBuf[bo + 12] = 0;
          bBuf[bo + 13] = 0;
          bBuf[bo + 14] = this.playerBullets.p0[r]!; // Curve factor for graceful arc ribbons!
          bBuf[bo + 15] = 0;
          bc++;
          ribbonsPacked++;
        }
      }
    }
    out.beams.count = bc;
    out.alliedProjectiles.count = ap;

    // 5. Hostile Projectiles (High-Contrast Opaque Core + Dark Outline — ALWAYS readable!)
    let hp = 0;
    const hpBuf = out.hostileProjectiles.data;
    const ebMax = this.enemyBullets.pool.maxRow;
    for (let r = 0; r < ebMax && hp < out.hostileProjectiles.capacity; r++) {
      if (this.enemyBullets.pool.alive[r] === 0) continue;
      const vis = this.catalog.visuals[this.enemyBullets.visualId[r]!]!;
      const rad = this.enemyBullets.radius[r]!;
      const o = hp * INSTANCE_STRIDE;
      hpBuf[o] = this.enemyBullets.x[r]!;
      hpBuf[o + 1] = this.enemyBullets.y[r]!;
      hpBuf[o + 2] = rad * vis.scaleX;
      hpBuf[o + 3] = rad * vis.scaleY;
      hpBuf[o + 4] = this.enemyBullets.angle[r]! + (vis.spinSpeed ? this.enemyBullets.age[r]! * FIXED_DT * vis.spinSpeed : 0);
      hpBuf[o + 5] = vis.shape;
      hpBuf[o + 6] = vis.coreColor;
      hpBuf[o + 7] = vis.rimColor;
      hpBuf[o + 8] = 1.0;
      hpBuf[o + 9] = vis.glow;
      hpBuf[o + 10] = this.enemyBullets.age[r]! * FIXED_DT;
      hpBuf[o + 11] = 1; // hostile flag -> dark contrast outline in shader!
      hp++;
    }
    out.hostileProjectiles.count = hp;

    // 6. Player Orbitals / Familiars (Yin-Yang Orbs + Star Kaleidoscope Satellites!)
    let oc = 0;
    const oBuf = out.orbitals.data;
    for (let i = 0; i < this.catalog.weapons.length; i++) {
      const st = this.weaponStates[i]!;
      if (!st.owned || !st.enabled) continue;
      const def = this.catalog.weapons[i]!;
      if (def.branches[0]?.attackKind === 'orbital_ring') {
        const cfg = this.resolveMergedOrbitalConfig(def.branches, st.branchMask);
        if (!cfg) continue;
        const visIdx = this.catalog.visualById.get(cfg.visualId) ?? 0;
        const vis = this.catalog.visuals[visIdx]!;
        const n = Math.min(cfg.maxOrbs, cfg.baseOrbs + Math.floor((st.level - 1) / 3));
        const rad = cfg.orbitRadius + Math.sin(this.tick * 0.045) * cfg.breatheAmp;
        const baseTheta = this.tick * FIXED_DT * cfg.orbitSpeed;
        for (let k = 0; k < n && oc < out.orbitals.capacity; k++) {
          const theta = baseTheta + (k / n) * Math.PI * 2;
          const o = oc * INSTANCE_STRIDE;
          oBuf[o] = this.playerX + Math.cos(theta) * rad;
          oBuf[o + 1] = this.playerY + Math.sin(theta) * rad;
          oBuf[o + 2] = 16 * vis.scaleX;
          oBuf[o + 3] = 16 * vis.scaleY;
          oBuf[o + 4] = -theta * 2;
          oBuf[o + 5] = vis.shape;
          oBuf[o + 6] = vis.coreColor;
          oBuf[o + 7] = vis.rimColor;
          oBuf[o + 8] = 0.96;
          oBuf[o + 9] = vis.glow;
          oBuf[o + 10] = this.tick * FIXED_DT;
          oBuf[o + 11] = 0;
          oc++;
        }
      }
    }
    out.orbitals.count = oc;

    // 7. Drain bounded cue events
    out.cues.length = 0;
    this.cues.drain(out.cues);
  }

  getHudTelemetry(): HudTelemetry {
    const weapons: HudWeaponState[] = this.catalog.weapons.map((def, i) => {
      const st = this.weaponStates[i]!;
      return {
        id: def.id,
        name: def.name,
        shortName: def.shortName,
        colorHex: def.colorHex,
        owned: st.owned,
        enabled: st.enabled,
        level: st.level,
        unlockCost: def.unlockCost,
        isTarget: this.targetWeaponIdx === i,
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

    const bossActive = this.activeBossRow >= 0 && this.enemies.pool.alive[this.activeBossRow] === 1;
    let bossName = '';
    let bossHpFrac = 0;
    let bossPhaseLabel = '';
    let bossPhaseIndex = 0;
    let bossInvulnerable = false;
    if (bossActive) {
      const r = this.activeBossRow;
      const bDef = this.catalog.enemies[this.enemies.defId[r]!]!.def;
      bossName = bDef.name;
      bossHpFrac = bigRatio01(this.enemies.hpM[r]!, this.enemies.hpE[r]!, this.enemies.maxHpM[r]!, this.enemies.maxHpE[r]!);
      bossPhaseIndex = this.enemies.bossPhase[r]!;
      bossInvulnerable = this.enemies.invulnTicks[r]! > 0;
      const phaseNames = bDef.phasePatternNames ?? ['秘阵 I', '秘阵 II', '秘阵 III', '终末秘阵 IV'];
      const baseLabel = phaseNames[bossPhaseIndex] ?? phaseNames[0]!;
      bossPhaseLabel = bossInvulnerable
        ? `✦ 无敌转阶段 (${bossPhaseIndex + 1}/4) · ${baseLabel}`
        : `阶段 ${bossPhaseIndex + 1}/4 · ${baseLabel}`;
    }

    const needKills = this.computeNeedKills();
    const nextMilestone = Math.ceil(this.depth / 50) * 50;

    // Compute next planned auto-purchase & target weapon saving progress
    let nextAutoPurchaseText = '自动均衡升级中';
    let targetSaveProgress01 = 0;
    if (this.targetWeaponIdx >= 0 && !this.weaponStates[this.targetWeaponIdx]!.owned) {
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

    return {
      tick: this.tick,
      mode: this.mode,
      paused: this.paused,
      depth: this.depth,
      nextMilestone,
      depthProgress01: Math.min(1, this.depthKills / Math.max(1, needKills)),
      directorPhase: this.director.phase,
      kills: this.totalKills,
      level: this.level,
      xpFrac: Math.min(1, this.xp / Math.max(1, this.xpNext)),
      hpFrac: this.maxHp > 0 ? this.hp / this.maxHp : 0,
      shieldFrac: this.maxShield > 0 ? this.shield / this.maxShield : 0,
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
      momentumStreak: this.momentumStreak,
      lastAutoPurchaseText: this.lastAutoPurchaseText,
      nextAutoPurchaseText,
      targetSaveProgress01,
      milestoneBonusMult: this.milestoneBonusMult,
      evolutionCredits: this.evolution.credits,
      maxEvolutionCredits: MAX_EVOLUTION_CREDITS,
      pendingEvolutionChoices: this.evolution.pendingChoices,
      buffs: this.evolution.getBuffSummary(),
      playerBulletCount: this.playerBullets.pool.count,
      enemyBulletCount: this.enemyBullets.pool.count,
      beamCount: this.beams.pool.count,
      enemyCount: this.enemies.pool.count,
      bossActive,
      bossName,
      bossHpFrac,
      bossPhaseLabel,
      bossPhaseIndex,
      bossTotalPhases: 4,
      bossInvulnerable,
      spellBannerText: this.spellBannerText,
      spellBannerAlpha: Math.min(1, this.spellBannerTicks / 30),
      weapons,
      synergies,
      weaponStats: this.catalog.weapons
        .map((w, i) => ({
          id: w.id,
          shortName: w.shortName,
          colorHex: w.colorHex,
          damageText: formatBigNum(this.weaponDmgM[i]!, this.weaponDmgE[i]!),
          shareFrac: this.totalDamage.m > 0
            ? bigRatio01(this.weaponDmgM[i]!, this.weaponDmgE[i]!, this.totalDamage.m, this.totalDamage.e)
            : 0,
        }))
        .sort((a, b) => b.shareFrac - a.shareFrac),
      career: {
        maxDepthReached: Math.max(this.maxDepthReached, this.depth),
        maxGrazeCount: Math.max(this.maxGrazeCount, this.grazeCount),
        totalKillsAllTime: Math.max(this.totalKillsAllTime, this.totalKills),
        milestonesCleared: Array.from(this.milestonesCleared).sort((a, b) => a - b),
      },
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
