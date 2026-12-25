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
const hann = (len) => Float32Array.from({ length: len }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / len)) * (4 / len));
const SHORT = hann(4096);
const LONG = hann(8192);
const re = new Float32Array(N);
const im = new Float32Array(N);

/** Magnitudes of the newest 4096 and the newest 8192 samples of `x`, both padded to N, from one transform. */
export function spectra(x) {
  const from = x.length - N;
  for (let i = 0; i < N; i++) { const v = x[from + i]; re[rev[i]] = i < 4096 ? 0 : v * SHORT[i - 4096]; im[rev[i]] = v * LONG[i]; }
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
  const s = new Float32Array(HALF);
  const l = new Float32Array(HALF);
  for (let i = 1; i < HALF; i++) {
    const j = N - i;
    s[i] = Math.sqrt((re[i] + re[j]) ** 2 + (im[i] - im[j]) ** 2) / 2;
    l[i] = Math.sqrt((im[i] + im[j]) ** 2 + (re[j] - re[i]) ** 2) / 2;
  }
  return [s, l];
}

/** One of the two. */
export const spectrum = (x, len) => spectra(x)[len > 4096 ? 1 : 0];

const BACK = 0.16; // compared with the sound this long ago
const SETTLE = 0.05;
const AGAIN = 0.12; // the same key cannot come back sooner
const clip = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const partial = (h) => h * Math.sqrt(1 + 0.0004 * h * h); // piano strings run a little sharp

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
    this.hold = [new Float32Array(HALF), new Float32Array(HALF)]; // how loud it was before those, fading
    this.floor = 1e-4;
    this.from = 0;
    this.tune = 0; // cents this piano is off, learned while listening
    this.lean = [0, 0, 0];
    this.expect([]);
  }

  /** The notes to listen for now. */
  expect(midis) {
    const same = this.need && [...midis].some((m) => this.need.includes(m));
    this.need = [...midis];
    this.marks = new Map(); // note -> how sure, over the last moments
    this.got = new Map();
    // What sounds now, and swells in the next moment, belongs to the note before.
    if (this.past.length) this.from = this.past[this.past.length - 1].t + (same ? Ear.AGAIN : SETTLE);
  }

  freq(m) { return 440 * 2 ** ((m - 69 + this.tune / 100) / 12); }

  /** Strength near a frequency, within about a third of a semitone. */
  peak(mag, f) {
    const k = (f * N) / this.rate;
    const w = Math.max(1, k * 0.016);
    const b = Math.min(HALF - 1, Math.ceil(k + w));
    let m = 0;
    for (let i = Math.max(1, Math.floor(k - w)); i <= b; i++) if (mag[i] > m) m = mag[i];
    return m;
  }

  /** Take in the newest samples (at least 8192). */
  take(x, t) {
    const now = spectra(x);
    let sum = 0;
    for (let i = 20; i < 900; i++) sum += now[0][i];
    const lv = sum / 880;
    this.floor = Math.max(1e-5, this.floor + (Math.min(this.floor * 1.5, lv) - this.floor) * (lv < this.floor ? 0.2 : 0.004));
    this.past.push({ t, now });
    while (this.past.length > 2 && this.past[1].t < t - BACK) {
      const old = this.past.shift().now;
      for (let w = 0; w < 2; w++) { const h = this.hold[w]; const o = old[w]; for (let i = 0; i < HALF; i++) h[i] = Math.max(h[i] * 0.97, o[i]); }
    }
  }

  /** What was newly struck: the peaks that rose since `before`, as [bin, amount]. */
  fresh(now, before) {
    const bin = this.rate / N;
    const out = [];
    let all = 0; let total = 1e-9;
    const top = Math.max(2600, this.freq(Math.max(...this.need)) * 1.3) / bin;
    for (let i = Math.round(110 / bin); i < top; i++) {
      const v = now[i];
      if (v < now[i - 1] || v < now[i + 1] || v < this.floor * 3) continue; // peaks only
      total += v;
      const up = v - Math.max(before[i - 1], before[i], before[i + 1]) * 1.2;
      if (up <= 0) continue;
      all += up;
      out.push([i, up]);
    }
    this.burst = all / total;
    this.all = all;
    return out;
  }

  /** Most pianos at home are a little flat: follow where the peaks lie between the keys. */
  learnTune(now, news) {
    if (this.burst < 0.25) return;
    const bin = this.rate / N;
    const z = this.lean;
    for (const [i, up] of news) {
      if (i * bin < 250 || i * bin > 2000) continue;
      const a = Math.log(now[i - 1] + 1e-9); const b = Math.log(now[i] + 1e-9); const c = Math.log(now[i + 1] + 1e-9);
      const f = (i + clip((a - c) / (2 * (a - 2 * b + c) - 1e-9), -0.5, 0.5)) * bin;
      const off = 2 * Math.PI * 12 * Math.log2(f / 440);
      const w = up / this.all;
      z[0] += w * Math.cos(off); z[1] += w * Math.sin(off); z[2] += w;
    }
    for (let i = 0; i < 3; i++) z[i] *= 0.99;
    const sure = Math.hypot(z[0], z[1]) / z[2];
    if (z[2] < 3 || sure < 0.4) return;
    const c = (Math.atan2(z[1], z[0]) * 50) / Math.PI;
    this.tune += clip(clip(c, -45, 45) - this.tune, -2, 2);
  }

  /** Does note `m` explain the peak at bin `i`? */
  owns(m, i) {
    const x = (i * this.rate) / N / this.freq(m);
    const h = Math.round(x);
    if (h < 1 || h > 12) return false;
    const q = h * this.freq(m) * N / this.rate;
    return Math.abs(i - q * (1 + 0.0002 * h * h)) <= Math.max(1.6, q * 0.017);
  }

  /** How the newly struck sound divides over the notes. */
  shares(news) {
    const a = this.all + 1e-9;
    let ours = 0; let left = 0; let lead = 1e-9;
    const alone = new Map(this.need.map((m) => [m, 0]));
    const rest = [];
    for (const p of news) {
      const own = this.need.filter((m) => this.owns(m, p[0]));
      if (own.length) { ours += p[1]; lead = Math.max(lead, p[1]); } else { left = Math.max(left, p[1]); rest.push(p); }
      if (own.length === 1) alone.set(own[0], alone.get(own[0]) + p[1]);
    }
    const of = (m, list) => { let s = 0; for (const p of list) if (this.owns(m, p[0])) s += p[1]; return s / a; };
    return { fit: ours / a, left: left / (left + lead), alone: (m) => alone.get(m) / a, all: (m) => of(m, news), other: (m) => of(m, rest) };
  }

  /** What the sound says about one note. */
  features(m, bef, sh) {
    const now = this.past[this.past.length - 1].now;
    const near = this.past[Math.max(0, this.past.length - 3)];
    const soon = (near.t >= this.from ? near : bef).now;
    const f0 = this.freq(m);
    const lv = (x) => Math.log2((x + this.floor) / this.floor);
    const up = (w, f) => clip(lv(this.peak(now[w], f)) - lv(this.peak(bef.now[w], f)), -1, 4);
    const out1 = (w, f) => clip(lv(this.peak(now[w], f)) - lv(Math.max(this.peak(now[w], f / 1.0595), this.peak(now[w], f * 1.0595))), -3, 3);
    const others = this.need.filter((q) => q !== m);
    const out = [];
    const both = [];
    let loud = 0;
    for (let h = 1; h <= 6; h++) {
      const f = f0 * partial(h);
      if (f < 110 || f > 5000) { out.push(0, 0, 0, 0, 0, 0, 0, 0); both.push(-1); continue; }
      const a = this.peak(now[0], f);
      const b = this.peak(now[1], f);
      loud = Math.max(loud, lv(a));
      const x = [up(0, f), clip(lv(a) - lv(this.peak(soon[0], f)), -1, 3), out1(0, f), up(1, f), clip(lv(b) - lv(this.peak(this.hold[1], f)), -3, 3), out1(1, f)];
      out.push(...x, clip(Math.log2((b + 1e-7) / this.lead), -7, 0) + 7, 1);
      both.push(Math.min((x[0] + x[3]) / 2, x[5]));
    }
    const bin = this.rate / N;
    for (let h = 1; h <= 4; h++) out.push(others.some((q) => this.owns(q, (f0 * partial(h)) / bin)) ? 1 : 0);
    for (const q of [0.5, 1.5, 2.5]) { const f = f0 * q; out.push(f < 110 || f > 5000 ? -1 : Math.min(up(1, f), out1(1, f))); }
    const alt = (list) => Math.max(...list.map((d) => (others.includes(m + d) ? 0 : sh.other(m + d))));
    out.push(sh.fit, sh.left, sh.alone(m), sh.all(m), alt([-1, 1]), alt([-2, 2]), alt([-7, -5, -4, -3, 3, 4, 5, 7]), alt([12]), alt([-12]));
    out.push(both[0], both[1], both[2], Math.max(both[0], both[2]), Math.min(loud, 8), (m - 60) / 12, others.length ? 1 : 0, clip(Math.log2(this.burst * 100 + 1), 0, 6.7), clip(lv(this.all), 0, 10));
    return out;
  }

  /** Call about every 25 ms with the newest samples. True once the expected notes were struck. */
  hear(x, t) {
    this.take(x, t);
    const bef = this.past.find((p) => p.t >= this.from);
    if (!this.need.length || !bef || t - bef.t < 0.05) return false;
    const list = this.score(bef);
    return this.decide(list, t);
  }

  /** How sure it is about each expected note, from this moment alone. */
  score(bef, raw) {
    const now = this.past[this.past.length - 1].now;
    this.lead = 1e-7;
    for (let i = 19; i < 700; i++) if (now[1][i] > this.lead) this.lead = now[1][i];
    const news = this.fresh(now[1], bef.now[1]);
    if (!raw) this.learnTune(now[1], news);
    this.bef = bef;
    this.news = news;
    const sh = this.shares(news);
    return this.need.map((m) => { const f = this.features(m, bef, sh); return raw ? f : judge(f, this.net); });
  }

  decide(now, t) {
    const bar = this.need.length > 1 ? Ear.CHORD : Ear.SINGLE;
    this.need.forEach((m, k) => {
      const list = this.marks.get(m) || this.marks.set(m, []).get(m);
      list.push(now[k]);
      if (list.length > 6) list.shift();
      if (list.length < 3) return;
      const best = [...list].sort((a, b) => b - a);
      const sure = (best[0] + best[1] + best[2]) / 3;
      if (sure > bar && (this.got.has(m) || sure - this.rival(k, now[k]) > bar)) this.got.set(m, t);
    });
    for (const [m, at] of this.got) if (t - at > 0.5) this.got.delete(m);
    return this.got.size === this.need.length;
  }

  /** In a chord: does a wrong key close by explain the sound better than the expected one? How much that counts against it. */
  rival(k, own) {
    if (this.need.length < 2 || !Ear.RIVAL) return 0;
    const { need } = this;
    const m = need[k];
    let most = own;
    for (const d of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 7, -7, 12, -12]) {
      if (need.includes(m + d) || m + d < 28 || m + d > 107) continue;
      this.need = need.map((q) => (q === m ? m + d : q));
      most = Math.max(most, judge(this.features(m + d, this.bef, this.shares(this.news)), this.net));
    }
    this.need = need;
    return Ear.RIVAL * (most - own);
  }
}
// How sure it must be: one note, a note of a chord, and how much a better fitting wrong key counts against it.
Ear.SINGLE = -0.3; Ear.CHORD = -0.8; Ear.RIVAL = 0.3; Ear.AGAIN = AGAIN;
