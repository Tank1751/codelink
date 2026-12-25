// Suggests fingers (1 = thumb ... 5 = little finger) for each hand.
// A shortest-path search over every possible hand shape, using the finger-span
// figures of Parncutt et al. (1997) for what is comfortable between two fingers.
import { compile, barSignature } from './model.js';

// [min practical, min comfortable, min relaxed, max relaxed, max comfortable, max practical] in semitones
const SPAN = {
  12: [-5, -3, 1, 5, 8, 10], 13: [-4, -2, 3, 7, 10, 12], 14: [-3, -1, 5, 9, 12, 14], 15: [-1, 1, 7, 10, 13, 15],
  23: [1, 1, 1, 2, 3, 5], 24: [1, 1, 3, 4, 5, 7], 25: [2, 2, 5, 6, 8, 10],
  34: [1, 1, 1, 2, 2, 4], 35: [1, 1, 3, 4, 5, 7], 45: [1, 1, 1, 2, 3, 5],
};
const BLACK = new Set([1, 3, 6, 8, 10]);
const isBlack = (m) => BLACK.has(((m % 12) + 12) % 12);
// Position on a keyboard measured in white keys.
const WHITE = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
const whitePos = (m) => Math.floor(m / 12) * 7 + WHITE[((m % 12) + 12) % 12];

function pairCost(f1, m1, f2, m2) {
  if (f1 === f2) return m1 === m2 ? 0 : 18;
  let d = m2 - m1;
  let a = f1;
  let b = f2;
  if (a > b) { [a, b] = [b, a]; d = -d; }
  const s = SPAN[a * 10 + b];
  let c = 0;
  if (d < s[0] || d > s[5]) c += 24 + 4 * Math.max(s[0] - d, d - s[5]);
  if (d < s[1]) c += 2 * (s[1] - d);
  if (d > s[4]) c += 2 * (d - s[4]);
  if (d < s[2]) c += s[2] - d;
  if (d > s[3]) c += d - s[3];
  if (d < 0 && a === 1) c += 4.5 + (isBlack(f1 === 1 ? m1 : m2) ? 4 : 0); // thumb passing under
  return c;
}

/** Can a set of fingers hold a chord? pitches ascending in right-hand terms. */
function shapeCost(pitches, fingers) {
  let c = 0;
  for (let i = 0; i < pitches.length; i++) {
    if (fingers[i] === 1 && isBlackR(pitches[i])) c += pitches.length === 1 ? 6 : pitches.length === 2 ? 2 : 0.4;
    if (fingers[i] === 4) c += pitches.length === 3 && i === 2 ? 1.1 : 0.6;
    if (fingers[i] === 5 && pitches.length === 1) c += 0.4;
    for (let j = i + 1; j < pitches.length; j++) {
      const d = pitches[j] - pitches[i];
      const s = SPAN[fingers[i] * 10 + fingers[j]];
      const w = j === i + 1 ? 1 : 0.5;
      if (d > s[5]) c += w * (12 + 4 * (d - s[5]));
      if (d > s[4]) c += w * 3 * (d - s[4]);
      if (d > s[3]) c += w * (d - s[3]);
      if (d < s[2]) c += w * 1.2 * (s[2] - d);
      if (d < s[0]) c += 20;
      if (d >= 12 && fingers[j] === 4) c += 3; // octaves belong to 1 and 5
    }
  }
  if (pitches.length === 2 && pitches[1] - pitches[0] >= 7 && fingers[1] - fingers[0] < 4) c += 2.5;
  if (pitches.length === 3 && pitches[2] - pitches[0] >= 7 && fingers[2] !== 5) c += 1.2;
  if (pitches.length >= 3) c *= 2; // block chords want their standard shape
  return c;
}
// Left-hand pitches are mirrored around D (62), which keeps black keys black.
const isBlackR = (m) => isBlack(m);

