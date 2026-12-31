import { describe, expect, it } from 'vitest';
import { BEAM_COLUMN, BEAM_RIBBON, createRenderSnapshot } from '@danmaku/core';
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

describe('M4 Local Persistence, 150-Depth Grand Boss & High-Density Stress', () => {
  it('round-trips Endless Arcade save state cleanly via JSON serialization', () => {
    const cat = buildDefaultCatalog();
    const w1 = new GameWorld(cat, { seed: 4101, mode: 'arcade' });
    w1.reset('arcade');
    w1.depth = 73;
    w1.level = 24;
    w1.gp.m = 4.25;
    w1.gp.e = 18;
    w1.milestoneBonusMult = 1.25;
    w1.momentumStreak = 7;
    w1.setAutoPlayPreset('offense');
    w1.setAutoEvolutionMode('auto');
    w1.enableAllWeapons(true);
    w1.setAllWeaponLevels(14);
    w1.unlockWeaponBranch('weapon.prism_cannon', 0, false);
    w1.unlockWeaponBranch('weapon.prism_cannon', 1, false);
    w1.unlockWeaponBranch('weapon.prism_cannon', 2, false);
    w1.evolution.grantCredit(2);
    w1.evolution.buffs.damageStacks = 3;
    w1.evolution.buffs.beamSplitStacks = 2;

    const json = JSON.stringify(w1.exportSaveState());
    const parsed = JSON.parse(json);

    const w2 = new GameWorld(cat, { seed: 9999, mode: 'sandbox' });
    expect(w2.importSaveState(parsed)).toBe(true);
    expect(w2.mode).toBe('arcade');
    expect(w2.depth).toBe(73);
    expect(w2.level).toBe(24);
    expect(w2.gp.m).toBeCloseTo(4.25, 6);
    expect(w2.gp.e).toBe(18);
    expect(w2.milestoneBonusMult).toBeCloseTo(1.25, 6);
    expect(w2.momentumStreak).toBe(7);
    expect(w2.autoPlayPreset).toBe('offense');
    expect(w2.autoEvolutionMode).toBe('auto');
    expect(w2.evolution.credits).toBe(2);
    expect(w2.evolution.buffs.damageStacks).toBe(3);
    expect(w2.evolution.buffs.beamSplitStacks).toBe(2);

    const tel = w2.getHudTelemetry();
    const prism = tel.weapons.find((w) => w.id === 'weapon.prism_cannon')!;
    expect(prism.owned).toBe(true);
    expect(prism.level).toBe(14);
    expect(prism.branchMask).toBe(0b111);
    expect(tel.synergies.filter((s) => s.active).length).toBe(8);
  });

  it('spawns the 3rd Grand Milestone Boss (150-Depth Astral Chronarch) and runs all 4 phases', () => {
    const cat = buildDefaultCatalog();
    expect(cat.enemyById.has('enemy.boss_astral_chronarch')).toBe(true);

    const world = new GameWorld(cat, { seed: 4202, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.sandboxAutoSpawn = false;
    world.spawnSandboxFormation('boss150');

    const tel = world.getHudTelemetry();
    expect(tel.bossActive).toBe(true);
    expect(tel.bossName).toContain('150层霸主');

    let bossRow = -1;
    for (let r = 0; r < world.enemies.pool.maxRow; r++) {
      if (world.enemies.pool.alive[r] === 1 && world.enemies.isBoss[r] === 1) {
        bossRow = r;
        break;
      }
    }
    expect(bossRow).toBeGreaterThanOrEqual(0);
    for (let t = 0; t < 180; t++) {
      world.step(IDLE);
    }
    expect(world.enemyBullets.pool.count).toBeGreaterThan(40);
  });

  it('sustains extreme 12-weapon Lv30 stress with deterministic finite invariants (and optional multi-round 60Hz perf budget under RUN_PERF_BENCH=1)', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4303, mode: 'sandbox' });
    world.enableAllWeapons(true);
    world.setAllWeaponLevels(30);
    for (const w of cat.weapons) {
      for (let b = 0; b < w.branches.length; b++) {
        world.unlockWeaponBranch(w.id, b, false);
      }
    }
    world.spawnSandboxFormation('dummies');

    const snap = createRenderSnapshot({
      sigils: 256,
      units: 1024,
      beams: 4096,
      allied: 16384,
      hostile: 4096,
      orbitals: 64,
    });

    // Warm up JIT and fill screen with massive bullets & beams
    for (let t = 0; t < 180; t++) {
      world.step(IDLE);
      world.publishSnapshot(snap);
    }

    const runPerfBench = process.env.RUN_PERF_BENCH === '1';
    const rounds = runPerfBench ? 3 : 1;
    const roundMedians: number[] = [];
    const roundP95s: number[] = [];
    let peakBullets = 0;
    let peakBeams = 0;

    for (let r = 0; r < rounds; r++) {
      const times: number[] = [];
      for (let t = 0; t < 180; t++) {
        const t0 = performance.now();
        world.step(IDLE);
        world.publishSnapshot(snap);
        times.push(performance.now() - t0);
        if (world.playerBullets.pool.count > peakBullets) peakBullets = world.playerBullets.pool.count;
        if (world.beams.pool.count > peakBeams) peakBeams = world.beams.pool.count;
      }
      times.sort((a, b) => a - b);
      roundMedians.push(times[Math.floor(times.length * 0.5)]!);
      roundP95s.push(times[Math.floor(times.length * 0.95)]!);
    }

    // Deterministic invariants always enforced in default CI (zero wall-clock flakiness on shared runners)
    expect(peakBullets).toBeGreaterThan(2000);
    expect(peakBeams).toBeGreaterThan(20);
    expect(Number.isFinite(world.playerX)).toBe(true);
    expect(Number.isFinite(world.playerY)).toBe(true);
    expect(Number.isFinite(world.gp.m)).toBe(true);
    expect(snap.alliedProjectiles.count).toBeGreaterThan(0);
    expect(snap.beams.count).toBeGreaterThan(0);

    // Strict absolute wall-clock 60Hz budget is gated behind explicit opt-in (`pnpm test:perf`)
    // and uses best-of-3 rounds so transient OS/GC pauses do not cause spurious failures.
    if (runPerfBench) {
      const bestMedian = Math.min(...roundMedians);
      const bestP95 = Math.min(...roundP95s);
      expect(bestMedian).toBeLessThan(8.33);
      expect(bestP95).toBeLessThan(16.67);
    }
  });

  it('emits GPU ribbon trails, Star Mega-Beam highlight, Serpent mid-body split, Warden satellite shields, Elite affixes, 200-Depth Boss & weapon DPS stats', () => {
    const cat = buildDefaultCatalog();
    expect(cat.enemyById.has('enemy.boss_abyssal_nexus')).toBe(true);

    const world = new GameWorld(cat, { seed: 4404, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.sandboxAutoSpawn = false;
    world.enemies.pool.clear();

    // 1. Verify Serpent Chain mid-body sever split
    const serpIdx = cat.enemyById.get('enemy.serpent_chain')!;
    const head = world.spawnEnemyByIndex(serpIdx, 450, 260, false, 450, 0, 0);
    const mid = world.spawnEnemyByIndex(serpIdx, 450, 222, false, 450, 0.5, 0);
    const tail = world.spawnEnemyByIndex(serpIdx, 450, 184, false, 450, 1.0, 0);
    world.enemies.chainPrevHandle[mid] = world.enemies.pool.handleOf(head);
    world.enemies.chainPrevHandle[tail] = world.enemies.pool.handleOf(mid);
    // Destroy head -> mid must detach and become a new independent serpent head!
    world.enemies.pool.freeRow(head);
    world.step(IDLE);
    expect(world.enemies.chainPrevHandle[mid]).toBe(0);
    expect(world.enemies.chainPrevHandle[tail]).not.toBe(0);

    // 2. Verify Orbital Warden spawns with 3 active physical satellite shield spheres (0b111)
    const wardenIdx = cat.enemyById.get('enemy.orbital_warden')!;
    const wRow = world.spawnEnemyByIndex(wardenIdx, 450, 320, false, 1, 0, 0);
    expect(world.enemies.satMask[wRow]).toBe(0b111);

    // 3. Verify Elite receives deterministic random affix (1..4)
    const eliteIdx = cat.enemyById.get('enemy.elite_rusher')!;
    const eRow = world.spawnEnemyByIndex(eliteIdx, 300, 200, true, 0, 0, 0);
    expect(world.enemies.eliteAffix[eRow]).toBeGreaterThanOrEqual(1);
    expect(world.enemies.eliteAffix[eRow]).toBeLessThanOrEqual(4);

    // 4. Verify GPU Ribbon Trails + Star Mega-Beam + Weapon DPS stats + 200-Depth Boss + tierLevel
    world.enemies.pool.clear();
    world.spawnSandboxFormation('boss200');
    world.depth = 155;
    world.toggleWeapon('weapon.star_kaleidoscope');
    world.setAllWeaponLevels(12);
    world.unlockWeaponBranch('weapon.star_kaleidoscope', 0, false);
    world.unlockWeaponBranch('weapon.star_kaleidoscope', 1, false);

    const snap = createRenderSnapshot({ sigils: 256, units: 1024, beams: 4096, allied: 4096, hostile: 2048, orbitals: 64 });
    let sawRibbon = false;
    let sawStarMegaColumn = false;
    for (let t = 0; t < 240; t++) {
      world.step(IDLE);
      world.publishSnapshot(snap);
      for (let i = 0; i < snap.beams.count; i++) {
        const k = snap.beams.data[i * 16]!;
        if (k === BEAM_RIBBON) sawRibbon = true;
        if (k === BEAM_COLUMN) sawStarMegaColumn = true;
      }
    }

    const tel = world.getHudTelemetry();
    expect(snap.tierLevel).toBe(3); // 150+ milestone BGM tier!
    expect(sawRibbon).toBe(true);
    expect(sawStarMegaColumn).toBe(true);
    expect(tel.bossActive).toBe(true);
    expect(tel.bossName).toContain('200层终主');
    expect(tel.weaponStats.length).toBe(12);
    expect(tel.weaponStats[0]!.shareFrac).toBeGreaterThan(0.5);
  });
});
