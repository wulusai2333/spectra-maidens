/**
 * Lightweight Prism Rebirth (Prestige) System — strictly scoped to Incremental Mode.
 * NEVER affects Touhou STG Mode (zero meta-stat inflation in Touhou!).
 */

export type PrestigeUpgradeKey =
  | 'gp_gain'
  | 'start_level'
  | 'hit_tolerance'
  | 'collect_bonus'
  | 'ceasefire_recovery';

export interface PrestigeUpgradeDef {
  readonly key: PrestigeUpgradeKey;
  readonly name: string;
  readonly description: string;
  readonly maxLevel: number;
  readonly baseCost: number;
  readonly costStep: number;
  readonly colorHex: number;
}

export const PRESTIGE_UNLOCK_DEPTH = 50;

export const PRESTIGE_UPGRADE_DEFS: readonly PrestigeUpgradeDef[] = [
  {
    key: 'gp_gain',
    name: '星辉增幅',
    description: '增量模式全局 GP 获取 +25% / 级',
    maxLevel: 10,
    baseCost: 2,
    costStep: 2,
    colorHex: 0xfacc15,
  },
  {
    key: 'start_level',
    name: '军械预热',
    description: '每次开局初始武器等级 +2 / 级',
    maxLevel: 5,
    baseCost: 3,
    costStep: 3,
    colorHex: 0x38bdf8,
  },
  {
    key: 'hit_tolerance',
    name: '稳态谐振',
    description: '同层停火受击上限 N +1 / 级（基础 5 → 最高 8）',
    maxLevel: 3,
    baseCost: 4,
    costStep: 4,
    colorHex: 0xf472b6,
  },
  {
    key: 'collect_bonus',
    name: '高位磁暴',
    description: '收点线与贴脸拾取倍率 +0.25× / 级',
    maxLevel: 4,
    baseCost: 3,
    costStep: 3,
    colorHex: 0x22d3ee,
  },
  {
    key: 'ceasefire_recovery',
    name: '过载加速',
    description: '停火恢复耗时 -0.35s / 级（基础 3.0s → 最低 1.6s）',
    maxLevel: 4,
    baseCost: 3,
    costStep: 3,
    colorHex: 0xa78bfa,
  },
];

export interface PrestigeState {
  shards: number;
  totalShardsEarned: number;
  rebirthCount: number;
  upgrades: Record<PrestigeUpgradeKey, number>;
}

export function createDefaultPrestigeState(): PrestigeState {
  return {
    shards: 0,
    totalShardsEarned: 0,
    rebirthCount: 0,
    upgrades: {
      gp_gain: 0,
      start_level: 0,
      hit_tolerance: 0,
      collect_bonus: 0,
      ceasefire_recovery: 0,
    },
  };
}

export function clonePrestigeState(src: PrestigeState): PrestigeState {
  return {
    shards: src.shards,
    totalShardsEarned: src.totalShardsEarned,
    rebirthCount: src.rebirthCount,
    upgrades: { ...src.upgrades },
  };
}

export function getPrestigeUpgradeCost(def: PrestigeUpgradeDef, currentLevel: number): number {
  return def.baseCost + currentLevel * def.costStep;
}

export function calcPrestigeReward(maxDepthInRun: number, milestonesClearedInRun: number): number {
  if (maxDepthInRun < PRESTIGE_UNLOCK_DEPTH) return 0;
  const depthPart = Math.floor(Math.pow(maxDepthInRun / 25, 1.65));
  const milestonePart = Math.max(0, milestonesClearedInRun) * 3;
  return Math.max(2, depthPart + milestonePart);
}

export interface PrestigeModifiers {
  readonly gpMult: number;
  readonly startWeaponLevelBonus: number;
  readonly hitToleranceMax: number;
  readonly pocCollectMult: number;
  readonly ceasefireTicks: number;
}

export function computePrestigeModifiers(state: PrestigeState): PrestigeModifiers {
  const u = state.upgrades;
  return {
    gpMult: 1 + (u.gp_gain ?? 0) * 0.25,
    startWeaponLevelBonus: (u.start_level ?? 0) * 2,
    hitToleranceMax: 5 + Math.min(3, u.hit_tolerance ?? 0),
    pocCollectMult: 1.6 + (u.collect_bonus ?? 0) * 0.25,
    ceasefireTicks: Math.max(96, Math.round((3.0 - (u.ceasefire_recovery ?? 0) * 0.35) * 60)),
  };
}
