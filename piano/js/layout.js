// Turns a compiled song into drawing instructions for a single, endless grand staff.
// Units: one staff space (sp). y = 0 is the top line of the treble staff, y grows downward.
import { PPQ, keyAcc, keyLetters, stepOf, midiOf } from './theory.js';
import { evTicks, beatTicks, isCompound } from './model.js';

export const G = {
  gClef: '\uE050', fClef: '\uE062', whole: '\uE0A2', half: '\uE0A3', black: '\uE0A4',
  flag: { 8: ['\uE240', '\uE241'], 16: ['\uE242', '\uE243'], 32: ['\uE244', '\uE245'] },
  acc: { '-2': '\uE264', '-1': '\uE260', 0: '\uE261', 1: '\uE262', 2: '\uE263' },
  rest: { 1: '\uE4E3', 2: '\uE4E4', 4: '\uE4E5', 8: '\uE4E6', 16: '\uE4E7', 32: '\uE4E8' },
  dot: '\uE1E7', time: (n) => String(n).split('').map((d) => String.fromCharCode(0xe080 + +d)).join(''),
  tup: (n) => String(n).split('').map((d) => String.fromCharCode(0xe880 + +d)).join(''),
  wiggle: '\uE63C', brace: '\uE000',
};
const HEAD = 1.3;
const WHOLE_HEAD = 1.49;
const STEM = 3.4;
// Diatonic step on the top line of each clef (F5 and A3).
const TOP = { G: 38, F: 26 };

/** Space between beats that keeps the fastest notes readable. */
export function idealBeatWidth(comp) {
  const gaps = [];
  for (const h of ['R', 'L']) {
    const ts = [...new Set(comp.notes.filter((n) => n.hand === h).map((n) => n.t))].sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++) gaps.push(ts[i] - ts[i - 1]);
  }
  if (!gaps.length) return 7;
  gaps.sort((a, b) => a - b);
  const small = gaps[Math.floor(gaps.length * 0.04)];
  return Math.max(5.6, Math.min(13, (2.35 * PPQ) / small));
}

