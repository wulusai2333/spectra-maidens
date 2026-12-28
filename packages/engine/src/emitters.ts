import type { ContentRegistry } from './registries';

const TAU = Math.PI * 2;

/**
 * Registers all built-in Astral geometric danmaku emitters.
 * Both player weapons and Boss phase patterns share this exact same emitter library!
 */
export function registerBuiltinEmitters(registry: ContentRegistry): void {
  // 1. Aimed symmetric fan with subtle spearhead speed gradient
  registry.registerEmitter('emit.aimed_fan', (ctx) => {
    const n = Math.max(1, Math.round(ctx.count));
    if (n === 1) {
      ctx.emit(0, 0, ctx.baseAngle, ctx.speed, 0);
      return;
    }
    const half = ctx.spreadRad * 0.5;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const frac = (t - 0.5) * 2; // -1..1
      const angle = ctx.baseAngle + frac * half;
      const speedMul = 1.0 + (1.0 - Math.abs(frac)) * 0.14;
      ctx.emit(Math.cos(angle + Math.PI * 0.5) * frac * 8, Math.sin(angle + Math.PI * 0.5) * frac * 8, angle, ctx.speed * speedMul, frac * 0.08);
    }
  });

  // 2. Astral dual/multi-arm counter-rotating spiral
  registry.registerEmitter('emit.multi_spiral', (ctx) => {
    const arms = Math.max(2, Math.round(ctx.count));
    const spinRate = ctx.param0 || 0.14;
    const dual = ctx.param1 > 0.5;
    const rot = ctx.volleyIndex * spinRate;
    for (let i = 0; i < arms; i++) {
      const a = ctx.baseAngle + rot + (i / arms) * TAU;
      ctx.emit(Math.cos(a) * 14, Math.sin(a) * 14, a, ctx.speed, i / arms);
      if (dual) {
        const b = ctx.baseAngle - rot + (i / arms) * TAU;
        ctx.emit(Math.cos(b) * 14, Math.sin(b) * 14, b, ctx.speed * 0.86, (i / arms) + 0.5);
      }
    }
  });

  // 3. Rose-Curve Blooming Petal Ring: v(theta) = v0 * (1 + amp * cos(petals * theta))
  registry.registerEmitter('emit.rose_petal', (ctx) => {
    const n = Math.max(8, Math.round(ctx.count));
    const petals = Math.max(3, Math.round(ctx.param0 || 5));
    const amp = ctx.param1 || 0.34;
    const spin = ctx.volleyIndex * 0.22;
    for (let i = 0; i < n; i++) {
      const theta = (i / n) * TAU;
      const worldAngle = ctx.baseAngle + theta + spin;
      const rMod = 1.0 + amp * Math.cos(petals * theta);
      const curveSign = i % 2 === 0 ? 1 : -1;
      ctx.emit(
        Math.cos(worldAngle) * 12,
        Math.sin(worldAngle) * 12,
        worldAngle,
        ctx.speed * rMod,
        (i / n) * 0.25,
        curveSign * 1.35, // p0: curve angular vel for blooming petals
        120,              // p1: gentle accel
      );
    }
  });

  // 4. Star Polygon Formation (5-point or 6-point glowing star that expands preserving star geometry!)
  registry.registerEmitter('emit.star_polygon', (ctx) => {
    const n = Math.max(10, Math.round(ctx.count));
    const points = Math.max(5, Math.round(ctx.param0 || 5));
    const innerRatio = ctx.param1 || 0.45;
    const rot = ctx.baseAngle + ctx.volleyIndex * 0.18;
    const verts = points * 2;
    for (let i = 0; i < n; i++) {
      const f = (i / n) * verts;
      const idx0 = Math.floor(f) % verts;
      const idx1 = (idx0 + 1) % verts;
      const segT = f - Math.floor(f);
      const r0 = idx0 % 2 === 0 ? 1.0 : innerRatio;
      const r1 = idx1 % 2 === 0 ? 1.0 : innerRatio;
      const a0 = rot + (idx0 / verts) * TAU;
      const a1 = rot + (idx1 / verts) * TAU;
      const vx = Math.cos(a0) * r0 * (1 - segT) + Math.cos(a1) * r1 * segT;
      const vy = Math.sin(a0) * r0 * (1 - segT) + Math.sin(a1) * r1 * segT;
      const mag = Math.hypot(vx, vy) || 0.01;
      const ang = Math.atan2(vy, vx);
      ctx.emit(
        Math.cos(ang) * 10,
        Math.sin(ang) * 10,
        ang,
        ctx.speed * mag,
        i / n, // Full rainbow hue around star!
      );
    }
  });

  // 5. Symmetrical Weaving Wings (twin sweeping wing curtains)
  registry.registerEmitter('emit.wing_mirror', (ctx) => {
    const pairs = Math.max(1, Math.round(ctx.count / 2));
    const sweep = Math.sin(ctx.volleyIndex * 0.35) * (ctx.spreadRad * 0.45);
    for (let i = 0; i < pairs; i++) {
      const lateral = 18 + i * 16;
      const spread = (i / Math.max(1, pairs)) * ctx.spreadRad * 0.35;
      const perp = ctx.baseAngle + Math.PI * 0.5;
      const ox = Math.cos(perp) * lateral;
      const oy = Math.sin(perp) * lateral;
      const aL = ctx.baseAngle - spread + sweep;
      const aR = ctx.baseAngle + spread - sweep;
      ctx.emit(-ox, -oy, aL, ctx.speed * (1 - i * 0.04), -0.05 * i);
      ctx.emit(ox, oy, aR, ctx.speed * (1 - i * 0.04), 0.05 * i);
    }
  });

  // 6. Parallel Curtain Wall (rows with cosine velocity wave)
  registry.registerEmitter('emit.curtain_wall', (ctx) => {
    const n = Math.max(2, Math.round(ctx.count));
    const width = ctx.param0 || 120;
    const perp = ctx.baseAngle + Math.PI * 0.5;
    for (let i = 0; i < n; i++) {
      const frac = n === 1 ? 0 : (i / (n - 1)) - 0.5;
      const dist = frac * width;
      const speedWave = 1 + Math.cos(frac * Math.PI) * 0.18;
      ctx.emit(Math.cos(perp) * dist, Math.sin(perp) * dist, ctx.baseAngle, ctx.speed * speedWave, frac * 0.12);
    }
  });

  // 7. Concentric Ring Wave with optional Safe Gap (for Bosses & Clear Waves)
  registry.registerEmitter('emit.ring_wave', (ctx) => {
    const n = Math.max(6, Math.round(ctx.count));
    const gapRad = ctx.param0 || 0; // e.g., Math.PI / 3 safe corridor
    const spin = ctx.volleyIndex * (ctx.param1 || 0.16);
    for (let i = 0; i < n; i++) {
      const rel = (i / n) * TAU;
      // Skip bullets inside the safe gap centered around baseAngle
      if (gapRad > 0) {
        let diff = rel;
        if (diff > Math.PI) diff -= TAU;
        if (Math.abs(diff) < gapRad * 0.5) continue;
      }
      const a = ctx.baseAngle + rel + spin;
      ctx.emit(Math.cos(a) * 16, Math.sin(a) * 16, a, ctx.speed, i / n);
    }
  });

  // 8. Ribbon Stream (sine-sweeping rainbow stream)
  registry.registerEmitter('emit.ribbon_stream', (ctx) => {
    const n = Math.max(1, Math.round(ctx.count));
    const wobble = Math.sin(ctx.volleyIndex * 0.42) * ctx.spreadRad * 0.5;
    for (let i = 0; i < n; i++) {
      const frac = n === 1 ? 0 : (i / (n - 1)) - 0.5;
      const a = ctx.baseAngle + wobble + frac * ctx.spreadRad * 0.35;
      ctx.emit(0, 0, a, ctx.speed * (0.92 + 0.16 * Math.abs(frac)), (ctx.volleyIndex * 0.05 + i * 0.12) % 1, 10, 180);
    }
  });
}
