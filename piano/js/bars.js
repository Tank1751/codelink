// A choice of bars to practise, such as "3-5,8". Counted from 1 as they stand in the song, an upbeat included.
import { barNo } from './model.js';

/** "3-5,8" -> [2, 3, 4, 7]. Bars the song does not have are left out. */
export function parseBars(text, count) {
  const out = new Set();
  for (const p of String(text || '').split(',')) {
    const m = /^\s*(\d{1,4})\s*(?:-\s*(\d{1,4})\s*)?$/.exec(p);
    if (!m) continue;
    const [a, b] = [+m[1], +(m[2] ?? m[1])].sort((x, y) => x - y);
    for (let i = Math.max(1, a); i <= Math.min(count, b); i++) out.add(i - 1);
  }
  return [...out].sort((a, b) => a - b);
}

/** Neighbours joined: [2, 3, 4, 7] -> [[2, 4], [7, 7]]. */
export function runs(list) {
  const out = [];
  for (const i of [...list].sort((a, b) => a - b)) {
    const l = out[out.length - 1];
    if (l && i <= l[1] + 1) l[1] = Math.max(l[1], i); else out.push([i, i]);
  }
  return out;
}
export const formatBars = (list) => runs(list).map(([a, b]) => (a === b ? `${a + 1}` : `${a + 1}-${b + 1}`)).join(',');

/** For reading: "bar 4", "bars 3–5, 8", "bars 1, 3, 5 and 4 more". */
export function sayBars(song, list) {
  const up = list.some((i) => barNo(song, i) < 1);
  const rs = runs(list.filter((i) => barNo(song, i) >= 1)).map(([a, b]) => [barNo(song, a), barNo(song, b)]);
  if (!rs.length) return up ? 'upbeat' : '';
  const shown = rs.slice(0, 3);
  const left = rs.slice(3).reduce((s, [a, b]) => s + b - a + 1, 0);
  const text = shown.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
  return `${up ? 'upbeat, ' : ''}${rs.length === 1 && rs[0][0] === rs[0][1] ? 'bar' : 'bars'} ${text}${left ? ` and ${left} more` : ''}`;
}

/** Like sayBars, but whole parts are called parts: "parts 1–3, 5". */
export function sayChoice(song, list, chunks) {
  const set = new Set(list);
  const ps = chunks.filter((c) => !c.empty && Array.from({ length: c.to - c.from + 1 }, (_, i) => c.from + i).every((i) => set.has(i)));
  if (ps.length < 2 || ps.reduce((s, c) => s + c.to - c.from + 1, 0) !== set.size) return sayBars(song, list);
  const rs = runs(ps.map((c) => c.n));
  return `parts ${rs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ')}`;
}

/** The bars before (d -1) or after (d 1) a choice, as many as it has; null at the end of the song. */
export function shiftBars(list, d, count) {
  const a = Math.min(...list);
  const b = Math.max(...list);
  const from = d > 0 ? b + 1 : Math.max(0, a - list.length);
  const to = d > 0 ? Math.min(count - 1, b + list.length) : a - 1;
  return from > to ? null : Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** The choices used last for a song come first, each with the speed it was left at. known: the notes were learned already. */
export function keepChoice(sp, bars, speed, known = false) {
  const old = (Array.isArray(sp.own) ? sp.own : []).filter((x) => x && x.b !== bars);
  sp.own = [{ b: bars, v: Math.round(speed * 100) / 100, ...(known ? { k: 1 } : {}) }, ...old].slice(0, 5);
}
export const choicesOf = (sp, count) => (Array.isArray(sp?.own) ? sp.own : []).filter((x) => x && typeof x.b === 'string' && parseBars(x.b, count).length && formatBars(parseBars(x.b, count)) === x.b);
