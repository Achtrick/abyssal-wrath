/**
 * Horror soundscape: recorded CC0 / CC-BY samples (public/assets/audio, see public/assets/CREDITS-audio.md)
 * layered with random pitch / volume / pan variation, adaptive music, and a fully procedural Web Audio
 * fallback for every sound. Until a sample is decoded (or if it fails to load) the synthesized version plays,
 * so gameplay never waits on audio.
 *
 * Signal flow:
 *   sfxBus ──────────────┐
 *   ambBus ─ ambDuck ────┼─> master ─> compressor ─> destination
 *   music ─ musicDuck ───┤
 *   reverbSend ─ reverb ─┘
 */

const BASE = './assets/audio/';

// Sample banks: event key -> list of file stems (without extension).
const range = (stem, n) => Array.from({ length: n }, (_, i) => `${stem}_${i + 1}`);
const BANKS = {
  swingLight: range('swing_light', 6),
  swingHeavy: range('swing_heavy', 5),
  swingMetal: ['swing_metal_1'],
  blade: range('blade', 3),
  flesh: range('flesh', 6),
  punch: range('punch', 5),
  cut: range('cut', 3),
  boom: range('boom', 3),
  boomDist: ['boom_dist'],
  subdrop: ['subdrop'],
  debris: range('debris', 4),
  stones: range('stones', 3),
  step: range('step', 5),
  stepHeavy: range('step_heavy', 4),
  stomp: ['stomp_1'],
  armor: range('armor', 4),
  cloth: range('cloth', 4),
  pHurt: range('p_hurt', 4),
  pGrunt: range('p_grunt', 6),
  pDeath: range('p_death', 2),
  pGasp: ['p_gasp'],
  screech: range('screech', 8),
  growl: range('growl', 10),
  growlBig: range('growl_big', 3),
  roar: range('roar', 7),
  death: range('death', 7),
  spit: range('spit', 3),
  bolt: range('bolt', 3),
  fireBurst: range('fire_burst', 3),
  rumble: range('rumble', 2),
  mud: range('mud', 2),
  breath: range('breath', 2),
  whisper: range('whisper', 2),
  wail: range('wail', 2),
  creak: range('creak', 4),
  gong: range('gong', 3),
  bell: ['bell_1'],
  cymbalSwell: ['cymbal_swell'],
  cymbalBow: ['cymbal_bow'],
  thunder: range('thunder', 3),
  stinger: range('stinger', 5),
  ui: range('ui_click', 3),
  heartbeat: range('heartbeat', 2),
  ambWind: ['amb_wind'],
  ambFire: ['amb_fire'],
};

// Load order: what the first seconds of a fight need comes first.
const PRIORITY = ['swingLight', 'swingHeavy', 'flesh', 'punch', 'cut', 'pGrunt', 'pHurt', 'step', 'cloth', 'growl', 'screech',
  'death', 'boom', 'debris', 'ambWind', 'ambFire', 'roar', 'rumble', 'stones', 'mud'];

