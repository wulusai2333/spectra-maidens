import { ARENA_HEIGHT, ARENA_WIDTH, type RandomStream } from '@danmaku/core';
import type { CompiledCatalog } from './registries';

export type DirectorPhase = 'breath' | 'escalate' | 'climax' | 'elite_gate' | 'boss_showdown';

export interface DirectorSpawnApi {
  readonly depth: number;
  readonly enemyCount: number;
  readonly activeBossRow: number;
  readonly activeEliteGateCount: number;
  readonly tempoMul?: number;
  spawnById(enemyId: string, x: number, y: number, elite: boolean, p0?: number, p1?: number, p2?: number): number;
  linkChain?(prevRow: number, nextRow: number): void;
  markBossRow(row: number): void;
  onBossWarning(bossName: string): void;
}

/**
 * 5-Beat Choreographed Wave Director:
 * Breath -> Escalate (synergistic mechanical squads) -> Swarm Climax -> Elite Gate (every 10) -> Boss Showdown (every 50/100).
 * Strictly enforces Boss spacing and screen threat budget so pacing stays exhilarating without runaway spam.
 */
export class WaveDirector {
  phase: DirectorPhase = 'breath';
  private phaseTicks = 0;
  private waveCd = 18;
  private squadIdx = 0;
  private eliteSpawnedForDepth = 0;
  private bossSpawnedForDepth = 0;
  private lastBossTick = -99999;

  reset(): void {
    this.phase = 'breath';
    this.phaseTicks = 0;
    this.waveCd = 18;
    this.squadIdx = 0;
    this.eliteSpawnedForDepth = 0;
    this.bossSpawnedForDepth = 0;
    this.lastBossTick = -99999;
  }

