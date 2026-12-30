import type {
  BulletMotionOp,
  BulletPhaseSpec,
  BulletRecipe,
  CharacterCombatDef,
  EmitterPatternFn,
  EnemyDef,
  EnemyMotionOp,
  SynergyDef,
  VisualRecipe,
  WeaponDef,
} from './types';

export interface CompiledBulletPhase {
  readonly durationTicks: number;
  readonly motionIndex: number;
  readonly params: readonly number[];
  readonly onEnter?: {
    readonly speedMul: number;
    readonly reAim: 'none' | 'nearest_enemy' | 'turn_offset' | 'random_spread' | 'player';
    readonly turnOffsetRad: number;
    readonly cue?: NonNullable<BulletPhaseSpec['onEnter']>['cue'];
    readonly subEmitIndex: number;
    readonly subBulletIndex: number;
    readonly subCount: number;
  };
}

export interface CompiledBulletRecipe {
  readonly index: number;
  readonly def: BulletRecipe;
  readonly visualIndex: number;
  readonly phases: readonly CompiledBulletPhase[];
}

export const ENEMY_TRAIT_AURA_HASTE = 1 << 0;
export const ENEMY_TRAIT_PORTAL_SUMMON = 1 << 1;
export const ENEMY_TRAIT_BLINK_STEP = 1 << 2;
export const ENEMY_TRAIT_FRONT_SHIELD = 1 << 3;
export const ENEMY_TRAIT_REFLECT_CYCLE = 1 << 4;
export const ENEMY_TRAIT_KAMIKAZE_BURST = 1 << 5;
export const ENEMY_TRAIT_SNIPER_TELEGRAPH = 1 << 6;
export const ENEMY_TRAIT_BOSS_RITUALS = 1 << 7;
export const ENEMY_TRAIT_SPLIT_ON_DEATH = 1 << 8;
export const ENEMY_TRAIT_ORBIT_GUARD = 1 << 9;

const ENEMY_TRAIT_BITS: Readonly<Record<string, number>> = {
  aura_haste: ENEMY_TRAIT_AURA_HASTE,
  portal_summon: ENEMY_TRAIT_PORTAL_SUMMON,
  blink_step: ENEMY_TRAIT_BLINK_STEP,
  front_shield: ENEMY_TRAIT_FRONT_SHIELD,
  reflect_cycle: ENEMY_TRAIT_REFLECT_CYCLE,
  kamikaze_burst: ENEMY_TRAIT_KAMIKAZE_BURST,
  sniper_telegraph: ENEMY_TRAIT_SNIPER_TELEGRAPH,
  boss_rituals: ENEMY_TRAIT_BOSS_RITUALS,
  split_on_death: ENEMY_TRAIT_SPLIT_ON_DEATH,
  orbit_guard: ENEMY_TRAIT_ORBIT_GUARD,
};

export interface CompiledEnemyDef {
  readonly index: number;
  readonly def: EnemyDef;
  readonly visualIndex: number;
  readonly locomotionIndex: number;
  readonly attackEmitterIndex: number;
  readonly attackBulletIndex: number;
  readonly traitMask: number;
}

export interface CompiledCatalog {
  readonly visuals: readonly VisualRecipe[];
  readonly visualById: ReadonlyMap<string, number>;
  readonly bulletMotions: readonly BulletMotionOp[];
  readonly bulletMotionById: ReadonlyMap<string, number>;
  readonly enemyMotions: readonly EnemyMotionOp[];
  readonly enemyMotionById: ReadonlyMap<string, number>;
  readonly emitters: readonly EmitterPatternFn[];
  readonly emitterById: ReadonlyMap<string, number>;
  readonly bullets: readonly CompiledBulletRecipe[];
  readonly bulletById: ReadonlyMap<string, number>;
  readonly weapons: readonly WeaponDef[];
  readonly weaponById: ReadonlyMap<string, number>;
  readonly enemies: readonly CompiledEnemyDef[];
  readonly enemyById: ReadonlyMap<string, number>;
  readonly synergies: readonly SynergyDef[];
  readonly characters: readonly CharacterCombatDef[];
  readonly characterById: ReadonlyMap<string, number>;
}

/**
 * Orthogonal 6-axis registry. Content packs register purely declarative data here;
 * compile() validates every cross-reference and builds dense O(1) index tables.
 */
