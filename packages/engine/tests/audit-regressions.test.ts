import { describe, expect, it } from 'vitest';
import { BEAM_COLUMN, BEAM_TELEGRAPH } from '@danmaku/core';
import {
  BEAM_FLAG_HOSTILE_LETHAL,
  EXTRA_TOUHOU_STAGE_INDEX,
  GameWorld,
  SuperAutoPilot,
  TOUHOU_DEATHBOMB_TICKS,
  validateAndNormalizeSaveState,
  type GameSaveState,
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

describe('Audit Regression Suite (P1-01 .. P1-07 & P2-01)', () => {
  it('[P1-01] resets Lab rule sim, auto-spawn, and residual Touhou/Overdrive timers when leaving Spell Practice or Touhou sim', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9101, mode: 'sandbox' });

    // Enter Spell Practice (sets labRuleSim='touhou', sandboxAutoSpawn=false) and fire a Touhou Bomb
    expect(world.startSpellPractice('spell.s1_1', 'normal')).toBe(true);
    expect(world.isTouhouRulesActive()).toBe(true);
    expect(world.sandboxAutoSpawn).toBe(false);
    expect(world.triggerOverdriveRitual(true)).toBe(true);
    expect(world.touhou.bombActiveTicks).toBeGreaterThan(0);
    expect(world.overdriveTicks).toBeGreaterThan(0);

    // Return to normal Sandbox Lab via reset('sandbox')
    world.reset('sandbox');
    expect(world.labRuleSim).toBe('invuln');
    expect(world.sandboxAutoSpawn).toBe(true);
    expect(world.isTouhouRulesActive()).toBe(false);
    expect(world.touhou.practiceSpellId).toBeNull();
    expect(world.touhou.bombActiveTicks).toBe(0);
    expect(world.touhou.deathbombTicks).toBe(0);
    expect(world.touhou.respawnFlyTicks).toBe(0);
    expect(world.overdriveTicks).toBe(0);

    // Clearing enemies across 3 spawn cycles must keep auto-spawning fresh waves
    for (let cycle = 0; cycle < 3; cycle++) {
      world.enemies.pool.clear();
      for (let t = 0; t < 50; t++) world.step(IDLE);
      expect(world.enemies.pool.count).toBeGreaterThan(0);
    }

    // Switching labRuleSim away from 'touhou' after a Bomb must also clear residual combat timers
    world.setLabRuleSim('touhou');
    expect(world.triggerOverdriveRitual(true)).toBe(true);
    expect(world.overdriveTicks).toBeGreaterThan(0);
    expect(world.touhou.bombActiveTicks).toBeGreaterThan(0);

    world.setLabRuleSim('invuln');
    expect(world.isTouhouRulesActive()).toBe(false);
    expect(world.overdriveTicks).toBe(0);
    expect(world.invulnTicks).toBe(0);
    expect(world.touhou.bombActiveTicks).toBe(0);
    expect(world.touhou.deathbombTicks).toBe(0);
  });

  it('[P1-02] preserves Extra Midboss, Normal Midboss, Normal Boss, and Extra Boss phases after Continue', () => {
    const cat = buildDefaultCatalog();

    // 1. Extra Stage 7 Midboss (降智龙)
    const exMid = new GameWorld(cat, { seed: 9102, mode: 'touhou', touhouDifficulty: 'lunatic' });
    exMid.startTouhouExtraStage('lunatic');
    // Fast-forward through stage_intro and wave_early into Extra Midboss
    for (let t = 0; t < 1500 && exMid.touhou.stagePhase !== 'midboss'; t++) {
      exMid.enemies.pool.clear();
      exMid.step(IDLE);
    }
    expect(exMid.touhou.stageIndex).toBe(EXTRA_TOUHOU_STAGE_INDEX);
    expect(exMid.touhou.stagePhase).toBe('midboss');
    expect(exMid.touhou.midbossRow).toBeGreaterThanOrEqual(0);
    expect(exMid.activeBossRow).toBe(exMid.touhou.midbossRow);
    const beforeTel = exMid.getHudTelemetry();
    const beforeBossName = beforeTel.bossName;
    const beforeSpellId = beforeTel.touhou?.spellId;
    const beforeTimer = exMid.touhou.bossPhaseTimerTicks;

    // Force Game Over during Extra Midboss -> Continue
    exMid.touhou.lives = 1;
    exMid.touhou.respawnFlyTicks = 0;
    exMid.invulnTicks = 0;
    exMid.touhou.deathbombTicks = 1;
    exMid.step(IDLE);
    expect(exMid.touhou.stagePhase).toBe('game_over');

    expect(exMid.continueTouhouRun()).toBe(true);
    expect(exMid.touhou.stagePhase).toBe('midboss');
    const afterTel = exMid.getHudTelemetry();
    expect(afterTel.bossName).toBe(beforeBossName);
    expect(afterTel.touhou?.spellId).toBe(beforeSpellId);
    expect(exMid.touhou.bossPhaseTimerTicks).toBe(beforeTimer);

    // 2. Normal Stage 1 Midboss
    const normMid = new GameWorld(cat, { seed: 9103, mode: 'touhou', touhouDifficulty: 'normal' });
    for (let t = 0; t < 1200 && normMid.touhou.stagePhase !== 'midboss'; t++) {
      normMid.enemies.pool.clear();
      normMid.step(IDLE);
    }
    expect(normMid.touhou.stagePhase).toBe('midboss');
    expect(normMid.touhou.midbossRow).toBeGreaterThanOrEqual(0);
    normMid.touhou.lives = 1;
    normMid.touhou.deathbombTicks = 1;
    normMid.step(IDLE);
    expect(normMid.touhou.stagePhase).toBe('game_over');
    expect(normMid.continueTouhouRun()).toBe(true);
    expect(normMid.touhou.stagePhase).toBe('midboss');

    // 3. Normal Stage 1 Main Boss
    const normBoss = new GameWorld(cat, { seed: 9104, mode: 'touhou', touhouDifficulty: 'normal' });
    for (let t = 0; t < 2600 && normBoss.touhou.stagePhase !== 'dialogue'; t++) {
      normBoss.enemies.pool.clear();
      normBoss.step(IDLE);
    }
    expect(normBoss.touhou.stagePhase).toBe('dialogue');
    while (normBoss.touhou.stagePhase === 'dialogue') normBoss.advanceTouhouDialogue();
    expect(normBoss.touhou.stagePhase).toBe('boss');
    expect(normBoss.touhou.midbossRow).toBe(-1);
    normBoss.touhou.lives = 1;
    normBoss.touhou.deathbombTicks = 1;
    normBoss.step(IDLE);
    expect(normBoss.touhou.stagePhase).toBe('game_over');
    expect(normBoss.continueTouhouRun()).toBe(true);
    expect(normBoss.touhou.stagePhase).toBe('boss');

    // 4. Extra Stage 7 Main Boss (糖包)
    const exBoss = new GameWorld(cat, { seed: 9105, mode: 'touhou', touhouDifficulty: 'lunatic' });
    exBoss.startTouhouExtraStage('lunatic');
    exBoss.touhou.stagePhase = 'dialogue';
    exBoss.touhou.midbossRow = -1;
    exBoss.activeBossRow = -1;
    while (exBoss.touhou.stagePhase === 'dialogue') exBoss.advanceTouhouDialogue();
    expect(exBoss.touhou.stagePhase).toBe('boss');
    exBoss.touhou.lives = 1;
    exBoss.touhou.deathbombTicks = 1;
    exBoss.step(IDLE);
    expect(exBoss.touhou.stagePhase).toBe('game_over');
    expect(exBoss.continueTouhouRun()).toBe(true);
    expect(exBoss.touhou.stagePhase).toBe('boss');
  });

  it('[P1-03] blocks direct UI Bomb/Overdrive trigger during dialogue, game_over, victory, stage_clear, paused, and respawn fly-in', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9106, mode: 'touhou', touhouDifficulty: 'normal' });

    const frozenPhases = ['dialogue', 'game_over', 'victory', 'stage_clear'] as const;
    for (const phase of frozenPhases) {
      world.touhou.stagePhase = phase;
      world.touhou.bombs = 3;
      world.touhou.bombActiveTicks = 0;
      world.touhou.deathbombTicks = 0;
      world.touhou.spellMissedOrBombed = false;
      world.overdriveTicks = 0;

      expect(world.triggerOverdriveRitual(true), `phase=${phase}`).toBe(false);
      expect(world.touhou.bombs).toBe(3);
      expect(world.touhou.bombActiveTicks).toBe(0);
      expect(world.touhou.deathbombTicks).toBe(0);
      expect(world.touhou.spellMissedOrBombed).toBe(false);
      expect(world.overdriveTicks).toBe(0);
    }

    // Paused state & respawn fly-in must also block
    world.touhou.stagePhase = 'boss';
    world.paused = true;
    expect(world.triggerOverdriveRitual(true)).toBe(false);
    expect(world.touhou.bombs).toBe(3);
    world.paused = false;

    world.touhou.respawnFlyTicks = 20;
    expect(world.triggerOverdriveRitual(true)).toBe(false);
    expect(world.touhou.bombs).toBe(3);

    // Normal combat and 10-frame deathbomb still succeed!
    world.touhou.respawnFlyTicks = 0;
    world.touhou.deathbombTicks = TOUHOU_DEATHBOMB_TICKS;
    expect(world.triggerOverdriveRitual(true)).toBe(true);
    expect(world.touhou.bombs).toBe(2);
    expect(world.touhou.deathbombTicks).toBe(0);
    expect(world.touhou.bombActiveTicks).toBeGreaterThan(0);
  });

  it('[P1-04] never offers or auto-equips unequipped weapons via Evolution branches past slot caps', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9107, mode: 'arcade' });
    world.reset('arcade');
    expect(world.getSubWeaponCap()).toBe(1);

    // Identify starter sub-weapon A and another sub-weapon B
    const subIndices = cat.weapons
      .map((w, i) => ({ w, i }))
      .filter(({ w }) => (w.slotClass ?? 'sub') === 'sub');
    const equippedA = subIndices.find(({ i }) => world.weaponStates[i]!.enabled)!;
    const otherB = subIndices.find(({ i }) => i !== equippedA.i)!;

    // Own both A and B, unequip A, equip B (1/1 cap)
    world.weaponStates[otherB.i]!.owned = true;
    world.weaponStates[otherB.i]!.enabled = true;
    world.weaponStates[equippedA.i]!.owned = true;
    world.weaponStates[equippedA.i]!.enabled = false;
    world.weaponStates[equippedA.i]!.branchMask = 0;
    // Mark all branches on B as unlocked so ONLY unequipped A has un-unlocked branches
    world.weaponStates[otherB.i]!.branchMask = (1 << otherB.w.branches.length) - 1;

    world.evolution.grantCredit(1);
    expect(world.hasImportantEvolutionPending()).toBe(false);
    expect(world.openEvolutionModal(false, false)).toBe(true);
    const offer = world.getHudTelemetry().pendingEvolutionChoices!;
    expect(offer.some((c) => c.weaponId === equippedA.w.id)).toBe(false);

    // Even direct unlockWeaponBranch on unequipped A must NOT violate sub-weapon cap!
    world.unlockWeaponBranch(equippedA.w.id, 0, false);
    expect(world.weaponStates[equippedA.i]!.enabled).toBe(false);
    expect(world.getHudTelemetry().subWeaponsEquipped).toBeLessThanOrEqual(world.getSubWeaponCap());
  });

  it('[P1-05] rejects structurally corrupt saves before mutating world state and without throwing TypeError', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9108, mode: 'arcade' });
    world.depth = 42;
    world.level = 17;
    world.totalKills = 999;

    const corruptPayloads: unknown[] = [
      null,
      [],
      { version: 1, depth: 10, weapons: [null] },
      { version: 1, depth: 10, weapons: 'not-an-array' },
      { version: 1, depth: 10, weapons: [{ id: 123, owned: true }] },
      { version: 1, depth: 10, gp: [] },
      { version: 1, depth: 10, evolution: 'corrupt' },
      { version: 1, depth: 10, evolution: { buffs: [] } },
      { version: 1, depth: 10, prestige: null },
      { version: 1, depth: 10, career: { milestonesCleared: 'bad' } },
      { version: 1, depth: 10, rngState: { director: [0, 0, 0, 0] } },
    ];

    for (const bad of corruptPayloads) {
      expect(validateAndNormalizeSaveState(bad)).toBeNull();
      expect(() => world.importSaveState(bad as GameSaveState)).not.toThrow();
      expect(world.importSaveState(bad as GameSaveState)).toBe(false);
      // Existing world state must remain 100% untouched!
      expect(world.depth).toBe(42);
      expect(world.level).toBe(17);
      expect(world.totalKills).toBe(999);
    }
  });

  it('[P1-06] sanitizes non-numeric / NaN / Infinity / negative numeric save fields so combat math never becomes NaN', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9109, mode: 'arcade' });
    const poisoned = {
      version: 1,
      savedAtMs: 'bad',
      depth: 25,
      signatureLevel: 'x',
      runMilestonesCleared: -5,
      level: 'NaN',
      xp: Infinity,
      xpNext: -10,
      gp: { m: 'x', e: Infinity },
      totalKills: 'oops',
      milestoneBonusMult: NaN,
      momentumStreak: 999,
      grazeCount: 'x',
      overdriveEnergy: Infinity,
      prestige: {
        shards: 'x',
        totalShardsEarned: null,
        rebirthCount: -3,
        upgrades: {
          gp_gain: 'x',
          start_level: 9999,
          hit_tolerance: -1,
          collect_bonus: Infinity,
          ceasefire_recovery: null,
        },
      },
      autoPlayPreset: 'invalid_preset',
      autoEvolutionMode: 'invalid_mode',
      buffStrategy: 'invalid_strategy',
      autoOverdrive: true,
      targetWeaponId: null,
      weapons: [
        {
          id: 'weapon.prism_cannon',
          owned: true,
          enabled: true,
          level: 'x',
          branchMask: 'bad',
        },
      ],
      evolution: {
        credits: 'x',
        totalEarned: Infinity,
        buffs: {
          damageStacks: 'x',
          fireRateStacks: null,
          shieldStacks: NaN,
          grazeOverdriveStacks: Infinity,
          beamSplitStacks: -2,
        },
      },
    } as unknown as GameSaveState;

    expect(world.importSaveState(poisoned)).toBe(true);
    expect(Number.isFinite(world.signatureLevel)).toBe(true);
    expect(Number.isFinite(world.level)).toBe(true);
    expect(Number.isFinite(world.totalKills)).toBe(true);
    expect(Number.isFinite(world.gp.m)).toBe(true);
    expect(Number.isFinite(world.gp.e)).toBe(true);
    expect(Number.isFinite(world.evolution.getDamageMultiplier())).toBe(true);
    expect(Number.isFinite(world.evolution.getFireRateMultiplier())).toBe(true);
    expect(Number.isFinite(world.evolution.getGrazeOverdriveMultiplier())).toBe(true);
    expect(world.evolution.getDamageMultiplier()).toBe(1);
    const prismIdx = cat.weaponById.get('weapon.prism_cannon')!;
    expect(world.weaponStates[prismIdx]!.level).toBe(1);
    expect(world.weaponStates[prismIdx]!.branchMask).toBe(0);
    expect(world.prestige.shards).toBe(0);
    expect(world.prestige.upgrades.start_level).toBeLessThanOrEqual(10);
  });

  it('[P1-07] rewinds PRNG cleanly on reset() and preserves PRNG determinism across save export/import', () => {
    const cat = buildDefaultCatalog();
    const fresh = new GameWorld(cat, { seed: 9110, mode: 'arcade' });
    const reused = new GameWorld(cat, { seed: 9110, mode: 'arcade' });

    // Advance reused world significantly, then reset
    for (let t = 0; t < 120; t++) reused.step(IDLE);
    reused.reset('arcade');
    expect(reused.rng.digest()).toBe(fresh.rng.digest());
    expect(reused.rng.stream('probe').nextU32()).toBe(fresh.rng.stream('probe').nextU32());

    // Export mid-run save state -> import into two worlds with different initial seeds -> identical post-load determinism!
    for (let t = 0; t < 180; t++) fresh.step(IDLE);
    const exported = JSON.parse(JSON.stringify(fresh.exportSaveState())) as GameSaveState;
    expect(exported.rngState).toBeDefined();

    const restoredA = new GameWorld(cat, { seed: 1111, mode: 'sandbox' });
    const restoredB = new GameWorld(cat, { seed: 2222, mode: 'sandbox' });
    expect(restoredA.importSaveState(exported)).toBe(true);
    expect(restoredB.importSaveState(exported)).toBe(true);
    expect(restoredA.rng.digest()).toBe(restoredB.rng.digest());
    expect(restoredA.rng.digest()).toBe(fresh.rng.digest());

    for (let t = 0; t < 90; t++) {
      restoredA.step(IDLE);
      restoredB.step(IDLE);
    }
    expect(restoredA.rng.digest()).toBe(restoredB.rng.digest());
    expect(restoredA.totalKills).toBe(restoredB.totalKills);
    expect(restoredA.enemies.pool.count).toBe(restoredB.enemies.pool.count);

    // Early-run export before lazy streams (`blink`, `vfx`, `phase`, `deploy`) are initialized:
    // importing into different-seed worlds MUST restore rngSeed so first-time lazy streams match identically!
    const earlyOrig = new GameWorld(cat, { seed: 2026, mode: 'arcade' });
    for (let t = 0; t < 5; t++) earlyOrig.step(IDLE);
    const earlyExport = JSON.parse(JSON.stringify(earlyOrig.exportSaveState())) as GameSaveState;
    expect(earlyExport.rngSeed).toBe(2026);
    expect(earlyExport.rngState && 'blink' in earlyExport.rngState).toBe(false);

    const earlyA = new GameWorld(cat, { seed: 1111, mode: 'sandbox' });
    const earlyB = new GameWorld(cat, { seed: 2222, mode: 'sandbox' });
    expect(earlyA.importSaveState(earlyExport)).toBe(true);
    expect(earlyB.importSaveState(earlyExport)).toBe(true);
    expect(earlyA.rng.seed).toBe(2026);
    expect(earlyB.rng.seed).toBe(2026);
    expect(earlyA.rng.digest()).toBe(earlyOrig.rng.digest());
    expect(earlyB.rng.digest()).toBe(earlyOrig.rng.digest());

    for (const lazyName of ['blink', 'vfx', 'phase', 'deploy']) {
      const expectedVal = earlyOrig.rng.stream(lazyName).nextU32();
      expect(earlyA.rng.stream(lazyName).nextU32(), `lazy stream ${lazyName} on A`).toBe(expectedVal);
      expect(earlyB.rng.stream(lazyName).nextU32(), `lazy stream ${lazyName} on B`).toBe(expectedVal);
    }
    expect(earlyA.rng.digest()).toBe(earlyOrig.rng.digest());
    expect(earlyB.rng.digest()).toBe(earlyOrig.rng.digest());
  });

  it('[P2-01] SuperAutoPilot prioritizes nearby lethal or imminent warming lasers over 64 distant decoy or distant active beams', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 9111, mode: 'touhou', touhouDifficulty: 'lunatic' });
    world.touhou.stagePhase = 'boss';
    world.touhou.bombs = 0; // Force physical evasion rather than relying on bomb
    world.invulnTicks = 0;
    world.playerX = 450;
    world.playerY = 900;
    world.beams.pool.clear();

    // Case 1: 64 distant decoy telegraphs + 1 overlapping active lethal laser
    for (let i = 0; i < 64; i++) {
      world.spawnBeamRow(BEAM_TELEGRAPH, 40, 100 + i * 5, 40, 300 + i * 5, 6, 0, 0xff8888, 0xff0000, 0, 120, 10, i, 0, 0, 0);
    }
    world.spawnBeamRow(
      BEAM_COLUMN,
      450,
      100,
      450,
      1150,
      20,
      0,
      0xffffff,
      0xff2e63,
      0,
      60,
      10,
      999,
      0,
      0,
      BEAM_FLAG_HOSTILE_LETHAL,
    );

    const bot = new SuperAutoPilot();
    const dec = bot.computeInput(world);
    expect(Math.abs(dec.input.moveX)).toBeGreaterThan(0.1);

    // Case 2: 64 distant ACTIVE lethal lasers (x = 40, far outside candidate reach) +
    // 1 nearby imminent WARMING lethal laser overlapping player (x = 450, ignites in 2 ticks)!
    world.beams.pool.clear();
    world.playerX = 450;
    world.playerY = 900;
    for (let i = 0; i < 64; i++) {
      world.spawnBeamRow(
        BEAM_COLUMN,
        40,
        100 + i * 4,
        40,
        300 + i * 4,
        18,
        0,
        0xffffff,
        0xff2e63,
        0,
        80,
        10,
        i,
        0,
        0,
        BEAM_FLAG_HOSTILE_LETHAL,
      );
    }
    // Row 64: warming lethal laser directly on player (warmup=3 -> nextAge=1 -> ticksToActive=2)
    world.spawnBeamRow(
      BEAM_COLUMN,
      450,
      100,
      450,
      1150,
      22,
      0,
      0xffffff,
      0xff2e63,
      3,
      60,
      10,
      1000,
      0,
      0,
      BEAM_FLAG_HOSTILE_LETHAL,
    );

    bot.reset();
    const livesBefore = world.touhou.lives;
    const decWarm = bot.computeInput(world);
    expect(Math.abs(decWarm.input.moveX)).toBeGreaterThan(0.1);
    // Step through warmup & ignition using autopilot input — player must dodge safely without taking a hit!
    for (let t = 0; t < 12; t++) {
      const stepDec = bot.computeInput(world);
      world.step(stepDec.input);
    }
    expect(world.touhou.lives).toBe(livesBefore);
    expect(world.touhou.deathbombTicks).toBe(0);
    expect(Math.abs(world.playerX - 450)).toBeGreaterThan(16);

    // Case 3: 64 ADJACENT active lethal horizontal lasers (~40-42px from player, INSIDE Tier A!) +
    // 1 overlapping vertical WARMING lethal laser through player (warmup=5 and warmup=20, bombs=0 and bombs=3).
    // Adjacent non-overlapping active lasers MUST NOT starve the warming laser cutting through the player!
    for (const warmup of [5, 20]) {
      for (const bombs of [0, 3]) {
        const w3 = new GameWorld(cat, { seed: 9112 + warmup * 10 + bombs, mode: 'touhou', touhouDifficulty: 'lunatic' });
        w3.touhou.stagePhase = 'boss';
        w3.touhou.bombs = bombs;
        w3.invulnTicks = 0;
        w3.playerX = 450;
        w3.playerY = 900;
        w3.beams.pool.clear();

        // 64 nearby active horizontal lethal beams ~40-42px above and below player
        for (let i = 0; i < 64; i++) {
          const yOff = i % 2 === 0 ? -(40 + (i % 3)) : 40 + (i % 3);
          w3.spawnBeamRow(
            BEAM_COLUMN,
            100,
            900 + yOff,
            800,
            900 + yOff,
            18,
            0,
            0xffffff,
            0xff2e63,
            0,
            80,
            10,
            i,
            0,
            0,
            BEAM_FLAG_HOSTILE_LETHAL,
          );
        }
        // Row 64: vertical warming lethal beam cutting straight through player (x = 450)
        w3.spawnBeamRow(
          BEAM_COLUMN,
          450,
          100,
          450,
          1150,
          22,
          0,
          0xffffff,
          0xff2e63,
          warmup,
          60,
          10,
          2000,
          0,
          0,
          BEAM_FLAG_HOSTILE_LETHAL,
        );

        const bot3 = new SuperAutoPilot();
        const startLives = w3.touhou.lives;
        const startBombs = w3.touhou.bombs;
        for (let t = 0; t < warmup + 8; t++) {
          const d3 = bot3.computeInput(w3);
          w3.step(d3.input);
        }
        expect(w3.touhou.lives, `warmup=${warmup} bombs=${bombs} must survive without losing a life`).toBe(startLives);
        expect(w3.touhou.deathbombTicks, `warmup=${warmup} bombs=${bombs}`).toBe(0);
        expect(w3.touhou.bombs, `warmup=${warmup} bombs=${bombs} should dodge physically without panic-bombing`).toBe(startBombs);
      }
    }
  });
});
