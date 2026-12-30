// Remembers how practising went: minutes, wrong notes, and the places where the same notes keep slipping.
import { state, saveStats, dayKey } from './store.js';
import { compile, barNo, beatTicks } from './model.js';

const r2 = (x) => Math.round(x * 100) / 100;
const UNHEARD = 0.4; // a note nobody heard may be the microphone's fault, so it never makes a slip on its own
const FADE = 0.85; // older tries count less and less

/** days: { date: [seconds, notes, wrong, unheard] }, spots: { 'bar.tick': [tries, wrong, unheard, hands] }, tries fading. */
export function statsOf(id) {
  const s = (state.stats[id] ||= {});
  s.days ||= {}; s.spots ||= {};
  return s;
}
const today = (id) => (statsOf(id).days[dayKey()] ||= [0, 0, 0, 0]);
export function addTime(id, seconds) {
  if (!(seconds > 0)) return;
  const d = today(id);
  d[0] = Math.round(d[0] + seconds);
}

/**
 * Takes in note by note how it went: 'ok', 'slow', 'slip' (a wrong key first), 'bad' (a wrong key instead), 'miss' (nothing heard).
 * Several misses in a row mean that somebody stopped playing, not that they made mistakes.
 */
export class Tally {
  constructor(song, comp) {
    this.song = song; this.comp = comp; this.open = [];
    const s = statsOf(song.id);
    if (s.of !== song.bars.length) { s.of = song.bars.length; s.spots = {}; } // bars were added or taken out
  }
  /** Returns the place if something went wrong there, else null. */
  note(t, how, sure = false) {
    if (how === 'miss') { this.open.push(t); return null; }
    if (this.open.length <= 3) for (const m of this.open) this.put(m, sure ? 'bad' : 'miss');
    this.open = [];
    return this.put(t, how);
  }
  stop() { this.open = []; }
  put(t, how) {
    const wrong = how === 'slip' || how === 'bad' ? 1 : 0;
    const miss = how === 'miss' ? 1 : 0;
    const d = today(this.song.id);
    d[1]++; d[2] += wrong; d[3] += miss;
    const n = t.notes.filter((x) => Math.abs(x.t - t.t) < 2); // not those held over from before
    if (!n.length) return null;
    const b = this.comp.bars[n[0].bar];
    const key = `${b.bi}.${n[0].t - b.t}`;
    const { spots } = statsOf(this.song.id);
    const o = spots[key] || [0, 0, 0, ''];
    const hands = ['R', 'L'].filter((h) => n.some((x) => x.hand === h)).join('');
    spots[key] = [r2(o[0] * FADE + 1), r2(o[1] * FADE + wrong), r2(o[2] * FADE + miss), hands];
    return wrong ? key : null;
  }
}

export const plain = (song) => compile(song, song.bars.map((_, i) => i));

