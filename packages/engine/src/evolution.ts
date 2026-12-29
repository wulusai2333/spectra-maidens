import type { RandomStream } from '@danmaku/core';
import type { CompiledCatalog } from './registries';
import type { BuffStrategy, EvolutionBuffSummary, EvolutionChoiceCard } from './types';

export interface EvolutionWeaponSnapshot {
  readonly id: string;
  readonly owned: boolean;
  readonly level: number;
  /** Bitmask of already unlocked branches — unlocked branches are NEVER offered again! */
  readonly branchMask: number;
}

export const MAX_EVOLUTION_CREDITS = 3;

interface UniversalBuffTemplate {
  readonly buffKey: NonNullable<EvolutionChoiceCard['buffKey']>;
  readonly title: string;
  readonly tag: string;
  readonly description: string;
  readonly colorHex: number;
}

const UNIVERSAL_BUFFS: readonly UniversalBuffTemplate[] = [
  {
    buffKey: 'damage',
    title: '超频增幅 · 全火力',
    tag: '全伤 +16%',
    description: '所有专属主武、副武器与进阶大招的基础伤害永久乘算 +16%',
    colorHex: 0xfacc15,
  },
  {
    buffKey: 'fire_rate',
    title: '幻速咏唱 · 全射速',
    tag: '射速 +10% (溢出转伤)',
    description: '提升全武器攻击节奏；达到视觉舒适上限后，溢出射速自动折算为单发伤害倍率！',
    colorHex: 0x38bdf8,
  },
  {
    buffKey: 'shield',
    title: '绝对防壁 · 挂机坚盾',
    tag: '盾血 +35%',
    description: '护盾与防线生命上限 +35%，护盾自动回充速度加快，站桩更稳健',
    colorHex: 0x4ade80,
  },
  {
    buffKey: 'graze_overdrive',
    title: '极险擦弹 · 秘仪共鸣',
    tag: '擦弹/秘仪 +35%',
    description: '擦弹倍率上限与充能效率 +35%，秘仪超载更快就绪、爆发更猛烈',
    colorHex: 0xf472b6,
  },
  {
    buffKey: 'beam_split',
    title: '棱镜超载 · 连锁扩容',
    tag: '分叉/弹量 +1',
    description: '棱镜激光折射分叉数 +1、磁暴高压叉电数 +1、其余弹幕每轮弹数额外 +15%',
    colorHex: 0xa855f7,
  },
];

/**
 * Pure decoupled Evolution Economy & 3-Choice Offer Generator.
 * - Independent credits from Level milestones, Elite Gates, Boss Milestones, and soft-ramping kills.
 * - Offers a rich blend of Weapon Promotion Branches (owned weapons) + High-Impact Universal Buffs.
 */
export class EvolutionManager {
  credits = 0;
  totalEarned = 0;
  private softKillPity = 0;
  pendingChoices: EvolutionChoiceCard[] | null = null;

  readonly buffs: {
    damageStacks: number;
    fireRateStacks: number;
    shieldStacks: number;
    grazeOverdriveStacks: number;
    beamSplitStacks: number;
  } = {
    damageStacks: 0,
    fireRateStacks: 0,
    shieldStacks: 0,
    grazeOverdriveStacks: 0,
    beamSplitStacks: 0,
  };

  reset(): void {
    this.credits = 0;
    this.totalEarned = 0;
    this.softKillPity = 0;
    this.pendingChoices = null;
    this.buffs.damageStacks = 0;
    this.buffs.fireRateStacks = 0;
    this.buffs.shieldStacks = 0;
    this.buffs.grazeOverdriveStacks = 0;
    this.buffs.beamSplitStacks = 0;
  }

  grantCredit(count = 1): boolean {
    if (this.credits >= MAX_EVOLUTION_CREDITS) return false;
    const add = Math.min(count, MAX_EVOLUTION_CREDITS - this.credits);
    this.credits += add;
    this.totalEarned += add;
    return add > 0;
  }

