import {
  ARENA_HEIGHT,
  bigCompare,
  bigFromNumber,
  bigMulScalar,
  bigNormalize,
  bigPowBase,
  bigSub,
  BoundedRing,
  RngBank,
  type BigNum,
  type CueEvent,
} from '@danmaku/core';
import { EvolutionManager, MAX_EVOLUTION_CREDITS } from './evolution';
import {
  clonePrestigeState,
  computePrestigeModifiers,
  PRESTIGE_UPGRADE_DEFS,
  type PrestigeState,
  type PrestigeUpgradeKey,
} from './prestige';
import type { CompiledCatalog } from './registries';
import type {
  AutoPlayPreset,
  BuffStrategy,
  CharacterCombatDef,
  EvolutionChoiceCard,
  EvolutionMode,
  GameMode,
  GameSaveState,
} from './types';
import type { WeaponRuntimeState } from './world';

export const MAX_ASCENDED_WEAPONS = 4;

export interface ProgressionSaveHost {
  readonly catalog: CompiledCatalog;
  readonly rng: RngBank;
  readonly cues: BoundedRing<CueEvent>;
  readonly evolution: EvolutionManager;
  readonly weaponStates: WeaponRuntimeState[];
  readonly milestonesCleared: Set<number>;
  readonly tmpA: BigNum;
  tick: number;
  mode: GameMode;
  paused: boolean;
  playerCharacterId: string;
  playerX: number;
  playerY: number;
  invulnTicks: number;
  signatureLevel: number;
  runMilestonesCleared: number;
  depth: number;
  depthKills: number;
  depthStayTicks: number;
  farmCurrentDepth: boolean;
  hitWarnCount: number;
  ceasefireTicks: number;
  grazeCount: number;
  grazeMult: number;
  overdriveEnergy: number;
  autoOverdrive: boolean;
  prestige: PrestigeState;
  totalKills: number;
  level: number;
  xp: number;
  xpNext: number;
  gp: BigNum;
  targetWeaponIdx: number;
  autoPlayPreset: AutoPlayPreset;
  autoEvolutionMode: EvolutionMode;
  buffStrategy: BuffStrategy;
  lastImportantModalTick: number;
  pendingAscendedChoices: readonly EvolutionChoiceCard[] | null;
  momentumStreak: number;
  lastAutoPurchaseText: string;
  activeBossRow: number;
  activeEliteCount: number;
  milestoneBonusMult: number;
  maxDepthReached: number;
  maxGrazeCount: number;
  totalKillsAllTime: number;
  getActiveCharacter(): CharacterCombatDef;
  setPlayerCharacter(id: string): void;
  getWeaponLockReason(idx: number): string | undefined;
  reset(mode?: GameMode): void;
  unlockWeaponBranch(weaponId: string, branchIdx: number, toggleInSandbox?: boolean): void;
  recomputeSynergies(): void;
}

export function computeSignatureCost(level: number, out: BigNum): void {
  bigPowBase(1.22, Math.max(0, level - 1), out);
  bigMulScalar(out.m, out.e, 16, out);
}

export function computeWeaponLevelCost(level: number, out: BigNum): void {
  bigPowBase(1.22, Math.max(0, level - 1), out);
  bigMulScalar(out.m, out.e, 18, out);
}

export function computeNeedKillsForWorld(host: Pick<ProgressionSaveHost, 'depth' | 'momentumStreak'>): number {
  const reduction = Math.min(0.30, host.momentumStreak * 0.03);
  return Math.max(8, Math.round((18 + Math.floor(host.depth * 1.4)) * (1 - reduction)));
}

export function manualUpgradeSignatureForWorld(host: ProgressionSaveHost, times = 1): number {
  if (host.mode !== 'arcade') return 0;
  let gained = 0;
  for (let k = 0; k < times; k++) {
    computeSignatureCost(host.signatureLevel, host.tmpA);
    if (bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) < 0) break;
    bigSub(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e, host.gp);
    host.signatureLevel++;
    gained++;
  }
  if (gained > 0) {
    const ch = host.getActiveCharacter();
    host.lastAutoPurchaseText = `手动升级 · ★${ch.incremental.signatureShortName} → Lv.${host.signatureLevel}`;
    host.cues.push({
      kind: 'sfx.upgrade_chime',
      x: host.playerX,
      y: host.playerY,
      radius: 0,
      color: ch.themeColor,
      intensity: 0.95,
      priority: 1,
    });
  }
  return gained;
}

