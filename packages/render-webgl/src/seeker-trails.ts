import { INSTANCE_STRIDE, SHAPE_DART, type InstanceLayerBuffer } from '@danmaku/core';

export const SEEKER_TRAIL_MAX_TRACKS = 128;
export const SEEKER_TRAIL_MAX_SAMPLES = 22;
export const SEEKER_TRAIL_SEGMENTS = 11;

export function seekerTrailSegmentCount(sampleCount: number): number {
  if (!Number.isFinite(sampleCount) || sampleCount < 2) return 0;
  return Math.min(SEEKER_TRAIL_SEGMENTS, Math.floor(sampleCount) - 1);
}

/**
 * Renderer-owned, bounded, read-only position history for symmetric dart seekers (SHAPE_DART).
 * Ported from danmaku-dod's HomingTrailBuffer so curving homing shots emit true smooth,
 * symmetrically tapered ribbons along their real flight trajectory without touching simulation.
 */
export class SeekerTrailBuffer {
  readonly maxTracks = SEEKER_TRAIL_MAX_TRACKS;
  readonly maxSamples = SEEKER_TRAIL_MAX_SAMPLES;
  private readonly sampleX: Float32Array;
  private readonly sampleY: Float32Array;
  private readonly samples: Uint8Array;
  private readonly active: Uint8Array;
  private readonly lastSeen: Uint32Array;
  private readonly lastAge: Float32Array;
  private readonly lastX: Float32Array;
  private readonly lastY: Float32Array;
  private readonly lastVx: Float32Array;
  private readonly lastVy: Float32Array;
  private readonly coreColor: Uint32Array;
  private readonly rimColor: Uint32Array;
  private readonly headWidth: Float32Array;
  private frame = 0;
  private liveTracks = 0;

  constructor() {
    const total = this.maxTracks * this.maxSamples;
    this.sampleX = new Float32Array(total);
    this.sampleY = new Float32Array(total);
    this.samples = new Uint8Array(this.maxTracks);
    this.active = new Uint8Array(this.maxTracks);
    this.lastSeen = new Uint32Array(this.maxTracks);
    this.lastAge = new Float32Array(this.maxTracks);
    this.lastX = new Float32Array(this.maxTracks);
    this.lastY = new Float32Array(this.maxTracks);
    this.lastVx = new Float32Array(this.maxTracks);
    this.lastVy = new Float32Array(this.maxTracks);
    this.coreColor = new Uint32Array(this.maxTracks);
    this.rimColor = new Uint32Array(this.maxTracks);
    this.headWidth = new Float32Array(this.maxTracks);
  }

  get activeTracks(): number {
    return this.liveTracks;
  }

  isActive(track: number): boolean {
    return track >= 0 && track < this.maxTracks && this.active[track] === 1;
  }

  sampleCount(track: number): number {
    return this.isActive(track) ? this.samples[track]! : 0;
  }

  sampleXAt(track: number, index: number): number {
    const count = this.sampleCount(track);
    return index >= 0 && index < count ? this.sampleX[track * this.maxSamples + index]! : 0;
  }

  sampleYAt(track: number, index: number): number {
    const count = this.sampleCount(track);
    return index >= 0 && index < count ? this.sampleY[track * this.maxSamples + index]! : 0;
  }

  coreColorAt(track: number): number {
    return this.coreColor[track]!;
  }

  rimColorAt(track: number): number {
    return this.rimColor[track]!;
  }

  headWidthAt(track: number): number {
    return this.headWidth[track]!;
  }

  reset(): void {
    this.active.fill(0);
    this.samples.fill(0);
    this.lastSeen.fill(0);
    this.lastAge.fill(0);
    this.frame = 0;
    this.liveTracks = 0;
  }

