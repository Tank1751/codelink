// Works out simple chords from the written notes and arranges a quiet backing band around them.
import { beatTicks, isCompound } from './model.js';
import { PPQ } from './theory.js';

const TYPES = [
  { n: '', iv: [0, 4, 7], p: 0 }, { n: 'm', iv: [0, 3, 7], p: 0 },
  { n: '7', iv: [0, 4, 7, 10], p: 0.1 }, { n: 'm7', iv: [0, 3, 7, 10], p: 0.13 },
  { n: 'dim', iv: [0, 3, 6], p: 0.16 },
];
const NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** One chord per half bar (or per bar when a bar can't be halved): [{ t, len, root, type, bass }] */
export function findChords(comp) {
  const out = [];
  let prev = null;
  for (const b of comp.bars) {
    const beat = beatTicks(b.time);
    const beats = Math.max(1, Math.round(b.len / beat));
    const scale = new Set([0, 2, 4, 5, 7, 9, 11].map((x) => (x + b.key * 7 + 84) % 12));
    const parts = beats >= 4 && beats % 2 === 0 ? 2 : 1;
    const len = b.len / parts;
    for (let p = 0; p < parts; p++) {
      const t0 = b.t + p * len;
      const t1 = t0 + len;
      const w = new Array(12).fill(0);
      let low = null;
      for (const n of comp.notes) {
        if (n.t >= t1) break;
        const ov = Math.min(t1, n.t + n.dur) - Math.max(t0, n.t);
        if (ov <= 0) continue;
        w[n.midi % 12] += (ov / PPQ) * (n.hand === 'L' ? 1.5 : 1) * ((n.t - t0) % beat === 0 ? 1.2 : 0.8);
        if (!low || n.midi < low) low = n.midi;
      }
      const total = w.reduce((a, c) => a + c, 0);
      if (!total) { out.push({ t: t0, len, ...(prev || { root: -1 }) }); continue; }
      let best = null;
      for (let r = 0; r < 12; r++) for (const ty of TYPES) {
        const set = new Set(ty.iv.map((i) => (r + i) % 12));
        let inside = 0;
        let missing = 0;
        let odd = 0; // notes nobody wrote that do not belong to the key either
        for (const pc of set) { inside += w[pc]; if (!w[pc]) { missing++; if (!scale.has(pc)) odd++; } }
        let s = (inside - (total - inside) * 0.7) / total - ty.p - missing * 0.13 - odd * 0.2;
        if (low != null && low % 12 === r) s += 0.17;
        else if (low != null && ty.n === '' && low % 12 === (r + 4) % 12) s += 0.1; // C with E in the bass is not E minor
        if (prev && prev.root === r && prev.type === ty) s += 0.1;
        if (!best || s > best.s) best = { s, root: r, type: ty };
      }
      prev = { root: best.root, type: best.type, bass: low != null && low < 60 ? low % 12 : best.root };
      out.push({ t: t0, len, ...prev });
    }
  }
  return out;
}
export const chordName = (c) => (c.root < 0 ? '' : NAMES[c.root] + c.type.n);

/** Backing events in song seconds. They never double the melody: only chords, bass and a light beat. */
export function backing(comp, style = 'band') {
  const ev = [];
  const sec = comp.tickToSec;
  const chords = findChords(comp);
  // Join equal neighbours for long, calm pads.
  const runs = [];
  for (const c of chords) {
    const l = runs[runs.length - 1];
    if (l && l.root === c.root && l.type === c.type && c.t - l.t < PPQ * 8) l.len += c.len;
    else runs.push({ ...c });
  }
  let last = null;
  if (style !== 'beat') {
    for (const c of runs) {
      if (c.root < 0) continue;
      const v = voicing(c, last);
      last = v;
      ev.push({ s: sec(c.t), k: 'pad', d: sec(c.t + c.len) - sec(c.t), m: v });
    }
  }
  if (style === 'pad') return ev;
  for (const c of chords) {
    if (c.root < 0 || style === 'beat') continue;
    ev.push({ s: sec(c.t), k: 'bass', d: (sec(c.t + c.len) - sec(c.t)) * 0.9, m: 36 + ((c.bass + 12 - 4) % 12) + 4 - 0 });
  }
  for (const b of comp.bars) {
    const beat = beatTicks(b.time);
    const n = Math.round(b.len / beat);
    const sub = isCompound(b.time) ? 3 : 2;
    const per = Math.max(n, Math.round(b.full / beat));
    const late = b.bar.pickup ? per - n : 0; // an upbeat is the end of a bar, not its start
    const four = per % 2 === 0;
    for (let i = late; i < n + late; i++) {
      const t = b.t + (i - late) * beat;
      if (i === 0 || (four && i % 4 === 2)) ev.push({ s: sec(t), k: 'kick', v: i === 0 ? 1 : 0.8 });
      if (four ? i % 2 === 1 : i > 0) ev.push({ s: sec(t), k: 'snare', v: four ? 0.8 : 0.45 });
      for (let j = 0; j < sub; j++) ev.push({ s: sec(t + (j * beat) / sub), k: 'hat', v: j === 0 ? 0.7 : 0.4 });
    }
  }
  return ev.sort((a, b) => a.s - b.s);
}

/** Close voicing around middle C that moves as little as possible. */
function voicing(c, last) {
  const pcs = c.type.iv.map((i) => (c.root + i) % 12);
  let best = null;
  for (let base = 52; base <= 62; base++) {
    const v = pcs.map((pc) => base + ((pc - (base % 12) + 12) % 12)).sort((a, b) => a - b);
    const mid = v.reduce((a, b) => a + b, 0) / v.length;
    const move = last ? Math.abs(mid - last.reduce((a, b) => a + b, 0) / last.length) : Math.abs(mid - 58);
    const s = move + Math.abs(mid - 59) * 0.4;
    if (!best || s < best.s) best = { s, v };
  }
  return best.v;
}
