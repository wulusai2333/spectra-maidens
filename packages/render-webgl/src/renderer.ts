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
import { SeekerTrailBuffer, seekerTrailSegmentCount } from './seeker-trails';
import {
  parseRigManifest,
  RigRuntimePool,
  type RigBaseMetrics,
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
  let p: WebGLProgram | null = null;
  let v: WebGLShader | null = null;
  let f: WebGLShader | null = null;
  try {
    p = gl.createProgram();
    if (!p) throw new Error('WebGL2 createProgram failed');
    v = compileShader(gl, gl.VERTEX_SHADER, vs);
    f = compileShader(gl, gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(p) ?? 'unknown';
      throw new Error(`Program link error: ${log}`);
    }
    return p;
  } catch (err) {
    if (p) gl.deleteProgram(p);
    throw err;
  } finally {
    if (v) gl.deleteShader(v);
    if (f) gl.deleteShader(f);
  }
}

/** Deterministic fast hash for procedural jagged Fractal Arc Lightning vertices (re-jitters every 2 ticks!). */
function boltRand(seed: number, step: number): number {
  let x = (Math.imul(seed ^ (step * 374761393), 668265263) ^ 0x5bf03635) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

interface SpriteTrailSample {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  rotation: number;
  uvX: number;
  uvY: number;
  uvW: number;
  uvH: number;
  timeSec: number;
}

interface SpriteAnimState {
  bankLevel: number;
  bankDir: -1 | 0 | 1;
  animTime: number;
  lastSeenSec: number;
  lastX?: number;
  smoothVx?: number;
}

const MAX_TRAIL_SAMPLES = 12;

/**
 * 9-Layer WebGL2 Instanced SDF + Cascading Prism Beam + High-Voltage Fractal Lightning Renderer.
 * Strictly read-only: never mutates simulation state.
 */
export class WebGLDanmakuRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private bgProg: WebGLProgram | null = null;
  private sdfProg: WebGLProgram | null = null;
  private beamProg: WebGLProgram | null = null;
  private spriteProg: WebGLProgram | null = null;

  private emptyVao: WebGLVertexArrayObject | null = null;
  private sdfVao: WebGLVertexArrayObject | null = null;
  private sdfQuadBuf: WebGLBuffer | null = null;
  private sdfInstanceBuf: WebGLBuffer | null = null;
  private beamVao: WebGLVertexArrayObject | null = null;
  private beamVertexBuf: WebGLBuffer | null = null;
  private spriteVao: WebGLVertexArrayObject | null = null;
  private spriteQuadBuf: WebGLBuffer | null = null;
  private contextLost = false;
  private restorePending = false;
  private restoreRetryCount = 0;
  private nextRestoreTryMs = 0;
  private disposed = false;
  private readonly uvScratch = new Float32Array(4);
  private readonly spriteTextures = new Map<number, { tex: WebGLTexture; aspect: number }>();
  private readonly spriteTextureSources = new Map<number, { url: string; pixelArt?: boolean }>();
  private readonly spriteLoadGen = new Map<number, number>();
  private readonly slotMetricsOverrides = new Map<number, Partial<RigBaseMetrics>>();
  private readonly rigAtlasTextures = new Map<number, { tex: WebGLTexture; width: number; height: number }>();
  private readonly rigAtlasSources = new Map<number, string>();
  private readonly rigDefs = new Map<number, RigDefinition>();
  private rigManifest: RigManifest | null = null;
  private readonly rigPool = new RigRuntimePool();
  private readonly spriteTrails = new Map<string, SpriteTrailSample[]>();
  private readonly spriteAnims = new Map<string, SpriteAnimState>();
  private readonly unitSlotCounts = new Map<number, number>();
  private lastRenderSnapTimeSec = -1;
  private majorPhaseBreakUntilSec = -1;
  private readonly beamVerts = new Float32Array(MAX_BEAM_QUADS * 6 * BEAM_VERTEX_FLOATS);
  private beamFloatCursor = 0;

  private readonly vfxPool = new VfxPool(2400);
  private readonly seekerTrails = new SeekerTrailBuffer();
  private readonly vfxLayer: InstanceLayerBuffer = createInstanceLayer(2400);
  private readonly playerLayer: InstanceLayerBuffer = createInstanceLayer(16);
  private readonly playerOverlayLayer: InstanceLayerBuffer = createInstanceLayer(8);
  private readonly bossSigilLayer: InstanceLayerBuffer = createInstanceLayer(128);
  private readonly sdfUnitsLayer: InstanceLayerBuffer = createInstanceLayer(1024);
  private readonly ringOverlayLayer: InstanceLayerBuffer = createInstanceLayer(256);

  viewport: ViewportMetrics;
  playerBulletOpacity = 1.0;  // 1.0 = full original bright vibrancy; dragging down (0.15..1.0) smoothly subdues bullet presence
  fxIntensity = 1.0;          // 1.0 = full original beam/lightning/VFX brightness; dragging down (0.25..1.0) smoothly dims FX
  enemyVisibility = 0.48;     // Dual-pass enemy visibility through dense danmaku (0.30..0.80)
  alwaysShowHitbox = false;
  bloomEnabled = true;
  useLineArtSprites = true;
  afterimagesEnabled = true;
  spriteBackdropOpacity = 1.0; // 1.0 = full authored frosted/translucent silhouette; 0.0 = hollow wireframe test
  qualityTier: 'low' | 'medium' | 'high' = 'high';

  // Cached uniform locations
  private bgU!: Record<string, WebGLUniformLocation | null>;
  private sdfU!: Record<string, WebGLUniformLocation | null>;
  private beamU!: Record<string, WebGLUniformLocation | null>;
  private spriteU!: Record<string, WebGLUniformLocation | null>;
  private readonly onContextLost: (e: Event) => void;
  private readonly onContextRestored: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    // IMPORTANT: Never pass `desynchronized: true` on WebGL2!
    // Mobile Chrome / WeChat / Android / iOS tiled GPUs frequently present a solid black canvas with it.
    const isMobileGpu =
      typeof window !== 'undefined' &&
      ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        /Android|iPhone|iPad|iPod|Mobile|MicroMessenger/i.test(navigator.userAgent || ''));
    const gl =
      canvas.getContext('webgl2', {
        alpha: false,
        antialias: !isMobileGpu,
        powerPreference: isMobileGpu ? 'default' : 'high-performance',
      }) ||
      canvas.getContext('webgl2', { alpha: false, antialias: false }) ||
      canvas.getContext('webgl2');
    if (!gl) throw new Error('WebGL2 is required to render this game.');
    this.gl = gl;
    try {
      this.initGlResources();
    } catch (err) {
      this.releaseCoreGlResources();
      throw err;
    }

    this.onContextLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.restorePending = false;
      this.restoreRetryCount = 0;
    };
    this.onContextRestored = () => {
      this.handleContextRestored();
    };
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.viewport = computeViewport(window.innerWidth, window.innerHeight, window.devicePixelRatio);
    this.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  }

  private initGlResources(): void {
    const gl = this.gl;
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
      uTint: gl.getUniformLocation(this.spriteProg, 'uTint'),
    };

    // Empty VAO for full-screen triangle strip
    this.emptyVao = gl.createVertexArray()!;

    // Instanced SDF VAO
    this.sdfVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.sdfVao);
    this.sdfQuadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sdfQuadBuf);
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
    this.spriteQuadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteQuadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindVertexArray(null);
  }

  private releaseCoreGlResources(): void {
    const gl = this.gl;
    if (this.bgProg) { gl.deleteProgram(this.bgProg); this.bgProg = null; }
    if (this.sdfProg) { gl.deleteProgram(this.sdfProg); this.sdfProg = null; }
    if (this.beamProg) { gl.deleteProgram(this.beamProg); this.beamProg = null; }
    if (this.spriteProg) { gl.deleteProgram(this.spriteProg); this.spriteProg = null; }
    if (this.emptyVao) { gl.deleteVertexArray(this.emptyVao); this.emptyVao = null; }
    if (this.sdfVao) { gl.deleteVertexArray(this.sdfVao); this.sdfVao = null; }
    if (this.beamVao) { gl.deleteVertexArray(this.beamVao); this.beamVao = null; }
    if (this.spriteVao) { gl.deleteVertexArray(this.spriteVao); this.spriteVao = null; }
    if (this.sdfQuadBuf) { gl.deleteBuffer(this.sdfQuadBuf); this.sdfQuadBuf = null; }
    if (this.sdfInstanceBuf) { gl.deleteBuffer(this.sdfInstanceBuf); this.sdfInstanceBuf = null; }
    if (this.beamVertexBuf) { gl.deleteBuffer(this.beamVertexBuf); this.beamVertexBuf = null; }
    if (this.spriteQuadBuf) { gl.deleteBuffer(this.spriteQuadBuf); this.spriteQuadBuf = null; }
  }

  private handleContextRestored(): void {
    if (this.disposed) return;
    try {
      // Old WebGL handles belong to the lost context; clear references before recreating.
      this.bgProg = null;
      this.sdfProg = null;
      this.beamProg = null;
      this.spriteProg = null;
      this.emptyVao = null;
      this.sdfVao = null;
      this.beamVao = null;
      this.spriteVao = null;
      this.sdfQuadBuf = null;
      this.sdfInstanceBuf = null;
      this.beamVertexBuf = null;
      this.spriteQuadBuf = null;
      this.spriteTextures.clear();
      this.rigAtlasTextures.clear();
      this.initGlResources();
      this.resize(this.viewport.cssWidth, this.viewport.cssHeight, this.viewport.dpr);
      this.contextLost = false;
      this.restorePending = false;
      this.restoreRetryCount = 0;
      for (const [slotId, src] of this.spriteTextureSources.entries()) {
        void this.loadSpriteTexture(slotId, src.url, src.pixelArt);
      }
      for (const [slotId, url] of this.rigAtlasSources.entries()) {
        void this.loadRigAtlasTexture(slotId, url);
      }
    } catch {
      // Clean up any partially created GL resources from this failed restore attempt and schedule retry.
      this.releaseCoreGlResources();
      this.contextLost = true;
      this.restoreRetryCount++;
      this.restorePending = this.restoreRetryCount < 5;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.nextRestoreTryMs = now + Math.min(2000, 120 * (1 << (this.restoreRetryCount - 1)));
    }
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
    this.seekerTrails.reset();
    this.rigPool.clear();
    this.spriteTrails.clear();
    this.spriteAnims.clear();
    this.lastRenderSnapTimeSec = -1;
    this.majorPhaseBreakUntilSec = -1;
  }

  private uploadImageTexture(img: HTMLImageElement, forcePixelArt?: boolean): WebGLTexture | null {
    if (this.contextLost || this.disposed) return null;
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) return null;
    const isPixelArt = forcePixelArt ?? (img.naturalWidth > 0 && img.naturalWidth <= 128 && img.naturalHeight <= 128);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (isPixelArt) {
      // Crisp NEAREST pixel-art filtering: zero bilinear blur & zero mipmap washout!
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  /**
   * Registers and uploads a transparent PNG/SVG/WebP sprite texture for a sprite slot ID.
   * Includes generation tracking so rapid character swaps never overwrite newer selections.
   * Graceful fallback: until loaded (or if missing), the slot renders via procedural SDF.
   */
  loadSpriteTexture(slotId: number, url: string, pixelArt?: boolean, timeoutMs = 12000): Promise<boolean> {
    this.spriteTextureSources.set(slotId, { url, pixelArt });
    const gen = (this.spriteLoadGen.get(slotId) ?? 0) + 1;
    this.spriteLoadGen.set(slotId, gen);
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(ok);
      };
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = window.setTimeout(() => {
        img.onload = null;
        img.onerror = null;
        done(false);
      }, timeoutMs);
      img.onload = () => {
        if (this.spriteLoadGen.get(slotId) !== gen) {
          done(false);
          return;
        }
        const tex = this.uploadImageTexture(img, pixelArt);
        if (!tex) {
          done(false);
          return;
        }
        const prev = this.spriteTextures.get(slotId);
        if (prev) this.gl.deleteTexture(prev.tex);
        const aspect = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1.0;
        this.spriteTextures.set(slotId, { tex, aspect });
        done(true);
      };
      img.onerror = () => done(false);
      img.src = url;
    });
  }

  /**
   * Applies runtime presentation overrides (dual anchors, afterimage tint, magic circle colors)
   * for a sprite slot without mutating `rig-manifest.json` or core simulation state.
   */
  setSlotMetricsOverride(slotId: number, metrics: Partial<RigBaseMetrics> | null): void {
    if (metrics === null) {
      this.slotMetricsOverrides.delete(slotId);
    } else {
      this.slotMetricsOverrides.set(slotId, { ...metrics });
    }
    this.clearTrailsForSlot(slotId);
  }

  /**
   * Convenience helper to hot-swap both a slot's sprite texture and its visual metrics in one call.
   */
  applySlotAppearance(slotId: number, spriteUrl: string, metrics?: Partial<RigBaseMetrics>): Promise<boolean> {
    if (metrics) {
      this.setSlotMetricsOverride(slotId, metrics);
    }
    return this.loadSpriteTexture(slotId, spriteUrl, metrics?.pixelArt ?? true);
  }

  getEffectiveBaseMetrics(slotId: number): RigBaseMetrics | undefined {
    const rigMetrics = this.rigDefs.get(slotId)?.baseMetrics;
    const override = this.slotMetricsOverrides.get(slotId);
    if (!rigMetrics && !override) return undefined;
    if (!override) return rigMetrics;
    if (!rigMetrics) return override;
    return { ...rigMetrics, ...override };
  }

  private clearTrailsForSlot(slotId: number): void {
    if (slotId === 1) {
      this.spriteTrails.delete('avatar');
    }
    const prefix = `unit:${slotId}:`;
    for (const key of Array.from(this.spriteTrails.keys())) {
      if (key.startsWith(prefix)) {
        this.spriteTrails.delete(key);
      }
    }
  }

  /**
   * Registers and uploads a multi-part Sprite Rig atlas texture for a sprite slot ID.
   * Graceful fallback: if missing or 404, the slot seamlessly falls back to `fallbackTexture` or SDF.
   */
  loadRigAtlasTexture(slotId: number, url: string): Promise<boolean> {
    this.rigAtlasSources.set(slotId, url);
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

      const basePrefix = url.includes('assets/') ? url.slice(0, url.indexOf('assets/')) : '';
      const resolveRigUrl = (u: string) =>
        basePrefix && u.startsWith('/assets/') ? `${basePrefix}${u.slice(1)}` : u;

      const tasks: Promise<boolean>[] = [];
      for (const rig of manifest.rigs.values()) {
        this.rigDefs.set(rig.slotId, rig);
        if (rig.renderMode !== 'fallback_only' && rig.atlasTexture.length > 0) {
          tasks.push(this.loadRigAtlasTexture(rig.slotId, resolveRigUrl(rig.atlasTexture)));
        }
        if (rig.fallbackTexture.length > 0 && !this.spriteTextures.has(rig.slotId) && !this.spriteLoadGen.has(rig.slotId)) {
          tasks.push(this.loadSpriteTexture(rig.slotId, resolveRigUrl(rig.fallbackTexture), rig.baseMetrics.pixelArt));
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
    if (this.disposed) return;
    if (this.contextLost) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (
        this.restorePending &&
        now >= this.nextRestoreTryMs &&
        (typeof this.gl.isContextLost !== 'function' || !this.gl.isContextLost())
      ) {
        this.handleContextRestored();
      }
      if (this.contextLost) return;
    }
    const gl = this.gl;
    const vp = this.viewport;

    // Reset presentation-only rig springs & trails if simulation time jumped backwards (mode switch / world reset)
    if (this.lastRenderSnapTimeSec >= 0 && snap.timeSec < this.lastRenderSnapTimeSec - 1e-4) {
      this.seekerTrails.reset();
      this.rigPool.clear();
      this.spriteTrails.clear();
      this.spriteAnims.clear();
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
    gl.bindVertexArray(this.spriteVao);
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
    const fr = ((snap.edgeFlashColor >> 16) & 0xff) / 255;
    const fg = ((snap.edgeFlashColor >> 8) & 0xff) / 255;
    const fb = (snap.edgeFlashColor & 0xff) / 255;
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
    const hasUnitSprites = this.partitionUnitSprites(snap.units);
    if (hasUnitSprites) {
      this.packUnitMagicCircles(snap);
      if (this.bossSigilLayer.count > 0) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
        this.drawSdfLayer(this.bossSigilLayer, 0.72, true);
      }
    }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.drawSdfLayer(hasUnitSprites ? this.sdfUnitsLayer : snap.units, 1.0, false);
    if (hasUnitSprites) {
      this.drawUnitSprites(snap, rigDt, 1.0, shakeX, shakeY, true);
    }

    // ---- L4: Dedicated Cascading Prism Lasers, Fractal Lightning & Tapered Ribbons ----
    this.seekerTrails.sync(rigDt, snap.alliedProjectiles);
    this.buildAndDrawBeams(snap, shakeX, shakeY);

    // ---- L5: Player Astral Danmaku (Premultiplied Normal Blend — Crisp Symmetrical Jewels, Restrained Bloom!) ----
    // Note: sdfProg frame uniforms (uResolution/uArenaOffset/uScale/uShake) persist across useProgram switches.
    gl.useProgram(this.sdfProg);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const pbCount = snap.alliedProjectiles.count;
    const op = Math.max(0.15, Math.min(1.0, this.playerBulletOpacity));
    const opNorm = (op - 0.15) / 0.85; // 0..1
    const inkFloor = 0.24 + 0.44 * opNorm;
    const inkCeiling = 0.40 + 0.52 * opNorm;
    const inkScale = pbCount <= 220
      ? inkCeiling
      : Math.max(inkFloor, inkCeiling - Math.log10(pbCount / 220) * (0.34 - 0.08 * opNorm));
    const bulletAlpha = inkScale * Math.pow(op, 1.12);
    // Keep player bullet bloom intentionally gentle so shapes stay razor-crisp and never wash out the screen
    this.drawSdfLayer(snap.alliedProjectiles, bulletAlpha, true, opNorm, 0.28 * opNorm);

    // ---- L5.5: Touhou-Standard Player Body Layer (ABOVE own shots so avatar stays crisp, STRICTLY BELOW hostile bullets!) ----
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.drawSdfLayer(snap.orbitals, 1.0, false);
    const useAvatarSprite = this.hasActiveSprite(snap.avatar.spriteId);
    this.packPlayerShip(snap, useAvatarSprite);
    this.drawSdfLayer(this.playerLayer, 1.0, false);
    if (useAvatarSprite) {
      this.drawAvatarSprite(snap, rigDt, shakeX, shakeY);
    }

    // ---- L5.5: Shared Pickups & Top Point-of-Collection (PoC) Line ----
    if (snap.pickups && snap.pickups.count > 0) {
      gl.useProgram(this.sdfProg);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      this.drawSdfLayer(snap.pickups, 1.0, false);
    }

    // ---- L6: Combat VFX Particles & Shock Rings (Direct Screen Blend, scaled by fxIntensity) ----
    gl.useProgram(this.sdfProg);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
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
      }
    }

    // ---- L7: Hostile Enemy Danmaku (High-Contrast Normal Blend — ALWAYS ABOVE Player Sprite & Own Shots!) ----
    this.drawSdfLayer(snap.hostileProjectiles, 1.0, false);

    // ---- L8: Shift Focus Pinpoint Hitbox Core & Graze Ring (ALWAYS Topmost — Even Above Dense Hostile Bullets!) ----
    if (this.playerOverlayLayer.count > 0) {
      this.drawSdfLayer(this.playerOverlayLayer, 1.0, false);
    }

    // Reclaim spring, animation & trail states for entities absent for > 1.0s
    this.rigPool.prune(snap.timeSec, 1.0);
    for (const [key, samples] of this.spriteTrails.entries()) {
      const last = samples[samples.length - 1];
      if (!last || snap.timeSec - last.timeSec > 1.0) {
        this.spriteTrails.delete(key);
      }
    }
    for (const [key, st] of this.spriteAnims.entries()) {
      if (snap.timeSec - st.lastSeenSec > 1.0) {
        this.spriteAnims.delete(key);
      }
    }
  }

  private drawSdfLayer(
    layer: InstanceLayerBuffer,
    alphaScale: number,
    premultiply: boolean,
    coreMix = 1.0,
    bloomScale = coreMix,
  ): void {
    if (layer.count <= 0) return;
    const gl = this.gl;
    gl.uniform1f(this.sdfU.uAlphaScale!, alphaScale);
    gl.uniform1f(this.sdfU.uPremultiply!, premultiply ? 1.0 : 0.0);
    gl.uniform1f(this.sdfU.uBloomBoost!, this.bloomEnabled && premultiply ? bloomScale : 0.0);
    gl.uniform1f(this.sdfU.uCoreMix!, coreMix);
    gl.bindVertexArray(this.sdfVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sdfInstanceBuf);
    const view = layer.data.subarray(0, layer.count * INSTANCE_STRIDE);
    // Orphan previous buffer storage per layer to avoid implicit GPU pipeline stalls
    gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW);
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

    // Emit real position-history curved ribbons for all active SHAPE_DART homing seekers (ported from danmaku-dod!)
    if (this.qualityTier !== 'low' && this.seekerTrails.activeTracks > 0) {
      const bulletScale = Math.pow(Math.max(0.15, Math.min(1.0, this.playerBulletOpacity)), 1.15);
      this.pushSeekerCurvedTrails(0.64 * bulletScale);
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
    gl.uniform1f(this.beamU.uBloomBoost!, this.bloomEnabled ? 0.6 : 0.0);

    gl.bindVertexArray(this.beamVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.beamVertexBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.beamVerts.subarray(0, this.beamFloatCursor), gl.DYNAMIC_DRAW);
    const vertCount = this.beamFloatCursor / BEAM_VERTEX_FLOATS;
    gl.drawArrays(gl.TRIANGLES, 0, vertCount);
    gl.disable(gl.SCISSOR_TEST);
  }

  private writeBeamVertex(
    x: number,
    y: number,
    u: number,
    v: number,
    cr: number,
    cg: number,
    cb: number,
    rr: number,
    rg: number,
    rb: number,
    alpha: number,
    mode: number,
  ): void {
    const i = this.beamFloatCursor;
    const verts = this.beamVerts;
    verts[i] = x;
    verts[i + 1] = y;
    verts[i + 2] = u;
    verts[i + 3] = v;
    verts[i + 4] = cr;
    verts[i + 5] = cg;
    verts[i + 6] = cb;
    verts[i + 7] = rr;
    verts[i + 8] = rg;
    verts[i + 9] = rb;
    verts[i + 10] = alpha;
    verts[i + 11] = mode;
    this.beamFloatCursor = i + BEAM_VERTEX_FLOATS;
  }

  /**
   * Emits continuous mitered curved ribbon trails along each live homing seeker's true flight path.
   * u = 0 at the missile tail, u = 1 at the oldest wispy tail sample -> silky gap-free taper!
   */
  private pushSeekerCurvedTrails(alpha: number): void {
    const trails = this.seekerTrails;
    for (let t = 0; t < trails.maxTracks; t++) {
      if (!trails.isActive(t)) continue;
      const count = trails.sampleCount(t);
      const segs = seekerTrailSegmentCount(count);
      if (segs < 1) continue;

      const coreHex = trails.coreColorAt(t);
      const rimHex = trails.rimColorAt(t);
      const halfWidth = trails.headWidthAt(t);
      const cr = ((coreHex >> 16) & 0xff) / 255;
      const cg = ((coreHex >> 8) & 0xff) / 255;
      const cb = (coreHex & 0xff) / 255;
      const rr = ((rimHex >> 16) & 0xff) / 255;
      const rg = ((rimHex >> 8) & 0xff) / 255;
      const rb = (rimHex & 0xff) / 255;

      // Build sampled polyline from newest (head, u=0) backwards to oldest (tail, u=1)
      const ptCount = segs + 1;
      let prevLx = 0; let prevLy = 0;
      let prevRx = 0; let prevRy = 0;
      let prevU = 0;
      let hasPrev = false;

      for (let k = 0; k < ptCount; k++) {
        const idx = Math.round(((ptCount - 1 - k) * (count - 1)) / segs);
        const cx = trails.sampleXAt(t, idx);
        const cy = trails.sampleYAt(t, idx);

        // Compute smooth tangent across neighboring polyline vertices
        const prevIdx = k > 0 ? Math.round(((ptCount - k) * (count - 1)) / segs) : idx;
        const nextIdx = k + 1 < ptCount ? Math.round(((ptCount - 2 - k) * (count - 1)) / segs) : idx;
        const tx = trails.sampleXAt(t, nextIdx) - trails.sampleXAt(t, prevIdx);
        const ty = trails.sampleYAt(t, nextIdx) - trails.sampleYAt(t, prevIdx);
        const tLen = Math.hypot(tx, ty);
        if (tLen < 0.01) continue;

        const nx = (-ty / tLen) * halfWidth;
        const ny = (tx / tLen) * halfWidth;
        const lx = cx + nx;
        const ly = cy + ny;
        const rx = cx - nx;
        const ry = cy - ny;
        const u = k / segs;

        if (hasPrev) {
          if (this.beamFloatCursor + 6 * BEAM_VERTEX_FLOATS > this.beamVerts.length) return;
          this.writeBeamVertex(prevLx, prevLy, prevU, 1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
          this.writeBeamVertex(prevRx, prevRy, prevU, -1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
          this.writeBeamVertex(lx, ly, u, 1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
          this.writeBeamVertex(prevRx, prevRy, prevU, -1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
          this.writeBeamVertex(rx, ry, u, -1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
          this.writeBeamVertex(lx, ly, u, 1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
        }

        prevLx = lx; prevLy = ly;
        prevRx = rx; prevRy = ry;
        prevU = u;
        hasPrev = true;
      }
    }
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
    const cr = ((coreHex >> 16) & 0xff) / 255;
    const cg = ((coreHex >> 8) & 0xff) / 255;
    const cb = (coreHex & 0xff) / 255;
    const rr = ((rimHex >> 16) & 0xff) / 255;
    const rg = ((rimHex >> 8) & 0xff) / 255;
    const rb = (rimHex & 0xff) / 255;
    this.writeBeamVertex(x1 + nx, y1 + ny, u0, 1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
    this.writeBeamVertex(x1 - nx, y1 - ny, u0, -1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
    this.writeBeamVertex(x2 + nx, y2 + ny, u1, 1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
    this.writeBeamVertex(x1 - nx, y1 - ny, u0, -1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
    this.writeBeamVertex(x2 - nx, y2 - ny, u1, -1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
    this.writeBeamVertex(x2 + nx, y2 + ny, u1, 1, cr, cg, cb, rr, rg, rb, alpha, 3.0);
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

    const cr = ((coreHex >> 16) & 0xff) / 255;
    const cg = ((coreHex >> 8) & 0xff) / 255;
    const cb = (coreHex & 0xff) / 255;
    const rr = ((rimHex >> 16) & 0xff) / 255;
    const rg = ((rimHex >> 8) & 0xff) / 255;
    const rb = (rimHex & 0xff) / 255;

    const ax = x1 - nx; const ay = y1 - ny;
    const bx = x1 + nx; const by = y1 + ny;
    const cx = x2 - nx; const cy = y2 - ny;
    const ex = x2 + nx; const ey = y2 + ny;

    this.writeBeamVertex(ax, ay, 0, -1, cr, cg, cb, rr, rg, rb, alpha, mode);
    this.writeBeamVertex(bx, by, 0, 1, cr, cg, cb, rr, rg, rb, alpha, mode);
    this.writeBeamVertex(cx, cy, 1, -1, cr, cg, cb, rr, rg, rb, alpha, mode);

    this.writeBeamVertex(bx, by, 0, 1, cr, cg, cb, rr, rg, rb, alpha, mode);
    this.writeBeamVertex(ex, ey, 1, 1, cr, cg, cb, rr, rg, rb, alpha, mode);
    this.writeBeamVertex(cx, cy, 1, -1, cr, cg, cb, rr, rg, rb, alpha, mode);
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
    tintHex?: number,
    tintStrength = 0.0,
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
    if (tintHex !== undefined && tintStrength > 0.001) {
      gl.uniform4f(
        this.spriteU.uTint!,
        ((tintHex >> 16) & 0xff) / 255,
        ((tintHex >> 8) & 0xff) / 255,
        (tintHex & 0xff) / 255,
        tintStrength,
      );
    } else {
      gl.uniform4f(this.spriteU.uTint!, 0.0, 0.0, 0.0, 0.0);
    }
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
    tintHex?: number,
    tintStrength = 0.0,
    uvX = 0.0,
    uvY = 0.0,
    uvW = 1.0,
    uvH = 1.0,
  ): void {
    const entry = this.spriteTextures.get(slotId);
    if (!entry) return;
    const gl = this.gl;

    this.bindSpriteCommonUniforms(entry.tex, alpha, hitFlash, shock, timeSec, shakeX, shakeY, tintHex, tintStrength);
    gl.uniform4f(this.spriteU.uRect!, cx, cy, halfW * 2.0, halfH * 2.0);
    gl.uniform2f(this.spriteU.uPivot!, 0.5, 0.5);
    gl.uniform4f(this.spriteU.uUvRect!, uvX, uvY, uvW, uvH);
    gl.uniform1f(this.spriteU.uRotation!, rotation);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Computes UV rectangle (with horizontal mirror via negative uvW) for a 4x2 Touhou sprite sheet.
   * Row 0: 4-frame idle hover loop; Row 1: 2-frame transition + 2-frame left-banking loop (mirrored for right).
   */
  private resolveAvatarSheetUv(
    entityKey: string,
    cols: number,
    rows: number,
    fps: number,
    tilt: number,
    timeSec: number,
    dtSec: number,
  ): Float32Array {
    const out = this.uvScratch;
    if (cols <= 1 && rows <= 1) {
      out[0] = 0; out[1] = 0; out[2] = 1; out[3] = 1;
      return out;
    }
    let st = this.spriteAnims.get(entityKey);
    if (!st) {
      st = { bankLevel: 0, bankDir: 0, animTime: 0, lastSeenSec: timeSec };
      this.spriteAnims.set(entityKey, st);
    }
    const clampedDt = Math.max(0, Math.min(0.05, dtSec));
    st.animTime += clampedDt;
    st.lastSeenSec = timeSec;

    // Hysteresis prevents rapid idle <-> banking chatter during gentle/diagonal micro-dodges
    const enterThresh = 0.032;
    const exitThresh = 0.016;
    let targetDir: -1 | 0 | 1;
    if (st.bankDir < 0) {
      targetDir = tilt > enterThresh ? 1 : tilt < -exitThresh ? -1 : 0;
    } else if (st.bankDir > 0) {
      targetDir = tilt < -enterThresh ? -1 : tilt > exitThresh ? 1 : 0;
    } else {
      targetDir = tilt < -enterThresh ? -1 : tilt > enterThresh ? 1 : 0;
    }
    if (targetDir !== 0) {
      if (st.bankDir === 0 || st.bankDir === targetDir) {
        st.bankDir = targetDir;
        st.bankLevel = Math.min(3.0, st.bankLevel + clampedDt * 16.0);
      } else {
        st.bankLevel = Math.max(0.0, st.bankLevel - clampedDt * 24.0);
        if (st.bankLevel <= 0.02) st.bankDir = targetDir;
      }
    } else {
      st.bankLevel = Math.max(0.0, st.bankLevel - clampedDt * 18.0);
      if (st.bankLevel <= 0.02) st.bankDir = 0;
    }

    let row = 0;
    let col = Math.floor(st.animTime * fps) % cols;
    let flipX = false;

    if (rows >= 2 && st.bankLevel >= 0.25) {
      row = 1;
      flipX = st.bankDir > 0;
      if (st.bankLevel < 1.1) {
        col = 0;
      } else if (st.bankLevel < 2.0 && cols >= 2) {
        col = 1;
      } else if (cols >= 4) {
        col = 2 + (Math.floor(st.animTime * fps) % 2);
      } else {
        col = cols - 1;
      }
    }

    const cellW = 1.0 / cols;
    const cellH = 1.0 / rows;
    const u0 = col * cellW;
    const v0 = row * cellH;
    if (flipX) {
      out[0] = u0 + cellW; out[1] = v0; out[2] = -cellW; out[3] = cellH;
    } else {
      out[0] = u0; out[1] = v0; out[2] = cellW; out[3] = cellH;
    }
    return out;
  }

  /**
   * Records presentation-only sprite motion trail and renders 2 silky theme-tinted translucent pixel afterimages
   * behind both the Player and moving Bosses (preserving exact animated frame & mirror orientation!).
   */
  private recordAndDrawAfterimages(
    entityKey: string,
    slotId: number,
    x: number,
    y: number,
    halfW: number,
    halfH: number,
    rotation: number,
    baseAlpha: number,
    tintHex: number,
    trailAlphaMul: number,
    timeSec: number,
    shakeX: number,
    shakeY: number,
    recordSample: boolean,
    uvX = 0.0,
    uvY = 0.0,
    uvW = 1.0,
    uvH = 1.0,
  ): void {
    let samples = this.spriteTrails.get(entityKey);
    if (!samples) {
      samples = [];
      this.spriteTrails.set(entityKey, samples);
    }
    if (recordSample) {
      const last = samples[samples.length - 1];
      if (!last || timeSec - last.timeSec >= 0.014) {
        samples.push({ x, y, halfW, halfH, rotation, uvX, uvY, uvW, uvH, timeSec });
        if (samples.length > MAX_TRAIL_SAMPLES) {
          samples.shift();
        }
      }
    }
    if (!this.afterimagesEnabled || this.qualityTier === 'low' || samples.length < 3) return;

    // Sample 2 spaced ghosts (older dimmer first, then closer brighter ghost — zero allocation)
    for (let g = 0; g < 2; g++) {
      const idx = g === 0 ? Math.max(0, samples.length - 8) : Math.max(0, samples.length - 4);
      const gAlpha = (g === 0 ? 0.16 : 0.30) * trailAlphaMul;
      const s = samples[idx]!;
      const moved = Math.hypot(x - s.x, y - s.y);
      if (moved < 1.2) continue;
      const distFade = Math.min(1.0, moved / 7.0);
      this.drawSingleSprite(
        slotId,
        s.x,
        s.y,
        s.halfW,
        s.halfH,
        s.rotation,
        baseAlpha * gAlpha * distFade,
        0.0,
        0.0,
        timeSec,
        shakeX,
        shakeY,
        tintHex,
        0.92,
        s.uvX,
        s.uvY,
        s.uvW,
        s.uvH,
      );
    }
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
      const hitFlash = isHit ? 0.72 : 0.0;
      const shock = isShock ? 0.72 : 0.0;

      const rig = this.rigDefs.get(slotId);
      const effMetrics = this.getEffectiveBaseMetrics(slotId);
      if (rig && this.hasActiveRigAtlas(slotId)) {
        const entityKey = `unit:${slotId}:${ordinal}`;
        const halfH = baseHalf * (effMetrics?.halfHMultiplier ?? 1.32);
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
      const sheetCols = Math.max(1, effMetrics?.sheetCols ?? 1);
      const sheetRows = Math.max(1, effMetrics?.sheetRows ?? 1);
      const isAnimSheet = sheetCols > 1 || sheetRows > 1;
      const sheetFps = effMetrics?.sheetFps ?? 8;
      const cellAspect = entry.aspect * (sheetRows / sheetCols);

      const entityKey = `unit:${slotId}:${ordinal}`;
      let uvX = 0.0; let uvY = 0.0; let uvW = 1.0; let uvH = 1.0;
      if (isAnimSheet) {
        let st = this.spriteAnims.get(entityKey);
        if (!st) {
          st = { bankLevel: 0, bankDir: 0, animTime: i * 0.37, lastSeenSec: snap.timeSec, lastX: x, smoothVx: 0 };
          this.spriteAnims.set(entityKey, st);
        }
        if (stepRig && rigDt > 0.0005) {
          const rawVx = (x - (st.lastX ?? x)) / rigDt;
          st.smoothVx = (st.smoothVx ?? 0) * 0.72 + rawVx * 0.28;
          st.lastX = x;
        }
        const unitTilt = Math.max(-0.4, Math.min(0.4, (st.smoothVx ?? 0) / 180));
        const uv = this.resolveAvatarSheetUv(
          entityKey,
          sheetCols,
          sheetRows,
          sheetFps,
          unitTilt,
          snap.timeSec,
          stepRig ? rigDt : 0,
        );
        uvX = uv[0]!; uvY = uv[1]!; uvW = uv[2]!; uvH = uv[3]!;
      }

      // 3-Tier Visual Hierarchy driven by unit rank (0 = Q mob, 1 = Chibi midboss/elite, 2 = Full Boss)!
      const unitRank = d[o + 11]!;
      const isBossUnit = unitRank >= 2;
      const isEliteUnit = unitRank === 1;
      const rankScale = isBossUnit ? (effMetrics?.halfHMultiplier ?? 1.24) : (isEliteUnit ? 1.26 : 1.18);
      const rankMotionScale = isBossUnit ? 1.0 : (isEliteUnit ? 0.65 : 0.35);

      const hoverAmp = (effMetrics?.hoverBobAmp ?? 5.5) * (isAnimSheet ? 0.6 : 1.0) * rankMotionScale;
      const hoverFreq = effMetrics?.hoverFreqRad ?? 2.5;
      const swayAmp = (effMetrics?.swayRotAmp ?? 0.05) * (isAnimSheet ? 0.4 : 1.0) * rankMotionScale;
      const swayFreq = effMetrics?.swayFreqRad ?? 1.45;
      const breathAmp = (effMetrics?.breathScaleAmp ?? 0.024) * (isAnimSheet ? 0.35 : 1.0) * rankMotionScale;
      const breathFreq = effMetrics?.breathFreqRad ?? 3.6;
      const bobY = Math.sin(snap.timeSec * hoverFreq + i * 1.7) * hoverAmp;
      const swayRot = Math.sin(snap.timeSec * swayFreq + i) * swayAmp;
      const breath = Math.cos(snap.timeSec * breathFreq + i * 1.3) * breathAmp;
      const sheetPadScale = effMetrics?.sheetPadScale ?? 1.0;
      const baseHalfH = baseHalf * rankScale * sheetPadScale;
      const baseSize = baseHalfH * 2.0;
      const visX = x + (effMetrics?.visualOffsetX ?? 0) * baseSize;
      const visY = y + (effMetrics?.visualOffsetY ?? 0) * baseSize + bobY;
      const halfH = baseHalfH * (1.0 - breath);
      const halfW = baseHalfH * cellAspect * (1.0 + breath);

      // Only Boss units emit theme afterimages (Q mobs & elites stay crisp & low-clutter!)
      if (stepRig && isBossUnit) {
        const afterimageHex = effMetrics?.afterimageHex ?? 0xd4a5ff;
        const afterimageAlpha = effMetrics?.afterimageAlpha ?? 1.0;
        this.recordAndDrawAfterimages(
          entityKey,
          slotId,
          visX,
          visY,
          halfW,
          halfH,
          swayRot,
          alpha,
          afterimageHex,
          afterimageAlpha,
          snap.timeSec,
          shakeX,
          shakeY,
          true,
          uvX,
          uvY,
          uvW,
          uvH,
        );
      }

      this.drawSingleSprite(
        slotId,
        visX,
        visY,
        halfW,
        halfH,
        swayRot,
        alpha,
        hitFlash,
        shock,
        snap.timeSec,
        shakeX,
        shakeY,
        undefined,
        0.0,
        uvX,
        uvY,
        uvW,
        uvH,
      );
    }
  }

  private packUnitMagicCircles(snap: RenderSnapshot): void {
    const units = snap.units;
    const d = units.data;
    const out = this.bossSigilLayer.data;
    let count = 0;
    for (let i = 0; i < units.count && count < this.bossSigilLayer.capacity; i++) {
      const slotId = units.spriteIds[i]!;
      if (!this.hasActiveSprite(slotId)) continue;
      const effMetrics = this.getEffectiveBaseMetrics(slotId);
      if (effMetrics?.magicCircleRimHex === undefined) continue;

      const o = i * INSTANCE_STRIDE;
      const x = d[o]!;
      const y = d[o + 1]!;
      const baseHalf = Math.max(d[o + 2]!, d[o + 3]!);
      const unitRank = d[o + 11]!;
      const isBossUnit = unitRank >= 2;
      const isEliteUnit = unitRank === 1;
      const hoverAmp = (effMetrics.hoverBobAmp ?? 5.5) * (isBossUnit ? 1.0 : (isEliteUnit ? 0.65 : 0.35));
      const hoverFreq = effMetrics.hoverFreqRad ?? 2.5;
      const bobY = Math.sin(snap.timeSec * hoverFreq + i * 1.7) * hoverAmp;
      const baseHalfH = baseHalf * (effMetrics.halfHMultiplier ?? 1.24);
      const visX = x + (effMetrics.visualOffsetX ?? 0) * (baseHalfH * 2.0);
      const visY = y + (effMetrics.visualOffsetY ?? 0) * (baseHalfH * 2.0) + bobY;

      const bo = count * INSTANCE_STRIDE;
      if (isBossUnit) {
        const radius = Math.max(baseHalf * 2.55, (effMetrics.magicCircleRadius ?? 76) * 1.7);
        out[bo] = visX;
        out[bo + 1] = visY;
        out[bo + 2] = radius;
        out[bo + 3] = radius;
        out[bo + 4] = -snap.timeSec * 0.52;
        out[bo + 5] = SHAPE_SIGIL;
        out[bo + 6] = effMetrics.magicCircleCoreHex ?? 0xfaf0ff;
        out[bo + 7] = effMetrics.magicCircleRimHex;
        out[bo + 8] = 0.62;
        out[bo + 9] = 1.1;
        out[bo + 10] = snap.timeSec;
        out[bo + 11] = 6;
      } else if (isEliteUnit) {
        const radius = baseHalf * 1.75;
        out[bo] = visX;
        out[bo + 1] = visY;
        out[bo + 2] = radius;
        out[bo + 3] = radius;
        out[bo + 4] = -snap.timeSec * 0.7;
        out[bo + 5] = SHAPE_SIGIL;
        out[bo + 6] = effMetrics.magicCircleCoreHex ?? 0xfef08a;
        out[bo + 7] = effMetrics.magicCircleRimHex;
        out[bo + 8] = 0.42;
        out[bo + 9] = 0.9;
        out[bo + 10] = snap.timeSec;
        out[bo + 11] = 4;
      } else {
        // Lightweight Q-tier mob: ultra-clean dark-crimson enemy base ring (zero big circle clutter!)
        const radius = baseHalf * 1.18;
        out[bo] = visX;
        out[bo + 1] = visY;
        out[bo + 2] = radius;
        out[bo + 3] = radius;
        out[bo + 4] = 0;
        out[bo + 5] = SHAPE_RING;
        out[bo + 6] = 0x3f0a1a;
        out[bo + 7] = 0xff3b5c;
        out[bo + 8] = 0.34;
        out[bo + 9] = 0.55;
        out[bo + 10] = snap.timeSec;
        out[bo + 11] = 0;
      }
      count++;
    }
    this.bossSigilLayer.count = count;
  }

  private drawAvatarSprite(snap: RenderSnapshot, rigDt: number, shakeX: number, shakeY: number): void {
    const av = snap.avatar;
    const rig = this.rigDefs.get(av.spriteId);
    const effMetrics = this.getEffectiveBaseMetrics(av.spriteId);
    // Subtle fade while Shift Focus is held (0.95) so the sprite stays crisp while signaling focus mode
    const alpha = av.focusActive
      ? (effMetrics?.focusAlpha ?? 0.95)
      : (effMetrics?.normalAlpha ?? 0.99);
    const hitFlash = av.invulnFrac > 0 ? 0.45 * (0.5 + 0.5 * Math.sin(snap.timeSec * 36.0)) : 0.0;

    if (rig && this.hasActiveRigAtlas(av.spriteId)) {
      const halfH = effMetrics?.halfH ?? 48;
      const baseSize = halfH * 2.0;
      const tiltGain = effMetrics?.tiltGain ?? 0.9;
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
    const sheetCols = Math.max(1, effMetrics?.sheetCols ?? 1);
    const sheetRows = Math.max(1, effMetrics?.sheetRows ?? 1);
    const isAnimSheet = sheetCols > 1 || sheetRows > 1;
    const sheetFps = effMetrics?.sheetFps ?? 8;
    const cellAspect = entry.aspect * (sheetRows / sheetCols);

    let uvX = 0.0; let uvY = 0.0; let uvW = 1.0; let uvH = 1.0;
    if (isAnimSheet) {
      const uv = this.resolveAvatarSheetUv('avatar', sheetCols, sheetRows, sheetFps, av.tilt, snap.timeSec, rigDt);
      uvX = uv[0]!; uvY = uv[1]!; uvW = uv[2]!; uvH = uv[3]!;
    }

    // When an authentic 8-frame Touhou torso-anchored sheet is active:
    // - Disable synthetic hover bob, squash/breath scaling, and quad rotation so NEAREST pixels
    //   stay razor-crisp and 100% jitter-free relative to the pinpoint hitbox dot!
    const focusSteady = av.focusActive ? 0.0 : 1.0;
    const hoverAmp = isAnimSheet ? 0.0 : (effMetrics?.hoverBobAmp ?? 2.6) * focusSteady;
    const hoverFreq = effMetrics?.hoverFreqRad ?? 4.2;
    const tiltGain = isAnimSheet ? 0.0 : (effMetrics?.tiltGain ?? 0.85);
    const breathAmp = isAnimSheet ? 0.0 : (effMetrics?.breathScaleAmp ?? 0.025) * focusSteady;
    const breathFreq = effMetrics?.breathFreqRad ?? 4.6;
    const bobY = hoverAmp > 0 ? Math.sin(snap.timeSec * hoverFreq) * hoverAmp : 0.0;
    const breath = breathAmp > 0 ? Math.sin(snap.timeSec * breathFreq) * breathAmp : 0.0;
    const sheetPadScale = isAnimSheet ? (effMetrics?.sheetPadScale ?? 1.0) : 1.0;
    const baseHalfH = (effMetrics?.halfH ?? 52) * sheetPadScale;
    const baseSize = baseHalfH * 2.0;
    // Padded 96x96 torso-anchored sheets bake the chest/waist core directly onto cell center (0.5, 0.5),
    // so (av.x, av.y) is the exact concentric center of torso, magic circle, graze ring, and hitbox dot!
    const visOffX = isAnimSheet ? 0.0 : (effMetrics?.visualOffsetX ?? 0.0);
    const visOffY = isAnimSheet ? 0.0 : (effMetrics?.visualOffsetY ?? 0.0);
    const visX = av.x + visOffX * baseSize;
    const visY = av.y + visOffY * baseSize + bobY;
    const halfH = baseHalfH * (1.0 - breath);
    const halfW = baseHalfH * cellAspect * (1.0 + breath);
    const rot = av.tilt * tiltGain;

    const afterimageHex = effMetrics?.afterimageHex ?? 0x5fd2ff;
    const afterimageAlpha = (effMetrics?.afterimageAlpha ?? 1.0) * (av.overdriveActive ? 1.35 : 1.0);
    this.recordAndDrawAfterimages(
      'avatar',
      av.spriteId,
      visX,
      visY,
      halfW,
      halfH,
      rot,
      alpha,
      afterimageHex,
      afterimageAlpha,
      snap.timeSec,
      shakeX,
      shakeY,
      true,
      uvX,
      uvY,
      uvW,
      uvH,
    );

    this.drawSingleSprite(
      av.spriteId,
      visX,
      visY,
      halfW,
      halfH,
      rot,
      alpha,
      hitFlash,
      0.0,
      snap.timeSec,
      shakeX,
      shakeY,
      undefined,
      0.0,
      uvX,
      uvY,
      uvW,
      uvH,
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

    const avMetrics = this.getEffectiveBaseMetrics(av.spriteId);
    const avHalfH = avMetrics?.halfH ?? 52;
    const avSheetAnim = (avMetrics?.sheetCols ?? 1) > 1 || (avMetrics?.sheetRows ?? 1) > 1;
    // Keep outer magic circle & shield ring strictly concentric with Shift hitbox core (av.x, av.y)
    // with zero hover wobble so all concentric circles align seamlessly even when alwaysShowHitbox is on!
    const avVisCenterX = useAvatarSprite && !avSheetAnim
      ? av.x + (avMetrics?.visualOffsetX ?? 0.0) * (avHalfH * 2.0)
      : av.x;
    const avVisCenterY = useAvatarSprite && !avSheetAnim
      ? av.y + (avMetrics?.visualOffsetY ?? 0.0) * (avHalfH * 2.0)
      : av.y;

    // Outer Shield / Invuln aura ring (frames whole chibi body symmetrically around visual center!)
    if (av.shieldFrac > 0.05 || av.invulnFrac > 0) {
      const ringR = useAvatarSprite ? (avMetrics?.magicCircleRadius ?? 74) * 1.06 : 38;
      push(
        avVisCenterX, avVisCenterY, ringR, ringR, snap.timeSec * 0.9,
        SHAPE_RING,
        0xffffff,
        av.invulnFrac > 0 ? 0xfacc15 : (avMetrics?.magicCircleRimHex ?? 0x38bdf8),
        av.invulnFrac > 0 ? 0.85 : 0.20 + av.shieldFrac * 0.22,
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
      // Classic Touhou concentric arcane magic circle anchored to chest hitbox (av.x, av.y):
      // gentler ambient halo during high-speed flight, crisp luminous focus frame when holding Shift!
      const circleR = avMetrics?.magicCircleRadius ?? 74;
      const cCore = avMetrics?.magicCircleCoreHex ?? 0xe0f7ff;
      const cRim = avMetrics?.magicCircleRimHex ?? 0x4ec0ff;
      const circleAlpha = av.overdriveActive
        ? (av.focusActive ? 0.56 : 0.48)
        : (av.focusActive ? 0.42 : 0.28);
      push(avVisCenterX, avVisCenterY, circleR, circleR, snap.timeSec * 0.42, SHAPE_SIGIL, cCore, cRim, circleAlpha, 1.05, 6);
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

    // 5. PRECISION SHIFT FOCUS MODE:
    // - Inner counter-rotating graze magic circle renders on `playerLayer` (BEHIND the character sprite so it NEVER covers her face/head!)
    // - ONLY the pinpoint Touhou hitbox core renders on `playerOverlayLayer` (L8, topmost above character & hostile bullets!)
    if (av.focusActive || this.alwaysShowHitbox) {
      const focusAlpha = av.focusActive ? 0.98 : 0.68;
      push(av.x, av.y, av.senseRadius, av.senseRadius, -snap.timeSec * 1.4, SHAPE_SIGIL, 0xe0f2fe, 0x38bdf8, focusAlpha * 0.44, 0.9, 6);
      pushOverlay(av.x, av.y, av.hitboxRadius * 2.2, av.hitboxRadius * 2.2, 0, SHAPE_ORB, 0xffffff, 0xff2e63, focusAlpha, 1.6, 1);
    }

    this.playerLayer.count = c;
    this.playerOverlayLayer.count = oc;
  }

  dispose(): void {
    this.disposed = true;
    this.restorePending = false;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    const gl = this.gl;
    this.releaseCoreGlResources();
    for (const entry of this.spriteTextures.values()) {
      gl.deleteTexture(entry.tex);
    }
    this.spriteTextures.clear();
    this.spriteTextureSources.clear();
    for (const entry of this.rigAtlasTextures.values()) {
      gl.deleteTexture(entry.tex);
    }
    this.rigAtlasTextures.clear();
    this.rigAtlasSources.clear();
    this.rigDefs.clear();
    this.slotMetricsOverrides.clear();
    this.spriteLoadGen.clear();
    this.rigManifest = null;
    this.rigPool.clear();
  }
}
