// Playing a whole song through at one's own speed: which bars went well, and which need work.
import { state, saveProgress } from './store.js';
import { progressOf } from './practice.js';
import { runs } from './bars.js';

const COST = { slip: 1, bad: 1, miss: 1, slow: 0.4, ok: 0 };

export class Through {
  constructor(comp) { this.comp = comp; this.bars = new Map(); }
  /** byEar: one note that nobody heard may be the microphone's fault, so it takes two of them. */
  note(t, how, byEar = false) {
    const i = t.notes.find((n) => Math.abs(n.t - t.t) < 2) || t.notes[0];
    const { bi } = this.comp.bars[i.bar];
    const b = this.bars.get(bi) || this.bars.set(bi, { n: 0, cost: 0, wrong: 0, miss: 0, slow: 0 }).get(bi);
    b.n++;
    b.cost += how === 'miss' && byEar ? 0.6 : COST[how] || 0;
    if (how === 'slip' || how === 'bad') b.wrong++;
    if (how === 'miss') b.miss++;
    if (how === 'slow') b.slow++;
  }
  /** weak: several slips, or slips on a good part of the notes; shaky: something small. */
  report() {
    const out = { t: Date.now(), of: 0, bars: {} };
    for (const [i, b] of this.bars) {
      const g = b.cost >= 1.9 || (b.cost >= 1 && b.cost / b.n >= 0.3) ? 2 : b.cost >= 0.8 ? 1 : 0;
      out.bars[i] = [g, b.wrong, b.miss, b.slow];
    }
    // Bars where nothing new is struck count with the one before.
    const struck = new Set(this.comp.onsets.map((o) => this.comp.bars[Math.max(0, this.comp.barAtTick(o.t + 1))].bi));
    for (const b of this.comp.bars) if (!struck.has(b.bi) && (!b.bi || out.bars[b.bi - 1])) out.bars[b.bi] ||= [0, 0, 0, 0];
    return out;
  }
}
export function saveRun(song, run) {
  run.of = song.bars.length;
  progressOf(song.id).run = run;
  saveProgress();
}
/** The last time the song was played through, with its bars sorted; null if there is none. */
export function lastRun(song) {
  const r = state.progress[song.id]?.run;
  if (!r?.bars || r.of !== song.bars.length) return null;
  const of = (g) => Object.keys(r.bars).filter((i) => r.bars[i][0] === g).map(Number).sort((a, b) => a - b);
  return { ...r, good: of(0), shaky: of(1), weak: of(2) };
}
/** Weak bars that belong together, worst first: [{ bars, wrong, miss, slow }]. */
export function spotsOf(run) {
  const list = run.weak.length ? run.weak : run.shaky;
  return runs(list).map(([a, b]) => {
    const bars = Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const sum = (k) => bars.reduce((s, i) => s + (run.bars[i]?.[k] || 0), 0);
    return { bars, wrong: sum(1), miss: sum(2), slow: sum(3) };
  }).sort((x, y) => (y.wrong + y.miss) / y.bars.length - (x.wrong + x.miss) / x.bars.length || y.slow - x.slow);
}
