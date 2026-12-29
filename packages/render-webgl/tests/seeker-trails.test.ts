import { describe, expect, it } from 'vitest';
import {
  createInstanceLayer,
  INSTANCE_STRIDE,
  SHAPE_DART,
  SHAPE_ORB,
} from '@danmaku/core';
import {
  SEEKER_TRAIL_MAX_SAMPLES,
  SeekerTrailBuffer,
  seekerTrailSegmentCount,
} from '../src/seeker-trails';

function pushInstance(
  layer: ReturnType<typeof createInstanceLayer>,
  x: number,
  y: number,
  angle: number,
  shape: number,
  rimColor: number,
  ageSec: number,
  halfW = 16,
): void {
  const o = layer.count * INSTANCE_STRIDE;
  layer.data[o] = x;
  layer.data[o + 1] = y;
  layer.data[o + 2] = halfW;
  layer.data[o + 3] = halfW;
  layer.data[o + 4] = angle;
  layer.data[o + 5] = shape;
  layer.data[o + 6] = 0xffffff;
  layer.data[o + 7] = rimColor;
  layer.data[o + 8] = 1;
  layer.data[o + 9] = 0.65;
  layer.data[o + 10] = ageSec;
  layer.data[o + 11] = 0;
  layer.count++;
}

describe('SeekerTrailBuffer (ported danmaku-dod curved seeker trails)', () => {
  it('tracks only SHAPE_DART projectiles along curved flight paths and expires vanished ones', () => {
    const buf = new SeekerTrailBuffer();
    const layer = createInstanceLayer(16);

    // Frame 1: one dart + one orb
    pushInstance(layer, 200, 500, -Math.PI * 0.5, SHAPE_DART, 0xff5fd2, 0.02);
    pushInstance(layer, 400, 500, -Math.PI * 0.5, SHAPE_ORB, 0x22d3ee, 0.02);
    expect(buf.sync(1 / 60, layer)).toBe(1);
    expect(buf.sampleCount(0)).toBe(1);

    // Frames 2..10: dart curves smoothly upward-right
    for (let f = 2; f <= 10; f++) {
      layer.count = 0;
      const t = f / 60;
      const x = 200 + f * f * 1.4;
      const y = 500 - f * 10;
      const ang = Math.atan2(-10, 2.8 * f);
      pushInstance(layer, x, y, ang, SHAPE_DART, 0xff5fd2, t);
      expect(buf.sync(1 / 60, layer)).toBe(1);
    }

    expect(buf.sampleCount(0)).toBe(10);
    expect(seekerTrailSegmentCount(buf.sampleCount(0))).toBe(9);
    expect(buf.rimColorAt(0)).toBe(0xff5fd2);

    // Dart vanishes -> track expires cleanly
    layer.count = 0;
    expect(buf.sync(1 / 60, layer)).toBe(0);
    expect(buf.activeTracks).toBe(0);
  });

  it('caps per-track samples cleanly without overflow and resets to zero', () => {
    const buf = new SeekerTrailBuffer();
    const layer = createInstanceLayer(8);
    for (let f = 1; f <= 40; f++) {
      layer.count = 0;
      pushInstance(layer, 300, 800 - f * 8, -Math.PI * 0.5, SHAPE_DART, 0xff4d6d, f / 60);
      buf.sync(1 / 60, layer);
    }
    expect(buf.activeTracks).toBe(1);
    expect(buf.sampleCount(0)).toBe(SEEKER_TRAIL_MAX_SAMPLES);

    buf.reset();
    expect(buf.activeTracks).toBe(0);
    expect(buf.sampleCount(0)).toBe(0);
  });
});
