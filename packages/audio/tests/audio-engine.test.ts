import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CueEvent } from '@danmaku/core';
import { ArcadeAudioEngine } from '../src/audio-engine';

class FakeAudioParam {
  value = 0;
  readonly targetCalls: Array<{ value: number; time: number; tc: number }> = [];
  setValueAtTime(value: number, _time: number): void {
    this.value = value;
  }
  linearRampToValueAtTime(value: number, _time: number): void {
    this.value = value;
  }
  exponentialRampToValueAtTime(value: number, _time: number): void {
    this.value = value;
  }
  setTargetAtTime(value: number, time: number, tc: number): void {
    this.value = value;
    this.targetCalls.push({ value, time, tc });
  }
}

class FakeNode {
  connect(_dest: unknown): void {}
}

class FakeGainNode extends FakeNode {
  readonly gain = new FakeAudioParam();
}

class FakeBiquadFilterNode extends FakeNode {
  type = 'lowpass';
  readonly frequency = new FakeAudioParam();
  readonly Q = new FakeAudioParam();
}

class FakeDynamicsCompressorNode extends FakeNode {
  readonly threshold = new FakeAudioParam();
  readonly knee = new FakeAudioParam();
  readonly ratio = new FakeAudioParam();
  readonly attack = new FakeAudioParam();
  readonly release = new FakeAudioParam();
}

class FakeOscillatorNode extends FakeNode {
  type = 'sine';
  readonly frequency = new FakeAudioParam();
  started = false;
  stopped = false;
  start(_when?: number): void {
    this.started = true;
  }
  stop(_when?: number): void {
    this.stopped = true;
  }
}

class FakeBufferSourceNode extends FakeNode {
  buffer: unknown = null;
  started = false;
  stopped = false;
  start(_when?: number): void {
    this.started = true;
  }
  stop(_when?: number): void {
    this.stopped = true;
  }
}

class FakeAudioContext {
  state: 'suspended' | 'running' | 'closed' = 'running';
  currentTime = 1.0;
  sampleRate = 128;
  readonly destination = new FakeNode();
  readonly oscillators: FakeOscillatorNode[] = [];
  readonly bufferSources: FakeBufferSourceNode[] = [];
  readonly gains: FakeGainNode[] = [];
  readonly filters: FakeBiquadFilterNode[] = [];
  suspendCalls = 0;
  resumeCalls = 0;
  closeCalls = 0;

  createDynamicsCompressor(): FakeDynamicsCompressorNode {
    return new FakeDynamicsCompressorNode();
  }
  createGain(): FakeGainNode {
    const g = new FakeGainNode();
    this.gains.push(g);
    return g;
  }
  createBiquadFilter(): FakeBiquadFilterNode {
    const f = new FakeBiquadFilterNode();
    this.filters.push(f);
    return f;
  }
  createBuffer(_channels: number, length: number, _sr: number): { getChannelData: () => Float32Array } {
    const arr = new Float32Array(length);
    return { getChannelData: () => arr };
  }
  createOscillator(): FakeOscillatorNode {
    const o = new FakeOscillatorNode();
    this.oscillators.push(o);
    return o;
  }
  createBufferSource(): FakeBufferSourceNode {
    const s = new FakeBufferSourceNode();
    this.bufferSources.push(s);
    return s;
  }
  suspend(): Promise<void> {
    this.suspendCalls++;
    this.state = 'suspended';
    return Promise.resolve();
  }
  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closeCalls++;
    this.state = 'closed';
    return Promise.resolve();
  }
}

function makeCue(kind: CueEvent['kind'], intensity = 1.0, pitchScale?: number): CueEvent {
  return {
    kind,
    x: 450,
    y: 600,
    radius: 0,
    color: 0x38bdf8,
    intensity,
    priority: 1,
    ...(pitchScale !== undefined ? { pitchScale } : {}),
  };
}

