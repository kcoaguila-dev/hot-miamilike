// Procedural WebAudio: synth SFX + a synthwave loop that NEVER resets on
// death (the loop's step counter lives here, outside the sim entirely).
// Reflex Focus drops a low-pass over everything — muffled drums, crisp aim.

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private musicTimer: number | null = null;
  private step = 0;
  musicVolume = 0.5;
  sfxVolume = 0.8;
  private started = false;

  init(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 18000;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.filter.connect(this.master);
    this.master.connect(ctx.destination);
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this.musicVolume * 0.4;
    this.musicGain.connect(this.filter);
    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = this.sfxVolume;
    this.sfxGain.connect(this.filter);
  }

  startMusic(): void {
    if (!this.ctx || this.started) return;
    this.started = true;
    // Am – F – C – G synthwave bass + hats, 132 BPM eighth notes.
    const bass = [55, 55, 65.41, 55, 43.65, 43.65, 49, 43.65, 32.7, 32.7, 49, 32.7, 49, 49, 58.27, 49];
    const tick = () => {
      if (!this.ctx || !this.musicGain) return;
      const n = bass[this.step % bass.length]!;
      this.tone(n, 0.16, "sawtooth", 0.16, this.musicGain);
      this.tone(n * 2, 0.1, "square", 0.05, this.musicGain);
      if (this.step % 2 === 0) this.noise(0.03, 6000, 0.05, this.musicGain);
      if (this.step % 8 === 4) this.tone(110, 0.3, "sine", 0.22, this.musicGain);
      this.step += 1;
    };
    tick();
    this.musicTimer = window.setInterval(tick, 227);
  }

  setFocus(on: boolean): void {
    if (!this.ctx || !this.filter) return;
    const t = this.ctx.currentTime;
    this.filter.frequency.cancelScheduledValues(t);
    this.filter.frequency.linearRampToValueAtTime(on ? 700 : 18000, t + 0.08);
  }

  setVolumes(music: number, sfx: number): void {
    this.musicVolume = music;
    this.sfxVolume = sfx;
    if (this.musicGain) this.musicGain.gain.value = music * 0.4;
    if (this.sfxGain) this.sfxGain.gain.value = sfx;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, dest?: AudioNode): void {
    if (!this.ctx || !this.sfxGain) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
    o.connect(g);
    g.connect(dest ?? this.sfxGain);
    o.start();
    o.stop(this.ctx.currentTime + dur);
  }

  private noise(dur: number, freq: number, vol: number, dest?: AudioNode): void {
    if (!this.ctx || !this.sfxGain) return;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(dest ?? this.sfxGain);
    src.start();
  }

  shot(kind: string): void {
    if (kind === "shotgun") { this.noise(0.22, 900, 0.5); this.tone(70, 0.18, "sine", 0.5); }
    else if (kind === "laser") { this.tone(1400, 0.12, "sawtooth", 0.25); this.tone(700, 0.16, "sawtooth", 0.2); }
    else if (kind === "suppressed") this.noise(0.07, 1800, 0.18);
    else if (kind === "smg") this.noise(0.06, 2600, 0.22);
    else this.noise(0.1, 2200, 0.3);
  }
  melee(): void { this.noise(0.08, 1200, 0.25); }
  punch(): void { this.noise(0.07, 300, 0.4); this.tone(90, 0.08, "sine", 0.4); }
  throwWhoosh(): void { this.noise(0.12, 3400, 0.15); }
  doorKick(): void { this.noise(0.16, 500, 0.5); this.tone(55, 0.2, "sine", 0.5); }
  glass(): void { this.noise(0.25, 5200, 0.35); }
  stun(): void { this.tone(880, 0.09, "square", 0.15); this.tone(1174, 0.12, "square", 0.12); }
  kill(): void { this.tone(180, 0.1, "triangle", 0.3); this.noise(0.08, 800, 0.2); }
  death(): void { this.tone(220, 0.5, "sawtooth", 0.3); this.tone(110, 0.7, "sawtooth", 0.3); }
  pickup(): void { this.tone(520, 0.07, "square", 0.15); this.tone(780, 0.09, "square", 0.15); }
  dash(): void { this.noise(0.1, 4000, 0.12); }
}