export function manualUpgradeWeaponForWorld(host: ProgressionSaveHost, weaponId: string, times = 1): number {
  if (host.mode !== 'arcade') return 0;
  const idx = host.catalog.weaponById.get(weaponId);
  if (idx === undefined) return 0;
  const def = host.catalog.weapons[idx]!;
  const st = host.weaponStates[idx]!;
  let gained = 0;

  if (!st.owned) {
    if (host.getWeaponLockReason(idx)) return 0;
    bigFromNumber(def.unlockCost, host.tmpA);
    if (bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) < 0) return 0;
    bigSub(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e, host.gp);
    st.owned = true;
    st.enabled = true;
    st.level = 1;
    if (host.targetWeaponIdx === idx) host.targetWeaponIdx = -1;
    gained++;
    host.recomputeSynergies();
    host.lastAutoPurchaseText = `手动解锁 · ${def.shortName}`;
    host.cues.push({
      kind: 'sfx.upgrade_chime',
      x: host.playerX,
      y: host.playerY,
      radius: 0,
      color: def.colorHex,
      intensity: 1.05,
      priority: 1,
    });
    return gained;
  }

  for (let k = 0; k < times; k++) {
    computeWeaponLevelCost(st.level, host.tmpA);
    if (bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) < 0) break;
    bigSub(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e, host.gp);
    st.level++;
    gained++;
  }
  if (gained > 0) {
    host.recomputeSynergies();
    host.lastAutoPurchaseText = `手动升级 · ${def.shortName} → Lv.${st.level}`;
    host.cues.push({
      kind: 'sfx.upgrade_chime',
      x: host.playerX,
      y: host.playerY,
      radius: 0,
      color: def.colorHex,
      intensity: 0.9,
      priority: 1,
    });
  }
  return gained;
}

