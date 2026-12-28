import {
  BEAM_AURA_CIRCLE,
  BEAM_COLUMN,
  BEAM_FRACTAL_ARC,
  BEAM_PULSE_RING,
  BEAM_REFRACT,
  BEAM_RIBBON,
  BEAM_STRIDE,
  BEAM_TELEGRAPH,
  createInstanceLayer,
  INSTANCE_STRIDE,
  SHAPE_CRAFT,
  SHAPE_DIAMOND,
  SHAPE_HEXAGON,
  SHAPE_ORB,
  SHAPE_RICE,
  SHAPE_RING,
  SHAPE_SIGIL,
  SPRITE_NONE,
  type InstanceLayerBuffer,
  type RenderSnapshot,
} from '@danmaku/core';
import { BEAM_FRAG, BEAM_VERT, BG_FRAG, BG_VERT, SDF_FRAG, SDF_VERT, SPRITE_FRAG, SPRITE_VERT } from './shaders';
import {
  parseRigManifest,
  RigRuntimePool,
  type RigDefinition,
  type RigManifest,
  type RigReactionFlags,
  type RigSolvedPart,
} from './sprite-rig';
import { computeViewport, type ViewportMetrics } from './viewport';
import { VfxPool } from './vfx-pool';

const BEAM_VERTEX_FLOATS = 12; // pos(2) + uv(2) + coreCol(3) + rimCol(3) + alphaMode(2)
const MAX_BEAM_QUADS = 12000;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('WebGL2 createShader failed');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'unknown';
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${log}`);
  }
  return sh;
}

function linkProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram();
  if (!p) throw new Error('WebGL2 createProgram failed');
  const v = compileShader(gl, gl.VERTEX_SHADER, vs);
  const f = compileShader(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p) ?? 'unknown';
    gl.deleteProgram(p);
    throw new Error(`Program link error: ${log}`);
  }
  return p;
}

function unpackRgbNorm(hex: number): [number, number, number] {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

/** Deterministic fast hash for procedural jagged Fractal Arc Lightning vertices (re-jitters every 2 ticks!). */
function boltRand(seed: number, step: number): number {
  let x = (Math.imul(seed ^ (step * 374761393), 668265263) ^ 0x5bf03635) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * 9-Layer WebGL2 Instanced SDF + Cascading Prism Beam + High-Voltage Fractal Lightning Renderer.
 * Strictly read-only: never mutates simulation state.
 */
export class WebGLDanmakuRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly bgProg: WebGLProgram;
  private readonly sdfProg: WebGLProgram;
  private readonly beamProg: WebGLProgram;
  private readonly spriteProg: WebGLProgram;

  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly sdfVao: WebGLVertexArrayObject;
  private readonly sdfInstanceBuf: WebGLBuffer;
  private readonly beamVao: WebGLVertexArrayObject;
  private readonly beamVertexBuf: WebGLBuffer;
  private readonly spriteVao: WebGLVertexArrayObject;
  private readonly spriteTextures = new Map<number, { tex: WebGLTexture; aspect: number }>();
  private readonly rigAtlasTextures = new Map<number, { tex: WebGLTexture; width: number; height: number }>();
  private readonly rigDefs = new Map<number, RigDefinition>();
  private rigManifest: RigManifest | null = null;
  private readonly rigPool = new RigRuntimePool();
  private readonly unitSlotCounts = new Map<number, number>();
  private lastRenderSnapTimeSec = -1;
  private majorPhaseBreakUntilSec = -1;
  private readonly beamVerts = new Float32Array(MAX_BEAM_QUADS * 6 * BEAM_VERTEX_FLOATS);
  private beamFloatCursor = 0;

  private readonly vfxPool = new VfxPool(2400);
  private readonly vfxLayer: InstanceLayerBuffer = createInstanceLayer(2400);
  private readonly playerLayer: InstanceLayerBuffer = createInstanceLayer(16);
  private readonly playerOverlayLayer: InstanceLayerBuffer = createInstanceLayer(8);
  private readonly sdfUnitsLayer: InstanceLayerBuffer = createInstanceLayer(1024);
  private readonly ringOverlayLayer: InstanceLayerBuffer = createInstanceLayer(256);

  viewport: ViewportMetrics;
  playerBulletOpacity = 1.0;  // 1.0 = full original bright vibrancy; dragging down (0.15..1.0) smoothly subdues bullet presence
  fxIntensity = 1.0;          // 1.0 = full original beam/lightning/VFX brightness; dragging down (0.25..1.0) smoothly dims FX
  enemyVisibility = 0.48;     // Dual-pass enemy visibility through dense danmaku (0.30..0.80)
  alwaysShowHitbox = false;
  bloomEnabled = true;
  useLineArtSprites = true;
  spriteBackdropOpacity = 1.0; // 1.0 = full authored frosted/translucent silhouette; 0.0 = hollow wireframe test
  qualityTier: 'low' | 'medium' | 'high' = 'high';

  // Cached uniform locations
  private readonly bgU: Record<string, WebGLUniformLocation | null>;
  private readonly sdfU: Record<string, WebGLUniformLocation | null>;
  private readonly beamU: Record<string, WebGLUniformLocation | null>;
  private readonly spriteU: Record<string, WebGLUniformLocation | null>;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      powerPreference: 'high-performance',
      desynchronized: true,
    });
    if (!gl) throw new Error('WebGL2 is required to render this game.');
    this.gl = gl;

    this.bgProg = linkProgram(gl, BG_VERT, BG_FRAG);
    this.sdfProg = linkProgram(gl, SDF_VERT, SDF_FRAG);
    this.beamProg = linkProgram(gl, BEAM_VERT, BEAM_FRAG);
    this.spriteProg = linkProgram(gl, SPRITE_VERT, SPRITE_FRAG);

    this.bgU = {
      uTime: gl.getUniformLocation(this.bgProg, 'uTime'),
      uHue: gl.getUniformLocation(this.bgProg, 'uHue'),
      uBoss: gl.getUniformLocation(this.bgProg, 'uBoss'),
      uResolution: gl.getUniformLocation(this.bgProg, 'uResolution'),
      uArenaRect: gl.getUniformLocation(this.bgProg, 'uArenaRect'),
      uEdgeFlashColor: gl.getUniformLocation(this.bgProg, 'uEdgeFlashColor'),
      uEdgeFlashAlpha: gl.getUniformLocation(this.bgProg, 'uEdgeFlashAlpha'),
    };
    this.sdfU = {
      uResolution: gl.getUniformLocation(this.sdfProg, 'uResolution'),
      uArenaOffset: gl.getUniformLocation(this.sdfProg, 'uArenaOffset'),
      uScale: gl.getUniformLocation(this.sdfProg, 'uScale'),
      uShake: gl.getUniformLocation(this.sdfProg, 'uShake'),
      uAlphaScale: gl.getUniformLocation(this.sdfProg, 'uAlphaScale'),
      uPremultiply: gl.getUniformLocation(this.sdfProg, 'uPremultiply'),
      uBloomBoost: gl.getUniformLocation(this.sdfProg, 'uBloomBoost'),
      uCoreMix: gl.getUniformLocation(this.sdfProg, 'uCoreMix'),
    };
    this.beamU = {
      uResolution: gl.getUniformLocation(this.beamProg, 'uResolution'),
      uArenaOffset: gl.getUniformLocation(this.beamProg, 'uArenaOffset'),
      uScale: gl.getUniformLocation(this.beamProg, 'uScale'),
      uShake: gl.getUniformLocation(this.beamProg, 'uShake'),
      uBloomBoost: gl.getUniformLocation(this.beamProg, 'uBloomBoost'),
    };
    this.spriteU = {
      uResolution: gl.getUniformLocation(this.spriteProg, 'uResolution'),
      uArenaOffset: gl.getUniformLocation(this.spriteProg, 'uArenaOffset'),
      uScale: gl.getUniformLocation(this.spriteProg, 'uScale'),
      uShake: gl.getUniformLocation(this.spriteProg, 'uShake'),
      uRect: gl.getUniformLocation(this.spriteProg, 'uRect'),
      uPivot: gl.getUniformLocation(this.spriteProg, 'uPivot'),
      uUvRect: gl.getUniformLocation(this.spriteProg, 'uUvRect'),
      uRotation: gl.getUniformLocation(this.spriteProg, 'uRotation'),
      uTex: gl.getUniformLocation(this.spriteProg, 'uTex'),
      uAlpha: gl.getUniformLocation(this.spriteProg, 'uAlpha'),
      uBackdropScale: gl.getUniformLocation(this.spriteProg, 'uBackdropScale'),
      uHitFlash: gl.getUniformLocation(this.spriteProg, 'uHitFlash'),
      uShock: gl.getUniformLocation(this.spriteProg, 'uShock'),
      uBloomBoost: gl.getUniformLocation(this.spriteProg, 'uBloomBoost'),
      uTime: gl.getUniformLocation(this.spriteProg, 'uTime'),
    };

    // Empty VAO for full-screen triangle strip
    this.emptyVao = gl.createVertexArray()!;

    // Instanced SDF VAO
    this.sdfVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.sdfVao);
    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.sdfInstanceBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sdfInstanceBuf);
    gl.bufferData(gl.ARRAY_BUFFER, 16384 * INSTANCE_STRIDE * 4, gl.DYNAMIC_DRAW);
    const strideBytes = INSTANCE_STRIDE * 4;
    for (let loc = 1; loc <= 3; loc++) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, strideBytes, (loc - 1) * 16);
      gl.vertexAttribDivisor(loc, 1);
    }

    // Dynamic Beam & Procedural Fractal Lightning Mesh VAO
    this.beamVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.beamVao);
    this.beamVertexBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.beamVertexBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.beamVerts.byteLength, gl.DYNAMIC_DRAW);
    const bStride = BEAM_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, bStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, bStride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, bStride, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, bStride, 28);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, bStride, 40);

    // Textured Line-Art Sprite Quad VAO
    this.spriteVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.spriteVao);
    const sQuadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, sQuadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindVertexArray(null);
    this.viewport = computeViewport(window.innerWidth, window.innerHeight, window.devicePixelRatio);
    this.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  }

  resize(cssWidth: number, cssHeight: number, dpr = window.devicePixelRatio): ViewportMetrics {
    this.viewport = computeViewport(cssWidth, cssHeight, dpr);
    const bw = Math.max(1, Math.round(this.viewport.cssWidth * this.viewport.dpr));
    const bh = Math.max(1, Math.round(this.viewport.cssHeight * this.viewport.dpr));
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    this.gl.viewport(0, 0, bw, bh);
    return this.viewport;
  }

  clearVfx(): void {
    this.vfxPool.clear();
    this.rigPool.clear();
    this.lastRenderSnapTimeSec = -1;
    this.majorPhaseBreakUntilSec = -1;
  }

  private uploadImageTexture(img: HTMLImageElement): WebGLTexture | null {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  /**
   * Registers and uploads a transparent PNG/SVG sprite texture for a sprite slot ID.
   * Graceful fallback: until loaded (or if missing), the slot renders via procedural SDF.
   */
  loadSpriteTexture(slotId: number, url: string): Promise<boolean> {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const tex = this.uploadImageTexture(img);
        if (!tex) {
          resolve(false);
          return;
        }
        const prev = this.spriteTextures.get(slotId);
        if (prev) this.gl.deleteTexture(prev.tex);
        const aspect = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1.0;
        this.spriteTextures.set(slotId, { tex, aspect });
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = url;
    });
  }

  /**
   * Registers and uploads a multi-part Sprite Rig atlas texture for a sprite slot ID.
   * Graceful fallback: if missing or 404, the slot seamlessly falls back to `fallbackTexture` or SDF.
   */
  loadRigAtlasTexture(slotId: number, url: string): Promise<boolean> {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const tex = this.uploadImageTexture(img);
        if (!tex) {
          resolve(false);
          return;
        }
        const prev = this.rigAtlasTextures.get(slotId);
        if (prev) this.gl.deleteTexture(prev.tex);
        this.rigAtlasTextures.set(slotId, {
          tex,
          width: img.naturalWidth || 1024,
          height: img.naturalHeight || 1024,
        });
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = url;
    });
  }

  /**
   * Loads `rig-manifest.json`, registers all multi-part rig definitions, and attempts to preload
   * each rig's atlas texture (with automatic fallback to single-image `fallbackTexture` on 404).
   */
  async loadRigManifest(url: string): Promise<boolean> {
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      const raw: unknown = await res.json();
      const manifest = parseRigManifest(raw);
      if (!manifest) return false;

      this.rigManifest = manifest;
      this.rigPool.setDefaults(manifest.defaults);
      this.rigDefs.clear();

      const tasks: Promise<boolean>[] = [];
      for (const rig of manifest.rigs.values()) {
        this.rigDefs.set(rig.slotId, rig);
        if (rig.renderMode !== 'fallback_only' && rig.atlasTexture.length > 0) {
          tasks.push(this.loadRigAtlasTexture(rig.slotId, rig.atlasTexture));
        }
        if (rig.fallbackTexture.length > 0 && !this.spriteTextures.has(rig.slotId)) {
          tasks.push(this.loadSpriteTexture(rig.slotId, rig.fallbackTexture));
        }
      }

      await Promise.allSettled(tasks);
      return true;
    } catch {
      return false;
    }
  }

  getRigManifest(): RigManifest | null {
    return this.rigManifest;
  }

  hasActiveRigAtlas(slotId: number): boolean {
    if (!this.useLineArtSprites || slotId === SPRITE_NONE) return false;
    const rig = this.rigDefs.get(slotId);
    if (!rig || rig.renderMode === 'fallback_only') return false;
    return this.rigAtlasTextures.has(slotId);
  }

  private hasActiveSprite(slotId: number): boolean {
    if (!this.useLineArtSprites || slotId === SPRITE_NONE) return false;
    return this.hasActiveRigAtlas(slotId) || this.spriteTextures.has(slotId);
  }

  render(snap: RenderSnapshot, dtSec: number): void {
    const gl = this.gl;
    const vp = this.viewport;

    // Reset presentation-only rig springs if simulation time jumped backwards (mode switch / world reset)
    if (this.lastRenderSnapTimeSec >= 0 && snap.timeSec < this.lastRenderSnapTimeSec - 1e-4) {
      this.rigPool.clear();
      this.lastRenderSnapTimeSec = -1;
      this.majorPhaseBreakUntilSec = -1;
    }
    const rigDt = this.lastRenderSnapTimeSec < 0
      ? Math.max(0, dtSec)
      : Math.max(0, snap.timeSec - this.lastRenderSnapTimeSec);
    this.lastRenderSnapTimeSec = snap.timeSec;

    // Detect major phase-break cues purely in presentation space for rig reaction playback
    if (snap.majorEncounterActive) {
      for (let i = 0; i < snap.cues.length; i++) {
        const kind = snap.cues[i]!.kind;
        if (kind === 'sfx.major_warning' || kind === 'vfx.clear_pulse') {
          this.majorPhaseBreakUntilSec = Math.max(this.majorPhaseBreakUntilSec, snap.timeSec + 1.2);
          break;
        }
      }
    } else {
      this.majorPhaseBreakUntilSec = -1;
    }

    // Ingest new visual cues into presentation-only VFX pool (budget scales with qualityTier)
    const vfxBudget = this.qualityTier === 'low' ? 65 : this.qualityTier === 'medium' ? 140 : 220;
    this.vfxPool.ingestCues(snap.cues, vfxBudget);
    this.vfxPool.stepAndPack(dtSec, this.vfxLayer);

    // Subtle procedural screen shake
    const shakeX = snap.screenShake > 0 ? Math.sin(snap.tick * 1.9) * snap.screenShake : 0;
    const shakeY = snap.screenShake > 0 ? Math.cos(snap.tick * 2.3) * snap.screenShake : 0;

    // ---- L1: Full-Bleed Deep-Space Background & Edge Flash ----
    gl.disable(gl.BLEND);
    gl.useProgram(this.bgProg);
    gl.bindVertexArray(this.emptyVao);
    gl.uniform1f(this.bgU.uTime!, snap.timeSec);
    gl.uniform1f(this.bgU.uHue!, snap.paletteHue);
    gl.uniform1f(this.bgU.uBoss!, snap.majorEncounterActive ? 1.0 : 0.0);
    gl.uniform2f(this.bgU.uResolution!, vp.cssWidth, vp.cssHeight);
    // Arena rect in WebGL UV space (y=0 bottom, y=1 top)
    const ax0 = vp.arenaOffsetX / vp.cssWidth;
    const aw = vp.arenaPixelW / vp.cssWidth;
    const ah = vp.arenaPixelH / vp.cssHeight;
    const ay0 = 1.0 - (vp.arenaOffsetY + vp.arenaPixelH) / vp.cssHeight;
    gl.uniform4f(this.bgU.uArenaRect!, ax0, ay0, aw, ah);
    const [fr, fg, fb] = unpackRgbNorm(snap.edgeFlashColor);
    gl.uniform3f(this.bgU.uEdgeFlashColor!, fr, fg, fb);
    gl.uniform1f(this.bgU.uEdgeFlashAlpha!, snap.edgeFlashAlpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Common SDF uniform setup
    gl.enable(gl.BLEND);
    gl.useProgram(this.sdfProg);
    gl.uniform2f(this.sdfU.uResolution!, vp.cssWidth, vp.cssHeight);
    gl.uniform2f(this.sdfU.uArenaOffset!, vp.arenaOffsetX, vp.arenaOffsetY);
    gl.uniform1f(this.sdfU.uScale!, vp.scale);
    gl.uniform2f(this.sdfU.uShake!, shakeX, shakeY);

    // ---- L2: Ground Magic Sigils & Real-Radius Auras (Screen Blend) ----
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    this.drawSdfLayer(snap.groundSigils, 0.85, true);

    // ---- L3: Enemies Base Pass (Normal Blend — full body under wrapping FX!) ----
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const hasUnitSprites = this.partitionUnitSprites(snap.units);
    this.drawSdfLayer(hasUnitSprites ? this.sdfUnitsLayer : snap.units, 1.0, false);
    if (hasUnitSprites) {
      this.drawUnitSprites(snap, rigDt, 1.0, shakeX, shakeY, true);
    }

    // ---- L4: Dedicated Cascading Prism Lasers, Fractal Lightning & Tapered Ribbons (Direct Screen Blend!) ----
    this.buildAndDrawBeams(snap, shakeX, shakeY);

    // ---- L5: Player Astral Danmaku (Direct Screen Blend — 100% = original full dazzling vibrancy; lower = smoothly subdued!) ----
    gl.useProgram(this.sdfProg);
    gl.uniform2f(this.sdfU.uResolution!, vp.cssWidth, vp.cssHeight);
    gl.uniform2f(this.sdfU.uArenaOffset!, vp.arenaOffsetX, vp.arenaOffsetY);
    gl.uniform1f(this.sdfU.uScale!, vp.scale);
    gl.uniform2f(this.sdfU.uShake!, shakeX, shakeY);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);

    const pbCount = snap.alliedProjectiles.count;
    const op = Math.max(0.15, Math.min(1.0, this.playerBulletOpacity));
    // Smooth perceptual curve: at op=1.0 -> full original inkScale (0.58..1.0) & hot core (1.0);
    // as op decreases -> tighter ink floor (down to 0.16), softer core tint, lower presence!
    const opNorm = (op - 0.15) / 0.85; // 0..1
    const inkFloor = 0.16 + 0.42 * opNorm;
    const inkCeiling = 0.35 + 0.65 * opNorm;
    const inkScale = pbCount <= 220
      ? inkCeiling
      : Math.max(inkFloor, inkCeiling - Math.log10(pbCount / 220) * (0.48 - 0.12 * opNorm));
    const bulletAlpha = inkScale * Math.pow(op, 1.25);
    this.drawSdfLayer(snap.alliedProjectiles, bulletAlpha, true, opNorm);

    // ---- L6: Combat VFX Particles & Shock Rings (Direct Screen Blend, scaled by fxIntensity) ----
    const fx = Math.max(0.25, Math.min(1.0, this.fxIntensity));
    const fxNorm = (fx - 0.25) / 0.75;
    this.drawSdfLayer(this.vfxLayer, 0.88 * Math.pow(fx, 1.3), true, fxNorm);
    this.drawSdfLayer(this.ringOverlayLayer, 0.90 * Math.pow(fx, 1.25), true, fxNorm);

    // ---- L6.5: Dual-Pass Enemy Visibility Overlay (Guarantees 30%–80% Clear Monster Visibility Over Even Maxed-Out Danmaku!) ----
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (this.enemyVisibility > 0.01) {
      this.drawSdfLayer(hasUnitSprites ? this.sdfUnitsLayer : snap.units, this.enemyVisibility, false);
      if (hasUnitSprites) {
        this.drawUnitSprites(snap, 0, Math.min(0.92, this.enemyVisibility + 0.22), shakeX, shakeY, false);
        gl.useProgram(this.sdfProg);
        gl.uniform2f(this.sdfU.uResolution!, vp.cssWidth, vp.cssHeight);
        gl.uniform2f(this.sdfU.uArenaOffset!, vp.arenaOffsetX, vp.arenaOffsetY);
        gl.uniform1f(this.sdfU.uScale!, vp.scale);
        gl.uniform2f(this.sdfU.uShake!, shakeX, shakeY);
      }
    }

    // ---- L7: Hostile Enemy Danmaku (High-Contrast Normal Blend — ALWAYS Readable Above Everything!) ----
    this.drawSdfLayer(snap.hostileProjectiles, 1.0, false);

    // ---- L8: Player Ship (Textured Line-Art Sprite or SDF Fallback), Orbitals & Shift Focus Hitbox Core ----
    this.drawSdfLayer(snap.orbitals, 1.0, false);
    const useAvatarSprite = this.hasActiveSprite(snap.avatar.spriteId);
    this.packPlayerShip(snap, useAvatarSprite);
    this.drawSdfLayer(this.playerLayer, 1.0, false);
    if (useAvatarSprite) {
      this.drawAvatarSprite(snap, rigDt, shakeX, shakeY);
      if (this.playerOverlayLayer.count > 0) {
        gl.useProgram(this.sdfProg);
        gl.uniform2f(this.sdfU.uResolution!, vp.cssWidth, vp.cssHeight);
        gl.uniform2f(this.sdfU.uArenaOffset!, vp.arenaOffsetX, vp.arenaOffsetY);
        gl.uniform1f(this.sdfU.uScale!, vp.scale);
        gl.uniform2f(this.sdfU.uShake!, shakeX, shakeY);
        this.drawSdfLayer(this.playerOverlayLayer, 1.0, false);
      }
    }

    // Reclaim spring states for entities absent for > 1.0s
    this.rigPool.prune(snap.timeSec, 1.0);
  }

  private drawSdfLayer(layer: InstanceLayerBuffer, alphaScale: number, premultiply: boolean, coreMix = 1.0): void {
    if (layer.count <= 0) return;
    const gl = this.gl;
    gl.uniform1f(this.sdfU.uAlphaScale!, alphaScale);
    gl.uniform1f(this.sdfU.uPremultiply!, premultiply ? 1.0 : 0.0);
    gl.uniform1f(this.sdfU.uBloomBoost!, this.bloomEnabled && premultiply ? coreMix : 0.0);
    gl.uniform1f(this.sdfU.uCoreMix!, coreMix);
    gl.bindVertexArray(this.sdfVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sdfInstanceBuf);
    const view = layer.data.subarray(0, layer.count * INSTANCE_STRIDE);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, layer.count);
  }

  /**
   * Builds real-time procedural geometry for:
   * - Cascading Prism beams (razor-sharp incandescent core + rainbow rim)
   * - High-Voltage Fractal lightning (main jagged trunk + 2 twisting secondary arcs + forked tendrils, re-jittered every 2 ticks!)
   * - Orbital Dawn Prism Columns & Pulse Rings
   */
  private buildAndDrawBeams(snap: RenderSnapshot, shakeX: number, shakeY: number): void {
    this.beamFloatCursor = 0;
    this.ringOverlayLayer.count = 0;
    const bCount = snap.beams.count;
    const data = snap.beams.data;
    const jitterFrame = Math.floor(snap.tick / 2); // High-frequency 30Hz crackling dance!

    for (let i = 0; i < bCount; i++) {
      const o = i * BEAM_STRIDE;
      const kind = data[o]!;
      const x1 = data[o + 1]!;
      const y1 = data[o + 2]!;
      const x2 = data[o + 3]!;
      const y2 = data[o + 4]!;
      const width = data[o + 5]!;
      const radius = data[o + 6]!;
      const coreHex = data[o + 7]!;
      const rimHex = data[o + 8]!;
      const alpha = data[o + 9]!;
      const progress = data[o + 10]!;
      const seed = data[o + 11]!;
      const jitterAmp = data[o + 14]!;

      const fxScale = Math.pow(Math.max(0.25, Math.min(1.0, this.fxIntensity)), 1.2);
      const bulletScale = Math.pow(Math.max(0.15, Math.min(1.0, this.playerBulletOpacity)), 1.25);

      if (kind === BEAM_REFRACT) {
        this.pushBeamQuad(x1, y1, x2, y2, width * 2.1, coreHex, rimHex, alpha * fxScale, 0);
      } else if (kind === BEAM_RIBBON) {
        // Silky curved tapered luminous trail ribbon (skipped on low quality for mobile headroom!)
        if (this.qualityTier !== 'low') {
          this.pushRibbonTrail(x1, y1, x2, y2, width * 1.35, jitterAmp, coreHex, rimHex, alpha * bulletScale, this.qualityTier === 'high' ? 3 : 1);
        }
      } else if (kind === BEAM_TELEGRAPH) {
        // Pulsing crimson sniper warning sight line! (Always clear regardless of player FX dim!)
        const pulse = 0.45 + 0.4 * Math.sin(snap.timeSec * 28.0);
        this.pushBeamQuad(x1, y1, x2, y2, width * 1.6, coreHex, rimHex, alpha * pulse, 0);
      } else if (kind === BEAM_COLUMN) {
        this.pushBeamQuad(x1, y1, x2, y2, width * 2.6, coreHex, rimHex, alpha * fxScale, 2);
      } else if (kind === BEAM_FRACTAL_ARC) {
        // HIGH-VOLTAGE MULTI-STRAND FRACTAL LIGHTNING!
        const dynamicSeed = (seed ^ Math.imul(jitterFrame, 2654435761)) >>> 0;
        const dist = Math.hypot(x2 - x1, y2 - y1);
        const segs = Math.max(5, Math.min(14, Math.floor(dist / 36)));

        // Strand 1: Crisp electric cobalt-blue main lightning trunk
        this.pushFractalBolt(x1, y1, x2, y2, segs, width * 1.85, jitterAmp, coreHex, rimHex, alpha * 0.92 * fxScale, dynamicSeed, this.qualityTier !== 'low');

        // Strand 2 & 3: Coiling deep cobalt / royal indigo high-voltage arcs (scaled by qualityTier!)
        if (this.qualityTier !== 'low') {
          this.pushFractalBolt(x1, y1, x2, y2, segs, width * 0.92, jitterAmp * 1.38, 0x38bdf8, 0x1d4ed8, alpha * 0.72 * fxScale, dynamicSeed ^ 0x9e3779b9, false);
        }
        if (this.qualityTier === 'high') {
          this.pushFractalBolt(x1, y1, x2, y2, Math.max(4, segs - 2), width * 0.72, jitterAmp * 1.65, 0x6366f1, 0x3730a3, alpha * 0.58 * fxScale, dynamicSeed ^ 0x7f4a7c15, false);
        }
      } else if (kind === BEAM_PULSE_RING || kind === BEAM_AURA_CIRCLE) {
        if (this.ringOverlayLayer.count < this.ringOverlayLayer.capacity) {
          const ro = this.ringOverlayLayer.count * INSTANCE_STRIDE;
          const r = kind === BEAM_PULSE_RING ? radius * (0.18 + 0.82 * Math.pow(progress, 0.6)) : radius;
          this.ringOverlayLayer.data[ro] = x1;
          this.ringOverlayLayer.data[ro + 1] = y1;
          this.ringOverlayLayer.data[ro + 2] = r;
          this.ringOverlayLayer.data[ro + 3] = r;
          this.ringOverlayLayer.data[ro + 4] = snap.timeSec * 0.9;
          this.ringOverlayLayer.data[ro + 5] = SHAPE_RING;
          this.ringOverlayLayer.data[ro + 6] = coreHex;
          this.ringOverlayLayer.data[ro + 7] = rimHex;
          this.ringOverlayLayer.data[ro + 8] = alpha;
          this.ringOverlayLayer.data[ro + 9] = 1.2;
          this.ringOverlayLayer.data[ro + 10] = progress;
          this.ringOverlayLayer.data[ro + 11] = 0;
          this.ringOverlayLayer.count++;
        }
      }
    }

    if (this.beamFloatCursor === 0) return;

    const gl = this.gl;
    // Clip all beams/lasers/lightning/telegraphs strictly inside the vertical core arena so zero rays bleed off-arena!
    const vp = this.viewport;
    const scX = Math.max(0, Math.floor(vp.arenaOffsetX * vp.dpr));
    const scY = Math.max(0, Math.floor((vp.cssHeight - vp.arenaOffsetY - vp.arenaPixelH) * vp.dpr));
    const scW = Math.max(1, Math.ceil(vp.arenaPixelW * vp.dpr));
    const scH = Math.max(1, Math.ceil(vp.arenaPixelH * vp.dpr));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(scX, scY, scW, scH);

    gl.useProgram(this.beamProg);
    // Optical Screen Blend (1 - (1-dst)*(1-src)): bright electric beams & lightning!
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    gl.uniform2f(this.beamU.uResolution!, this.viewport.cssWidth, this.viewport.cssHeight);
    gl.uniform2f(this.beamU.uArenaOffset!, this.viewport.arenaOffsetX, this.viewport.arenaOffsetY);
    gl.uniform1f(this.beamU.uScale!, this.viewport.scale);
    gl.uniform2f(this.beamU.uShake!, shakeX, shakeY);
    gl.uniform1f(this.beamU.uBloomBoost!, this.bloomEnabled ? 1.0 : 0.0);

    gl.bindVertexArray(this.beamVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.beamVertexBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.beamVerts.subarray(0, this.beamFloatCursor));
    const vertCount = this.beamFloatCursor / BEAM_VERTEX_FLOATS;
    gl.drawArrays(gl.TRIANGLES, 0, vertCount);
    gl.disable(gl.SCISSOR_TEST);
  }

  private pushRibbonTrail(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    halfWidth: number,
    curveFactor: number,
    coreHex: number,
    rimHex: number,
    alpha: number,
    segs: number,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 2) return;
    const nx = -dy / len;
    const ny = dx / len;
    const bend = Math.max(-22, Math.min(22, curveFactor * 3.8));

    let px = x1;
    let py = y1;
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const arch = Math.sin(t * Math.PI) * bend;
      const cx = x1 + dx * t + nx * arch;
      const cy = y1 + dy * t + ny * arch;
      const u0 = (s - 1) / segs;
      const u1 = t;
      this.pushRibbonSeg(px, py, cx, cy, halfWidth, u0, u1, coreHex, rimHex, alpha);
      px = cx;
      py = cy;
    }
  }

  private pushRibbonSeg(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    halfWidth: number,
    u0: number,
    u1: number,
    coreHex: number,
    rimHex: number,
    alpha: number,
  ): void {
    if (this.beamFloatCursor + 6 * BEAM_VERTEX_FLOATS > this.beamVerts.length) return;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * halfWidth;
    const ny = (dx / len) * halfWidth;
    const [cr, cg, cb] = unpackRgbNorm(coreHex);
    const [rr, rg, rb] = unpackRgbNorm(rimHex);
    const writeV = (x: number, y: number, u: number, v: number) => {
      const i = this.beamFloatCursor;
      this.beamVerts[i] = x;
      this.beamVerts[i + 1] = y;
      this.beamVerts[i + 2] = u;
      this.beamVerts[i + 3] = v;
      this.beamVerts[i + 4] = cr;
      this.beamVerts[i + 5] = cg;
      this.beamVerts[i + 6] = cb;
      this.beamVerts[i + 7] = rr;
      this.beamVerts[i + 8] = rg;
      this.beamVerts[i + 9] = rb;
      this.beamVerts[i + 10] = alpha;
      this.beamVerts[i + 11] = 3.0;
      this.beamFloatCursor += BEAM_VERTEX_FLOATS;
    };
    writeV(x1 + nx, y1 + ny, u0, 1);
    writeV(x1 - nx, y1 - ny, u0, -1);
    writeV(x2 + nx, y2 + ny, u1, 1);
    writeV(x1 - nx, y1 - ny, u0, -1);
    writeV(x2 - nx, y2 - ny, u1, -1);
    writeV(x2 + nx, y2 + ny, u1, 1);
  }

  private pushFractalBolt(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    segs: number,
    width: number,
    jitterAmp: number,
    coreHex: number,
    rimHex: number,
    alpha: number,
    seed: number,
    emitForks: boolean,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;

    let px = x1;
    let py = y1;
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      // Envelope pins start & end points cleanly to muzzle & target
      const env = Math.sin(t * Math.PI);
      const disp = s === segs ? 0 : (boltRand(seed, s) * 2 - 1) * jitterAmp * env;
      const cx = x1 + dx * t + nx * disp;
      const cy = y1 + dy * t + ny * disp;

      this.pushBeamQuad(px, py, cx, cy, width, coreHex, rimHex, alpha, 1);

      // Sharp crackling offshoot tendrils jutting off the fractal lightning trunk!
      if (emitForks && s >= 2 && s <= segs - 2 && boltRand(seed, s + 97) > 0.56) {
        const fDir = (boltRand(seed, s + 193) - 0.5) * 1.9 + Math.atan2(dy, dx);
        const fLen = (24 + boltRand(seed, s + 257) * 44) * env;
        const fx = cx + Math.cos(fDir) * fLen;
        const fy = cy + Math.sin(fDir) * fLen;
        this.pushBeamQuad(cx, cy, fx, fy, width * 0.45, coreHex, rimHex, alpha * 0.72, 1);
      }

      px = cx;
      py = cy;
    }
  }

  private pushBeamQuad(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    halfWidth: number,
    coreHex: number,
    rimHex: number,
    alpha: number,
    mode: number,
  ): void {
    if (this.beamFloatCursor + 6 * BEAM_VERTEX_FLOATS > this.beamVerts.length) return;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * halfWidth;
    const ny = (dx / len) * halfWidth;

    const [cr, cg, cb] = unpackRgbNorm(coreHex);
    const [rr, rg, rb] = unpackRgbNorm(rimHex);

    const writeV = (x: number, y: number, u: number, v: number) => {
      const i = this.beamFloatCursor;
      this.beamVerts[i] = x;
      this.beamVerts[i + 1] = y;
      this.beamVerts[i + 2] = u;
      this.beamVerts[i + 3] = v;
      this.beamVerts[i + 4] = cr;
      this.beamVerts[i + 5] = cg;
      this.beamVerts[i + 6] = cb;
      this.beamVerts[i + 7] = rr;
      this.beamVerts[i + 8] = rg;
      this.beamVerts[i + 9] = rb;
      this.beamVerts[i + 10] = alpha;
      this.beamVerts[i + 11] = mode;
      this.beamFloatCursor += BEAM_VERTEX_FLOATS;
    };

    const ax = x1 - nx; const ay = y1 - ny;
    const bx = x1 + nx; const by = y1 + ny;
    const cx = x2 - nx; const cy = y2 - ny;
    const ex = x2 + nx; const ey = y2 + ny;

    writeV(ax, ay, 0, -1);
    writeV(bx, by, 0, 1);
    writeV(cx, cy, 1, -1);

    writeV(bx, by, 0, 1);
    writeV(ex, ey, 1, 1);
    writeV(cx, cy, 1, -1);
  }

  private partitionUnitSprites(units: InstanceLayerBuffer): boolean {
    if (!this.useLineArtSprites || (this.spriteTextures.size === 0 && this.rigAtlasTextures.size === 0)) {
      return false;
    }
    let foundSprite = false;
    for (let i = 0; i < units.count; i++) {
      if (this.hasActiveSprite(units.spriteIds[i]!)) {
        foundSprite = true;
        break;
      }
    }
    if (!foundSprite) return false;

    const src = units.data;
    const dst = this.sdfUnitsLayer.data;
    let outCount = 0;
    for (let i = 0; i < units.count; i++) {
      if (this.hasActiveSprite(units.spriteIds[i]!)) continue;
      const so = i * INSTANCE_STRIDE;
      const doff = outCount * INSTANCE_STRIDE;
      for (let k = 0; k < INSTANCE_STRIDE; k++) {
        dst[doff + k] = src[so + k]!;
      }
      outCount++;
    }
    this.sdfUnitsLayer.count = outCount;
    return true;
  }

  private bindSpriteCommonUniforms(
    tex: WebGLTexture,
    alpha: number,
    hitFlash: number,
    shock: number,
    timeSec: number,
    shakeX: number,
    shakeY: number,
  ): void {
    const gl = this.gl;
    const vp = this.viewport;
    gl.useProgram(this.spriteProg);
    gl.bindVertexArray(this.spriteVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);

    gl.uniform1i(this.spriteU.uTex!, 0);
    gl.uniform2f(this.spriteU.uResolution!, vp.cssWidth, vp.cssHeight);
    gl.uniform2f(this.spriteU.uArenaOffset!, vp.arenaOffsetX, vp.arenaOffsetY);
    gl.uniform1f(this.spriteU.uScale!, vp.scale);
    gl.uniform2f(this.spriteU.uShake!, shakeX, shakeY);
    gl.uniform1f(this.spriteU.uAlpha!, alpha);
    gl.uniform1f(this.spriteU.uBackdropScale!, this.spriteBackdropOpacity);
    gl.uniform1f(this.spriteU.uHitFlash!, hitFlash);
    gl.uniform1f(this.spriteU.uShock!, shock);
    gl.uniform1f(this.spriteU.uBloomBoost!, this.bloomEnabled ? 1.0 : 0.0);
    gl.uniform1f(this.spriteU.uTime!, timeSec);
  }

  private drawSingleSprite(
    slotId: number,
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    rotation: number,
    alpha: number,
    hitFlash: number,
    shock: number,
    timeSec: number,
    shakeX: number,
    shakeY: number,
  ): void {
    const entry = this.spriteTextures.get(slotId);
    if (!entry) return;
    const gl = this.gl;

    this.bindSpriteCommonUniforms(entry.tex, alpha, hitFlash, shock, timeSec, shakeX, shakeY);
    gl.uniform4f(this.spriteU.uRect!, cx, cy, halfW * 2.0, halfH * 2.0);
    gl.uniform2f(this.spriteU.uPivot!, 0.5, 0.5);
    gl.uniform4f(this.spriteU.uUvRect!, 0.0, 0.0, 1.0, 1.0);
    gl.uniform1f(this.spriteU.uRotation!, rotation);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private drawRigParts(
    slotId: number,
    parts: readonly RigSolvedPart[],
    alpha: number,
    hitFlash: number,
    shock: number,
    timeSec: number,
    shakeX: number,
    shakeY: number,
  ): void {
    const atlas = this.rigAtlasTextures.get(slotId);
    if (!atlas || parts.length === 0) return;
    const gl = this.gl;

    this.bindSpriteCommonUniforms(atlas.tex, alpha, hitFlash, shock, timeSec, shakeX, shakeY);

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      gl.uniform4f(this.spriteU.uRect!, p.worldX, p.worldY, p.width, p.height);
      gl.uniform2f(this.spriteU.uPivot!, p.pivotX, p.pivotY);
      gl.uniform4f(this.spriteU.uUvRect!, p.uvX, p.uvY, p.uvW, p.uvH);
      gl.uniform1f(this.spriteU.uRotation!, p.worldRot);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  private drawUnitSprites(
    snap: RenderSnapshot,
    rigDt: number,
    alphaMul: number,
    shakeX: number,
    shakeY: number,
    stepRig: boolean,
  ): void {
    const units = snap.units;
    const d = units.data;
    this.unitSlotCounts.clear();

    const majorPhaseBreak = snap.majorEncounterActive
      && (snap.timeSec <= this.majorPhaseBreakUntilSec || snap.screenShake >= 5.0 || snap.edgeFlashAlpha > 0.25);
    const majorCast = snap.majorEncounterActive
      && (snap.screenShake > 0.8 || snap.edgeFlashAlpha > 0.08 || snap.hostileProjectiles.count >= 60);

    for (let i = 0; i < units.count; i++) {
      const slotId = units.spriteIds[i]!;
      if (!this.hasActiveSprite(slotId)) continue;

      const ordinal = this.unitSlotCounts.get(slotId) ?? 0;
      this.unitSlotCounts.set(slotId, ordinal + 1);

      const o = i * INSTANCE_STRIDE;
      const x = d[o]!;
      const y = d[o + 1]!;
      const baseHalf = Math.max(d[o + 2]!, d[o + 3]!);
      const coreHex = d[o + 6]!;
      const alpha = d[o + 8]! * alphaMul;
      const isHit = coreHex === 0x3b4861;
      const isShock = coreHex === 0x172554;
      const hitFlash = isHit ? 0.85 : 0.0;
      const shock = isShock ? 0.85 : 0.0;

      const rig = this.rigDefs.get(slotId);
      if (rig && this.hasActiveRigAtlas(slotId)) {
        const entityKey = `unit:${slotId}:${ordinal}`;
        const halfH = baseHalf * (rig.baseMetrics.halfHMultiplier ?? 1.32);
        const baseSize = halfH * 2.0;
        let parts: readonly RigSolvedPart[] | null = stepRig ? null : this.rigPool.getCachedPose(entityKey);
        if (!parts) {
          const reactions: RigReactionFlags = {
            hit: isHit,
            shock: isShock,
            cast: majorCast,
            phaseBreak: majorPhaseBreak,
          };
          parts = this.rigPool.solve(rig, {
            entityKey,
            x,
            y,
            baseSize,
            timeSec: snap.timeSec,
            dtSec: rigDt,
            phaseSeed: ordinal * 1.7,
            reactions,
          });
        }
        this.drawRigParts(slotId, parts, alpha, hitFlash, shock, snap.timeSec, shakeX, shakeY);
        continue;
      }

      const entry = this.spriteTextures.get(slotId);
      if (!entry) continue;
      // Upright hovering Boss chibi with gentle breathing float & sway (never spins upside-down!)
      const hoverAmp = rig?.baseMetrics.hoverBobAmp ?? 5.5;
      const hoverFreq = rig?.baseMetrics.hoverFreqRad ?? 2.5;
      const swayAmp = rig?.baseMetrics.swayRotAmp ?? 0.05;
      const swayFreq = rig?.baseMetrics.swayFreqRad ?? 1.45;
      const bobY = Math.sin(snap.timeSec * hoverFreq + i * 1.7) * hoverAmp;
      const swayRot = Math.sin(snap.timeSec * swayFreq + i) * swayAmp;
      const halfH = baseHalf * (rig?.baseMetrics.halfHMultiplier ?? 1.32);
      const halfW = halfH * entry.aspect;

      this.drawSingleSprite(
        slotId,
        x,
        y + bobY,
        halfW,
        halfH,
        swayRot,
        alpha,
        hitFlash,
        shock,
        snap.timeSec,
        shakeX,
        shakeY,
      );
    }
  }

  private drawAvatarSprite(snap: RenderSnapshot, rigDt: number, shakeX: number, shakeY: number): void {
    const av = snap.avatar;
    const rig = this.rigDefs.get(av.spriteId);
    // Slight fade while Shift Focus is held so the crimson hitbox core reads instantaneously!
    const alpha = av.focusActive
      ? (rig?.baseMetrics.focusAlpha ?? 0.86)
      : (rig?.baseMetrics.normalAlpha ?? 0.98);
    const hitFlash = av.invulnFrac > 0 ? 0.45 * (0.5 + 0.5 * Math.sin(snap.timeSec * 36.0)) : 0.0;

    if (rig && this.hasActiveRigAtlas(av.spriteId)) {
      const halfH = rig.baseMetrics.halfH ?? 48;
      const baseSize = halfH * 2.0;
      const tiltGain = rig.baseMetrics.tiltGain ?? 0.9;
      const reactions: RigReactionFlags = {
        focus: av.focusActive,
        overdrive: av.overdriveActive,
        hit: av.invulnFrac > 0,
      };
      const parts = this.rigPool.solve(rig, {
        entityKey: 'avatar',
        x: av.x,
        y: av.y,
        baseSize,
        timeSec: snap.timeSec,
        dtSec: rigDt,
        tilt: av.tilt * tiltGain,
        reactions,
      });
      this.drawRigParts(av.spriteId, parts, alpha, hitFlash, 0.0, snap.timeSec, shakeX, shakeY);
      return;
    }

    const entry = this.spriteTextures.get(av.spriteId);
    if (!entry) return;
    const hoverAmp = rig?.baseMetrics.hoverBobAmp ?? 2.4;
    const hoverFreq = rig?.baseMetrics.hoverFreqRad ?? 4.2;
    const tiltGain = rig?.baseMetrics.tiltGain ?? 0.9;
    const bobY = Math.sin(snap.timeSec * hoverFreq) * hoverAmp;
    const halfH = rig?.baseMetrics.halfH ?? 48;
    const halfW = halfH * entry.aspect;
    this.drawSingleSprite(
      av.spriteId,
      av.x,
      av.y + bobY,
      halfW,
      halfH,
      av.tilt * tiltGain,
      alpha,
      hitFlash,
      0.0,
      snap.timeSec,
      shakeX,
      shakeY,
    );
  }

  private packPlayerShip(snap: RenderSnapshot, useAvatarSprite: boolean): void {
    const av = snap.avatar;
    const d = this.playerLayer.data;
    const od = this.playerOverlayLayer.data;
    let c = 0;
    let oc = 0;

    const pushTo = (
      buf: Float32Array, idx: number,
      x: number, y: number, hw: number, hh: number, ang: number,
      shape: number, cc: number, rc: number, alpha: number, glow: number, extra = 0,
    ) => {
      const o = idx * INSTANCE_STRIDE;
      buf[o] = x; buf[o + 1] = y; buf[o + 2] = hw; buf[o + 3] = hh;
      buf[o + 4] = ang; buf[o + 5] = shape; buf[o + 6] = cc; buf[o + 7] = rc;
      buf[o + 8] = alpha; buf[o + 9] = glow; buf[o + 10] = snap.timeSec; buf[o + 11] = extra;
    };
    const push = (
      x: number, y: number, hw: number, hh: number, ang: number,
      shape: number, cc: number, rc: number, alpha: number, glow: number, extra = 0,
    ) => {
      pushTo(d, c++, x, y, hw, hh, ang, shape, cc, rc, alpha, glow, extra);
    };
    const pushOverlay = (
      x: number, y: number, hw: number, hh: number, ang: number,
      shape: number, cc: number, rc: number, alpha: number, glow: number, extra = 0,
    ) => {
      pushTo(od, oc++, x, y, hw, hh, ang, shape, cc, rc, alpha, glow, extra);
    };

    // Outer Shield / Invuln aura ring (widened slightly to frame chibi silhouette cleanly)
    if (av.shieldFrac > 0.05 || av.invulnFrac > 0) {
      const ringR = useAvatarSprite ? 52 : 38;
      push(
        av.x, av.y, ringR, ringR, snap.timeSec * 0.9,
        SHAPE_RING,
        0xffffff,
        av.invulnFrac > 0 ? 0xfacc15 : 0x38bdf8,
        av.invulnFrac > 0 ? 0.85 : 0.22 + av.shieldFrac * 0.24,
        1.0,
      );
    }

    const cosA = Math.cos(av.angle);
    const sinA = Math.sin(av.angle);
    // Local +X is forward (nose UP), local +Y is starboard (right wing)
    const toWorld = (lx: number, ly: number): [number, number] => [
      av.x + lx * cosA - ly * sinA,
      av.y + lx * sinA + ly * cosA,
    ];

    if (!useAvatarSprite) {
      // 1. Twin animated afterburner thruster plumes behind rear fins
      const flamePulse = 1.0 + Math.sin(snap.timeSec * 42.0) * 0.22;
      for (const side of [-1, 1] as const) {
        const [tx, ty] = toWorld(-24, side * 9);
        push(tx, ty, 13 * flamePulse, 4.2, av.angle, SHAPE_RICE, 0xffffff, 0x38bdf8, 0.88, 1.3);
      }

      // 2. Sleek Multi-Faceted Swept-Wing Starfighter Hull (strictly nose UP!)
      push(av.x, av.y, 31, 31, av.angle, SHAPE_CRAFT, 0x0b1730, 0x38f2ff, 0.98, 1.25);

      // 3. Glowing Hexagonal Core Reactor + Diamond Cockpit Canopy
      const [cx, cy] = toWorld(4, 0);
      push(cx, cy, 8.5, 8.5, av.angle, SHAPE_HEXAGON, 0x164e63, 0x7dd3fc, 0.95, 1.1);
      const [nx, ny] = toWorld(7, 0);
      push(nx, ny, 9.5, 5.2, av.angle, SHAPE_DIAMOND, 0xffffff, 0xfef08a, 0.98, 1.35);
    } else {
      // Subtle astral halo underneath the hovering chibi whale maid
      push(av.x, av.y + 8, 44, 44, -snap.timeSec * 0.65, SHAPE_SIGIL, 0xe0f2fe, 0x38f2ff, 0.22, 0.8, 6);
    }

    // 4. Twin Floating Wing-Tip Prism Option Pods (tuck inward when holding Shift Focus!)
    const podSpread = useAvatarSprite
      ? (av.focusActive ? 34 : 52)
      : (av.focusActive ? 26 : 40);
    const podFore = av.focusActive ? 10 : -4;
    for (const side of [-1, 1] as const) {
      const [px, py] = toWorld(podFore, side * podSpread);
      push(px, py, 9.5, 7.5, av.angle + snap.timeSec * side * 1.8, SHAPE_DIAMOND, 0xffffff, side < 0 ? 0xfef08a : 0x38f2ff, 0.95, 1.35);
    }

    // 5. PRECISION SHIFT FOCUS MODE: Crisp Rotating Graze Ring + Luminous Hitbox Core (ALWAYS on top of sprite!)
    if (av.focusActive || this.alwaysShowHitbox) {
      const focusAlpha = av.focusActive ? 0.95 : 0.62;
      const emit = useAvatarSprite ? pushOverlay : push;
      emit(av.x, av.y, av.senseRadius, av.senseRadius, snap.timeSec * 1.4, SHAPE_SIGIL, 0xe0f2fe, 0x38bdf8, focusAlpha * 0.48, 0.9, 6);
      emit(av.x, av.y, av.hitboxRadius * 1.9, av.hitboxRadius * 1.9, 0, SHAPE_ORB, 0xffffff, 0xff2e63, focusAlpha, 1.5, 1);
    }

    this.playerLayer.count = c;
    this.playerOverlayLayer.count = oc;
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.bgProg);
    gl.deleteProgram(this.sdfProg);
    gl.deleteProgram(this.beamProg);
    gl.deleteProgram(this.spriteProg);
    for (const entry of this.spriteTextures.values()) {
      gl.deleteTexture(entry.tex);
    }
    this.spriteTextures.clear();
    for (const entry of this.rigAtlasTextures.values()) {
      gl.deleteTexture(entry.tex);
    }
    this.rigAtlasTextures.clear();
    this.rigDefs.clear();
    this.rigManifest = null;
    this.rigPool.clear();
  }
}
