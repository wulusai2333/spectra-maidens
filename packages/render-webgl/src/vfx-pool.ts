import {
  INSTANCE_STRIDE,
  SHAPE_DIAMOND,
  SHAPE_ORB,
  SHAPE_PETAL,
  SHAPE_RING,
  SHAPE_STAR5,
  type CueEvent,
  type InstanceLayerBuffer,
} from '@danmaku/core';

interface Particle {
  alive: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  growSpeed: number;
  angle: number;
  angVel: number;
  shape: number;
  coreColor: number;
  rimColor: number;
  age: number;
  life: number;
  glow: number;
}

/**
 * Presentation-only VFX particle pool (NEVER feeds back into simulation).
 * Dedicated visual effects for:
 * - Cascading Prism anisotropic Diamond Flares
 * - High-Voltage Electric Spheres & Flying Blue-White Sparks
 * - Sakura Petal Bursts & Precision Graze Sparks
 * - Shockwave / Bullet-Clear Rings
 */
export class VfxPool {
  readonly capacity: number;
  private readonly items: Particle[];
  private cursor = 0;
  private rngState = 0x517cc1b7;

  constructor(capacity = 2400) {
    this.capacity = capacity;
    this.items = new Array<Particle>(capacity);
    for (let i = 0; i < capacity; i++) {
      this.items[i] = {
        alive: false,
        x: 0, y: 0, vx: 0, vy: 0,
        size: 8, growSpeed: 0, angle: 0, angVel: 0,
        shape: SHAPE_ORB, coreColor: 0xffffff, rimColor: 0xffffff,
        age: 0, life: 0.3, glow: 1,
      };
    }
  }

