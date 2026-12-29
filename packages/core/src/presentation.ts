/**
 * Pure presentation & audio DTO contracts (zero domain rules).
 * Both renderer and audio adapters consume ONLY these read-only snapshots and cue streams.
 */

export const FIXED_TICK_RATE = 60;
export const FIXED_DT = 1 / FIXED_TICK_RATE;

/** Canonical vertical-first core arena dimensions (2:3 ratio). */
export const ARENA_WIDTH = 900;
export const ARENA_HEIGHT = 1350;

/** Procedural SDF shape identifiers shared by VisualCatalog and WebGL2 shaders. */
export const SHAPE_ORB = 0;
export const SHAPE_RICE = 1;
export const SHAPE_TALISMAN = 2;
export const SHAPE_STAR5 = 3;
export const SHAPE_PETAL = 4;
export const SHAPE_CRESCENT = 5;
export const SHAPE_DIAMOND = 6;
export const SHAPE_TRIANGLE = 7;
export const SHAPE_PENTAGON = 8;
export const SHAPE_HEXAGON = 9;
export const SHAPE_OCTAGON = 10;
export const SHAPE_SIGIL = 11;
export const SHAPE_RING = 12;
export const SHAPE_SQUARE = 13;
export const SHAPE_CRAFT = 14;
export const SHAPE_DART = 15;
export const SHAPE_KUNAI = 16;
export const SHAPE_ROSETTE = 17;

/** Optional textured sprite slot IDs (0 = procedural SDF fallback). */
export const SPRITE_NONE = 0;
export const SPRITE_AVATAR_A = 1;
export const SPRITE_MAJOR_A = 2;

export type RenderShapeCode =
  | typeof SHAPE_ORB
  | typeof SHAPE_RICE
  | typeof SHAPE_TALISMAN
  | typeof SHAPE_STAR5
  | typeof SHAPE_PETAL
  | typeof SHAPE_CRESCENT
  | typeof SHAPE_DIAMOND
  | typeof SHAPE_TRIANGLE
  | typeof SHAPE_PENTAGON
  | typeof SHAPE_HEXAGON
  | typeof SHAPE_OCTAGON
  | typeof SHAPE_SIGIL
  | typeof SHAPE_RING
  | typeof SHAPE_SQUARE
  | typeof SHAPE_CRAFT
  | typeof SHAPE_DART
  | typeof SHAPE_KUNAI
  | typeof SHAPE_ROSETTE;

/** Procedural beam / arc / field visual categories. */
export const BEAM_REFRACT = 1;       // Incandescent white-core rainbow-rimmed laser + diamond flare
export const BEAM_FRACTAL_ARC = 2;   // High-voltage multi-strand jagged jittering lightning
export const BEAM_COLUMN = 3;        // Wide orbital energy column
export const BEAM_AURA_CIRCLE = 4;   // Ground/field vortex or coil circle with real radius ring
export const BEAM_PULSE_RING = 5;    // Expanding shockwave / clear-pulse ring
export const BEAM_TELEGRAPH = 6;     // Thin dashed warning line / target lock
export const BEAM_RIBBON = 7;        // Curved tapered luminous trail ribbon

export type BeamRenderKind =
  | typeof BEAM_REFRACT
  | typeof BEAM_FRACTAL_ARC
  | typeof BEAM_COLUMN
  | typeof BEAM_AURA_CIRCLE
  | typeof BEAM_PULSE_RING
  | typeof BEAM_TELEGRAPH
  | typeof BEAM_RIBBON;

/** Packed instance layout for instanced SDF layers (12 floats per instance). */
export const INSTANCE_STRIDE = 12;
// [0] x, [1] y, [2] halfW, [3] halfH, [4] angle, [5] shapeCode,
// [6] coreColorU32 (as float bits or packed rgb), [7] rimColorU32,
// [8] alpha, [9] glow, [10] animPhase, [11] extraParam

export interface InstanceLayerBuffer {
  readonly capacity: number;
  readonly data: Float32Array;
  readonly spriteIds: Uint16Array;
  count: number;
}

/** Packed beam / arc / field instance layout (16 floats per beam). */
export const BEAM_STRIDE = 16;
// [0] kind, [1] x1, [2] y1, [3] x2, [4] y2, [5] width, [6] radius,
// [7] coreColor, [8] rimColor, [9] alpha, [10] progress (0..1),
// [11] seed, [12] depthTier, [13] warmupFrac, [14] jitterAmp, [15] flags

export interface BeamLayerBuffer {
  readonly capacity: number;
  readonly data: Float32Array;
  count: number;
}

