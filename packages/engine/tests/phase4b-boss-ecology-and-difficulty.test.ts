import { describe, expect, it } from 'vitest';
import { createRenderSnapshot } from '@danmaku/core';
import {
  ALL_TOUHOU_SPELLS,
  ALL_TOUHOU_SPELLS_WITH_EXTRA,
  BEAM_FLAG_HOSTILE_LETHAL,
  EXTRA_TOUHOU_SPELLS,
  GameWorld,
  getTouhouStageScript,
  resolveTouhouPreFightDialogue,
  rosterSpriteSlot,
  TOUHOU_EXTRA_STAGE_SCRIPT,
  type PlayerInputState,
  type TouhouDifficulty,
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

describe('Phase 4B: Difficulty Stratification, Boss Survival, Multi-Track Danmaku & Extra Stage 7', () => {
  it('enforces strictly increasing bullet density across Easy < Normal < Hard < Lunatic and TAS-grade Extra', () => {
    const cat = buildDefaultCatalog();
    const peaks: Record<TouhouDifficulty, number> = { easy: 0, normal: 0, hard: 0, lunatic: 0 };

    for (const diff of ['easy', 'normal', 'hard', 'lunatic'] as const) {
      const world = new GameWorld(cat, { seed: 4201, mode: 'sandbox' });
      expect(world.startSpellPractice('spell.s3_1', diff)).toBe(true);
      // Park player safely in bottom corner so boss doesn't die and player doesn't get hit
      world.playerX = 40;
      world.playerY = 1280;
      world.invulnTicks = 600;
      let peak = 0;
      for (let t = 0; t < 240; t++) {
        world.step(IDLE);
        if (world.enemyBullets.pool.count > peak) peak = world.enemyBullets.pool.count;
      }
      peaks[diff] = peak;
    }

    expect(peaks.easy).toBeGreaterThan(25);
    expect(peaks.normal).toBeGreaterThan(peaks.easy);
    expect(peaks.hard).toBeGreaterThan(peaks.normal);
    expect(peaks.lunatic).toBeGreaterThan(peaks.hard);
    expect(peaks.lunatic).toBeGreaterThanOrEqual(160);

    // Extra Stage 7 Final Boss (糖包) pushes dense TAS-tier pressure
    const extraWorld = new GameWorld(cat, { seed: 4202, mode: 'sandbox' });
    expect(extraWorld.startSpellPractice('spell.ex_1', 'lunatic')).toBe(true);
    extraWorld.playerX = 40;
    extraWorld.playerY = 1280;
    extraWorld.invulnTicks = 600;
    let extraPeak = 0;
    for (let t = 0; t < 240; t++) {
      extraWorld.step(IDLE);
      if (extraWorld.enemyBullets.pool.count > extraPeak) extraPeak = extraWorld.enemyBullets.pool.count;
    }
    expect(extraPeak).toBeGreaterThanOrEqual(220);
  });

  it('prevents 3-second Boss melts via recalibrated HP and smooth opening Spell Armor', () => {
    const cat = buildDefaultCatalog();

    // Test Stage 1 Spell 1 under uninterrupted full-Power focused fire on Normal
    const w1 = new GameWorld(cat, { seed: 4203, mode: 'sandbox' });
    w1.setPlayerCharacter('gpt');
    expect(w1.startSpellPractice('spell.s1_1', 'normal')).toBe(true);
    w1.invulnTicks = 2000;
    let survivedTicks = 0;
    const initialSpellId = w1.getHudTelemetry().touhou?.spellId;
    for (let t = 0; t < 900; t++) {
      const bRow = w1.activeBossRow;
      if (bRow < 0) break;
      // Align player directly beneath Boss for maximum point-blank DPS
      w1.playerX = w1.enemies.x[bRow]!;
      w1.playerY = Math.min(1150, w1.enemies.y[bRow]! + 260);
      const beforeSeen = w1.touhou.spellsSeenRun;
      w1.step({ ...IDLE, focus: true });
      survivedTicks++;
      if (w1.touhou.spellsSeenRun > beforeSeen) break; // Practice spell reset upon defeat
    }
    expect(initialSpellId).toBe('spell.s1_1');
    // Must survive at least 8.0s (480 ticks) even against uninterrupted point-blank Power 4.00 fire!
    expect(survivedTicks).toBeGreaterThanOrEqual(480);

    // Stage 6 Final Spell on Lunatic must survive at least 25s (1500 ticks) of full-Power fire
    const w6 = new GameWorld(cat, { seed: 4204, mode: 'sandbox' });
    w6.setPlayerCharacter('gpt');
    expect(w6.startSpellPractice('spell.s6_4', 'lunatic')).toBe(true);
    w6.invulnTicks = 3000;
    let s6Survived = 0;
    for (let t = 0; t < 1600; t++) {
      const bRow = w6.activeBossRow;
      if (bRow < 0) break;
      w6.playerX = w6.enemies.x[bRow]!;
      w6.playerY = Math.min(1150, w6.enemies.y[bRow]! + 260);
      const beforeSeen = w6.touhou.spellsSeenRun;
      w6.step({ ...IDLE, focus: true });
      s6Survived++;
      if (w6.touhou.spellsSeenRun > beforeSeen) break;
    }
    expect(s6Survived).toBeGreaterThanOrEqual(1500);
  });

  it('spawns lethal warning lasers on laser Spell Cards and triggers Deathbomb when player stands in active beam', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4205, mode: 'sandbox' });
    expect(world.startSpellPractice('spell.s3_1', 'hard')).toBe(true);
    world.invulnTicks = 0;

    let sawHostileLaser = false;
    let triggeredDeathbomb = false;
    for (let t = 0; t < 260; t++) {
      // Clear non-laser bullets so only the lethal laser can hit the player
      world.enemyBullets.pool.clear();
      world.step(IDLE);
      for (let b = 0; b < world.beams.pool.maxRow; b++) {
        if (world.beams.pool.alive[b] === 0) continue;
        if ((world.beams.flags[b]! & BEAM_FLAG_HOSTILE_LETHAL) !== 0) {
          sawHostileLaser = true;
          // Move player onto an in-bounds segment point of the active laser once warmup ends!
          if (world.beams.age[b]! >= world.beams.warmupTicks[b]! + 2) {
            const px = world.beams.x1[b]! + (world.beams.x2[b]! - world.beams.x1[b]!) * 0.18;
            const py = world.beams.y1[b]! + (world.beams.y2[b]! - world.beams.y1[b]!) * 0.18;
            if (px >= 50 && px <= 850 && py >= 80 && py <= 1250) {
              world.playerX = px;
              world.playerY = py;
            }
          }
        }
      }
      if (world.touhou.deathbombTicks > 0) {
        triggeredDeathbomb = true;
        break;
      }
    }

    expect(sawHostileLaser).toBe(true);
    expect(triggeredDeathbomb).toBe(true);
  });

  it('exposes Hidden Extra Stage 7 (降智龙 3 spells + 糖包 5 spells) with 1-second Adult->Q fakeout and Easter-egg dialogues', () => {
    const cat = buildDefaultCatalog();
    expect(ALL_TOUHOU_SPELLS.length).toBe(18);
    expect(EXTRA_TOUHOU_SPELLS.length).toBe(8);
    expect(ALL_TOUHOU_SPELLS_WITH_EXTRA.length).toBe(26);

    // Every single Extra spell (both 降智龙 midboss & 糖包 final boss) can be practiced standalone in Lab!
    for (const sp of EXTRA_TOUHOU_SPELLS) {
      const w = new GameWorld(cat, { seed: 4206, mode: 'sandbox' });
      expect(w.startSpellPractice(sp.spellId, 'lunatic')).toBe(true);
      expect(w.activeBossRow).toBeGreaterThanOrEqual(0);
    }

    // Verify 糖包 Final Spell 1-second Adult fakeout -> instant Q-tier snap at tick 60!
    const wFake = new GameWorld(cat, { seed: 4207, mode: 'sandbox' });
    expect(wFake.startSpellPractice('spell.ex_5', 'lunatic')).toBe(true);
    const bRow = wFake.activeBossRow;
    expect(wFake.enemies.spriteSlot[bRow]).toBe(rosterSpriteSlot('doubao', 'adult'));
    expect(wFake.getHudTelemetry().touhou?.bossTier).toBe('adult');

    wFake.invulnTicks = 600;
    for (let t = 0; t < 65; t++) {
      wFake.step(IDLE);
    }
    expect(wFake.enemies.spriteSlot[bRow]).toBe(rosterSpriteSlot('doubao', 'q'));
    expect(wFake.getHudTelemetry().touhou?.bossTier).toBe('q');

    // Verify Extra stage launch + Q-tier mob & Chibi/Q sprite slot packing into RenderSnapshot
    const wEx = new GameWorld(cat, { seed: 4208, mode: 'touhou' });
    wEx.startTouhouExtraStage('lunatic');
    expect(wEx.touhou.stageIndex).toBe(6);
    expect(wEx.getHudTelemetry().touhou?.isExtra).toBe(true);
    const snap = createRenderSnapshot({ sigils: 64, units: 128, beams: 128, allied: 512, hostile: 2048, orbitals: 16 });
    wEx.invulnTicks = 600;
    for (let t = 0; t < 180; t++) wEx.step(IDLE);
    wEx.publishSnapshot(snap);
    expect(snap.units.count).toBeGreaterThan(0);
    expect(snap.units.spriteIds[0]).toBeGreaterThanOrEqual(100);

    // Verify Character × Boss Easter-Egg Dialogues
    const s4 = getTouhouStageScript(3); // Claude
    const dsVsClaude = resolveTouhouPreFightDialogue(s4, 'deepseek');
    expect(dsVsClaude[1]!.text).toContain('<think>');
    const doubaoVsExtra = resolveTouhouPreFightDialogue(TOUHOU_EXTRA_STAGE_SCRIPT, 'doubao');
    expect(doubaoVsExtra[0]!.text).toContain('小号');
  });
});
