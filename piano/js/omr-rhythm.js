// Works out when every note of a bar is played.
// Input: for each staff the symbols from left to right with their written lengths.
// Notes that sit above each other start together; within a staff up to two rhythms (voices) can
// run side by side, as in "long low note under a chord". A beam search tries the possible start
// times and keeps the reading in which all voices fill the bar with the fewest invented gaps.
import { ticksOf, writeDuration, PPQ, WHOLE } from './theory.js';

const BEAM = 260;
const LIMIT = 5.5; // readings that cost more than this are shown to the user for checking

export function solveBar(staves, threes, time, x0, x1, D) {
  const full = (WHOLE * time[0]) / time[1];
  const evs = [];
  staves.forEach((list, s) => list.forEach((e) => evs.push({ e, s, x: e.x, nom: ticksOf(e.b, e.dots || 0) })));
  const empty = staves.map(() => []);
  if (!evs.length) return { ok: true, voices: empty };

  // A whole rest alone in a bar means "rest for the whole bar", whatever the metre.
  for (const q of evs) if (q.e.rest && q.e.b === 1 && evs.filter((o) => o.s === q.s).length === 1) q.whole = true;
  markTriplets(evs, threes);

  const work = evs.filter((q) => !q.whole).sort((a, b) => a.x - b.x);
  const cols = [];
  for (const q of work) {
    const c = cols[cols.length - 1];
    if (c && q.x - c.x < (q.e.rest || c.list.some((o) => o.e.rest) ? 0.8 : 0.5) * D && !c.list.some((o) => o.s === q.s && clash(o.e, q.e, D))) { c.list.push(q); c.x = Math.min(c.x, q.x); } else cols.push({ x: q.x, list: [q] });
  }
  let best = null;
  if (cols.length) {
    best = search(cols, staves.length, full, x1, D);
    if (!best || best.cost > 3.6 || odd(best, full)) {
      // Perhaps a triplet whose "3" was missed.
      const alt = search(cols, staves.length, full, x1, D, true);
      if (alt && (!best || alt.cost + 0.8 < best.cost || (odd(best, full) && !odd(alt, full) && alt.cost < best.cost + 2))) best = alt;
    }
  }
  const voices = staves.map(() => []);
  const ok = !cols.length || (!!best && best.cost < LIMIT && !odd(best, full));
  if (cols.length && !best) best = fallback(cols, staves.length);
  let gap = false;
  if (best) {
    // Two voices only where notes really overlap.
    const single = staves.map((_, s) => {
      const mine = best.put.filter((p) => p.q.s === s);
      if (mine.some((p, i) => i && mine[i - 1].t + mine[i - 1].d > p.t)) return false;
      mine.forEach((p) => { p.v = 0; });
      return true;
    });
    for (let s = 0; s < staves.length; s++) for (let v = 0; v < 2; v++) {
      const list = best.put.filter((p) => p.q.s === s && p.v === v);
      if (!list.length) continue;
      const out = [];
      let at = 0;
      // A hole in a lone voice means a symbol was missed; a missed short rest is harmless.
      // No rest is a dotted 16th or a part of a triplet by itself: then some length is wrong.
      const hole = (n) => { if ((single[s] && n >= PPQ) || Math.round(n) % (PPQ / 4)) gap = true; };
      // One note floating between two holes of a second voice is a misread length as well.
      if (!single[s] && list.length === 1 && list[0].t > 0 && list[0].t + list[0].d < full) gap = true;
      for (const p of list) {
        if (p.t > at) for (const w of writeDuration(p.t - at)) out.push({ b: w.base, dots: w.dots, tup: w.tup, ...(single[s] ? {} : { hid: true }) });
        hole(p.t - at);
        out.push({ b: p.q.e.b, dots: p.dot ?? (p.q.e.dots || 0), tup: p.trip ? [3, 2] : null, e: p.q.e });
        at = p.t + p.d;
      }
      if (at < full) { for (const w of writeDuration(full - at)) out.push({ b: w.base, dots: w.dots, tup: w.tup, ...(single[s] ? {} : { hid: true }) }); hole(full - at); }
      voices[s].push(out);
    }
    // The voice that starts the bar comes first.
    for (const v of voices) v.sort((a, b) => (a[0].hid ? 1 : 0) - (b[0].hid ? 1 : 0));
  }
  for (const q of evs) if (q.whole) voices[q.s].push(writeDuration(full).map((w) => ({ b: w.base, dots: w.dots, tup: null })));
  return { ok, voices, gap, cost: best?.cost };
}

