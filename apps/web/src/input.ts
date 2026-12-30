import type { PlayerInputState } from '@danmaku/engine';
import { screenToArenaDelta, type ViewportMetrics } from '@danmaku/render-webgl';

/**
 * Zero-sticky-key input controller.
 * - Supports WASD / Arrow keys + Shift Precision Focus Mode + Space Overdrive + Mouse/Touch relative drag.
 * - Clears all pressed keys & drags immediately on blur, visibilitychange, right-click, or UI click.
 */
export class InputController {
  private readonly keys = new Set<string>();
  private dragPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private accumDragX = 0;
  private accumDragY = 0;
  private overdriveQueued = false;
  private confirmQueued = false;
  touchFocusHeld = false;
  dragSensitivity = 1.0;

  private readonly canvas: HTMLCanvasElement;
  private readonly getViewport: () => ViewportMetrics;
  private readonly onAudioUnlock: () => void;
  private readonly onToggleMute: () => void;
  private readonly onTogglePause: () => void;
  private readonly onEscape: () => boolean;
  private readonly onEvolutionPick: (index: number) => boolean;
  private readonly isGameplayBlocked: () => boolean;

  constructor(
    canvas: HTMLCanvasElement,
    getViewport: () => ViewportMetrics,
    callbacks: {
      onAudioUnlock: () => void;
      onToggleMute: () => void;
      onTogglePause: () => void;
      onEscape?: () => boolean;
      onEvolutionPick: (index: number) => boolean;
      isGameplayBlocked?: () => boolean;
    },
  ) {
    this.canvas = canvas;
    this.getViewport = getViewport;
    this.onAudioUnlock = callbacks.onAudioUnlock;
    this.onToggleMute = callbacks.onToggleMute;
    this.onTogglePause = callbacks.onTogglePause;
    this.onEscape = callbacks.onEscape ?? (() => false);
    this.onEvolutionPick = callbacks.onEvolutionPick;
    this.isGameplayBlocked = callbacks.isGameplayBlocked ?? (() => false);
    this.bind();
  }

  clearAll(): void {
    this.keys.clear();
    this.dragPointerId = null;
    this.accumDragX = 0;
    this.accumDragY = 0;
    this.touchFocusHeld = false;
  }

  sample(): PlayerInputState {
    let mx = 0;
    let my = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;

    const focus = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchFocusHeld;
    const dragActive = this.accumDragX !== 0 || this.accumDragY !== 0;
    const dx = this.accumDragX;
    const dy = this.accumDragY;
    this.accumDragX = 0;
    this.accumDragY = 0;

    const triggerOverdrive = this.overdriveQueued;
    this.overdriveQueued = false;
    const confirmAction = this.confirmQueued;
    this.confirmQueued = false;

    return {
      moveX: mx,
      moveY: my,
      focus,
      dragActive,
      dragDeltaX: dx,
      dragDeltaY: dy,
      triggerOverdrive,
      confirmAction,
    };
  }

  private isFormElement(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target.isContentEditable;
  }

  private bind(): void {
    window.addEventListener('keydown', (e) => {
      this.onAudioUnlock();
      if (e.code === 'Escape') {
        if (this.onEscape()) {
          e.preventDefault();
          this.clearAll();
          return;
        }
        if (!this.isGameplayBlocked()) {
          this.onTogglePause();
          this.clearAll();
        }
        return;
      }
      if (this.isFormElement(e.target)) return;

      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
        const idx = e.code === 'Digit1' ? 0 : e.code === 'Digit2' ? 1 : 2;
        if (this.onEvolutionPick(idx)) {
          e.preventDefault();
          this.clearAll();
          return;
        }
      }
      if (e.code === 'KeyM') {
        this.onToggleMute();
        return;
      }
      if (this.isGameplayBlocked()) return;

      if (e.code === 'KeyZ' || e.code === 'Enter') {
        this.confirmQueued = true;
      }
      if (e.code === 'Space' || e.code === 'KeyX') {
        e.preventDefault();
        this.overdriveQueued = true;
        return;
      }
      if (e.code === 'KeyP') {
        this.onTogglePause();
        this.clearAll();
        return;
      }
      if (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // Zero sticky keys on blur, tab switch, or right-click
    window.addEventListener('blur', () => this.clearAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearAll();
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.clearAll();
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.onAudioUnlock();
      if (e.button === 2) {
        this.clearAll();
        return;
      }
      // Keep the primary active drag finger locked so secondary touch fingers never hijack movement
      if (this.dragPointerId !== null && this.dragPointerId !== e.pointerId) {
        return;
      }
      this.dragPointerId = e.pointerId;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures on detached/synthetic pointers
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.dragPointerId !== e.pointerId) return;
      const dxCss = e.clientX - this.lastPointerX;
      const dyCss = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      const arenaDelta = screenToArenaDelta(dxCss, dyCss, this.getViewport());
      this.accumDragX += arenaDelta.dx * this.dragSensitivity;
      this.accumDragY += arenaDelta.dy * this.dragSensitivity;
    });

    const endDrag = (e: PointerEvent) => {
      if (this.dragPointerId === e.pointerId) {
        this.dragPointerId = null;
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }
}
