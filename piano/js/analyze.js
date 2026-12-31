// Finds the hard spots in a song and cuts it into short practice chunks.
import { compile, beatTicks, barSignature, barInfo, barNo, evTicks } from './model.js';
import { PPQ } from './theory.js';
import { slicesFor } from './fingering.js';
import { linkParts } from './repeats.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** Difficulty of every bar, 0-1, with the reasons a player would recognise. */
export function analyzeBars(song) {
  const c = compile(song, song.bars.map((_, i) => i));
  return c.bars.map((b) => {
    const secs = b.len * b.spt;
    const res = { bar: b.bi, hands: {}, reasons: [] };
    const scores = {};
    const why = [];
    for (const h of ['R', 'L']) {
      const sl = slicesFor(c.notes.filter((n) => n.t < b.t + b.len && n.t >= b.t - PPQ * 2), h);
      const inBar = sl.filter((s) => s.t >= b.t);
      if (!inBar.length) { scores[h] = 0; res.hands[h] = 0; continue; }
      const name = h === 'R' ? 'Right hand' : 'Left hand';
      const rate = inBar.length / secs; // things to play per second
      let jump = 0;
      let jumps = 0;
      let leaps = 0; // further than five fingers reach
      for (let i = 1; i < sl.length; i++) {
        if (sl[i].t < b.t) continue;
        const mid = (s) => (Math.min(...s.notes.map((n) => n.midi)) + Math.max(...s.notes.map((n) => n.midi))) / 2;
        const gap = (sl[i].t - sl[i - 1].t) * b.spt;
        const d = Math.abs(mid(sl[i]) - mid(sl[i - 1]));
        if (d >= 7 && gap < 1.2) { jumps++; if (d > 7) leaps++; jump = Math.max(jump, d); }
      }
      const biggest = Math.max(...inBar.map((s) => s.hold.filter((x) => !x).length));
      const reach = Math.max(...inBar.map((s) => Math.max(...s.pitches) - Math.min(...s.pitches)));
      const black = inBar.filter((s) => s.notes.some((n) => [1, 3, 6, 8, 10].includes(n.midi % 12))).length / inBar.length;
      const trip = (b.bar[h] || []).some((v) => v.some((e) => e.tup && e.n.length));
      const off = inBar.filter((s) => (s.t - b.t) % beatTicks(b.time) !== 0).length;
      const layered = (b.bar[h] || []).filter((v) => v.some((e) => e.n.length)).length > 1;
      let s = clamp01((rate - 0.8) / 5) * 0.42;
      s += clamp01(jumps / 3) * 0.16 + clamp01((jump - 7) / 12) * 0.08;
      s += clamp01((biggest - 1) / 3) * 0.14 + clamp01((reach - 7) / 9) * 0.08;
      s += black * 0.08 + (trip ? 0.08 : 0) + (layered ? 0.04 : 0);
      scores[h] = s;
      res.hands[h] = clamp01(s * 1.4);
      if (rate > 3.4) why.push([rate / 9, `${name}: quick notes`]);
      if (leaps >= 2) why.push([0.3 + jump / 40, `${name}: jumps`]);
      if (biggest >= 3) why.push([0.34 + biggest / 40, `${name}: ${biggest}-note chords`]);
      if (reach >= 12) why.push([0.45, `${name}: wide stretch`]);
      if (trip) why.push([0.42, 'Triplets']);
      if (black > 0.34) why.push([0.3, `${name}: black keys`]);
      if (off && !trip && rate <= 3.4 && isSyncopated(b, h)) why.push([0.4, `${name}: off-beat rhythm`]);
    }
    let both = 0;
    if (scores.R && scores.L) {
      const on = { R: new Set(), L: new Set() };
      for (const n of c.notes) if (n.bar === b.k) on[n.hand].add(n.t);
      const all = new Set([...on.R, ...on.L]);
      const alone = [...all].filter((t) => !(on.R.has(t) && on.L.has(t))).length;
      both = clamp01(alone / 6) * 0.16 + clamp01((all.size / secs - 1.5) / 5) * 0.1;
      if (on.L.size >= 3 && alone >= 4) why.push([0.33, 'Hands play different rhythms']);
    }
    const hard = Math.max(scores.R || 0, scores.L || 0);
    const soft = Math.min(scores.R || 0, scores.L || 0);
    res.score = clamp01((hard + soft * 0.45 + both) * 1.25);
    res.reasons = why.sort((x, y) => y[0] - x[0]).map((x) => x[1]);
    return res;
  });
}

