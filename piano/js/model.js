// Song model. A song is plain JSON:
// { id, title, composer, key, time:[n,d], tempo, playRepeats, bars:[bar] }
// bar  = { R:[voice], L:[voice], key?, time?, tempo?, section?, double?, repeatStart?, repeatEnd?, ending?, clefR?, clefL?, pickup? }
// voice = [event];  event = { b: 1|2|4|8|16|32, dots, tup:null|[3,2], n:[note], hid?, arp? }  (n empty = rest)
// note = { l, a, o, f?: finger 1-5, fu?: finger is fixed (printed or set by the user), tie? }
import { PPQ, WHOLE, midiOf, stepOf, ticksOf } from './theory.js';

export const HANDS = ['R', 'L'];
export const evTicks = (e) => ticksOf(e.b, e.dots || 0, e.tup);
export const voiceTicks = (v) => v.reduce((s, e) => s + evTicks(e), 0);
export const beatTicks = (time) => (isCompound(time) ? (WHOLE / time[1]) * 3 : WHOLE / time[1]);
export const isCompound = (time) => time[1] >= 8 && time[0] % 3 === 0 && time[0] > 3;
export const timeTicks = (time) => (WHOLE * time[0]) / time[1];

/** Fill in the running key, time and tempo for each bar, and its real length. */
export function barInfo(song) {
  let key = song.key || 0;
  let time = song.time || [4, 4];
  let tempo = song.tempo || 100;
  let clefR = 'G';
  let clefL = 'F';
  const sum = (bar) => Math.max(0, ...HANDS.flatMap((h) => (bar[h] || []).map(voiceTicks)));
  let up = song.bars[0]?.pickup ? sum(song.bars[0]) : 0; // the upbeat a repeat goes back to
  return song.bars.map((bar, i) => {
    if (bar.pickup) up = sum(bar);
    if (bar.key != null) key = bar.key;
    if (bar.time) time = bar.time;
    if (bar.tempo) tempo = bar.tempo;
    if (bar.clefR) clefR = bar.clefR;
    if (bar.clefL) clefL = bar.clefL;
    const full = timeTicks(time);
    let longest = 0;
    for (const h of HANDS) for (const v of bar[h] || []) longest = Math.max(longest, voiceTicks(v));
    const fills = up && (bar.repeatEnd || i === song.bars.length - 1 || song.bars[i + 1].pickup) && Math.abs(longest + up - full) < 2; // short, because the upbeat completes it
    const len = (bar.pickup || fills) && longest > 0 ? Math.min(longest, full) : Math.max(full, longest);
    return { i, key, time, tempo, len, full, clefR, clefL };
  });
}

/** Bars whose note values don't add up: the most reliable sign of a reading mistake. */
export function findIssues(song) {
  const info = barInfo(song);
  const issues = [];
  song.bars.forEach((bar, i) => {
    if (bar.ok) return; // looked at and approved
    for (const h of HANDS) {
      (bar[h] || []).forEach((v, vi) => {
        const got = voiceTicks(v);
        const want = Math.min(info[i].full, info[i].len);
        if (v.length && Math.abs(got - want) > 1) {
          issues.push({ bar: i, hand: h, voice: vi, got, want, text: `${h === 'R' ? 'Right' : 'Left'} hand has ${beats(got)} beats instead of ${beats(want)}` });
        }
      });
    }
    if (bar.unsure && !issues.some((x) => x.bar === i)) issues.push({ bar: i, text: bar.unsure });
  });
  return issues;
}
const beats = (t) => +(t / PPQ).toFixed(2);

/** A bracket may be named only on its first bar: a first ending runs on to its repeat sign. */
export function fillEndings(bars) {
  bars.forEach((b, i) => {
    if (b.ending !== 1 || b.repeatEnd) return;
    let j = i + 1;
    while (j < bars.length && !bars[j].ending && !bars[j].repeatEnd && !bars[j].repeatStart) j++;
    if (bars[j]?.repeatEnd && (!bars[j].ending || bars[j].ending === 1)) for (let k = i + 1; k <= j; k++) bars[k].ending = 1;
  });
}

/** The number printed on the sheet: a short first bar is not counted, so it is 0. */
export const barNo = (song, i) => i + (song.bars[0]?.pickup ? 0 : 1);

