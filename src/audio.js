// Procedural spatial audio engine (Web Audio). Every sound is synthesised at
// runtime: explosions, glass, concrete, collapse rumble, wind, ocean, thunder,
// sirens, car alarms, weapon fire, ambience and a menu soundtrack.
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.loops = new Set();
    this.listenerPos = new THREE.Vector3();
    this.enabled = false;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.settings.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.3;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.connect(this.master);
    this.amb = ctx.createGain(); this.amb.gain.value = 0.8; this.amb.connect(this.master);
    this.musicBus = ctx.createGain(); this.musicBus.gain.value = this.settings.musicVolume * 0.5; this.musicBus.connect(this.master);
    const mk = (type) => {
      const len = ctx.sampleRate * 3;
      const b = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = b.getChannelData(0);
      let last = 0, b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (type === 'white') d[i] = w;
        else if (type === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
        else { b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
      }
      return b;
    };
    this.noise = { white: mk('white'), brown: mk('brown'), pink: mk('pink') };
    this.enabled = true;
    this.startAmbience();
  }

  setVolume(v) { if (this.master) this.master.gain.value = v; }
  setMusicVolume(v) { if (this.musicBus) this.musicBus.gain.value = v * 0.5; }

  // ---------------------------------------------------------------- building blocks
  _src(type, loop = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise[type];
    s.loop = loop;
    s.loopStart = Math.random() * 2;
    return s;
  }

  _panner(pos, ref = 12, rolloff = 1.1) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = rolloff;
    p.maxDistance = 4000;
    if (pos) this._setPos(p, pos);
    return p;
  }

  _setPos(p, pos) {
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; }
    else p.setPosition(pos.x, pos.y, pos.z);
  }

  _out(pos, opts = {}) {
    const g = this.ctx.createGain();
    g.gain.value = opts.volume ?? 1;
    if (pos && opts.spatial !== false) {
      const p = this._panner(pos, opts.ref ?? 14, opts.rolloff ?? 1.0);
      g.connect(p).connect(opts.bus || this.sfx);
    } else g.connect(opts.bus || this.sfx);
    return g;
  }

  _env(gainNode, t0, a, peak, decay, end = 0.0001) {
    const g = gainNode.gain;
    g.setValueAtTime(0.0001, t0);
    g.exponentialRampToValueAtTime(peak, t0 + a);
    g.exponentialRampToValueAtTime(end, t0 + a + decay);
  }

  // ---------------------------------------------------------------- one-shots
  play(name, pos = null, opts = {}) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    let t0 = ctx.currentTime + 0.005;
    if (pos && opts.spatial !== false) {
      const d = this.listenerPos.distanceTo(pos);
      if (d > 2500) return;
      if (name === 'explosion' || name === 'collapse') t0 += Math.min(2.0, d / 343);
    }
    const out = this._out(pos, opts);
    const fn = this['s_' + name];
    if (fn) fn.call(this, out, t0, opts);
  }

  s_explosion(out, t0, o) {
    const ctx = this.ctx, size = o.size ?? 1;
    const dur = 1.6 + size * 1.2;
    const n = this._src('brown');
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4000, t0); lp.frequency.exponentialRampToValueAtTime(120, t0 + dur);
    const g = ctx.createGain(); this._env(g, t0, 0.008, 2.2, dur);
    n.connect(lp).connect(g).connect(out); n.start(t0); n.stop(t0 + dur + 0.1);
    const osc = ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(90, t0); osc.frequency.exponentialRampToValueAtTime(28, t0 + 0.9);
    const og = ctx.createGain(); this._env(og, t0, 0.005, 2.5 * Math.min(1.5, size), 1.1);
    osc.connect(og).connect(out); osc.start(t0); osc.stop(t0 + 1.3);
    const c = this._src('white');
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
    const cg = ctx.createGain(); this._env(cg, t0, 0.002, 1.0, 0.25);
    c.connect(hp).connect(cg).connect(out); c.start(t0); c.stop(t0 + 0.35);
  }

  s_glass(out, t0) {
    const ctx = this.ctx;
    const n = this._src('white');
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3500;
    const g = ctx.createGain(); this._env(g, t0, 0.002, 0.6, 0.35);
    n.connect(hp).connect(g).connect(out); n.start(t0); n.stop(t0 + 0.4);
    for (let i = 0; i < 9; i++) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.value = 2500 + Math.random() * 5000;
      const og = ctx.createGain(); const st = t0 + Math.random() * 0.3;
      this._env(og, st, 0.001, 0.12, 0.08 + Math.random() * 0.25);
      o.connect(og).connect(out); o.start(st); o.stop(st + 0.4);
    }
  }

  s_concrete(out, t0) {
    const ctx = this.ctx;
    for (let i = 0; i < 4; i++) {
      const st = t0 + i * (0.03 + Math.random() * 0.06);
      const n = this._src('white');
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500 + Math.random() * 1200; bp.Q.value = 1.2;
      const g = ctx.createGain(); this._env(g, st, 0.002, 0.9, 0.06 + Math.random() * 0.08);
      n.connect(bp).connect(g).connect(out); n.start(st); n.stop(st + 0.2);
    }
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t0); o.frequency.exponentialRampToValueAtTime(45, t0 + 0.25);
    const og = ctx.createGain(); this._env(og, t0, 0.003, 0.8, 0.3);
    o.connect(og).connect(out); o.start(t0); o.stop(t0 + 0.4);
  }

  s_collapse(out, t0) {
    const ctx = this.ctx;
    const dur = 5.5;
    const n = this._src('brown');
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(2.4, t0 + 0.6); g.gain.setValueAtTime(2.0, t0 + 2.5); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    n.connect(lp).connect(g).connect(out); n.start(t0); n.stop(t0 + dur);
    for (let i = 0; i < 14; i++) this.s_concrete(out, t0 + Math.random() * 3.5);
    const o = ctx.createOscillator(); o.frequency.value = 38;
    const og = ctx.createGain(); this._env(og, t0, 0.4, 1.4, 4);
    o.connect(og).connect(out); o.start(t0); o.stop(t0 + 4.6);
  }

  s_thunder(out, t0) {
    const ctx = this.ctx;
    const c = this._src('white');
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400;
    const cg = ctx.createGain(); this._env(cg, t0, 0.003, 1.2, 0.35);
    c.connect(bp).connect(cg).connect(out); c.start(t0); c.stop(t0 + 0.5);
    const n = this._src('brown');
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t0); lp.frequency.exponentialRampToValueAtTime(90, t0 + 5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    for (let i = 0; i < 6; i++) g.gain.exponentialRampToValueAtTime(1.0 + Math.random() * 2, t0 + 0.2 + i * 0.5 + Math.random() * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 6);
    n.connect(lp).connect(g).connect(out); n.start(t0); n.stop(t0 + 6);
  }

  _tone(out, t0, type, f0, f1, dur, vol = 0.5) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = ctx.createGain(); this._env(g, t0, 0.005, vol, dur);
    o.connect(g).connect(out); o.start(t0); o.stop(t0 + dur + 0.05);
  }

  _whoosh(out, t0, f0, f1, dur, vol = 0.8, q = 2) {
    const ctx = this.ctx;
    const n = this._src('pink');
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t0); bp.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ctx.createGain(); this._env(g, t0, dur * 0.3, vol, dur * 0.7);
    n.connect(bp).connect(g).connect(out); n.start(t0); n.stop(t0 + dur + 0.05);
  }

  s_fire_blackhole(out, t0) { this._tone(out, t0, 'sine', 500, 35, 1.0, 0.8); this._tone(out, t0, 'sawtooth', 120, 30, 0.8, 0.15); this._whoosh(out, t0, 3000, 200, 0.9, 0.5); }
  s_fire_tornado(out, t0) { this._whoosh(out, t0, 200, 2500, 0.7, 1.0, 1.5); this._tone(out, t0, 'triangle', 300, 900, 0.4, 0.2); }
  s_fire_tsunami(out, t0) { this._tone(out, t0, 'sine', 70, 50, 1.2, 0.9); this._tone(out, t0 + 0.1, 'sine', 105, 70, 1.0, 0.5); this._whoosh(out, t0, 400, 150, 1.2, 0.7); }
  s_fire_meteor(out, t0) { for (let i = 0; i < 3; i++) this._tone(out, t0 + i * 0.12, 'square', 1250, 1250, 0.07, 0.12); this._whoosh(out, t0 + 0.35, 300, 3000, 0.6, 0.5); }
  s_fire_explosion(out, t0) { this._tone(out, t0, 'sine', 160, 45, 0.18, 1.0); this._whoosh(out, t0, 1500, 400, 0.2, 0.5, 1); }
  s_fire_spawner(out, t0) { this._tone(out, t0, 'sine', 600, 1400, 0.12, 0.4); this._tone(out, t0 + 0.05, 'sine', 900, 1800, 0.1, 0.25); }
  s_switch(out, t0) { this._tone(out, t0, 'square', 1800, 1800, 0.025, 0.12); this._tone(out, t0 + 0.04, 'sine', 300, 900, 0.18, 0.2); }
  s_empty(out, t0) { this._tone(out, t0, 'sawtooth', 90, 70, 0.2, 0.25); }
  s_ui(out, t0) { this._tone(out, t0, 'sine', 1200, 1500, 0.05, 0.12); }
  s_uiHover(out, t0) { this._tone(out, t0, 'sine', 900, 950, 0.03, 0.05); }
  s_spawn(out, t0) { this._tone(out, t0, 'sine', 300, 1200, 0.25, 0.35); this._whoosh(out, t0, 800, 4000, 0.3, 0.3); }
  s_honk(out, t0) { this._tone(out, t0, 'square', 420, 420, 0.35, 0.15); this._tone(out, t0, 'square', 520, 520, 0.35, 0.1); }
  s_splash(out, t0) { this._whoosh(out, t0, 1200, 400, 0.8, 0.9, 0.8); }

  fireCrackle(pos) {
    if (!this.enabled || this.listenerPos.distanceTo(pos) > 90) return;
    const out = this._out(pos, { volume: 0.5, ref: 6 });
    const t0 = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const st = t0 + Math.random() * 0.4;
      const n = this._src('white');
      const hp = this.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1500 + Math.random() * 2000;
      const g = this.ctx.createGain(); this._env(g, st, 0.001, 0.5, 0.015 + Math.random() * 0.02);
      n.connect(hp).connect(g).connect(out); n.start(st); n.stop(st + 0.06);
    }
    const n = this._src('brown');
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const g = this.ctx.createGain(); this._env(g, t0, 0.2, 0.3, 0.8);
    n.connect(lp).connect(g).connect(out); n.start(t0); n.stop(t0 + 1.1);
  }

  // ---------------------------------------------------------------- loops attached to objects
  loop(name, object, opts = {}) {
    if (!this.enabled) return null;
    const ctx = this.ctx;
    const gain = ctx.createGain(); gain.gain.value = 0.0001;
    const panner = object ? this._panner(object.position, opts.ref ?? 30, opts.rolloff ?? 0.9) : null;
    if (panner) gain.connect(panner).connect(opts.bus || this.sfx); else gain.connect(opts.bus || this.amb);
    const nodes = [];
    const src = (type) => { const s = this._src(type, true); nodes.push(s); return s; };
    const osc = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; nodes.push(o); return o; };
    const lfo = (f, amt, target) => { const o = osc('sine', f); const g = ctx.createGain(); g.gain.value = amt; o.connect(g).connect(target); return o; };
    const filt = (type, f, q = 1) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    let vol = opts.volume ?? 1;
    switch (name) {
      case 'wind': {
        const n = src('pink'); const bp = filt('bandpass', 500, 0.8);
        lfo(0.17, 300, bp.frequency);
        const n2 = src('brown'); const lp = filt('lowpass', 180);
        const g2 = ctx.createGain(); g2.gain.value = 2.5;
        n.connect(bp).connect(gain); n2.connect(lp).connect(g2).connect(gain);
        const howl = osc('sine', 260); const hg = ctx.createGain(); hg.gain.value = 0.05; lfo(0.3, 60, howl.frequency); howl.connect(hg).connect(gain);
        vol *= 1.6; break;
      }
      case 'ocean': {
        const n = src('brown'); const lp = filt('lowpass', 700);
        const sw = ctx.createGain(); sw.gain.value = 1.4; lfo(0.12, 0.8, sw.gain);
        n.connect(lp).connect(sw).connect(gain);
        const n2 = src('white'); const bp = filt('bandpass', 2500, 0.5); const g2 = ctx.createGain(); g2.gain.value = 0.15;
        n2.connect(bp).connect(g2).connect(gain); vol *= 1.6; break;
      }
      case 'blackhole': {
        const a = osc('sine', 38), b = osc('sine', 39.7), c = osc('triangle', 76);
        const cg = ctx.createGain(); cg.gain.value = 0.25;
        a.connect(gain); b.connect(gain); c.connect(cg).connect(gain);
        const n = src('pink'); const bp = filt('bandpass', 300, 4); lfo(0.4, 220, bp.frequency);
        const ng = ctx.createGain(); ng.gain.value = 0.8; n.connect(bp).connect(ng).connect(gain);
        vol *= 1.3; break;
      }
      case 'meteor': {
        const n = src('pink'); const bp = filt('bandpass', 200, 1.2);
        bp.frequency.setValueAtTime(150, ctx.currentTime); bp.frequency.exponentialRampToValueAtTime(1800, ctx.currentTime + 3.4);
        n.connect(bp).connect(gain);
        const r = src('brown'); const lp = filt('lowpass', 250); const rg = ctx.createGain(); rg.gain.value = 2; r.connect(lp).connect(rg).connect(gain);
        vol *= 2; break;
      }
      case 'beam': {
        const a = osc('sawtooth', 110), b = osc('sawtooth', 111.5), c = osc('square', 220);
        const bp = filt('bandpass', 900, 2.5); lfo(7, 250, bp.frequency);
        const cg = ctx.createGain(); cg.gain.value = 0.2;
        a.connect(bp); b.connect(bp); c.connect(cg).connect(bp); bp.connect(gain);
        const n = src('white'); const hp = filt('highpass', 4000); const ng = ctx.createGain(); ng.gain.value = 0.25; n.connect(hp).connect(ng).connect(gain);
        vol *= 0.5; break;
      }
      case 'siren': {
        const o = osc('triangle', 950); lfo(0.28, 380, o.frequency);
        const o2 = osc('sine', 950 * 1.5); lfo(0.28, 570, o2.frequency);
        const g2 = ctx.createGain(); g2.gain.value = 0.3; o.connect(gain); o2.connect(g2).connect(gain);
        vol *= 0.35; break;
      }
      case 'alarm': {
        const o = osc('square', 1000);
        const sq = osc('square', 3); const sg = ctx.createGain(); sg.gain.value = 260; sq.connect(sg).connect(o.frequency);
        const lp = filt('lowpass', 2800); o.connect(lp).connect(gain); vol *= 0.18; break;
      }
      case 'rain': {
        const n = src('white'); const hp = filt('highpass', 900); const lp = filt('lowpass', 7000);
        n.connect(hp).connect(lp).connect(gain);
        const n2 = src('pink'); const lp2 = filt('lowpass', 400); const g2 = ctx.createGain(); g2.gain.value = 0.6; n2.connect(lp2).connect(g2).connect(gain);
        break;
      }
      case 'city': {
        const n = src('brown'); const lp = filt('lowpass', 320); n.connect(lp).connect(gain);
        const n2 = src('pink'); const bp = filt('bandpass', 1200, 0.4); const g2 = ctx.createGain(); g2.gain.value = 0.08; n2.connect(bp).connect(g2).connect(gain);
        break;
      }
      default: break;
    }
    for (const n of nodes) n.start();
    gain.gain.setTargetAtTime(vol, ctx.currentTime, 0.3);
    const h = {
      object, panner, gain, nodes, base: vol,
      setVolume: (v) => { gain.gain.setTargetAtTime(Math.max(0.0001, h.base * v), ctx.currentTime, 0.15); },
      stop: () => {
        if (h.stopped) return;
        h.stopped = true;
        gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.2);
        setTimeout(() => { for (const n of nodes) { try { n.stop(); } catch (e) { /* ignore */ } } gain.disconnect(); }, 900);
        this.loops.delete(h);
      },
    };
    this.loops.add(h);
    return h;
  }

  siren(object) { return this.loop('siren', object, { ref: 25 }); }
  alarm(object) { return this.loop('alarm', object, { ref: 10 }); }

  setRain(v) {
    if (!this.enabled) return;
    if (v > 0.02 && !this.rainLoop) this.rainLoop = this.loop('rain', null, { volume: 1 });
    if (this.rainLoop) this.rainLoop.setVolume(v * 0.5);
  }

  startAmbience() {
    this.cityLoop = this.loop('city', null, { volume: 0.25 });
  }

  // simple generative menu soundtrack: slow evolving minor pads
  startMusic() {
    if (!this.enabled || this.music) return;
    const ctx = this.ctx;
    const out = ctx.createGain(); out.gain.value = 0.0001; out.connect(this.musicBus);
    out.gain.setTargetAtTime(0.25, ctx.currentTime, 2);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 2;
    const lfoO = ctx.createOscillator(); lfoO.frequency.value = 0.05; const lfoG = ctx.createGain(); lfoG.gain.value = 500; lfoO.connect(lfoG).connect(lp.frequency); lfoO.start();
    lp.connect(out);
    const chords = [[45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 58], [40, 47, 52, 55]];
    const voices = [];
    for (let v = 0; v < 4; v++) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.detune.value = det;
        const g = ctx.createGain(); g.gain.value = 0.05;
        o.connect(g).connect(lp); o.start();
        voices.push({ o, v });
      }
    }
    const sub = ctx.createOscillator(); sub.type = 'sine'; const sg = ctx.createGain(); sg.gain.value = 0.15; sub.connect(sg).connect(out); sub.start();
    let ci = 0;
    const step = () => {
      const ch = chords[ci % chords.length]; ci++;
      const t = ctx.currentTime;
      for (const { o, v } of voices) o.frequency.setTargetAtTime(440 * Math.pow(2, (ch[v] - 69) / 12), t, 1.2);
      sub.frequency.setTargetAtTime(440 * Math.pow(2, (ch[0] - 12 - 69) / 12), t, 1.2);
    };
    step();
    const iv = setInterval(step, 8000);
    this.music = { stop: () => { clearInterval(iv); out.gain.setTargetAtTime(0.0001, ctx.currentTime, 1.0); setTimeout(() => { for (const { o } of voices) o.stop(); sub.stop(); lfoO.stop(); }, 4000); this.music = null; } };
  }

  stopMusic() { if (this.music) this.music.stop(); }

  update(camera) {
    if (!this.enabled) return;
    const l = this.ctx.listener;
    camera.getWorldPosition(_v);
    this.listenerPos.copy(_v);
    camera.getWorldDirection(_f);
    _u.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setTargetAtTime(_v.x, t, 0.02); l.positionY.setTargetAtTime(_v.y, t, 0.02); l.positionZ.setTargetAtTime(_v.z, t, 0.02);
      l.forwardX.setTargetAtTime(_f.x, t, 0.02); l.forwardY.setTargetAtTime(_f.y, t, 0.02); l.forwardZ.setTargetAtTime(_f.z, t, 0.02);
      l.upX.setTargetAtTime(_u.x, t, 0.02); l.upY.setTargetAtTime(_u.y, t, 0.02); l.upZ.setTargetAtTime(_u.z, t, 0.02);
    } else { l.setPosition(_v.x, _v.y, _v.z); l.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z); }
    for (const h of this.loops) {
      if (h.panner && h.object) { h.object.getWorldPosition(_v); this._setPos(h.panner, _v); }
    }
  }
}
