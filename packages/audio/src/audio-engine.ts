import type { CueEvent } from '@danmaku/core';

// Pre-allocated 32-step procedural BGM patterns (zero per-step array allocations)
const BGM_NORMAL_LEAD: readonly number[] = [
  74, 0, 77, 0, 81, 0, 79, 77, 74, 0, 72, 0, 74, 0, 69, 0,
  70, 0, 74, 0, 77, 0, 81, 79, 77, 0, 76, 0, 72, 74, 76, 0,
];
const BGM_NORMAL_BASS: readonly number[] = [
  38, 50, 38, 50, 38, 50, 41, 53, 34, 46, 34, 46, 36, 48, 36, 48,
  34, 46, 34, 46, 36, 48, 36, 48, 38, 50, 38, 50, 40, 52, 45, 57,
];
const BGM_BOSS_LEAD: readonly number[] = [
  78, 81, 85, 81, 83, 81, 78, 76, 78, 0, 81, 83, 85, 0, 88, 0,
  90, 88, 85, 83, 81, 83, 85, 81, 78, 76, 73, 76, 78, 81, 85, 0,
];
const BGM_BOSS_BASS: readonly number[] = [
  42, 54, 42, 54, 42, 54, 45, 57, 40, 52, 40, 52, 38, 50, 40, 52,
  42, 54, 42, 54, 45, 57, 47, 59, 49, 61, 47, 59, 45, 57, 44, 56,
];
const BGM_EXTRA_BOSS_LEAD: readonly number[] = [
  80, 83, 87, 92, 90, 87, 85, 83, 80, 83, 87, 90, 92, 95, 92, 87,
  88, 87, 85, 83, 80, 83, 87, 92, 95, 92, 90, 87, 85, 87, 90, 92,
];
const BGM_EXTRA_STAGE_LEAD: readonly number[] = [
  80, 0, 83, 87, 85, 0, 83, 80, 79, 0, 83, 85, 87, 0, 92, 0,
  90, 87, 85, 83, 80, 0, 83, 87, 85, 83, 80, 79, 80, 83, 87, 0,
];
const BGM_EXTRA_BASS: readonly number[] = [
  44, 56, 44, 56, 47, 59, 44, 56, 40, 52, 40, 52, 42, 54, 44, 56,
  40, 52, 44, 56, 47, 59, 49, 61, 51, 63, 49, 61, 47, 59, 46, 58,
];
const BGM_NORMAL_ARP: readonly number[] = [
  86, 89, 93, 89, 86, 89, 93, 96, 82, 86, 89, 86, 84, 88, 91, 88,
  82, 86, 89, 93, 84, 88, 91, 96, 86, 89, 93, 98, 93, 91, 89, 88,
];
const BGM_BOSS_ARP: readonly number[] = [
  90, 93, 97, 93, 90, 93, 97, 100, 88, 92, 95, 92, 86, 90, 93, 90,
  90, 93, 97, 102, 93, 97, 100, 97, 95, 92, 88, 92, 93, 97, 102, 97,
];
const BGM_EXTRA_ARP: readonly number[] = [
  92, 95, 99, 104, 99, 95, 92, 95, 90, 94, 97, 102, 97, 94, 90, 94,
  88, 92, 95, 99, 92, 95, 99, 104, 95, 99, 102, 107, 104, 99, 95, 94,
];

function midiToHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/**
 * Pure WebAudio Arcade Synthesizer + Procedural Step-Sequencer BGM.
 * Zero external audio assets; strictly read-only presentation consumer.
 * Features:
 * - Curated 9 high-character arcade SFX (Refracting Prism Chime, High-Voltage Crackling Arc, Precision Graze Tink, etc.)
 * - 2 dynamic looping arcade BGM tracks (Normal 144 BPM D-minor / Boss 164 BPM F#-minor)
 * - Per-SFX cooldown throttling + DynamicsCompressor master limiter (never clips at 10k bullets!)
 */
