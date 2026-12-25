// The practice plan: which chunk, which hands and what speed come next.
import { state, saveProgress } from './store.js';

const DAY = 86400000;
export function stepsFor(chunk, prev) {
  const steps = [];
  const slow = chunk.level === 1 ? 0.8 : 0.6;
  if (chunk.R && chunk.L) {
    steps.push({ hands: 'R', speed: slow, label: 'Right hand' }, { hands: 'L', speed: slow, label: 'Left hand' });
    if (slow < 0.8) steps.push({ hands: 'RL', speed: 0.6, label: 'Both hands' });
    steps.push({ hands: 'RL', speed: 0.8, label: 'Both hands' }, { hands: 'RL', speed: 1, label: 'Both hands' });
  } else {
    const h = chunk.R ? 'R' : 'L';
    const label = h === 'R' ? 'Right hand' : 'Left hand';
    for (const speed of [0.6, 0.8, 1]) if (speed >= slow) steps.push({ hands: h, speed, label });
  }
  if (prev && !prev.empty) steps.push({ hands: 'RL', speed: 0.8, label: `Parts ${prev.n} and ${chunk.n}`, link: true });
  return steps;
}

export function progressOf(songId) {
  return (state.progress[songId] ||= { chunks: {}, last: 0 });
}
/**
 * How new parts of this song should start for this person: slower after parts that were often
 * too hard, a little faster after parts that never were.
 */
export function pace(songId) {
  const past = Object.values(progressOf(songId).chunks).filter((p) => p.done && p.hard != null).sort((a, b) => b.last - a.last).slice(0, 3);
  if (past.length < 2) return 0;
  const hard = past.reduce((s, p) => s + p.hard, 0) / past.length;
  return hard >= 2 ? 0.2 : hard >= 1 ? 0.1 : hard === 0 && past.length === 3 ? -0.1 : 0;
}
/** Remember where the player had to stop and look: seconds waited, per bar, newer practice counting more. */
export function noteWaits(songId, waits) {
  if (!waits.size) return;
  const slow = (progressOf(songId).slow ||= {});
  // One slip of the finger or the microphone is not a slow spot: few notes count for less.
  for (const [bar, [sum, n]] of waits) if (n) { const w = sum / (n + 2); slow[bar] = Math.round(((slow[bar] ?? w) * 0.5 + w * 0.5) * 100) / 100; }
  saveProgress();
}
/** The bars that hold this person up most, worst first. */
export function slowBars(songId, count) {
  const all = Object.entries(progressOf(songId).slow || {}).map(([b, s]) => [+b, s]).filter(([b]) => b < count);
  // Slower than this person usually is.
  const usual = all.length > 3 ? all.map(([, s]) => s).sort((a, b) => a - b)[all.length >> 1] : 0;
  return all.filter(([, s]) => s >= Math.max(0.5, usual * 1.5)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([b]) => b);
}
export function chunkState(songId, chunk, total) {
  const p = progressOf(songId).chunks[chunk.id];
  if (!p) return { step: 0, ease: pace(songId), status: 'new', part: 0 };
  const done = p.done;
  const due = done && Date.now() - p.last > 3 * DAY;
  return { ...p, status: due ? 'due' : done ? 'done' : 'going', part: done ? 1 : Math.min(1, (p.step || 0) / total) };
}
/** speed: what the player was really set to when "Too hard" was tapped. */
export function markStep(songId, chunk, steps, result, speed = null) {
  const sp = progressOf(songId);
  const p = (sp.chunks[chunk.id] ||= { step: 0, ease: pace(songId), hard: 0 });
  p.last = sp.last = Date.now();
  if (result === 'hard') {
    if (p.hard != null) p.hard++;
    const plan = (steps[p.step] || steps[steps.length - 1]).speed;
    const now = Math.min(speed ?? 9, plan - (p.ease || 0));
    p.ease = Math.round((plan - Math.max(0.3, now - 0.1)) * 100) / 100;
  }
  if (result === 'ok') {
    if (p.ease > 0.01) p.ease = Math.max(0, p.ease - 0.1); // climb back to the target speed first
    else { p.step = (p.step || 0) + 1; p.ease = 0; if (p.step >= steps.length) { p.done = true; p.step = steps.length; } }
  }
  saveProgress();
  return p;
}
/** After an edit, parts whose bars were all learned before stay learned. */
export function carryProgress(songId, before, after) {
  const sp = state.progress[songId];
  const ch = sp?.chunks;
  if (!ch) return;
  const last = (l) => (l.length ? l[l.length - 1].to : -1);
  if (last(before) !== last(after)) { // bars were added or removed: the numbers no longer match
    if (sp.slow) { delete sp.slow; return saveProgress(); }
    return;
  }
  let changed = false;
  for (const c of after) {
    if (ch[c.id] || c.sameAs) continue;
    const old = before.filter((o) => o.from <= c.to && o.to >= c.from).map((o) => [o, ch[o.id]]);
    const same = old.length === 1 && old[0][0].from === c.from && old[0][0].to === c.to;
    if (!old.length || !old.every(([, p]) => p && (p.done || same))) continue;
    ch[c.id] = { ...old[0][1] };
    changed = true;
  }
  if (changed) return saveProgress();
}
export const speedOf = (step, p) => Math.max(0.3, Math.round((step.speed - (p.ease || 0)) * 100) / 100);

/** What to practise next: started parts, then parts due for a refresh, then the next new one. */
export function nextUp(songId, chunks) {
  const list = chunks.filter((c) => !c.empty && !c.sameAs);
  const st = list.map((c) => ({ c, s: chunkState(songId, c, stepsFor(c, chunks[c.n - 2]).length) }));
  const going = st.filter((x) => x.s.status === 'going').sort((a, b) => b.s.last - a.s.last)[0];
  return (going || st.find((x) => x.s.status === 'due') || st.find((x) => x.s.status === 'new') || {}).c || null;
}
export function songPart(songId, chunks) {
  const list = chunks.filter((c) => !c.empty && !c.sameAs);
  if (!list.length) return 0;
  return list.reduce((s, c) => s + chunkState(songId, c, stepsFor(c, chunks[c.n - 2]).length).part, 0) / list.length;
}