export class ContentRegistry {
  private readonly visuals = new Map<string, VisualRecipe>();
  private readonly bulletMotions = new Map<string, BulletMotionOp>();
  private readonly enemyMotions = new Map<string, EnemyMotionOp>();
  private readonly emitters = new Map<string, EmitterPatternFn>();
  private readonly bullets = new Map<string, BulletRecipe>();
  private readonly weapons = new Map<string, WeaponDef>();
  private readonly enemies = new Map<string, EnemyDef>();
  private readonly synergies = new Map<string, SynergyDef>();
  private readonly characters = new Map<string, CharacterCombatDef>();

  registerVisual(def: VisualRecipe): this {
    this.visuals.set(def.id, def);
    return this;
  }

  registerBulletMotion(id: string, op: BulletMotionOp): this {
    this.bulletMotions.set(id, op);
    return this;
  }

  registerEnemyMotion(id: string, op: EnemyMotionOp): this {
    this.enemyMotions.set(id, op);
    return this;
  }

  registerEmitter(id: string, fn: EmitterPatternFn): this {
    this.emitters.set(id, fn);
    return this;
  }

  registerBullet(def: BulletRecipe): this {
    this.bullets.set(def.id, def);
    return this;
  }

  registerWeapon(def: WeaponDef): this {
    this.weapons.set(def.id, def);
    return this;
  }

  registerEnemy(def: EnemyDef): this {
    this.enemies.set(def.id, def);
    return this;
  }

  registerSynergy(def: SynergyDef): this {
    this.synergies.set(def.id, def);
    return this;
  }

  registerCharacter(def: CharacterCombatDef): this {
    this.characters.set(def.id, def);
    return this;
  }