/** Notes that keep going wrong, neighbours together, worst first: { keys, bars, count, from, to, q } */
export function troubles(song, { comp = plain(song), hands = null, quiet = false } = {}) {
  const s = state.stats[song.id];
  if (!s?.spots || s.of !== song.bars.length) return [];
  const at = new Map(comp.onsets.map((o, i) => [`${comp.bars[o.notes[0].bar].bi}.${o.t - comp.bars[o.notes[0].bar].t}`, i]));
  const all = Object.entries(s.spots).filter(([k]) => at.has(k)).map(([key, [n, w, m, h]]) => ({ key, i: at.get(key), n, bad: w + m * UNHEARD, w, h }));
  const tries = all.reduce((x, p) => x + p.n, 0);
  const usual = tries ? all.reduce((x, p) => x + p.bad, 0) / tries : 0;
  const limit = Math.min(0.7, Math.max(0.45, usual * 1.6));
  const heard = (p) => !hands || [...p.h].some((h) => hands[h]);
  const hush = (p) => quiet && s.away?.[p.key] > Date.now() - 2 * 86400000;
  const list = all.filter((p) => p.n >= 2.5 && p.w >= 1.4 && p.bad / p.n >= limit && heard(p) && !hush(p)).sort((a, b) => a.i - b.i);
  const groups = [];
  for (const p of list) {
    const g = groups[groups.length - 1];
    if (g && p.i - g[g.length - 1].i <= 2 && p.i - g[0].i <= 8) g.push(p); else groups.push([p]);
  }
  return groups.map((g) => ({ g, bad: g.reduce((x, p) => x + p.bad, 0) })).sort((a, b) => b.bad - a.bad).slice(0, 3)
    .map(({ g }) => ({ keys: g.map((p) => p.key), hands: ['R', 'L'].filter((h) => g.some((p) => p.h.includes(h))).join(''), bars: [...new Set(g.map((p) => +p.key.split('.')[0]))],
      count: g.reduce((x, p) => x + comp.onsets[p.i].notes.filter((n) => p.h.includes(n.hand)).length, 0), ...around(comp, g[0].i, g[g.length - 1].i, hands) }));
}
/** The stretch to loop: from the note before to the note after, in whole beats, at least four things to play. */
function around(comp, i, j, hands) {
  const list = comp.onsets.map((o, k) => k).filter((k) => (k >= i && k <= j) || !hands || comp.onsets[k].notes.some((n) => hands[n.hand]));
  let a = list.indexOf(i);
  let b = list.indexOf(j);
  const t = (k) => comp.onsets[list[k]].t;
  const beat = (x) => { const c = comp.bars[Math.max(0, comp.barAtTick(x))]; return [c, beatTicks(c.time)]; };
  const near = (x, y) => Math.abs(t(x) - t(y)) <= beat(t(x))[1] * 2;
  if (a > 0 && near(a - 1, a)) a--;
  if (b < list.length - 1 && near(b + 1, b)) b++;
  while (b - a < 3 && (a > 0 && near(a - 1, a) || b < list.length - 1 && near(b + 1, b))) if (a > 0 && near(a - 1, a)) a--; else b++;
  const [c, bt] = beat(t(a));
  const from = c.t + Math.floor((t(a) - c.t) / bt) * bt;
  const [d, et] = beat(t(b));
  const to = Math.min(d.t + d.len, d.t + (Math.floor((t(b) - d.t) / et) + 1) * et);
  return { from, to, q: `${c.bi + 1}.${from - c.t}-${d.bi + 1}.${to - d.t}` };
}
/** "6.480-7.960": from a tick in bar 6 to a tick in bar 7. */
export function parseNotes(text, count) {
  const m = /^(\d{1,4})\.(\d{1,5})-(\d{1,4})\.(\d{1,5})$/.exec(text || '');
  if (!m) return null;
  const [a, x, b, y] = m.slice(1).map(Number);
  if (a < 1 || b < a || b > count || b - a > 8 || (a === b && y <= x)) return null;
  return { bars: Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i), a: x, b: y };
}
/** Leave these alone for two days. */
export function hushTrouble(id, keys) {
  const s = statsOf(id);
  const old = Date.now() - 2 * 86400000;
  s.away = Object.fromEntries([...Object.entries(s.away || {}).filter(([, t]) => t > old), ...keys.map((k) => [k, Date.now()])]);
  saveStats();
}

// --- Numbers for the stats pages ---
export const secondsOf = (id) => Object.values(state.stats[id]?.days || {}).reduce((s, d) => s + d[0], 0);
const per100 = (bad, n) => Math.round((bad / n) * 100);
/** Wrong notes in 100, day by day, only days with enough notes. */
export const dayRates = (id) => Object.entries(state.stats[id]?.days || {}).filter(([, d]) => d[1] >= 20).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, d]) => ({ day, rate: (d[2] / d[1]) * 100, n: d[1] }));
/** How it goes lately (the last 200 notes or so) and how it went before that. */
export function rates(id) {
  const days = Object.entries(state.stats[id]?.days || {}).sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([, d]) => d);
  const now = [0, 0, 0];
  const past = [0, 0, 0];
  for (const d of days) { const to = now[0] < 200 ? now : past; to[0] += d[1]; to[1] += d[2]; to[2] += d[3]; }
  if (now[0] < 20) return null;
  return { n: now[0], wrong: per100(now[1], now[0]), unheard: per100(now[2], now[0]), before: past[0] >= 100 ? per100(past[1], past[0]) : null };
}
function sumSpots(id, test) {
  let n = 0; let w = 0;
  for (const [k, v] of Object.entries(state.stats[id]?.spots || {})) if (test(+k.split('.')[0], v[3])) { n += v[0]; w += v[1]; }
  return { n, rate: n ? (w / n) * 100 : 0 };
}
export const barRate = (id, i) => sumSpots(id, (b) => b === i);
/** Only where one hand plays alone, since a chord does not tell which hand slipped. */
export function handRates(id) {
  const R = sumSpots(id, (b, h) => h === 'R');
  const L = sumSpots(id, (b, h) => h === 'L');
  return R.n >= 15 && L.n >= 15 ? { R: R.rate, L: L.rate } : null;
}
/** The part that goes best and the one that goes worst; null while there is no real difference. */
export function bestAndWorst(id, chunks) {
  const list = chunks.filter((c) => !c.empty && !c.sameAs).map((c) => {
    const twins = chunks.filter((x) => x === c || x.sameAs === c.n);
    return { c, ...sumSpots(id, (b) => twins.some((x) => b >= x.from && b <= x.to)) };
  }).filter((x) => x.n >= 12).sort((a, b) => a.rate - b.rate || b.n - a.n);
  const [best, worst] = [list[0], list[list.length - 1]];
  return list.length > 1 && worst.rate - best.rate >= 4 ? { best, worst } : null;
}
export const sayTrouble = (song, x) => { const no = barNo(song, x.bars[0]); return no ? `bar ${no}` : 'the upbeat'; };
