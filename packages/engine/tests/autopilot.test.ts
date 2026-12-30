import { describe, expect, it } from 'vitest';
import { ARENA_HEIGHT, ARENA_WIDTH, BEAM_REFRACT } from '@danmaku/core';
import { buildDefaultCatalog } from '@danmaku/content';
import { BEAM_FLAG_HOSTILE_LETHAL, GameWorld, SuperAutoPilot } from '../src';

describe('SuperAutoPilot (TAS Autonomous Spectator / 电子斗蛐蛐)', () => {
  it('actively dodges incoming enemy bullets and hostile lethal laser beams', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9101, mode: 'touhou', touhouDifficulty: 'normal' });
    const bot = new SuperAutoPilot();

    world.playerX = ARENA_WIDTH * 0.5;
    world.playerY = 900;
    const startLives = world.touhou.lives;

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
    expect(Math.abs(world.playerX - ARENA_WIDTH * 0.5)).toBeGreaterThan(35);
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

  it('dominates Touhou Lunatic multi-stage combat and survives Extra Stage 7 (降智龙 & 糖包) with high Spell Capture rate', () => {
    const cat = buildDefaultCatalog();

    // 1. Lunatic full run test (up to 18,000 ticks = 5 minutes simulated gameplay!)
    const lunatic = new GameWorld(cat, { seed: 9201, mode: 'touhou', touhouDifficulty: 'lunatic' });
    lunatic.setPlayerCharacter('gemini');
    const botL = new SuperAutoPilot();
    botL.dialogueReadTicks = 2;

    let maxStageL = 0;
    let bombsL = 0;
    let prevLivesL = lunatic.touhou.lives;
    let missesL = 0;
    for (let t = 0; t < 18_000; t++) {
      if (lunatic.touhou.stagePhase === 'game_over' || lunatic.touhou.stagePhase === 'victory') break;
      if (lunatic.touhou.stageIndex > maxStageL) maxStageL = lunatic.touhou.stageIndex;
      const dec = botL.computeInput(lunatic);
      if (dec.input.triggerOverdrive) bombsL++;
      lunatic.step(dec.input);
      if (lunatic.touhou.lives < prevLivesL) missesL += prevLivesL - lunatic.touhou.lives;
      prevLivesL = lunatic.touhou.lives;
    }

    // 2. Extra Stage 7 (降智龙 + 糖包) direct combat test
    const extra = new GameWorld(cat, { seed: 9202, mode: 'touhou', touhouDifficulty: 'lunatic' });
    extra.setPlayerCharacter('deepseek');
    extra.startTouhouExtraStage('lunatic');
    const botEx = new SuperAutoPilot();
    botEx.dialogueReadTicks = 2;

    let bombsEx = 0;
    let prevLivesEx = extra.touhou.lives;
    let missesEx = 0;
    for (let t = 0; t < 14_000; t++) {
      if (extra.touhou.stagePhase === 'game_over' || extra.touhou.stagePhase === 'victory') break;
      const dec = botEx.computeInput(extra);
      if (dec.input.triggerOverdrive) bombsEx++;
      extra.step(dec.input);
      if (extra.touhou.lives < prevLivesEx) missesEx += prevLivesEx - extra.touhou.lives;
      prevLivesEx = extra.touhou.lives;
    }

    expect(lunatic.touhou.stagePhase).not.toBe('game_over');
    expect(missesL).toBeLessThanOrEqual(1);
    expect(maxStageL).toBeGreaterThanOrEqual(2);
    expect(lunatic.touhou.spellsCapturedRun + extra.touhou.spellsCapturedRun).toBeGreaterThanOrEqual(3);
    expect(extra.touhou.stagePhase).not.toBe('game_over');
    expect(missesEx).toBeLessThanOrEqual(1);
  }, 30_000);

  it('prioritizes close high-row-index threats over 600+ far decoy bullets (no 512-row truncation)', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9301, mode: 'touhou', touhouDifficulty: 'normal' });
    const bot = new SuperAutoPilot();

    world.playerX = ARENA_WIDTH * 0.5;
    world.playerY = 920;
    const startLives = world.touhou.lives;
    const startBombs = world.touhou.bombs;
    const bIdx = cat.bulletById.get('bullet.enemy_red_orb')!;
    const mLinear = cat.bulletMotionById.get('motion.linear') ?? 0;

    // Occupy rows 0..619 with far-away upper-screen decoy bullets (>512!)
    for (let i = 0; i < 620; i++) {
      const r = world.enemyBullets.pool.alloc();
      if (r < 0) break;
      world.enemyBullets.x[r] = 40 + ((i * 29) % (ARENA_WIDTH - 80));
      world.enemyBullets.y[r] = 520 + (i % 4) * 8;
      world.enemyBullets.prevX[r] = world.enemyBullets.x[r]!;
      world.enemyBullets.prevY[r] = world.enemyBullets.y[r]!;
      world.enemyBullets.vx[r] = 0;
      world.enemyBullets.vy[r] = 10;
      world.enemyBullets.angle[r] = Math.PI * 0.5;
      world.enemyBullets.radius[r] = 6;
      world.enemyBullets.ttl[r] = 200;
      world.enemyBullets.recipeId[r] = bIdx;
      world.enemyBullets.motionId[r] = mLinear;
      world.enemyBullets.visualId[r] = 0;
      world.enemyBullets.colorHex[r] = 0xff3b5c;
    }

    // Spawn lethal close high-speed bullets at row index >= 620 aimed straight at player
    for (let i = -1; i <= 1; i++) {
      const r = world.enemyBullets.pool.alloc();
      expect(r).toBeGreaterThanOrEqual(620);
      world.enemyBullets.x[r] = world.playerX + i * 10;
      world.enemyBullets.y[r] = world.playerY - 75;
      world.enemyBullets.prevX[r] = world.enemyBullets.x[r]!;
      world.enemyBullets.prevY[r] = world.enemyBullets.y[r]!;
      world.enemyBullets.vx[r] = 0;
      world.enemyBullets.vy[r] = 620;
      world.enemyBullets.angle[r] = Math.PI * 0.5;
      world.enemyBullets.radius[r] = 8;
      world.enemyBullets.ttl[r] = 120;
      world.enemyBullets.recipeId[r] = bIdx;
      world.enemyBullets.motionId[r] = mLinear;
      world.enemyBullets.visualId[r] = 0;
      world.enemyBullets.colorHex[r] = 0xff3b5c;
    }

    let maxOffsetX = 0;
    for (let t = 0; t < 30; t++) {
      const dec = bot.computeInput(world);
      world.step(dec.input);
      maxOffsetX = Math.max(maxOffsetX, Math.abs(world.playerX - ARENA_WIDTH * 0.5));
    }

    expect(world.touhou.lives).toBe(startLives);
    expect(world.touhou.bombs).toBe(startBombs);
    expect(maxOffsetX).toBeGreaterThan(15);
  });

  it('predicts and dodges accelerating + curving bullets cleanly', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9302, mode: 'touhou', touhouDifficulty: 'normal' });
    const bot = new SuperAutoPilot();

    world.playerX = ARENA_WIDTH * 0.5;
    world.playerY = 920;
    const startLives = world.touhou.lives;
    const startBombs = world.touhou.bombs;
    const bIdx = cat.bulletById.get('bullet.enemy_red_orb')!;
    const mLinear = cat.bulletMotionById.get('motion.linear') ?? 0;
    const mCurve = cat.bulletMotionById.get('motion.enemy_curve_accel') ?? 0;

    // Accelerating linear bullets (slow now, fast soon)
    for (let i = -2; i <= 2; i++) {
      const r = world.enemyBullets.pool.alloc();
      if (r < 0) continue;
      world.enemyBullets.x[r] = world.playerX + i * 22;
      world.enemyBullets.y[r] = world.playerY - 140;
      world.enemyBullets.prevX[r] = world.enemyBullets.x[r]!;
      world.enemyBullets.prevY[r] = world.enemyBullets.y[r]!;
      world.enemyBullets.vx[r] = 0;
      world.enemyBullets.vy[r] = 80;
      world.enemyBullets.angle[r] = Math.PI * 0.5;
      world.enemyBullets.p0[r] = 720; // strong downward acceleration!
      world.enemyBullets.radius[r] = 8;
      world.enemyBullets.ttl[r] = 180;
      world.enemyBullets.recipeId[r] = bIdx;
      world.enemyBullets.motionId[r] = mLinear;
      world.enemyBullets.visualId[r] = 0;
      world.enemyBullets.colorHex[r] = 0xff3b5c;
    }

    // Curving spiraling bullets approaching from the flanks
    for (const side of [-1, 1]) {
      const r = world.enemyBullets.pool.alloc();
      if (r < 0) continue;
      world.enemyBullets.x[r] = world.playerX + side * 120;
      world.enemyBullets.y[r] = world.playerY - 90;
      world.enemyBullets.prevX[r] = world.enemyBullets.x[r]!;
      world.enemyBullets.prevY[r] = world.enemyBullets.y[r]!;
      const ang = side > 0 ? Math.PI * 0.72 : Math.PI * 0.28;
      world.enemyBullets.vx[r] = Math.cos(ang) * 200;
      world.enemyBullets.vy[r] = Math.sin(ang) * 200;
      world.enemyBullets.angle[r] = ang;
      world.enemyBullets.p0[r] = side * 1.4;
      world.enemyBullets.p1[r] = 160;
      world.enemyBullets.p2[r] = 480;
      world.enemyBullets.radius[r] = 8;
      world.enemyBullets.ttl[r] = 180;
      world.enemyBullets.recipeId[r] = bIdx;
      world.enemyBullets.motionId[r] = mCurve;
      world.enemyBullets.visualId[r] = 0;
      world.enemyBullets.colorHex[r] = 0xff3b5c;
    }

    for (let t = 0; t < 75; t++) {
      const dec = bot.computeInput(world);
      world.step(dec.input);
    }

    expect(world.touhou.lives).toBe(startLives);
    expect(world.touhou.bombs).toBe(startBombs);
  });

  it('detects unavoidable collapsing enclosure and triggers legal bomb to survive', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9303, mode: 'touhou', touhouDifficulty: 'lunatic' });
    const bot = new SuperAutoPilot();

    world.playerX = ARENA_WIDTH * 0.5;
    world.playerY = 900;
    const startLives = world.touhou.lives;
    const bIdx = cat.bulletById.get('bullet.enemy_red_orb')!;
    const mLinear = cat.bulletMotionById.get('motion.linear') ?? 0;

    // Tight 2-layer collapsing ring with zero legal escape gaps
    for (const ringR of [24, 52]) {
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const r = world.enemyBullets.pool.alloc();
        if (r < 0) continue;
        world.enemyBullets.x[r] = world.playerX + Math.cos(a) * ringR;
        world.enemyBullets.y[r] = world.playerY + Math.sin(a) * ringR;
        world.enemyBullets.prevX[r] = world.enemyBullets.x[r]!;
        world.enemyBullets.prevY[r] = world.enemyBullets.y[r]!;
        world.enemyBullets.vx[r] = -Math.cos(a) * 260;
        world.enemyBullets.vy[r] = -Math.sin(a) * 260;
        world.enemyBullets.angle[r] = a + Math.PI;
        world.enemyBullets.radius[r] = 10;
        world.enemyBullets.ttl[r] = 120;
        world.enemyBullets.recipeId[r] = bIdx;
        world.enemyBullets.motionId[r] = mLinear;
        world.enemyBullets.visualId[r] = 0;
        world.enemyBullets.colorHex[r] = 0xff3b5c;
      }
    }

    let triggeredBomb = false;
    for (let t = 0; t < 20; t++) {
      const dec = bot.computeInput(world);
      if (dec.input.triggerOverdrive) triggeredBomb = true;
      world.step(dec.input);
    }

    expect(triggeredBomb).toBe(true);
    expect(world.touhou.lives).toBeGreaterThanOrEqual(startLives);
  });

  it('evacuates hostile lasers cleanly on the exact ignition frame (age === warmupTicks - 1) without bombing', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9304, mode: 'touhou', touhouDifficulty: 'lunatic' });
    const bot = new SuperAutoPilot();

    world.playerX = ARENA_WIDTH * 0.5;
    world.playerY = 920;
    const startLives = world.touhou.lives;
    const startBombs = world.touhou.bombs;

    // Spawn a vertical lethal laser directly on top of the player with 2 ticks until ignition
    const br = world.beams.pool.alloc();
    world.beams.kind[br] = BEAM_REFRACT;
    world.beams.x1[br] = ARENA_WIDTH * 0.5;
    world.beams.y1[br] = 40;
    world.beams.x2[br] = ARENA_WIDTH * 0.5;
    world.beams.y2[br] = ARENA_HEIGHT;
    world.beams.width[br] = 20;
    world.beams.radius[br] = 0;
    world.beams.warmupTicks[br] = 20;
    world.beams.activeTicks[br] = 36;
    world.beams.fadeTicks[br] = 14;
    world.beams.age[br] = 18; // Ignites in 2 ticks (age 19 -> step increments to 20 -> lethal!)
    world.beams.flags[br] = BEAM_FLAG_HOSTILE_LETHAL;

    for (let t = 0; t < 40; t++) {
      const dec = bot.computeInput(world);
      world.step(dec.input);
    }

    expect(world.touhou.lives).toBe(startLives);
    expect(world.touhou.bombs).toBe(startBombs);
  });

  it('predicts phased pause_reaim Boss bullet transitions and dodges without bombing', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9305, mode: 'touhou', touhouDifficulty: 'lunatic' });
    const bot = new SuperAutoPilot();

    world.playerX = ARENA_WIDTH * 0.5;
    world.playerY = 920;
    const startLives = world.touhou.lives;
    const startBombs = world.touhou.bombs;
    const pauseIdx = cat.bulletById.get('bullet.enemy_boss_pause_reaim')!;

    // Spawn a tight arc of pause_reaim bullets right above the player, already near end of phase 1!
    for (let i = -3; i <= 3; i++) {
      const r = world.spawnEnemyBullet(
        pauseIdx,
        world.playerX + i * 24,
        world.playerY - 95,
        Math.PI * 0.5,
        180,
        true,
        0xfacc15,
      );
      if (r >= 0) {
        world.enemyBullets.phaseIdx[r] = 1;
        world.enemyBullets.phaseTicks[r] = 18; // Transitions to reAim='player' + accel=145 in 4 ticks!
        world.enemyBullets.vx[r] = 0;
        world.enemyBullets.vy[r] = 12;
      }
    }

    for (let t = 0; t < 60; t++) {
      const dec = bot.computeInput(world);
      world.step(dec.input);
    }

    expect(world.touhou.lives).toBe(startLives);
    expect(world.touhou.bombs).toBe(startBombs);
  });
});