/** "Left hand: jumps" + "Left hand: wide stretch" -> "Left hand: jumps, wide stretch" */
export function reasonText(reasons) {
  const groups = new Map();
  for (const r of reasons) { const [a, b] = r.split(': '); (groups.get(a) || groups.set(a, []).get(a)).push(...(b ? [b] : [])); }
  return [...groups].map(([a, b]) => (b.length ? `${a}: ${b.join(', ')}` : a)).join('. ');
}

/** Where to start looping a part: on its first bar, or on the short run-up that leads into it. */
export function leadIn(comp, i) {
  const b = comp.bars[i];
  const p = comp.bars[i - 1];
  const v = p && (p.bar.R || []).filter((x) => x.some((e) => e.n.length));
  if (!v || v.length !== 1 || p.bar.repeatEnd || !(b.bar.R || []).some((x) => x[0]?.n.length)) return b.t;
  let run = 0;
  let k = v[0].length - 1;
  for (; k >= 0 && v[0][k].n.length; k--) run += evTicks(v[0][k]);
  if (k < 0 || !run || run > p.len / 2 || evTicks(v[0][k]) < beatTicks(p.time)) return b.t;
  const bt = beatTicks(p.time);
  return p.t + Math.floor((p.len - run + 1) / bt) * bt;
}

/** Few notes per second: calm chords suit the song better than drums. */
export const isCalm = (comp) => new Set(comp.notes.map((n) => n.t)).size / Math.max(1, comp.tickToSec(comp.end)) < 1.6;

function isSyncopated(b, h) {
  const beat = beatTicks(b.time);
  return (b.bar[h] || []).some((v) => {
    let at = 0;
    for (const e of v) {
      const d = evTicks(e);
      if (e.n.length && at % beat !== 0 && at % beat + d > beat && d >= Math.min(beat, PPQ)) return true;
      at += d;
    }
    return false;
  });
}

/**
 * Cut the song into chunks of 1-4 bars. Hard bars end up in shorter chunks, cuts prefer
 * places where the music breathes, and repeated passages are recognised.
 */
