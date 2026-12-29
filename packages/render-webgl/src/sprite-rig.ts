/**
 * Zero-dependency 2D multi-part Sprite Rig manifest parser & presentation-only runtime solver.
 *
 * Strictly complies with docs/archive/07-sprite-rig-spec.md:
 * - Arena coordinates: +X right, +Y down.
 * - Texture UV: UNPACK_FLIP_Y_WEBGL = 0, top-left (0, 0), bottom-right (1, 1).
 * - Rotation: radians, positive = clockwise.
 * - Normalized part space: attach & size are scaled by baseSize = 2 * halfH.
 * - Pure presentation state: never mutates simulation or core snapshots.
 */

export type RigRenderMode = 'atlas_rig_with_fallback' | 'atlas_only' | 'fallback_only';

export type RigReactionKey = 'focus' | 'overdrive' | 'hit' | 'shock' | 'cast' | 'phaseBreak';

export type RigReactionFlags = Partial<Record<RigReactionKey, boolean>>;

export interface RigDefaults {
  readonly gutterPx: number;
  readonly springStiffness: number;
  readonly springDamping: number;
  readonly maxSpringDtSec: number;
}

export interface RigBaseMetrics {
  readonly halfH?: number;
  readonly halfHMultiplier?: number;
  readonly hoverBobAmp?: number;
  readonly hoverFreqRad?: number;
  readonly tiltGain?: number;
  readonly swayRotAmp?: number;
  readonly swayFreqRad?: number;
  readonly normalAlpha?: number;
  readonly focusAlpha?: number;
  /** Crisp NEAREST pixel-art presentation options & separated visual-vs-waist anchors. */
  readonly pixelArt?: boolean;
  readonly visualOffsetX?: number;
  readonly visualOffsetY?: number;
  readonly breathScaleAmp?: number;
  readonly breathFreqRad?: number;
  readonly afterimageHex?: number;
  readonly afterimageAlpha?: number;
  readonly magicCircleRadius?: number;
  readonly magicCircleCoreHex?: number;
  readonly magicCircleRimHex?: number;
  /** Optional Touhou-style multi-frame sprite sheet grid (e.g. 4 cols x 2 rows: Row0=Idle, Row1=MoveLeft/Cast). */
  readonly sheetCols?: number;
  readonly sheetRows?: number;
  readonly sheetFps?: number;
  /** Ratio of padded sheet cell size to reference 80px sprite size (e.g. 96/80 = 1.2) so visual height stays constant. */
  readonly sheetPadScale?: number;
}

export interface RigIdleMotion {
  readonly freqHz: number;
  readonly phaseOffset: number;
  readonly rotAmpRad: number;
  readonly scaleXAmp: number;
  readonly scaleYAmp: number;
  readonly bobXAmp: number;
  readonly bobYAmp: number;
}

export interface RigInertiaMotion {
  readonly velXGain: number;
  readonly velYGain: number;
  readonly tiltGain: number;
  readonly springStiffness?: number;
  readonly springDamping?: number;
  readonly maxRotRad: number;
}

export interface RigReactionModifier {
  readonly rotAmpScale?: number;
  readonly freqScale?: number;
  readonly rotOffsetRad?: number;
  readonly rotImpulseRad?: number;
  readonly scaleXMul?: number;
  readonly scaleYMul?: number;
  readonly variant?: string;
}

export interface RigPartMotion {
  readonly idle: RigIdleMotion;
  readonly inertia: RigInertiaMotion;
  readonly reactions: Partial<Record<RigReactionKey, RigReactionModifier>>;
}

export type UvRectTuple = readonly [number, number, number, number];
export type Vec2Tuple = readonly [number, number];

export interface RigPartDefinition {
  readonly id: string;
  readonly label?: string;
  readonly parent: string | null;
  readonly parentIndex: number; // -1 if root, otherwise index in RigDefinition.parts
  readonly zOrder: number;
  readonly optional: boolean;
  readonly uvRect: UvRectTuple;
  readonly variants?: Readonly<Record<string, UvRectTuple>>;
  readonly size: Vec2Tuple;
  readonly pivot: Vec2Tuple;
  readonly attach: Vec2Tuple;
  readonly motion: RigPartMotion;
}

