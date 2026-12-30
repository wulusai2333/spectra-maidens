import type { CueEvent } from '@danmaku/core';
import type { ViewportMetrics } from '@danmaku/render-webgl';

interface FloatItem {
  alive: boolean;
  x: number;
  y: number;
  vy: number;
  text: string;
  colorCss: string;
  age: number;
  life: number;
  scale: number;
}

/**
 * Lightweight, toggleable Canvas2D floating damage / sonic-boom / phase-break text overlay.
 * Strictly read-only presentation consumer (capped at 64 pooled entries, zero GC in steady state).
 */
export class FloatingTextOverlay {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pool: FloatItem[];
  private cursor = 0;
  enabled = true;

  constructor(canvas: HTMLCanvasElement, capacity = 64) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for FloatingTextOverlay');
    this.ctx = ctx;
    this.pool = Array.from({ length: capacity }, () => ({
      alive: false,
      x: 0,
      y: 0,
      vy: -55,
      text: '',
      colorCss: '#fef08a',
      age: 0,
      life: 0.65,
      scale: 1,
    }));
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const safeDpr = Math.min(2, Math.max(1, dpr || 1));
    const w = Math.max(1, Math.round(cssWidth * safeDpr));
    const h = Math.max(1, Math.round(cssHeight * safeDpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
  }

  clear(): void {
    for (const item of this.pool) item.alive = false;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  ingestCues(cues: readonly CueEvent[]): void {
    if (!this.enabled) return;
    let perFrame = 0;
    for (let i = 0; i < cues.length && perFrame < 8; i++) {
      const c = cues[i]!;
      if (c.kind !== 'vfx.float_text' || !c.label) continue;
      const item = this.pool[this.cursor]!;
      this.cursor = (this.cursor + 1) % this.pool.length;
      const isNarrative = c.priority === 0 || c.label.length >= 8;
      item.alive = true;
      item.x = c.x;
      item.y = c.y;
      item.vy = isNarrative ? -14 : -58;
      item.text = c.label;
      item.colorCss = `#${(c.color & 0xffffff).toString(16).padStart(6, '0')}`;
      item.age = 0;
      item.life = isNarrative
        ? Math.min(6.4, Math.max(3.4, 2.2 + c.label.length * 0.14))
        : 0.78;
      item.scale = c.priority === 0 ? 1.24 : Math.min(1.2, 0.92 + c.intensity * 0.25);
      perFrame++;
    }
  }

  render(vp: ViewportMetrics, dtSec: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, vp.cssWidth, vp.cssHeight);
    if (!this.enabled) return;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const drag = dtSec > 0 ? Math.pow(0.96, dtSec * 60) : 1;
    for (let i = 0; i < this.pool.length; i++) {
      const it = this.pool[i]!;
      if (!it.alive) continue;
      it.age += dtSec;
      if (it.age >= it.life) {
        it.alive = false;
        continue;
      }
      it.y += it.vy * dtSec;
      it.vy *= drag;

      const t = it.age / it.life;
      const isLongText = it.life >= 2.5;
      const alpha = isLongText
        ? (t < 0.08 ? t / 0.08 : t < 0.78 ? 1 : Math.max(0, 1 - (t - 0.78) / 0.22))
        : (t < 0.15 ? t / 0.15 : 1 - Math.pow((t - 0.15) / 0.85, 1.8));
      const pop = t < 0.10 ? 0.76 + (t / 0.10) * 0.34 : 1.0;
      const sx = vp.arenaOffsetX + it.x * vp.scale;
      const sy = vp.arenaOffsetY + it.y * vp.scale;
      const fontSize = Math.max(11, Math.round(14 * it.scale * pop * Math.min(1.15, Math.max(0.75, vp.scale))));

      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = 'rgba(4, 7, 18, 0.9)';
      ctx.strokeText(it.text, sx, sy);
      ctx.fillStyle = it.colorCss;
      ctx.fillText(it.text, sx, sy);
    }
    ctx.globalAlpha = 1;
  }
}
