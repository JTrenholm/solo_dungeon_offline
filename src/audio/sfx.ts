/**
 * Pure Web Audio API procedural sound effects synthesizer.
 * Zero external MP3/WAV files — 100% offline.
 */

class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private volume = 0.65;

  public configure(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = Math.max(0, Math.min(1, volume));
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled || this.volume <= 0) return null;
    if (typeof window === 'undefined') return null;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  /** Subtle mechanical pocket-console click */
  public playClick(pitchShift = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520 * pitchShift, now);
    osc.frequency.exponentialRampToValueAtTime(140 * pitchShift, now + 0.032);

    gain.gain.setValueAtTime(0.11 * this.volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  /** Crisp typewriter key tick */
  public playTick(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    const jitter = 0.92 + Math.random() * 0.16;
    osc.frequency.setValueAtTime(980 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.018);

    gain.gain.setValueAtTime(0.045 * this.volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  /** Realistic multi-bounce twin percentile dice rattle across a felt-lined tabletop (~0.92s) */
  public playDiceTumble(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Two offset bounce trains (Tens die + Ones die) with decelerating bounce cadence & pitch scatter
    const taps: Array<{ offset: number; freq: number; amp: number; filterHz: number }> = [
      { offset: 0.0, freq: 340, amp: 0.16, filterHz: 1180 },
      { offset: 0.032, freq: 410, amp: 0.14, filterHz: 1420 },
      { offset: 0.095, freq: 305, amp: 0.15, filterHz: 1080 },
      { offset: 0.145, freq: 380, amp: 0.13, filterHz: 1320 },
      { offset: 0.225, freq: 275, amp: 0.125, filterHz: 1020 },
      { offset: 0.285, freq: 355, amp: 0.11, filterHz: 1260 },
      { offset: 0.385, freq: 260, amp: 0.10, filterHz: 960 },
      { offset: 0.455, freq: 330, amp: 0.09, filterHz: 1160 },
      { offset: 0.565, freq: 245, amp: 0.075, filterHz: 890 },
      { offset: 0.655, freq: 295, amp: 0.065, filterHz: 1040 },
      { offset: 0.775, freq: 225, amp: 0.055, filterHz: 820 },
      { offset: 0.875, freq: 255, amp: 0.048, filterHz: 910 },
    ];

    taps.forEach((tap) => {
      const t = now + tap.offset;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      const jitter = 0.94 + Math.random() * 0.12;
      osc.frequency.setValueAtTime(tap.freq * jitter, t);
      osc.frequency.exponentialRampToValueAtTime(92, t + 0.03);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(tap.filterHz, t);
      filter.Q.setValueAtTime(2.6, t);

      gain.gain.setValueAtTime(Math.max(0.015, tap.amp * this.volume), t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.036);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.04);
    });
  }

  /** Crisp settle thud + subtle verdict tone when percentile dice land */
  public playDiceSettle(outcome: 'hit' | 'mixed' | 'miss'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = outcome === 'miss' ? 'sawtooth' : 'sine';

    if (outcome === 'hit') {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.14);
    } else if (outcome === 'mixed') {
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.15);
    } else {
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(105, now + 0.18);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.095 * this.volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  /** Warm harmonic discovery / confirmation chime */
  public playChime(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5, E5, G5

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.09 * this.volume, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.35);
    });
  }

  /** Low-frequency tension / danger pulse */
  public playDangerPulse(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(86, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.34);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(210, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16 * this.volume, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  /** World Forge anvil/compass resonant step tone */
  public playForgeStep(stepIndex: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const freqs = [293.66, 349.23, 440, 587.33]; // D4, F4, A4, D5
    const freq = freqs[stepIndex % freqs.length];

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085 * this.volume, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  }
}

export const sfx = new SoundEngine();