export class ArcadeAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmFilter: BiquadFilterNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private muted = false;
  private bgmVolume = 0.36;
  private sfxVolume = 0.44;
  private bossMode = false;
  private extraMode = false;
  private paused = false;
  private hiddenByTab = false;
  private tierLevel = 0; // 0: <50, 1: 50+ high arp, 2: 100+ shimmer harmony, 3: 150+ full drive
  private stateInitialized = false;

  // Global SFX source-node cap (counts actual Oscillator/BufferSource nodes to prevent WebAudio node storms!)
  private activeSfxVoices = 0;
  private readonly maxSfxVoices = 16;
  private readonly pendingVoiceTimers = new Set<number>();

  // Per-SFX cooldown timestamps (ms)
  private readonly lastPlayed = new Map<string, number>();

  // Step sequencer state
  private seqTimer: number | null = null;
  private seqStep = 0;
  private readonly onVisibilityChange = () => {
    this.hiddenByTab = typeof document !== 'undefined' && document.hidden;
    if (!this.ctx) return;
    if (this.hiddenByTab && this.ctx.state === 'running') {
      void this.ctx.suspend();
    } else if (!this.hiddenByTab && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  };

  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();

      // Gentle safety limiter only (high threshold so SFX NEVER pump/duck the BGM or other SFX!)
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 10;
      limiter.ratio.value = 4;
      limiter.attack.value = 0.005;
      limiter.release.value = 0.08;
      limiter.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;
      this.masterGain.connect(limiter);

      // Independent SFX sub-bus with its own mild ceiling so rapid weapon SFX never duck BGM!
      const sfxComp = this.ctx.createDynamicsCompressor();
      sfxComp.threshold.value = -8;
      sfxComp.knee.value = 12;
      sfxComp.ratio.value = 3;
      sfxComp.attack.value = 0.004;
      sfxComp.release.value = 0.06;
      sfxComp.connect(this.masterGain);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(sfxComp);

      this.bgmFilter = this.ctx.createBiquadFilter();
      this.bgmFilter.type = 'lowpass';
      this.bgmFilter.frequency.value = 18000;
      this.bgmFilter.connect(this.masterGain);

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.bgmVolume;
      this.bgmGain.connect(this.bgmFilter);

      // Shared white-noise buffer for arcade percussion & high-voltage arc crackle
      const sr = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, sr, sr);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < sr; i++) data[i] = Math.random() * 2 - 1;

      this.startBgmLoop();
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.onVisibilityChange);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended' && !this.hiddenByTab) {
      void this.ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolumes(bgm: number, sfx: number): void {
    this.bgmVolume = Math.max(0, Math.min(1, bgm));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    if (this.bgmGain && this.ctx) this.bgmGain.gain.setTargetAtTime(this.bgmVolume, this.ctx.currentTime, 0.04);
    if (this.sfxGain && this.ctx) this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.04);
  }

  setState(paused: boolean, bossActive: boolean, tierLevel = 0, extraMode = false): void {
    const clampedTier = Math.max(0, Math.min(3, Math.floor(tierLevel)));
    const pausedChanged = !this.stateInitialized || this.paused !== paused;
    const bossChanged = !this.stateInitialized || this.bossMode !== bossActive;
    const extraChanged = !this.stateInitialized || this.extraMode !== extraMode;
    this.stateInitialized = true;
    this.paused = paused;
    this.tierLevel = clampedTier;

    if (pausedChanged) {
      if (this.bgmFilter && this.ctx) {
        this.bgmFilter.frequency.setTargetAtTime(paused ? 680 : 18000, this.ctx.currentTime, 0.08);
      }
      if (this.bgmGain && this.ctx) {
        this.bgmGain.gain.setTargetAtTime(paused ? this.bgmVolume * 0.45 : this.bgmVolume, this.ctx.currentTime, 0.08);
      }
    }
    if (bossChanged || extraChanged) {
      this.bossMode = bossActive;
      this.extraMode = extraMode;
      this.restartBgmInterval();
    }
  }

  getActiveSfxVoices(): number {
    return this.activeSfxVoices;
  }

  private reserveVoice(durationMs: number, sourceNodeCount = 1): boolean {
    const cost = Math.max(1, Math.floor(sourceNodeCount));
    if (this.activeSfxVoices + cost > this.maxSfxVoices) return false;
    this.activeSfxVoices += cost;
    const id = window.setTimeout(() => {
      this.pendingVoiceTimers.delete(id);
      this.activeSfxVoices = Math.max(0, this.activeSfxVoices - cost);
    }, Math.max(40, durationMs));
    this.pendingVoiceTimers.add(id);
    return true;
  }

  ingestCues(cues: readonly CueEvent[]): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const nowMs = performance.now();
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i]!;
      if (!c.kind.startsWith('sfx.')) continue;
      this.playSfx(c.kind, nowMs, c.intensity, c.pitchScale ?? 1.0);
    }
  }

  private canPlay(key: string, nowMs: number, cooldownMs: number): boolean {
    const prev = this.lastPlayed.get(key) ?? 0;
    if (nowMs - prev < cooldownMs) return false;
    this.lastPlayed.set(key, nowMs);
    return true;
  }

  private playSfx(kind: CueEvent['kind'], nowMs: number, intensity: number, pitch: number): void {
    const ctx = this.ctx;
    const dest = this.sfxGain;
    if (!ctx || !dest) return;
    const t = ctx.currentTime;

    switch (kind) {
      case 'sfx.refract_beam': {
        // REFRACTING PRISM CANNON: Subtle, silky crystalline optical chime — balanced so it NEVER overpowers Arc/BGM/Graze!
        if (!this.canPlay(kind, nowMs, 155) || !this.reserveVoice(160)) return;
        const osc1 = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc1.type = 'triangle';
        osc1.frequency.setValueAtTime(980 * pitch, t);
        osc1.frequency.exponentialRampToValueAtTime(1750 * pitch, t + 0.035);
        osc1.frequency.exponentialRampToValueAtTime(720 * pitch, t + 0.13);
        lp.type = 'lowpass';
        lp.frequency.value = 2200;
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.085 * Math.min(1.1, intensity), t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.14);
        osc1.connect(lp);
        lp.connect(g);
        g.connect(dest);
        osc1.start(t);
        osc1.stop(t + 0.15);
        break;
      }

      case 'sfx.fractal_arc': {
        // HIGH-VOLTAGE ARC CANNON: Punchy balanced low-freq coil buzz + crisp electric arc snap
        const nodeCost = this.noiseBuf ? 2 : 1;
        if (!this.canPlay(kind, nowMs, 140) || !this.reserveVoice(180, nodeCost)) return;
        const buzz = ctx.createOscillator();
        const buzzLp = ctx.createBiquadFilter();
        const buzzG = ctx.createGain();
        buzz.type = 'sawtooth';
        buzz.frequency.setValueAtTime(102 * pitch, t);
        buzz.frequency.exponentialRampToValueAtTime(178 * pitch, t + 0.045);
        buzz.frequency.exponentialRampToValueAtTime(72 * pitch, t + 0.15);
        buzzLp.type = 'lowpass';
        buzzLp.frequency.value = 950;
        buzzG.gain.setValueAtTime(0.13 * Math.min(1.1, intensity), t);
        buzzG.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        buzz.connect(buzzLp);
        buzzLp.connect(buzzG);
        buzzG.connect(dest);
        buzz.start(t);
        buzz.stop(t + 0.17);

        if (this.noiseBuf) {
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2600 * pitch, t);
          bp.Q.value = 2.8;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.15 * Math.min(1.1, intensity), t);
          ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
          src.connect(bp);
          bp.connect(ng);
          ng.connect(dest);
          src.start(t);
          src.stop(t + 0.13);
        }
        break;
      }

      case 'sfx.shot_pulse': {
        if (!this.canPlay(kind, nowMs, 75) || !this.reserveVoice(60)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(720 * pitch, t);
        osc.frequency.exponentialRampToValueAtTime(310 * pitch, t + 0.04);
        g.gain.setValueAtTime(0.055, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.05);
        break;
      }

      case 'sfx.slash_sweep': {
        // Moon Boomerang: crisp silver crescent wind-slash sweep
        if (!this.canPlay(kind, nowMs, 110) || !this.reserveVoice(120)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1450 * pitch, t);
        osc.frequency.exponentialRampToValueAtTime(380 * pitch, t + 0.095);
        g.gain.setValueAtTime(0.095 * Math.min(1.1, intensity), t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.10);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.11);
        break;
      }

      case 'sfx.burst_chime': {
        // Prism Firework: crisp twin-spark blooming bell pop
        if (!this.canPlay(kind, nowMs, 120) || !this.reserveVoice(140, 2)) return;
        const freqs = [1180 * pitch, 1760 * pitch];
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          const st = t + idx * 0.032;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, st);
          osc.frequency.exponentialRampToValueAtTime(f * 1.25, st + 0.07);
          g.gain.setValueAtTime(0.08 * Math.min(1.1, intensity), st);
          g.gain.exponentialRampToValueAtTime(0.001, st + 0.09);
          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.10);
        });
        break;
      }

      case 'sfx.resonance_ping': {
        // Abyssal Tuning Fork: pure dual-harmonic metallic resonance ping!
        if (!this.canPlay(kind, nowMs, 105) || !this.reserveVoice(180, 2)) return;
        const ratios = [880 * pitch, 1318.5 * pitch];
        ratios.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t);
          g.gain.setValueAtTime((idx === 0 ? 0.095 : 0.055) * Math.min(1.1, intensity), t);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 0.16);
          osc.connect(g);
          g.connect(dest);
          osc.start(t);
          osc.stop(t + 0.17);
        });
        break;
      }

      case 'sfx.brush': {
        // PRECISION GRAZE TINK! Ultra-crisp high-pitch metallic click-spark
        if (!this.canPlay(kind, nowMs, 40) || !this.reserveVoice(60)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(2600 * pitch, t);
        osc.frequency.exponentialRampToValueAtTime(3900 * pitch, t + 0.03);
        g.gain.setValueAtTime(0.14, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.05);
        break;
      }

      case 'sfx.kill_pop': {
        if (!this.canPlay(kind, nowMs, 55) || !this.reserveVoice(140)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(190 * pitch, t);
        osc.frequency.exponentialRampToValueAtTime(48 * pitch, t + 0.11);
        g.gain.setValueAtTime(0.18 * Math.min(1.2, intensity), t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.13);
        break;
      }

      case 'sfx.shield_nova': {
        if (!this.canPlay(kind, nowMs, 140) || !this.reserveVoice(280)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(520, t);
        osc.frequency.exponentialRampToValueAtTime(140, t + 0.25);
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.27);
        break;
      }

      case 'sfx.upgrade_chime': {
        if (!this.canPlay(kind, nowMs, 110) || !this.reserveVoice(300, 4)) return;
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          const st = t + idx * 0.045;
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, st);
          g.gain.setValueAtTime(0.16, st);
          g.gain.exponentialRampToValueAtTime(0.001, st + 0.14);
          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.15);
        });
        break;
      }

      case 'sfx.major_warning': {
        if (!this.canPlay(kind, nowMs, 600) || !this.reserveVoice(650, 3)) return;
        for (let b = 0; b < 3; b++) {
          const st = t + b * 0.22;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(440, st);
          osc.frequency.setValueAtTime(311, st + 0.09);
          g.gain.setValueAtTime(0.22, st);
          g.gain.exponentialRampToValueAtTime(0.001, st + 0.18);
          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.19);
        }
        break;
      }

      case 'sfx.overdrive_burst': {
        if (!this.canPlay(kind, nowMs, 500) || !this.reserveVoice(580, 5)) return;
        const chord = [440, 554.37, 659.25, 880, 1108.73];
        chord.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          const st = t + idx * 0.025;
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, st);
          osc.frequency.exponentialRampToValueAtTime(f * 1.15, st + 0.42);
          g.gain.setValueAtTime(0.16, st);
          g.gain.exponentialRampToValueAtTime(0.001, st + 0.45);
          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.46);
        });
        break;
      }

      case 'sfx.pickup_collect': {
        if (!this.canPlay(kind, nowMs, 38) || !this.reserveVoice(95)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        const f0 = 880 * pitch;
        osc.frequency.setValueAtTime(f0, t);
        osc.frequency.exponentialRampToValueAtTime(f0 * 1.48, t + 0.065);
        g.gain.setValueAtTime(0.085 * intensity, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.085);
        break;
      }

      case 'sfx.miss_burst': {
        // Classic Touhou-inspired "Pichuun" descending sine + crisp noise burst
        if (!this.canPlay(kind, nowMs, 180) || !this.reserveVoice(480)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(1180, t);
        osc.frequency.exponentialRampToValueAtTime(110, t + 0.42);
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.46);
        break;
      }

      case 'sfx.extend_fanfare': {
        // Bright 1UP / Extend arpeggio!
        if (!this.canPlay(kind, nowMs, 260) || !this.reserveVoice(600, 5)) return;
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          const st = t + idx * 0.065;
          osc.frequency.setValueAtTime(freq, st);
          g.gain.setValueAtTime(0.18, st);
          g.gain.exponentialRampToValueAtTime(0.001, st + 0.24);
          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.26);
        });
        break;
      }

      case 'sfx.countdown_tick': {
        if (!this.canPlay(kind, nowMs, 220) || !this.reserveVoice(90)) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(1480 * pitch, t);
        g.gain.setValueAtTime(0.08 * intensity, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.065);
        break;
      }

      case 'sfx.ceasefire_alert': {
        if (!this.canPlay(kind, nowMs, 260) || !this.reserveVoice(320, 2)) return;
        [440, 311.13].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          const st = t + idx * 0.11;
          osc.frequency.setValueAtTime(freq, st);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.72, st + 0.11);
          g.gain.setValueAtTime(0.14, st);
          g.gain.exponentialRampToValueAtTime(0.001, st + 0.13);
          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.14);
        });
        break;
      }

      case 'sfx.spell_bonus': {
        if (!this.canPlay(kind, nowMs, 240) || !this.reserveVoice(520, 4)) return;
        [659.25, 880, 1174.66, 1567.98].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          const st = t + idx * 0.055;
          osc.frequency.setValueAtTime(freq, st);
          g.gain.setValueAtTime(0.16, st);
          g.gain.exponentialRampToValueAtTime(0.001, st + 0.25);
          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.26);
        });
        break;
      }

      default:
        break;
    }
  }

  // ---- Procedural Arcade BGM Step Sequencer ----

  private startBgmLoop(): void {
    this.restartBgmInterval();
  }

  private restartBgmInterval(): void {
    if (this.seqTimer !== null) {
      window.clearInterval(this.seqTimer);
      this.seqTimer = null;
    }
    if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
      for (const id of this.pendingVoiceTimers) {
        window.clearTimeout(id);
      }
    }
    this.pendingVoiceTimers.clear();
    if (!this.ctx) return;
    const bpm = this.extraMode
      ? (this.bossMode ? 178 : 168)
      : (this.bossMode ? 164 : 144);
    const stepMs = (60 / bpm / 4) * 1000; // 16th-note pulse
    this.seqTimer = window.setInterval(() => this.tickSequencer(), stepMs);
  }

  private tickSequencer(): void {
    const ctx = this.ctx;
    const dest = this.bgmGain;
    if (!ctx || !dest || ctx.state !== 'running' || this.muted) return;

    const step = this.seqStep++ % 32;
    const t = ctx.currentTime + 0.01;

    const lead = this.extraMode
      ? (this.bossMode ? BGM_EXTRA_BOSS_LEAD : BGM_EXTRA_STAGE_LEAD)
      : (this.bossMode ? BGM_BOSS_LEAD : BGM_NORMAL_LEAD);
    const bass = this.extraMode ? BGM_EXTRA_BASS : (this.bossMode ? BGM_BOSS_BASS : BGM_NORMAL_BASS);

    // Lead voice (classic arcade square wave)
    const lNote = lead[step]!;
    if (lNote > 0) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(midiToHz(lNote), t);
      g.gain.setValueAtTime(0.08, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.15);
    }

    // Driving octave bass (warm triangle)
    const bNote = bass[step]!;
    if (bNote > 0) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(midiToHz(bNote), t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.12);
    }

    // Milestone-Tier Dynamic BGM Evolution!
    // Depth 50+ (tier >= 1) or Boss / Extra: activates bright 16th-note high arpeggio shimmer!
    if (!this.paused && (this.tierLevel >= 1 || this.bossMode || this.extraMode)) {
      const arpNote = (this.extraMode ? BGM_EXTRA_ARP : (this.bossMode ? BGM_BOSS_ARP : BGM_NORMAL_ARP))[step]!;
      if (arpNote > 0 && (this.tierLevel >= 2 || this.extraMode || step % 2 === 0)) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(midiToHz(arpNote), t);
        g.gain.setValueAtTime(this.tierLevel >= 2 ? 0.055 : 0.04, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.10);
      }
    }

    // Depth 100+ (tier >= 2): warm fifth-harmony counter-voice on lead accents!
    if (!this.paused && this.tierLevel >= 2 && lNote > 0 && step % 4 === 0) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1600;
      osc.frequency.setValueAtTime(midiToHz(lNote + 7), t);
      g.gain.setValueAtTime(0.032, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(lp);
      lp.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.17);
    }

    // Depth 150+ (tier >= 3): full-drive octave bell lead sparkle on strong beats!
    if (!this.paused && this.tierLevel >= 3 && lNote > 0 && step % 2 === 0) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(midiToHz(lNote + 12), t);
      g.gain.setValueAtTime(0.045, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.13);
    }

    // Crisp arcade hi-hat & kick on beats
    if (!this.paused && this.noiseBuf && (step % 2 === 0 || this.tierLevel >= 3)) {
      const isKick = step % 4 === 0;
      if (isKick) {
        const k = ctx.createOscillator();
        const kg = ctx.createGain();
        k.type = 'sine';
        k.frequency.setValueAtTime(135, t);
        k.frequency.exponentialRampToValueAtTime(42, t + 0.08);
        kg.gain.setValueAtTime(0.22, t);
        kg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        k.connect(kg);
        kg.connect(dest);
        k.start(t);
        k.stop(t + 0.095);
      } else {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 6500;
        const hg = ctx.createGain();
        hg.gain.setValueAtTime(0.055, t);
        hg.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
        src.connect(hp);
        hp.connect(hg);
        hg.connect(dest);
        src.start(t);
        src.stop(t + 0.04);
      }
    }
  }

  dispose(): void {
    if (this.seqTimer !== null) {
      window.clearInterval(this.seqTimer);
      this.seqTimer = null;
    }
    if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
      for (const id of this.pendingVoiceTimers) {
        window.clearTimeout(id);
      }
    }
    this.pendingVoiceTimers.clear();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.masterGain = null;
    this.sfxGain = null;
    this.bgmGain = null;
    this.bgmFilter = null;
    this.noiseBuf = null;
    this.activeSfxVoices = 0;
    this.lastPlayed.clear();
    this.stateInitialized = false;
  }
}
