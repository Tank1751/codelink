// The practice plan: which chunk, which hands and what speed come next.
import { state, saveProgress } from './store.js';

const DAY = 86400000;
export const GOALS = [0.7, 0.8, 0.9, 1];
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * The steps of one part. Every step starts slow (`from`) and climbs to its own `speed`; parts are first
 * learned up to a comfortable goal, and brought to full speed only once the whole song is known.
 * top: the speed this part was learned at before, when it only has to get faster.
 */
export function stepsFor(chunk, prev, goal = 0.8, top = 0) {
  const hands = chunk.R && chunk.L ? 'RL' : chunk.R ? 'R' : 'L';
  const names = { R: 'Right hand', L: 'Left hand', RL: 'Both hands' };
  if (top && top < goal - 0.001) return [{ hands, from: top, speed: goal, label: names[hands], faster: true }];
  const slow = 0.4;
  const steps = [];
  if (hands === 'RL') for (const h of ['R', 'L']) steps.push({ hands: h, from: slow, speed: Math.min(goal, 0.6), label: names[h] });
  steps.push({ hands, from: slow, speed: goal, label: names[hands] });
  if (prev && !prev.empty) steps.push({ hands: 'RL', from: r2(goal - 0.2), speed: goal, label: `Parts ${prev.n} and ${chunk.n}`, link: true });
  return steps;
}
/** How far this song's parts are taken for now. */
export const goalOf = (songId) => state.progress[songId]?.goal || state.settings.goal || 0.8;
export function planOf(songId, chunk, chunks) {
  const ch = state.progress[songId]?.chunks || {};
  const p = ch[chunk.id];
  const steps = stepsFor(chunk, chunks[chunk.n - 2], goalOf(songId), p?.done ? p.top || 1 : 0);
  if (steps[0].hands !== 'R' || steps[1]?.hands !== 'L') return steps;
  // One hand alone is left out where the same notes were learned in another part, or if this person starts with both.
  [['R', 0], ['L', 1]].forEach(([h, i]) => {
    const twin = (chunk[`like${h}`] || []).map((n) => chunks[n - 1]).find((c) => c && ch[c.id] && (ch[c.id].done || (ch[c.id].step || 0) > i));
    if (twin) steps[i].known = twin.n;
    if (twin || state.settings.together) steps[i].skip = true;
  });
  return steps;
}
/** The next step from here that is not left out. */
const from = (steps, i) => { let k = i; while (steps[k]?.skip) k++; return k; };
/** Everything is learned: now take the whole song a bit faster. Returns the new goal, or 0 at full speed. */
export function nextGoal(songId) { return GOALS.find((g) => g > goalOf(songId) + 0.001) || 0; }
export function raiseGoal(songId) {
  const g = nextGoal(songId);
  if (g) { progressOf(songId).goal = g; saveProgress(); }
  return g;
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
/**
 * Was a round good enough to go faster? About three of four notes have to be right, with few slips.
 * near: heard by microphone while the music plays, which misses some notes of thick chords.
 */
export function judge(r, near = false) {
  const clean = r.n > 0 && r.ok >= r.n * (near ? 0.7 : 0.75) - 1e-6 && r.bad <= Math.max(1, r.n * 0.2) && r.hard <= Math.max(1, r.n * 0.25);
  return { clean, perfect: clean && !r.bad && r.ok >= r.n * 0.93 };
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
const startEase = (step, songId) => Math.max(0, r2(step.speed - Math.max(0.3, step.from - pace(songId))));

/** Progress saved by the first version counted six steps up to full speed; bring it over to this plan. */
function modern(p, steps) {
  if (p.v === 2) return p;
  p.v = 2;
  if (p.done) { p.top = 1; return p; }
  const two = steps[0].hands === 'R' && steps[1]?.hands === 'L';
  if (two && p.step > 1) p.step = 2; else if (!two) p.step = 0;
  p.ease = r2(steps[Math.min(p.step || 0, steps.length - 1)].speed - steps[Math.min(p.step || 0, steps.length - 1)].from);
  return p;
}
export function chunkState(songId, chunk, steps) {
  const raw = progressOf(songId).chunks[chunk.id];
  if (!raw) { const step = from(steps, 0); return { step, ease: startEase(steps[step], songId), status: 'new', part: 0 }; }
  const p = modern(raw, steps);
  if (p.done && steps[0].faster) return { ...p, step: 0, ease: r2(steps[0].speed - p.top), status: 'faster', part: 1 };
  const due = p.done && Date.now() - p.last > 3 * DAY;
  return { ...p, status: due ? 'due' : p.done ? 'done' : 'going', part: p.done ? 1 : Math.min(1, (p.step || 0) / steps.length) };
}
/**
 * One result for the step at hand.
 * 'ok': good, go on (10% faster, or the next step); 'leap': the same after a flawless round the app heard.
 * 'up' and 'down': 5% after a clean or a rough round. 'hard': slower.
 * speed: what the player was really set to.
 */
export function markStep(songId, chunk, steps, result, speed = null) {
  const sp = progressOf(songId);
  const p = modern((sp.chunks[chunk.id] ||= { step: from(steps, 0), ease: startEase(steps[from(steps, 0)], songId), hard: 0, v: 2 }), steps);
  p.last = sp.last = Date.now();
  const s = steps[p.done ? 0 : Math.min(p.step || 0, steps.length - 1)];
  if (p.done) {
    // Already known: only getting faster changes anything.
    if (s.faster && ['ok', 'leap', 'up'].includes(result)) p.top = Math.min(s.speed, r2(Math.max(p.top, speed ?? p.top) + (result === 'up' ? 0.05 : 0.1)));
    saveProgress();
    return p;
  }
  const by = result === 'up' ? 0.05 : 0.1;
  const now = Math.min(speed ?? 9, r2(s.speed - (p.ease || 0)));
  if (result === 'hard') { if (p.hard != null) p.hard++; p.ease = r2(s.speed - Math.max(0.3, now - 0.1)); }
  if (result === 'down') p.ease = r2(s.speed - Math.max(0.3, now - 0.05));
  if (['ok', 'leap', 'up'].includes(result)) {
    if (p.ease > 0.01) p.ease = Math.max(0, r2(s.speed - now - by)); // climb to the target speed first
    else {
      p.step = from(steps, (p.step || 0) + 1);
      if (p.step >= steps.length) { p.done = true; p.step = steps.length; p.ease = 0; p.top = goalOf(songId); } else p.ease = r2(steps[p.step].speed - steps[p.step].from);
    }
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
    if (!sp.slow && !sp.own) return;
    delete sp.slow;
    delete sp.own;
    return saveProgress();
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
export const speedOf = (step, p) => Math.max(0.3, r2(step.speed - (p.ease || 0)));

/** What to practise next: started parts, then parts due for a refresh, then the next new one, then known ones that can go faster. */
export function nextUp(songId, chunks) {
  const st = chunks.filter((c) => !c.empty && !c.sameAs).map((c) => ({ c, s: chunkState(songId, c, planOf(songId, c, chunks)) }));
  const going = st.filter((x) => x.s.status === 'going').sort((a, b) => b.s.last - a.s.last)[0];
  return (going || st.find((x) => x.s.status === 'due') || st.find((x) => x.s.status === 'new') || st.find((x) => x.s.status === 'faster') || {}).c || null;
}
export function songPart(songId, chunks) {
  const list = chunks.filter((c) => !c.empty && !c.sameAs);
  if (!list.length) return 0;
  return list.reduce((s, c) => s + chunkState(songId, c, planOf(songId, c, chunks)).part, 0) / list.length;
}
/** Parts to mix in a review: everything already learned or well under way, in a random order that never repeats a part at once. */
export function mixNext(songId, chunks, now, rnd = Math.random) {
  const list = mixable(songId, chunks).filter((c) => c.n !== now);
  return list.length ? list[Math.floor(rnd() * list.length)] : null;
}
export const mixable = (songId, chunks) => chunks.filter((c) => !c.empty && !c.sameAs && ['done', 'due', 'faster'].includes(chunkState(songId, c, planOf(songId, c, chunks)).status));

// --- Keys that keep causing trouble ---
/** One try at one key. Older tries fade. */
export function noteKey(midi, hand, hard) {
  const k = (state.keys[midi] ||= { n: 0, bad: 0 });
  k.n = r2(k.n * 0.9 + 1); k.bad = r2(k.bad * 0.9 + (hard ? 1 : 0)); k.hand = hand;
}
/** One or two keys that give this person clearly more trouble than the others. `among`: only these (the song at hand). */
export function hardKeys(among = null) {
  const all = Object.entries(state.keys).map(([m, k]) => ({ midi: +m, ...k }));
  const n = all.reduce((s, k) => s + k.n, 0);
  if (n < 12) return [];
  const usual = all.reduce((s, k) => s + k.bad, 0) / n;
  return all.filter((k) => k.n >= 2.6 && k.bad / k.n >= Math.max(0.4, usual * 1.6) && (!among || among.has(k.midi)))
    .sort((a, b) => b.bad / b.n - a.bad / a.n).slice(0, 2).sort((a, b) => a.midi - b.midi);
}
