import { describe, expect, it } from 'vitest';
import { BEAM_PULSE_RING, BEAM_REFRACT } from '@danmaku/core';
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

function computeActiveSkillInput(world: GameWorld): PlayerInputState {
  // Smart active bot: shifts laterally to graze near hostile bullets without touching hitbox,
  // dodges direct lethal trajectories, and uses Shift focus when bullets are close!
  const px = world.playerX;
  const py = world.playerY;
  let nearestThreatD2 = Infinity;
  let tx = 0;
  let ty = 0;
  const ebMax = world.enemyBullets.pool.maxRow;
  for (let b = 0; b < ebMax; b++) {
    if (world.enemyBullets.pool.alive[b] === 0) continue;
    const dx = world.enemyBullets.x[b]! - px;
    const dy = world.enemyBullets.y[b]! - py;
    const d2 = dx * dx + dy * dy;
    if (d2 < nearestThreatD2) {
      nearestThreatD2 = d2;
      tx = dx;
      ty = dy;
    }
  }

  let moveX = 0;
  let moveY = 0;
  let focus = false;

  if (nearestThreatD2 < 34 * 34) {
    // Immediate dodge perpendicular/away from lethal bullet!
    moveX = tx >= 0 ? -1 : 1;
    moveY = ty >= 0 ? -1 : 1;
  } else if (nearestThreatD2 < 145 * 145) {
    // Shift Focus hover right inside the 36–48px Graze sweet spot!
    focus = true;
    const d = Math.sqrt(nearestThreatD2);
    if (d > 46) {
      moveX = Math.sign(tx);
      moveY = Math.sign(ty);
    } else {
      moveX = -Math.sign(ty);
      moveY = Math.sign(tx) * 0.35;
    }
  } else {
    // Aggressive mid-arena point-blank sweep to intercept waves & graze incoming curtains!
    const targetX = 450 + Math.sin(world.tick * 0.03) * 180;
    const targetY = 660 + Math.cos(world.tick * 0.022) * 80;
    if (Math.abs(targetX - px) > 18) moveX = Math.sign(targetX - px);
    if (Math.abs(targetY - py) > 18) moveY = Math.sign(targetY - py);
    focus = world.enemyBullets.pool.count > 10;
  }

  return {
    moveX,
    moveY,
    focus,
    dragActive: false,
    dragDeltaX: 0,
    dragDeltaY: 0,
    triggerOverdrive: world.overdriveEnergy >= 100,
  };
}