/** Of two rhythms on one staff one runs through the whole bar; two halves that just overlap, with their stems
 * in the same direction or the second off the beat, mean something was misread. */
function odd(r, full) {
  const staves = [...new Set(r.put.map((p) => p.q.s))];
  return staves.some((s) => {
    const mine = r.put.filter((p) => p.q.s === s);
    // Two voices are told apart by their stems.
    if (!mine.some((a, i) => a.q.e.stem && mine.some((b, j) => j > i && b.q.e.stem && b.v !== a.v && b.q.e.up === a.q.e.up && b.t < a.t + a.d && a.t < b.t + b.d))
      && ![0, 1].some((v) => mine.find((p) => p.v === v)?.t % PPQ)) return false;
    return ![0, 1].some((v) => {
      let at = 0;
      for (const p of mine) if (p.v === v) { if (p.t !== at) return false; at = p.t + p.d; }
      return at === full;
    });
  });
}

const clash = (a, b, D) => Math.abs(a.x - b.x) > 0.3 * D && !(a.up !== b.up); // two separate symbols in a row

function markTriplets(evs, threes) {
  // The same "3" can be in view of both staves: it belongs to the group it is printed closest to.
  const marks = [];
  for (const list of threes) for (const c of list || []) if (!marks.some((m) => Math.abs(m.cx - c.cx) < 4 && Math.abs(m.cy - c.cy) < 4)) marks.push(c);
  for (const c of marks) {
    let best = null;
    for (let s = 0; s < threes.length; s++) {
      const row = evs.filter((q) => q.s === s && !q.whole).sort((a, b) => a.x - b.x);
      for (let i = 0; i < row.length; i++) for (let n = 2; n <= 3 && i + n <= row.length; n++) {
        const g = row.slice(i, i + n);
        const unit = Math.min(...g.map((q) => q.nom));
        if (unit > PPQ || g.some((q) => q.trip) || g.reduce((t, q) => t + q.nom, 0) !== unit * 3) continue;
        const width = g[n - 1].x - g[0].x;
        const off = Math.abs((g[0].x + g[n - 1].x) / 2 - c.cx);
        const ys = g.flatMap((q) => (q.e.stem ? [q.e.stem.y0, q.e.stem.y1] : q.e.heads.map((h) => h.cy)));
        const away = ys.length ? Math.max(0, Math.min(...ys) - c.cy, c.cy - Math.max(...ys)) : 60;
        const v = off + away * 0.5 + (n === 3 ? 0 : 12);
        if (off < width * 0.3 + 6 && (!best || v < best.v)) best = { g, v };
      }
    }
    if (best) best.g.forEach((q) => { q.trip = true; });
  }
}

function search(cols, nStaves, full, xEnd, D, loose = false) {
  // Nothing starts between the steps of the shortest printed value.
  let fine = PPQ;
  for (const c of cols) for (const q of c.list) fine = Math.min(fine, WHOLE / q.e.b / (q.e.dots ? 2 : 1));
  fine = Math.max(60, fine);
  let beam = [{ t: 0, cost: 0, ends: Array.from({ length: nStaves }, () => [null, null]), put: [], dirs: Array.from({ length: nStaves }, () => [null, null]), rate: [] }];
  for (let k = 0; k < cols.length; k++) {
    const next = [];
    for (const st of beam) {
      const times = k === 0 ? [0] : candidates(st, full, fine);
      for (const t of times) {
        let c = st.cost;
        if (k) c += spacing(st, cols, k, t, D);
        place(cols[k].list, 0, { ...st, t, cost: c }, next, full, loose);
      }
    }
    next.sort((a, b) => a.cost - b.cost);
    // Keep different readings alive rather than many copies of one.
    const seen = new Map();
    beam = [];
    for (const s of next) {
      const key = `${s.t}|${s.ends.map((e) => e.join()).join(';')}|${s.put[s.put.length - 1].trip ? 1 : 0}`;
      if (seen.has(key)) continue;
      seen.set(key, 1);
      beam.push(s);
      if (beam.length >= BEAM) break;
    }
    if (!beam.length) return null;
  }
  let best = null;
  for (const st of beam) {
    let c = st.cost;
    st.ends.forEach((e) => {
      const used = e.filter((x) => x != null);
      if (!used.length) return;
      const most = Math.max(...used);
      if (most !== full) c += 6 + Math.abs(full - most) / PPQ;
      for (const x of used) if (x < full && x !== most) c += 0.35;
    });
    // Triplet notes come in complete groups.
    for (let s = 0; s < nStaves; s++) for (let v = 0; v < 2; v++) {
      let run = 0;
      let first = 0;
      for (const p of st.put) {
        if (p.q.s !== s || p.v !== v) continue;
        if (p.trip) { if (loose && run % PPQ && p.d !== first) c += 0.8; if (!(run % PPQ)) first = p.d; run += p.d; } else { if (run % (PPQ / 2)) c += 4; run = 0; }
      }
      if (run % (PPQ / 2)) c += 4;
    }
    if (!best || c < best.cost) best = { ...st, cost: c };
  }
  return best;
}