/** Order in which bars are played, following repeat signs and 1st/2nd endings. */
export function playOrder(song, repeats = true) {
  const bars = song.bars;
  if (!repeats) return bars.map((_, i) => i);
  const order = [];
  let start = 0;
  let pass = 1;
  let i = 0;
  while (i < bars.length && order.length < 4000) {
    const b = bars[i];
    if (b.repeatStart && i !== start) { start = i; pass = 1; }
    if (b.ending && b.ending !== pass) {
      // Skip a bracket that belongs to the other pass.
      const e = b.ending;
      while (i < bars.length && bars[i].ending === e) i++;
      if (e < pass) continue;
      start = i;
      continue;
    }
    order.push(i);
    if (b.repeatEnd && pass === 1) { pass = 2; i = start; continue; }
    if (b.repeatEnd && pass > 1) { pass = 1; start = i + 1; }
    else if (b.ending && b.ending === pass && pass > 1 && (!bars[i + 1] || bars[i + 1].ending !== pass)) { pass = 1; start = i + 1; }
    i++;
  }
  return order;
}

/**
 * Lay a list of bars out in time.
 * Returns { bars, notes, onsets, end, tickToSec, secToTick }.
 * notes: sounding notes (ties merged) { t, dur, midi, hand, bar, k, src, finger, key }
 */
/** picked: the order is a choice of bars, so notes tied across a gap in it do not belong together. */
export function compile(song, order = playOrder(song, song.playRepeats !== false), picked = false) {
  const info = barInfo(song);
  const bars = [];
  const notes = [];
  let t = 0;
  const open = { R: new Map(), L: new Map() };
  order.forEach((bi, k) => {
    const bar = song.bars[bi];
    const inf = info[bi];
    const jump = picked && k > 0 && bi !== order[k - 1] + 1;
    if (jump) { open.R = new Map(); open.L = new Map(); }
    bars.push({ ...inf, bi, no: barNo(song, bi), k, t, bar, jump });
    for (const h of HANDS) {
      const ending = new Map();
      (bar[h] || []).forEach((v, vi) => {
        let at = t;
        v.forEach((e, ei) => {
          const dur = evTicks(e);
          e.n.forEach((p, ni) => {
            const midi = midiOf(p);
            const from = ending.get(midi)?.t < at ? ending : open[h]; // tied from this bar or the one before
            const held = from.get(midi);
            let note;
            if (held && held.t + held.dur === at) {
              from.delete(midi);
              held.dur += dur;
              held.parts.push(`${k}.${h}.${vi}.${ei}.${ni}`);
              note = held;
            } else {
              note = { t: at, dur, midi, step: stepOf(p), hand: h, bar: k, k: `${k}.${h}.${vi}.${ei}.${ni}`, src: [bi, h, vi, ei, ni], finger: p.f || 0, arp: !!e.arp, ni, parts: [] };
              note.parts.push(note.k);
              notes.push(note);
            }
            if (p.tie) ending.set(midi, note);
          });
          at += dur;
        });
      });
      open[h] = ending;
    }
    t += inf.len;
  });
  notes.sort((a, b) => a.t - b.t || a.midi - b.midi);

  // Tempo map: seconds at the start of each bar, at written speed.
  let sec = 0;
  for (const b of bars) {
    b.spt = 60 / b.tempo / PPQ; // seconds per tick; tempo counts quarter notes
    b.sec = sec;
    sec += b.len * b.spt;
  }
  const end = t;
  const endSec = sec;
  const barAtTick = (x) => search(bars, (b) => b.t <= x);
  const tickToSec = (x) => {
    if (!bars.length) return 0;
    const b = bars[Math.max(0, barAtTick(x))];
    return b.sec + (x - b.t) * b.spt;
  };
  const secToTick = (s) => {
    if (!bars.length) return 0;
    const b = bars[Math.max(0, search(bars, (z) => z.sec <= s))];
    return b.t + (s - b.sec) / b.spt;
  };
  const onsets = [];
  for (const n of notes) {
    const last = onsets[onsets.length - 1];
    if (last && last.t === n.t) last.notes.push(n);
    else onsets.push({ t: n.t, notes: [n] });
  }
  return { song, order, bars, notes, onsets, end, endSec, tickToSec, secToTick, barAtTick };
}

/** Last index where test holds in a sorted array, or -1. */
export function search(arr, test) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (test(arr[mid])) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** A fingerprint of what a bar sounds like in one or both hands, to spot repeats. */
export function barSignature(bar, hands = HANDS) {
  return hands
    .map((h) => (bar[h] || [])
      .map((v) => {
        let at = 0;
        const parts = [];
        for (const e of v) {
          if (e.n.length) parts.push(`${at}:${evTicks(e)}:${e.n.map(midiOf).sort((a, b) => a - b).join(',')}`);
          at += evTicks(e);
        }
        return parts.join(' ');
      })
      .filter(Boolean)
      .sort()
      .join('|'))
    .join('/');
}