  /** Very low soft-ramping random drop on normal kills (boosted gently by Momentum streak!). */
  onNormalKill(rng: RandomStream, momentumStreak = 0): boolean {
    if (this.credits >= MAX_EVOLUTION_CREDITS) return false;
    this.softKillPity++;
    const momentumMul = 1 + Math.min(10, momentumStreak) * 0.06;
    const prob = Math.min(0.018, (0.0006 + this.softKillPity * 0.00003) * momentumMul);
    if (rng.chance(prob)) {
      this.softKillPity = 0;
      return this.grantCredit(1);
    }
    return false;
  }

  getDamageMultiplier(): number {
    // Tightened from 1.24^n to 1.16^n + overflow split bonus (stacks beyond 3 convert to +12% dmg!)
    const splitOverflow = Math.max(0, this.buffs.beamSplitStacks - 3);
    return Math.pow(1.16, this.buffs.damageStacks) * Math.pow(1.12, splitOverflow);
  }

  getFireRateMultiplier(): number {
    return Math.pow(1.10, this.buffs.fireRateStacks);
  }

  getDefenseMultiplier(): number {
    return Math.pow(1.35, this.buffs.shieldStacks);
  }

  getGrazeOverdriveMultiplier(): number {
    return 1 + this.buffs.grazeOverdriveStacks * 0.35;
  }

  getBonusSplitCount(): number {
    // Cap raw visual split bloat at +3 (additional stacks convert into clean damage above!)
    return Math.min(3, this.buffs.beamSplitStacks);
  }

  getBuffSummary(): EvolutionBuffSummary {
    return { ...this.buffs };
  }

  /** Returns true only when at least one currently owned weapon still has an un-unlocked promotion branch. */
  hasUnlockableBranch(catalog: CompiledCatalog, weapons: readonly EvolutionWeaponSnapshot[]): boolean {
    for (const ws of weapons) {
      if (!ws.owned) continue;
      const def = catalog.weapons[catalog.weaponById.get(ws.id) ?? -1];
      if (!def || def.branches.length === 0) continue;
      for (let bIdx = 0; bIdx < def.branches.length; bIdx++) {
        if ((ws.branchMask & (1 << bIdx)) === 0) return true;
      }
    }
    return false;
  }

  /**
   * Automatically consumes 1 evolution credit to grant a routine Universal Buff
   * according to the player's chosen build strategy (zero modal interruption!).
   */
  applyAutoBuffByStrategy(
    strategy: BuffStrategy,
    rng: RandomStream,
  ): { readonly buffKey: NonNullable<EvolutionChoiceCard['buffKey']>; readonly title: string; readonly tag: string; readonly colorHex: number } | null {
    if (this.credits <= 0) return null;
    const coreKeys: readonly NonNullable<EvolutionChoiceCard['buffKey']>[] = [
      'damage',
      'fire_rate',
      'graze_overdrive',
      'beam_split',
    ];

    let chosenKey: NonNullable<EvolutionChoiceCard['buffKey']> = 'damage';
    if (strategy === 'random') {
      chosenKey = coreKeys[rng.int(0, coreKeys.length - 1)]!;
    } else if (strategy === 'balanced') {
      const stacks: Record<string, number> = {
        damage: this.buffs.damageStacks,
        fire_rate: this.buffs.fireRateStacks,
        graze_overdrive: this.buffs.grazeOverdriveStacks,
        beam_split: this.buffs.beamSplitStacks,
      };
      let best = Infinity;
      for (const k of coreKeys) {
        const s = stacks[k]!;
        if (s < best) {
          best = s;
          chosenKey = k;
        }
      }
    } else {
      const r = rng.next();
      if (strategy === 'offense') {
        chosenKey = r < 0.58 ? 'damage' : r < 0.84 ? 'fire_rate' : 'beam_split';
      } else if (strategy === 'cadence') {
        chosenKey = r < 0.55 ? 'fire_rate' : r < 0.80 ? 'beam_split' : 'damage';
      } else {
        // 'graze'
        chosenKey = r < 0.55 ? 'graze_overdrive' : r < 0.80 ? 'damage' : 'fire_rate';
      }
    }

    switch (chosenKey) {
      case 'damage': this.buffs.damageStacks++; break;
      case 'fire_rate': this.buffs.fireRateStacks++; break;
      case 'graze_overdrive': this.buffs.grazeOverdriveStacks++; break;
      case 'beam_split': this.buffs.beamSplitStacks++; break;
      case 'shield': this.buffs.shieldStacks++; break;
    }
    this.credits = Math.max(0, this.credits - 1);
    const tpl = UNIVERSAL_BUFFS.find((b) => b.buffKey === chosenKey) ?? UNIVERSAL_BUFFS[0]!;
    return { buffKey: chosenKey, title: tpl.title, tag: tpl.tag, colorHex: tpl.colorHex };
  }

