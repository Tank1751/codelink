// Listens for the notes the score expects next. It never has to guess what is being played,
// only whether these notes were just struck, which a phone microphone can answer.
// Everything happens on the phone; no sound is recorded or sent.
import { NET } from './ear-net.js';

const N = 8192;
const HALF = N / 2;
const cos = new Float32Array(HALF);
const sin = new Float32Array(HALF);
for (let i = 0; i < HALF; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
const rev = new Uint16Array(N);
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0, x = i; b < 13; b++, x >>= 1) r = (r << 1) | (x & 1); rev[i] = r; }

const windows = new Map();
const windowOf = (len) => windows.get(len) || windows.set(len, Float32Array.from({ length: len }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / len)) * (4 / len))).get(len);

/** Magnitudes of the newest `len` samples of `x`, padded to N. */
export function spectrum(x, len) {
  const win = windowOf(len);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const from = x.length - len;
  for (let i = 0; i < len; i++) re[rev[i]] = x[from + i] * win[i];
  for (let size = 2; size <= N; size <<= 1) {
    const h = size >> 1;
    const step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < h; j++, k += step) {
        const a = i + j;
        const b = a + h;
        const tr = re[b] * cos[k] + im[b] * sin[k];
        const ti = im[b] * cos[k] - re[b] * sin[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
  const mag = new Float32Array(HALF);
  for (let i = 0; i < HALF; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

const freq = (m) => 440 * 2 ** ((m - 69) / 12);

const SETTLE = 0.05;

/** The trained checker: features in, how sure it is that the note was struck out (0 = undecided). */
export function judge(f, net = NET) {
  let x = f.map((v, i) => (v - net.mean[i]) / net.scale[i]);
  net.w.forEach((layer, k) => {
    const last = k === net.w.length - 1;
    x = layer.map((row, j) => { let s = net.b[k][j]; for (let i = 0; i < row.length; i++) s += row[i] * x[i]; return last ? s : Math.max(0, s); });
  });
  return x[0];
}

export class Ear {
  constructor(rate, net = NET) {
    this.rate = rate;
    this.net = net;
    this.past = []; // recent spectra, newest last
    this.floor = 1e-4;
    this.settle = 0;
    this.expect([]);
  }

  /** The notes to listen for now. */
  expect(midis) {
    this.need = [...midis];
    this.marks = new Map(); // note -> how sure, over the last moments
    this.got = new Map();
    // What sounds now, and swells in the next moment, belongs to the note before.
    if (this.past.length) { this.past = [this.past[this.past.length - 1]]; this.settle = this.past[0].t + SETTLE; }
  }

  /** Strength near a frequency, within about a third of a semitone. */
  peak(mag, f) {
    const k = (f * N) / this.rate;
    const w = Math.max(1, k * 0.018);
    const b = Math.min(HALF - 1, Math.ceil(k + w));
    let m = 0;
    for (let i = Math.max(1, Math.floor(k - w)); i <= b; i++) if (mag[i] > m) m = mag[i];
    return m;
  }

  /** What the sound says about one note: for each partial whether it rose, stands out from its neighbours, and is loud. */
  features(m, now, before, fit, burst) {
    const f0 = freq(m);
    const out = [];
    const lv = (x) => Math.log2((x + this.floor) / this.floor);
    const c = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    let loud = 0;
    for (let h = 1; h <= 6; h++) {
      const f = f0 * h * Math.sqrt(1 + 0.0004 * h * h);
      if (f < 110 || f > 5000) { out.push(0, 0, 0); continue; }
      const a = this.peak(now, f); const b = this.peak(before, f);
      const side = Math.max(this.peak(now, f / 1.0595), this.peak(now, f * 1.0595));
      loud = Math.max(loud, lv(a));
      out.push(c(lv(a) - lv(b), -1, 4), c(lv(a) - lv(side), -3, 3), 1);
    }
    let sub = -1;
    for (const q of [0.5, 1.5, 2.5]) { const f = f0 * q; if (f < 110 || f > 5000) continue; const a = this.peak(now, f); const b = this.peak(before, f); const s = Math.max(this.peak(now, f / 1.0595), this.peak(now, f * 1.0595)); sub = Math.max(sub, Math.min(c(lv(a) - lv(b), -1, 4), c(lv(a) - lv(s), -3, 3))); }
    const g = (h, k) => out[(h - 1) * 3 + k];
    const both = (h) => Math.min(g(h, 0), g(h, 1));
    return [...out, sub, fit, Math.min(loud, 8), both(1), both(3), Math.max(both(1), both(3)), (m - 60) / 12, fit * Math.max(both(1), both(3)), Math.max(0, Math.min(6, Math.log2(burst * 100 + 1)))];
  }

  /** How much of the newly struck sound belongs to the expected notes (0 to 1)? The rest is a wrong key. */
  explained(need, now, before) {
    const bin = this.rate / N;
    const mine = new Uint8Array(HALF);
    for (const m of need) {
      const f0 = freq(m);
      for (let h = 1; h <= 16; h++) {
        const f = f0 * h * Math.sqrt(1 + 0.0004 * h * h);
        const w = Math.max(1.6, (f / bin) * 0.017);
        for (let i = Math.max(0, Math.round(f / bin - w)); i <= f / bin + w && i < HALF; i++) mine[i] = 1;
      }
    }
    let all = 0;
    let ours = 0;
    let total = 1e-9;
    for (let i = Math.round(110 / bin); i < 2600 / bin; i++) {
      const v = now[i];
      if (v < now[i - 1] || v < now[i + 1] || v < this.floor * 3) continue; // peaks only
      total += v;
      const up = v - Math.max(before[i - 1], before[i], before[i + 1]) * 1.2;
      if (up <= 0) continue;
      all += up;
      if (mine[i]) ours += up;
    }
    this.burst = all / total;
    return all > 0 ? ours / all : 0;
  }

  /** Take in the newest samples (at least 8192): the sound now, and shortly before. */
  take(x, t) {
    const now = [spectrum(x, 4096), spectrum(x, 8192)];
    let sum = 0;
    for (let i = 20; i < 900; i++) sum += now[0][i];
    const lv = sum / 880;
    this.floor = Math.max(2e-5, this.floor + (Math.min(this.floor * 1.5, lv) - this.floor) * (lv < this.floor ? 0.2 : 0.004));
    if (t < this.settle) this.past = [];
    this.past.push({ t, now });
    while (this.past.length > 2 && this.past[1].t < t - 0.16) this.past.shift();
    this.now = now;
    this.bef = this.past[0].now;
  }

  /** Call about every 25 ms with the newest samples. True once the expected notes were struck. */
  hear(x, t) {
    this.take(x, t);
    const { now, bef: before } = this;
    if (!this.need.length || t - this.past[0].t < 0.05) return false;
    const fit = this.explained(this.need, now[1], before[1]);
    const maybe = new Set();
    const bar = this.need.length > 1 ? -2 : -1.5;
    for (const m of this.need) {
      const i = m < 52 ? 1 : 0;
      const list = this.marks.get(m) || this.marks.set(m, []).get(m);
      list.push(judge(this.features(m, now[i], before[i], fit, this.burst), this.net));
      if (list.length > 6) list.shift();
      const best = [...list].sort((a, b) => b - a);
      const sure = list.length > 2 ? (best[0] + best[1] + best[2]) / 3 : -99;
      if (sure > bar) this.got.set(m, t);
      if (sure > -5) maybe.add(m);
    }
    for (const [m, at] of this.got) if (t - at > 0.5) this.got.delete(m);
    if (this.got.size === this.need.length) return true;
    // Of a bigger chord one inner note may stay unsure, but never the top one, which carries the tune.
    return this.need.length > 2 && this.got.size === this.need.length - 1 && this.got.has(Math.max(...this.need)) && this.need.every((m) => this.got.has(m) || maybe.has(m));
  }
}
