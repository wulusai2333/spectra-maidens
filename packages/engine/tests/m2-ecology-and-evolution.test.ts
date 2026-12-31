import { describe, expect, it } from 'vitest';
import { BEAM_TELEGRAPH } from '@danmaku/core';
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

describe('M2 Enemy Ecology, 5-Beat Director, Evolution 3-Choice & AFK Endless', () => {
  it('compiles all 18+ mechanical enemies and 2 Grand Milestone Bosses', () => {
    const cat = buildDefaultCatalog();
    expect(cat.enemies.length).toBeGreaterThanOrEqual(18);
    expect(cat.enemyById.has('enemy.rail_sniper')).toBe(true);
    expect(cat.enemyById.has('enemy.phalanx_shield')).toBe(true);
    expect(cat.enemyById.has('enemy.aura_commander')).toBe(true);
    expect(cat.enemyById.has('enemy.rift_portal')).toBe(true);
    expect(cat.enemyById.has('enemy.blink_phantom')).toBe(true);
    expect(cat.enemyById.has('enemy.boss_prism_seraph')).toBe(true);
    expect(cat.enemyById.has('enemy.boss_eclipse_sovereign')).toBe(true);
  });

  it('emits crimson BEAM_TELEGRAPH warning lines from Rail Snipers and summons from Rift Portals', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 404, mode: 'sandbox' });
    world.enableAllWeapons(false); // Keep enemies alive to observe their mechanics cleanly
    world.sandboxAutoSpawn = false;
    world.enemies.pool.clear();

    const sniperIdx = cat.enemyById.get('enemy.rail_sniper')!;
    const portalIdx = cat.enemyById.get('enemy.rift_portal')!;
    world.spawnEnemyByIndex(sniperIdx, 300, 220, false, 300, 220, 0);
    world.spawnEnemyByIndex(portalIdx, 600, 220, false, 600, 220, 0);

    let sawTelegraph = false;
    let maxEnemies = 2;
    for (let t = 0; t < 200; t++) {
      world.step(IDLE);
      if (world.enemies.pool.count > maxEnemies) maxEnemies = world.enemies.pool.count;
      for (let b = 0; b < world.beams.pool.maxRow; b++) {
        if (world.beams.pool.alive[b] === 1 && world.beams.kind[b] === BEAM_TELEGRAPH) {
          sawTelegraph = true;
        }
      }
    }

    expect(sawTelegraph).toBe(true);
    expect(maxEnemies).toBeGreaterThan(2); // Portal summoned swarmers!
  });

  it('guarantees Boss completes all 4 phases with invuln transitions, wide danmaku, and >= 60s showtime even under infinite DPS', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 505, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.sandboxAutoSpawn = false;
    world.spawnSandboxFormation('boss100');

    let bossRow = -1;
    for (let r = 0; r < world.enemies.pool.maxRow; r++) {
      if (world.enemies.pool.alive[r] === 1 && world.enemies.isBoss[r] === 1) {
        bossRow = r;
        break;
      }
    }
    expect(bossRow).toBeGreaterThanOrEqual(0);
    expect(world.enemies.invulnTicks[bossRow]!).toBeGreaterThan(0); // Entrance invuln!

    const maxM = world.enemies.maxHpM[bossRow]!;
    const maxE = world.enemies.maxHpE[bossRow]!;
    const seenPhases = new Set<number>();
    let invulnTransitions = 0;
    let peakEnemyBullets = 0;
    let deathTick = -1;

    // Bombard Boss with gigantic 100x maxHP damage EVERY single tick to stress-test the 60s floor!
    for (let t = 1; t <= 4800; t++) {
      world.step(IDLE);
      if (world.enemies.pool.alive[bossRow] === 1) {
        seenPhases.add(world.enemies.bossPhase[bossRow]!);
        const wasInvuln = world.enemies.invulnTicks[bossRow]! > 0;
        world.damageEnemy(bossRow, maxM, maxE + 2, 0);
        if (!wasInvuln && world.enemies.invulnTicks[bossRow]! > 0) {
          invulnTransitions++;
        }
        if (world.enemyBullets.pool.count > peakEnemyBullets) {
          peakEnemyBullets = world.enemyBullets.pool.count;
        }
      } else {
        deathTick = t;
        break;
      }
    }

    expect(seenPhases).toEqual(new Set([0, 1, 2, 3])); // All 4 phases guaranteed!
    expect(invulnTransitions).toBe(3); // 3 invulnerable phase transitions (0->1, 1->2, 2->3)!
    expect(deathTick).toBeGreaterThanOrEqual(3600); // >= 60.0 seconds (1 full minute!)
    expect(peakEnemyBullets).toBeGreaterThanOrEqual(80); // Wide danmaku coverage!
  });

  it('guarantees Elite completes 2 phases with transition invuln and >= 10s showtime even under infinite DPS', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 515, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.sandboxAutoSpawn = false;
    world.enemies.pool.clear();

    const eliteIdx = cat.enemyById.get('enemy.elite_artillery')!;
    const row = world.spawnEnemyByIndex(eliteIdx, 450, 240, true, 450, 240, 0);
    expect(row).toBeGreaterThanOrEqual(0);
    const maxM = world.enemies.maxHpM[row]!;
    const maxE = world.enemies.maxHpE[row]!;

    const seenPhases = new Set<number>();
    let sawMidInvuln = false;
    let deathTick = -1;

    for (let t = 1; t <= 900; t++) {
      world.step(IDLE);
      if (world.enemies.pool.alive[row] === 1) {
        seenPhases.add(world.enemies.bossPhase[row]!);
        const wasInvuln = world.enemies.invulnTicks[row]! > 0;
        world.damageEnemy(row, maxM, maxE + 2, 0);
        if (!wasInvuln && world.enemies.invulnTicks[row]! > 0) {
          sawMidInvuln = true;
        }
      } else {
        deathTick = t;
        break;
      }
    }

    expect(seenPhases).toEqual(new Set([0, 1])); // Both phases guaranteed!
    expect(sawMidInvuln).toBe(true); // 1.0s invuln at 50% HP!
    expect(deathTick).toBeGreaterThanOrEqual(600); // >= 10.0 seconds!
  });

  it('stacks Evolution branches cumulatively without ever overwriting or re-offering unlocked branches', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 606, mode: 'arcade' });
    world.reset('arcade');
    // Reach Depth 8 so a 2nd sub-weapon slot is unlocked under Incremental v3 rules
    world.depth = 8;
    // Equip a 2nd sub-weapon so there are multiple un-unlocked evolution branches to stack!
    world.unlockWeaponBranch('weapon.crimson_seeker', 0, false);

    // Repeatedly grant & pick evolution choices — verify branch bits ONLY grow monotonically and never repeat!
    const pickedBranchIds = new Set<string>();
    for (let round = 0; round < 6; round++) {
      expect(world.openEvolutionModal(true)).toBe(true);
      expect(world.paused).toBe(true);
      const choices = world.getHudTelemetry().pendingEvolutionChoices!;
      expect(choices.length).toBe(3);

      // Assert no already-unlocked branch is ever re-offered!
      for (const c of choices) {
        if (c.kind === 'branch_promote') {
          expect(pickedBranchIds.has(c.choiceId)).toBe(false);
        }
      }

      const prevMasks = world.getHudTelemetry().weapons.map((w) => w.branchMask);
      const chosen = choices[0]!;
      if (chosen.kind === 'branch_promote') pickedBranchIds.add(chosen.choiceId);

      expect(world.chooseEvolution(0)).toBe(true);
      expect(world.paused).toBe(false);

      // Every previously set branch bit must STILL be set (cumulative, zero overwrite!)
      const nextMasks = world.getHudTelemetry().weapons.map((w) => w.branchMask);
      for (let i = 0; i < prevMasks.length; i++) {
        expect((nextMasks[i]! & prevMasks[i]!) === prevMasks[i]!).toBe(true);
      }
    }
    expect(pickedBranchIds.size).toBeGreaterThanOrEqual(2);
  });

  it('calibrates enemy durability so Sandbox bosses and heavy squads survive multiple seconds under Lv15 fire', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 909, mode: 'sandbox' });
    world.reset('sandbox');
    world.enableAllWeapons(true);
    world.setAllWeaponLevels(15);
    world.sandboxAutoSpawn = false;
    world.spawnSandboxFormation('boss100');

    // Run 120 ticks (2 full seconds) under all 8 Lv15 weapons — Boss must STILL be alive to showcase its phase patterns!
    for (let t = 0; t < 120; t++) {
      world.step(IDLE);
    }
    const tel = world.getHudTelemetry();
    expect(tel.bossActive).toBe(true);
    expect(tel.bossHpFrac).toBeGreaterThan(0.15);
  });

  it('never spawn-camps Boss danmaku even when Singularity, Spirit Orbs, and Overdrive are all active', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 919, mode: 'sandbox' });
    world.reset('sandbox');
    world.enableAllWeapons(true);
    world.setAllWeaponLevels(15);
    world.sandboxAutoSpawn = false;
    world.spawnSandboxFormation('boss100');

    let peakEnemyBullets = 0;
    let bulletsBelowMidArena = 0;
    for (let t = 0; t < 360; t++) {
      world.step(IDLE);
      if (world.enemyBullets.pool.count > peakEnemyBullets) {
        peakEnemyBullets = world.enemyBullets.pool.count;
      }
      for (let b = 0; b < world.enemyBullets.pool.maxRow; b++) {
        if (world.enemyBullets.pool.alive[b] === 1 && world.enemyBullets.y[b]! > 600) {
          bulletsBelowMidArena++;
        }
      }
    }

    expect(peakEnemyBullets).toBeGreaterThanOrEqual(60);
    expect(bulletsBelowMidArena).toBeGreaterThan(20); // Boss danmaku actually sweeps down across the arena!
  });

  it('AFK Endless Arcade progresses depth, levels up, and auto-grows with zero input', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 808, mode: 'arcade' });
    world.reset('arcade');

    for (let t = 0; t < 4800; t++) {
      if (world.evolution.credits > 0) {
        world.openEvolutionModal(false);
        world.chooseEvolution(0);
      }
      world.step(IDLE);
    }

    expect(world.totalKills).toBeGreaterThan(20);
    expect(world.depth).toBeGreaterThanOrEqual(2);
    expect(world.level).toBeGreaterThanOrEqual(2);
    expect(Number.isFinite(world.gp.m)).toBe(true);
  });
});