export function layoutSong(comp, { beatWidth = 7, fingers = true } = {}) {
  const spt = beatWidth / PPQ; // sp per tick
  const X = (t) => t * spt;

  // Vertical room: measure how far notes reach outside the staves.
  let loR = 4;
  let hiL = 0;
  for (const b of comp.bars) {
    for (const h of ['R', 'L']) for (const v of b.bar[h] || []) for (const e of v) for (const p of e.n) {
      const y = (TOP[h === 'R' ? b.clefR : b.clefL] - stepOf(p)) / 2;
      if (h === 'R') loR = Math.max(loR, y);
      else hiL = Math.min(hiL, y);
    }
  }
  const gap = Math.max(6.2, Math.min(11, loR - 4 + -hiL + 3.6));
  const topL = 4 + gap;
  const out = { spt, X, topL, bars: [], minY: -1, maxY: topL + 5, beatWidth };
  const ties = { R: new Map(), L: new Map() };

  comp.bars.forEach((b) => {
    const items = [];
    out.bars.push({ k: b.k, x0: X(b.t), x1: X(b.t + b.len), items, t: b.t, len: b.len });
    const stacks = { R: new Map(), L: new Map() }; // fingers per tick
    const edge = { R: new Map(), L: new Map() }; // outermost ink per tick
    const push = (o) => { items.push(o); if (o.y0 != null) { out.minY = Math.min(out.minY, o.y0); out.maxY = Math.max(out.maxY, o.y1); } return o; };

    for (const h of ['R', 'L']) {
      const off = h === 'R' ? 0 : topL;
      const clef = h === 'R' ? b.clefR : b.clefL;
      const top = TOP[clef];
      const Y = (p) => off + (top - stepOf(p)) / 2;
      const voices = (b.bar[h] || []).filter((v) => v.length);
      const real = voices.filter((v) => v.some((e) => e.n.length));
      const accState = new Map();
      const beat = beatTicks(b.time);

      // Which way do stems go when two rhythms share a staff? The higher one points up.
      const avg = (v) => { let s = 0; let c = 0; for (const e of v) for (const p of e.n) { s += stepOf(p); c++; } return c ? s / c : -99; };
      const layered = real.length > 1;
      const topVoice = layered ? real.reduce((a, v) => (avg(v) > avg(a) ? v : a)) : null;

      const events = [];
      voices.forEach((v) => {
        const vi = b.bar[h].indexOf(v);
        let at = 0;
        v.forEach((e, ei) => {
          const d = evTicks(e);
          events.push({ h, e, vi, ei, at, d, v, x: X(b.t + at) });
          at += d;
        });
      });
      events.sort((p, q) => p.at - q.at);

      // Accidentals and heads
      const colAt = new Map();
      for (const ev of events) {
        const { e } = ev;
        ev.t = b.t + ev.at;
        ev.end = ev.t + ev.d;
        const tag = { h, t: ev.t, e: ev.end };
        if (!e.n.length) {
          if (!e.hid) push({ ...restGlyph(ev, b, X, off, layered, ev.v === topVoice, voices.length > 1 && real.length === 1 && !ev.v.some((z) => z.n.length)), ...tag, nk: `${b.k}.${h}.${ev.vi}.${ev.ei}.-1`, src: [b.bi, h, ev.vi, ev.ei, -1], w: 1 });
          if (!e.hid) { const g = restGlyph(ev, b, X, off, layered, ev.v === topVoice, voices.length > 1 && real.length === 1 && !ev.v.some((z) => z.n.length)); for (let d = 0; d < (e.dots || 0); d++) push({ k: 'g', c: G.dot, x: g.x + 1.45 + d * 0.6, y: g.y - 0.5, ...tag }); }
          continue;
        }
        const ns = e.n.map((p, ni) => ({ p, ni, y: Y(p), step: stepOf(p), key: `${b.k}.${h}.${ev.vi}.${ev.ei}.${ni}` })).sort((p, q) => q.y - p.y);
        ev.ns = ns;
        const mid = off + 2;
        if (layered) ev.up = ev.v === topVoice;
        else {
          const lo = ns[0].y;
          const hi = ns[ns.length - 1].y;
          ev.up = lo - mid > mid - hi;
        }
        const w = e.b === 1 ? WHOLE_HEAD : HEAD;
        ev.w = w;
        // Seconds: one of two neighbouring heads moves to the other side of the stem.
        const seq = ev.up ? ns : [...ns].reverse();
        let prev = null;
        for (const n of seq) {
          n.dx = 0;
          if (prev && Math.abs(prev.step - n.step) === 1 && !prev.dx) n.dx = ev.up ? w * 0.95 : -w * 0.95;
          prev = n;
        }
        // Two voices striking together must not overlap.
        const others = colAt.get(ev.at) || [];
        if (others.some((o) => ns.some((n) => Math.abs(o.step - n.step) < 2 && !(o.step === n.step && o.b === e.b)))) { ev.dx = w * 0.98; for (const n of ns) n.dx += ev.dx; }
        colAt.set(ev.at, others.concat(ns.map((n) => ({ step: n.step, b: e.b }))));

        // Accidentals
        const accs = [];
        for (const n of [...ns].reverse()) {
          const id = n.step;
          const cur = accState.has(id) ? accState.get(id) : keyAcc(b.key, n.p.l);
          const tiedInto = ties[h].get(midiOf(n.p))?.end === ev.t && ev.at === 0;
          if (n.p.a !== cur && !tiedInto) { accs.push(n); accState.set(id, n.p.a); }
        }
        const cols = [];
        const left = Math.min(...ns.map((n) => n.dx)) - w / 2;
        for (const n of accs) {
          let c = 0;
          while (cols[c] != null && n.y - cols[c] < 2.6) c++;
          cols[c] = n.y;
          push({ k: 'g', c: G.acc[n.p.a], x: ev.x + left - 1.05 - c * 1.0, y: n.y, ...tag, nk: n.key });
        }
        // Heads, ledger lines, dots
        for (const n of ns) {
          const gx = ev.x - w / 2 + n.dx;
          push({ k: 'g', c: e.b === 1 ? G.whole : e.b === 2 ? G.half : G.black, x: gx, y: n.y, ...tag, nk: n.key, head: 1, w, y0: n.y - 0.6, y1: n.y + 0.6, src: [b.bi, h, ev.vi, ev.ei, n.ni] });
          for (let y = off - 1; y >= n.y - 0.01; y--) push({ k: 'l', x0: gx - 0.35, x1: gx + w + 0.35, y, ledger: 1, ...tag });
          for (let y = off + 5; y <= n.y + 0.01; y++) push({ k: 'l', x0: gx - 0.35, x1: gx + w + 0.35, y, ledger: 1, ...tag });
          for (let d = 0; d < (e.dots || 0); d++) {
            const onLine = Math.abs((n.y - off) % 1) < 0.01;
            push({ k: 'g', c: G.dot, x: ev.x + Math.max(...ns.map((z) => z.dx)) + w / 2 + 0.35 + d * 0.6, y: n.y - (onLine ? 0.5 : 0), ...tag, nk: n.key });
          }
          // Ties
          const m = midiOf(n.p);
          const from = ties[h].get(m);
          if (from && Math.abs(from.end - ev.t) < 1) {
            push({ k: 'tie', x0: from.x + 0.75, x1: ev.x - 0.75, y: n.y + (from.up ? 0.75 : -0.75), dir: from.up ? 1 : -1, h, t: from.t, e: ev.end });
            ties[h].delete(m);
          }
          if (n.p.tie) ties[h].set(m, { x: ev.x, t: ev.t, end: ev.end, up: layered ? ev.v !== topVoice : ev.up });
          // Fingers
          if (fingers && n.p.f && !(from && Math.abs(from.end - ev.t) < 1)) {
            const s = stacks[h].get(ev.t) || stacks[h].set(ev.t, []).get(ev.t);
            s.push({ f: n.p.f, y: n.y, nk: n.key, x: ev.x, e: ev.end });
          }
        }
        if (e.arp) {
          const y0 = Math.min(...ns.map((n) => n.y)) - 0.5;
          const y1 = Math.max(...ns.map((n) => n.y)) + 0.5;
          push({ k: 'arp', x: ev.x + left - (accs.length ? 2.2 : 0.9), y0, y1, ...tag });
        }
      }

      // Stems, flags, beams
      for (const g of beamGroups(events, beat, b)) drawGroup(g, off, push, edge[h]);

      // Tuplet numbers
      for (const v of voices) tuplets(events.filter((x) => x.v === v), off, push, edge[h], h);

      // Finger numbers: above the staff for the right hand, below for the left.
      for (const ev of events) {
        if (!ev.ns) continue;
        const ys = ev.ns.map((n) => n.y);
        note(edge[h], ev.t, Math.min(...ys) - 0.5, Math.max(...ys) + 0.5);
      }
      const FH = 1.5;
      for (const [t, list] of stacks[h]) {
        const ed = edge[h].get(t);
        list.sort((p, q) => p.y - q.y); // highest note first
        if (h === 'R') {
          let y = Math.min(ed[0] - 1.0, off - 1.5);
          for (const n of [...list].reverse()) { push({ k: 'f', s: n.f, x: n.x, y, h, t, e: n.e, nk: n.nk, y0: y - 1, y1: y + 1 }); y -= FH; }
        } else {
          let y = Math.max(ed[1] + 1.0, off + 5.5);
          for (const n of list) { push({ k: 'f', s: n.f, x: n.x, y, h, t, e: n.e, nk: n.nk, y0: y - 1, y1: y + 1 }); y += FH; }
        }
      }
    }
    // Clef, key and time changes inside the piece are announced above the bar line.
  });
  out.minY -= 0.4;
  out.maxY += 0.4;
  return out;
}