  private rand(): number {
    // Independent visual-only LCG (never touches simulation RNG!)
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  private spawn(
    x: number, y: number, vx: number, vy: number,
    size: number, growSpeed: number, angle: number, angVel: number,
    shape: number, coreColor: number, rimColor: number, life: number, glow: number,
  ): void {
    const p = this.items[this.cursor]!;
    this.cursor = (this.cursor + 1) % this.capacity;
    p.alive = true;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.size = size; p.growSpeed = growSpeed;
    p.angle = angle; p.angVel = angVel;
    p.shape = shape; p.coreColor = coreColor; p.rimColor = rimColor;
    p.age = 0; p.life = life; p.glow = glow;
  }

  ingestCues(cues: readonly CueEvent[], maxBudget = 220): void {
    let budget = maxBudget; // Per-frame presentation particle cap (scales with quality tier)
    for (let i = 0; i < cues.length && budget > 0; i++) {
      const c = cues[i]!;
      if (c.kind === 'vfx.flare_diamond') {
        // CASCADING PRISM ANISOTROPIC CROSS-DIAMOND IMPACT FLARE (warm rich tone, never whiteout!)
        this.spawn(c.x, c.y, 0, 0, c.radius * 0.75, 42, 0, 0.8, SHAPE_DIAMOND, 0xffd166, c.color, 0.22, 0.85);
        this.spawn(c.x, c.y, 0, 0, c.radius * 0.90, 48, Math.PI * 0.25, -0.8, SHAPE_STAR5, 0xf59e0b, c.color, 0.20, 0.75);
        this.spawn(c.x, c.y, 0, 0, c.radius * 0.45, 130, 0, 0, SHAPE_RING, 0xfbbf24, c.color, 0.24, 0.7);
        for (let k = 0; k < 3; k++) {
          const a = this.rand() * Math.PI * 2;
          const spd = 110 + this.rand() * 190;
          this.spawn(c.x, c.y, Math.cos(a) * spd, Math.sin(a) * spd, 5, -10, a, 0, SHAPE_DIAMOND, 0xfde047, c.color, 0.24, 0.75);
        }
        budget -= 6;
      } else if (c.kind === 'vfx.electric_sphere') {
        // HIGH-VOLTAGE PLASMA SPHERE & COBALT SPARKS (rich deep electric blue, never whiteout!)
        this.spawn(c.x, c.y, 0, 0, c.radius * 0.68, 25, 0, 8, SHAPE_ORB, 0x7dd3fc, c.color, 0.22, 0.9);
        this.spawn(c.x, c.y, 0, 0, c.radius * 0.55, 155, 0, 0, SHAPE_RING, 0x38bdf8, c.color, 0.25, 0.75);
        for (let k = 0; k < 4; k++) {
          const a = this.rand() * Math.PI * 2;
          const spd = 140 + this.rand() * 250;
          this.spawn(c.x, c.y, Math.cos(a) * spd, Math.sin(a) * spd, 4.8, -9, a, 12, SHAPE_DIAMOND, 0x7dd3fc, 0x2563eb, 0.24, 0.8);
        }
        budget -= 6;
      } else if (c.kind === 'vfx.ring_burst') {
        this.spawn(c.x, c.y, 0, 0, Math.max(16, c.radius * 0.35), c.radius * 2.4, 0, 0, SHAPE_RING, c.color, c.color, 0.34, 0.8);
        for (let k = 0; k < 4; k++) {
          const a = this.rand() * Math.PI * 2;
          const spd = 85 + this.rand() * 180;
          this.spawn(c.x, c.y, Math.cos(a) * spd, Math.sin(a) * spd, 6, -12, a, 4, SHAPE_STAR5, c.color, c.color, 0.30, 0.75);
        }
        budget -= 5;
      } else if (c.kind === 'vfx.petal_burst') {
        for (let k = 0; k < 4; k++) {
          const a = this.rand() * Math.PI * 2;
          const spd = 60 + this.rand() * 140;
          this.spawn(c.x, c.y, Math.cos(a) * spd, Math.sin(a) * spd, 8.5, -8, a, 6, SHAPE_PETAL, 0xfbcfe8, c.color, 0.36, 0.75);
        }
        budget -= 4;
      } else if (c.kind === 'vfx.brush_spark') {
        // Crisp Precision Graze Spark!
        for (let k = 0; k < 3; k++) {
          const a = this.rand() * Math.PI * 2;
          const spd = 140 + this.rand() * 160;
          this.spawn(c.x, c.y, Math.cos(a) * spd, Math.sin(a) * spd, 5.5, -12, a, 8, SHAPE_STAR5, 0xe0f2fe, 0x38bdf8, 0.22, 0.95);
        }
        budget -= 3;
      } else if (c.kind === 'vfx.spark_burst') {
        const count = c.priority === 0 ? 12 : 4;
        for (let k = 0; k < count; k++) {
          const a = this.rand() * Math.PI * 2;
          const spd = 80 + this.rand() * (c.priority === 0 ? 300 : 160);
          this.spawn(c.x, c.y, Math.cos(a) * spd, Math.sin(a) * spd, c.priority === 0 ? 9 : 5.5, -12, a, 5, SHAPE_DIAMOND, c.color, c.color, 0.30, 0.75);
        }
        if (c.priority <= 1) {
          this.spawn(c.x, c.y, 0, 0, 12, c.radius * 2.6, 0, 0, SHAPE_RING, c.color, c.color, 0.28, 0.7);
        }
        budget -= count + 1;
      }
    }
  }

  stepAndPack(dt: number, out: InstanceLayerBuffer): void {
    let count = 0;
    const data = out.data;
    const drag = dt > 0 ? Math.pow(0.94, dt * 60) : 1;
    for (let i = 0; i < this.capacity; i++) {
      const p = this.items[i]!;
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= drag;
      p.vy *= drag;
      p.size = Math.max(1, p.size + p.growSpeed * dt);
      p.angle += p.angVel * dt;

      if (count < out.capacity) {
        const t = p.age / p.life;
        const alpha = (1 - t) * (1 - t);
        const o = count * INSTANCE_STRIDE;
        data[o] = p.x;
        data[o + 1] = p.y;
        data[o + 2] = p.size;
        data[o + 3] = p.shape === SHAPE_DIAMOND ? p.size * 0.58 : p.size;
        data[o + 4] = p.angle;
        data[o + 5] = p.shape;
        data[o + 6] = p.coreColor;
        data[o + 7] = p.rimColor;
        data[o + 8] = alpha;
        data[o + 9] = p.glow;
        data[o + 10] = t;
        data[o + 11] = 0;
        count++;
      }
    }
    out.count = count;
  }

  clear(): void {
    for (const p of this.items) p.alive = false;
  }
}