export interface RigDefinition {
  readonly slotId: number;
  readonly slotKey: string;
  readonly assetId: string;
  readonly displayName?: string;
  readonly renderMode: RigRenderMode;
  readonly fallbackTexture: string;
  readonly atlasTexture: string;
  readonly atlasSize: Vec2Tuple;
  readonly baseMetrics: RigBaseMetrics;
  /** Parts sorted in ascending zOrder (ready for draw pass). */
  readonly parts: readonly RigPartDefinition[];
  /** Indices into `parts` ordered topologically (parents strictly before children). */
  readonly solveOrder: readonly number[];
}

export interface RigManifest {
  readonly schemaVersion: 1;
  readonly project: string;
  readonly defaults: RigDefaults;
  readonly rigs: ReadonlyMap<number, RigDefinition>;
}

export interface RigSolveInput {
  readonly entityKey: string;
  readonly x: number;
  readonly y: number;
  readonly baseSize: number;
  readonly timeSec: number;
  readonly dtSec: number;
  /** Explicit tilt (rad). If omitted, auto-derived from smoothed vx: clamp(vx * 0.0004, -0.18, 0.18). */
  readonly tilt?: number;
  /** Optional hover phase offset for multi-unit desynchronization. */
  readonly phaseSeed?: number;
  readonly reactions?: RigReactionFlags;
}

export interface RigSolvedPart {
  readonly partId: string;
  readonly zOrder: number;
  worldX: number;
  worldY: number;
  width: number;
  height: number;
  pivotX: number;
  pivotY: number;
  uvX: number;
  uvY: number;
  uvW: number;
  uvH: number;
  worldRot: number;
  worldScaleX: number;
  worldScaleY: number;
}

export interface RigPartRuntimeState {
  springAngle: number;
  springVel: number;
  idlePhase: number;
}

export interface RigRuntimeState {
  readonly entityKey: string;
  slotId: number;
  initialized: boolean;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  lastSeenSec: number;
  prevReactionMask: number;
  partStates: RigPartRuntimeState[];
  solvedParts: RigSolvedPart[];
}

const TWO_PI = Math.PI * 2;
const DEFAULT_GUTTER_PX = 16;
const DEFAULT_SPRING_STIFFNESS = 110.0;
const DEFAULT_SPRING_DAMPING = 14.0;
const DEFAULT_MAX_SPRING_DT_SEC = 0.05;
const VELOCITY_SMOOTH_RATE = 14.0;
const MAX_TRACKED_SPEED = 1800.0;

