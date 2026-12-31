// Where a song repeats itself: whole bars, or only what one hand plays.
import { barSignature, barNo } from './model.js';

/** Per bar { src, first, last } where this bar and its neighbour copy earlier ones, else null. origin: name the first place, never a copy of it. */
function runsOf(sig, origin) {
  const same = (i, j) => i < sig.length && j < i && sig[i] && sig[i] === sig[j];
  const res = sig.map(() => null);
  for (let i = 1; i < sig.length;) {
    let best = 0;
    let src = -1;
    for (let j = 0; j < i; j++) {
      if (!same(i, j) || (origin && res[j])) continue;
      let n = 1;
      while (j + n < i && same(i + n, j + n) && !(origin && res[j + n])) n++; // never longer than up to where the copy begins
      if (n > best) { best = n; src = j; }
    }
    if (best < 2) { i++; continue; }
    for (let k = 0; k < best; k++) res[i + k] = { src: src + k, first: k === 0, last: k === best - 1 };
    i += best;
  }
  return res;
}
/** both: whole bars that come again; R and L: what one hand plays, traced back to where it came first. */
export function barRepeats(song) {
  const sig = (hs) => song.bars.map((b) => { const x = hs.map((h) => barSignature(b, [h])); return x.some((y) => y.split('/')[0]) ? x.join('#') : ''; });
  return { R: runsOf(sig(['R']), true), L: runsOf(sig(['L']), true), both: runsOf(sig(['R', 'L']), false) };
}

/** Stretches of bars that were there before: { from, to, hand: 'R', 'L' or '' for both, text }. */
export function stretches(song) {
  const { R, L, both } = barRepeats(song);
  const out = [];
  let cur = null;
  song.bars.forEach((_, i) => {
    const now = both[i] ? { b: both[i].src } : R[i] && R[i].src === L[i]?.src ? { b: R[i].src } : R[i] || L[i] ? { r: R[i]?.src, l: L[i]?.src } : null;
    const on = cur && now && ['b', 'r', 'l'].every((k) => (cur.now[k] == null) === (now[k] == null) && (now[k] == null || now[k] === cur.now[k] + i - cur.from));
    if (on) { cur.to = i; return; }
    cur = now && { from: i, to: i, now };
    if (cur) out.push(cur);
  });
  return out.map(({ from, to, now }) => {
    const at = (src) => say(song, src, src + to - from);
    const { b, r, l } = now;
    return { from, to, hand: b != null || (r != null && l != null) ? '' : r != null ? 'R' : 'L',
      text: b != null ? `Same as ${at(b)}` : r != null && l != null ? `Right hand as in ${at(r)}, left hand as in ${at(l)}` : `${r != null ? 'Right' : 'Left'} hand as in ${at(r ?? l)}` };
  });
}

/** Notes of one hand in one bar, as a set of "when, how long, which". */
const notesOf = (bar, h) => new Set(barSignature(bar, [h]).split('/')[0].split(/[| ]/).filter(Boolean).flatMap((x) => { const [at, d, ms] = x.split(':'); return ms.split(',').map((m) => `${at}:${d}:${m}`); }));

/** Earlier parts whose left or right hand is the same, and earlier bars that are nearly the same: adds likeR, likeL and near. */
export function linkParts(song, chunks) {
  const hand = (c, h) => song.bars.slice(c.from, c.to + 1).map((b) => barSignature(b, [h])).join('#').replace(/^#+|#+$/g, '');
  const keys = chunks.map((c) => ({ R: hand(c, 'R'), L: hand(c, 'L') }));
  chunks.forEach((c, i) => {
    if (c.empty) return;
    for (const h of ['R', 'L']) c[`like${h}`] = chunks.slice(0, i).filter((o, k) => !o.empty && !o.sameAs && keys[i][h] && keys[k][h] === keys[i][h]).map((o) => o.n);
    if (c.sameAs) return;
    let best = null;
    for (let off = c.to - c.from + 1; off <= c.from; off++) {
      let all = 0; let diff = 0;
      for (let b = c.from; b <= c.to; b++) for (const h of ['R', 'L']) {
        const x = notesOf(song.bars[b], h); const y = notesOf(song.bars[b - off], h);
        const both = [...x].filter((n) => y.has(n)).length;
        all += Math.max(x.size, y.size); diff += Math.max(x.size, y.size) - both;
      }
      if (all >= 8 && diff <= 3 && diff / all <= 0.15 && (!best || diff < best.diff)) best = { diff, from: c.from - off, to: c.to - off };
    }
    if (best) c.near = best;
  });
}
const say = (song, a, b) => { const [x, y] = [Math.max(1, barNo(song, a)), barNo(song, b)]; return x === y ? `bar ${x}` : `bars ${x}\u2013${y}`; };
/** "Like bars 1-4, only 1 note is different", "Left hand as in part 1", or ''. */
export function likeText(song, c) {
  if (c.near) return `Like ${say(song, c.near.from, c.near.to)}${c.near.diff ? `, only ${c.near.diff} note${c.near.diff > 1 ? 's are' : ' is'} different` : ''}`;
  const R = c.likeR?.[0]; const L = c.likeL?.[0];
  if (R && L) return R === L ? `Same notes as part ${R}` : `Right hand as in part ${R}, left hand as in part ${L}`;
  return L ? `Left hand as in part ${L}` : R ? `Right hand as in part ${R}` : '';
}