  compile(): CompiledCatalog {
    const visualList: VisualRecipe[] = [];
    const visualById = new Map<string, number>();
    for (const v of this.visuals.values()) {
      visualById.set(v.id, visualList.length);
      visualList.push(v);
    }

    const bulletMotionList: BulletMotionOp[] = [];
    const bulletMotionById = new Map<string, number>();
    for (const [id, op] of this.bulletMotions.entries()) {
      bulletMotionById.set(id, bulletMotionList.length);
      bulletMotionList.push(op);
    }

    const enemyMotionList: EnemyMotionOp[] = [];
    const enemyMotionById = new Map<string, number>();
    for (const [id, op] of this.enemyMotions.entries()) {
      enemyMotionById.set(id, enemyMotionList.length);
      enemyMotionList.push(op);
    }

    const emitterList: EmitterPatternFn[] = [];
    const emitterById = new Map<string, number>();
    for (const [id, fn] of this.emitters.entries()) {
      emitterById.set(id, emitterList.length);
      emitterList.push(fn);
    }

    // First pass: assign bullet indices so subBulletId can resolve cleanly
    const rawBullets = Array.from(this.bullets.values());
    const bulletById = new Map<string, number>();
    for (let i = 0; i < rawBullets.length; i++) {
      bulletById.set(rawBullets[i]!.id, i);
    }

    const compiledBullets: CompiledBulletRecipe[] = rawBullets.map((def, index) => {
      const visualIndex = visualById.get(def.visualId);
      if (visualIndex === undefined) {
        throw new Error(`Bullet "${def.id}" references unknown visualId "${def.visualId}"`);
      }
      if (def.phases.length === 0) {
        throw new Error(`Bullet "${def.id}" must have at least one motion phase`);
      }
      const phases: CompiledBulletPhase[] = def.phases.map((p) => {
        const motionIndex = bulletMotionById.get(p.motionId);
        if (motionIndex === undefined) {
          throw new Error(`Bullet "${def.id}" references unknown motionId "${p.motionId}"`);
        }
        const onEnter = p.onEnter
          ? {
              speedMul: p.onEnter.speedMul ?? 1,
              reAim: p.onEnter.reAim ?? 'none',
              turnOffsetRad: p.onEnter.turnOffsetRad ?? 0,
              cue: p.onEnter.cue,
              subEmitIndex: p.onEnter.subEmitId ? (emitterById.get(p.onEnter.subEmitId) ?? -1) : -1,
              subBulletIndex: p.onEnter.subBulletId ? (bulletById.get(p.onEnter.subBulletId) ?? -1) : -1,
              subCount: p.onEnter.subCount ?? 0,
            }
          : undefined;
        return {
          durationTicks: p.durationTicks,
          motionIndex,
          params: p.params ?? [],
          onEnter,
        };
      });
      return { index, def, visualIndex, phases };
    });

    const weaponList: WeaponDef[] = [];
    const weaponById = new Map<string, number>();
    for (const w of this.weapons.values()) {
      // Validate branch references
      for (const b of w.branches) {
        if (b.attackKind === 'bullet_emitter') {
          if (!b.emitterId || !emitterById.has(b.emitterId)) {
            throw new Error(`Weapon "${w.id}" branch "${b.id}" references unknown emitter "${b.emitterId}"`);
          }
          if (!b.bulletId || !bulletById.has(b.bulletId)) {
            throw new Error(`Weapon "${w.id}" branch "${b.id}" references unknown bullet "${b.bulletId}"`);
          }
        }
        if (b.attackKind === 'orbital_ring' && b.orbitalConfig) {
          if (!visualById.has(b.orbitalConfig.visualId)) {
            throw new Error(`Weapon "${w.id}" orbital visual "${b.orbitalConfig.visualId}" missing`);
          }
        }
      }
      weaponById.set(w.id, weaponList.length);
      weaponList.push(w);
    }

    const compiledEnemies: CompiledEnemyDef[] = [];
    const enemyById = new Map<string, number>();
    for (const e of this.enemies.values()) {
      const visualIndex = visualById.get(e.visualId);
      if (visualIndex === undefined) {
        throw new Error(`Enemy "${e.id}" references unknown visual "${e.visualId}"`);
      }
      const locomotionIndex = enemyMotionById.get(e.locomotionId);
      if (locomotionIndex === undefined) {
        throw new Error(`Enemy "${e.id}" references unknown locomotion "${e.locomotionId}"`);
      }
      let attackEmitterIndex = -1;
      let attackBulletIndex = -1;
      if (e.attack) {
        attackEmitterIndex = emitterById.get(e.attack.emitterId) ?? -1;
        attackBulletIndex = bulletById.get(e.attack.bulletId) ?? -1;
        if (attackEmitterIndex < 0 || attackBulletIndex < 0) {
          throw new Error(`Enemy "${e.id}" attack references unknown emitter/bullet`);
        }
      }
      let traitMask = 0;
      if (e.traits) {
        for (let ti = 0; ti < e.traits.length; ti++) {
          traitMask |= ENEMY_TRAIT_BITS[e.traits[ti]!] ?? 0;
        }
      }
      enemyById.set(e.id, compiledEnemies.length);
      compiledEnemies.push({
        index: compiledEnemies.length,
        def: e,
        visualIndex,
        locomotionIndex,
        attackEmitterIndex,
        attackBulletIndex,
        traitMask,
      });
    }

    const synergyList = Array.from(this.synergies.values());

    const characterList: CharacterCombatDef[] = [];
    const characterById = new Map<string, number>();
    for (const ch of this.characters.values()) {
      if (!bulletById.has(ch.touhou.mainBulletId)) {
        throw new Error(`Character "${ch.id}" references unknown touhou.mainBulletId "${ch.touhou.mainBulletId}"`);
      }
      if (!bulletById.has(ch.touhou.optionBulletId)) {
        throw new Error(`Character "${ch.id}" references unknown touhou.optionBulletId "${ch.touhou.optionBulletId}"`);
      }
      if (!bulletById.has(ch.touhou.focusOptionBulletId)) {
        throw new Error(`Character "${ch.id}" references unknown touhou.focusOptionBulletId "${ch.touhou.focusOptionBulletId}"`);
      }
      if (!bulletById.has(ch.incremental.bulletId)) {
        throw new Error(`Character "${ch.id}" references unknown incremental.bulletId "${ch.incremental.bulletId}"`);
      }
      if (!emitterById.has(ch.incremental.emitterId)) {
        throw new Error(`Character "${ch.id}" references unknown incremental.emitterId "${ch.incremental.emitterId}"`);
      }
      characterById.set(ch.id, characterList.length);
      characterList.push(ch);
    }

    return {
      visuals: visualList,
      visualById,
      bulletMotions: bulletMotionList,
      bulletMotionById,
      enemyMotions: enemyMotionList,
      enemyMotionById,
      emitters: emitterList,
      emitterById,
      bullets: compiledBullets,
      bulletById,
      weapons: weaponList,
      weaponById,
      enemies: compiledEnemies,
      enemyById,
      synergies: synergyList,
      characters: characterList,
      characterById,
    };
  }
}