function note(map, t, a, b) {
  const e = map.get(t);
  if (!e) map.set(t, [a, b]);
  else { e[0] = Math.min(e[0], a); e[1] = Math.max(e[1], b); }
}

function restGlyph(ev, b, X, off, layered, isTop, below) {
  const { e } = ev;
  const whole = e.b === 1 && ev.d >= b.full - 1;
  const x = whole ? X(b.t + b.len / 2) - 0.6 : ev.x - 0.5;
  let y = off + (e.b === 1 ? 1 : 2);
  if (layered) y += isTop ? -2 : 2;
  else if (below) y += 2;
  return { k: 'g', c: G.rest[e.b], x, y, rest: 1 };
}

/** Group short notes that belong under one beam. */
function beamGroups(events, beat, b) {
  const groups = [];
  const byVoice = new Map();
  for (const ev of events) (byVoice.get(ev.v) || byVoice.set(ev.v, []).get(ev.v)).push(ev);
  for (const list of byVoice.values()) {
    let cur = [];
    const flush = () => { if (cur.length) groups.push(cur); cur = []; };
    const fine = list.some((ev) => ev.e.b > 8 || ev.e.tup);
    const unit = !isCompound(b.time) && b.time[1] === 4 && !fine && b.time[0] % 2 === 0 ? beat * 2 : b.time[0] === 3 && b.time[1] === 8 ? beat * 3 : beat;
    for (const ev of list) {
      if (!ev.ns || ev.e.b < 8) { flush(); if (ev.ns) groups.push([ev]); continue; }
      if (cur.length) {
        const a = cur[cur.length - 1];
        if (Math.floor((a.at + 0.5) / unit) !== Math.floor((ev.at + 0.5) / unit)) flush();
      }
      cur.push(ev);
    }
    flush();
  }
  return groups;
}

