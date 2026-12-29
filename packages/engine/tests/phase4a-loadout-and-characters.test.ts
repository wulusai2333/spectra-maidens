import { describe, expect, it } from 'vitest';
import { BEAM_COLUMN, BEAM_FRACTAL_ARC, createRenderSnapshot } from '@danmaku/core';
import { GameWorld, type PlayerInputState } from '@danmaku/engine';
import { buildDefaultCatalog } from '@danmaku/content';

const IDLE: PlayerInputState = {
  moveX: 0,
  moveY: 0,
  focus: false,
  dragActive: false,
  dragDeltaX: 0,
  dragDeltaY: 0,
  triggerOverdrive: false,
};

describe('Phase 4A: Incremental v3 Loadout Caps, Fire-Rate Hard Floor & 18-Character Profiles', () => {
  it('registers all 18 unified character combat profiles with balanced Touhou DPS', () => {
    const cat = buildDefaultCatalog();
    expect(cat.characters.length).toBe(18);

    const dpsTable: { id: string; dmg: number }[] = [];
    for (const ch of cat.characters) {
      const world = new GameWorld(cat, { seed: 4101, mode: 'touhou', touhouDifficulty: 'normal' });
      world.setPlayerCharacter(ch.id);
      world.reset('touhou', 'normal');
      world.touhou.power = 4.0;
      world.touhou.stagePhase = 'boss';
      world.touhou.stagePhaseTicks = 0;

      // Spawn a high-HP target dummy straight ahead to measure pure focused DPS over 2 seconds (120 ticks)
      const dummyIdx = cat.enemyById.get('enemy.boss_prism_seraph') ?? 0;
      const row = world.spawnEnemyByIndex(dummyIdx, world.playerX, world.playerY - 320, false, world.playerX, world.playerY - 320, 0);
      world.enemies.hpM[row] = 9_999_999;
      world.enemies.hpE[row] = 0;
      world.enemies.maxHpM[row] = 9_999_999;
      world.enemies.maxHpE[row] = 0;
      world.enemies.invulnTicks[row] = 0;
      world.enemies.isBoss[row] = 0; // disable boss phase gate for pure dummy DPS check
      world.enemies.fireCd[row] = 99999;

      for (let t = 0; t < 120; t++) {
        world.enemies.x[row] = world.playerX;
        world.enemies.y[row] = world.playerY - 260;
        world.step({ ...IDLE, focus: true });
      }
      const dealt = 9_999_999 - world.enemies.hpM[row]!;
      expect(dealt).toBeGreaterThan(2000);
      dpsTable.push({ id: ch.id, dmg: dealt });
    }

    const avg = dpsTable.reduce((acc, x) => acc + x.dmg, 0) / dpsTable.length;
    for (const entry of dpsTable) {
      // Phase 4C strict fairness gate: every character stays within ±15% of the roster mean!
      expect(entry.dmg, `${entry.id} DPS=${entry.dmg} vs avg=${avg.toFixed(0)}`).toBeGreaterThanOrEqual(avg * 0.85);
      expect(entry.dmg, `${entry.id} DPS=${entry.dmg} vs avg=${avg.toFixed(0)}`).toBeLessThanOrEqual(avg * 1.15);
    }
  });

  it('enforces Incremental v3 slot caps: 1 Signature + 1..3 Sub + 0..4 Boss-unlocked Ascended', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4102, mode: 'arcade' });
    world.setPlayerCharacter('gemini');
    world.reset('arcade');

    let tel = world.getHudTelemetry();
    expect(tel.playerCharacterId).toBe('gemini');
    expect(tel.characterSignature.weaponName).toBe('双子镜像星矢');
    expect(tel.subWeaponCap).toBe(1);
    expect(tel.subWeaponsEquipped).toBe(1);
    expect(tel.ascendedWeaponCap).toBe(0);
    expect(tel.ascendedWeaponsEquipped).toBe(0);
    expect(tel.ascendedWeaponMax).toBe(4);
    expect(tel.nextAscendedBossDepth).toBe(50);

    // Trying to target a heavy Ascended weapon before Depth 50 Boss is cleanly blocked
    const prism = tel.weapons.find((w) => w.id === 'weapon.prism_cannon')!;
    expect(prism.slotClass).toBe('ascended');
    expect(prism.lockedReason).toContain('50');
    world.toggleWeapon('weapon.prism_cannon');
    expect(world.getHudTelemetry().weapons.find((w) => w.id === 'weapon.prism_cannon')!.isTarget).toBe(false);

    // Depth 8 -> 2 Sub slots; Depth 20 -> 3 Sub slots
    world.depth = 8;
    expect(world.getSubWeaponCap()).toBe(2);
    world.depth = 20;
    expect(world.getSubWeaponCap()).toBe(3);

    // Defeating 50 / 100 / 150 / 200 Bosses unlocks Ascended slots 1 -> 2 -> 3 -> 4 (capped at 4!)
    const bossIdx = cat.enemyById.get('enemy.boss_prism_seraph') ?? 0;
    for (let m = 1; m <= 5; m++) {
      world.depth = m * 50;
      const row = world.spawnEnemyByIndex(bossIdx, 450, 260, false, 0, 0, 0);
      world.activeBossRow = row;
      world.enemies.invulnTicks[row] = 0;
      world.enemies.bossPhase[row] = 3;
      world.enemies.shieldM[row] = 0;
      world.enemies.hpM[row] = 0.0001;
      world.enemies.hpE[row] = 0;
      world.enemies.maxHpM[row] = 1;
      world.enemies.maxHpE[row] = 0;
      world.damageEnemy(row, 1e9, 0, 0);
      expect(world.getAscendedWeaponCap()).toBe(Math.min(4, m));
    }

    tel = world.getHudTelemetry();
    expect(tel.ascendedWeaponCap).toBe(4);
    expect(tel.nextAscendedBossDepth).toBe(0);
  });

  it('enforces low-frequency hard floor on Ascended weapons and converts overflow fire-rate into damage', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4103, mode: 'arcade' });
    world.setPlayerCharacter('claude');
    world.reset('arcade');

    // Simulate extreme fire-rate stacking: Overdrive + 8 fire-rate evolution stacks + Lv30 Ascended Prism Cannon
    const prismIdx = cat.weaponById.get('weapon.prism_cannon')!;
    world.weaponStates[prismIdx]!.owned = true;
    world.weaponStates[prismIdx]!.enabled = true;
    world.weaponStates[prismIdx]!.level = 30;
    world.weaponStates[prismIdx]!.cooldown = 0;
    world.signatureLevel = 30;
    world.evolution.buffs.fireRateStacks = 8;
    world.overdriveTicks = 300;
    world.moonBuffTicks = 180;

    // Spawn a dummy enemy so Prism Cannon fires
    const dummyIdx = cat.enemyById.get('enemy.heavy_splitter') ?? 0;
    const row = world.spawnEnemyByIndex(dummyIdx, 450, 300, false, 0, 0, 0);
    world.enemies.hpM[row] = 1e12;
    world.enemies.hpE[row] = 0;
    world.enemies.maxHpM[row] = 1e12;
    world.enemies.maxHpE[row] = 0;

    let prismVolleysBefore = world.weaponStates[prismIdx]!.volleyCount;
    for (let t = 0; t < 180; t++) {
      world.step(IDLE);
    }
    const prismVolleysIn3Sec = world.weaponStates[prismIdx]!.volleyCount - prismVolleysBefore;
    // Hard floor is >= 175 ticks (~2.9s), so within 180 ticks Prism Cannon fires at most twice (initial + 1 cooldown)!
    expect(prismVolleysIn3Sec).toBeLessThanOrEqual(2);

    const tel = world.getHudTelemetry();
    const prismHud = tel.weapons[prismIdx]!;
    expect(prismHud.effectiveCdSec).toBeGreaterThanOrEqual(2.75);
    expect(tel.characterSignature.overflowDmgMul).toBeGreaterThan(1.2);
  });

  it('renders visible character-styled Touhou Options and fires distinct Bomb styles per character', () => {
    const cat = buildDefaultCatalog();
    const snap = createRenderSnapshot({
      sigils: 128,
      units: 128,
      beams: 256,
      allied: 1024,
      hostile: 512,
      orbitals: 32,
      pickups: 128,
    });

    // Test GPT (prism_beam Bomb + forward diamond options)
    const gptWorld = new GameWorld(cat, { seed: 4104, mode: 'touhou', touhouDifficulty: 'normal' });
    gptWorld.setPlayerCharacter('gpt');
    gptWorld.reset('touhou', 'normal');
    gptWorld.touhou.power = 4.0;
    gptWorld.touhou.stagePhase = 'wave_early';
    for (let t = 0; t < 20; t++) gptWorld.step(IDLE);
    gptWorld.publishSnapshot(snap);
    expect(snap.orbitals.count).toBe(4);

    // Trigger GPT prism_beam Bomb -> spawns BEAM_COLUMN!
    gptWorld.step({ ...IDLE, triggerOverdrive: true });
    let sawColumn = false;
    for (let b = 0; b < gptWorld.beams.pool.maxRow; b++) {
      if (gptWorld.beams.pool.alive[b] === 1 && gptWorld.beams.kind[b] === BEAM_COLUMN) sawColumn = true;
    }
    expect(sawColumn).toBe(true);

    // Test Grok (thunder_cross Bomb -> spawns BEAM_FRACTAL_ARC!)
    const grokWorld = new GameWorld(cat, { seed: 4105, mode: 'touhou', touhouDifficulty: 'normal' });
    grokWorld.setPlayerCharacter('grok');
    grokWorld.reset('touhou', 'normal');
    grokWorld.touhou.stagePhase = 'wave_early';
    grokWorld.step({ ...IDLE, triggerOverdrive: true });
    let sawArc = false;
    for (let b = 0; b < grokWorld.beams.pool.maxRow; b++) {
      if (grokWorld.beams.pool.alive[b] === 1 && grokWorld.beams.kind[b] === BEAM_FRACTAL_ARC) sawArc = true;
    }
    expect(sawArc).toBe(true);
  });

  it('persists playerCharacterId, signatureLevel, and runMilestonesCleared cleanly across Save/Load', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4106, mode: 'arcade' });
    world.setPlayerCharacter('grok');
    world.reset('arcade');
    world.depth = 55;
    world.signatureLevel = 14;
    const bossIdx = cat.enemyById.get('enemy.boss_prism_seraph') ?? 0;
    const row = world.spawnEnemyByIndex(bossIdx, 450, 260, false, 0, 0, 0);
    world.activeBossRow = row;
    world.enemies.invulnTicks[row] = 0;
    world.enemies.bossPhase[row] = 3;
    world.enemies.shieldM[row] = 0;
    world.enemies.hpM[row] = 0.0001;
    world.enemies.hpE[row] = 0;
    world.enemies.maxHpM[row] = 1;
    world.enemies.maxHpE[row] = 0;
    world.damageEnemy(row, 1e9, 0, 0);

    const saved = world.exportSaveState();
    const restored = new GameWorld(cat, { seed: 9999, mode: 'arcade' });
    expect(restored.importSaveState(saved)).toBe(true);
    expect(restored.playerCharacterId).toBe('grok');
    expect(restored.signatureLevel).toBe(14);
    expect(restored.getAscendedWeaponCap()).toBe(1);
  });

  it('auto-executes routine buffs by chosen buffStrategy without pausing, and only flags important branch evolutions', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4107, mode: 'arcade' });
    world.reset('arcade');
    expect(world.autoEvolutionMode).toBe('important');

    // Unlock all branches on owned starter weapon so only routine stat buffs remain
    for (let i = 0; i < cat.weapons.length; i++) {
      if (world.weaponStates[i]!.owned) {
        const allBits = (1 << cat.weapons[i]!.branches.length) - 1;
        world.weaponStates[i]!.branchMask = allBits;
      }
    }

    // Switch strategy to 'balanced' and grant 4 credits -> should silently auto-stack all 4 core buffs without pausing!
    world.setBuffStrategy('balanced');
    for (let k = 0; k < 4; k++) {
      world.evolution.grantCredit(1);
      world.step(IDLE);
      expect(world.paused).toBe(false);
      expect(world.getHudTelemetry().hasImportantEvolution).toBe(false);
    }
    const buffs = world.evolution.getBuffSummary();
    expect(buffs.damageStacks).toBe(1);
    expect(buffs.fireRateStacks).toBe(1);
    expect(buffs.grazeOverdriveStacks).toBe(1);
    expect(buffs.beamSplitStacks).toBe(1);

    // Switch strategy live to 'random' and confirm it also executes cleanly without pausing
    world.setBuffStrategy('random');
    world.evolution.grantCredit(1);
    world.step(IDLE);
    expect(world.paused).toBe(false);
    const totalAfter =
      world.evolution.buffs.damageStacks +
      world.evolution.buffs.fireRateStacks +
      world.evolution.buffs.grazeOverdriveStacks +
      world.evolution.buffs.beamSplitStacks;
    expect(totalAfter).toBe(5);
  });

  it('supports manual_hold GP strategy, manual +1/+5 upgrades, manual Overdrive Ascended refresh, and Boss Ascended Ceremony', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4108, mode: 'arcade' });
    world.reset('arcade');
    world.setAutoPlayPreset('manual_hold');
    world.gp.m = 5.0;
    world.gp.e = 4; // 50,000 GP

    // Under manual_hold, stepping 60 ticks must NOT auto-spend GP!
    const lvBefore = world.signatureLevel;
    for (let t = 0; t < 60; t++) world.step(IDLE);
    expect(world.signatureLevel).toBe(lvBefore);

    // Player manually upgrades Signature Main Weapon +3 levels!
    expect(world.manualUpgradeSignature(3)).toBe(3);
    expect(world.signatureLevel).toBe(lvBefore + 3);

    // Defeating Depth 50 Boss opens the celebratory 3-choice Boss Ascended Ceremony!
    world.depth = 50;
    const bossIdx = cat.enemyById.get('enemy.boss_prism_seraph') ?? 0;
    const row = world.spawnEnemyByIndex(bossIdx, 450, 260, false, 0, 0, 0);
    world.activeBossRow = row;
    world.enemies.invulnTicks[row] = 0;
    world.enemies.bossPhase[row] = 3;
    world.enemies.shieldM[row] = 0;
    world.enemies.hpM[row] = 0.0001;
    world.enemies.hpE[row] = 0;
    world.enemies.maxHpM[row] = 1;
    world.enemies.maxHpE[row] = 0;
    world.damageEnemy(row, 1e9, 0, 0);

    expect(world.paused).toBe(true);
    const choices = world.getHudTelemetry().pendingAscendedChoices;
    expect(choices).not.toBeNull();
    expect(choices!.length).toBe(3);

    // Picking choice 0 equips that Ascended weapon for FREE and resumes!
    const chosenId = choices![0]!.weaponId!;
    expect(world.chooseAscendedReward(0)).toBe(true);
    expect(world.paused).toBe(false);
    expect(world.getHudTelemetry().ascendedWeaponsEquipped).toBe(1);

    // Put the Ascended weapon on a long cooldown, then trigger Manual Overdrive -> refreshes cooldown + 3s magnet!
    const chosenIdx = cat.weaponById.get(chosenId)!;
    world.weaponStates[chosenIdx]!.cooldown = 210;
    world.overdriveEnergy = 100;
    expect(world.triggerOverdriveRitual(true)).toBe(true);
    expect(world.weaponStates[chosenIdx]!.cooldown).toBeLessThanOrEqual(14);
    expect(world.purifyMagnetTicks).toBeGreaterThanOrEqual(180);
  });
});