describe('M3 Complete 12-Weapon Roster, 8 Synergies, Momentum & Dual-Bot Pacing', () => {
  it('compiles all 12 signature/spectacle weapons and all 8 cross-weapon synergies', () => {
    const cat = buildDefaultCatalog();
    expect(cat.weapons.length).toBe(12);
    expect(cat.synergies.length).toBe(8);
    expect(cat.weaponById.has('weapon.moon_boomerang')).toBe(true);
    expect(cat.weaponById.has('weapon.prism_firework')).toBe(true);
    expect(cat.weaponById.has('weapon.aegis_pulse')).toBe(true);
    expect(cat.weaponById.has('weapon.abyssal_tuning')).toBe(true);
  });

  it('exercises Weapons #9-#12 mechanics (Boomerang return buff, 3-tier Firework, Aegis Pulse clear, Sonic Resonance)', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 3101, mode: 'sandbox' });
    world.enableAllWeapons(false);
    world.toggleWeapon('weapon.moon_boomerang');
    world.toggleWeapon('weapon.prism_firework');
    world.toggleWeapon('weapon.aegis_pulse');
    world.toggleWeapon('weapon.abyssal_tuning');
    world.setAllWeaponLevels(12);
    // Stack both branches on all 4 new weapons
    for (const id of ['weapon.moon_boomerang', 'weapon.prism_firework', 'weapon.aegis_pulse', 'weapon.abyssal_tuning']) {
      world.unlockWeaponBranch(id, 0, false);
      world.unlockWeaponBranch(id, 1, false);
    }
    world.spawnSandboxFormation('dummies');

    let sawMoonBuff = false;
    let sawPulseRing = false;
    let sawThirdTierSpark = false;
    const sparkIdx = cat.bulletById.get('bullet.firework_spark')!;

    for (let t = 0; t < 240; t++) {
      world.step(IDLE);
      if (world.moonBuffTicks > 0) sawMoonBuff = true;
      for (let b = 0; b < world.beams.pool.maxRow; b++) {
        if (world.beams.pool.alive[b] === 1 && world.beams.kind[b] === BEAM_PULSE_RING) {
          sawPulseRing = true;
        }
      }
      for (let pb = 0; pb < world.playerBullets.pool.maxRow; pb++) {
        if (world.playerBullets.pool.alive[pb] === 1 && world.playerBullets.recipeId[pb] === sparkIdx) {
          sawThirdTierSpark = true;
        }
      }
    }

    expect(sawMoonBuff).toBe(true);
    expect(sawPulseRing).toBe(true);
    expect(sawThirdTierSpark).toBe(true);
    expect(world.totalDamage.m).toBeGreaterThan(0);
  });

  it('activates all 4 new synergies (Collapse Well, Moon Firework, Prism Canopy, Symphony Blackhole)', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 3202, mode: 'sandbox' });
    world.enableAllWeapons(true);
    world.setAllWeaponLevels(10);
    world.spawnSandboxFormation('dummies');

    const tel = world.getHudTelemetry();
    const activeCount = tel.synergies.filter((s) => s.active).length;
    expect(activeCount).toBe(8);

    let sawCanopyBeam = false;
    for (let t = 0; t < 90; t++) {
      world.step(IDLE);
      for (let b = 0; b < world.beams.pool.maxRow; b++) {
        if (world.beams.pool.alive[b] === 1 && world.beams.kind[b] === BEAM_REFRACT && Math.abs(world.beams.y1[b]! - world.beams.y2[b]!) < 1) {
          sawCanopyBeam = true;
        }
      }
    }
    expect(sawCanopyBeam).toBe(true);
  });

  it('AFK auto-evolution mode never pauses or stalls and unlocks arsenal + advances cleanly', () => {
    const cat = buildDefaultCatalog();
    const world = new GameWorld(cat, { seed: 3303, mode: 'arcade' });
    world.reset('arcade');
    world.setAutoPlayPreset('afk_defense');
    world.setAutoEvolutionMode('auto');

    for (let t = 0; t < 12000; t++) {
      world.step(IDLE);
    }

    const tel = world.getHudTelemetry();
    expect(world.paused).toBe(false);
    expect(world.depth).toBeGreaterThanOrEqual(8);
    // Incremental v3: 1 Character Signature Main Weapon + up to 3 Sub-Weapons before Depth 50 Boss!
    expect(tel.characterSignature.level).toBeGreaterThanOrEqual(2);
    expect(tel.subWeaponsEquipped).toBeGreaterThanOrEqual(2);
    expect(tel.subWeaponsEquipped).toBeLessThanOrEqual(3);
    expect(tel.ascendedWeaponsEquipped).toBe(0);
    expect(Number.isFinite(world.gp.m)).toBe(true);
    expect(Number.isFinite(world.totalDamage.m)).toBe(true);
  }, 20_000);

  it('Dual-Bot Benchmark: Pure AFK breaks Depth 50 stably while Active Shift-Graze + Point-Blank Bot outpaces AFK significantly', async () => {
    const cat = buildDefaultCatalog();
    const seeds = [1001, 2002];

    for (const seed of seeds) {
      // Bot A: Pure AFK (0 input, afk_defense preset, auto evolution)
      const afkWorld = new GameWorld(cat, { seed, mode: 'arcade' });
      afkWorld.reset('arcade');
      afkWorld.setAutoPlayPreset('afk_defense');
      afkWorld.setAutoEvolutionMode('auto');

      // Bot B: Active Skill (Shift focus grazing, point-blank sweeps, prism_tesla synergy build)
      const activeWorld = new GameWorld(cat, { seed, mode: 'arcade' });
      activeWorld.reset('arcade');
      activeWorld.setAutoPlayPreset('prism_tesla');
      activeWorld.setAutoEvolutionMode('auto');

      let afkDepth50Tick = -1;
      let activeDepth50Tick = -1;
      const maxTicks = 26000;

      for (let t = 1; t <= maxTicks; t++) {
        if (afkDepth50Tick < 0) {
          afkWorld.step(IDLE);
          if (afkWorld.depth >= 51) afkDepth50Tick = t;
        }
        if (activeDepth50Tick < 0) {
          activeWorld.step(computeActiveSkillInput(activeWorld));
          if (activeWorld.depth >= 51) activeDepth50Tick = t;
        }
        if (t % 2000 === 0) {
          await new Promise<void>((r) => setImmediate(r));
        }
        if (afkDepth50Tick > 0 && activeDepth50Tick > 0) break;
      }

      // Both must stay finite, never NaN, and break Depth 50 Boss Milestone!
      expect(Number.isFinite(afkWorld.gp.m)).toBe(true);
      expect(Number.isFinite(activeWorld.gp.m)).toBe(true);
      expect(afkDepth50Tick).toBeGreaterThan(0);
      expect(activeDepth50Tick).toBeGreaterThan(0);
      // Active Shift-Graze + Point-Blank bot breaks Depth 50 significantly faster than Pure AFK!
      expect(activeDepth50Tick).toBeLessThan(afkDepth50Tick * 0.72);
      expect(activeWorld.grazeCount).toBeGreaterThan(afkWorld.grazeCount);
    }
  }, 90_000);
});