function drawGroup(g, off, push, edge) {
  if (g.length > 1) {
    // One direction for the whole beam.
    const mid = off + 2;
    let far = 0;
    for (const ev of g) for (const n of ev.ns) if (Math.abs(n.y - mid) > Math.abs(far)) far = n.y - mid;
    const allSame = g.every((ev) => ev.up === g[0].up);
    const up = allSame ? g[0].up : far > 0;
    for (const ev of g) ev.up = up;
  }
  for (const ev of g) {
    const ys = ev.ns.map((n) => n.y);
    ev.hi = Math.min(...ys);
    ev.lo = Math.max(...ys);
    ev.sx = ev.up ? ev.x + ev.w / 2 - 0.06 : ev.x - ev.w / 2 + 0.06;
    ev.sx += ev.dx || 0;
    ev.tip = ev.up ? Math.min(ev.hi - STEM, off + 2) : Math.max(ev.lo + STEM, off + 2);
  }
  const tag = (ev) => ({ h: ev.h, t: ev.t, e: ev.end });
  if (g.length === 1) {
    const ev = g[0];
    if (ev.e.b === 1) return;
    stem(ev);
    if (ev.e.b >= 8) push({ k: 'g', c: G.flag[ev.e.b][ev.up ? 0 : 1], x: ev.sx - 0.06, y: ev.tip, ...tag(ev), hh: 1 });
    note(edge, ev.t, Math.min(ev.tip, ev.hi) - (ev.up ? 0.2 : 0), Math.max(ev.tip, ev.lo));
    return;
  }
  const a = g[0];
  const z = g[g.length - 1];
  const up = a.up;
  let slope = (z.tip - a.tip) / (z.sx - a.sx);
  const maxRise = 1.2;
  slope = Math.max(-maxRise, Math.min(maxRise, (z.tip - a.tip) * 0.5)) / (z.sx - a.sx);
  let base = a.tip;
  for (const ev of g) {
    const y = base + slope * (ev.sx - a.sx);
    const need = up ? ev.hi - 2.7 : ev.lo + 2.7;
    if (up ? y > need : y < need) base += need - y;
  }
  for (const ev of g) {
    ev.tip = base + slope * (ev.sx - a.sx);
    stem(ev);
    note(edge, ev.t, Math.min(ev.tip, ev.hi), Math.max(ev.tip, ev.lo));
  }
  const levels = Math.max(...g.map((ev) => Math.log2(ev.e.b) - 2));
  const yAt = (x) => base + slope * (x - a.sx);
  for (let lv = 1; lv <= levels; lv++) {
    const dy = (up ? 1 : -1) * (lv - 1) * 0.78;
    let i = 0;
    while (i < g.length) {
      if (Math.log2(g[i].e.b) - 2 < lv) { i++; continue; }
      let j = i;
      while (j + 1 < g.length && Math.log2(g[j + 1].e.b) - 2 >= lv) j++;
      let x0 = g[i].sx;
      let x1 = g[j].sx;
      if (i === j) { if (i > 0) x0 -= 1.1; else x1 += 1.1; }
      push({ k: 'beam', x0: x0 - 0.06, y0b: yAt(x0) + dy, x1: x1 + 0.06, y1b: yAt(x1) + dy, up, h: a.h, t: g[i].t, e: g[j].end, ev: g });
      i = j + 1;
    }
  }
  function stem(ev) {
    push({ k: 'stem', h: ev.h, x: ev.sx, y0s: ev.up ? ev.lo : ev.hi, y1s: ev.tip, t: ev.t, e: ev.end, y0: Math.min(ev.tip, ev.hi), y1: Math.max(ev.tip, ev.lo) });
  }
}