  step(tick: number, catalog: CompiledCatalog, rng: RandomStream, api: DirectorSpawnApi): void {
    this.phaseTicks++;

    // 1. Grand Milestone Boss Gate: Every 50 / 100 / 150 / 200 / 250 / 300... depth
    // Depth 200 = Hidden Final Boss 糖包 (十亿日活奶龙真身); Depth 250 = Hidden Ambush Boss 降智龙 (INT4 量化态)!
    const isBossDepth = api.depth % 50 === 0;
    if (isBossDepth && this.bossSpawnedForDepth !== api.depth && api.activeBossRow < 0 && tick - this.lastBossTick >= 1800) {
      this.phase = 'boss_showdown';
      this.phaseTicks = 0;
      const bossCycle = [
        'enemy.boss_prism_seraph',
        'enemy.boss_eclipse_sovereign',
        'enemy.boss_astral_chronarch',
        'enemy.boss_hidden_sugar_bao',
        'enemy.boss_hidden_derp_dragon',
        'enemy.boss_abyssal_nexus',
      ];
      const cycleIdx = (Math.floor(api.depth / 50) - 1) % bossCycle.length;
      const bossId = bossCycle[cycleIdx]!;
      const fallbackId = catalog.enemyById.has(bossId) ? bossId : 'enemy.boss_prism_seraph';
      const row = api.spawnById(fallbackId, ARENA_WIDTH * 0.5, -70, false, 0, 0, 0);
      if (row >= 0) {
        this.bossSpawnedForDepth = api.depth;
        this.lastBossTick = tick;
        api.markBossRow(row);
        const name = catalog.enemies[catalog.enemyById.get(fallbackId) ?? 0]?.def.name ?? '幻界主宰';
        api.onBossWarning(name);
      }
      return;
    }

    if (api.activeBossRow >= 0) {
      this.phase = 'boss_showdown';
      // Light escort trickle during Boss fight so Prism/Tesla chains stay lively without clutter
      if (this.waveCd > 0) {
        this.waveCd--;
      } else if (api.enemyCount < 6) {
        const side = rng.chance(0.5) ? -1 : 1;
        api.spawnById('enemy.v_swarmer', side < 0 ? 120 : ARENA_WIDTH - 120, -30, false, side, 0, 0);
        api.spawnById('enemy.v_swarmer', side < 0 ? 180 : ARENA_WIDTH - 180, -60, false, side, 0, 0);
        this.waveCd = 160;
      }
      return;
    }

    // 2. Elite Trial Gate: Every 10th non-boss depth!
    const isEliteDepth = api.depth % 10 === 0 && !isBossDepth;
    if (isEliteDepth && this.eliteSpawnedForDepth !== api.depth) {
      this.phase = 'elite_gate';
      this.phaseTicks = 0;
      this.eliteSpawnedForDepth = api.depth;
      const elitePool = ['enemy.elite_rusher', 'enemy.elite_artillery', 'enemy.elite_commander'];
      const chosen = elitePool[(Math.floor(api.depth / 10) - 1) % elitePool.length]!;
      api.spawnById(chosen, ARENA_WIDTH * 0.5, -55, true, 0.5, 240, 0);
      // Escort pair
      api.spawnById('enemy.phalanx_shield', ARENA_WIDTH * 0.32, -35, false, 0, ARENA_WIDTH * 0.32, 0);
      api.spawnById('enemy.phalanx_shield', ARENA_WIDTH * 0.68, -35, false, 1.5, ARENA_WIDTH * 0.68, 0);
      this.waveCd = 95;
      return;
    }

    // 3. Regular 3-Beat Symphony Cadence: Breath (150t) -> Escalate (420t) -> Swarm Climax (300t)
    if (this.phase === 'boss_showdown' || (this.phase === 'elite_gate' && api.activeEliteGateCount === 0)) {
      this.phase = 'breath';
      this.phaseTicks = 0;
    } else if (this.phase === 'breath' && this.phaseTicks >= 150) {
      this.phase = 'escalate';
      this.phaseTicks = 0;
    } else if (this.phase === 'escalate' && this.phaseTicks >= 420) {
      this.phase = 'climax';
      this.phaseTicks = 0;
    } else if (this.phase === 'climax' && this.phaseTicks >= 300) {
      this.phase = 'breath';
      this.phaseTicks = 0;
    }

    if (this.waveCd > 0) {
      // Active skill tempo: skilled grazing/aggressive players who clear waves fast don't sit waiting on empty screen!
      const cdStep = api.tempoMul && api.tempoMul > 1.05 && api.enemyCount < 18 ? Math.min(4, Math.ceil(api.tempoMul * 1.4)) : 1;
      this.waveCd = Math.max(0, this.waveCd - cdStep);
      return;
    }

    const cap = Math.min(78, 22 + Math.floor(api.depth * 0.65));
    if (api.enemyCount >= cap) {
      this.waveCd = 24;
      return;
    }

    this.squadIdx++;
    const d = api.depth;

    if (this.phase === 'breath') {
      // Clean opener squad
      const cx = rng.range(180, ARENA_WIDTH - 180);
      for (let i = -2; i <= 2; i++) {
        api.spawnById('enemy.v_swarmer', cx + i * 48, -24 - Math.abs(i) * 28, false, i * 0.3, 0, 0);
      }
      this.waveCd = 78;
      return;
    }

    if (this.phase === 'escalate') {
      // Rotate rich mechanical squads based on depth!
      const roll = this.squadIdx % 6;
      if (roll === 0) {
        // Phalanx Shield Wall + Rail Snipers behind!
        for (let i = 0; i < 3; i++) {
          const x = 230 + i * 220;
          api.spawnById('enemy.phalanx_shield', x, -35, false, i * 1.1, x, 0);
        }
        api.spawnById('enemy.rail_sniper', 180, -60, false, 180, 210, 0);
        api.spawnById('enemy.rail_sniper', ARENA_WIDTH - 180, -60, false, ARENA_WIDTH - 180, 210, 1.5);
      } else if (roll === 1) {
        // True Linked Serpent Chain (breaks into two live serpents if severed mid-body!) + Flank Rangers
        const cx = rng.range(260, ARENA_WIDTH - 260);
        let prevRow = -1;
        for (let i = 0; i < 7; i++) {
          const r = api.spawnById('enemy.serpent_chain', cx, -25 - i * 38, false, cx, i * 0.55, 0);
          if (prevRow >= 0 && r >= 0 && api.linkChain) api.linkChain(prevRow, r);
          prevRow = r;
        }
        api.spawnById('enemy.flank_ranger', -28, 260, false, -1, 0.2, 0);
        api.spawnById('enemy.flank_ranger', ARENA_WIDTH + 28, 300, false, 1, 1.7, 0);
      } else if (roll === 2) {
        // Aura Commander + Kamikaze Stars!
        api.spawnById('enemy.aura_commander', ARENA_WIDTH * 0.5, -50, false, ARENA_WIDTH * 0.5, 290, 0);
        for (let i = 0; i < 6; i++) {
          api.spawnById('enemy.kamikaze_star', rng.range(90, ARENA_WIDTH - 90), -30 - i * 35, false, i, 0, 0);
        }
      } else if (roll === 3) {
        // Blink Phantoms + Mirror Prisms
        for (let i = 0; i < 3; i++) {
          api.spawnById('enemy.blink_phantom', 190 + i * 260, -40, false, 190 + i * 260, 260 + (i % 2) * 80, i * 2);
        }
        api.spawnById('enemy.mirror_prism', 280, -70, false, 280, 320, 0);
        api.spawnById('enemy.mirror_prism', ARENA_WIDTH - 280, -70, false, ARENA_WIDTH - 280, 320, 2.2);
      } else if (roll === 4) {
        // Rift Portal + Heavy Splitter!
        api.spawnById('enemy.rift_portal', rng.range(220, ARENA_WIDTH - 220), -50, false, rng.range(240, ARENA_WIDTH - 240), 230, 0);
        api.spawnById('enemy.heavy_splitter', 240, -60, false, 0.4, 0, 0);
        api.spawnById('enemy.heavy_splitter', ARENA_WIDTH - 240, -60, false, 2.1, 0, 0);
      } else {
        // Orbital Wardens + Zigzag Prisms
        api.spawnById('enemy.orbital_warden', 250, -50, false, 1, 0, 0);
        api.spawnById('enemy.orbital_warden', ARENA_WIDTH - 250, -50, false, -1, 0, 0);
        for (let i = 0; i < 4; i++) {
          api.spawnById('enemy.zigzag_prism', 150 + i * 200, -30 - i * 24, false, i * 1.1, 0, 0);
        }
      }
      this.waveCd = Math.max(46, 90 - Math.min(35, Math.floor(d * 0.4)));
      return;
    }

    // Swarm Climax: high-density multi-directional rush for peak danmaku mowing!
    for (let i = 0; i < 10; i++) {
      const id = i % 4 === 0 ? 'enemy.kamikaze_star' : 'enemy.v_swarmer';
      api.spawnById(id, rng.range(70, ARENA_WIDTH - 70), rng.range(-210, -20), false, rng.range(0, 6), 0, 0);
    }
    api.spawnById('enemy.flank_ranger', -24, rng.range(220, 420), false, -1, rng.range(0, 5), 0);
    api.spawnById('enemy.flank_ranger', ARENA_WIDTH + 24, rng.range(220, 420), false, 1, rng.range(0, 5), 0);
    this.waveCd = Math.max(32, 62 - Math.min(26, Math.floor(d * 0.35)));
  }

