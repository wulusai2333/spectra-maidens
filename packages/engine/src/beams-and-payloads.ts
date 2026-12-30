import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BEAM_COLUMN,
  BEAM_FRACTAL_ARC,
  BEAM_REFRACT,
  bigMulScalar,
  type BigNum,
  type CueEvent,
  type RandomStream,
} from '@danmaku/core';
import {
  ANCHOR_PRISM_CRYSTAL,
  ANCHOR_TESLA_COIL,
  type AnchorTable,
  type BeamTable,
  type EnemyTable,
} from './tables';
import type { WeaponBranchDef } from './types';

export interface BeamCombatHost {
  readonly enemies: EnemyTable;
  readonly beams: BeamTable;
  readonly anchors: AnchorTable;
  readonly tick: number;
  readonly rng: RandomStream;
  readonly prismTeslaSynergyActive: boolean;
  readonly prismCanopySynergyActive: boolean;
  readonly bonusSplitCount: number;
  damageEnemy(row: number, dmgM: number, dmgE: number, sourceWeaponIdx: number, applyShockTicks?: number): boolean;
  pushCue(cue: CueEvent): void;
  spawnCrystalOnKill?(x: number, y: number, dmgM: number, dmgE: number, sourceWeaponIdx: number): void;
  spawnBeamRow(
    kind: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    width: number,
    radius: number,
    coreColor: number,
    rimColor: number,
    warmupTicks: number,
    activeTicks: number,
    fadeTicks: number,
    seed: number,
    depthTier: number,
    jitterAmp: number,
    flags?: number,
  ): number;
}

// Reusable scratch buffers to keep zero GC allocations during massive Prism/Tesla webs
let visitedRows = new Uint8Array(2048);
const candidateRows = new Int32Array(256);
const candidateDists = new Float64Array(256);
const bfsQX = new Float64Array(64);
const bfsQY = new Float64Array(64);
const bfsQDepth = new Uint8Array(64);
const bfsQMul = new Float32Array(64);
const bfsLocalRows = new Int32Array(16);
const bfsInitialRows = new Int32Array(16);
const scratchDmg: BigNum = { m: 0, e: 0 };

function resetVisitedRows(maxRow: number): void {
  if (maxRow > visitedRows.length) {
    visitedRows = new Uint8Array(Math.max(maxRow, visitedRows.length * 2));
  }
  visitedRows.fill(0, 0, maxRow);
}

// Distinct Warm Optical Prism Palette (Amber-Gold -> Ruby-Rose -> Amethyst -> Deep Orange)
// Zero overlap with High-Voltage Arc's cold cobalt-blue lightning!
const PRISM_CORE_COLOR = 0xffd166;
const PRISM_RIM_PALETTE = [
  0xd97706, // Depth 0: Deep Amber-Gold main beam
  0xdb2777, // Depth 1: Rich Ruby-Magenta prism refraction
  0x9333ea, // Depth 2: Deep Amethyst-Violet split
  0xea580c, // Depth 3: Warm Copper-Orange cascade
] as const;

// Distinct Cold High-Voltage Arc Palette (Electric Cyan -> Cobalt Blue -> Indigo)
const TESLA_CORE_COLOR = 0x7dd3fc;
const TESLA_RIM_PALETTE = [
  0x0284c7, // Depth 0: High-Voltage Electric Blue
  0x2563eb, // Depth 1: Deep Cobalt Arc
  0x4f46e5, // Depth 2: High-Tension Indigo
  0x6366f1, // Depth 3: Overloaded Electric Violet-Blue
] as const;

const clipOut = { x2: 0, y2: 0 };

/** Clip a ray endpoint (x1,y1)->(x2,y2) cleanly to the visible arena rectangle without distorting its angle. */
function clipRayEndToArena(x1: number, y1: number, x2: number, y2: number, pad = 10): void {
  const minX = pad;
  const maxX = ARENA_WIDTH - pad;
  const minY = pad;
  const maxY = ARENA_HEIGHT - pad;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tMax = 1.0;

  if (dx > 1e-6 && x2 > maxX) tMax = Math.min(tMax, (maxX - x1) / dx);
  else if (dx < -1e-6 && x2 < minX) tMax = Math.min(tMax, (minX - x1) / dx);

  if (dy > 1e-6 && y2 > maxY) tMax = Math.min(tMax, (maxY - y1) / dy);
  else if (dy < -1e-6 && y2 < minY) tMax = Math.min(tMax, (minY - y1) / dy);

  tMax = Math.max(0, Math.min(1, tMax));
  clipOut.x2 = Math.max(minX, Math.min(maxX, x1 + dx * tMax));
  clipOut.y2 = Math.max(minY, Math.min(maxY, y1 + dy * tMax));
}