  /**
   * Generates 3 distinct, non-duplicate choices:
   * ONLY offers branches whose bit is NOT YET unlocked (cumulative permanent upgrades, zero flip-flopping!),
   * filled cleanly with Universal Buffs.
   */
  openOffer(catalog: CompiledCatalog, weapons: readonly EvolutionWeaponSnapshot[], rng: RandomStream): boolean {
    if (this.pendingChoices !== null) return true;
    if (this.credits <= 0) return false;

    const branchCandidates: EvolutionChoiceCard[] = [];
    for (const ws of weapons) {
      if (!ws.owned) continue;
      const def = catalog.weapons[catalog.weaponById.get(ws.id) ?? -1];
      if (!def || def.branches.length === 0) continue;
      for (let bIdx = 0; bIdx < def.branches.length; bIdx++) {
        // Skip any branch ALREADY permanently unlocked! Never flip-flop!
        if ((ws.branchMask & (1 << bIdx)) !== 0) continue;
        const br = def.branches[bIdx]!;
        branchCandidates.push({
          choiceId: `branch:${def.id}:${bIdx}`,
          kind: 'branch_promote',
          title: `${def.shortName} · ${br.name}`,
          tag: `永久叠加 · ${br.shortTag}`,
          description: `${br.description}（与其他进化效果同时共存叠加！）`,
          colorHex: br.colorHex,
          weaponId: def.id,
          branchIndex: bIdx,
        });
      }
    }

    const picked: EvolutionChoiceCard[] = [];
    const pickRandom = <T>(arr: T[]): T | null => {
      if (arr.length === 0) return null;
      const idx = rng.int(0, arr.length - 1);
      const item = arr[idx]!;
      arr.splice(idx, 1);
      return item;
    };

    // Offer up to 2 weapon promotion branches + at least 1 universal buff
    const branchPool = [...branchCandidates];
    const maxBranches = Math.min(2, branchPool.length);
    for (let i = 0; i < maxBranches; i++) {
      const c = pickRandom(branchPool);
      if (c) picked.push(c);
    }

    const buffPool = [...UNIVERSAL_BUFFS];
    while (picked.length < 3 && buffPool.length > 0) {
      const b = pickRandom(buffPool)!;
      picked.push({
        choiceId: `buff:${b.buffKey}`,
        kind: 'universal_buff',
        title: b.title,
        tag: b.tag,
        description: b.description,
        colorHex: b.colorHex,
        buffKey: b.buffKey,
      });
    }

    this.pendingChoices = picked;
    return true;
  }

  applyChoice(
    index: number,
    onPromoteBranch: (weaponId: string, branchIndex: number) => void,
  ): EvolutionChoiceCard | null {
    if (!this.pendingChoices || index < 0 || index >= this.pendingChoices.length) return null;
    const card = this.pendingChoices[index]!;
    if (card.kind === 'branch_promote' && card.weaponId !== undefined && card.branchIndex !== undefined) {
      onPromoteBranch(card.weaponId, card.branchIndex);
    } else if (card.kind === 'universal_buff' && card.buffKey) {
      switch (card.buffKey) {
        case 'damage': this.buffs.damageStacks++; break;
        case 'fire_rate': this.buffs.fireRateStacks++; break;
        case 'shield': this.buffs.shieldStacks++; break;
        case 'graze_overdrive': this.buffs.grazeOverdriveStacks++; break;
        case 'beam_split': this.buffs.beamSplitStacks++; break;
      }
    }
    this.credits = Math.max(0, this.credits - 1);
    this.pendingChoices = null;
    return card;
  }
}
