/**
 * Fully procedural horror soundscape (Web Audio API) — no audio files needed.
 * Drones, wind, whispers, heartbeats, roars, screams and weapon impacts are synthesized at runtime.
 */
export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this._ambientTimer = null;
    this.tension = 0;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(this.ctx.destination);

    // A long, dark reverb for cavernous space.
    this.reverb = this.ctx.createConvolver();
    this.reverb.buffer = this._impulse(3.2, 2.6);
    this.reverbSend = this.ctx.createGain();
    this.reverbSend.gain.value = 0.35;
    this.reverbSend.connect(this.reverb).connect(this.master);

    this.noiseBuf = this._noiseBuffer(2);
    this.distCurve = this._distortionCurve(60);
    this._startAmbience();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  suspend() { this.ctx?.suspend(); }
  resume() { this.ctx?.resume(); }

  // ---------- building blocks ------------------------------------------------
  _noiseBuffer(sec) {
    const len = Math.floor(this.ctx.sampleRate * sec);
    const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  _impulse(sec, decay) {
    const rate = this.ctx.sampleRate, len = Math.floor(rate * sec);
    const b = this.ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return b;
  }

  _distortionCurve(k) {
    const n = 1024, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  _out(node, wet = 0.3) {
    node.connect(this.master);
    if (wet > 0) {
      const g = this.ctx.createGain();
      g.gain.value = wet;
      node.connect(g).connect(this.reverbSend);
    }
  }

  _env(gainNode, t, attack, peak, decay) {
    const g = gainNode.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0001, t);
    g.exponentialRampToValueAtTime(peak, t + attack);
    g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  _noise({ dur = 0.3, type = 'bandpass', f0 = 1000, f1 = f0, q = 1, gain = 0.3, attack = 0.005, wet = 0.2, delay = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    this._env(g, t, attack, gain, dur);
    src.connect(f).connect(g);
    this._out(g, wet);
    src.start(t, Math.random());
    src.stop(t + dur + attack + 0.05);
  }

  _tone({ type = 'sine', f0 = 200, f1 = f0, dur = 0.3, gain = 0.3, attack = 0.005, dist = false, wet = 0.25, delay = 0, vibrato = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    if (vibrato) {
      const lfo = this.ctx.createOscillator();
      const lg = this.ctx.createGain();
      lfo.frequency.value = 7 + Math.random() * 5;
      lg.gain.value = vibrato;
      lfo.connect(lg).connect(o.frequency);
      lfo.start(t); lfo.stop(t + dur + attack + 0.05);
    }
    const g = this.ctx.createGain();
    this._env(g, t, attack, gain, dur);
    let node = o;
    if (dist) {
      const ws = this.ctx.createWaveShaper();
      ws.curve = this.distCurve;
      node = node.connect(ws);
    }
    node.connect(g);
    this._out(g, wet);
    o.start(t);
    o.stop(t + dur + attack + 0.05);
  }

  // ---------- ambience ---------------------------------------------------------
  _startAmbience() {
    const c = this.ctx;
    // Sub drone: two detuned saws through a low-pass — the arena "breathes".
    this.droneFilter = c.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 110;
    this.droneGain = c.createGain();
    this.droneGain.gain.value = 0.16;
    for (const f of [36.7, 37.3, 55.1]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(this.droneFilter);
      o.start();
    }
    const breath = c.createOscillator();
    const bg = c.createGain();
    breath.frequency.value = 0.09; bg.gain.value = 40;
    breath.connect(bg).connect(this.droneFilter.frequency);
    breath.start();
    this.droneFilter.connect(this.droneGain);
    this._out(this.droneGain, 0.4);

    // Howling wind.
    const wind = c.createBufferSource();
    wind.buffer = this.noiseBuf; wind.loop = true;
    const wf = c.createBiquadFilter();
    wf.type = 'bandpass'; wf.frequency.value = 400; wf.Q.value = 6;
    const wlfo = c.createOscillator(), wlg = c.createGain();
    wlfo.frequency.value = 0.13; wlg.gain.value = 260;
    wlfo.connect(wlg).connect(wf.frequency);
    const wg = c.createGain(); wg.gain.value = 0.05;
    wind.connect(wf).connect(wg);
    this._out(wg, 0.6);
    wind.start(); wlfo.start();

    // Random distant horrors.
    const schedule = () => {
      this._ambientTimer = setTimeout(() => {
        if (!this.muted && this.ctx.state === 'running') this._randomHorror();
        schedule();
      }, 5000 + Math.random() * 9000);
    };
    schedule();
  }

  _randomHorror() {
    const r = Math.random();
    if (r < 0.3) this.whisper();
    else if (r < 0.55) this.distantScream();
    else if (r < 0.8) this.creak();
    else this.bell();
  }

  setTension(x) {
    if (!this.ctx) return;
    this.tension = x;
    this.droneFilter.frequency.setTargetAtTime(110 + x * 260, this.ctx.currentTime, 0.8);
    this.droneGain.gain.setTargetAtTime(0.14 + x * 0.12, this.ctx.currentTime, 0.8);
  }

  whisper() {
    for (let i = 0; i < 5; i++) {
      this._noise({ dur: 0.25 + Math.random() * 0.3, type: 'bandpass', f0: 2500 + Math.random() * 2500, f1: 1800 + Math.random() * 3000,
        q: 8, gain: 0.04, attack: 0.08, wet: 0.9, delay: i * (0.18 + Math.random() * 0.2) });
    }
  }

  distantScream() {
    const f = 500 + Math.random() * 400;
    this._tone({ type: 'sawtooth', f0: f, f1: f * 1.5, dur: 1.4, gain: 0.025, attack: 0.3, wet: 1, vibrato: 25 });
    this._tone({ type: 'triangle', f0: f * 1.01, f1: f * 0.7, dur: 1.6, gain: 0.02, attack: 0.4, wet: 1, vibrato: 18 });
  }

  creak() {
    this._tone({ type: 'sawtooth', f0: 70 + Math.random() * 40, f1: 40, dur: 1.2, gain: 0.05, attack: 0.3, wet: 0.8, vibrato: 12 });
  }

  bell() {
    for (const [f, g] of [[110, 0.08], [277, 0.04], [415, 0.02]]) {
      this._tone({ type: 'sine', f0: f, f1: f * 0.98, dur: 4, gain: g, attack: 0.01, wet: 1 });
    }
  }

  // ---------- combat ---------------------------------------------------------
  swing(heavy = false) {
    this._noise({ dur: heavy ? 0.35 : 0.18, type: 'bandpass', f0: heavy ? 300 : 700, f1: heavy ? 1800 : 3200, q: 1.5, gain: heavy ? 0.35 : 0.22, attack: 0.03, wet: 0.1 });
  }

  hit(heavy = false) {
    this._noise({ dur: 0.12, type: 'lowpass', f0: 2600, f1: 300, gain: 0.5, wet: 0.15 });
    this._tone({ type: 'sine', f0: heavy ? 140 : 180, f1: 40, dur: heavy ? 0.35 : 0.18, gain: 0.7, wet: 0.1 });
    this._noise({ dur: 0.22, type: 'bandpass', f0: 900, f1: 400, q: 3, gain: 0.25, wet: 0.1, delay: 0.02 }); // wet squelch
  }

  slam() {
    this._tone({ type: 'sine', f0: 90, f1: 25, dur: 0.9, gain: 0.9, wet: 0.4 });
    this._noise({ dur: 0.7, type: 'lowpass', f0: 1200, f1: 80, gain: 0.6, wet: 0.5 });
  }

  playerHurt() {
    this._tone({ type: 'sawtooth', f0: 180, f1: 90, dur: 0.25, gain: 0.25, dist: true, wet: 0.2 });
    this._noise({ dur: 0.15, type: 'lowpass', f0: 1500, f1: 200, gain: 0.4 });
  }

  dodge() {
    this._noise({ dur: 0.25, type: 'highpass', f0: 1200, f1: 3000, gain: 0.12, attack: 0.04, wet: 0.05 });
  }

  rage() {
    this._tone({ type: 'sawtooth', f0: 60, f1: 120, dur: 1.2, gain: 0.5, dist: true, wet: 0.6 });
    this._tone({ type: 'square', f0: 90, f1: 180, dur: 1.0, gain: 0.25, dist: true, wet: 0.6 });
    this._noise({ dur: 1.0, type: 'bandpass', f0: 300, f1: 1200, q: 2, gain: 0.3, wet: 0.6 });
  }

  heartbeat() {
    this._tone({ type: 'sine', f0: 65, f1: 35, dur: 0.16, gain: 0.8, wet: 0 });
    this._tone({ type: 'sine', f0: 60, f1: 30, dur: 0.2, gain: 0.6, wet: 0, delay: 0.22 });
  }

  // ---------- creatures ---------------------------------------------------------
  screech(pitch = 1) {
    const f = 700 * pitch * (0.85 + Math.random() * 0.3);
    this._tone({ type: 'sawtooth', f0: f, f1: f * 1.6, dur: 0.5, gain: 0.12, attack: 0.02, dist: true, wet: 0.4, vibrato: 60 });
    this._noise({ dur: 0.5, type: 'bandpass', f0: 2000 * pitch, f1: 3500 * pitch, q: 4, gain: 0.12, wet: 0.4 });
  }

  growl(pitch = 1) {
    const f = 85 * pitch * (0.9 + Math.random() * 0.2);
    this._tone({ type: 'sawtooth', f0: f, f1: f * 0.7, dur: 0.6, gain: 0.25, attack: 0.05, dist: true, wet: 0.35, vibrato: 8 });
    this._noise({ dur: 0.6, type: 'lowpass', f0: 600 * pitch, f1: 200, gain: 0.15, attack: 0.05, wet: 0.3 });
  }

  roar(pitch = 1, dur = 1.8) {
    const f = 120 * pitch;
    this._tone({ type: 'sawtooth', f0: f * 1.4, f1: f * 0.45, dur, gain: 0.5, attack: 0.15, dist: true, wet: 0.7, vibrato: 10 });
    this._tone({ type: 'square', f0: f * 0.7, f1: f * 0.3, dur, gain: 0.3, attack: 0.2, dist: true, wet: 0.7, vibrato: 6 });
    this._noise({ dur, type: 'bandpass', f0: 700 * pitch, f1: 200, q: 1.2, gain: 0.45, attack: 0.15, wet: 0.7 });
  }

  enemyDeath(pitch = 1) {
    this._tone({ type: 'sawtooth', f0: 300 * pitch, f1: 60 * pitch, dur: 0.8, gain: 0.18, attack: 0.02, dist: true, wet: 0.5, vibrato: 30 });
    this._noise({ dur: 0.4, type: 'lowpass', f0: 800, f1: 100, gain: 0.3, delay: 0.05 });
  }

  bolt() {
    this._tone({ type: 'triangle', f0: 900, f1: 300, dur: 0.4, gain: 0.12, wet: 0.5, vibrato: 80 });
  }

  spit() {
    this._noise({ dur: 0.3, type: 'bandpass', f0: 500, f1: 1500, q: 2, gain: 0.3, wet: 0.3 });
    this._tone({ type: 'sine', f0: 200, f1: 80, dur: 0.2, gain: 0.3 });
  }

  eruption() {
    this._noise({ dur: 0.5, type: 'lowpass', f0: 3000, f1: 150, gain: 0.45, wet: 0.4 });
    this._tone({ type: 'sawtooth', f0: 120, f1: 50, dur: 0.4, gain: 0.2, dist: true, wet: 0.3 });
  }

  spawnRise() {
    this._noise({ dur: 0.9, type: 'lowpass', f0: 300, f1: 900, gain: 0.2, attack: 0.3, wet: 0.5 });
  }

  bossIntro() {
    this.roar(0.55, 3.2);
    this._tone({ type: 'sine', f0: 40, f1: 28, dur: 4, gain: 0.9, attack: 0.5, wet: 0.6 });
    this.bell();
  }

  victory() {
    for (const [f, d] of [[146.8, 0], [220, 0.25], [293.7, 0.5]]) {
      this._tone({ type: 'sawtooth', f0: f, f1: f, dur: 2.5, gain: 0.08, attack: 0.3, wet: 0.9, delay: d });
    }
  }

  playerDeath() {
    this._tone({ type: 'sine', f0: 200, f1: 30, dur: 3, gain: 0.6, wet: 0.9 });
    this.whisper();
    this.bell();
  }
}