/** Deterministic reaction priority order (later active entries override `variant`). */
const REACTION_KEYS: readonly RigReactionKey[] = [
  'focus',
  'overdrive',
  'cast',
  'phaseBreak',
  'shock',
  'hit',
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finiteNum(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function optionalFiniteNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function parseVec2(v: unknown, fallback: Vec2Tuple): Vec2Tuple {
  if (!Array.isArray(v) || v.length < 2) return fallback;
  const a = v[0];
  const b = v[1];
  if (typeof a !== 'number' || !Number.isFinite(a) || typeof b !== 'number' || !Number.isFinite(b)) {
    return fallback;
  }
  return [a, b];
}

function parseUvRect(v: unknown): UvRectTuple | null {
  if (!Array.isArray(v) || v.length < 4) return null;
  const u0 = v[0];
  const v0 = v[1];
  const uW = v[2];
  const vH = v[3];
  if (
    typeof u0 !== 'number' || !Number.isFinite(u0) ||
    typeof v0 !== 'number' || !Number.isFinite(v0) ||
    typeof uW !== 'number' || !Number.isFinite(uW) ||
    typeof vH !== 'number' || !Number.isFinite(vH)
  ) {
    return null;
  }
  return [u0, v0, uW, vH];
}

function deriveUvFromAtlasPx(atlasPx: unknown, atlasSize: Vec2Tuple): UvRectTuple | null {
  const px = parseUvRect(atlasPx);
  if (!px || atlasSize[0] <= 0 || atlasSize[1] <= 0) return null;
  return [px[0] / atlasSize[0], px[1] / atlasSize[1], px[2] / atlasSize[0], px[3] / atlasSize[1]];
}

function parseRenderMode(v: unknown): RigRenderMode {
  if (v === 'atlas_only' || v === 'fallback_only' || v === 'atlas_rig_with_fallback') {
    return v;
  }
  return 'atlas_rig_with_fallback';
}

function parseReactions(raw: unknown): Partial<Record<RigReactionKey, RigReactionModifier>> {
  const out: Partial<Record<RigReactionKey, RigReactionModifier>> = {};
  if (!isRecord(raw)) return out;
  for (const key of REACTION_KEYS) {
    const entry = raw[key];
    if (!isRecord(entry)) continue;
    const mod: RigReactionModifier = {
      rotAmpScale: optionalFiniteNum(entry.rotAmpScale),
      freqScale: optionalFiniteNum(entry.freqScale),
      rotOffsetRad: optionalFiniteNum(entry.rotOffsetRad),
      rotImpulseRad: optionalFiniteNum(entry.rotImpulseRad),
      scaleXMul: optionalFiniteNum(entry.scaleXMul),
      scaleYMul: optionalFiniteNum(entry.scaleYMul),
      variant: typeof entry.variant === 'string' ? entry.variant : undefined,
    };
    out[key] = mod;
  }
  return out;
}

function computeTopologicalSolveOrder(parts: readonly RigPartDefinition[]): number[] {
  const count = parts.length;
  const visited = new Uint8Array(count); // 0 = unvisited, 1 = visiting, 2 = done
  const order: number[] = [];

  const visit = (idx: number): void => {
    const state = visited[idx]!;
    if (state === 2) return;
    if (state === 1) return; // break cycle safely
    visited[idx] = 1;
    const parentIdx = parts[idx]!.parentIndex;
    if (parentIdx >= 0 && parentIdx < count) {
      visit(parentIdx);
    }
    visited[idx] = 2;
    order.push(idx);
  };

  for (let i = 0; i < count; i++) {
    visit(i);
  }
  return order;
}

/**
 * Parses and validates a `rig-manifest.json` payload (schemaVersion: 1).
 * Returns `null` if the payload is malformed or unsupported so callers can gracefully fall back.
 */
export function parseRigManifest(raw: unknown): RigManifest | null {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !isRecord(raw.rigs)) {
    return null;
  }

  const rawDefaults = isRecord(raw.defaults) ? raw.defaults : {};
  const defaults: RigDefaults = {
    gutterPx: Math.max(0, finiteNum(rawDefaults.gutterPx, DEFAULT_GUTTER_PX)),
    springStiffness: Math.max(1, finiteNum(rawDefaults.springStiffness, DEFAULT_SPRING_STIFFNESS)),
    springDamping: Math.max(0.1, finiteNum(rawDefaults.springDamping, DEFAULT_SPRING_DAMPING)),
    maxSpringDtSec: clamp(finiteNum(rawDefaults.maxSpringDtSec, DEFAULT_MAX_SPRING_DT_SEC), 0.005, 0.1),
  };

  const rigs = new Map<number, RigDefinition>();

  for (const [key, entry] of Object.entries(raw.rigs)) {
    if (!isRecord(entry)) continue;
    const slotId = typeof entry.slotId === 'number' && Number.isInteger(entry.slotId)
      ? entry.slotId
      : Number.parseInt(key, 10);
    if (!Number.isInteger(slotId) || slotId <= 0) continue;

    const atlasSize = parseVec2(entry.atlasSize, [1024, 1024]);
    const rawParts = Array.isArray(entry.parts) ? entry.parts : [];
    const parsedParts: Array<Omit<RigPartDefinition, 'parentIndex'> & { origIdx: number }> = [];

    for (let i = 0; i < rawParts.length; i++) {
      const rp = rawParts[i];
      if (!isRecord(rp) || typeof rp.id !== 'string' || rp.id.length === 0) continue;

      const uvRect = parseUvRect(rp.uvRect) ?? deriveUvFromAtlasPx(rp.atlasPx, atlasSize);
      if (!uvRect) continue;

      let variants: Record<string, UvRectTuple> | undefined;
      if (isRecord(rp.variants)) {
        const vMap: Record<string, UvRectTuple> = {};
        let vCount = 0;
        for (const [vk, vv] of Object.entries(rp.variants)) {
          const rect = parseUvRect(vv);
          if (rect) {
            vMap[vk] = rect;
            vCount++;
          }
        }
        if (vCount > 0) variants = vMap;
      }

      const rawMotion = isRecord(rp.motion) ? rp.motion : {};
      const rawIdle = isRecord(rawMotion.idle) ? rawMotion.idle : {};
      const rawInertia = isRecord(rawMotion.inertia) ? rawMotion.inertia : {};

      parsedParts.push({
        origIdx: i,
        id: rp.id,
        label: typeof rp.label === 'string' ? rp.label : undefined,
        parent: typeof rp.parent === 'string' && rp.parent.length > 0 ? rp.parent : null,
        zOrder: finiteNum(rp.zOrder, 0),
        optional: Boolean(rp.optional),
        uvRect,
        variants,
        size: parseVec2(rp.size, [1, 1]),
        pivot: parseVec2(rp.pivot, [0.5, 0.5]),
        attach: parseVec2(rp.attach, [0, 0]),
        motion: {
          idle: {
            freqHz: finiteNum(rawIdle.freqHz, 0),
            phaseOffset: finiteNum(rawIdle.phaseOffset, 0),
            rotAmpRad: finiteNum(rawIdle.rotAmpRad, 0),
            scaleXAmp: finiteNum(rawIdle.scaleXAmp, 0),
            scaleYAmp: finiteNum(rawIdle.scaleYAmp, 0),
            bobXAmp: finiteNum(rawIdle.bobXAmp, 0),
            bobYAmp: finiteNum(rawIdle.bobYAmp, 0),
          },
          inertia: {
            velXGain: finiteNum(rawInertia.velXGain, 0),
            velYGain: finiteNum(rawInertia.velYGain, 0),
            tiltGain: finiteNum(rawInertia.tiltGain, 0),
            springStiffness: optionalFiniteNum(rawInertia.springStiffness),
            springDamping: optionalFiniteNum(rawInertia.springDamping),
            maxRotRad: Math.max(0, finiteNum(rawInertia.maxRotRad, 0)),
          },
          reactions: parseReactions(rawMotion.reactions),
        },
      });
    }

    if (parsedParts.length === 0) continue;

    // Sort stably by ascending zOrder for drawing
    parsedParts.sort((a, b) => (a.zOrder !== b.zOrder ? a.zOrder - b.zOrder : a.origIdx - b.origIdx));

    // Resolve parent indices after zOrder sorting
    const idToIndex = new Map<string, number>();
    for (let i = 0; i < parsedParts.length; i++) {
      idToIndex.set(parsedParts[i]!.id, i);
    }

    const parts: RigPartDefinition[] = parsedParts.map((p) => {
      const parentIndex = p.parent !== null ? (idToIndex.get(p.parent) ?? -1) : -1;
      return {
        id: p.id,
        label: p.label,
        parent: p.parent,
        parentIndex,
        zOrder: p.zOrder,
        optional: p.optional,
        uvRect: p.uvRect,
        variants: p.variants,
        size: p.size,
        pivot: p.pivot,
        attach: p.attach,
        motion: p.motion,
      };
    });

    const solveOrder = computeTopologicalSolveOrder(parts);
    const rawMetrics = isRecord(entry.baseMetrics) ? entry.baseMetrics : {};
    const baseMetrics: RigBaseMetrics = {
      halfH: optionalFiniteNum(rawMetrics.halfH),
      halfHMultiplier: optionalFiniteNum(rawMetrics.halfHMultiplier),
      hoverBobAmp: optionalFiniteNum(rawMetrics.hoverBobAmp),
      hoverFreqRad: optionalFiniteNum(rawMetrics.hoverFreqRad),
      tiltGain: optionalFiniteNum(rawMetrics.tiltGain),
      swayRotAmp: optionalFiniteNum(rawMetrics.swayRotAmp),
      swayFreqRad: optionalFiniteNum(rawMetrics.swayFreqRad),
      normalAlpha: optionalFiniteNum(rawMetrics.normalAlpha),
      focusAlpha: optionalFiniteNum(rawMetrics.focusAlpha),
      pixelArt: typeof rawMetrics.pixelArt === 'boolean' ? rawMetrics.pixelArt : undefined,
      visualOffsetX: optionalFiniteNum(rawMetrics.visualOffsetX),
      visualOffsetY: optionalFiniteNum(rawMetrics.visualOffsetY),
      breathScaleAmp: optionalFiniteNum(rawMetrics.breathScaleAmp),
      breathFreqRad: optionalFiniteNum(rawMetrics.breathFreqRad),
      afterimageHex: optionalFiniteNum(rawMetrics.afterimageHex),
      afterimageAlpha: optionalFiniteNum(rawMetrics.afterimageAlpha),
      magicCircleRadius: optionalFiniteNum(rawMetrics.magicCircleRadius),
      magicCircleCoreHex: optionalFiniteNum(rawMetrics.magicCircleCoreHex),
      magicCircleRimHex: optionalFiniteNum(rawMetrics.magicCircleRimHex),
    };

    rigs.set(slotId, {
      slotId,
      slotKey: typeof entry.slotKey === 'string' ? entry.slotKey : `SLOT_${slotId}`,
      assetId: typeof entry.assetId === 'string' ? entry.assetId : `rig_${slotId}`,
      displayName: typeof entry.displayName === 'string' ? entry.displayName : undefined,
      renderMode: parseRenderMode(entry.renderMode),
      fallbackTexture: typeof entry.fallbackTexture === 'string' ? entry.fallbackTexture : '',
      atlasTexture: typeof entry.atlasTexture === 'string' ? entry.atlasTexture : '',
      atlasSize,
      baseMetrics,
      parts,
      solveOrder,
    });
  }

  return {
    schemaVersion: 1,
    project: typeof raw.project === 'string' ? raw.project : 'prism-danmaku',
    defaults,
    rigs,
  };
}

function encodeReactionMask(flags?: RigReactionFlags): number {
  if (!flags) return 0;
  let mask = 0;
  for (let i = 0; i < REACTION_KEYS.length; i++) {
    if (flags[REACTION_KEYS[i]!]) {
      mask |= 1 << i;
    }
  }
  return mask;
}

/**
 * Pure presentation-layer runtime pool that tracks per-entity damped spring states,
 * low-pass filtered position-difference velocity, and 2-level forward kinematics.
 *
 * Entities not updated for more than `maxIdleSec` (default 1.0s) are automatically reclaimed.
 */
export class RigRuntimePool {
  private readonly states = new Map<string, RigRuntimeState>();
  private defaults: RigDefaults;

  constructor(defaults?: Partial<RigDefaults>) {
    this.defaults = {
      gutterPx: defaults?.gutterPx ?? DEFAULT_GUTTER_PX,
      springStiffness: defaults?.springStiffness ?? DEFAULT_SPRING_STIFFNESS,
      springDamping: defaults?.springDamping ?? DEFAULT_SPRING_DAMPING,
      maxSpringDtSec: defaults?.maxSpringDtSec ?? DEFAULT_MAX_SPRING_DT_SEC,
    };
  }

  setDefaults(defaults: RigDefaults): void {
    this.defaults = defaults;
  }

  get size(): number {
    return this.states.size;
  }

  getState(entityKey: string): RigRuntimeState | undefined {
    return this.states.get(entityKey);
  }

  /** Returns the most recently solved parts (in ascending zOrder) for an entity without stepping physics. */
  getCachedPose(entityKey: string): readonly RigSolvedPart[] | null {
    const state = this.states.get(entityKey);
    if (!state || !state.initialized || state.solvedParts.length === 0) return null;
    return state.solvedParts;
  }

  clear(): void {
    this.states.clear();
  }

  /** Reclaims entities that have not been seen for longer than `maxIdleSec` (default 1.0s). */
  prune(nowTimeSec: number, maxIdleSec = 1.0): number {
    let removed = 0;
    for (const [key, state] of this.states) {
      if (nowTimeSec - state.lastSeenSec > maxIdleSec || nowTimeSec < state.lastSeenSec - 1e-4) {
        this.states.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /**
   * Advances spring/velocity state for `input.entityKey` and solves world-space transforms
   * for all parts in `rig`. Returned array is reused in-place (zero hot-path GC) and ordered
   * by ascending `zOrder`.
   */
  solve(rig: RigDefinition, input: RigSolveInput): readonly RigSolvedPart[] {
    const partCount = rig.parts.length;
    let state = this.states.get(input.entityKey);

    if (!state || state.slotId !== rig.slotId || state.partStates.length !== partCount) {
      const partStates: RigPartRuntimeState[] = new Array<RigPartRuntimeState>(partCount);
      const solvedParts: RigSolvedPart[] = new Array<RigSolvedPart>(partCount);
      for (let i = 0; i < partCount; i++) {
        const part = rig.parts[i]!;
        partStates[i] = {
          springAngle: 0,
          springVel: 0,
          idlePhase: TWO_PI * part.motion.idle.freqHz * input.timeSec + part.motion.idle.phaseOffset,
        };
        solvedParts[i] = {
          partId: part.id,
          zOrder: part.zOrder,
          worldX: input.x,
          worldY: input.y,
          width: part.size[0] * input.baseSize,
          height: part.size[1] * input.baseSize,
          pivotX: part.pivot[0],
          pivotY: part.pivot[1],
          uvX: part.uvRect[0],
          uvY: part.uvRect[1],
          uvW: part.uvRect[2],
          uvH: part.uvRect[3],
          worldRot: 0,
          worldScaleX: 1,
          worldScaleY: 1,
        };
      }
      state = {
        entityKey: input.entityKey,
        slotId: rig.slotId,
        initialized: false,
        prevX: input.x,
        prevY: input.y,
        vx: 0,
        vy: 0,
        lastSeenSec: input.timeSec,
        prevReactionMask: 0,
        partStates,
        solvedParts,
      };
      this.states.set(input.entityKey, state);
    }

    const dt = clamp(Number.isFinite(input.dtSec) ? input.dtSec : 0, 0, this.defaults.maxSpringDtSec);

    // 1. Velocity estimation via frame-to-frame position difference + frame-rate-independent LPF
    if (!state.initialized) {
      state.prevX = input.x;
      state.prevY = input.y;
      state.vx = 0;
      state.vy = 0;
      state.initialized = true;
    } else if (dt > 1e-6) {
      const rawVx = clamp((input.x - state.prevX) / dt, -MAX_TRACKED_SPEED, MAX_TRACKED_SPEED);
      const rawVy = clamp((input.y - state.prevY) / dt, -MAX_TRACKED_SPEED, MAX_TRACKED_SPEED);
      const lpfAlpha = 1 - Math.exp(-dt * VELOCITY_SMOOTH_RATE);
      state.vx += (rawVx - state.vx) * lpfAlpha;
      state.vy += (rawVy - state.vy) * lpfAlpha;
      state.prevX = input.x;
      state.prevY = input.y;
    }

    state.lastSeenSec = input.timeSec;

    // 2. Reaction flags & rising-edge detection for one-shot angular impulses
    const curMask = encodeReactionMask(input.reactions);
    const risingMask = curMask & ~state.prevReactionMask;
    state.prevReactionMask = curMask;

    const effectiveTilt = input.tilt !== undefined
      ? input.tilt
      : clamp(state.vx * 0.0004, -0.18, 0.18);

    const hoverAmp = rig.baseMetrics.hoverBobAmp ?? 0;
    const hoverFreq = rig.baseMetrics.hoverFreqRad ?? 0;
    const phaseSeed = input.phaseSeed ?? 0;
    const hoverBobY = hoverAmp !== 0 ? Math.sin(input.timeSec * hoverFreq + phaseSeed) * hoverAmp : 0;

    // Substep springs when dt > 25ms for unconditional numerical smoothness at low FPS
    const springSubsteps = dt > 0.025 ? 2 : 1;
    const subDt = dt / springSubsteps;

    // 3. Solve parts in topological order (roots strictly before children)
    const solveOrder = rig.solveOrder;
    for (let s = 0; s < solveOrder.length; s++) {
      const idx = solveOrder[s]!;
      const part = rig.parts[idx]!;
      const ps = state.partStates[idx]!;
      const out = state.solvedParts[idx]!;
      const idle = part.motion.idle;
      const inertia = part.motion.inertia;

      // Aggregate active reaction modifiers
      let ampScale = 1.0;
      let freqScale = 1.0;
      let rotOffset = 0.0;
      let scaleXMul = 1.0;
      let scaleYMul = 1.0;
      let activeVariant: string | undefined;

      if (curMask !== 0) {
        const partReactions = part.motion.reactions;
        for (let r = 0; r < REACTION_KEYS.length; r++) {
          const bit = 1 << r;
          if ((curMask & bit) === 0) continue;
          const mod = partReactions[REACTION_KEYS[r]!];
          if (!mod) continue;
          if (mod.rotAmpScale !== undefined) ampScale *= mod.rotAmpScale;
          if (mod.freqScale !== undefined) freqScale *= mod.freqScale;
          if (mod.rotOffsetRad !== undefined) rotOffset += mod.rotOffsetRad;
          if (mod.scaleXMul !== undefined) scaleXMul *= mod.scaleXMul;
          if (mod.scaleYMul !== undefined) scaleYMul *= mod.scaleYMul;
          if (mod.variant !== undefined) activeVariant = mod.variant;
          if ((risingMask & bit) !== 0 && mod.rotImpulseRad !== undefined) {
            ps.springVel += mod.rotImpulseRad;
          }
        }
      }

      // 3a. Target inertia angle & semi-implicit Euler damped spring
      const maxRot = inertia.maxRotRad;
      if (maxRot > 0) {
        const targetAngle = clamp(
          state.vx * inertia.velXGain + state.vy * inertia.velYGain + effectiveTilt * inertia.tiltGain + rotOffset,
          -maxRot,
          maxRot,
        );
        if (dt > 1e-6) {
          const k = inertia.springStiffness ?? this.defaults.springStiffness;
          const c = inertia.springDamping ?? this.defaults.springDamping;
          for (let step = 0; step < springSubsteps; step++) {
            const acc = k * (targetAngle - ps.springAngle) - c * ps.springVel;
            ps.springVel += acc * subDt;
            ps.springAngle += ps.springVel * subDt;
          }
          if (!Number.isFinite(ps.springAngle) || !Number.isFinite(ps.springVel)) {
            ps.springAngle = 0;
            ps.springVel = 0;
          } else {
            const hardLimit = maxRot * 1.6;
            if (ps.springAngle > hardLimit) {
              ps.springAngle = hardLimit;
              if (ps.springVel > 0) ps.springVel = 0;
            } else if (ps.springAngle < -hardLimit) {
              ps.springAngle = -hardLimit;
              if (ps.springVel < 0) ps.springVel = 0;
            }
          }
        }
      } else {
        ps.springAngle = 0;
        ps.springVel = 0;
      }

      // 3b. Periodic breathing / sway phase (continuous integration avoids snaps when freqScale shifts)
      if (dt > 1e-6 && idle.freqHz !== 0) {
        ps.idlePhase += TWO_PI * idle.freqHz * freqScale * dt;
        // Keep phase bounded for long-running sessions to preserve float precision
        if (ps.idlePhase > 1e5 || ps.idlePhase < -1e5) {
          ps.idlePhase %= TWO_PI;
        }
      }
      const sinPhi = Math.sin(ps.idlePhase);
      const localRot = ps.springAngle + idle.rotAmpRad * ampScale * sinPhi;
      const localSx = (1 + idle.scaleXAmp * sinPhi) * scaleXMul;
      const localSy = (1 + idle.scaleYAmp * sinPhi) * scaleYMul;
      const localBobX = idle.bobXAmp * sinPhi;
      const localBobY = idle.bobYAmp * sinPhi;

      // 3c. Forward Kinematics (root or child attached to parent world pivot)
      let worldX: number;
      let worldY: number;
      let worldRot: number;
      let worldSx: number;
      let worldSy: number;

      if (part.parentIndex >= 0) {
        const parentOut = state.solvedParts[part.parentIndex]!;
        const ax = (part.attach[0] + localBobX) * input.baseSize * parentOut.worldScaleX;
        const ay = (part.attach[1] + localBobY) * input.baseSize * parentOut.worldScaleY;
        const c = Math.cos(parentOut.worldRot);
        const sn = Math.sin(parentOut.worldRot);
        worldX = parentOut.worldX + ax * c - ay * sn;
        worldY = parentOut.worldY + ax * sn + ay * c;
        worldRot = parentOut.worldRot + localRot;
        worldSx = parentOut.worldScaleX * localSx;
        worldSy = parentOut.worldScaleY * localSy;
      } else {
        worldX = input.x + (part.attach[0] + localBobX) * input.baseSize;
        worldY = input.y + hoverBobY + (part.attach[1] + localBobY) * input.baseSize;
        worldRot = localRot;
        worldSx = localSx;
        worldSy = localSy;
      }

      // 3d. Select UV rect (variant override if active and defined)
      const uvRect = (activeVariant !== undefined && part.variants?.[activeVariant])
        ? part.variants[activeVariant]!
        : (part.variants?.idle ?? part.uvRect);

      out.worldX = worldX;
      out.worldY = worldY;
      out.width = part.size[0] * input.baseSize * worldSx;
      out.height = part.size[1] * input.baseSize * worldSy;
      out.pivotX = part.pivot[0];
      out.pivotY = part.pivot[1];
      out.uvX = uvRect[0];
      out.uvY = uvRect[1];
      out.uvW = uvRect[2];
      out.uvH = uvRect[3];
      out.worldRot = worldRot;
      out.worldScaleX = worldSx;
      out.worldScaleY = worldSy;
    }

    return state.solvedParts;
  }
}
