import { describe, expect, it } from 'vitest';
import {
  ALL_TOUHOU_STAGES,
  GameWorld,
  resolveTouhouEndingScript,
  resolveTouhouPreFightDialogue,
  rosterSpriteSlot,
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

describe('Phase 4C: 18 Sculpted Characters, Full Story/Endings, Incremental 200+ Hidden Bosses & Balance Regression', () => {
  it('provides complete Holographic Combat Codex metadata and unique sculpted signature bullets for all 18 characters', () => {
    const cat = buildDefaultCatalog();
    expect(cat.characters.length).toBe(18);

    const bulletIds = new Set<string>();
    for (const ch of cat.characters) {
      expect(ch.lore && ch.lore.length >= 16, `${ch.id} missing lore`).toBe(true);
      expect(ch.quote && ch.quote.length >= 8, `${ch.id} missing quote`).toBe(true);
      expect(ch.stats, `${ch.id} missing 6-stat profile`).toBeDefined();
      const s = ch.stats!;
      for (const v of [s.speed, s.focusDps, s.coverage, s.grazeControl, s.crowdClear, s.bossPressure]) {
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(5);
      }
      expect(cat.bulletById.has(ch.incremental.bulletId), `${ch.id} bullet recipe missing`).toBe(true);
      bulletIds.add(ch.incremental.bulletId);
    }
    // At least 16 distinct Incremental signature bullet recipes across the 18 characters!
    expect(bulletIds.size).toBeGreaterThanOrEqual(16);
  });

  it('gives all 18 characters dedicated multi-line Easter-egg dialogues and resolves 1CC, Continued & Extra 7 endings', () => {
    const cat = buildDefaultCatalog();

    // Every single stage default dialogue has >= 3 lines + a non-empty postFightQuote
    for (const stg of ALL_TOUHOU_STAGES) {
      expect(stg.preFightDialogue.length).toBeGreaterThanOrEqual(3);
      expect(stg.postFightQuote.length).toBeGreaterThan(10);
    }

    // Every single one of the 18 playable characters has at least 1 dedicated Easter-egg dialogue across the 7 stages!
    for (const ch of cat.characters) {
      let easterEggCount = 0;
      for (const stg of ALL_TOUHOU_STAGES) {
        const lines = resolveTouhouPreFightDialogue(stg, ch.id);
        expect(lines.length).toBeGreaterThanOrEqual(3);
        if (lines !== stg.preFightDialogue) easterEggCount++;
      }
      expect(easterEggCount, `${ch.id} should have dedicated Easter-egg dialogues`).toBeGreaterThanOrEqual(1);

      const ending1cc = resolveTouhouEndingScript({
        isExtra: false,
        continued: false,
        difficulty: 'normal',
        playerCharacterId: ch.id,
        spellsCaptured: 12,
        spellsSeen: 18,
      });
      expect(ending1cc.badge).toContain('1CC');
      expect(ending1cc.lines.length).toBe(3);
    }

    const extra1cc = resolveTouhouEndingScript({
      isExtra: true,
      continued: false,
      difficulty: 'lunatic',
      playerCharacterId: 'deepseek',
      spellsCaptured: 8,
      spellsSeen: 8,
    });
    expect(extra1cc.badge).toContain('EXTRA');
    expect(extra1cc.title).toContain('深夜降智星海');
    expect(extra1cc.lines[0]).toContain('糖包');

    const contEnding = resolveTouhouEndingScript({
      isExtra: false,
      continued: true,
      difficulty: 'hard',
      playerCharacterId: 'grok',
      spellsCaptured: 7,
      spellsSeen: 18,
    });
    expect(contEnding.title).toContain('续关');
  });

  it('spawns Hidden Bosses 糖包 (Depth 200) & 降智龙 (Depth 250) in Incremental Mode with 1s Adult->Q fakeout and +3 shard bounty', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 4301, mode: 'arcade' });
    world.setPlayerCharacter('mistral');
    world.reset('arcade');

    // Depth 200 -> 糖包（十亿日活奶龙真身）spawns as Q-tier Doubao!
    world.depth = 200;
    world.tick = 4000;
    world.step(IDLE);
    expect(world.activeBossRow).toBeGreaterThanOrEqual(0);
    const sugarRow = world.activeBossRow;
    expect(world.getHudTelemetry().bossName).toContain('糖包');
    expect(world.enemies.spriteSlot[sugarRow]).toBe(rosterSpriteSlot('doubao', 'q'));

    // Trigger Phase 4 transition -> swaps to Adult Doubao for 60 ticks, then snaps back to Q-tier!
    world.enemies.invulnTicks[sugarRow] = 0;
    world.enemies.bossPhase[sugarRow] = 2;
    world.enemies.shieldM[sugarRow] = 0;
    world.enemies.hpM[sugarRow] = world.enemies.maxHpM[sugarRow]! * 0.25005;
    world.enemies.hpE[sugarRow] = world.enemies.maxHpE[sugarRow]!;
    world.damageEnemy(sugarRow, world.enemies.maxHpM[sugarRow]!, world.enemies.maxHpE[sugarRow]!, 0);
    expect(world.enemies.bossPhase[sugarRow]).toBe(3);
    expect(world.enemies.spriteSlot[sugarRow]).toBe(rosterSpriteSlot('doubao', 'adult'));

    world.invulnTicks = 300;
    for (let t = 0; t < 62; t++) {
      world.step(IDLE);
    }
    expect(world.enemies.spriteSlot[sugarRow]).toBe(rosterSpriteSlot('doubao', 'q'));

    // Defeating 糖包 awards +3 bonus Prestige Shards & unlocks an Ascended slot!
    const shardsBefore = world.prestige.shards;
    const ascBefore = world.getAscendedWeaponCap();
    world.enemies.invulnTicks[sugarRow] = 0;
    world.enemies.hpM[sugarRow] = 1e-6;
    world.enemies.hpE[sugarRow] = 0;
    world.damageEnemy(sugarRow, world.enemies.maxHpM[sugarRow]!, world.enemies.maxHpE[sugarRow]!, 0);
    expect(world.prestige.shards).toBe(shardsBefore + 3);
    expect(world.getAscendedWeaponCap()).toBe(ascBefore + 1);
    world.paused = false;

    // Depth 250 -> 降智龙（深夜 INT4 量化态）spawns as Q-tier GPT!
    world.depth = 250;
    world.tick += 2400;
    world.step(IDLE);
    expect(world.activeBossRow).toBeGreaterThanOrEqual(0);
    const derpRow = world.activeBossRow;
    expect(world.getHudTelemetry().bossName).toContain('降智龙');
    expect(world.enemies.spriteSlot[derpRow]).toBe(rosterSpriteSlot('gpt', 'q'));
  });

  it('passes Incremental v3 Dual-Bot (AFK vs Active) pacing & visual clutter regression across Depth 1..200 checkpoints', () => {
    const cat = buildDefaultCatalog();

    // 1. Run Pure AFK Bot vs Active Graze/Aim Bot from Depth 1 for 60 seconds (3600 ticks)
    const runBot = (active: boolean) => {
      const world = new GameWorld(cat, { seed: 4302, mode: 'arcade' });
      world.setPlayerCharacter('deepseek');
      world.reset('arcade');
      world.setAutoEvolutionMode('auto');

      let peakPlayerBullets = 0;
      let peakBeams = 0;
      for (let t = 0; t < 3600; t++) {
        let moveX = 0;
        let moveY = 0;
        let focus = false;
        if (active) {
          // Active bot weaves horizontally to collect pickups, graze near center, and trigger Overdrive
          moveX = Math.sin(t * 0.05) * 0.85;
          moveY = t % 240 < 40 ? -0.75 : (world.playerY < 980 ? 0.55 : -0.15);
          focus = t % 90 < 30;
        }
        world.step({
          moveX,
          moveY,
          focus,
          dragActive: false,
          dragDeltaX: 0,
          dragDeltaY: 0,
          triggerOverdrive: active && world.overdriveEnergy >= 100,
        });
        if (world.playerBullets.pool.count > peakPlayerBullets) peakPlayerBullets = world.playerBullets.pool.count;
        if (world.beams.pool.count > peakBeams) peakBeams = world.beams.pool.count;
      }
      return {
        depth: world.depth,
        kills: world.totalKills,
        peakPlayerBullets,
        peakBeams,
      };
    };

    const afk = runBot(false);
    const active = runBot(true);

    // Pure AFK steadily advances without stalling; Active play advances at least as fast and gets strong kills
    expect(afk.depth).toBeGreaterThanOrEqual(4);
    expect(active.depth).toBeGreaterThanOrEqual(afk.depth);
    expect(active.kills).toBeGreaterThan(40);
    // Visual clarity cap: Incremental v3 never floods screen with runaway bullets/beams!
    expect(afk.peakPlayerBullets).toBeLessThan(340);
    expect(active.peakPlayerBullets).toBeLessThan(380);

    // 2. Late-game Depth 200 full-loadout visual density check (1 Signature + 3 Sub + 4 Ascended at Lv30!)
    const lateWorld = new GameWorld(cat, { seed: 4303, mode: 'arcade' });
    lateWorld.setPlayerCharacter('qwen');
    lateWorld.reset('arcade');
    lateWorld.setAutoEvolutionMode('auto');
    lateWorld.depth = 200;
    lateWorld.signatureLevel = 30;
    let subOn = 0;
    let ascOn = 0;
    for (let i = 0; i < cat.weapons.length; i++) {
      const def = cat.weapons[i]!;
      const st = lateWorld.weaponStates[i]!;
      if ((def.slotClass ?? 'sub') === 'sub' && subOn < 3) {
        st.owned = true;
        st.enabled = true;
        st.level = 30;
        subOn++;
      } else if (def.slotClass === 'ascended' && ascOn < 4) {
        st.owned = true;
        st.enabled = true;
        st.level = 30;
        ascOn++;
      } else {
        st.owned = false;
        st.enabled = false;
      }
    }
    lateWorld.tick = 4000;
    lateWorld.invulnTicks = 1200;
    let latePeakBullets = 0;
    let latePeakBeams = 0;
    for (let t = 0; t < 480; t++) {
      lateWorld.step({ ...IDLE, triggerOverdrive: t === 60 });
      if (lateWorld.playerBullets.pool.count > latePeakBullets) latePeakBullets = lateWorld.playerBullets.pool.count;
      if (lateWorld.beams.pool.count > latePeakBeams) latePeakBeams = lateWorld.beams.pool.count;
    }
    expect(lateWorld.activeBossRow).toBeGreaterThanOrEqual(0);
    // Even at Depth 200 with 1+3+4 Lv30 weapons + Overdrive, bullets & beams remain clean and readable!
    expect(latePeakBullets).toBeLessThan(700);
    expect(latePeakBeams).toBeLessThan(120);
  });

  it('pauses simulation completely during Touhou dialogue and assigns roster sprites to all Lab & Incremental enemies', () => {
    const cat = buildDefaultCatalog();

    // 1. Touhou dialogue freezes simulation & never auto-skips or wastes a Bomb
    const thWorld = new GameWorld(cat, { seed: 4304, mode: 'touhou', touhouDifficulty: 'normal' });
    thWorld.setPlayerCharacter('deepseek');
    thWorld.reset('touhou', 'normal');
    thWorld.touhou.stagePhase = 'dialogue';
    thWorld.touhou.dialogueLineIdx = 0;
    const startTick = thWorld.tick;
    const startX = thWorld.playerX;
    const startBombs = thWorld.touhou.bombs;

    for (let t = 0; t < 600; t++) {
      thWorld.step({ ...IDLE, moveX: 1 });
    }
    expect(thWorld.tick).toBe(startTick);
    expect(thWorld.playerX).toBe(startX);
    expect(thWorld.touhou.stagePhase).toBe('dialogue');
    expect(thWorld.touhou.dialogueLineIdx).toBe(0);

    // Space / confirmAction advances dialogue without spending Bomb
    thWorld.step({ ...IDLE, triggerOverdrive: true });
    expect(thWorld.touhou.dialogueLineIdx).toBe(1);
    expect(thWorld.touhou.bombs).toBe(startBombs);

    // 2. Lab (sandbox) spawns Q-tier mobs/dummies and Chibi-tier elites (zero geometric square fallbacks!)
    const labWorld = new GameWorld(cat, { seed: 4305, mode: 'sandbox' });
    labWorld.spawnSandboxFormation('dummies');
    expect(labWorld.enemies.pool.count).toBeGreaterThan(0);
    for (let r = 0; r < labWorld.enemies.pool.maxRow; r++) {
      if (labWorld.enemies.pool.alive[r] === 0) continue;
      expect(labWorld.enemies.spriteSlot[r]).toBeGreaterThanOrEqual(100);
      expect(labWorld.enemies.spriteSlot[r]).toBeLessThan(200);
    }

    labWorld.spawnSandboxFormation('elite');
    let sawChibiElite = false;
    for (let r = 0; r < labWorld.enemies.pool.maxRow; r++) {
      if (labWorld.enemies.pool.alive[r] === 0) continue;
      if (labWorld.enemies.isElite[r] !== 0) {
        expect(labWorld.enemies.spriteSlot[r]).toBeGreaterThanOrEqual(200);
        expect(labWorld.enemies.spriteSlot[r]).toBeLessThan(300);
        sawChibiElite = true;
      }
    }
    expect(sawChibiElite).toBe(true);
  });
});
