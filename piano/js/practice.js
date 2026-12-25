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
export function chunkState(songId, chunk, total) {
  const p = progressOf(songId).chunks[chunk.id];
  if (!p) return { step: 0, ease: 0, status: 'new', part: 0 };
  const done = p.done;
  const due = done && Date.now() - p.last > 3 * DAY;
  return { ...p, status: due ? 'due' : done ? 'done' : 'going', part: done ? 1 : Math.min(1, (p.step || 0) / total) };
}
export function markStep(songId, chunk, steps, result) {
  const sp = progressOf(songId);
  const p = (sp.chunks[chunk.id] ||= { step: 0, ease: 0 });
  p.last = sp.last = Date.now();
  if (result === 'hard') p.ease = Math.min(0.4, (p.ease || 0) + 0.1);
  if (result === 'ok') {
    if (p.ease > 0.01) p.ease = Math.max(0, p.ease - 0.1); // climb back to the target speed first
    else { p.step = (p.step || 0) + 1; p.ease = 0; if (p.step >= steps.length) { p.done = true; p.step = steps.length; } }
  }
  saveProgress();
  return p;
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