describe('ArcadeAudioEngine', () => {
  let fakeCtx: FakeAudioContext;
  let intervalCalls: Array<{ fn: () => void; ms: number; id: number }> = [];
  let clearedIntervals: number[] = [];
  let timeoutCallbacks: Array<{ fn: () => void; ms: number }> = [];
  let visibilityListeners: Array<() => void> = [];
  let hiddenFlag = false;
  let nowMs = 1000;

  beforeEach(() => {
    fakeCtx = new FakeAudioContext();
    intervalCalls = [];
    clearedIntervals = [];
    timeoutCallbacks = [];
    visibilityListeners = [];
    hiddenFlag = false;
    nowMs = 1000;

    let nextIntervalId = 1;
    const fakeWindow = {
      AudioContext: function () {
        return fakeCtx;
      },
      setInterval: (fn: () => void, ms: number) => {
        const id = nextIntervalId++;
        intervalCalls.push({ fn, ms, id });
        return id;
      },
      clearInterval: (id: number) => {
        clearedIntervals.push(id);
      },
      setTimeout: (fn: () => void, ms: number) => {
        timeoutCallbacks.push({ fn, ms });
        return timeoutCallbacks.length;
      },
    };

    const fakeDocument = {
      get hidden() {
        return hiddenFlag;
      },
      addEventListener: (event: string, fn: () => void) => {
        if (event === 'visibilitychange') visibilityListeners.push(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        if (event === 'visibilitychange') {
          visibilityListeners = visibilityListeners.filter((l) => l !== fn);
        }
      },
    };

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', fakeDocument);
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('unlocks AudioContext, builds audio graph, starts 144 BPM BGM loop, and disposes cleanly', () => {
    const engine = new ArcadeAudioEngine();
    engine.unlock();

    expect(fakeCtx.gains.length).toBe(3); // masterGain, sfxGain, bgmGain
    expect(fakeCtx.filters.length).toBe(1); // bgmFilter
    expect(intervalCalls.length).toBe(1);
    expect(intervalCalls[0]!.ms).toBeCloseTo((60 / 144 / 4) * 1000, 3);
    expect(visibilityListeners.length).toBe(1);

    // Trigger one sequencer step and verify BGM voices fire
    intervalCalls[0]!.fn();
    expect(fakeCtx.oscillators.length).toBeGreaterThan(0);

    engine.dispose();
    expect(clearedIntervals).toContain(intervalCalls[0]!.id);
    expect(visibilityListeners.length).toBe(0);
    expect(fakeCtx.closeCalls).toBe(1);
  });

  it('handles mute, volume clamping, and state dirty-checking without redundant interval restarts', () => {
    const engine = new ArcadeAudioEngine();
    engine.unlock();

    engine.setMuted(true);
    expect(engine.isMuted()).toBe(true);
    expect(fakeCtx.gains[0]!.gain.value).toBe(0);

    engine.setMuted(false);
    expect(engine.isMuted()).toBe(false);
    expect(fakeCtx.gains[0]!.gain.value).toBeCloseTo(0.85, 3);

    engine.setVolumes(1.8, -0.5);
    expect(fakeCtx.gains[2]!.gain.value).toBe(1);
    expect(fakeCtx.gains[1]!.gain.value).toBe(0);

    // Initial setState sets baseline (bossActive=false -> restarts once because stateInitialized was false)
    engine.setState(false, false, 0);
    const afterInitCount = intervalCalls.length;

    // Identical state calls must NOT restart BGM interval or spam filter updates
    const filterCallsBefore = fakeCtx.filters[0]!.frequency.targetCalls.length;
    engine.setState(false, false, 0);
    engine.setState(false, false, 2);
    expect(intervalCalls.length).toBe(afterInitCount);
    expect(fakeCtx.filters[0]!.frequency.targetCalls.length).toBe(filterCallsBefore);

    // Pausing lowers lowpass filter frequency to 680Hz; switching to boss mode bumps BPM to 164
    engine.setState(true, true, 3);
    expect(fakeCtx.filters[0]!.frequency.value).toBe(680);
    expect(intervalCalls.length).toBe(afterInitCount + 1);
    expect(intervalCalls[intervalCalls.length - 1]!.ms).toBeCloseTo((60 / 164 / 4) * 1000, 3);

    // Tier 3 unpaused step produces extra shimmer/bell/hi-hat voices
    engine.setState(false, true, 3);
    const oscBefore = fakeCtx.oscillators.length;
    intervalCalls[intervalCalls.length - 1]!.fn();
    expect(fakeCtx.oscillators.length - oscBefore).toBeGreaterThanOrEqual(4);

    // Phase 4C Extra Stage 7 BGM switches to 168 BPM (stage) and 178 BPM (Extra Boss)
    engine.setState(false, false, 3, true);
    expect(intervalCalls[intervalCalls.length - 1]!.ms).toBeCloseTo((60 / 168 / 4) * 1000, 3);
    engine.setState(false, true, 3, true);
    expect(intervalCalls[intervalCalls.length - 1]!.ms).toBeCloseTo((60 / 178 / 4) * 1000, 3);
    const extraOscBefore = fakeCtx.oscillators.length;
    intervalCalls[intervalCalls.length - 1]!.fn(); // step 1 (odd: lead + bass + extraArp = 3)
    intervalCalls[intervalCalls.length - 1]!.fn(); // step 2 (even: lead + bass + extraArp + octave bell = 4+)
    expect(fakeCtx.oscillators.length - extraOscBefore).toBeGreaterThanOrEqual(7);
    engine.dispose();
  });

  it('plays all SFX cue kinds, enforces cooldown throttling, and respects the 16-voice polyphony cap', () => {
    const engine = new ArcadeAudioEngine();
    engine.unlock();

    // Non-sfx cues must be ignored
    engine.ingestCues([makeCue('vfx.spark_burst'), makeCue('vfx.float_text')]);
    expect(fakeCtx.oscillators.length).toBe(0);

    const allSfx: CueEvent['kind'][] = [
      'sfx.refract_beam',
      'sfx.fractal_arc',
      'sfx.shot_pulse',
      'sfx.slash_sweep',
      'sfx.burst_chime',
      'sfx.resonance_ping',
      'sfx.brush',
      'sfx.kill_pop',
      'sfx.shield_nova',
      'sfx.upgrade_chime',
      'sfx.major_warning',
      'sfx.overdrive_burst',
      'sfx.pickup_collect',
      'sfx.miss_burst',
      'sfx.extend_fanfare',
      'sfx.countdown_tick',
      'sfx.ceasefire_alert',
      'sfx.spell_bonus',
    ];

    for (const kind of allSfx) {
      nowMs += 1000;
      for (const t of timeoutCallbacks) t.fn();
      timeoutCallbacks = [];
      const beforeOsc = fakeCtx.oscillators.length;
      engine.ingestCues([makeCue(kind, 1.0, 1.1)]);
      expect(fakeCtx.oscillators.length, `expected oscillator for ${kind}`).toBeGreaterThan(beforeOsc);
    }

    // Cooldown throttling: immediate repeat of sfx.shot_pulse within 75ms must be suppressed
    for (const t of timeoutCallbacks) t.fn();
    timeoutCallbacks = [];
    const beforeThrottle = fakeCtx.oscillators.length;
    nowMs += 1000;
    engine.ingestCues([makeCue('sfx.shot_pulse')]);
    const afterFirst = fakeCtx.oscillators.length;
    expect(afterFirst).toBe(beforeThrottle + 1);
    nowMs += 20;
    engine.ingestCues([makeCue('sfx.shot_pulse')]);
    expect(fakeCtx.oscillators.length).toBe(afterFirst);

    // Global 16-voice cap on voice-reserved SFX (e.g. sfx.pickup_collect)
    // Release any prior queued voice timeouts first
    for (const t of timeoutCallbacks) t.fn();
    timeoutCallbacks = [];

    let playedCount = 0;
    for (let i = 0; i < 24; i++) {
      nowMs += 100; // exceed 38ms per-SFX cooldown
      const before = fakeCtx.oscillators.length;
      engine.ingestCues([makeCue('sfx.pickup_collect')]);
      if (fakeCtx.oscillators.length > before) playedCount++;
    }
    expect(playedCount).toBe(16);

    // Once a voice timeout completes, a new voice can play again
    timeoutCallbacks[0]!.fn();
    nowMs += 100;
    const beforeAfterRelease = fakeCtx.oscillators.length;
    engine.ingestCues([makeCue('sfx.pickup_collect')]);
    expect(fakeCtx.oscillators.length).toBe(beforeAfterRelease + 1);

    // Muted engine skips SFX completely
    engine.setMuted(true);
    nowMs += 1000;
    const beforeMuted = fakeCtx.oscillators.length;
    engine.ingestCues([makeCue('sfx.kill_pop')]);
    expect(fakeCtx.oscillators.length).toBe(beforeMuted);

    engine.dispose();
  });

  it('suspends AudioContext when tab becomes hidden and resumes when visible again', () => {
    const engine = new ArcadeAudioEngine();
    engine.unlock();

    hiddenFlag = true;
    visibilityListeners[0]!();
    expect(fakeCtx.suspendCalls).toBe(1);
    expect(fakeCtx.state).toBe('suspended');

    hiddenFlag = false;
    visibilityListeners[0]!();
    expect(fakeCtx.resumeCalls).toBe(1);
    expect(fakeCtx.state).toBe('running');

    engine.dispose();
  });

  it('[P2-05] enforces the 16-node polyphony cap on actual multi-oscillator SFX source nodes and clears on dispose', () => {
    const engine = new ArcadeAudioEngine();
    engine.unlock();

    // overdrive_burst creates 5 oscillators; 3 bursts reserve 15/16 nodes, 4th burst (needing 5) is blocked!
    const oscStart = fakeCtx.oscillators.length;
    for (let i = 0; i < 4; i++) {
      nowMs += 1000;
      engine.ingestCues([makeCue('sfx.overdrive_burst')]);
    }
    expect(fakeCtx.oscillators.length - oscStart).toBe(15);
    expect(engine.getActiveSfxVoices()).toBe(15);

    // Exactly 1 single-node SFX still fits (16/16), and a subsequent one is rejected
    nowMs += 1000;
    engine.ingestCues([makeCue('sfx.pickup_collect')]);
    expect(fakeCtx.oscillators.length - oscStart).toBe(16);
    expect(engine.getActiveSfxVoices()).toBe(16);

    nowMs += 1000;
    engine.ingestCues([makeCue('sfx.pickup_collect')]);
    expect(fakeCtx.oscillators.length - oscStart).toBe(16);

    engine.dispose();
    expect(engine.getActiveSfxVoices()).toBe(0);
  });
});
