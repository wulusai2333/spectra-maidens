import { describe, expect, it } from 'vitest';
import { ARENA_HEIGHT, createRenderSnapshot } from '@danmaku/core';
import {
  ALL_TOUHOU_SPELLS,
  GameWorld,
  PICKUP_BOMB_PIECE,
  PICKUP_GP_ORB,
  PICKUP_LIFE_PIECE,
  PICKUP_POWER_BIG,
  PICKUP_PURIFY_ORB,
  TOUHOU_DEATHBOMB_TICKS,
  TOUHOU_STAGE_SCRIPTS,
  type PlayerInputState,
} from '@danmaku/engine';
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

describe('Three-Pillar Modes: Incremental v2, Touhou 6-Stage STG, Pickups, Prestige & P0 Regressions', () => {
  it('enforces the confirmed 6-stage Q-tier Boss lineup (doubao -> glm -> grok -> claude -> gemini -> gpt) and 18 Spell Cards', () => {
    expect(TOUHOU_STAGE_SCRIPTS.map((s) => s.bossCharacterId)).toEqual([
      'doubao',
      'glm',
      'grok',
      'claude',
      'gemini',
      'gpt',
    ]);
    expect(TOUHOU_STAGE_SCRIPTS.every((s) => s.bossTier === 'q')).toBe(true);
    expect(ALL_TOUHOU_SPELLS.length).toBe(18);
  });

  it('isolates Lab (sandbox) kills & milestones from formal career statistics', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 7001, mode: 'sandbox' });
    world.enableAllWeapons(true);
    world.setAllWeaponLevels(20);
    world.spawnSandboxFormation('mixed');
    for (let t = 0; t < 240; t++) world.step(IDLE);
    expect(world.totalKills).toBeGreaterThan(0);
    const tel = world.getHudTelemetry();
    expect(tel.career.totalKillsAllTime).toBe(0);
    expect(tel.career.milestonesCleared.length).toBe(0);
  });

  it('Incremental v2: never retreats depth, stacks hit Debuff, triggers N=5 Ceasefire then recovers cleanly, and cleanses on Overdrive', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 7002, mode: 'arcade' });
    world.reset('arcade');
    world.depth = 12;
    world.enableAllWeapons(false);
    const eBulletIdx = cat.bulletById.get('bullet.enemy_red_orb')!;

    // Helper to spawn a hostile bullet directly on top of player hitbox
    const hitPlayerOnce = () => {
      const row = world.enemyBullets.pool.alloc();
      expect(row).toBeGreaterThanOrEqual(0);
      world.enemyBullets.x[row] = world.playerX;
      world.enemyBullets.y[row] = world.playerY;
      world.enemyBullets.vx[row] = 0;
      world.enemyBullets.vy[row] = 0;
      world.enemyBullets.radius[row] = 10;
      world.enemyBullets.ttl[row] = 60;
      world.enemyBullets.age[row] = 0;
      world.enemyBullets.recipeId[row] = eBulletIdx;
      world.enemyBullets.visualId[row] = cat.bullets[eBulletIdx]!.visualIndex;
      world.enemyBullets.flags[row] = 0;
      world.invulnTicks = 0;
      world.step(IDLE);
    };

    for (let h = 1; h <= 4; h++) {
      hitPlayerOnce();
      expect(world.hitWarnCount).toBe(h);
      expect(world.ceasefireTicks).toBe(0);
      expect(world.depth).toBe(12); // NEVER retreats!
    }

    // 5th hit triggers 3.0s (180 ticks) Ceasefire!
    hitPlayerOnce();
    expect(world.hitWarnCount).toBe(5);
    expect(world.ceasefireTicks).toBeGreaterThan(150);
    expect(world.depth).toBe(12);

    // Weapons must not fire during ceasefire
    world.enableAllWeapons(true);
    world.playerBullets.pool.clear();
    world.step(IDLE);
    expect(world.playerBullets.pool.count).toBe(0);

    // Advance through ceasefire -> auto-recovers hitWarnCount back to 0!
    for (let t = 0; t < 200; t++) world.step(IDLE);
    expect(world.ceasefireTicks).toBe(0);
    expect(world.hitWarnCount).toBe(0);
    expect(world.depth).toBeGreaterThanOrEqual(12);

    // Overdrive cleanse removes 1 stack immediately
    world.hitWarnCount = 2;
    world.overdriveEnergy = 100;
    expect(world.triggerOverdriveRitual()).toBe(true);
    expect(world.hitWarnCount).toBe(1);
  });

  it('Incremental v2: supports Farm Current Depth, Shared Pickups (GP + Purify orbs), and Prism Rebirth Prestige persistence', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 7003, mode: 'arcade' });
    world.reset('arcade');
    world.setFarmCurrentDepth(true);
    world.depth = 52;
    world.depthKills = 9999;
    world.depthStayTicks = 9999;
    world.step(IDLE);
    expect(world.depth).toBe(52); // Held by farmCurrentDepth!

    // Spawn GP Orb near bottom -> auto-magnets to player cleanly without despawning
    const gpBefore = world.gp.m;
    world.pickups.spawn(PICKUP_GP_ORB, world.playerX, ARENA_HEIGHT - 30, 0, 120, 5, 2);
    world.hitWarnCount = 3;
    world.pickups.spawn(PICKUP_PURIFY_ORB, world.playerX, world.playerY - 10, 0, 0, 1, 0);
    for (let t = 0; t < 160; t++) world.step(IDLE);
    expect(world.gp.m > gpBefore || world.gp.e > 0).toBe(true);
    expect(world.hitWarnCount).toBe(2); // Cleansed by Purify orb!
    expect(world.purifyMagnetTicks).toBeGreaterThan(0);

    // Perform Prestige Rebirth at Depth 52 -> earns shards, resets depth to 1, allows buying hit_tolerance (N: 5 -> 6)
    const earned = world.performPrestigeRebirth();
    expect(earned).toBeGreaterThanOrEqual(2);
    expect(world.depth).toBe(1);
    expect(world.prestige.shards).toBe(earned);
    expect(world.prestige.rebirthCount).toBe(1);

    // Ensure enough shards to test upgrade & save/load round-trip
    world.prestige.shards = 20;
    expect(world.buyPrestigeUpgrade('hit_tolerance')).toBe(true);
    expect(world.getHudTelemetry().hitWarnMax).toBe(6);

    const saved = world.exportSaveState();
    const w2 = new GameWorld(cat, { seed: 7004, mode: 'sandbox' });
    expect(w2.importSaveState(saved)).toBe(true);
    expect(w2.prestige.rebirthCount).toBe(1);
    expect(w2.prestige.upgrades.hit_tolerance).toBe(1);
    expect(w2.getHudTelemetry().hitWarnMax).toBe(6);
  });

  it('Touhou Mode: supports 4 difficulties, 10-frame Deathbomb rescue, 4-stage Miss, 3-piece Extends, Continue, and Spell Practice', () => {
    const cat = buildDefaultCatalog();
    const easyWorld = new GameWorld(cat, { seed: 7010, mode: 'touhou', touhouDifficulty: 'easy' });
    expect(easyWorld.touhou.lives).toBe(4);
    expect(easyWorld.touhou.bombs).toBe(3);

    const world = new GameWorld(cat, { seed: 7011, mode: 'touhou', touhouDifficulty: 'normal' });
    expect(world.touhou.lives).toBe(3);
    expect(world.touhou.bombs).toBe(3);
    expect(world.touhou.power).toBe(1.0);

    // Collect Power -> raises power up to 4.00
    for (let i = 0; i < 6; i++) {
      world.pickups.spawn(PICKUP_POWER_BIG, world.playerX, world.playerY, 0, 0, 0.5, 0);
    }
    world.step(IDLE);
    expect(world.touhou.power).toBe(4.0);

    // Collect 3 Life Pieces -> +1 Life Extend; 3 Bomb Pieces -> +1 Bomb!
    for (let i = 0; i < 3; i++) world.pickups.spawn(PICKUP_LIFE_PIECE, world.playerX, world.playerY, 0, 0, 1, 0);
    for (let i = 0; i < 3; i++) world.pickups.spawn(PICKUP_BOMB_PIECE, world.playerX, world.playerY, 0, 0, 1, 0);
    world.step(IDLE);
    expect(world.touhou.lives).toBe(4);
    expect(world.touhou.bombs).toBe(4);

    // Trigger Deathbomb window & rescue with Bomb inside 10 frames -> NO life lost!
    world.touhou.deathbombTicks = TOUHOU_DEATHBOMB_TICKS;
    world.step({ ...IDLE, triggerOverdrive: true });
    expect(world.touhou.deathbombTicks).toBe(0);
    expect(world.touhou.lives).toBe(4); // Saved!
    expect(world.touhou.bombs).toBe(3); // Consumed 1 Bomb!

    // Missed Deathbomb -> loses 1 life, drops 0.50 Power, enters bottom respawn fly-in!
    world.touhou.bombActiveTicks = 0;
    world.invulnTicks = 0;
    world.touhou.deathbombTicks = 1;
    world.step(IDLE);
    expect(world.touhou.lives).toBe(3);
    expect(world.touhou.power).toBeCloseTo(3.5, 2);
    expect(world.touhou.respawnFlyTicks).toBeGreaterThan(0);

    // Exhaust lives -> Game Over -> Continue restores 4.00 Power and marks continued=true
    world.touhou.lives = 1;
    world.touhou.respawnFlyTicks = 0;
    world.invulnTicks = 0;
    world.touhou.deathbombTicks = 1;
    world.step(IDLE);
    expect(world.touhou.stagePhase).toBe('game_over');
    expect(world.continueTouhouRun()).toBe(true);
    expect(world.touhou.continued).toBe(true);
    expect(world.touhou.power).toBe(4.0);
    expect(world.touhou.lives).toBe(3);

    // Lab Spell Practice launches Stage 1 Doubao Spell Card #1 cleanly!
    expect(world.startSpellPractice('spell.s1_1', 'normal')).toBe(true);
    const snap = createRenderSnapshot({ sigils: 256, units: 1024, beams: 4096, allied: 4096, hostile: 2048, orbitals: 64, pickups: 512 });
    world.step(IDLE);
    world.publishSnapshot(snap);
    const tel = world.getHudTelemetry();
    expect(tel.bossActive).toBe(true);
    expect(tel.touhou?.bossCharacterId).toBe('doubao');
    expect(tel.touhou?.bossTier).toBe('q');
    expect(tel.touhou?.isSpellCard).toBe(true);
    expect(tel.touhou?.spellId).toBe('spell.s1_1');
  });
});