function findNearestUnvisitedEnemies(
  enemies: EnemyTable,
  x: number,
  y: number,
  maxRange: number,
  limit: number,
): number {
  const maxR2 = maxRange * maxRange;
  let found = 0;
  const maxRow = enemies.pool.maxRow;
  for (let r = 0; r < maxRow; r++) {
    if (enemies.pool.alive[r] === 0 || visitedRows[r] !== 0) continue;
    const ex = enemies.x[r]!;
    const ey = enemies.y[r]!;
    // Strictly ignore enemies still outside the visible arena bounds!
    if (ex < 8 || ex > ARENA_WIDTH - 8 || ey < 8 || ey > ARENA_HEIGHT - 8) continue;
    const dx = ex - x;
    const dy = ey - y;
    const d2 = dx * dx + dy * dy;
    if (d2 > maxR2) continue;

    // Insertion sort into tiny top-K scratch buffer (zero allocations!)
    let pos = found;
    if (found < limit) {
      found++;
    } else if (d2 >= candidateDists[limit - 1]!) {
      continue;
    } else {
      pos = limit - 1;
    }
    while (pos > 0 && d2 < candidateDists[pos - 1]!) {
      candidateDists[pos] = candidateDists[pos - 1]!;
      candidateRows[pos] = candidateRows[pos - 1]!;
      pos--;
    }
    candidateDists[pos] = d2;
    candidateRows[pos] = r;
  }
  return found;
}

/** Merge all unlocked Prism branches cumulatively (NEVER overwrites previous evolutions!). */
export function resolveMergedPrismConfig(branches: readonly WeaponBranchDef[], branchMask: number): NonNullable<WeaponBranchDef['prismConfig']> | null {
  let base: NonNullable<WeaponBranchDef['prismConfig']> | null = null;
  let mainWidth = 9;
  let branchWidth = 5.0;
  let baseSplits = 3;
  let maxDepth = 1;
  let splitRange = 310;
  let damageFalloff = 0.70;
  let warmupTicks = 4;
  let fadeTicks = 18;
  let deployRelayTowers = false;
  let orbitalColumn = false;
  let rainbowShift = false;
  let unlockedCount = 0;

  for (let i = 0; i < branches.length; i++) {
    const cfg = branches[i]!.prismConfig;
    if (!cfg) continue;
    if (!base) base = cfg;
    if ((branchMask & (1 << i)) === 0) continue;
    unlockedCount++;
    mainWidth = Math.max(mainWidth, cfg.mainWidth);
    branchWidth = Math.max(branchWidth, cfg.branchWidth);
    baseSplits = Math.max(baseSplits, cfg.baseSplits);
    maxDepth = Math.max(maxDepth, cfg.maxDepth);
    splitRange = Math.max(splitRange, cfg.splitRange);
    damageFalloff = Math.max(damageFalloff, cfg.damageFalloff);
    warmupTicks = Math.min(warmupTicks, cfg.warmupTicks);
    fadeTicks = Math.max(fadeTicks, cfg.fadeTicks);
    if (cfg.deployRelayTowers) deployRelayTowers = true;
    if (cfg.orbitalColumn) orbitalColumn = true;
    if (cfg.rainbowShift) rainbowShift = true;
  }
  if (!base) return null;
  // Stacking multiple evolutions makes the beam even richer & deeper!
  const extraStack = Math.max(0, unlockedCount - 1);
  return {
    mainWidth: mainWidth + extraStack * 1.6,
    branchWidth: branchWidth + extraStack * 0.6,
    baseSplits: baseSplits + extraStack * 2,
    maxDepth: Math.min(3, maxDepth + (extraStack >= 1 ? 1 : 0)),
    splitRange: splitRange + extraStack * 30,
    damageFalloff: Math.min(0.88, damageFalloff + extraStack * 0.04),
    warmupTicks,
    fadeTicks: fadeTicks + extraStack * 3,
    deployRelayTowers,
    orbitalColumn,
    rainbowShift: rainbowShift || unlockedCount > 0,
  };
}