function candidates(st, full, fine) {
  const out = new Set();
  for (const p of st.put) if (p.t + p.d > st.t && p.t + p.d < full) out.add(p.t + p.d);
  for (const step of [PPQ, PPQ / 2, PPQ / 4, PPQ / 8]) if (step >= fine || step === PPQ) for (let i = 1; i <= 8; i++) { const t = Math.floor(st.t / step) * step + i * step; if (t > st.t && t < full) out.add(t); }
  return [...out];
}

/** Printed distance grows with duration; a reading that contradicts it is less likely. */
function spacing(st, cols, k, t, D) {
  const dt = (t - st.t) / PPQ;
  const dx = (cols[k].x - cols[k - 1].x) / D;
  // Width per duration relative to the other steps so far, on MuseScore/Finale-like square-root spacing.
  const r = Math.log(dx / Math.max(0.12, dt) ** 0.55);
  let c = 0;
  if (st.rate.length) { const m = st.rate.reduce((a, b) => a + b, 0) / st.rate.length; c = Math.min(2, Math.abs(r - m) * 0.8); }
  // Start times that no sounding note leads to are unusual.
  if (!st.put.some((p) => p.t + p.d === t)) c += 0.5;
  if (t % PPQ) c += t % (PPQ / 2) ? 0.12 : 0.04;
  st.nextRate = r;
  return c;
}

function place(list, i, st, out, full, loose) {
  if (i === list.length) {
    const rate = st.nextRate != null ? [...st.rate, st.nextRate] : st.rate;
    out.push({ ...st, rate, nextRate: null });
    return;
  }
  const q = list[i];
  const opts = [];
  if (q.trip) opts.push([q.nom * 2 / 3, true, 0], [q.nom, false, 0.5]);
  else { opts.push([q.nom, false, 0]); if (loose && q.nom <= PPQ) opts.push([q.nom * 2 / 3, true, 0.9]); }
  if (q.e.maybeDot && !q.e.dots) opts.push([q.nom * 1.5, false, 0.15, 1]);
  // The end of a tie can look like a dot.
  if (q.e.dots === 1 && q.e.b >= 16) opts.push([q.nom / 1.5, false, 0.4, 0]);
  for (const [d, trip, extra, dot] of opts) {
    if (st.t + d > full + 1) continue;
    for (let v = 0; v < 2; v++) {
      const end = st.ends[q.s][v];
      if (v === 1 && st.ends[q.s][0] == null) continue; // fill the first voice first
      if (end != null && end > st.t) continue;
      let c = st.cost + extra;
      if (end == null) c += st.t > 0 ? (v ? 0.55 : 1.1) : v ? 0.3 : 0;
      else if (end < st.t) c += 1 + (end % PPQ ? 0.5 : 0);
      if (end == null && st.t % PPQ) c += 1.2;
      const dir = st.dirs[q.s][v];
      if (v === 1 || st.ends[q.s][1] != null) if (dir != null && !q.e.rest && dir !== q.e.up) c += 0.3;
      if (d >= PPQ && !trip && st.t % (PPQ / 2)) c += 1;
      const ends = st.ends.map((e, s) => (s === q.s ? (v ? [e[0], st.t + d] : [st.t + d, e[1]]) : e));
      const dirs = st.dirs.map((e, s) => (s === q.s && !q.e.rest ? (v ? [e[0], q.e.up] : [q.e.up, e[1]]) : e));
      place(list, i + 1, { ...st, cost: c, ends, dirs, put: [...st.put, { q, t: st.t, d, v, trip, dot }] }, out, full, loose);
    }
  }
}

/** When nothing adds up: play the symbols in order and let the user fix the bar. */
function fallback(cols, n) {
  const at = new Array(n).fill(0);
  const put = [];
  for (const c of cols) for (const q of c.list) { put.push({ q, t: at[q.s], d: q.nom, v: 0, trip: false }); at[q.s] += q.nom; }
  return { put, cost: 99 };
}