  /**
   * Read the current allied projectile snapshot once per presented frame and update curved trails
   * for all SHAPE_DART instances. Never writes back to the snapshot.
   */
  sync(dtInput: number, layer: InstanceLayerBuffer | null): number {
    if (!layer || layer.count <= 0) {
      this.expireAll();
      return 0;
    }
    const dt = Number.isFinite(dtInput) ? Math.max(0, Math.min(0.1, dtInput)) : 0;
    this.frame = (this.frame + 1) >>> 0;
    if (this.frame === 0) {
      this.lastSeen.fill(0);
      this.frame = 1;
    }
    const frame = this.frame;
    const data = layer.data;
    const count = layer.count;
    const tolerance = 38 + 980 * dt;

    for (let i = 0; i < count; i++) {
      const o = i * INSTANCE_STRIDE;
      const shape = Math.floor(data[o + 5]! + 0.5);
      if (shape !== SHAPE_DART) continue;

      const px = data[o]!;
      const py = data[o + 1]!;
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;

      const halfW = data[o + 2]!;
      const angle = data[o + 4]!;
      const coreHex = data[o + 6]! >>> 0;
      const rimHex = data[o + 7]! >>> 0;
      const age = Number.isFinite(data[o + 10]!) ? Math.max(0, data[o + 10]!) : 0;

      // Anchor trail attachment slightly behind dart center (symmetric rear exhaust point)
      const tailOffset = halfW * 0.28;
      const tx = px - Math.cos(angle) * tailOffset;
      const ty = py - Math.sin(angle) * tailOffset;

      let best = -1;
      let bestDist2 = (tolerance + 1e-6) * (tolerance + 1e-6);
      for (let t = 0; t < this.maxTracks; t++) {
        if (this.active[t] !== 1 || this.lastSeen[t] === frame) continue;
        if (age + 1e-4 < this.lastAge[t]!) continue;
        if (this.rimColor[t] !== rimHex) continue;
        const lx = this.lastX[t]!;
        const ly = this.lastY[t]!;
        const dxStay = tx - lx;
        const dyStay = ty - ly;
        const stay2 = dxStay * dxStay + dyStay * dyStay;
        const dxMove = tx - (lx + this.lastVx[t]! * dt);
        const dyMove = ty - (ly + this.lastVy[t]! * dt);
        const move2 = dxMove * dxMove + dyMove * dyMove;
        const dist2 = stay2 < move2 ? stay2 : move2;
        if (dist2 <= bestDist2) {
          best = t;
          bestDist2 = dist2;
        }
      }

      let track: number;
      if (best >= 0) {
        track = best;
        const cnt = this.samples[track]!;
        const base = track * this.maxSamples;
        const prevX = this.lastX[track]!;
        const prevY = this.lastY[track]!;
        if (dt > 1e-4) {
          this.lastVx[track] = (tx - prevX) / dt;
          this.lastVy[track] = (ty - prevY) / dt;
        }
        if (cnt > 0) {
          const nx = this.sampleX[base + cnt - 1]!;
          const ny = this.sampleY[base + cnt - 1]!;
          if (Math.hypot(tx - nx, ty - ny) >= 0.4) {
            if (cnt < this.maxSamples) {
              this.sampleX[base + cnt] = tx;
              this.sampleY[base + cnt] = ty;
              this.samples[track] = cnt + 1;
            } else {
              this.sampleX.copyWithin(base, base + 1, base + this.maxSamples);
              this.sampleY.copyWithin(base, base + 1, base + this.maxSamples);
              this.sampleX[base + this.maxSamples - 1] = tx;
              this.sampleY[base + this.maxSamples - 1] = ty;
            }
          }
        } else {
          this.sampleX[base] = tx;
          this.sampleY[base] = ty;
          this.samples[track] = 1;
        }
      } else {
        track = this.allocate(frame);
        const base = track * this.maxSamples;
        this.active[track] = 1;
        this.samples[track] = 1;
        this.sampleX[base] = tx;
        this.sampleY[base] = ty;
        this.lastVx[track] = Math.cos(angle) * 650;
        this.lastVy[track] = Math.sin(angle) * 650;
      }

      this.lastSeen[track] = frame;
      this.lastAge[track] = age;
      this.lastX[track] = tx;
      this.lastY[track] = ty;
      this.coreColor[track] = coreHex;
      this.rimColor[track] = rimHex;
      this.headWidth[track] = Math.max(2.6, Math.min(5.2, halfW * 0.25));
    }

    let live = 0;
    for (let t = 0; t < this.maxTracks; t++) {
      if (this.active[t] !== 1) continue;
      if (this.lastSeen[t] !== frame) {
        this.active[t] = 0;
        this.samples[t] = 0;
      } else {
        live += 1;
      }
    }
    this.liveTracks = live;
    return live;
  }

  private expireAll(): void {
    for (let t = 0; t < this.maxTracks; t++) {
      if (this.active[t] === 1) {
        this.active[t] = 0;
        this.samples[t] = 0;
      }
    }
    this.liveTracks = 0;
  }

  private allocate(frame: number): number {
    for (let t = 0; t < this.maxTracks; t++) {
      if (this.active[t] === 0) return t;
    }
    let victim = 0;
    let victimStale = -1;
    let victimAge = -1;
    for (let t = 0; t < this.maxTracks; t++) {
      const stale = this.lastSeen[t] === frame ? 0 : 1;
      const age = this.lastAge[t]!;
      if (stale > victimStale || (stale === victimStale && age > victimAge)) {
        victim = t;
        victimStale = stale;
        victimAge = age;
      }
    }
    return victim;
  }
}