  /** Helper to spawn themed Sandbox showcase waves cleanly. */
  spawnSandboxPreset(
    preset:
      | 'mixed'
      | 'swarm'
      | 'elite'
      | 'boss'
      | 'boss100'
      | 'boss150'
      | 'boss200'
      | 'boss_sugar'
      | 'boss_derp'
      | 'shield_sniper'
      | 'portal_blink'
      | 'dummies',
    rng: RandomStream,
    api: DirectorSpawnApi,
    catalog: CompiledCatalog,
  ): void {
    if (preset === 'dummies') {
      const cols = 6;
      const rows = 4;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = 140 + c * ((ARENA_WIDTH - 280) / (cols - 1));
          const y = 180 + r * 125;
          api.spawnById('enemy.sandbox_crystal', x, y, false, x, y, (r * cols + c) * 0.6);
        }
      }
      return;
    }
    if (
      preset === 'boss' ||
      preset === 'boss100' ||
      preset === 'boss150' ||
      preset === 'boss200' ||
      preset === 'boss_sugar' ||
      preset === 'boss_derp'
    ) {
      const id =
        preset === 'boss_sugar'
          ? 'enemy.boss_hidden_sugar_bao'
          : preset === 'boss_derp'
            ? 'enemy.boss_hidden_derp_dragon'
            : preset === 'boss200'
              ? 'enemy.boss_hidden_sugar_bao'
              : preset === 'boss150'
                ? 'enemy.boss_astral_chronarch'
                : preset === 'boss100'
                  ? 'enemy.boss_eclipse_sovereign'
                  : 'enemy.boss_prism_seraph';
      const fallbackId = catalog.enemyById.has(id) ? id : 'enemy.boss_abyssal_nexus';
      const row = api.spawnById(fallbackId, ARENA_WIDTH * 0.5, -60, false, 0, 0, 0);
      if (row >= 0) {
        api.markBossRow(row);
        const name = catalog.enemies[catalog.enemyById.get(fallbackId) ?? 0]?.def.name ?? '幻界主宰';
        api.onBossWarning(name);
      }
      for (let i = 0; i < 4; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        api.spawnById('enemy.flank_ranger', side < 0 ? 110 : ARENA_WIDTH - 110, 220 + i * 75, false, side, i, 0);
      }
      return;
    }
    if (preset === 'elite') {
      api.spawnById('enemy.elite_rusher', 210, -40, true, 0, 0, 0);
      api.spawnById('enemy.elite_artillery', ARENA_WIDTH * 0.5, -55, true, ARENA_WIDTH * 0.5, 240, 1);
      api.spawnById('enemy.elite_commander', ARENA_WIDTH - 210, -40, true, ARENA_WIDTH - 210, 260, 2);
      for (let i = 0; i < 10; i++) {
        api.spawnById('enemy.v_swarmer', rng.range(80, ARENA_WIDTH - 80), rng.range(-180, -20), false, i, 0, 0);
      }
      return;
    }
    if (preset === 'shield_sniper') {
      for (let i = 0; i < 4; i++) {
        const x = 165 + i * 190;
        api.spawnById('enemy.phalanx_shield', x, -30, false, i, x, 0);
      }
      for (let i = 0; i < 3; i++) {
        const x = 200 + i * 250;
        api.spawnById('enemy.rail_sniper', x, -70, false, x, 210, i * 1.3);
      }
      api.spawnById('enemy.aura_commander', ARENA_WIDTH * 0.5, -50, false, ARENA_WIDTH * 0.5, 290, 0);
      return;
    }
    if (preset === 'portal_blink') {
      api.spawnById('enemy.rift_portal', 250, -40, false, 250, 230, 0);
      api.spawnById('enemy.rift_portal', ARENA_WIDTH - 250, -40, false, ARENA_WIDTH - 250, 230, 2);
      for (let i = 0; i < 4; i++) {
        api.spawnById('enemy.blink_phantom', 160 + i * 190, -50, false, 160 + i * 190, 300, i);
      }
      api.spawnById('enemy.mirror_prism', ARENA_WIDTH * 0.5, -60, false, ARENA_WIDTH * 0.5, 360, 0);
      return;
    }
    if (preset === 'swarm') {
      for (let i = 0; i < 18; i++) {
        api.spawnById(i % 3 === 0 ? 'enemy.kamikaze_star' : 'enemy.v_swarmer', rng.range(70, ARENA_WIDTH - 70), rng.range(-250, -20), false, rng.range(0, 6), 0, 0);
      }
      let prevRow = -1;
      for (let i = 0; i < 8; i++) {
        const r = api.spawnById('enemy.serpent_chain', ARENA_WIDTH * 0.5, -30 - i * 38, false, ARENA_WIDTH * 0.5, i * 0.5, 0);
        if (prevRow >= 0 && r >= 0 && api.linkChain) api.linkChain(prevRow, r);
        prevRow = r;
      }
      return;
    }
    // Mixed showcase
    for (let i = 0; i < 10; i++) {
      api.spawnById('enemy.v_swarmer', 110 + (i % 5) * 168, -20 - Math.floor(i / 5) * 80, false, i * 0.5, 0, 0);
    }
    api.spawnById('enemy.phalanx_shield', 280, -50, false, 0, 280, 0);
    api.spawnById('enemy.phalanx_shield', ARENA_WIDTH - 280, -50, false, 1, ARENA_WIDTH - 280, 0);
    api.spawnById('enemy.rail_sniper', 180, -70, false, 180, 210, 0);
    api.spawnById('enemy.aura_commander', ARENA_WIDTH * 0.5, -60, false, ARENA_WIDTH * 0.5, 290, 0);
    api.spawnById('enemy.flank_ranger', -25, 270, false, -1, 0.4, 0);
    api.spawnById('enemy.flank_ranger', ARENA_WIDTH + 25, 310, false, 1, 1.8, 0);
  }
}