function shapes(count) {
  const out = [];
  const go = (from, cur) => {
    if (cur.length === count) { out.push(cur); return; }
    for (let f = from; f <= 5; f++) go(f + 1, [...cur, f]);
  };
  go(1, []);
  return out;
}
const SHAPES = [null, shapes(1), shapes(2), shapes(3), shapes(4), shapes(5)];

/**
 * slices: [{ t, end, pitches:[ascending], fixed:[finger|0], hold:[bool] }] -> array of finger arrays
 */
export function solve(slices, tempoSpt = 60 / 100 / 480, prefer = null) {
  if (!slices.length) return [];
  let prev = null;
  const back = [];
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    let options = SHAPES[s.pitches.length].map((f) => ({ f, own: shapeCost(s.pitches, f) + (prefer?.[i] && prefer[i].some((x, k) => x && x !== f[k]) ? 4 : 0), pos: 0 }));
    const fits = options.filter((o) => o.f.every((x, k) => !s.fixed[k] || s.fixed[k] === x));
    if (fits.length) options = fits;
    for (const o of options) {
      // Where the thumb would rest for this shape, in white keys.
      o.pos = s.pitches.reduce((sum, p, k) => sum + whitePos(p) - (s.pitches.length > 2 ? 2 : o.f[k] - 1), 0) / s.pitches.length;
    }
    if (!prev) {
      options.forEach((o) => { o.cost = o.own + (s.pitches.length === 1 ? startBias(slices, i, o.f[0]) : 0); o.from = -1; });
    } else {
      const p = slices[i - 1];
      const gap = Math.max(0, (s.t - p.t) * tempoSpt);
      const rest = Math.max(0, (s.t - p.end) * tempoSpt);
      const ease = rest > 0.45 ? 0.25 : gap > 0.9 ? 0.6 : 1; // time to move the hand freely
      for (const o of options) {
        let best = Infinity;
        let from = 0;
        for (let k = 0; k < prev.length; k++) {
          const q = prev[k];
          let c = q.cost;
          if (c >= best) continue;
          c += moveCost(p, q, s, o, ease);
          if (c < best) { best = c; from = k; }
        }
        o.cost = best + o.own;
        o.from = from;
      }
    }
    back.push(options);
    prev = options;
  }
  let k = prev.reduce((bi, o, i) => (o.cost < prev[bi].cost ? i : bi), 0);
  const res = new Array(slices.length);
  for (let i = slices.length - 1; i >= 0; i--) {
    res[i] = back[i][k].f;
    k = back[i][k].from;
  }
  return res;
}

function startBias(slices, i, f) {
  // Begin a rising line on a low finger and a falling line on a high one.
  const next = slices.slice(i + 1, i + 5).map((s) => s.pitches[0]);
  if (!next.length) return 0;
  const dir = next.reduce((a, b) => a + b, 0) / next.length - slices[i].pitches[0];
  return dir > 0 ? (f - 1) * 0.3 : (5 - f) * 0.3;
}

function moveCost(p, q, s, o, ease) {
  let c = 0;
  let same = p.pitches.length === s.pitches.length;
  for (let i = 0; i < s.pitches.length; i++) {
    const at = p.pitches.indexOf(s.pitches[i]);
    if (at < 0) same = false;
    else if (q.f[at] !== o.f[i]) c += s.hold[i] ? 60 : s.pitches.length > 2 && p.pitches.length > 2 ? 0.3 : 1.5; // a held key keeps its finger
  }
  if (same && q.f.every((x, i) => x === o.f[i])) return c;
  // Outer notes decide how the hand travels.
  const single = p.pitches.length === 1 && s.pitches.length === 1;
  if (single) {
    const d = Math.abs(s.pitches[0] - p.pitches[0]);
    const pc = pairCost(q.f[0], p.pitches[0], o.f[0], s.pitches[0]);
    c += (d > 12 ? Math.min(pc, 10) * 0.4 : ease < 0.5 ? Math.min(pc, 8) : pc) * ease;
    if (o.f[0] === 1 && isBlack(s.pitches[0]) && !isBlack(p.pitches[0])) c += 2;
  } else {
    // Chord to chord the whole hand resets; chord to melody note keeps its shape.
    const travel = Math.min(p.pitches.length, s.pitches.length) === 1 ? 0.35 : 0.08;
    for (let i = 0; i < s.pitches.length; i++) {
      if (s.hold[i]) continue;
      for (let j = 0; j < p.pitches.length; j++) {
        const d = Math.abs(p.pitches[j] - s.pitches[i]);
        if (d === 0) continue;
        if (q.f[j] === o.f[i]) c += (d <= 2 && travel > 0.1 ? 4 : 1.2) * ease;
        else if (d <= 9) c += Math.min(8, pairCost(q.f[j], p.pitches[j], o.f[i], s.pitches[i])) * travel * ease;
      }
    }
  }
  c += Math.min(9, Math.abs(o.pos - q.pos) * 1.1) * ease;
  return c;
}

