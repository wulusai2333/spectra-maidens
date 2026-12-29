import { describe, expect, it } from 'vitest';
import { ARENA_HEIGHT, ARENA_WIDTH, BEAM_REFRACT } from '@danmaku/core';
import { buildDefaultCatalog } from '@danmaku/content';
import { BEAM_FLAG_HOSTILE_LETHAL, GameWorld, SuperAutoPilot } from '../src';

describe('SuperAutoPilot (TAS Autonomous Spectator / 电子斗蛐蛐)', () => {
  it('actively dodges incoming enemy bullets and hostile lethal laser beams', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9101, mode: 'touhou', touhouDifficulty: 'normal' });
    const bot = new SuperAutoPilot();

    // Place player at center and fire a direct aimed bullet + lethal vertical laser down center X
    world.playerX = ARENA_WIDTH * 0.5;
    world.playerY = 900;
    const startLives = world.touhou.lives;

    // Spawn a dense volley of bullets aimed straight at the player
    const bIdx = cat.bulletById.get('bullet.enemy_red_orb')!;
    for (let i = -2; i <= 2; i++) {
      const r = world.enemyBullets.pool.alloc();
      if (r < 0) continue;
      world.enemyBullets.x[r] = ARENA_WIDTH * 0.5 + i * 26;
      world.enemyBullets.y[r] = 660;
      world.enemyBullets.prevX[r] = world.enemyBullets.x[r]!;
      world.enemyBullets.prevY[r] = 660;
      world.enemyBullets.vx[r] = 0;
      world.enemyBullets.vy[r] = 280;
      world.enemyBullets.angle[r] = Math.PI * 0.5;
      world.enemyBullets.radius[r] = 8;
      world.enemyBullets.ttl[r] = 240;
      world.enemyBullets.recipeId[r] = bIdx;
      world.enemyBullets.motionId[r] = cat.bulletMotionById.get('motion.linear') ?? 0;
      world.enemyBullets.visualId[r] = 0;
      world.enemyBullets.colorHex[r] = 0xff3b5c;
    }

    // Spawn an active lethal vertical laser straight through player's starting X
    const br = world.beams.pool.alloc();
    world.beams.kind[br] = BEAM_REFRACT;
    world.beams.x1[br] = ARENA_WIDTH * 0.5;
    world.beams.y1[br] = 100;
    world.beams.x2[br] = ARENA_WIDTH * 0.5;
    world.beams.y2[br] = ARENA_HEIGHT;
    world.beams.width[br] = 16;
    world.beams.radius[br] = 0;
    world.beams.warmupTicks[br] = 20;
    world.beams.activeTicks[br] = 60;
    world.beams.fadeTicks[br] = 10;
    world.beams.age[br] = 0;
    world.beams.flags[br] = BEAM_FLAG_HOSTILE_LETHAL;

    let sawLaserDodgeTactic = false;
    for (let t = 0; t < 90; t++) {
      const dec = bot.computeInput(world);
      if (dec.tactic === '激光闪避') sawLaserDodgeTactic = true;
      world.step(dec.input);
    }

    expect(sawLaserDodgeTactic).toBe(true);
    expect(Math.abs(world.playerX - ARENA_WIDTH * 0.5)).toBeGreaterThan(45);
    expect(world.touhou.lives).toBe(startLives);
  });

  it('triggers frame-perfect 10-frame Clutch Deathbomb when struck in Touhou mode', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9102, mode: 'touhou', touhouDifficulty: 'normal' });
    const bot = new SuperAutoPilot();

    world.touhou.deathbombTicks = 8;
    world.touhou.bombs = 3;
    const dec = bot.computeInput(world);
    expect(dec.input.triggerOverdrive).toBe(true);
    expect(dec.tactic).toBe('绝境决死');
  });

  it('auto-advances Touhou Boss dialogue cleanly after readable hold ticks', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9103, mode: 'touhou', touhouDifficulty: 'normal' });
    const bot = new SuperAutoPilot();
    bot.dialogueReadTicks = 10;

    world.touhou.stagePhase = 'dialogue';
    world.touhou.dialogueLineIdx = 0;

    for (let t = 0; t < 120 && world.touhou.stagePhase === 'dialogue'; t++) {
      const dec = bot.computeInput(world);
      world.step(dec.input);
    }

    expect(world.touhou.stagePhase).toBe('boss');
  });

  it('plays Touhou Normal Stage 1 autonomously with strong survival, grazing, and scoring', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9104, mode: 'touhou', touhouDifficulty: 'normal' });
    world.setPlayerCharacter('gemini');
    const bot = new SuperAutoPilot();
    bot.dialogueReadTicks = 12;

    for (let t = 0; t < 3600; t++) {
      if (world.touhou.stagePhase === 'game_over' || world.touhou.stagePhase === 'victory') break;
      const dec = bot.computeInput(world);
      world.step(dec.input);
    }

    expect(world.touhou.stagePhase).not.toBe('game_over');
    expect(world.touhou.lives).toBeGreaterThanOrEqual(2);
    expect(world.touhou.score).toBeGreaterThan(20_000);
    expect(world.touhou.power).toBeGreaterThan(1.0);
  });

  it('plays Incremental v3 autonomously with active grazing, overdrive, and smooth floor climbing', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9105, mode: 'arcade' });
    world.setPlayerCharacter('deepseek');
    world.setAutoEvolutionMode('auto');
    const bot = new SuperAutoPilot();

    for (let t = 0; t < 3600; t++) {
      const dec = bot.computeInput(world);
      world.step(dec.input);
    }

    expect(world.depth).toBeGreaterThanOrEqual(4);
    expect(world.totalDamage.m).toBeGreaterThan(0);
    expect(Number.isFinite(world.playerX)).toBe(true);
    expect(Number.isFinite(world.playerY)).toBe(true);
  });
});
