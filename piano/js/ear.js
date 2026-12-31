// Listens for the notes the score expects next. It never has to guess what is being played,
// only whether these notes were just struck, which a phone microphone can answer.
// Everything happens on the phone; no sound is recorded or sent.
import { NET } from './ear-net.js';
import { NET2 } from './ear-net2.js';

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
  constructor(rate, net = NET, net2 = NET2) {
    this.rate = rate;
    this.net = net;
    this.net2 = net2;
    this.frames = []; // the last moments, newest last
    this.count = 0;
    this.fade = [new Float32Array(HALF), new Float32Array(HALF)]; // how loud it was before those, fading
    this.quiet = 1e-4;
    this.from = 0;
    this.tune = 0; // cents this piano is off, learned while listening
    this.lean = [0, 0, 0];
    this.bar = Ear.SURE; // how sure it must be; higher is stricter
    this.usual = 0; // how strongly this person's notes come in
    this.struck = null; // when the last expected notes were played
    this.expect([]);
  }

  /** The notes to listen for now. since: from when on they count, if that is already known. */
  expect(midis, since = null) {
    const same = this.need && [...midis].some((m) => this.need.includes(m));
    this.need = [...midis];
    this.almost = 0;
    this.near = -99;
    this.clear();
    // What sounds now, and swells in the next moment, belongs to the note before.
    const last = this.frames[this.frames.length - 1];
    const at = this.struck ?? last?.t;
    this.struck = null;
    if (since != null) this.from = since;
    else if (at != null) this.from = at + (same ? Ear.AGAIN : SETTLE);
    this.ptr = (this.frames.find((f) => f.t >= this.from) || { k: this.count }).k; // the next note may already have come
  }

  clear() {
    this.marks = new Map(); // note -> how sure, over the last moments
    this.got = new Map();
    this.log = new Map(); // note -> the same, since it first seemed to be there
    this.maybe = null;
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
    this.quiet = Math.max(1e-5, this.quiet + (Math.min(this.quiet * 1.5, lv) - this.quiet) * (lv < this.quiet ? 0.2 : 0.004));
    const f = this.frames;
    const n = f.length ? f[f.length - 1].start : 0;
    f.push({ k: this.count++, t, now, floor: this.quiet, start: n, hold: this.fade });
    let j = f.findIndex((q) => q.k === n);
    if (j < 0) j = 0;
    let moved = false;
    while (j + 1 < f.length - 1 && f[j + 1].t < t - BACK) {
      if (!moved) { this.fade = this.fade.map((h) => h.slice()); moved = true; }
      for (let w = 0; w < 2; w++) { const h = this.fade[w]; const o = f[j].now[w]; for (let i = 0; i < HALF; i++) h[i] = Math.max(h[i] * 0.97, o[i]); }
      j++;
    }
    f[f.length - 1].start = f[j].k;
    f[f.length - 1].hold = this.fade;
    while (f.length > 30) f.shift();
  }

  /** Look at things as they were at one moment. */
  look(i) {
    const f = this.frames;
    const j = Math.max(0, f[i].start - f[0].k);
    this.past = f.slice(j, i + 1);
    this.hold = f[i].hold;
    this.floor = f[i].floor;
  }

  /** What was newly struck: the peaks that rose since `before`, as [bin, amount]. */
  fresh(now, before) {
    const bin = this.rate / N;
    const out = [];
    let all = 0; let total = 1e-9;
    const top = Math.max(2600, this.freq(Math.max(60, ...this.need)) * 1.3) / bin;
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

  /** Call about every 25 ms with the newest samples. True once the expected notes were struck; `struck` says when. */
  hear(x, t) {
    this.take(x, t);
    return this.go();
  }

  go() {
    if (!this.need.length) return false;
    while (this.ptr < this.count) {
      const i = this.ptr++ - this.frames[0].k;
      if (i >= 0 && this.step(i)) return true;
    }
    return false;
  }

  /** A second listener for other notes, hearing the same sound. */
  side(midis = []) {
    const e = Object.create(this);
    Object.assign(e, { lean: [0, 0, 0], struck: null, need: null, ptr: this.count });
    e.expect(midis);
    return e;
  }

  /** Like go(), for a key used as a switch: only if it was struck alone, with nothing new below it. */
  lone() {
    this.almost = 0;
    if (!this.go()) return false;
    const f = this.frames;
    const c = f.findIndex((q) => q.t >= this.struck);
    const a = f[Math.min(f.length - 1, c + 2)].now[1]; const b = f[Math.max(0, c - 6)].now[1];
    const cut = Math.floor(((this.freq(this.need[0]) / 1.12) * N) / this.rate);
    let low = 0;
    for (let k = 19; k < cut; k++) low = Math.max(low, a[k] - Math.max(b[k - 1], b[k], b[k + 1]) * 1.2);
    if (low < this.peak(a, this.freq(this.need[0])) * (this.certain > 2.5 ? 4 : Ear.LOWER) && this.certain > Ear.LONE) return true;
    this.expect(this.need);
    return false;
  }

  /**
   * Which key was just struck, if not an expected one? Asked every moment; answers once per strike,
   * and only when it is quite sure: { midi, t }.
   */
  other() {
    if (this.hunt) return this.search();
    const f = this.frames;
    const i = f.length - 1;
    if (i < 13) return null;
    // Where the most came in, about a fifth of a second ago.
    const c = i - 6;
    const came = (j) => { if (f[j].came == null) { this.floor = f[j].floor; const b = this.burst; this.fresh(f[j].now[0], f[j - 5].now[0]); f[j].came = this.all; this.burst = b; } return f[j].came; };
    const now = came(c);
    if (f[c].t - (this.heardAt || 0) < 0.25 || now < came(c - 1) || now < came(c + 1) || now < came(c - 2) || now < came(c + 2)) return null;
    if (this.loud && now < this.loud * 0.12) return null;
    this.heardAt = f[c].t;
    const t0 = f[c - 6].t;
    // The likeliest keys, by how much of the new sound each explains; then the usual two looks at each.
    this.look(c + 1);
    const news = this.fresh(f[c + 1].now[1], f[c - 6].now[1]);
    const all = this.all + 1e-9;
    const list = [];
    for (let m = 36; m <= 96; m++) {
      let own = 0; let first = 0;
      for (const [k, up] of news) if (this.owns(m, k)) { own += up; if (Math.abs((k * this.rate) / N / this.freq(m) - 1) < 0.04) first += up; }
      if (first > 0) list.push([own / all + (0.3 * first) / all, m]);
    }
    list.sort((a, b) => b[0] - a[0]);
    this.hunt = { list: list.slice(0, 5).map((x) => x[1]), t0, from: f[c - 5].k, now, best: null };
    return this.search();
  }

  /** Two candidates at a time, so that a phone never stutters. */
  search() {
    const q = this.hunt;
    for (const m of q.list.splice(0, 2)) {
      const h = this.side([m]);
      h.from = q.t0;
      h.ptr = q.from;
      h.want = true;
      if (h.go() && (!q.best || h.certain > q.best.sure)) q.best = { midi: m, sure: h.certain, t: h.struck };
    }
    if (q.list.length) return null;
    this.hunt = null;
    if (!q.best) return null;
    // Most slips land right beside the expected key; anything else must be clearer.
    const beside = this.need?.some((m) => Math.abs(m - q.best.midi) <= 4);
    if (q.best.sure < (beside ? Ear.BESIDE : Ear.OTHER)) return null;
    this.loud = this.loud ? this.loud * 0.8 + q.now * 0.2 : q.now;
    return q.best;
  }

  step(i) {
    this.look(i);
    const { t } = this.frames[i];
    const bef = this.past.find((p) => p.t >= this.from);
    if (!bef || t - bef.t < 0.05) return false;
    const list = this.score(bef);
    this.need.forEach((m, k) => { const l = this.log.get(m) || this.log.set(m, []).get(m); l.push(list[k]); if (l.length > 14) l.shift(); });
    const all = this.decide(list, t);
    if (!this.maybe) {
      if (all) this.maybe = { t, k: this.frames[i].k, all: this.all };
      return false;
    }
    // Only a piano note is still there a moment later, just as high as before. Voices slide, bangs are gone.
    const late = t - this.maybe.t;
    if (late < 0.07) return false;
    const y = this.sure(i);
    this.near = Math.max(this.near ?? -99, y);
    if (y > this.bar - this.almost * Ear.RETRY) {
      this.certain = y;
      this.struck = this.maybe.t;
      this.usual = this.usual ? this.usual * 0.8 + Math.log2(this.maybe.all + 1e-6) * 0.2 : Math.log2(this.maybe.all + 1e-6);
      return true;
    }
    if (late > 0.24) {
      if (this.near > this.bar - 2) this.almost = Math.min(2, this.almost + 1); // played again after a near miss, it counts more easily
      this.near = -99;
      this.from = Math.max(this.from, this.maybe.t);
      this.clear();
    }
    return false;
  }

  /** The second look: how sure that every expected note was really struck. */
  sure(i, raw) {
    const c = this.frames.findIndex((f) => f.k === this.maybe.k);
    if (c < 0) return raw ? [] : -99;
    const sh = this.shares(this.news);
    const l = this.need.map((m) => { const f = this.again(m, c, i, sh); return raw ? f : judge(f, this.net2); });
    return raw ? l : Math.min(...l);
  }

  /** Where a partial really lies, in cents off the key, and how strong it is. */
  spot(mag, f) {
    const q = (f * N) / this.rate;
    const w = Math.max(1.5, q * 0.026);
    let b = Math.max(1, Math.round(q));
    for (let i = Math.max(1, Math.floor(q - w)); i <= Math.min(HALF - 2, Math.ceil(q + w)); i++) if (mag[i] > mag[b]) b = i;
    const x = Math.log(mag[b - 1] + 1e-9); const y = Math.log(mag[b] + 1e-9); const z = Math.log(mag[b + 1] + 1e-9);
    const p = b + clip((x - z) / (2 * (x - 2 * y + z) - 1e-9), -0.5, 0.5);
    return [clip(1200 * Math.log2(p / q), -60, 60) / 30, mag[b]];
  }

  again(m, c, i, sh) {
    const A = this.frames[c]; const B = this.frames[i]; const M = this.frames[(c + i) >> 1];
    const f0 = this.freq(m);
    const l = this.log.get(m) || [0];
    const mean = l.reduce((s, v) => s + v, 0) / l.length;
    const out = [mean, l[l.length - 1], Math.max(...l), Math.min(...l.slice(-3))];
    const best = [];
    for (let h = 1; h <= 4; h++) {
      const f = f0 * partial(h);
      if (f < 110 || f > 5000) { out.push(0, 0, 0); continue; }
      const a = this.peak(A.now[0], f) + 1e-7; const b = this.peak(B.now[0], f) + 1e-7;
      const side = (this.peak(B.now[1], f / 1.09) + this.peak(B.now[1], f * 1.09)) / 2 + 1e-7;
      const p = this.peak(B.now[1], f) + 1e-7;
      out.push(clip(Math.log2(b / a), -4, 2), clip(Math.log2(p / side), -3, 6), clip(Math.log2(p / (this.peak(B.hold[1], f) + 1e-7)), -4, 6));
      best.push([p, f]);
    }
    best.sort((x, y) => y[0] - x[0]);
    for (const q of [0, 1]) {
      if (!best[q]) { out.push(0, 0, 0); continue; }
      const [x] = this.spot(A.now[1], best[q][1]); const [y] = this.spot(M.now[1], best[q][1]); const [z] = this.spot(B.now[1], best[q][1]);
      out.push(Math.abs(z), Math.abs(z - x), Math.abs(z - y));
    }
    let sum = 1e-9; let tone = 0; let mine = 0;
    const s = B.now[1];
    for (let k = 19; k < 450; k++) {
      sum += s[k];
      if (s[k] > s[k - 1] && s[k] >= s[k + 1] && s[k] > this.floor * 3) { tone += s[k]; if (this.need.some((n) => this.owns(n, k))) mine += s[k]; }
    }
    out.push(clip(Math.log2(tone / sum + 0.01), -7, 0), mine / (tone + 1e-9), sh.fit, sh.left, sh.alone(m));
    out.push(this.usual ? clip(Math.log2(this.maybe.all + 1e-6) - this.usual, -7, 3) : 0);
    out.push(clip(Math.log2((best[0]?.[0] || 0) / this.floor + 1), 0, 10), clip(Math.log2(sum / (A.hold[1].reduce((q, v, k) => (k >= 19 && k < 450 ? q + v : q), 0) + 1e-6)), -4, 6));
    out.push(this.need.length > 1 ? 1 : 0, (m - 60) / 12, (B.t - A.t) * 10);
    return out;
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
Ear.SINGLE = -0.3; Ear.CHORD = -0.8; Ear.RIVAL = 0.3; Ear.AGAIN = AGAIN; Ear.SURE = 0; Ear.OTHER = 1.5; Ear.BESIDE = 0.5; Ear.LONE = 0; Ear.LOWER = 1.2; Ear.RETRY = 1;
