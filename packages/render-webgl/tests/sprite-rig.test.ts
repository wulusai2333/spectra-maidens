import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRigManifest, RigRuntimePool } from '../src/sprite-rig';
import { SPRITE_VERT } from '../src/shaders';

const MANIFEST_PATH = path.resolve(
  __dirname,
  '../../../apps/web/public/assets/sprites/rig-manifest.json',
);

function loadRealManifest() {
  const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as unknown;
  const manifest = parseRigManifest(raw);
  expect(manifest).not.toBeNull();
  return manifest!;
}

describe('Sprite Rig manifest & runtime solver', () => {
  it('parses the production rig-manifest.json with topological solve order and zOrder draw order', () => {
    const manifest = loadRealManifest();

    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.defaults.gutterPx).toBe(16);
    expect(manifest.defaults.springStiffness).toBe(110);
    expect(manifest.defaults.springDamping).toBe(14);
    expect(manifest.defaults.maxSpringDtSec).toBe(0.05);

    const whale = manifest.rigs.get(1)!;
    expect(whale).toBeDefined();
    expect(whale.assetId).toBe('player_whale');
    expect(whale.parts.map((p) => p.id)).toEqual(['hair_back', 'tail', 'torso', 'ear_l', 'ear_r']);
    // Torso (index 2) must be solved before any child that references torso
    const whaleTorsoIdx = whale.parts.findIndex((p) => p.id === 'torso');
    expect(whale.solveOrder.indexOf(whaleTorsoIdx)).toBe(0);

    const dragon = manifest.rigs.get(2)!;
    expect(dragon).toBeDefined();
    expect(dragon.assetId).toBe('boss_dragon');
    expect(dragon.parts.map((p) => p.id)).toEqual([
      'tail',
      'wing_l',
      'wing_r',
      'ribbon_back',
      'torso',
      'face_overlay',
    ]);
    const dragonTorsoIdx = dragon.parts.findIndex((p) => p.id === 'torso');
    expect(dragon.solveOrder.indexOf(dragonTorsoIdx)).toBe(0);
    const face = dragon.parts.find((p) => p.id === 'face_overlay')!;
    expect(face.optional).toBe(true);
    expect(face.variants?.hit).toBeDefined();
    expect(face.variants?.cast).toBeDefined();
  });

  it('rejects malformed manifests gracefully by returning null', () => {
    expect(parseRigManifest(null)).toBeNull();
    expect(parseRigManifest({})).toBeNull();
    expect(parseRigManifest({ schemaVersion: 2, rigs: {} })).toBeNull();
    expect(parseRigManifest({ schemaVersion: 1, rigs: 'invalid' })).toBeNull();
  });

  it('computes velocity-driven spring inertia and remains stable across large dt spikes', () => {
    const manifest = loadRealManifest();
    const whale = manifest.rigs.get(1)!;
    const pool = new RigRuntimePool(manifest.defaults);

    // Move steadily to the right (+X)
    let x = 450;
    const dt = 1 / 60;
    for (let f = 0; f < 30; f++) {
      x += 8; // +480 px/s
      pool.solve(whale, {
        entityKey: 'avatar',
        x,
        y: 900,
        baseSize: 96,
        timeSec: f * dt,
        dtSec: dt,
        tilt: 0.25,
      });
    }

    const stateMoving = pool.getState('avatar')!;
    expect(stateMoving.vx).toBeGreaterThan(300);
    const tailIdx = whale.parts.findIndex((p) => p.id === 'tail');
    // Negative velXGain + negative tiltGain => negative spring lag angle when moving +X
    expect(stateMoving.partStates[tailIdx]!.springAngle).toBeLessThan(-0.08);

    // Simulate a sudden background-tab dt spike (2.5s) — must clamp to maxSpringDtSec and stay finite
    const spiked = pool.solve(whale, {
      entityKey: 'avatar',
      x: x + 200,
      y: 900,
      baseSize: 96,
      timeSec: 3.0,
      dtSec: 2.5,
      tilt: 0,
    });
    for (const part of spiked) {
      expect(Number.isFinite(part.worldX)).toBe(true);
      expect(Number.isFinite(part.worldY)).toBe(true);
      expect(Number.isFinite(part.worldRot)).toBe(true);
      expect(Math.abs(part.worldRot)).toBeLessThan(2.0);
    }

    // Stop moving and let springs settle smoothly back toward 0
    for (let f = 0; f < 120; f++) {
      pool.solve(whale, {
        entityKey: 'avatar',
        x: x + 200,
        y: 900,
        baseSize: 96,
        timeSec: 3.0 + (f + 1) * dt,
        dtSec: dt,
        tilt: 0,
      });
    }
    expect(Math.abs(stateMoving.vx)).toBeLessThan(1e-3);
    expect(Math.abs(stateMoving.partStates[tailIdx]!.springAngle)).toBeLessThan(0.02);
  });

  it('propagates parent torso transform to child parts via 2-level FK', () => {
    const manifest = loadRealManifest();
    const whale = manifest.rigs.get(1)!;
    const pool = new RigRuntimePool(manifest.defaults);

    // Step with strong tilt so torso rotates clockwise
    const dt = 1 / 60;
    let solved = pool.solve(whale, {
      entityKey: 'avatar',
      x: 450,
      y: 900,
      baseSize: 100,
      timeSec: 0,
      dtSec: dt,
      tilt: 0.3,
    });
    for (let i = 1; i <= 25; i++) {
      solved = pool.solve(whale, {
        entityKey: 'avatar',
        x: 450,
        y: 900,
        baseSize: 100,
        timeSec: i * dt,
        dtSec: dt,
        tilt: 0.3,
      });
    }

    const torso = solved.find((p) => p.partId === 'torso')!;
    const earL = solved.find((p) => p.partId === 'ear_l')!;
    const earLDef = whale.parts.find((p) => p.id === 'ear_l')!;

    expect(torso.worldRot).toBeGreaterThan(0.2);

    // Verify child pivot matches rotated & scaled parent attach point
    const ax = earLDef.attach[0] * 100 * torso.worldScaleX;
    const ay = earLDef.attach[1] * 100 * torso.worldScaleY;
    const expectedX = torso.worldX + ax * Math.cos(torso.worldRot) - ay * Math.sin(torso.worldRot);
    const expectedY = torso.worldY + ax * Math.sin(torso.worldRot) + ay * Math.cos(torso.worldRot);
    expect(earL.worldX).toBeCloseTo(expectedX, 4);
    expect(earL.worldY).toBeCloseTo(expectedY, 4);
  });

  it('applies rising-edge rotImpulseRad once and switches UV variants on boss reactions', () => {
    const manifest = loadRealManifest();
    const whale = manifest.rigs.get(1)!;
    const dragon = manifest.rigs.get(2)!;
    const pool = new RigRuntimePool(manifest.defaults);

    // Frame 0: idle whale
    pool.solve(whale, {
      entityKey: 'avatar',
      x: 450,
      y: 900,
      baseSize: 96,
      timeSec: 0,
      dtSec: 1 / 60,
      tilt: 0,
      reactions: { hit: false },
    });
    const tailIdx = whale.parts.findIndex((p) => p.id === 'tail');
    const velBeforeHit = pool.getState('avatar')!.partStates[tailIdx]!.springVel;

    // Frame 1: rising edge of hit injects +0.35 impulse into tail springVel
    pool.solve(whale, {
      entityKey: 'avatar',
      x: 450,
      y: 900,
      baseSize: 96,
      timeSec: 1 / 60,
      dtSec: 1 / 60,
      tilt: 0,
      reactions: { hit: true },
    });
    const velOnHit = pool.getState('avatar')!.partStates[tailIdx]!.springVel;
    expect(velOnHit).toBeGreaterThan(velBeforeHit + 0.25);

    // Frame 2: holding hit=true does NOT re-inject impulse; damping decelerates springVel
    pool.solve(whale, {
      entityKey: 'avatar',
      x: 450,
      y: 900,
      baseSize: 96,
      timeSec: 2 / 60,
      dtSec: 1 / 60,
      tilt: 0,
      reactions: { hit: true },
    });
    const velHeld = pool.getState('avatar')!.partStates[tailIdx]!.springVel;
    expect(velHeld).toBeLessThan(velOnHit);

    // Boss dragon face_overlay UV variant switching (idle -> cast -> hit overrides cast)
    const faceDef = dragon.parts.find((p) => p.id === 'face_overlay')!;
    const castPose = pool.solve(dragon, {
      entityKey: 'unit:2:0',
      x: 450,
      y: 260,
      baseSize: 180,
      timeSec: 1.0,
      dtSec: 1 / 60,
      reactions: { cast: true },
    });
    const castFace = castPose.find((p) => p.partId === 'face_overlay')!;
    expect([castFace.uvX, castFace.uvY, castFace.uvW, castFace.uvH]).toEqual(faceDef.variants!.cast);

    const hitCastPose = pool.solve(dragon, {
      entityKey: 'unit:2:0',
      x: 450,
      y: 260,
      baseSize: 180,
      timeSec: 1.0 + 1 / 60,
      dtSec: 1 / 60,
      reactions: { cast: true, hit: true },
    });
    const hitFace = hitCastPose.find((p) => p.partId === 'face_overlay')!;
    expect([hitFace.uvX, hitFace.uvY, hitFace.uvW, hitFace.uvH]).toEqual(faceDef.variants!.hit);
  });

  it('reclaims absent entities after 1.0s and serves cached poses without mutating state', () => {
    const manifest = loadRealManifest();
    const dragon = manifest.rigs.get(2)!;
    const pool = new RigRuntimePool(manifest.defaults);

    const solved = pool.solve(dragon, {
      entityKey: 'unit:2:0',
      x: 450,
      y: 300,
      baseSize: 160,
      timeSec: 10.0,
      dtSec: 1 / 60,
    });
    expect(pool.size).toBe(1);
    expect(pool.getCachedPose('unit:2:0')).toBe(solved);

    // Still alive at 0.9s elapsed
    expect(pool.prune(10.9, 1.0)).toBe(0);
    expect(pool.size).toBe(1);

    // Automatically reclaimed past 1.0s
    expect(pool.prune(11.05, 1.0)).toBe(1);
    expect(pool.size).toBe(0);
    expect(pool.getCachedPose('unit:2:0')).toBeNull();
  });

  it('keeps SPRITE_VERT aligned with arena +Y down, UNPACK_FLIP_Y_WEBGL=0, uPivot, and uUvRect', () => {
    expect(SPRITE_VERT).toContain('uniform vec2 uPivot;');
    expect(SPRITE_VERT).toContain('uniform vec4 uUvRect;');
    expect(SPRITE_VERT).toContain('vec2 unit = aQuad * 0.5 + 0.5;');
    expect(SPRITE_VERT).toContain('vUv = uUvRect.xy + unit * uUvRect.zw;');
    expect(SPRITE_VERT).toContain('vec2 local = (unit - uPivot) * uRect.zw;');
    expect(SPRITE_VERT).not.toContain('0.5 - aQuad.y * 0.5');
  });
});