/** Merge all unlocked High-Voltage Arc branches cumulatively (NEVER overwrites previous evolutions!). */
export function resolveMergedTeslaConfig(branches: readonly WeaponBranchDef[], branchMask: number): NonNullable<WeaponBranchDef['teslaConfig']> | null {
  let base: NonNullable<WeaponBranchDef['teslaConfig']> | null = null;
  let mainWidth = 9.5;
  let branchWidth = 5.4;
  let baseBranches = 2;
  let maxDepth = 1;
  let jumpRange = 300;
  let damageFalloff = 0.72;
  let warmupTicks = 3;
  let activeTicks = 12;
  let fadeTicks = 16;
  let jitterAmp = 32;
  let deployCoils = false;
  let skyThunder = false;
  let shockExplode = false;
  let unlockedCount = 0;

  for (let i = 0; i < branches.length; i++) {
    const cfg = branches[i]!.teslaConfig;
    if (!cfg) continue;
    if (!base) base = cfg;
    if ((branchMask & (1 << i)) === 0) continue;
    unlockedCount++;
    mainWidth = Math.max(mainWidth, cfg.mainWidth);
    branchWidth = Math.max(branchWidth, cfg.branchWidth);
    baseBranches = Math.max(baseBranches, cfg.baseBranches);
    maxDepth = Math.max(maxDepth, cfg.maxDepth);
    jumpRange = Math.max(jumpRange, cfg.jumpRange);
    damageFalloff = Math.max(damageFalloff, cfg.damageFalloff);
    warmupTicks = Math.min(warmupTicks, cfg.warmupTicks);
    activeTicks = Math.max(activeTicks, cfg.activeTicks);
    fadeTicks = Math.max(fadeTicks, cfg.fadeTicks);
    jitterAmp = Math.max(jitterAmp, cfg.jitterAmp);
    if (cfg.deployCoils) deployCoils = true;
    if (cfg.skyThunder) skyThunder = true;
    if (cfg.shockExplode) shockExplode = true;
  }
  if (!base) return null;
  const extraStack = Math.max(0, unlockedCount - 1);
  return {
    mainWidth: mainWidth + extraStack * 1.5,
    branchWidth: branchWidth + extraStack * 0.5,
    baseBranches: baseBranches + extraStack,
    maxDepth: Math.min(3, maxDepth + (extraStack >= 1 ? 1 : 0)),
    jumpRange: jumpRange + extraStack * 28,
    damageFalloff: Math.min(0.88, damageFalloff + extraStack * 0.04),
    warmupTicks,
    activeTicks: activeTicks + extraStack * 2,
    fadeTicks: fadeTicks + extraStack * 2,
    jitterAmp: jitterAmp + extraStack * 3,
    deployCoils,
    skyThunder,
    shockExplode,
  };
}

/**
 * REFRACTING PRISM CANNON — Multi-Tier Cascading Refraction Laser Engine!
 * Supports cumulative stacked evolutions (Rainbow 3-Tier Web + Relay Towers + Orbital Dawn Column ALL active at once!).
 */