function tuplets(evs, off, push, edge, h) {
  let i = 0;
  while (i < evs.length) {
    if (!evs[i].e.tup) { i++; continue; }
    const [n, m] = evs[i].e.tup;
    // A tuplet fills n notes' worth of its base value.
    let sum = 0;
    let j = i;
    const unit = Math.max(...evs.slice(i, i + n).filter((x) => x.e.tup).map((x) => x.e.b));
    const goal = ((PPQ * 4) / unit) * m;
    while (j < evs.length && evs[j].e.tup && sum < goal - 1) { sum += evs[j].d; j++; }
    const g = evs.slice(i, j).filter((x) => x.ns);
    if (g.length) {
      const x = (evs[i].x + evs[j - 1].x) / 2;
      const up = g[0].up;
      const beamed = g.length === j - i && g.every((x2) => x2.e.b >= 8);
      let y;
      if (up) { y = Math.min(...g.map((v) => v.tip ?? v.hi)) - 0.75; y = Math.min(y, off - 0.6); }
      else { y = Math.max(...g.map((v) => v.tip ?? v.lo)) + 1.3; y = Math.max(y, off + 4.9); }
      push({ k: 'tup', c: G.tup(n), x, y, h, t: g[0].t, e: g[g.length - 1].end, y0: y - 1.2, y1: y + 0.4, bracket: beamed ? null : [evs[i].x - 0.7, evs[j - 1].x + 0.7, up ? 1 : -1] });
      for (const v of g) note(edge, v.t, up ? y - 1.45 : Infinity, up ? -Infinity : y + 0.3);
    }
    i = j;
  }
}

export const clefKeyLayout = (fifths, clef) => {
  const top = TOP[clef];
  // Usual vertical order of key-signature signs.
  const sharpSteps = [38, 35, 39, 36, 33, 37, 34];
  const flatSteps = [34, 37, 33, 36, 32, 35, 31];
  return keyLetters(fifths).map((_, i) => {
    const s = (fifths > 0 ? sharpSteps : flatSteps)[i] - (clef === 'F' ? 14 : 0);
    return { c: G.acc[fifths > 0 ? 1 : -1], x: i * 0.95, y: (top - s) / 2 };
  });
};
