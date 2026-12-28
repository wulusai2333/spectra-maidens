import { describe, expect, it } from 'vitest';
import { ARENA_HEIGHT, ARENA_WIDTH, BEAM_FRACTAL_ARC, BEAM_REFRACT, createRenderSnapshot, SHAPE_STAR5 } from '@danmaku/core';
import { ContentRegistry, GameWorld, registerBuiltinEmitters, registerBuiltinMotions, type PlayerInputState } from '@danmaku/engine';
import { buildDefaultCatalog, registerBulletRecipes, registerEnemies, registerSynergies, registerVisualCatalog, registerWeapons } from '@danmaku/content';

const IDLE_INPUT: PlayerInputState = {
  moveX: 0,
  moveY: 0,
  focus: false,
  dragActive: false,
  dragDeltaX: 0,
  dragDeltaY: 0,
  triggerOverdrive: false,
};

describe('M0+M1 Engine Determinism, Cascading Prism / Fractal Arc & Decoupling Litmus', () => {
  it('runs bit-identical deterministic double runs with same seed', () => {
    const cat = buildDefaultCatalog();
    const w1 = new GameWorld(cat, { seed: 777, mode: 'sandbox' });
    const w2 = new GameWorld(cat, { seed: 777, mode: 'sandbox' });
    w1.enableAllWeapons(true);
    w2.enableAllWeapons(true);

    for (let t = 0; t < 240; t++) {
      w1.step(IDLE_INPUT);
      w2.step(IDLE_INPUT);
    }

    expect(w1.digest()).toBe(w2.digest());
    expect(w1.totalKills).toBe(w2.totalKills);
    expect(w1.totalDamage.m).toBeCloseTo(w2.totalDamage.m, 10);
    expect(w1.totalDamage.e).toBe(w2.totalDamage.e);
  });

  it('fires Refracting Prism Cannon multi-tier beams and damages multiple targets', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 101, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.toggleWeapon('weapon.prism_cannon');
    world.setAllWeaponLevels(15);
    world.spawnSandboxFormation('dummies');

    let sawRefractBeams = 0;
    let sawDeepSplit = false;
    for (let t = 0; t < 60; t++) {
      world.step(IDLE_INPUT);
      for (let r = 0; r < world.beams.pool.maxRow; r++) {
        if (world.beams.pool.alive[r] === 0) continue;
        if (world.beams.kind[r] === BEAM_REFRACT) {
          sawRefractBeams++;
          if (world.beams.depthTier[r]! >= 2) sawDeepSplit = true;
        }
      }
    }

    expect(sawRefractBeams).toBeGreaterThan(10);
    expect(sawDeepSplit).toBe(true);
    expect(world.totalDamage.m).toBeGreaterThan(0);
  });

  it('strictly keeps all Prism refraction & Arc lightning endpoints inside visible arena bounds even near edges or with off-screen spawns', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 109, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.sandboxAutoSpawn = false;
    world.enemies.pool.clear();
    world.toggleWeapon('weapon.prism_cannon');
    world.toggleWeapon('weapon.arc_cannon');
    world.toggleWeapon('weapon.aegis_pulse');
    world.setAllWeaponLevels(15);
    world.unlockWeaponBranch('weapon.prism_cannon', 0, false);
    world.unlockWeaponBranch('weapon.prism_cannon', 1, false);
    world.unlockWeaponBranch('weapon.prism_cannon', 2, false);

    // Spawn 1 enemy right next to top-left edge + 2 off-screen enemies above/left of arena!
    const dummyIdx = cat.enemyById.get('enemy.sandbox_crystal')!;
    world.spawnEnemyByIndex(dummyIdx, 24, 30, false, 24, 30, 0);
    world.spawnEnemyByIndex(dummyIdx, -80, 120, false, -80, 120, 0);
    world.spawnEnemyByIndex(dummyIdx, 400, -180, false, 400, -180, 0);

    let checkedBeams = 0;
    for (let t = 0; t < 80; t++) {
      world.step(IDLE_INPUT);
      for (let r = 0; r < world.beams.pool.maxRow; r++) {
        if (world.beams.pool.alive[r] === 0) continue;
        const k = world.beams.kind[r]!;
        if (k !== BEAM_REFRACT && k !== BEAM_FRACTAL_ARC) continue;
        checkedBeams++;
        expect(world.beams.x1[r]!).toBeGreaterThanOrEqual(0);
        expect(world.beams.x1[r]!).toBeLessThanOrEqual(ARENA_WIDTH);
        expect(world.beams.y1[r]!).toBeGreaterThanOrEqual(0);
        expect(world.beams.y1[r]!).toBeLessThanOrEqual(ARENA_HEIGHT);
        expect(world.beams.x2[r]!).toBeGreaterThanOrEqual(0);
        expect(world.beams.x2[r]!).toBeLessThanOrEqual(ARENA_WIDTH);
        expect(world.beams.y2[r]!).toBeGreaterThanOrEqual(0);
        expect(world.beams.y2[r]!).toBeLessThanOrEqual(ARENA_HEIGHT);
      }
    }
    expect(checkedBeams).toBeGreaterThan(10);
  });

  it('fires High-Voltage Arc Cannon multi-branch fractal lightning and electrifies targets', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 202, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.toggleWeapon('weapon.arc_cannon');
    world.setAllWeaponLevels(15);
    world.spawnSandboxFormation('dummies');

    let sawTeslaArcs = 0;
    let sawShockedEnemy = false;
    for (let t = 0; t < 60; t++) {
      world.step(IDLE_INPUT);
      for (let r = 0; r < world.beams.pool.maxRow; r++) {
        if (world.beams.pool.alive[r] === 1 && world.beams.kind[r] === BEAM_FRACTAL_ARC) {
          sawTeslaArcs++;
        }
      }
      for (let e = 0; e < world.enemies.pool.maxRow; e++) {
        if (world.enemies.pool.alive[e] === 1 && world.enemies.shockTicks[e]! > 0) {
          sawShockedEnemy = true;
        }
      }
    }

    expect(sawTeslaArcs).toBeGreaterThan(8);
    expect(sawShockedEnemy).toBe(true);
    expect(world.totalDamage.m).toBeGreaterThan(0);
  });

  it('activates Shift Focus Mode at 45% movement speed and publishes focus state cleanly', () => {
    const cat = buildDefaultCatalog();
    const wNormal = new GameWorld(cat, { seed: 9, mode: 'sandbox' });
    const wFocus = new GameWorld(cat, { seed: 9, mode: 'sandbox' });
    const x0 = wNormal.playerX;

    wNormal.step({ ...IDLE_INPUT, moveX: 1, focus: false });
    wFocus.step({ ...IDLE_INPUT, moveX: 1, focus: true });

    const dxNormal = wNormal.playerX - x0;
    const dxFocus = wFocus.playerX - x0;
    expect(dxFocus / dxNormal).toBeCloseTo(0.45, 5);

    const snap = createRenderSnapshot({ sigils: 64, units: 128, beams: 256, allied: 512, hostile: 512, orbitals: 32 });
    wFocus.publishSnapshot(snap);
    expect(snap.avatar.focusActive).toBe(true);
  });

  it('Litmus Test: swapping VisualRecipe has ZERO effect on simulation digest', () => {
    const buildWithVisualOverride = (override: boolean) => {
      const reg = new ContentRegistry();
      registerBuiltinMotions(reg);
      registerBuiltinEmitters(reg);
      registerVisualCatalog(reg);
      if (override) {
        reg.registerVisual({
          id: 'vis.sakura_petal',
          shape: SHAPE_STAR5,
          coreColor: 0x00ff00,
          rimColor: 0x00ffff,
          glow: 2.0,
          scaleX: 3.0,
          scaleY: 3.0,
        });
      }
      registerBulletRecipes(reg);
      registerWeapons(reg);
      registerSynergies(reg);
      registerEnemies(reg);
      return reg.compile();
    };

    const wA = new GameWorld(buildWithVisualOverride(false), { seed: 303, mode: 'sandbox' });
    const wB = new GameWorld(buildWithVisualOverride(true), { seed: 303, mode: 'sandbox' });
    wA.enableAllWeapons(true);
    wB.enableAllWeapons(true);
    for (let t = 0; t < 180; t++) {
      wA.step(IDLE_INPUT);
      wB.step(IDLE_INPUT);
    }
    expect(wA.digest()).toBe(wB.digest());
  });
});