export function firePrismRefractWeapon(
  host: BeamCombatHost,
  originX: number,
  originY: number,
  weaponLevel: number,
  dmgM: number,
  dmgE: number,
  sourceWeaponIdx: number,
  branches: readonly WeaponBranchDef[],
  branchMask: number,
): boolean {
  const cfg = resolveMergedPrismConfig(branches, branchMask);
  if (!cfg) return false;

  resetVisitedRows(host.enemies.pool.maxRow);
  const primaryCount = findNearestUnvisitedEnemies(host.enemies, originX, originY, 1400, 1);
  if (primaryCount === 0) return false;

  const primaryRow = candidateRows[0]!;
  const px = host.enemies.x[primaryRow]!;
  const py = host.enemies.y[primaryRow]!;

  // Promotion / Level scaling + Evolution Split Buff!
  const levelTierBonus = Math.floor((weaponLevel - 1) / 5);
  const splits = Math.min(11, cfg.baseSplits + Math.floor((weaponLevel - 1) / 3) + host.bonusSplitCount);
  const maxDepth = Math.min(3, cfg.maxDepth + (weaponLevel >= 12 ? 1 : 0));
  const mainWidth = cfg.mainWidth + Math.min(10, levelTierBonus * 1.4);

  let startX = originX;
  let startY = originY;
  let powerMul = 1.0;

  // Branch 2: Cascading Prism Tower Relay Chaining!
  // Beams route through deployed Prism Relay Crystals, amplifying beam thickness & firing bonus rays!
  if (cfg.deployRelayTowers) {
    const aMax = host.anchors.pool.maxRow;
    let relayCount = 0;
    for (let a = 0; a < aMax; a++) {
      if (host.anchors.pool.alive[a] === 0 || host.anchors.kind[a] !== ANCHOR_PRISM_CRYSTAL) continue;
      const ax = host.anchors.x[a]!;
      const ay = host.anchors.y[a]!;
      host.spawnBeamRow(
        BEAM_REFRACT,
        startX,
        startY,
        ax,
        ay,
        mainWidth * (0.78 + relayCount * 0.14),
        14,
        PRISM_CORE_COLOR,
        0xd97706,
        cfg.warmupTicks,
        4,
        cfg.fadeTicks + 4,
        host.rng.nextU32(),
        0,
        0,
        1,
      );
      host.pushCue({
        kind: 'vfx.flare_diamond',
        x: ax,
        y: ay,
        radius: 20 + relayCount * 4,
        color: 0xf59e0b,
        intensity: 0.72,
        priority: 1,
      });
      startX = ax;
      startY = ay;
      relayCount++;
      powerMul += 0.45;
      if (relayCount >= 3) break;
    }
  }

  // Branch 3: Orbital Dawn Prism Column from the sky + 360° radiating prism beams
  if (cfg.orbitalColumn) {
    host.spawnBeamRow(
      BEAM_COLUMN,
      px,
      0,
      px,
      py,
      mainWidth * 2.1,
      mainWidth * 2.2,
      PRISM_CORE_COLOR,
      0xd97706,
      cfg.warmupTicks + 4,
      8,
      cfg.fadeTicks + 8,
      host.rng.nextU32(),
      0,
      0,
      1,
    );
  }

  // Primary Amber-Gold Prism Tank main beam
  host.spawnBeamRow(
    BEAM_REFRACT,
    startX,
    startY,
    px,
    py,
    mainWidth * Math.min(1.85, powerMul),
    16,
    PRISM_CORE_COLOR,
    PRISM_RIM_PALETTE[0],
    cfg.warmupTicks,
    4,
    cfg.fadeTicks,
    host.rng.nextU32(),
    0,
    0,
    1,
  );

  // Muzzle charge diamond flash + Impact diamond prism flare (rich amber, never whiteout!)
  host.pushCue({
    kind: 'vfx.flare_diamond',
    x: originX,
    y: originY - 12,
    radius: 15,
    color: 0xf59e0b,
    intensity: 0.65,
    priority: 1,
  });
  host.pushCue({
    kind: 'vfx.flare_diamond',
    x: px,
    y: py,
    radius: 24 + mainWidth * 0.9,
    color: 0xf59e0b,
    intensity: 0.72,
    priority: 0,
  });
  host.pushCue({
    kind: 'sfx.refract_beam',
    x: px,
    y: py,
    radius: 0,
    color: 0xfff5b8,
    intensity: Math.min(1.4, 0.85 + maxDepth * 0.15),
    priority: 0,
    pitchScale: 1 + maxDepth * 0.08,
  });

  // Apply primary hit damage
  bigMulScalar(dmgM, dmgE, powerMul, scratchDmg);
  visitedRows[primaryRow] = 1;
  const primaryKilled = host.damageEnemy(primaryRow, scratchDmg.m, scratchDmg.e, sourceWeaponIdx);
  if (primaryKilled && cfg.rainbowShift && host.spawnCrystalOnKill) {
    host.spawnCrystalOnKill(px, py, dmgM, dmgE, sourceWeaponIdx);
  }

  // BFS-style bounded cascade queue (depth 1 -> 2 -> 3) using module-level scratch TypedArrays (zero allocations)
  let qHead = 0;
  let qTail = 0;

  bfsQX[qTail] = px;
  bfsQY[qTail] = py;
  bfsQDepth[qTail] = 0;
  bfsQMul[qTail] = powerMul;
  qTail++;

  let totalSplitsEmitted = 0;
  const maxTotalSplits = 42;

  while (qHead < qTail && totalSplitsEmitted < maxTotalSplits) {
    const sx = bfsQX[qHead]!;
    const sy = bfsQY[qHead]!;
    const depth = bfsQDepth[qHead]!;
    const curMul = bfsQMul[qHead]!;
    qHead++;

    if (depth >= maxDepth) continue;
    const nextDepth = depth + 1;
    const branchLimit = depth === 0 ? splits : Math.max(2, Math.floor(splits * 0.6));
    const found = findNearestUnvisitedEnemies(host.enemies, sx, sy, cfg.splitRange, branchLimit);

    // Collect targets first so recursive queries don't clobber scratch arrays
    const localCount = Math.min(found, 10);
    for (let i = 0; i < localCount; i++) {
      bfsLocalRows[i] = candidateRows[i]!;
      visitedRows[bfsLocalRows[i]!] = 1;
    }

    const rimColor = cfg.rainbowShift
      ? PRISM_RIM_PALETTE[Math.min(PRISM_RIM_PALETTE.length - 1, nextDepth)]!
      : (nextDepth === 1 ? 0xdb2777 : 0x9333ea);

    const nextMul = curMul * cfg.damageFalloff;
    const width = Math.max(2.2, cfg.branchWidth * Math.pow(0.76, nextDepth - 1));

    for (let i = 0; i < localCount; i++) {
      if (totalSplitsEmitted >= maxTotalSplits) break;
      const tr = bfsLocalRows[i]!;
      const tx = host.enemies.x[tr]!;
      const ty = host.enemies.y[tr]!;

      host.spawnBeamRow(
        BEAM_REFRACT,
        sx,
        sy,
        tx,
        ty,
        width,
        10,
        PRISM_CORE_COLOR,
        rimColor,
        Math.max(1, cfg.warmupTicks - 2) + nextDepth * 2, // Staggered cascading prism bloom!
        3,
        cfg.fadeTicks + nextDepth * 2,
        host.rng.nextU32(),
        nextDepth,
        0,
        1,
      );
      host.pushCue({
        kind: 'vfx.flare_diamond',
        x: tx,
        y: ty,
        radius: 16 - nextDepth * 2,
        color: rimColor,
        intensity: 0.62,
        priority: 1,
      });

      bigMulScalar(dmgM, dmgE, nextMul, scratchDmg);
      const splitKilled = host.damageEnemy(tr, scratchDmg.m, scratchDmg.e, sourceWeaponIdx);
      if (splitKilled && cfg.rainbowShift && nextDepth === 1 && host.spawnCrystalOnKill) {
        host.spawnCrystalOnKill(tx, ty, dmgM, dmgE, sourceWeaponIdx);
      }
      totalSplitsEmitted++;

      if (qTail < 64 && nextDepth < maxDepth) {
        bfsQX[qTail] = tx;
        bfsQY[qTail] = ty;
        bfsQDepth[qTail] = nextDepth;
        bfsQMul[qTail] = nextMul;
        qTail++;
      }
    }

    // Visual spectacle guarantee: even against a single Boss, Prism Cannon still splits dazzling
    // geometric refraction rays outward from the impact flare (clipped cleanly inside arena bounds!).
    if (localCount === 0 && depth === 0) {
      const fanCount = Math.min(8, splits + 2);
      for (let i = 0; i < fanCount; i++) {
        const ang = (i / fanCount) * Math.PI * 2 + (host.tick * 0.05);
        const len = 150 + (i % 2) * 55;
        clipRayEndToArena(sx, sy, sx + Math.cos(ang) * len, sy + Math.sin(ang) * len, 12);
        host.spawnBeamRow(
          BEAM_REFRACT,
          sx,
          sy,
          clipOut.x2,
          clipOut.y2,
          Math.max(2.6, cfg.branchWidth * 0.85),
          8,
          PRISM_CORE_COLOR,
          PRISM_RIM_PALETTE[1 + (i % 3)]!,
          2,
          2,
          cfg.fadeTicks,
          host.rng.nextU32(),
          1,
          0,
          0,
        );
      }
    }
  }

  // SUPER RESONANCE: 「棱镜雷暴网」 — Prism Impact Flare erupts High-Voltage Fractal Lightning!
  if (host.prismTeslaSynergyActive) {
    emitSynergyTeslaBurstFrom(host, px, py, dmgM, dmgE, sourceWeaponIdx, 4, 300);
  }

  // SUPER RESONANCE: 「棱镜天幕」 — Sweeping Horizontal Cross-Canopy Prism Laser Grid!
  if (host.prismCanopySynergyActive) {
    const leftX = Math.max(24, px - 420);
    const rightX = Math.min(ARENA_WIDTH - 24, px + 420);
    const canopyW = Math.max(4.5, cfg.branchWidth * 0.9);
    host.spawnBeamRow(
      BEAM_REFRACT,
      leftX,
      py,
      rightX,
      py,
      canopyW,
      10,
      PRISM_CORE_COLOR,
      0x38bdf8,
      2,
      4,
      cfg.fadeTicks + 4,
      host.rng.nextU32(),
      1,
      0,
      1,
    );
    host.spawnBeamRow(
      BEAM_REFRACT,
      leftX,
      Math.max(60, py - 48),
      rightX,
      Math.min(ARENA_HEIGHT - 20, py + 48),
      canopyW * 0.78,
      8,
      PRISM_CORE_COLOR,
      0xdb2777,
      3,
      4,
      cfg.fadeTicks + 4,
      host.rng.nextU32(),
      2,
      0,
      1,
    );
    bigMulScalar(dmgM, dmgE, 0.55, scratchDmg);
    const eMax = host.enemies.pool.maxRow;
    let canopyHits = 0;
    for (let er = 0; er < eMax && canopyHits < 12; er++) {
      if (host.enemies.pool.alive[er] === 0) continue;
      if (Math.abs(host.enemies.y[er]! - py) <= 52 + host.enemies.radius[er]!) {
        host.damageEnemy(er, scratchDmg.m, scratchDmg.e, sourceWeaponIdx);
        canopyHits++;
      }
    }
  }

  return true;
}