// Streamed music (HTMLAudioElement -> MediaElementSource) so long tracks are never fully decoded in RAM.
const MUSIC = { explore: 'mus_explore', combat: 'mus_combat', boss: 'mus_boss' };

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this._ambientTimer = null;
    this.tension = 0;
    this.boss = false;
    this.buffers = {};      // stem -> AudioBuffer
    this.loadStats = { total: 0, loaded: 0, failed: 0, done: false };
    this._last = {};        // bank -> last variant index (avoid immediate repeats)
    this._voices = 0;       // active sample voices (global cap for mobile)
    this._bankVoices = {};
    this._cooldown = {};    // bank -> earliest next start time
    this.music = {};        // name -> { el, gain }
    this._musicOK = false;
    this._volMaster = 0.9;
    this._duckBase = 1;     // music level the ducker returns to (lowered after the hero dies)
    this._started = false;  // init() has run (ambience + music running)
    this._paused = false;
    this._installUnlock();
  }

  // ---------- lifecycle ----------------------------------------------------------
  /**
   * Mobile browsers (iOS Safari above all) only let audio start inside a user gesture. init() is called from the
   * start button, but it can end up after an await, so every tap/click/key also (re)unlocks the context and the
   * music elements. The first tap on the menu creates the context and starts decoding samples early.
   */
  _installUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      if (this._paused) return;
      if (!this._ensureCtx()) return;
      if (this.ctx.state !== 'running') this.ctx.resume?.();
      if (this._started) this._playMusicEls();
    };
    for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(ev, unlock, { capture: true, passive: true });
  }

  _ensureCtx() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch { this.ctx = new AC(); }
    const c = this.ctx;
    // iOS: unlock by playing a silent buffer synchronously inside the gesture.
    try { const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start(0); } catch { /* ignore */ }
    c.resume?.();

    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : this._volMaster;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp).connect(c.destination);

    this.sfxBus = c.createGain(); this.sfxBus.gain.value = 1; this.sfxBus.connect(this.master);
    this.ambDuck = c.createGain(); this.ambDuck.connect(this.master);
    this.ambBus = c.createGain(); this.ambBus.gain.value = 1; this.ambBus.connect(this.ambDuck);
    this.musicDuck = c.createGain(); this.musicDuck.connect(this.master);
    this.musicBus = c.createGain(); this.musicBus.gain.value = 0.55; this.musicBus.connect(this.musicDuck);

    // A long, dark reverb for cavernous space.
    this.reverb = c.createConvolver();
    this.reverb.buffer = this._impulse(3.2, 2.6);
    this.reverbSend = c.createGain();
    this.reverbSend.gain.value = 0.35;
    this.reverbSend.connect(this.reverb).connect(this.master);

    this.noiseBuf = this._noiseBuffer(2);
    this.distCurve = this._distortionCurve(60);
    this.ext = this._pickExt();
    // Decode every sample in the background; never blocks gameplay.
    setTimeout(() => this._loadAll(), 0);
    return c;
  }

  init() {
    if (!this._ensureCtx()) return;
    this._paused = false;
    this.ctx.resume?.();
    if (this._started) {
      // New run (start / retry): resume inside the user gesture and reset the mix.
      this.boss = false;
      this._duckBase = 1;
      this._playMusicEls();
      if (this.musicDuck) { const t = this.ctx.currentTime; this.musicDuck.gain.cancelScheduledValues(t); this.musicDuck.gain.setTargetAtTime(1, t, 0.5); }
      this._updateMusicMix(true);
      return;
    }
    this._started = true;
    this._startAmbience();
    this._initMusic();
    this._startSampleAmbience();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : this._volMaster, this.ctx.currentTime, 0.05);
  }

  suspend() {
    this._paused = true;
    this.ctx?.suspend();
    for (const k in this.music) this.music[k].el.pause();
  }

  resume() {
    this._paused = false;
    this.ctx?.resume();
    this._playMusicEls();
  }

  // ---------- sample loading -------------------------------------------------------
  _pickExt() {
    try {
      const a = document.createElement('audio');
      if (a.canPlayType('audio/ogg; codecs="vorbis"')) return 'ogg';
    } catch { /* ignore */ }
    return 'mp3';
  }

  _fetchArrayBuffer(url) {
    // fetch() first; XHR fallback for WebViews that refuse fetch on file:// / custom schemes.
    const viaXhr = () => new Promise((res, rej) => {
      const x = new XMLHttpRequest();
      x.open('GET', url); x.responseType = 'arraybuffer';
      x.onload = () => ((x.status === 200 || x.status === 0) && x.response && x.response.byteLength ? res(x.response) : rej(new Error(`xhr ${x.status}`)));
      x.onerror = () => rej(new Error('xhr error'));
      x.send();
    });
    if (typeof fetch !== 'function') return viaXhr();
    return fetch(url).then((r) => { if (!r.ok) throw new Error(`http ${r.status}`); return r.arrayBuffer(); }).catch(viaXhr);
  }

  _decode(ab) {
    // Old Safari only supports the callback form of decodeAudioData.
    return new Promise((res, rej) => {
      try {
        const p = this.ctx.decodeAudioData(ab, res, rej);
        if (p && p.then) p.then(res, rej);
      } catch (e) { rej(e); }
    });
  }

  async _loadOne(stem) {
    const exts = this.ext === 'ogg' ? ['ogg', 'mp3'] : ['mp3', 'ogg'];
    for (const ext of exts) {
      try {
        const ab = await this._fetchArrayBuffer(`${BASE}${stem}.${ext}`);
        this.buffers[stem] = await this._decode(ab);
        if (ext !== this.ext) this.ext = ext; // remember the format that actually works
        this.loadStats.loaded++;
        return true;
      } catch { /* try next format */ }
    }
    this.loadStats.failed++;
    return false;
  }

  async _loadAll() {
    const order = [...PRIORITY, ...Object.keys(BANKS).filter((k) => !PRIORITY.includes(k))];
    const stems = [];
    for (const k of order) for (const s of BANKS[k]) if (!stems.includes(s)) stems.push(s);
    this.loadStats.total = stems.length;
    let i = 0;
    const worker = async () => {
      while (i < stems.length) {
        const s = stems[i++];
        await this._loadOne(s);
        if (s === 'amb_wind' || s === 'amb_fire') this._startSampleAmbience();
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    this.loadStats.done = true;
    this._startSampleAmbience();
  }

  _has(bank) { return BANKS[bank]?.some((s) => this.buffers[s]); }

  // ---------- sample playback ------------------------------------------------------
  /**
   * Play a random variant from a bank. Returns false (so the caller can fall back to synthesis) when nothing
   * is decoded yet.
   */
  _play(bank, o = {}) {
    if (!this.ctx || this.ctx.state === 'closed') return false;
    const list = BANKS[bank];
    if (!list) return false;
    const ready = [];
    for (let i = 0; i < list.length; i++) if (this.buffers[list[i]]) ready.push(i);
    if (!ready.length) return false;
    const c = this.ctx;
    const t = c.currentTime + (o.delay || 0);
    // Voice management: a global cap keeps mobile CPUs happy, and a per-bank cap plus a short
    // cooldown stops machine-gun stacking when ten ghouls scream on the same frame.
    const maxBank = o.maxVoices ?? 4;
    if (this._voices >= 40 || (this._bankVoices[bank] || 0) >= maxBank) return true;
    if (!o.delay && this._cooldown[bank] && c.currentTime < this._cooldown[bank]) return true;
    this._cooldown[bank] = c.currentTime + (o.cooldown ?? 0.03);

    let idx = ready[(Math.random() * ready.length) | 0];
    if (ready.length > 1 && idx === this._last[bank]) idx = ready[(ready.indexOf(idx) + 1 + ((Math.random() * (ready.length - 1)) | 0)) % ready.length];
    this._last[bank] = idx;
    const buf = this.buffers[list[idx]];

    const src = c.createBufferSource();
    src.buffer = buf;
    const rate = (o.rate ?? 1) * (1 + rnd(-1, 1) * (o.rateVar ?? 0.07));
    src.playbackRate.value = clamp(rate, 0.25, 4);
    const g = c.createGain();
    const vol = (o.vol ?? 1) * (1 - Math.random() * (o.volVar ?? 0.2));
    let node = src;
    if (o.lowpass) {
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lowpass; f.Q.value = 0.5;
      node = node.connect(f);
    }
    if (o.highpass) {
      const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = o.highpass;
      node = node.connect(f);
    }
    node.connect(g);
    let out = g;
    const pan = o.pan ?? rnd(-1, 1) * (o.panVar ?? 0.15);
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
      out = g.connect(p);
    }
    const dur = buf.duration / src.playbackRate.value;
    const len = o.maxLen ? Math.min(o.maxLen, dur) : dur;
    if (o.attack) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + o.attack);
    } else g.gain.setValueAtTime(vol, t);
    if (o.maxLen && o.maxLen < dur) {
      g.gain.setTargetAtTime(0.0001, t + len - 0.15, 0.05);
    }
    out.connect(o.bus || this.sfxBus);
    const wet = o.wet ?? 0.2;
    if (wet > 0) {
      const w = c.createGain(); w.gain.value = wet;
      out.connect(w).connect(this.reverbSend);
    }
    this._voices++;
    this._bankVoices[bank] = (this._bankVoices[bank] || 0) + 1;
    src.onended = () => {
      this._voices--; this._bankVoices[bank]--;
      try { out.disconnect(); } catch { /* ignore */ }
    };
    src.start(t, o.offset || 0);
    if (o.maxLen && o.maxLen < dur) src.stop(t + len + 0.3);
    return true;
  }

  /** Duck the music and ambience under a big hit. */
  duck(depth = 0.5, hold = 0.25, release = 0.6) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const n of [this.musicDuck, this.ambDuck]) {
      if (!n) continue;
      const g = n.gain;
      g.cancelScheduledValues(t);
      const base = n === this.musicDuck ? this._duckBase : 1;
      g.setTargetAtTime(base * (1 - depth), t, 0.02);
      g.setTargetAtTime(base, t + hold, release / 3);
    }
  }

  // ---------- music ------------------------------------------------------------------
  _initMusic() {
    const c = this.ctx;
    if (!c.createMediaElementSource) return;
    for (const [name, stem] of Object.entries(MUSIC)) {
      try {
        const el = document.createElement('audio');
        el.src = `${BASE}${stem}.${this.ext}`;
        el.loop = true;
        el.preload = 'auto';
        el.setAttribute('playsinline', '');
        el.addEventListener('error', () => {
          // Format not supported: fall back to mp3 once.
          if (!el.dataset.retried && !el.src.endsWith('.mp3')) { el.dataset.retried = '1'; el.src = `${BASE}${stem}.mp3`; el.load(); el.play().catch(() => {}); }
        });
        const srcNode = c.createMediaElementSource(el);
        const gain = c.createGain();
        gain.gain.value = 0;
        srcNode.connect(gain).connect(this.musicBus);
        this.music[name] = { el, gain };
      } catch { /* music is optional */ }
    }
    this._musicOK = Object.keys(this.music).length > 0;
    this._playMusicEls();
    this._updateMusicMix(true);
  }

  _playMusicEls() {
    // Called inside the start-button gesture so iOS lets every element play.
    for (const k in this.music) {
      const el = this.music[k].el;
      if (el.paused) el.play().catch(() => {});
    }
  }

  _updateMusicMix(immediate = false) {
    if (!this._musicOK || !this.ctx) return;
    const t = this.ctx.currentTime, tc = immediate ? 0.05 : 1.6;
    const x = this.tension;
    let explore, combat, boss;
    if (this.boss) { explore = 0; combat = 0; boss = 1; }
    else {
      const k = clamp((x - 0.12) / 0.45, 0, 1);
      const s = k * k * (3 - 2 * k);
      explore = Math.cos(s * Math.PI / 2) * 0.85;
      combat = Math.sin(s * Math.PI / 2);
      boss = 0;
    }
    const set = (n, v) => this.music[n]?.gain.gain.setTargetAtTime(v, t, tc);
    set('explore', explore); set('combat', combat); set('boss', boss);
    // Procedural drone sits under the music; louder when music is not available.
    if (this.droneGain) this.droneGain.gain.setTargetAtTime((this._musicPlaying() ? 0.05 : 0.14) + x * 0.1, t, 0.8);
  }

  _musicPlaying() {
    for (const k in this.music) { const el = this.music[k].el; if (!el.paused && el.readyState >= 2) return true; }
    return false;
  }

  setTension(x) {
    if (!this.ctx) return;
    x = clamp(x, 0, 1);
    const changed = this._lastMixTension === undefined || Math.abs(x - this._lastMixTension) > 0.03;
    this.tension = x;
    if (!changed) return;
    this._lastMixTension = x;
    const t = this.ctx.currentTime;
    this.droneFilter.frequency.setTargetAtTime(110 + x * 260, t, 0.8);
    if (this.windGain) this.windGain.gain.setTargetAtTime(0.32 - x * 0.12, t, 1.5);
    this._updateMusicMix();
  }

  /** Switch to (or away from) the boss track. Restarts the boss track from the top. */
  setBoss(on) {
    on = !!on;
    if (on === this.boss) return;
    this.boss = on;
    const b = this.music.boss;
    if (on && b) { try { b.el.currentTime = 0; } catch { /* ignore */ } b.el.play().catch(() => {}); }
    this._updateMusicMix();
  }

  // ---------- building blocks (procedural fallback) ------------------------------------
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

  _out(node, wet = 0.3, bus) {
    node.connect(bus || this.sfxBus || this.master);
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
    // Sub drone: two detuned saws through a low-pass. The arena "breathes" (sits under the music).
    this.droneFilter = c.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 110;
    this.droneGain = c.createGain();
    this.droneGain.gain.value = 0.12;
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
    this._out(this.droneGain, 0.4, this.ambBus);

    // Synth wind (replaced by the recorded wind loop once it is decoded).
    const wind = c.createBufferSource();
    wind.buffer = this.noiseBuf; wind.loop = true;
    const wf = c.createBiquadFilter();
    wf.type = 'bandpass'; wf.frequency.value = 400; wf.Q.value = 6;
    const wlfo = c.createOscillator(), wlg = c.createGain();
    wlfo.frequency.value = 0.13; wlg.gain.value = 260;
    wlfo.connect(wlg).connect(wf.frequency);
    this.synthWindGain = c.createGain(); this.synthWindGain.gain.value = 0.05;
    wind.connect(wf).connect(this.synthWindGain);
    this._out(this.synthWindGain, 0.6, this.ambBus);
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

  _startSampleAmbience() {
    const c = this.ctx;
    if (!this._started || !c) return;
    if (!this.windSrc && this.buffers.amb_wind) {
      const s = c.createBufferSource(); s.buffer = this.buffers.amb_wind; s.loop = true;
      this.windGain = c.createGain(); this.windGain.gain.value = 0;
      this.windGain.gain.setTargetAtTime(0.32 - this.tension * 0.12, c.currentTime, 2);
      s.connect(this.windGain); this._out(this.windGain, 0.15, this.ambBus);
      s.start(0, Math.random() * this.buffers.amb_wind.duration);
      this.windSrc = s;
      this.synthWindGain.gain.setTargetAtTime(0.012, c.currentTime, 2);
    }
    if (!this.fireSrc && this.buffers.amb_fire) {
      // Brazier crackle bed: two de-phased copies so the 3 s loop never sounds like a loop.
      this.fireGain = c.createGain(); this.fireGain.gain.value = 0;
      this.fireGain.gain.setTargetAtTime(0.1, c.currentTime, 2);
      this._out(this.fireGain, 0.25, this.ambBus);
      const b = this.buffers.amb_fire;
      for (let i = 0; i < 2; i++) {
        const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = i ? 0.87 : 1.04;
        const p = c.createStereoPanner ? c.createStereoPanner() : null;
        if (p) { p.pan.value = i ? 0.5 : -0.5; s.connect(p).connect(this.fireGain); } else s.connect(this.fireGain);
        s.start(0, Math.random() * b.duration);
        if (!i) this.fireSrc = s;
      }
    }
  }

  /** Brazier/fire loudness 0..1 (e.g. from distance to the nearest brazier). */
  setFire(x) {
    if (this.fireGain) this.fireGain.gain.setTargetAtTime(0.03 + clamp(x, 0, 1) * 0.3, this.ctx.currentTime, 0.4);
  }

  _randomHorror() {
    const r = Math.random();
    if (r < 0.28) this.whisper();
    else if (r < 0.5) this.distantScream();
    else if (r < 0.7) this.creak();
    else if (r < 0.85) this.bell();
    else this._play('growlBig', { vol: 0.18, rate: 0.6, lowpass: 600, wet: 1, panVar: 1, bus: this.ambBus }) || this.creak();
  }

  whisper() {
    const pan = rnd(-1, 1);
    const a = this._play('whisper', { vol: 0.22, rate: rnd(0.8, 1.15), wet: 1.2, pan, highpass: 500, bus: this.ambBus, cooldown: 1 });
    const b = this._play('breath', { vol: 0.18, rate: rnd(0.55, 0.8), wet: 1.2, pan: -pan * 0.6, delay: 0.35, highpass: 300, bus: this.ambBus });
    // Breathy procedural sibilance on top keeps the "voices" unintelligible.
    const n = a || b ? 3 : 5;
    for (let i = 0; i < n; i++) {
      this._noise({ dur: 0.25 + Math.random() * 0.3, type: 'bandpass', f0: 2500 + Math.random() * 2500, f1: 1800 + Math.random() * 3000,
        q: 8, gain: a || b ? 0.025 : 0.04, attack: 0.08, wet: 0.9, delay: i * (0.18 + Math.random() * 0.2) });
    }
  }

  distantScream() {
    if (this._play('wail', { vol: 0.16, rate: rnd(0.6, 0.85), lowpass: 1400, wet: 1.5, panVar: 1, attack: 0.1, bus: this.ambBus, cooldown: 2 })) return;
    if (this._play('screech', { vol: 0.12, rate: rnd(0.55, 0.75), lowpass: 1200, wet: 1.5, panVar: 1, attack: 0.15, bus: this.ambBus, cooldown: 2 })) return;
    const f = 500 + Math.random() * 400;
    this._tone({ type: 'sawtooth', f0: f, f1: f * 1.5, dur: 1.4, gain: 0.025, attack: 0.3, wet: 1, vibrato: 25 });
    this._tone({ type: 'triangle', f0: f * 1.01, f1: f * 0.7, dur: 1.6, gain: 0.02, attack: 0.4, wet: 1, vibrato: 18 });
  }

  creak() {
    if (this._play('creak', { vol: 0.35, rate: rnd(0.7, 1.0), lowpass: 2500, wet: 0.9, panVar: 0.9, bus: this.ambBus, cooldown: 1 })) return;
    this._tone({ type: 'sawtooth', f0: 70 + Math.random() * 40, f1: 40, dur: 1.2, gain: 0.05, attack: 0.3, wet: 0.8, vibrato: 12 });
  }

  bell() {
    if (this._play('bell', { vol: 0.3, rate: rnd(0.85, 1.05), wet: 1.2, panVar: 0.7, bus: this.ambBus, cooldown: 3 })) return;
    this._bellSynth();
  }

  _bellSynth() {
    for (const [f, g] of [[110, 0.08], [277, 0.04], [415, 0.02]]) {
      this._tone({ type: 'sine', f0: f, f1: f * 0.98, dur: 4, gain: g, attack: 0.01, wet: 1 });
    }
  }

  // ---------- combat ---------------------------------------------------------
  swing(heavy = false) {
    if (heavy) {
      const ok = this._play('swingHeavy', { vol: 0.75, rate: rnd(0.85, 1), wet: 0.12 });
      if (ok) {
        if (Math.random() < 0.5) this._play('swingMetal', { vol: 0.35, rate: rnd(0.7, 0.9), delay: 0.03 });
        if (Math.random() < 0.6) this._play('pGrunt', { vol: 0.5, rate: rnd(0.92, 1.05), wet: 0.1, cooldown: 0.4 });
        return;
      }
    } else if (this._play('swingLight', { vol: 0.6, rate: rnd(0.9, 1.15), wet: 0.08 })) {
      if (Math.random() < 0.25) this._play('pGrunt', { vol: 0.35, rate: rnd(0.95, 1.1), wet: 0.08, cooldown: 0.6 });
      return;
    }
    this._noise({ dur: heavy ? 0.35 : 0.18, type: 'bandpass', f0: heavy ? 300 : 700, f1: heavy ? 1800 : 3200, q: 1.5, gain: heavy ? 0.35 : 0.22, attack: 0.03, wet: 0.1 });
  }

  hit(heavy = false) {
    const a = this._play('punch', { vol: heavy ? 0.9 : 0.7, rate: heavy ? rnd(0.7, 0.85) : rnd(0.9, 1.1), wet: 0.12 });
    const b = this._play('flesh', { vol: heavy ? 0.75 : 0.55, rate: rnd(0.8, 1.1), wet: 0.1, delay: 0.005 });
    if (a || b) {
      this._play('cut', { vol: heavy ? 0.45 : 0.3, rate: rnd(0.75, 1.0), wet: 0.05 });
      if (heavy) { this._play('boom', { vol: 0.45, rate: rnd(1.0, 1.25), wet: 0.15, maxLen: 0.6 }); this.duck(0.35, 0.15, 0.4); }
      // a little synthetic sub for weight on phone speakers
      this._tone({ type: 'sine', f0: heavy ? 120 : 160, f1: 40, dur: heavy ? 0.25 : 0.12, gain: heavy ? 0.45 : 0.25, wet: 0 });
      return;
    }
    this._noise({ dur: 0.12, type: 'lowpass', f0: 2600, f1: 300, gain: 0.5, wet: 0.15 });
    this._tone({ type: 'sine', f0: heavy ? 140 : 180, f1: 40, dur: heavy ? 0.35 : 0.18, gain: 0.7, wet: 0.1 });
    this._noise({ dur: 0.22, type: 'bandpass', f0: 900, f1: 400, q: 3, gain: 0.25, wet: 0.1, delay: 0.02 }); // wet squelch
  }

  /** Wet gore squelch only (blood splats, dismemberment, corpse stomps). */
  impactFlesh(vol = 1) {
    if (this._play('flesh', { vol: 0.6 * vol, rate: rnd(0.75, 1.15), wet: 0.12 })) return;
    this._noise({ dur: 0.22, type: 'bandpass', f0: 900, f1: 400, q: 3, gain: 0.25 * vol, wet: 0.1 });
  }

  slam() {
    const a = this._play('boom', { vol: 1, rate: rnd(0.8, 0.95), wet: 0.4, maxVoices: 3 });
    const b = this._play('debris', { vol: 0.7, rate: rnd(0.7, 0.9), wet: 0.35, delay: 0.02 });
    if (a || b) {
      this._play('stones', { vol: 0.45, rate: rnd(0.8, 1.0), wet: 0.4, delay: rnd(0.12, 0.25), panVar: 0.6 });
      this._tone({ type: 'sine', f0: 80, f1: 25, dur: 0.7, gain: 0.55, wet: 0.2 });
      this.duck(0.55, 0.3, 0.9);
      return;
    }
    this._tone({ type: 'sine', f0: 90, f1: 25, dur: 0.9, gain: 0.9, wet: 0.4 });
    this._noise({ dur: 0.7, type: 'lowpass', f0: 1200, f1: 80, gain: 0.6, wet: 0.5 });
  }

  playerHurt() {
    const a = this._play('pHurt', { vol: 0.8, rate: rnd(0.95, 1.05), wet: 0.12, cooldown: 0.25, maxVoices: 1 });
    const b = this._play('punch', { vol: 0.6, rate: rnd(0.75, 0.9), wet: 0.1 });
    if (a || b) {
      this._play('armor', { vol: 0.35, rate: rnd(0.8, 1.0), wet: 0.05 });
      this.duck(0.3, 0.1, 0.4);
      return;
    }
    this._tone({ type: 'sawtooth', f0: 180, f1: 90, dur: 0.25, gain: 0.25, dist: true, wet: 0.2 });
    this._noise({ dur: 0.15, type: 'lowpass', f0: 1500, f1: 200, gain: 0.4 });
  }

  dodge() {
    const a = this._play('cloth', { vol: 0.6, rate: rnd(0.8, 1.0), wet: 0.05 });
    const b = this._play('swingLight', { vol: 0.3, rate: rnd(0.55, 0.7), wet: 0.05, cooldown: 0 });
    if (a || b) {
      this._play('armor', { vol: 0.4, rate: rnd(0.9, 1.1), delay: 0.12, wet: 0.05 });
      if (Math.random() < 0.35) this._play('pGrunt', { vol: 0.35, rate: rnd(0.95, 1.05), wet: 0.05, cooldown: 0.5 });
      this._play('step', { vol: 0.5, rate: rnd(0.8, 0.95), delay: 0.32, wet: 0.05 });
      return;
    }
    this._noise({ dur: 0.25, type: 'highpass', f0: 1200, f1: 3000, gain: 0.12, attack: 0.04, wet: 0.05 });
  }

  /** Footstep on stone. heavy = sprint / landing / armoured stomp. Rate-limited, safe to call every step. */
  footstep(heavy = false) {
    const ok = this._play(heavy ? 'stepHeavy' : 'step', { vol: heavy ? 0.5 : 0.32, rate: rnd(0.85, 1.05), wet: 0.06, cooldown: 0.08, maxVoices: 2 });
    if (ok) {
      if (heavy || Math.random() < 0.35) this._play('armor', { vol: heavy ? 0.22 : 0.12, rate: rnd(0.9, 1.15), wet: 0.03, cooldown: 0.1 });
      return;
    }
    this._noise({ dur: 0.06, type: 'lowpass', f0: heavy ? 700 : 1400, f1: 120, gain: heavy ? 0.18 : 0.08, wet: 0.05 });
  }

  /** Giant creature footstep / ground thud (Gravebound, bosses). */
  stomp(scale = 1) {
    if (this._play('stomp', { vol: 0.6 * scale, rate: rnd(0.6, 0.8) / Math.max(0.6, scale), lowpass: 900, wet: 0.3, cooldown: 0.12 })) {
      if (scale > 1.2) this._play('boom', { vol: 0.35 * scale, rate: rnd(0.75, 0.9), lowpass: 400, wet: 0.3, maxLen: 0.8 });
      return;
    }
    this._tone({ type: 'sine', f0: 70, f1: 30, dur: 0.3, gain: 0.4 * scale, wet: 0.3 });
  }

  rage() {
    const a = this._play('roar', { vol: 0.9, rate: rnd(0.62, 0.72), wet: 0.6, lowpass: 3500 });
    if (a) {
      this._play('pGrunt', { vol: 0.7, rate: 0.8, wet: 0.4, cooldown: 0 });
      this._play('subdrop', { vol: 0.9, wet: 0.3 });
      this._play('boomDist', { vol: 0.7, rate: 0.9, wet: 0.5, delay: 0.05 });
      this._play('thunder', { vol: 0.45, rate: rnd(0.9, 1.1), wet: 0.4, delay: 0.1, maxLen: 3 });
      this._tone({ type: 'sawtooth', f0: 60, f1: 120, dur: 1.0, gain: 0.18, dist: true, wet: 0.6 });
      this.duck(0.6, 0.6, 1.2);
      return;
    }
    this._tone({ type: 'sawtooth', f0: 60, f1: 120, dur: 1.2, gain: 0.5, dist: true, wet: 0.6 });
    this._tone({ type: 'square', f0: 90, f1: 180, dur: 1.0, gain: 0.25, dist: true, wet: 0.6 });
    this._noise({ dur: 1.0, type: 'bandpass', f0: 300, f1: 1200, q: 2, gain: 0.3, wet: 0.6 });
  }

  heartbeat() {
    if (this._play('heartbeat', { vol: 0.95, rate: rnd(0.95, 1.05), volVar: 0.1, wet: 0, cooldown: 0.3, maxVoices: 1 })) return;
    this._tone({ type: 'sine', f0: 65, f1: 35, dur: 0.16, gain: 0.8, wet: 0 });
    this._tone({ type: 'sine', f0: 60, f1: 30, dur: 0.2, gain: 0.6, wet: 0, delay: 0.22 });
  }

  // ---------- creatures ---------------------------------------------------------
  screech(pitch = 1) {
    // pitch: 0.6 (boss) .. 1.6 (wraith); recorded screams are re-pitched around that.
    const rate = clamp(0.5 + pitch * 0.45, 0.5, 1.35);
    if (this._play('screech', { vol: 0.55, rate, wet: 0.45, cooldown: 0.12, maxVoices: 3, panVar: 0.3 })) return;
    const f = 700 * pitch * (0.85 + Math.random() * 0.3);
    this._tone({ type: 'sawtooth', f0: f, f1: f * 1.6, dur: 0.5, gain: 0.12, attack: 0.02, dist: true, wet: 0.4, vibrato: 60 });
    this._noise({ dur: 0.5, type: 'bandpass', f0: 2000 * pitch, f1: 3500 * pitch, q: 4, gain: 0.12, wet: 0.4 });
  }

  growl(pitch = 1) {
    // pitch: 0.45 (boss) .. 0.9 (ghoul)
    const big = pitch < 0.6;
    const ok = big
      ? this._play('growlBig', { vol: 0.85, rate: rnd(0.6, 0.75), wet: 0.45, lowpass: 2500, maxLen: 2.2 })
      : this._play('growl', { vol: 0.6, rate: clamp(0.45 + pitch * 0.6, 0.5, 1.2), wet: 0.35, cooldown: 0.15, maxVoices: 3, panVar: 0.3 });
    if (ok) return;
    const f = 85 * pitch * (0.9 + Math.random() * 0.2);
    this._tone({ type: 'sawtooth', f0: f, f1: f * 0.7, dur: 0.6, gain: 0.25, attack: 0.05, dist: true, wet: 0.35, vibrato: 8 });
    this._noise({ dur: 0.6, type: 'lowpass', f0: 600 * pitch, f1: 200, gain: 0.15, attack: 0.05, wet: 0.3 });
  }

  roar(pitch = 1, dur = 1.8) {
    // pitch 0.4..1.1, dur 1..3.2 s. Bosses get a second, lower layer and a sub boom.
    const rate = clamp(0.42 + pitch * 0.5, 0.45, 1.1);
    const ok = this._play('roar', { vol: 0.95, rate, wet: 0.65, lowpass: 5000, maxVoices: 2 });
    if (ok) {
      if (dur > 1.4 || pitch < 0.7) this._play('growlBig', { vol: 0.7, rate: rate * 0.85, wet: 0.7, lowpass: 1800, delay: 0.05, maxLen: Math.min(dur, 2.8) });
      if (pitch < 0.7) { this._play('boomDist', { vol: 0.6, rate: 0.85, wet: 0.5 }); this.duck(0.5, Math.min(dur, 2), 1.2); }
      return;
    }
    const f = 120 * pitch;
    this._tone({ type: 'sawtooth', f0: f * 1.4, f1: f * 0.45, dur, gain: 0.5, attack: 0.15, dist: true, wet: 0.7, vibrato: 10 });
    this._tone({ type: 'square', f0: f * 0.7, f1: f * 0.3, dur, gain: 0.3, attack: 0.2, dist: true, wet: 0.7, vibrato: 6 });
    this._noise({ dur, type: 'bandpass', f0: 700 * pitch, f1: 200, q: 1.2, gain: 0.45, attack: 0.15, wet: 0.7 });
  }

  enemyDeath(pitch = 1) {
    // pitch: 1.2 small, 0.6 large, 0.4 boss
    const ok = this._play('death', { vol: 0.75, rate: clamp(0.45 + pitch * 0.45, 0.5, 1.15), wet: 0.45, cooldown: 0.06, maxVoices: 3, panVar: 0.3 });
    if (ok) {
      this._play('flesh', { vol: 0.5, rate: rnd(0.7, 0.95), delay: 0.04, wet: 0.15 });
      if (pitch < 0.8) this._play('debris', { vol: 0.45, rate: rnd(0.6, 0.8), delay: 0.35, wet: 0.35 });
      if (pitch < 0.5) { this._play('boomDist', { vol: 0.8, rate: 0.8, wet: 0.6, delay: 0.2 }); this._play('rumble', { vol: 0.6, rate: 0.8, delay: 0.3, wet: 0.5, maxLen: 3 }); }
      return;
    }
    this._tone({ type: 'sawtooth', f0: 300 * pitch, f1: 60 * pitch, dur: 0.8, gain: 0.18, attack: 0.02, dist: true, wet: 0.5, vibrato: 30 });
    this._noise({ dur: 0.4, type: 'lowpass', f0: 800, f1: 100, gain: 0.3, delay: 0.05 });
  }

  bolt() {
    if (this._play('bolt', { vol: 0.5, rate: rnd(0.7, 0.95), wet: 0.55, cooldown: 0.1 })) {
      this._play('whisper', { vol: 0.2, rate: rnd(1.2, 1.5), wet: 0.6, cooldown: 0 });
      return;
    }
    this._tone({ type: 'triangle', f0: 900, f1: 300, dur: 0.4, gain: 0.12, wet: 0.5, vibrato: 80 });
  }

  spit() {
    if (this._play('spit', { vol: 0.75, rate: rnd(0.55, 0.75), wet: 0.3 })) {
      this._play('mud', { vol: 0.5, rate: rnd(0.7, 0.9), delay: 0.04, wet: 0.2 });
      return;
    }
    this._noise({ dur: 0.3, type: 'bandpass', f0: 500, f1: 1500, q: 2, gain: 0.3, wet: 0.3 });
    this._tone({ type: 'sine', f0: 200, f1: 80, dur: 0.2, gain: 0.3 });
  }

  eruption() {
    const a = this._play('debris', { vol: 0.75, rate: rnd(0.6, 0.8), wet: 0.4, cooldown: 0.05 });
    if (a) {
      this._play('mud', { vol: 0.65, rate: rnd(0.55, 0.75), wet: 0.3 });
      this._play('boom', { vol: 0.45, rate: rnd(1.1, 1.3), wet: 0.3, maxLen: 0.5 });
      if (Math.random() < 0.5) this._play('fireBurst', { vol: 0.35, rate: rnd(0.6, 0.8), wet: 0.35, maxLen: 1 });
      return;
    }
    this._noise({ dur: 0.5, type: 'lowpass', f0: 3000, f1: 150, gain: 0.45, wet: 0.4 });
    this._tone({ type: 'sawtooth', f0: 120, f1: 50, dur: 0.4, gain: 0.2, dist: true, wet: 0.3 });
  }

  spawnRise() {
    const a = this._play('rumble', { vol: 0.6, rate: rnd(0.8, 1.0), wet: 0.5, attack: 0.2, maxLen: 1.8, cooldown: 0.3 });
    if (a) {
      this._play('stones', { vol: 0.45, rate: rnd(0.6, 0.8), wet: 0.4, delay: 0.15, lowpass: 2500 });
      this._play('mud', { vol: 0.4, rate: rnd(0.5, 0.7), wet: 0.3, delay: 0.35 });
      return;
    }
    this._noise({ dur: 0.9, type: 'lowpass', f0: 300, f1: 900, gain: 0.2, attack: 0.3, wet: 0.5 });
  }

  /** Thunder clap for lightning strikes. intensity 0..1.5 */
  thunder(intensity = 1) {
    const i = clamp(intensity, 0.2, 1.5);
    if (this._play('thunder', { vol: 0.45 + i * 0.35, rate: rnd(0.8, 1.05), wet: 0.5, delay: rnd(0.05, 0.4), panVar: 0.6, maxLen: 6, cooldown: 0.8, bus: this.ambBus })) return;
    this._noise({ dur: 2.5, type: 'lowpass', f0: 800, f1: 60, gain: 0.35 * i, attack: 0.02, wet: 0.8, delay: 0.1 });
    this._tone({ type: 'sine', f0: 55, f1: 28, dur: 2, gain: 0.4 * i, wet: 0.6, delay: 0.1 });
  }

  /** Horror stinger: short orchestral / bowed riser for jump scares and spawns behind the player. */
  stinger() {
    if (this._play('stinger', { vol: 0.55, rate: rnd(0.85, 1.0), wet: 0.6, cooldown: 1.5, maxLen: 3.5 })) return;
    this._tone({ type: 'sawtooth', f0: 220, f1: 330, dur: 1.2, gain: 0.08, attack: 0.4, dist: true, wet: 0.9, vibrato: 30 });
  }

  /** Menu / button click. */
  uiClick() {
    if (this._play('ui', { vol: 0.5, rate: rnd(0.9, 1.1), wet: 0, panVar: 0, cooldown: 0.02 })) return;
    this._noise({ dur: 0.03, type: 'highpass', f0: 3000, f1: 3000, gain: 0.15, wet: 0 });
  }

  bossIntro() {
    this.setBoss(true);
    const g = this._play('gong', { vol: 0.9, rate: rnd(0.75, 0.85), wet: 0.8, maxLen: 6 });
    if (g) {
      this._play('cymbalSwell', { vol: 0.5, rate: 0.8, wet: 0.7, maxLen: 6 });
      this._play('boomDist', { vol: 0.9, rate: 0.75, wet: 0.6 });
      this._play('thunder', { vol: 0.7, wet: 0.5, delay: 0.1, maxLen: 6, cooldown: 0 });
      this._play('roar', { vol: 1, rate: 0.62, wet: 0.75, delay: 0.6, lowpass: 4000, cooldown: 0 });
      this._play('growlBig', { vol: 0.8, rate: 0.6, wet: 0.75, delay: 0.75, lowpass: 1500, maxLen: 3 });
      this._tone({ type: 'sine', f0: 40, f1: 28, dur: 3.5, gain: 0.5, attack: 0.5, wet: 0.6 });
      this.duck(0.7, 2.5, 2);
      return;
    }
    this.roar(0.55, 3.2);
    this._tone({ type: 'sine', f0: 40, f1: 28, dur: 4, gain: 0.9, attack: 0.5, wet: 0.6 });
    this._bellSynth();
  }

  // ---------- the Cinder Wyrm ------------------------------------------------------
  /** Colossal dragon roar: re-pitched roars layered with a sub drop and distant boom. k 0.5..1.5 */
  dragonRoar(k = 1, dur = 2.6) {
    const ok = this._play('roar', { vol: 1, rate: rnd(0.46, 0.52), wet: 0.8, lowpass: 4200, maxVoices: 3, cooldown: 0 });
    if (ok) {
      this._play('growlBig', { vol: 0.9, rate: rnd(0.45, 0.52), wet: 0.75, lowpass: 1500, delay: 0.06, maxLen: dur, cooldown: 0 });
      this._play('roar', { vol: 0.55, rate: rnd(0.36, 0.4), wet: 0.9, lowpass: 1200, delay: 0.12, cooldown: 0 });
      if (k > 0.8) { this._play('subdrop', { vol: 0.8 * k, wet: 0.3 }); this._play('boomDist', { vol: 0.6 * k, rate: 0.75, wet: 0.6, delay: 0.1 }); }
      this._tone({ type: 'sine', f0: 48, f1: 30, dur: dur * 0.9, gain: 0.35 * k, attack: 0.25, wet: 0.4 });
      this.duck(0.65, Math.min(2.5, dur), 1.4);
      return;
    }
    this.roar(0.4, dur);
  }

  /** A great leathery wingbeat. k = strength */
  wingFlap(k = 1) {
    const ok = this._play('swingHeavy', { vol: 0.75 * k, rate: rnd(0.3, 0.38), lowpass: 1100, wet: 0.35, cooldown: 0.12, maxVoices: 2 });
    if (ok) {
      this._play('cloth', { vol: 0.6 * k, rate: rnd(0.35, 0.45), lowpass: 2000, wet: 0.25, cooldown: 0.1 });
      this._tone({ type: 'sine', f0: 70, f1: 32, dur: 0.35, gain: 0.3 * k, wet: 0.2 });
      return;
    }
    this._noise({ dur: 0.45, type: 'lowpass', f0: 600, f1: 120, gain: 0.35 * k, attack: 0.08, wet: 0.3 });
    this._tone({ type: 'sine', f0: 70, f1: 32, dur: 0.35, gain: 0.35 * k, wet: 0.2 });
  }

  /** Roaring torrent of fire lasting `dur` seconds. */
  fireBreath(dur = 2.4) {
    let t = 0;
    let any = false;
    while (t < dur) {
      any = this._play('fireBurst', { vol: 0.8, rate: rnd(0.5, 0.62), wet: 0.4, delay: t, maxLen: 1.4, cooldown: 0, maxVoices: 6 }) || any;
      t += 0.55;
    }
    this._play('ambFire', { vol: 0.7, rate: 1.4, wet: 0.3, maxLen: dur + 0.3, attack: 0.15, cooldown: 0 });
    // the roar of the torrent itself (always: gives the burst a continuous body)
    this._noise({ dur, type: 'bandpass', f0: 600, f1: 350, q: 0.6, gain: any ? 0.22 : 0.4, attack: 0.12, wet: 0.35 });
    this._noise({ dur, type: 'lowpass', f0: 260, f1: 160, gain: any ? 0.25 : 0.4, attack: 0.1, wet: 0.2 });
  }

  /** Inhale before the breath: rising, sucking rush. */
  fireInhale(dur = 0.9) {
    this._noise({ dur, type: 'bandpass', f0: 250, f1: 1600, q: 1.2, gain: 0.3, attack: dur * 0.8, wet: 0.4 });
    this._play('breath', { vol: 0.8, rate: 0.5, wet: 0.5, cooldown: 0 });
  }

  fireball() {
    if (this._play('fireBurst', { vol: 0.75, rate: rnd(0.75, 0.95), wet: 0.4, maxLen: 1.2, cooldown: 0.05 })) {
      this._play('bolt', { vol: 0.35, rate: rnd(0.45, 0.6), wet: 0.4, cooldown: 0 });
      return;
    }
    this._noise({ dur: 0.6, type: 'bandpass', f0: 300, f1: 900, q: 1, gain: 0.35, wet: 0.4 });
  }

  /** Time bends: heavy whoosh down into slow motion. */
  slowIn() {
    this._tone({ type: 'sine', f0: 220, f1: 45, dur: 0.9, gain: 0.4, wet: 0.6 });
    this._noise({ dur: 0.9, type: 'lowpass', f0: 4000, f1: 300, gain: 0.25, attack: 0.02, wet: 0.7 });
    this._play('cymbalSwell', { vol: 0.35, rate: 0.6, wet: 0.9, maxLen: 2.2, cooldown: 0 });
    this.duck(0.75, 0.8, 1.0);
  }

  slowOut() {
    this._noise({ dur: 0.45, type: 'bandpass', f0: 300, f1: 2400, q: 1, gain: 0.18, attack: 0.3, wet: 0.5 });
  }

  /** The killing blow of an execution: ringing steel, a wet impact, a deep boom. */
  execute() {
    this._play('blade', { vol: 0.9, rate: rnd(0.6, 0.7), wet: 0.7, cooldown: 0 });
    this._play('swingMetal', { vol: 0.7, rate: 0.6, wet: 0.7, cooldown: 0 });
    this._play('flesh', { vol: 0.9, rate: 0.55, wet: 0.4, cooldown: 0 });
    this._play('boomDist', { vol: 0.9, rate: 0.7, wet: 0.6, cooldown: 0, delay: 0.03 });
    this._tone({ type: 'sine', f0: 110, f1: 28, dur: 1.2, gain: 0.6, wet: 0.5 });
    this.duck(0.8, 0.6, 1.5);
  }

  dragonDeath() {
    this._play('roar', { vol: 1, rate: 0.38, wet: 0.9, lowpass: 2500, cooldown: 0 });
    this._play('death', { vol: 0.9, rate: 0.45, wet: 0.8, delay: 0.4, cooldown: 0 });
    this._play('rumble', { vol: 0.9, rate: 0.7, wet: 0.6, delay: 1.6, maxLen: 4, cooldown: 0 });
    this._play('boomDist', { vol: 1, rate: 0.6, wet: 0.7, delay: 2.2, cooldown: 0 });
    this._tone({ type: 'sine', f0: 60, f1: 22, dur: 4, gain: 0.5, attack: 0.3, wet: 0.6 });
  }

  victory() {
    this.setBoss(false);
    if (this._play('gong', { vol: 0.75, rate: rnd(0.95, 1.05), wet: 0.9, maxLen: 7, cooldown: 0 })) {
      this._play('cymbalBow', { vol: 0.35, wet: 0.9, delay: 0.3, maxLen: 6 });
      for (const [f, d] of [[146.8, 0], [220, 0.25], [293.7, 0.5]]) {
        this._tone({ type: 'sawtooth', f0: f, f1: f, dur: 2.5, gain: 0.035, attack: 0.3, wet: 0.9, delay: d });
      }
      return;
    }
    for (const [f, d] of [[146.8, 0], [220, 0.25], [293.7, 0.5]]) {
      this._tone({ type: 'sawtooth', f0: f, f1: f, dur: 2.5, gain: 0.08, attack: 0.3, wet: 0.9, delay: d });
    }
  }

  playerDeath() {
    // Let the music die with the hero.
    this._duckBase = 0.15;
    if (this.musicDuck) { const t = this.ctx.currentTime; this.musicDuck.gain.cancelScheduledValues(t); this.musicDuck.gain.setTargetAtTime(0.15, t, 1.2); }
    if (this._play('pDeath', { vol: 0.9, rate: rnd(0.9, 1.0), wet: 0.4, cooldown: 0 })) {
      this._play('flesh', { vol: 0.6, rate: 0.7, wet: 0.2 });
      this._play('gong', { vol: 0.6, rate: 0.55, wet: 1, delay: 0.5, maxLen: 7, cooldown: 0 });
      this._play('cymbalBow', { vol: 0.3, rate: 0.7, wet: 1, delay: 0.8, maxLen: 6 });
      this._tone({ type: 'sine', f0: 200, f1: 30, dur: 3, gain: 0.3, wet: 0.9 });
      this.whisper();
      return;
    }
    this._tone({ type: 'sine', f0: 200, f1: 30, dur: 3, gain: 0.6, wet: 0.9 });
    this.whisper();
    this._bellSynth();
  }
}