export interface AvatarRenderState {
  x: number;
  y: number;
  hitboxRadius: number;
  senseRadius: number;
  focusActive: boolean;
  invulnFrac: number;
  shieldFrac: number;
  hpFrac: number;
  overdriveFrac: number;
  overdriveActive: boolean;
  ceasefireFrac: number;
  hitWarnCount: number;
  hitWarnMax: number;
  angle: number;
  tilt: number;
  spriteId: number;
}

export interface CueEvent {
  readonly kind:
    | 'vfx.flare_diamond'
    | 'vfx.spark_burst'
    | 'vfx.electric_sphere'
    | 'vfx.ring_burst'
    | 'vfx.petal_burst'
    | 'vfx.brush_spark'
    | 'vfx.clear_pulse'
    | 'vfx.float_text'
    | 'sfx.refract_beam'
    | 'sfx.fractal_arc'
    | 'sfx.shot_pulse'
    | 'sfx.slash_sweep'
    | 'sfx.burst_chime'
    | 'sfx.resonance_ping'
    | 'sfx.brush'
    | 'sfx.kill_pop'
    | 'sfx.shield_nova'
    | 'sfx.upgrade_chime'
    | 'sfx.major_warning'
    | 'sfx.overdrive_burst'
    | 'sfx.pickup_collect'
    | 'sfx.miss_burst'
    | 'sfx.extend_fanfare'
    | 'sfx.countdown_tick'
    | 'sfx.ceasefire_alert'
    | 'sfx.spell_bonus';
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: number;
  readonly intensity: number;
  readonly priority: 0 | 1 | 2;
  readonly pitchScale?: number;
  readonly label?: string;
}

export interface RenderSnapshot {
  tick: number;
  timeSec: number;
  arenaWidth: number;
  arenaHeight: number;
  paletteHue: number;
  tierLevel: number;
  majorEncounterActive: boolean;
  collectLineFrac: number;
  screenShake: number;
  edgeFlashColor: number;
  edgeFlashAlpha: number;
  readonly avatar: AvatarRenderState;
  readonly groundSigils: InstanceLayerBuffer;
  readonly units: InstanceLayerBuffer;
  readonly beams: BeamLayerBuffer;
  readonly alliedProjectiles: InstanceLayerBuffer;
  readonly hostileProjectiles: InstanceLayerBuffer;
  readonly orbitals: InstanceLayerBuffer;
  readonly pickups: InstanceLayerBuffer;
  readonly cues: CueEvent[];
}

export function createInstanceLayer(capacity: number): InstanceLayerBuffer {
  return {
    capacity,
    data: new Float32Array(capacity * INSTANCE_STRIDE),
    spriteIds: new Uint16Array(capacity),
    count: 0,
  };
}

export function createBeamLayer(capacity: number): BeamLayerBuffer {
  return {
    capacity,
    data: new Float32Array(capacity * BEAM_STRIDE),
    count: 0,
  };
}

export function createRenderSnapshot(caps: {
  sigils: number;
  units: number;
  beams: number;
  allied: number;
  hostile: number;
  orbitals: number;
  pickups?: number;
}): RenderSnapshot {
  return {
    tick: 0,
    timeSec: 0,
    arenaWidth: ARENA_WIDTH,
    arenaHeight: ARENA_HEIGHT,
    paletteHue: 0.62,
    tierLevel: 0,
    majorEncounterActive: false,
    collectLineFrac: 0.25,
    screenShake: 0,
    edgeFlashColor: 0x38bdf8,
    edgeFlashAlpha: 0,
    avatar: {
      x: ARENA_WIDTH * 0.5,
      y: ARENA_HEIGHT * 0.78,
      hitboxRadius: 4.5,
      senseRadius: 52,
      focusActive: false,
      invulnFrac: 0,
      shieldFrac: 1,
      hpFrac: 1,
      overdriveFrac: 0,
      overdriveActive: false,
      ceasefireFrac: 0,
      hitWarnCount: 0,
      hitWarnMax: 5,
      angle: -Math.PI / 2,
      tilt: 0,
      spriteId: SPRITE_AVATAR_A,
    },
    groundSigils: createInstanceLayer(caps.sigils),
    units: createInstanceLayer(caps.units),
    beams: createBeamLayer(caps.beams),
    alliedProjectiles: createInstanceLayer(caps.allied),
    hostileProjectiles: createInstanceLayer(caps.hostile),
    orbitals: createInstanceLayer(caps.orbitals),
    pickups: createInstanceLayer(caps.pickups ?? 512),
    cues: [],
  };
}