/**
 * HIGH-VOLTAGE ARC CANNON / COIL GRID — Multi-Strand Fractal Lightning Engine!
 * Supports cumulative stacked evolutions (Chain Storm + Coil Grid + Sky Thunder ALL active at once!).
 */
export function fireTeslaArcWeapon(
  host: BeamCombatHost,
  originX: number,
  originY: number,
  weaponLevel: number,
  dmgM: number,
  dmgE: number,
  sourceWeaponIdx: number,
  branches: readonly WeaponBranchDef[],
  branchMask: number,
): boolean {
  const cfg = resolveMergedTeslaConfig(branches, branchMask);
  if (!cfg) return false;

  resetVisitedRows(host.enemies.pool.maxRow);
  const firstTargets = cfg.skyThunder ? Math.min(5, 2 + Math.floor(weaponLevel / 6)) : 1;
  const primaryFound = findNearestUnvisitedEnemies(host.enemies, originX, originY, 1300, firstTargets);
  if (primaryFound === 0) return false;

  const branchPerNode = Math.min(7, cfg.baseBranches + Math.floor((weaponLevel - 1) / 5) + host.bonusSplitCount);
  const maxDepth = Math.min(3, cfg.maxDepth + (weaponLevel >= 10 ? 1 : 0));
  const mainWidth = cfg.mainWidth + Math.min(8, Math.floor((weaponLevel - 1) / 4));

  // Emit corona sphere at player / coil tip
  host.pushCue({
    kind: 'vfx.electric_sphere',
    x: originX,
    y: originY - 14,
    radius: 17,
    color: 0x0284c7,
    intensity: 0.68,
    priority: 1,
  });
  host.pushCue({
    kind: 'sfx.fractal_arc',
    x: originX,
    y: originY,
    radius: 0,
    color: 0x38bdf8,
    intensity: Math.min(1.4, 0.9 + maxDepth * 0.14),
    priority: 0,
    pitchScale: 0.95 + (host.rng.next() * 0.14),
  });

  let qHead = 0;
  let qTail = 0;

  const initCount = Math.min(primaryFound, bfsInitialRows.length);
  for (let i = 0; i < initCount; i++) {
    bfsInitialRows[i] = candidateRows[i]!;
    visitedRows[bfsInitialRows[i]!] = 1;
  }

  for (let i = 0; i < initCount; i++) {
    const row = bfsInitialRows[i]!;
    const tx = host.enemies.x[row]!;
    const ty = host.enemies.y[row]!;
    const sx = cfg.skyThunder ? Math.max(12, Math.min(ARENA_WIDTH - 12, tx + host.rng.range(-45, 45))) : originX;
    const sy = cfg.skyThunder ? 0 : originY - 14;

    host.spawnBeamRow(
      BEAM_FRACTAL_ARC,
      sx,
      sy,
      tx,
      ty,
      cfg.skyThunder ? mainWidth * 1.4 : mainWidth,
      16,
      TESLA_CORE_COLOR,
      TESLA_RIM_PALETTE[0],
      cfg.warmupTicks,
      cfg.activeTicks,
      cfg.fadeTicks,
      host.rng.nextU32(),
      0,
      cfg.jitterAmp * (cfg.skyThunder ? 1.35 : 1.0),
      1,
    );
    host.pushCue({
      kind: 'vfx.electric_sphere',
      x: tx,
      y: ty,
      radius: 20 + mainWidth * 0.7,
      color: 0x2563eb,
      intensity: 0.72,
      priority: 0,
    });

    const killed = host.damageEnemy(row, dmgM, dmgE, sourceWeaponIdx, 180);
    if (killed && cfg.shockExplode) {
      host.pushCue({
        kind: 'vfx.ring_burst',
        x: tx,
        y: ty,
        radius: 105,
        color: 0x38bdf8,
        intensity: 1.0,
        priority: 1,
      });
    }

    if (qTail < 64) {
      bfsQX[qTail] = tx;
      bfsQY[qTail] = ty;
      bfsQDepth[qTail] = 0;
      bfsQMul[qTail] = 1.0;
      qTail++;
    }
  }

  // Also discharge from any deployed High-Voltage Arc Coils!
  if (cfg.deployCoils) {
    const aMax = host.anchors.pool.maxRow;
    let prevCoilX = -1;
    let prevCoilY = -1;
    for (let a = 0; a < aMax; a++) {
      if (host.anchors.pool.alive[a] === 0 || host.anchors.kind[a] !== ANCHOR_TESLA_COIL) continue;
      const cx = host.anchors.x[a]!;
      const cy = host.anchors.y[a]!;
      // Electric wall between consecutive Tesla Coils!
      if (prevCoilX >= 0) {
        host.spawnBeamRow(
          BEAM_FRACTAL_ARC,
          prevCoilX,
          prevCoilY,
          cx,
          cy,
          cfg.branchWidth * 1.1,
          12,
          TESLA_CORE_COLOR,
          0x4f46e5,
          0,
          cfg.activeTicks + 8,
          cfg.fadeTicks,
          host.rng.nextU32(),
          1,
          cfg.jitterAmp * 0.9,
          1,
        );
      }
      prevCoilX = cx;
      prevCoilY = cy;
      if (qTail < 64) {
        bfsQX[qTail] = cx;
        bfsQY[qTail] = cy;
        bfsQDepth[qTail] = 0;
        bfsQMul[qTail] = 0.85;
        qTail++;
      }
    }
  }

  // Branching Fractal Tesla Web (1 -> 2 -> 4 -> 8+!)
  let boltsEmitted = 0;
  const maxBolts = 44;

  while (qHead < qTail && boltsEmitted < maxBolts) {
    const sx = bfsQX[qHead]!;
    const sy = bfsQY[qHead]!;
    const depth = bfsQDepth[qHead]!;
    const curMul = bfsQMul[qHead]!;
    qHead++;

    if (depth >= maxDepth) continue;
    const nextDepth = depth + 1;
    const found = findNearestUnvisitedEnemies(host.enemies, sx, sy, cfg.jumpRange, branchPerNode);

    const localCount = Math.min(found, 8);
    for (let i = 0; i < localCount; i++) {
      bfsLocalRows[i] = candidateRows[i]!;
      visitedRows[bfsLocalRows[i]!] = 1;
    }

    const nextMul = curMul * cfg.damageFalloff;
    const width = Math.max(2.6, cfg.branchWidth * Math.pow(0.8, nextDepth - 1));
    const rim = TESLA_RIM_PALETTE[Math.min(TESLA_RIM_PALETTE.length - 1, nextDepth)]!;

    for (let i = 0; i < localCount; i++) {
      if (boltsEmitted >= maxBolts) break;
      const tr = bfsLocalRows[i]!;
      const tx = host.enemies.x[tr]!;
      const ty = host.enemies.y[tr]!;

      host.spawnBeamRow(
        BEAM_FRACTAL_ARC,
        sx,
        sy,
        tx,
        ty,
        width,
        10,
        TESLA_CORE_COLOR,
        rim,
        nextDepth * 2,
        cfg.activeTicks,
        cfg.fadeTicks + nextDepth * 2,
        host.rng.nextU32(),
        nextDepth,
        cfg.jitterAmp * (1.0 - nextDepth * 0.12),
        1,
      );
      host.pushCue({
        kind: 'vfx.electric_sphere',
        x: tx,
        y: ty,
        radius: 14 - nextDepth * 2,
        color: rim,
        intensity: 0.58,
        priority: 1,
      });

      bigMulScalar(dmgM, dmgE, nextMul, scratchDmg);
      host.damageEnemy(tr, scratchDmg.m, scratchDmg.e, sourceWeaponIdx, 150);
      boltsEmitted++;

      // SUPER RESONANCE: Arc lightning also refracts mini Amber-Gold Prism rays on depth-1 hits!
      if (host.prismTeslaSynergyActive && nextDepth === 1 && i < 2) {
        const ang = host.rng.range(0, Math.PI * 2);
        clipRayEndToArena(tx, ty, tx + Math.cos(ang) * 145, ty + Math.sin(ang) * 145, 12);
        host.spawnBeamRow(
          BEAM_REFRACT,
          tx,
          ty,
          clipOut.x2,
          clipOut.y2,
          3.4,
          8,
          PRISM_CORE_COLOR,
          0xd97706,
          1,
          3,
          14,
          host.rng.nextU32(),
          1,
          0,
          0,
        );
      }

      if (qTail < 64 && nextDepth < maxDepth) {
        bfsQX[qTail] = tx;
        bfsQY[qTail] = ty;
        bfsQDepth[qTail] = nextDepth;
        bfsQMul[qTail] = nextMul;
        qTail++;
      }
    }

    // Even vs lone Boss, crackle wild stray ground/air tendrils (clipped inside arena!)
    if (localCount === 0 && depth === 0) {
      for (let i = 0; i < 4; i++) {
        const ang = host.rng.range(0, Math.PI * 2);
        const len = host.rng.range(75, 145);
        clipRayEndToArena(sx, sy, sx + Math.cos(ang) * len, sy + Math.sin(ang) * len, 12);
        host.spawnBeamRow(
          BEAM_FRACTAL_ARC,
          sx,
          sy,
          clipOut.x2,
          clipOut.y2,
          cfg.branchWidth * 0.75,
          8,
          TESLA_CORE_COLOR,
          TESLA_RIM_PALETTE[1 + (i % 2)]!,
          0,
          cfg.activeTicks,
          cfg.fadeTicks,
          host.rng.nextU32(),
          1,
          cfg.jitterAmp * 1.15,
          0,
        );
      }
    }
  }

  return true;
}