export function makeChunks(song) {
  const n = song.bars.length;
  if (!n) return { chunks: [], bars: [] };
  const diff = analyzeBars(song);
  const info = barInfo(song);
  const sig = song.bars.map((b) => barSignature(b));
  const firstSeen = new Map();
  sig.forEach((s, i) => { if (!firstSeen.has(s)) firstSeen.set(s, i); });

  // How natural is it to start a chunk at bar i? Phrases usually run in 2s and 4s from a section start.
  let sectionAt = 0;
  const cut = song.bars.map((b, i) => {
    if (i === 0) { if (b.pickup) sectionAt = 1; return 1; }
    if (i === 1 && song.bars[0].pickup) return 0; // the upbeat belongs to the first phrase
    const p = song.bars[i - 1];
    let v = 0;
    if (b.section || p.double || p.repeatEnd || b.repeatStart || b.time || b.key != null) { v += 1; sectionAt = i; } else {
      // Three or more bars heard before, starting here: the tune comes round again.
      const f = firstSeen.get(sig[i]);
      if (f !== i && i + 2 < n && sig[f + 1] === sig[i + 1] && sig[f + 2] === sig[i + 2] && (f === 0 || sig[f - 1] !== sig[i - 1])) { v += 1; sectionAt = i; }
    }
    const at = (i - sectionAt) % 4;
    if (sectionAt !== i) v += at === 0 ? 0.5 : at === 2 ? 0.3 : 0;
    if (endsCalmly(p, info[i - 1])) v += 0.35;
    // Start of a passage that was heard before, or the end of one.
    const a = firstSeen.get(sig[i]);
    const z = firstSeen.get(sig[i - 1]);
    if ((a !== i) !== (z !== i - 1)) v += 0.3;
    else if (a !== i && z !== i - 1 && a !== z + 1) v += 0.25;
    return v;
  });

  // A last bar that only holds notes on is no part of its own.
  const fresh = new Set(compile(song, song.bars.map((_, i) => i)).notes.map((x) => x.bar));
  const tail = n > 1 && !fresh.has(n - 1);
  const cost = (i, j) => { // bars i..j-1
    const len = j - i - (i === 0 && j > 1 && song.bars[0].pickup ? 1 : 0) - (tail && j === n && j - i > 1 ? 1 : 0);
    if (len > 4) return Infinity;
    let sum = 0;
    let max = 0;
    for (let k = i; k < j; k++) { sum += diff[k].score; max = Math.max(max, diff[k].score); }
    const ideal = max > 0.62 ? 2 : max > 0.42 ? 3 : 4;
    let c = Math.abs(len - ideal) * 0.55 + (len === 1 ? 0.7 : 0);
    if (len === 3) c += 0.45; // phrases come in twos and fours
    else if (ideal === 3) c -= 0.25;
    c += Math.max(0, sum - 1.9) * 1.2;
    for (let k = i + 1; k < j; k++) c += cut[k] >= 1 ? 1.6 : cut[k] * 0.5; // running through a natural break
    c -= Math.min(1, cut[i]) * 0.7;
    return c + 0.6; // each extra chunk costs a little
  };
  const best = new Array(n + 1).fill(Infinity);
  const from = new Array(n + 1).fill(0);
  best[0] = 0;
  for (let j = 1; j <= n; j++) {
    for (let i = Math.max(0, j - 6); i < j; i++) {
      const c = best[i] + cost(i, j);
      if (c < best[j]) { best[j] = c; from[j] = i; }
    }
  }
  const cuts = [];
  for (let j = n; j > 0; j = from[j]) cuts.unshift([from[j], j]);

  // What is true of the whole song says nothing about one part of it.
  const often = new Map();
  for (const x of diff) for (const r of x.reasons) often.set(r, (often.get(r) || 0) + 1);
  const common = [...often].filter(([r, k]) => /black keys/.test(r) && k > n * 0.3).map(([r]) => r);
  const seen = new Map();
  const chunks = cuts.map(([a, b]) => {
    const bars = diff.slice(a, b);
    const max = Math.max(...bars.map((x) => x.score));
    const mean = bars.reduce((s, x) => s + x.score, 0) / bars.length;
    const count = new Map();
    for (const x of bars) x.reasons.forEach((r, k) => count.set(r, (count.get(r) || 0) + 1 / (k + 1)));
    for (const r of common) if (count.size > 1 || /black keys/.test(r)) count.delete(r);
    const reasons = [...count].sort((x, y) => y[1] - x[1]).slice(0, 2).map((x) => x[0]);
    const key = sig.slice(a, b).join('#');
    const has = (h) => song.bars.slice(a, b).some((bar) => (bar[h] || []).some((v) => v.some((e) => e.n.length)));
    const ch = {
      id: `c${hash(key)}`, from: a, to: b - 1, score: max * 0.6 + mean * 0.4, reasons,
      R: has('R'), L: has('L'), section: song.bars[a].section || '', sameAs: null,
    };
    if (seen.has(key)) ch.sameAs = seen.get(key);
    return ch;
  });
  chunks.forEach((ch, i) => {
    ch.n = i + 1;
    ch.a = Math.max(1, barNo(song, ch.from));
    ch.b = Math.max(1, barNo(song, ch.to));
    const key = sig.slice(ch.from, ch.to + 1).join('#');
    if (seen.has(key)) ch.sameAs = seen.get(key);
    else seen.set(key, ch.n);
    ch.empty = !ch.R && !ch.L;
  });
  // What is true of most parts is said once for the song, not on every part.
  const own = chunks.filter((c) => !c.sameAs && !c.empty);
  const tally = new Map();
  for (const c of own) for (const r of c.reasons) tally.set(r, (tally.get(r) || 0) + 1);
  const always = own.length > 3 ? [...tally].filter(([, n]) => n > own.length / 2).map(([r]) => r) : [];
  for (const c of chunks) c.reasons = c.reasons.filter((r) => !always.includes(r));
  // Easy / medium / hard compares the chunks of this song with each other, within sane limits.
  const ranked = chunks.filter((c) => !c.sameAs && !c.empty).map((c) => c.score).sort((a, b) => a - b);
  const q = (f) => ranked[Math.min(ranked.length - 1, Math.floor(ranked.length * f))] ?? 1;
  const mid = Math.max(0.22, Math.min(0.42, q(0.34)));
  const top = Math.max(0.42, Math.min(0.8, q(0.7)));
  for (const c of chunks) c.level = c.score >= top ? 3 : c.score >= mid ? 2 : 1;
  linkParts(song, chunks);
  return { chunks, bars: diff, always };
}

function endsCalmly(bar, info) {
  // The melody rests or holds a long note at the end of the bar.
  const v = (bar.R || [])[0];
  if (!v || !v.length) return true;
  const last = v[v.length - 1];
  return !last.n.length || evTicks(last) >= info.full * 0.4;
}

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