export function openBossAscendedCeremonyForWorld(host: ProgressionSaveHost): boolean {
  const candidates: EvolutionChoiceCard[] = [];
  for (let i = 0; i < host.catalog.weapons.length; i++) {
    const w = host.catalog.weapons[i]!;
    if ((w.slotClass ?? 'sub') !== 'ascended') continue;
    if (host.weaponStates[i]!.owned) continue;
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
  const rng = host.rng.stream('evolution');
  const picked: EvolutionChoiceCard[] = [];
  while (picked.length < 3 && candidates.length > 0) {
    const idx = rng.int(0, candidates.length - 1);
    picked.push(candidates.splice(idx, 1)[0]!);
  }
  host.pendingAscendedChoices = picked;
  host.paused = true;
  return true;
}

export function chooseAscendedRewardForWorld(host: ProgressionSaveHost, index: number): boolean {
  if (!host.pendingAscendedChoices || index < 0 || index >= host.pendingAscendedChoices.length) return false;
  const card = host.pendingAscendedChoices[index]!;
  host.pendingAscendedChoices = null;
  host.paused = false;
  if (card.weaponId) {
    const wIdx = host.catalog.weaponById.get(card.weaponId);
    if (wIdx !== undefined) {
      const st = host.weaponStates[wIdx]!;
      const prestigeMods = computePrestigeModifiers(host.prestige);
      st.owned = true;
      st.enabled = true;
      st.level = Math.max(st.level, 1 + prestigeMods.startWeaponLevelBonus);
      st.branchMask = st.branchMask || 1;
      st.cooldown = 18; // Dramatic immediate debut volley!
      host.recomputeSynergies();
      const def = host.catalog.weapons[wIdx]!;
      host.lastAutoPurchaseText = `★ 进阶入槽 · ${def.shortName}`;
      host.cues.push({
        kind: 'sfx.extend_fanfare',
        x: host.playerX,
        y: host.playerY,
        radius: 0,
        color: def.colorHex,
        intensity: 1.2,
        priority: 0,
      });
      host.cues.push({
        kind: 'vfx.float_text',
        x: host.playerX,
        y: host.playerY - 60,
        radius: 0,
        color: 0xfef08a,
        intensity: 1.35,
        priority: 0,
        label: `★ 装备进阶重装: ${def.shortName}!`,
      });
    }
  }
  return true;
}

export function buildEvolutionWeaponSnapshotsForWorld(host: ProgressionSaveHost) {
  return host.catalog.weapons.map((w, i) => ({
    id: w.id,
    owned: host.weaponStates[i]!.owned,
    level: host.weaponStates[i]!.level,
    branchMask: host.weaponStates[i]!.branchMask,
  }));
}

export function hasImportantEvolutionPendingForWorld(host: ProgressionSaveHost): boolean {
  if (host.mode !== 'arcade' || host.evolution.credits <= 0 || host.evolution.pendingChoices !== null) {
    return false;
  }
  if (host.tick - host.lastImportantModalTick < 900) return false;
  return host.evolution.hasUnlockableBranch(host.catalog, buildEvolutionWeaponSnapshotsForWorld(host));
}

export function openEvolutionModalForWorld(
  host: ProgressionSaveHost,
  grantSandboxCredit = false,
  pauseGame = true,
): boolean {
  if (grantSandboxCredit && host.evolution.credits <= 0) {
    host.evolution.grantCredit(1);
  }
  const snaps = buildEvolutionWeaponSnapshotsForWorld(host);
  const opened = host.evolution.openOffer(host.catalog, snaps, host.rng.stream('evolution'));
  if (opened && pauseGame) {
    host.paused = true;
    host.lastImportantModalTick = host.tick;
  }
  return opened;
}

export function chooseEvolutionForWorld(host: ProgressionSaveHost, index: number): boolean {
  const picked = host.evolution.applyChoice(index, (weaponId, branchIndex) => {
    host.unlockWeaponBranch(weaponId, branchIndex, false);
  });
  if (!picked) return false;
  host.cues.push({
    kind: 'sfx.upgrade_chime',
    x: host.playerX,
    y: host.playerY,
    radius: 0,
    color: picked.colorHex,
    intensity: 1.15,
    priority: 0,
  });
  host.paused = false;
  return true;
}

export function exportSaveStateForWorld(host: ProgressionSaveHost): GameSaveState {
  return {
    version: 1,
    savedAtMs: Date.now(),
    playerCharacterId: host.playerCharacterId,
    signatureLevel: host.signatureLevel,
    runMilestonesCleared: host.runMilestonesCleared,
    depth: host.depth,
    level: host.level,
    xp: host.xp,
    xpNext: host.xpNext,
    gp: { m: host.gp.m, e: host.gp.e },
    totalKills: host.totalKills,
    milestoneBonusMult: host.milestoneBonusMult,
    momentumStreak: host.momentumStreak,
    farmCurrentDepth: host.farmCurrentDepth,
    grazeCount: host.grazeCount,
    overdriveEnergy: host.overdriveEnergy,
    prestige: clonePrestigeState(host.prestige),
    autoPlayPreset: host.autoPlayPreset,
    autoEvolutionMode: host.autoEvolutionMode,
    buffStrategy: host.buffStrategy,
    autoOverdrive: host.autoOverdrive,
    targetWeaponId: host.targetWeaponIdx >= 0 ? (host.catalog.weapons[host.targetWeaponIdx]?.id ?? null) : null,
    career: {
      maxDepthReached: host.mode === 'sandbox' ? host.maxDepthReached : Math.max(host.maxDepthReached, host.depth),
      maxGrazeCount: host.mode === 'sandbox' ? host.maxGrazeCount : Math.max(host.maxGrazeCount, host.grazeCount),
      totalKillsAllTime: host.mode === 'sandbox' ? host.totalKillsAllTime : Math.max(host.totalKillsAllTime, host.totalKills),
      milestonesCleared: Array.from(host.milestonesCleared).sort((a, b) => a - b),
    },
    weapons: host.catalog.weapons.map((w, i) => ({
      id: w.id,
      owned: host.weaponStates[i]!.owned,
      enabled: host.weaponStates[i]!.enabled,
      level: host.weaponStates[i]!.level,
      branchMask: host.weaponStates[i]!.branchMask,
    })),
    evolution: {
      credits: host.evolution.credits,
      totalEarned: host.evolution.totalEarned,
      buffs: host.evolution.getBuffSummary(),
    },
  };
}

export function importSaveStateForWorld(host: ProgressionSaveHost, save: GameSaveState): boolean {
  if (!save || save.version !== 1 || !Number.isFinite(save.depth) || save.depth < 1) return false;
  if (save.playerCharacterId) host.setPlayerCharacter(save.playerCharacterId);
  host.reset('arcade');
  host.depth = Math.max(1, Math.floor(save.depth));
  host.signatureLevel = Math.max(1, Math.floor(save.signatureLevel || Math.max(1, Math.floor(save.depth / 2))));
  host.runMilestonesCleared = Math.max(
    0,
    Math.floor(save.runMilestonesCleared ?? Math.floor((host.depth - 1) / 50)),
  );
  host.level = Math.max(1, Math.floor(save.level || 1));
  host.xp = Math.max(0, Number.isFinite(save.xp) ? save.xp : 0);
  host.xpNext = Math.max(20, Number.isFinite(save.xpNext) ? save.xpNext : 35);
  if (save.gp && Number.isFinite(save.gp.m) && Number.isFinite(save.gp.e)) {
    bigNormalize(Math.max(0, save.gp.m), Math.trunc(save.gp.e), host.gp);
  }
  host.totalKills = Math.max(0, Math.floor(save.totalKills || 0));
  host.milestoneBonusMult = Math.max(1, Number.isFinite(save.milestoneBonusMult) ? save.milestoneBonusMult : 1);
  host.momentumStreak = Math.max(0, Math.min(10, Math.floor(save.momentumStreak || 0)));
  host.farmCurrentDepth = !!save.farmCurrentDepth;
  if (Number.isFinite(save.grazeCount)) host.grazeCount = Math.max(0, Math.floor(save.grazeCount!));
  if (Number.isFinite(save.overdriveEnergy)) host.overdriveEnergy = Math.max(0, Math.min(100, save.overdriveEnergy!));
  if (save.prestige) {
    const maxLvl = (key: PrestigeUpgradeKey): number =>
      PRESTIGE_UPGRADE_DEFS.find((d) => d.key === key)?.maxLevel ?? 0;
    const clampUpg = (key: PrestigeUpgradeKey, val: unknown): number =>
      Math.max(0, Math.min(maxLvl(key), Math.floor(Number(val) || 0)));
    host.prestige = {
      shards: Math.max(0, Math.floor(save.prestige.shards || 0)),
      totalShardsEarned: Math.max(0, Math.floor(save.prestige.totalShardsEarned || 0)),
      rebirthCount: Math.max(0, Math.floor(save.prestige.rebirthCount || 0)),
      upgrades: {
        gp_gain: clampUpg('gp_gain', save.prestige.upgrades?.gp_gain),
        start_level: clampUpg('start_level', save.prestige.upgrades?.start_level),
        hit_tolerance: clampUpg('hit_tolerance', save.prestige.upgrades?.hit_tolerance),
        collect_bonus: clampUpg('collect_bonus', save.prestige.upgrades?.collect_bonus),
        ceasefire_recovery: clampUpg('ceasefire_recovery', save.prestige.upgrades?.ceasefire_recovery),
      },
    };
  }
  host.autoPlayPreset = save.autoPlayPreset || 'prism_tesla';
  host.autoEvolutionMode = save.autoEvolutionMode || 'important';
  host.buffStrategy = save.buffStrategy || 'offense';
  host.autoOverdrive = save.autoOverdrive ?? true;
  host.targetWeaponIdx = save.targetWeaponId ? (host.catalog.weaponById.get(save.targetWeaponId) ?? -1) : -1;

  if (Array.isArray(save.weapons)) {
    for (const ws of save.weapons) {
      const idx = host.catalog.weaponById.get(ws.id);
      if (idx === undefined) continue;
      const st = host.weaponStates[idx]!;
      st.owned = !!ws.owned;
      st.enabled = !!ws.enabled;
      st.level = Math.max(1, Math.floor(ws.level || 1));
      st.branchMask = Math.max(0, Math.trunc(ws.branchMask || 0));
    }
  }

  if (save.evolution) {
    host.evolution.credits = Math.max(0, Math.min(MAX_EVOLUTION_CREDITS, Math.floor(save.evolution.credits || 0)));
    host.evolution.totalEarned = Math.max(0, Math.floor(save.evolution.totalEarned || 0));
    const b = save.evolution.buffs;
    if (b) {
      host.evolution.buffs.damageStacks = Math.max(0, Math.floor(b.damageStacks || 0));
      host.evolution.buffs.fireRateStacks = Math.max(0, Math.floor(b.fireRateStacks || 0));
      host.evolution.buffs.shieldStacks = Math.max(0, Math.floor(b.shieldStacks || 0));
      host.evolution.buffs.grazeOverdriveStacks = Math.max(0, Math.floor(b.grazeOverdriveStacks || 0));
      host.evolution.buffs.beamSplitStacks = Math.max(0, Math.floor(b.beamSplitStacks || 0));
    }
  }

  if (save.career) {
    host.maxDepthReached = Math.max(host.maxDepthReached, Math.floor(save.career.maxDepthReached || host.depth));
    host.maxGrazeCount = Math.max(host.maxGrazeCount, Math.floor(save.career.maxGrazeCount || 0));
    host.totalKillsAllTime = Math.max(host.totalKillsAllTime, Math.floor(save.career.totalKillsAllTime || host.totalKills));
    if (Array.isArray(save.career.milestonesCleared)) {
      for (const m of save.career.milestonesCleared) {
        if (Number.isFinite(m) && m > 0) host.milestonesCleared.add(Math.floor(m));
      }
    }
  }

  host.invulnTicks = 60;
  host.lastAutoPurchaseText = `已恢复第 ${host.depth} 层进度`;
  host.recomputeSynergies();
  return true;
}

export function stepProgressionAndAutoGrowthForWorld(host: ProgressionSaveHost): void {
  if (host.mode !== 'arcade') return;

  // Evolution automation:
  // - 'auto': picks branches & routine buffs seamlessly without pausing (pure AFK)
  // - 'important' (default): ONLY lets important weapon-branch promotions trigger a 3-choice modal (with 15s cooldown);
  //   repetitive routine stat buffs auto-execute silently via player's chosen buffStrategy!
  if (host.evolution.credits > 0 && !host.evolution.pendingChoices) {
    const hasImportantBranch = host.evolution.hasUnlockableBranch(
      host.catalog,
      buildEvolutionWeaponSnapshotsForWorld(host),
    );
    if (host.autoEvolutionMode === 'auto') {
      if (hasImportantBranch) {
        if (openEvolutionModalForWorld(host, false, false)) {
          const choices: readonly EvolutionChoiceCard[] = host.evolution.pendingChoices ?? [];
          let bestIdx = 0;
          let bestScore = -1;
          for (let i = 0; i < choices.length; i++) {
            const c = choices[i]!;
            let s = c.kind === 'branch_promote' ? 12 : 4;
            if (host.buffStrategy === 'offense' && c.buffKey === 'damage') s += 5;
            if (host.buffStrategy === 'cadence' && (c.buffKey === 'fire_rate' || c.buffKey === 'beam_split')) s += 5;
            if (host.buffStrategy === 'graze' && c.buffKey === 'graze_overdrive') s += 5;
            if (host.autoPlayPreset === 'prism_tesla' && (c.weaponId === 'weapon.prism_cannon' || c.weaponId === 'weapon.arc_cannon')) s += 4;
            if (s > bestScore) {
              bestScore = s;
              bestIdx = i;
            }
          }
          const picked = choices[bestIdx];
          if (chooseEvolutionForWorld(host, bestIdx) && picked) {
            host.lastAutoPurchaseText = `自动进化 · ${picked.title}`;
          }
        }
      } else {
        const applied = host.evolution.applyAutoBuffByStrategy(host.buffStrategy, host.rng.stream('evolution'));
        if (applied) {
          host.lastAutoPurchaseText = `流派强化 · ${applied.title} (${applied.tag})`;
          host.cues.push({
            kind: 'vfx.float_text',
            x: host.playerX,
            y: host.playerY - 52,
            radius: 0,
            color: applied.colorHex,
            intensity: 0.95,
            priority: 1,
            label: `✦ ${applied.tag}`,
          });
        }
      }
    } else if (host.autoEvolutionMode === 'important' && !hasImportantBranch) {
      // No important weapon branch available -> auto-apply routine buff by strategy without breaking combat flow!
      const applied = host.evolution.applyAutoBuffByStrategy(host.buffStrategy, host.rng.stream('evolution'));
      if (applied) {
        host.lastAutoPurchaseText = `流派强化 · ${applied.title} (${applied.tag})`;
        host.cues.push({
          kind: 'sfx.upgrade_chime',
          x: host.playerX,
          y: host.playerY,
          radius: 0,
          color: applied.colorHex,
          intensity: 0.55,
          priority: 2,
        });
        host.cues.push({
          kind: 'vfx.float_text',
          x: host.playerX,
          y: host.playerY - 52,
          radius: 0,
          color: applied.colorHex,
          intensity: 1.0,
          priority: 1,
          label: `✦ 流派自动: ${applied.tag}`,
        });
      }
    }
  }

  // Advance depth smoothly on non-gate depths (Elite Gate every 10, Boss Gate every 50/100)
  const needKills = computeNeedKillsForWorld(host);
  const activeTempo = Math.max(1, host.grazeMult + (host.playerY < ARENA_HEIGHT * 0.66 ? 0.45 : 0));
  const minStay = Math.max(30, Math.round((180 - host.momentumStreak * 8) / activeTempo));
  const bossBlocking = host.depth % 50 === 0 && host.activeBossRow >= 0;
  const eliteBlocking = host.depth % 10 === 0 && host.depth % 50 !== 0 && host.activeEliteCount > 0;
  if (!host.farmCurrentDepth && !bossBlocking && !eliteBlocking && host.depthKills >= needKills && host.depthStayTicks >= minStay) {
    host.depth++;
    if (host.depth > host.maxDepthReached) host.maxDepthReached = host.depth;
    host.depthKills = 0;
    host.depthStayTicks = 0;
    // Advancing to a new floor clears all hit warnings & ceasefire immediately!
    host.hitWarnCount = 0;
    host.ceasefireTicks = 0;
    host.momentumStreak = Math.min(10, host.momentumStreak + 1);
    host.cues.push({
      kind: 'sfx.upgrade_chime',
      x: host.playerX,
      y: host.playerY,
      radius: 0,
      color: 0x38bdf8,
      intensity: 0.7,
      priority: 1,
    });
  }

  // Automatic GP Growth (every 20 ticks — skipped cleanly when player chooses 'manual_hold'!)
  if (host.tick % 20 !== 0) return;
  if (host.autoPlayPreset === 'manual_hold') return;

  // 1. If player chose a target weapon to unlock, save GP specifically for it (if slot available)!
  if (host.targetWeaponIdx >= 0) {
    const targetDef = host.catalog.weapons[host.targetWeaponIdx]!;
    const targetSt = host.weaponStates[host.targetWeaponIdx]!;
    if (!targetSt.owned && !host.getWeaponLockReason(host.targetWeaponIdx)) {
      bigFromNumber(targetDef.unlockCost, host.tmpA);
      if (bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) >= 0) {
        bigSub(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e, host.gp);
        targetSt.owned = true;
        targetSt.enabled = true;
        targetSt.level = 1;
        host.targetWeaponIdx = -1;
        host.lastAutoPurchaseText = `解锁目标 · ${targetDef.shortName}`;
        host.recomputeSynergies();
        host.cues.push({
          kind: 'sfx.upgrade_chime',
          x: host.playerX,
          y: host.playerY,
          radius: 0,
          color: targetDef.colorHex,
          intensity: 1.1,
          priority: 0,
        });
      }
      return; // Hold GP while saving for player's chosen weapon!
    }
    host.targetWeaponIdx = -1;
  }

  // 2. Auto-unlock affordable weapons ONLY within open Sub (max 3) & Boss-unlocked Ascended (max 4) slots!
  const ch = host.getActiveCharacter();
  let autoUnlockIdx = -1;
  let bestUnlockPriority = Infinity;
  for (let i = 0; i < host.weaponStates.length; i++) {
    const st = host.weaponStates[i]!;
    if (st.owned) continue;
    if (host.getWeaponLockReason(i)) continue;
    const wDef = host.catalog.weapons[i]!;
    bigFromNumber(wDef.unlockCost * 1.1, host.tmpA);
    if (bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) >= 0) {
      let pri = wDef.unlockCost;
      if ((wDef.slotClass ?? 'sub') === 'ascended') pri *= 0.25; // Prioritize filling newly Boss-unlocked Ascended slot!
      if (ch.incremental.recommendedSubIds.includes(wDef.id)) pri *= 0.55;
      if ((host.autoPlayPreset === 'ascended_rush' || host.autoPlayPreset === 'prism_tesla') && (wDef.slotClass === 'ascended' || wDef.id === 'weapon.abyssal_tuning')) pri *= 0.45;
      else if (host.autoPlayPreset === 'afk_defense' && (wDef.id === 'weapon.spirit_orbs' || wDef.id === 'weapon.aegis_pulse')) pri *= 0.35;
      else if (host.autoPlayPreset === 'offense' && (wDef.id === 'weapon.sakura_dance' || wDef.id === 'weapon.moon_boomerang')) pri *= 0.45;
      if (pri < bestUnlockPriority) {
        bestUnlockPriority = pri;
        autoUnlockIdx = i;
      }
    }
  }
  if (autoUnlockIdx >= 0) {
    const wDef = host.catalog.weapons[autoUnlockIdx]!;
    const st = host.weaponStates[autoUnlockIdx]!;
    bigFromNumber(wDef.unlockCost, host.tmpA);
    bigSub(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e, host.gp);
    st.owned = true;
    st.enabled = true;
    st.level = 1;
    const slotTag = (wDef.slotClass ?? 'sub') === 'ascended' ? '进阶大招' : '副武器';
    host.lastAutoPurchaseText = `装备${slotTag} · ${wDef.shortName}`;
    host.recomputeSynergies();
    host.cues.push({
      kind: 'sfx.upgrade_chime',
      x: host.playerX,
      y: host.playerY,
      radius: 0,
      color: wDef.colorHex,
      intensity: 1.0,
      priority: 1,
    });
    return;
  }

  // 3. Auto-upgrade Character Signature Main Weapon + equipped Sub/Ascended weapons weighted by strategy!
  let bestIdx = -2; // -1 = Signature Main Weapon, >=0 = pool weapon
  let bestScore = Infinity;
  let bestCostM = 9.9;
  let bestCostE = 999999;

  const sigWeight =
    host.autoPlayPreset === 'core_carry' ? 0.52 :
    host.autoPlayPreset === 'ascended_rush' || host.autoPlayPreset === 'prism_tesla' ? 0.92 :
    0.78;
  computeSignatureCost(host.signatureLevel, host.tmpA);
  if (bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) >= 0) {
    bestIdx = -1;
    bestScore = host.signatureLevel * sigWeight;
    bestCostM = host.tmpA.m;
    bestCostE = host.tmpA.e;
  }

  for (let i = 0; i < host.weaponStates.length; i++) {
    const st = host.weaponStates[i]!;
    if (!st.owned || !st.enabled) continue;
    const wDef = host.catalog.weapons[i]!;
    computeWeaponLevelCost(st.level, host.tmpA);
    if (bigCompare(host.gp.m, host.gp.e, host.tmpA.m, host.tmpA.e) >= 0) {
      let weight = 1.0;
      const isAsc = (wDef.slotClass ?? 'sub') === 'ascended';
      if (host.autoPlayPreset === 'ascended_rush' || host.autoPlayPreset === 'prism_tesla') {
        weight = isAsc ? 0.52 : 1.05;
      } else if (host.autoPlayPreset === 'core_carry') {
        weight = isAsc ? 0.82 : 1.15;
      } else if (host.autoPlayPreset === 'offense') {
        weight = wDef.baseDamage >= 24 ? 0.78 : 1.0;
      } else if (host.autoPlayPreset === 'afk_defense') {
        weight = (wDef.id === 'weapon.spirit_orbs' || wDef.id === 'weapon.aegis_pulse') ? 0.65 : 1.0;
      } else {
        // 'balanced'
        weight = isAsc ? 0.82 : 0.95;
      }
      const score = st.level * weight;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
        bestCostM = host.tmpA.m;
        bestCostE = host.tmpA.e;
      }
    }
  }
  if (bestIdx === -1) {
    bigSub(host.gp.m, host.gp.e, bestCostM, bestCostE, host.gp);
    host.signatureLevel++;
    host.lastAutoPurchaseText = `升级专属 · ${ch.incremental.signatureShortName} → Lv.${host.signatureLevel}`;
    host.recomputeSynergies();
  } else if (bestIdx >= 0) {
    bigSub(host.gp.m, host.gp.e, bestCostM, bestCostE, host.gp);
    const upgraded = host.weaponStates[bestIdx]!;
    upgraded.level++;
    const wDef = host.catalog.weapons[bestIdx]!;
    host.lastAutoPurchaseText = `升级 ${wDef.shortName} → Lv.${upgraded.level}`;
    host.recomputeSynergies();
  }
}