/**
 * Helper used by Super Resonance 「棱镜雷暴网」 and 「奇点雷暴」 to erupt Fractal Arc bolts from any point!
 */
export function emitSynergyTeslaBurstFrom(
  host: BeamCombatHost,
  originX: number,
  originY: number,
  dmgM: number,
  dmgE: number,
  sourceWeaponIdx: number,
  maxTargets: number,
  range: number,
): void {
  visitedRows.fill(0, 0, host.enemies.pool.maxRow);
  const found = findNearestUnvisitedEnemies(host.enemies, originX, originY, range, maxTargets);
  bigMulScalar(dmgM, dmgE, 0.55, scratchDmg);
  for (let i = 0; i < found; i++) {
    const tr = candidateRows[i]!;
    const tx = host.enemies.x[tr]!;
    const ty = host.enemies.y[tr]!;
    host.spawnBeamRow(
      BEAM_FRACTAL_ARC,
      originX,
      originY,
      tx,
      ty,
      4.5,
      10,
      TESLA_CORE_COLOR,
      0x2563eb,
      1,
      12,
      12,
      host.rng.nextU32(),
      1,
      26,
      1,
    );
    host.damageEnemy(tr, scratchDmg.m, scratchDmg.e, sourceWeaponIdx, 120);
  }
}
