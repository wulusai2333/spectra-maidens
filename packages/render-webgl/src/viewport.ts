import { ARENA_HEIGHT, ARENA_WIDTH } from '@danmaku/core';

export interface ViewportMetrics {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly dpr: number;
  readonly isPortrait: boolean;
  /** Scale from arena logical coordinates (900x1350) to CSS pixels. */
  readonly scale: number;
  /** Top-left of the canonical vertical arena in CSS pixels. */
  readonly arenaOffsetX: number;
  readonly arenaOffsetY: number;
  readonly arenaPixelW: number;
  readonly arenaPixelH: number;
  /** Left/right cosmic wing widths in CSS pixels (used by desktop docked HUD!). */
  readonly sideWingWidth: number;
}

/**
 * Full-bleed vertical-first viewport computation.
 * - Portrait screens: vertical arena fills width/height cleanly with safe top/bottom bands.
 * - Landscape / widescreen desktops: vertical arena stands full-height centered with zero HUD overlap;
 *   left/right cosmic starfield wings fill 100% of screen width with zero black bars!
 */
export function computeViewport(cssWidth: number, cssHeight: number, dpr = 1): ViewportMetrics {
  const w = Math.max(320, cssWidth);
  const h = Math.max(320, cssHeight);
  const isPortrait = h >= w * 1.05;

  // On portrait leave comfortable finger-friendly top/bottom HUD clearance; on desktop leave tiny breathing margin
  const padTop = isPortrait ? 60 : 12;
  const padBottom = isPortrait ? 72 : 12;
  const padSide = isPortrait ? 4 : 12;

  const availW = Math.max(200, w - padSide * 2);
  const availH = Math.max(240, h - padTop - padBottom);

  const scale = Math.min(availW / ARENA_WIDTH, availH / ARENA_HEIGHT);
  const arenaPixelW = ARENA_WIDTH * scale;
  const arenaPixelH = ARENA_HEIGHT * scale;
  const arenaOffsetX = (w - arenaPixelW) * 0.5;
  const arenaOffsetY = padTop + (availH - arenaPixelH) * 0.5;
  const sideWingWidth = Math.max(0, arenaOffsetX);

  return {
    cssWidth: w,
    cssHeight: h,
    dpr: Math.min(2, Math.max(1, dpr)),
    isPortrait,
    scale,
    arenaOffsetX,
    arenaOffsetY,
    arenaPixelW,
    arenaPixelH,
    sideWingWidth,
  };
}

export function screenToArenaDelta(dxCss: number, dyCss: number, vp: ViewportMetrics): { dx: number; dy: number } {
  const inv = 1 / Math.max(0.001, vp.scale);
  return { dx: dxCss * inv, dy: dyCss * inv };
}
