import {
  bigCompare,
  bigFromNumber,
  bigMulScalar,
  bigPowBase,
  bigRatio01,
  formatBigNum,
  type BigNum,
} from '@danmaku/core';
import type { WaveDirector } from './director';
import { EvolutionManager, MAX_EVOLUTION_CREDITS } from './evolution';
import type { PickupTable } from './pickups';
import {
  calcPrestigeReward,
  computePrestigeModifiers,
  PRESTIGE_UNLOCK_DEPTH,
  type PrestigeState,
} from './prestige';
import {
  computeNeedKillsForWorld,
  computeSignatureCost,
  computeWeaponLevelCost,
  MAX_ASCENDED_WEAPONS,
} from './progression-save';
import type { CompiledCatalog } from './registries';
import type { BeamTable, BulletTable, EnemyTable } from './tables';
import { getActiveTouhouPhaseDef } from './touhou-director';
import {
  getTouhouStageScript,
  resolveTouhouEndingScript,
  resolveTouhouPreFightDialogue,
  TOUHOU_DIFFICULTIES,
  type TouhouRuntimeState,
} from './touhou-mode';
import type {
  AutoPlayPreset,
  BuffStrategy,
  CharacterCombatDef,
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
import type { WeaponRuntimeState } from './world';

export interface HudTelemetryHost {
  readonly catalog: CompiledCatalog;
  readonly playerBullets: BulletTable;
  readonly enemyBullets: BulletTable;
  readonly enemies: EnemyTable;
  readonly beams: BeamTable;
  readonly pickups: PickupTable;
  readonly director: WaveDirector;
  readonly evolution: EvolutionManager;
  readonly weaponStates: WeaponRuntimeState[];
  readonly weaponLastEffectiveCd: Float32Array;
  readonly weaponDmgM: Float64Array;
  readonly weaponDmgE: Int32Array;
  readonly activeSynergies: boolean[];
  readonly milestonesCleared: Set<number>;
  readonly tmpA: BigNum;
  readonly tick: number;
  readonly mode: GameMode;
  readonly labRuleSim: LabRuleSim;
  readonly paused: boolean;
  readonly playerCharacterId: string;
  readonly playerFocus: boolean;
  readonly signatureLevel: number;
  readonly signatureDmgM: number;
  readonly signatureDmgE: number;
  readonly lastSignatureCdTicks: number;
  readonly lastSignatureOverflowMul: number;
  readonly grazeCount: number;
  readonly grazeMult: number;
  readonly overdriveEnergy: number;
  readonly overdriveTicks: number;
  readonly autoOverdrive: boolean;
  readonly depth: number;
  readonly depthKills: number;
  readonly farmCurrentDepth: boolean;
  readonly hitWarnCount: number;
  readonly ceasefireTicks: number;
  readonly ceasefireTotalTicks: number;
  readonly purifyMagnetTicks: number;
  readonly prestige: PrestigeState;
  readonly touhou: TouhouRuntimeState;
  readonly runMilestonesCleared: number;
  readonly totalKills: number;
  readonly level: number;
  readonly xp: number;
  readonly xpNext: number;
  readonly gp: BigNum;
  readonly totalDamage: BigNum;
  readonly dpsEstimate: BigNum;
  readonly targetWeaponIdx: number;
  readonly autoPlayPreset: AutoPlayPreset;
  readonly autoEvolutionMode: EvolutionMode;
  readonly buffStrategy: BuffStrategy;
  readonly pendingAscendedChoices: readonly EvolutionChoiceCard[] | null;
  readonly momentumStreak: number;
  readonly lastAutoPurchaseText: string;
  readonly activeBossRow: number;
  readonly milestoneBonusMult: number;
  readonly spellBannerText: string;
  readonly spellBannerTicks: number;
  readonly maxDepthReached: number;
  readonly maxGrazeCount: number;
  readonly totalKillsAllTime: number;
  getActiveCharacter(): CharacterCombatDef;
  getSubWeaponCap(): number;
  getAscendedWeaponCap(): number;
  countEquippedBySlotClass(slotClass: 'sub' | 'ascended'): number;
  getWeaponLockReason(idx: number): string | undefined;
  isTouhouRulesActive(): boolean;
  hasImportantEvolutionPending(): boolean;
}

export function buildHudTelemetryForWorld(host: HudTelemetryHost): HudTelemetry {
  const ch = host.getActiveCharacter();
  const subWeaponCap = host.getSubWeaponCap();
  const subWeaponsEquipped = host.countEquippedBySlotClass('sub');
  const ascendedWeaponCap = host.getAscendedWeaponCap();
  const ascendedWeaponsEquipped = host.countEquippedBySlotClass('ascended');
  const nextAscendedBossDepth = ascendedWeaponCap < MAX_ASCENDED_WEAPONS ? (ascendedWeaponCap + 1) * 50 : 0;

  computeSignatureCost(host.signatureLevel, host.tmpA);
  const sigCostText = formatBigNum(host.tmpA.m, host.tmpA.e);
  const sigCanAfford = bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) >= 0;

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
    level: host.signatureLevel,
    upgradeCostText: sigCostText,
    canAffordUpgrade: sigCanAfford,
    effectiveCdSec: Math.round((host.lastSignatureCdTicks / 60) * 100) / 100,
    overflowDmgMul: Math.round(host.lastSignatureOverflowMul * 100) / 100,
    bombName: ch.touhou.bombName,
    summary: ch.summary,
  };

  const weapons: HudWeaponState[] = host.catalog.weapons.map((def, i) => {
    const st = host.weaponStates[i]!;
    if (st.owned) {
      computeWeaponLevelCost(st.level, host.tmpA);
    } else {
      bigFromNumber(def.unlockCost, host.tmpA);
    }
    const upCostText = formatBigNum(host.tmpA.m, host.tmpA.e);
    const canAfford = bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) >= 0;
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
      isTarget: host.targetWeaponIdx === i,
      effectiveCdSec: Math.round(((host.weaponLastEffectiveCd[i] ?? def.fireIntervalTicks) / 60) * 100) / 100,
      lockedReason: host.getWeaponLockReason(i),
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

  const synergies: HudSynergyState[] = host.catalog.synergies.map((syn, i) => ({
    id: syn.id,
    name: syn.name,
    description: syn.description,
    colorHex: syn.colorHex,
    active: host.activeSynergies[i]!,
    requirementLabel: syn.requiredWeaponIds
      .map((id) => host.catalog.weapons[host.catalog.weaponById.get(id) ?? 0]?.shortName ?? id)
      .join(' + '),
  }));

  const isTouhou = host.isTouhouRulesActive();
  const bossActive = host.activeBossRow >= 0 && host.enemies.pool.alive[host.activeBossRow] === 1;
  let bossName = '';
  let bossHpFrac = 0;
  let bossPhaseLabel = '';
  let bossPhaseIndex = 0;
  let bossTotalPhases = 4;
  let bossInvulnerable = false;
  if (bossActive) {
    const r = host.activeBossRow;
    bossHpFrac = bigRatio01(host.enemies.hpM[r]!, host.enemies.hpE[r]!, host.enemies.maxHpM[r]!, host.enemies.maxHpE[r]!);
    bossPhaseIndex = host.enemies.bossPhase[r]!;
    bossInvulnerable = host.enemies.invulnTicks[r]! > 0;
    if (isTouhou) {
      const stg = getTouhouStageScript(host.touhou.stageIndex);
      const ph = getActiveTouhouPhaseDef(host) ?? stg.phases[0]!;
      const isExtraMid = (host.touhou.stagePhase === 'midboss' && !host.touhou.practiceIsMidboss && Boolean(stg.midboss.extraPhases))
        || host.touhou.practiceIsMidboss;
      bossName = isExtraMid ? stg.midboss.displayName : stg.bossDisplayName;
      const totalPhases = isExtraMid ? (stg.midboss.extraPhases?.length ?? 1) : stg.phases.length;
      const phasePos = isExtraMid ? (host.touhou.practiceIsMidboss ? host.touhou.bossPhaseIndex : host.touhou.midbossPhaseIndex) : host.touhou.bossPhaseIndex;
      bossTotalPhases = totalPhases;
      const secLeft = Math.ceil(host.touhou.bossPhaseTimerTicks / 60);
      bossPhaseLabel = ph.isSpellCard
        ? `✦ ${ph.spellName} · ${secLeft}s`
        : `${ph.spellName} (${phasePos + 1}/${totalPhases}) · ${secLeft}s`;
    } else {
      const bDef = host.catalog.enemies[host.enemies.defId[r]!]!.def;
      const isHiddenInc =
        bDef.id === 'enemy.boss_hidden_sugar_bao' || bDef.id === 'enemy.boss_hidden_derp_dragon';
      bossName = (host.mode === 'arcade' && host.depth >= 250 && !isHiddenInc)
        ? `${host.depth}层大主宰 · 幻界星主`
        : bDef.name;
      const phaseNames = bDef.phasePatternNames ?? ['秘阵 I', '秘阵 II', '秘阵 III', '终末秘阵 IV'];
      const baseLabel = phaseNames[bossPhaseIndex] ?? phaseNames[0]!;
      bossPhaseLabel = bossInvulnerable
        ? `✦ 无敌转阶段 (${bossPhaseIndex + 1}/4) · ${baseLabel}`
        : `阶段 ${bossPhaseIndex + 1}/4 · ${baseLabel}`;
    }
  }

  const needKills = computeNeedKillsForWorld(host);
  const nextMilestone = Math.ceil(host.depth / 50) * 50;

  // Compute next planned auto-purchase & target weapon saving progress
  let nextAutoPurchaseText = host.autoPlayPreset === 'manual_hold' ? '攒钱手操中 · 点击 +1 手动升级' : '自动均衡升级中';
  let targetSaveProgress01 = 0;
  if (host.autoPlayPreset === 'manual_hold') {
    targetSaveProgress01 = 1;
  } else if (host.targetWeaponIdx >= 0 && !host.weaponStates[host.targetWeaponIdx]!.owned) {
    const td = host.catalog.weapons[host.targetWeaponIdx]!;
    bigFromNumber(td.unlockCost, host.tmpA);
    targetSaveProgress01 = bigRatio01(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e);
    nextAutoPurchaseText = `攒钱解锁 ${td.shortName} (${Math.round(targetSaveProgress01 * 100)}%)`;
  } else {
    let nextIdx = -1;
    let bestScore = Infinity;
    let nextCostText = '';
    for (let i = 0; i < host.weaponStates.length; i++) {
      const st = host.weaponStates[i]!;
      if (!st.owned) continue;
      const wDef = host.catalog.weapons[i]!;
      let weight = 1.0;
      if (host.autoPlayPreset === 'prism_tesla' && wDef.category === 'signature') weight = 0.55;
      else if (host.autoPlayPreset === 'offense' && wDef.baseDamage >= 24) weight = 0.72;
      else if (
        host.autoPlayPreset === 'afk_defense' &&
        (wDef.id === 'weapon.spirit_orbs' || wDef.id === 'weapon.pale_singularity' || wDef.id === 'weapon.aegis_pulse')
      ) weight = 0.55;
      const score = st.level * weight;
      if (score < bestScore) {
        bestScore = score;
        nextIdx = i;
        bigPowBase(1.22, st.level - 1, host.tmpA);
        bigMulScalar(host.tmpA.m, host.tmpA.e, 18, host.tmpA);
        nextCostText = formatBigNum(host.tmpA.m, host.tmpA.e);
        targetSaveProgress01 = bigRatio01(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e);
      }
    }
    if (nextIdx >= 0) {
      const nw = host.catalog.weapons[nextIdx]!;
      nextAutoPurchaseText = `下笔: ${nw.shortName} Lv.${host.weaponStates[nextIdx]!.level + 1} (${nextCostText}GP)`;
    }
  }

  const pMods = computePrestigeModifiers(host.prestige);
  const pendingShards = host.mode === 'arcade' ? calcPrestigeReward(host.depth, host.runMilestonesCleared) : 0;
  let touhouHud: TouhouHudState | null = null;
  if (isTouhou) {
    const th = host.touhou;
    const stg = getTouhouStageScript(th.stageIndex);
    const ph = getActiveTouhouPhaseDef(host) ?? stg.phases[0]!;
    const dlgLines = resolveTouhouPreFightDialogue(stg, host.playerCharacterId);
    const dlg = th.stagePhase === 'dialogue' ? dlgLines[th.dialogueLineIdx] : undefined;
    const isExtraMid = (th.stagePhase === 'midboss' && !th.practiceIsMidboss && Boolean(stg.midboss.extraPhases))
      || th.practiceIsMidboss;
    const activeCharId = isExtraMid ? stg.midboss.characterId : stg.bossCharacterId;
    const activeDisplayName = isExtraMid ? stg.midboss.displayName : stg.bossDisplayName;
    const fakeoutActive = bossActive && Boolean(ph.fakeoutAdultTicks && host.enemies.phaseElapsedTicks[host.activeBossRow]! < ph.fakeoutAdultTicks);
    const activeTier: 'q' | 'chibi' | 'adult' = fakeoutActive ? 'adult' : (isExtraMid ? stg.midboss.tier : stg.bossTier);
    const endingScript = th.stagePhase === 'victory'
      ? resolveTouhouEndingScript({
          isExtra: Boolean(stg.isExtra),
          continued: th.continued,
          difficulty: th.difficulty,
          playerCharacterId: host.playerCharacterId,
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
    tick: host.tick,
    mode: host.mode,
    labRuleSim: host.labRuleSim,
    paused: host.paused,
    playerCharacterId: ch.id,
    characterSignature,
    subWeaponCap,
    subWeaponsEquipped,
    ascendedWeaponCap,
    ascendedWeaponsEquipped,
    ascendedWeaponMax: MAX_ASCENDED_WEAPONS,
    nextAscendedBossDepth,
    depth: host.depth,
    nextMilestone,
    depthProgress01: Math.min(1, host.depthKills / Math.max(1, needKills)),
    farmCurrentDepth: host.farmCurrentDepth,
    directorPhase: host.director.phase,
    kills: host.totalKills,
    level: host.level,
    xpFrac: Math.min(1, host.xp / Math.max(1, host.xpNext)),
    hpFrac: 1,
    shieldFrac: 0,
    hitWarnCount: host.hitWarnCount,
    hitWarnMax: pMods.hitToleranceMax,
    ceasefireTicks: host.ceasefireTicks,
    ceasefireTotalTicks: host.ceasefireTotalTicks,
    debuffDamagePenaltyFrac: Math.min(0.6, host.hitWarnCount * 0.10),
    purifyMagnetTicks: host.purifyMagnetTicks,
    gpText: formatBigNum(host.gp.m, host.gp.e),
    dpsText: formatBigNum(host.dpsEstimate.m, host.dpsEstimate.e),
    grazeCount: host.grazeCount,
    grazeMult: host.grazeMult,
    overdriveFrac: host.overdriveTicks > 0 ? host.overdriveTicks / 300 : host.overdriveEnergy / 100,
    overdriveActive: host.overdriveTicks > 0,
    autoOverdrive: host.autoOverdrive,
    focusActive: host.playerFocus,
    autoPlayPreset: host.autoPlayPreset,
    autoEvolutionMode: host.autoEvolutionMode,
    buffStrategy: host.buffStrategy,
    hasImportantEvolution: host.hasImportantEvolutionPending(),
    momentumStreak: host.momentumStreak,
    lastAutoPurchaseText: host.lastAutoPurchaseText,
    nextAutoPurchaseText,
    targetSaveProgress01,
    milestoneBonusMult: host.milestoneBonusMult,
    evolutionCredits: host.evolution.credits,
    maxEvolutionCredits: MAX_EVOLUTION_CREDITS,
    pendingEvolutionChoices: host.evolution.pendingChoices,
    pendingAscendedChoices: host.pendingAscendedChoices,
    buffs: host.evolution.getBuffSummary(),
    playerBulletCount: host.playerBullets.pool.count,
    enemyBulletCount: host.enemyBullets.pool.count,
    beamCount: host.beams.pool.count,
    enemyCount: host.enemies.pool.count,
    pickupCount: host.pickups.pool.count,
    bossActive,
    bossName,
    bossHpFrac,
    bossPhaseLabel,
    bossPhaseIndex,
    bossTotalPhases,
    bossInvulnerable,
    spellBannerText: host.spellBannerText,
    spellBannerAlpha: Math.min(1, host.spellBannerTicks / 30),
    weapons,
    synergies,
    weaponStats: [
      ...(host.mode === 'arcade'
        ? [{
            id: `signature.${ch.id}`,
            shortName: `★${ch.incremental.signatureShortName}`,
            colorHex: ch.themeColor,
            damageText: formatBigNum(host.signatureDmgM, host.signatureDmgE),
            shareFrac: host.totalDamage.m > 0
              ? bigRatio01(host.signatureDmgM, host.signatureDmgE, host.totalDamage.m, host.totalDamage.e)
              : 0,
          }]
        : []),
      ...host.catalog.weapons.map((w, i) => ({
        id: w.id,
        shortName: w.shortName,
        colorHex: w.colorHex,
        damageText: formatBigNum(host.weaponDmgM[i]!, host.weaponDmgE[i]!),
        shareFrac: host.totalDamage.m > 0
          ? bigRatio01(host.weaponDmgM[i]!, host.weaponDmgE[i]!, host.totalDamage.m, host.totalDamage.e)
          : 0,
      })),
    ].sort((a, b) => b.shareFrac - a.shareFrac),
    career: {
      maxDepthReached: host.mode === 'sandbox' ? host.maxDepthReached : Math.max(host.maxDepthReached, host.depth),
      maxGrazeCount: host.mode === 'sandbox' ? host.maxGrazeCount : Math.max(host.maxGrazeCount, host.grazeCount),
      totalKillsAllTime: host.mode === 'sandbox' ? host.totalKillsAllTime : Math.max(host.totalKillsAllTime, host.totalKills),
      milestonesCleared: Array.from(host.milestonesCleared).sort((a, b) => a - b),
    },
    prestige: {
      shards: host.prestige.shards,
      totalShardsEarned: host.prestige.totalShardsEarned,
      rebirthCount: host.prestige.rebirthCount,
      pendingShards,
      canRebirth: host.mode === 'arcade' && host.depth >= PRESTIGE_UNLOCK_DEPTH && pendingShards > 0,
      upgrades: { ...host.prestige.upgrades },
    },
    touhou: touhouHud,
    totalDamageDealt: { m: host.totalDamage.m, e: host.totalDamage.e },
  };
}
