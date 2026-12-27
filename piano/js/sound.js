// All sound: sampled piano, metronome and a small synthesised backing band.
const SAMPLES = { 36: 'C2', 42: 'Fs2', 48: 'C3', 54: 'Fs3', 60: 'C4', 66: 'Fs4', 72: 'C5', 78: 'Fs5', 84: 'C6', 90: 'Fs6' };
const freq = (m) => 440 * 2 ** ((m - 69) / 12);

export class Sound {
  constructor() { this.buffers = new Map(); this.vol = { notes: 0.9, backing: 0.8, click: 0.8 }; }

  /** Must first be called from a tap: phones only allow sound after one. */
  async unlock() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      this.ctx = new C({ latencyHint: 'interactive' });
      this.out = this.ctx.createDynamicsCompressor();
      this.out.threshold.value = -14; this.out.ratio.value = 4;
      const room = this.ctx.createGain(); // headroom, so loud chords do not crackle
      room.gain.value = 0.85;
      this.out.connect(room).connect(this.ctx.destination);
      this.ctx.onstatechange = () => { if (this.ctx.state !== 'running') this.onlost?.(); };
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.begin();
    }
    this.load();
    // Wait a moment for the piano samples and the audio hardware, but never for long.
    const most = (p, ms) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms))]);
    if (this.ctx.state !== 'running') await most(this.ctx.resume().catch(() => {}), 1500);
    if (this.buffers.size < 10) await most(this.loading, 1500);
    return this.ctx.state === 'running';
  }

  load() {
    if (!this.loading) {
      this.loading = Promise.all(Object.entries(SAMPLES).map(async ([m, n]) => {
        try {
          const r = await fetch(new URL(`../sounds/${n}.mp3`, import.meta.url));
          const b = await this.ctx.decodeAudioData(await r.arrayBuffer());
          const d = b.getChannelData(0);
          let i = 0;
          while (i < d.length && Math.abs(d[i]) < 0.012) i++;
          this.buffers.set(+m, { b, at: Math.max(0, i / b.sampleRate - 0.003) });
        } catch { /* falls back to a synth tone */ }
      }));
    }
    this.loading.then(() => { if (this.buffers.size < 10) this.loading = null; }); // try again next time
    return this.loading;
  }

  get now() { return this.ctx ? this.ctx.currentTime : 0; }
  get latency() { return this.ctx ? Math.min(0.25, this.ctx.outputLatency || this.ctx.baseLatency || 0) : 0; }

  /** Start a new playing session; everything scheduled hangs off its buses. */
  begin() {
    this.stop();
    const c = this.ctx;
    const mk = (v) => { const g = c.createGain(); g.gain.value = v; g.connect(this.main); return g; };
    this.main = c.createGain();
    this.main.connect(this.out);
    this.bus = { notes: mk(this.vol.notes), backing: mk(this.vol.backing), click: mk(this.vol.click) };
    this.live = new Set();
  }

  stop(fade = 0.05) {
    if (!this.main) return;
    const m = this.main;
    const t = this.ctx.currentTime;
    m.gain.setValueAtTime(m.gain.value, t);
    m.gain.linearRampToValueAtTime(0, t + fade);
    const nodes = this.live;
    setTimeout(() => { for (const n of nodes) { try { n.stop(); } catch { /* already done */ } } m.disconnect(); }, fade * 1000 + 40);
    this.main = null;
  }

  /** End every backing sound now; new ones go to a fresh bus. */
  cutBacking() {
    if (!this.main) return;
    const old = this.bus.backing;
    old.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    setTimeout(() => old.disconnect(), 400);
    this.bus.backing = this.ctx.createGain();
    this.bus.backing.gain.value = this.vol.backing;
    this.bus.backing.connect(this.main);
  }

  mute(which, on) {
    if (this.main) this.bus[which].gain.setTargetAtTime(on ? 0 : this.vol[which], this.ctx.currentTime, 0.03);
  }

  track(node) { this.live.add(node); node.onended = () => this.live.delete(node); return node; }

  note(t, midi, dur, vel = 0.7) {
    if (!this.main) this.begin();
    const c = this.ctx;
    const g = c.createGain();
    g.connect(this.bus.notes);
    const end = t + Math.max(0.12, dur);
    let near = null;
    for (const k of this.buffers.keys()) if (near == null || Math.abs(k - midi) < Math.abs(near - midi)) near = k;
    if (near != null) {
      const s = this.track(c.createBufferSource());
      const { b, at } = this.buffers.get(near);
      s.buffer = b;
      s.playbackRate.value = 2 ** ((midi - near) / 12);
      s.connect(g);
      g.gain.setValueAtTime(vel * 1.6, t);
      g.gain.setValueAtTime(vel * 1.6, end);
      g.gain.exponentialRampToValueAtTime(0.001, end + 0.25);
      s.start(t, at);
      s.stop(end + 0.3);
    } else {
      const o = this.track(c.createOscillator());
      o.type = 'triangle'; o.frequency.value = freq(midi); o.connect(g);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.4, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, end + 0.2);
      o.start(t); o.stop(end + 0.25);
    }
  }

  click(t, strong) {
    if (!this.main) this.begin();
    const c = this.ctx;
    const o = this.track(c.createOscillator());
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(strong ? 1811.6 : 1209.1, t); // between two piano keys, so listening never takes it for a note
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(strong ? 0.5 : 0.32, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.07);
    o.connect(g).connect(this.bus.click);
    o.start(t); o.stop(t + 0.08);
  }

  band(t, e, speed) {
    const c = this.ctx;
    const to = this.bus.backing;
    const dur = (e.d || 0) / speed;
    if (e.k === 'pad') {
      const f = c.createBiquadFilter();
      f.type = 'lowpass'; f.Q.value = 0.4;
      f.frequency.setValueAtTime(500, t); f.frequency.linearRampToValueAtTime(1000, t + Math.min(0.6, dur / 2));
      const g = c.createGain();
      const lvl = 0.05;
      const rel = Math.min(0.5, 0.25 + dur * 0.1);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(lvl, t + Math.min(0.18, dur / 3));
      g.gain.setValueAtTime(lvl, t + Math.max(0.2, dur - 0.05));
      g.gain.linearRampToValueAtTime(0, t + Math.max(0.2, dur - 0.05) + rel);
      f.connect(g).connect(to);
      for (const m of e.m) for (const det of [-7, 6]) {
        const o = this.track(c.createOscillator());
        o.type = 'sawtooth'; o.frequency.value = freq(m); o.detune.value = det;
        o.connect(f); o.start(t); o.stop(t + dur + rel + 0.05);
      }
    } else if (e.k === 'bass') {
      const o = this.track(c.createOscillator());
      const g = c.createGain();
      o.type = 'triangle'; o.frequency.value = freq(e.m);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.34, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.12, t + Math.max(0.1, dur * 0.7));
      g.gain.linearRampToValueAtTime(0, t + Math.max(0.15, dur));
      o.connect(g).connect(to); o.start(t); o.stop(t + Math.max(0.15, dur) + 0.02);
    } else if (e.k === 'kick') {
      const o = this.track(c.createOscillator());
      const g = c.createGain();
      o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.09);
      g.gain.setValueAtTime(0.42 * e.v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.connect(g).connect(to); o.start(t); o.stop(t + 0.22);
    } else {
      const s = this.track(c.createBufferSource());
      const f = c.createBiquadFilter();
      const g = c.createGain();
      s.buffer = this.noise;
      const hat = e.k === 'hat';
      f.type = hat ? 'highpass' : 'bandpass'; f.frequency.value = hat ? 8500 : 2100; f.Q.value = hat ? 0.7 : 0.6;
      const len = hat ? 0.045 : 0.14;
      g.gain.setValueAtTime((hat ? 0.07 : 0.16) * e.v, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
      s.connect(f).connect(g).connect(to); s.start(t, Math.random() * 0.5); s.stop(t + len + 0.02);
    }
  }
}