/** Turn one hand's notes into slices, keeping held notes under the hand. */
export function slicesFor(notes, hand) {
  const byT = new Map();
  for (const n of notes) if (n.hand === hand) (byT.get(n.t) || byT.set(n.t, []).get(n.t)).push(n);
  const times = [...byT.keys()].sort((a, b) => a - b);
  let sounding = [];
  return times.map((t) => {
    const fresh = byT.get(t);
    sounding = sounding.filter((n) => n.t + n.dur > t && !fresh.some((f) => f.midi === n.midi));
    let all = [...fresh, ...sounding];
    const m = (n) => (hand === 'R' ? n.midi : 124 - n.midi);
    // One hand reaches about a tenth and has five fingers: let go of what can't be held.
    const span = () => Math.max(...all.map(m)) - Math.min(...all.map(m));
    while (all.length > fresh.length && (all.length > 5 || span() > 16)) all.pop();
    const uniq = [];
    for (const n of all.sort((a, b) => m(a) - m(b))) if (!uniq.some((u) => u.midi === n.midi)) uniq.push(n);
    const use = uniq.slice(0, 5);
    const slice = {
      t, end: Math.max(...fresh.map((n) => n.t + n.dur)), notes: use,
      pitches: use.map(m), fixed: use.map((n) => n.fix || 0), hold: use.map((n) => !fresh.includes(n)),
    };
    sounding = all;
    return slice;
  });
}

/** Write suggested fingers into the song wherever none is fixed. */
export function applyFingering(song) {
  const order = song.bars.map((_, i) => i);
  const c = compile(song, order);
  const at = (src) => song.bars[src[0]][src[1]][src[2]][src[3]].n[src[4]];
  for (const n of c.notes) { const p = at(n.src); n.fix = p.fu ? p.f : 0; }
  for (const hand of ['R', 'L']) {
    const sigs = song.bars.map((b) => barSignature(b, [hand])); // a hand's bar comes back even when the other hand differs
    const sl = slicesFor(c.notes, hand);
    const spt = c.bars.length ? c.bars[0].spt : undefined;
    let res = solve(sl, spt);
    // Bars that come back get the fingers they had the first time, so they are learned once.
    const first = new Map();
    const seen = new Map();
    const prefer = sl.map((s, i) => {
      const n = s.notes.find((x, k) => !s.hold[k]);
      const sig = sigs[n.bar];
      if (!seen.has(sig)) seen.set(sig, n.bar);
      const at0 = `${sig}@${s.t - c.bars[n.bar].t}`;
      if (seen.get(sig) === n.bar) { first.set(at0, [s.pitches, res[i]]); return null; }
      const f = first.get(at0);
      return f && s.pitches.map((p) => { const k = f[0].indexOf(p); return k < 0 ? 0 : f[1][k]; });
    });
    if (prefer.some(Boolean)) res = solve(sl, spt, prefer);
    sl.forEach((s, i) => s.notes.forEach((n, k) => {
      const p = at(n.src);
      if (!s.hold[k] && !p.fu) p.f = res[i][k];
    }));
  }
  return song;
}
