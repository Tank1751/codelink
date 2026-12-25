// Reads clean, computer-printed sheet music (screenshots) into song bars, entirely on the device.
// Every system is scaled so that one staff space is D = 20 px; symbols are then found by geometry
// and by comparison with reference shapes, and a small search works out the rhythm.
import { GLYPHS } from './omr-glyphs.js';
import { solveBar } from './omr-rhythm.js';
import { keyAcc, pitchFromStep, midiOf, ticksOf } from './theory.js';

const D = 20;
const H = D / 2;
const TOP = { G: 38, F: 26 };

const allShapes = {};
for (const [name, list] of Object.entries(GLYPHS)) {
  allShapes[name] = list.map(([w, h, ox, oy, b64]) => {
    const raw = atob(b64);
    const on = [];
    const off = [];
    for (let i = 0; i < w * h; i++) ((raw.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1 ? on : off).push([i % w, (i / w) | 0]);
    // A thinned-out copy for quick first looks.
    const thin = (l) => l.filter((_, i) => i % 9 === 4);
    return { w, h, ox, oy, on, off, on1: thin(on), off1: thin(off) };
  });
}

// The shapes in use. Once the page's music font is known, only the closest two fonts stay in play.
let shapes = allShapes;
function useFonts(ids) {
  if (!ids) { shapes = allShapes; return; }
  shapes = {};
  for (const [n, list] of Object.entries(allShapes)) shapes[n] = n === 'tup3' ? list : ids.map((i) => list[i]).filter(Boolean);
}
function guessFonts(L, x, y) {
  // Compare the first treble and bass clefs with every font.
  const scores = allShapes.gclef.map((_, i) => {
    let v = 0;
    for (const [name, dy] of [['gclef', 3], ['fclef', 1]]) {
      const keep = shapes;
      shapes = { [name]: [allShapes[name][i]] };
      for (const s of y) v = Math.max(v, find(L, name, x, x + 2 * D, s.y + dy * D, 3).v);
      shapes = keep;
    }
    return [v, i];
  }).sort((a, b) => b[0] - a[0]);
  return scores.slice(0, 2).map((q) => q[1]);
}

class Bitmap {
  constructor(w, h, data) { this.w = w; this.h = h; this.d = data || new Uint8Array(w * h); }
  at(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.d[y * this.w + x] : 0; }
  /** Share of dark pixels in a rectangle. */
  fill(x0, y0, x1, y1) {
    x0 = Math.max(0, Math.round(x0)); x1 = Math.min(this.w, Math.round(x1)); y0 = Math.max(0, Math.round(y0)); y1 = Math.min(this.h, Math.round(y1));
    if (x1 <= x0 || y1 <= y0) return 0;
    let s = 0;
    for (let y = y0; y < y1; y++) for (let x = x0, i = y * this.w + x0; x < x1; x++, i++) s += this.d[i];
    return s / ((x1 - x0) * (y1 - y0));
  }
  copy() { return new Bitmap(this.w, this.h, this.d.slice()); }
  clear(x0, y0, x1, y1) {
    x0 = Math.max(0, Math.round(x0)); x1 = Math.min(this.w, Math.round(x1)); y0 = Math.max(0, Math.round(y0)); y1 = Math.min(this.h, Math.round(y1));
    for (let y = y0; y < y1; y++) this.d.fill(0, y * this.w + x0, y * this.w + Math.max(x0, x1));
  }
}

/** How well a reference shape fits when placed at (x, y): 1 is perfect. skip(y) leaves out rows. */
function fit(bm, s, x, y, quick = false, skip = null) {
  const { w, h, d } = bm;
  const score = (list) => {
    let n = 0; let c = 0;
    for (let i = 0; i < list.length; i++) {
      const py = y + list[i][1];
      if (skip && skip[py]) continue;
      const px = x + list[i][0];
      c++;
      if (px >= 0 && px < w && py >= 0 && py < h) n += d[py * w + px];
    }
    return c ? n / c : 0;
  };
  return score(quick ? s.on1 : s.on) - score(quick ? s.off1 : s.off) * 0.75;
}
/** Best match of a named symbol with its origin near (x, y): a rough scan, then a careful look at the best places. */
function find(bm, name, x0, x1, y, dy = 2, skip = null) {
  let best = { v: -1 };
  x0 = Math.round(x0); y = Math.round(y);
  for (const s of shapes[name]) {
    const spots = [];
    for (let ox = x0; ox <= x1; ox += 2) {
      let v = fit(bm, s, ox + s.ox, y + s.oy, true, skip);
      if (dy > 2) v = Math.max(v, fit(bm, s, ox + s.ox, y + s.oy - 3, true, skip), fit(bm, s, ox + s.ox, y + s.oy + 3, true, skip));
      if (v > 0.25) spots.push([v, ox]);
    }
    spots.sort((a, b) => b[0] - a[0]);
    for (const [, sx] of spots.slice(0, 3)) for (let ox = sx - 1; ox <= sx + 1; ox++) for (let oy = y - dy; oy <= y + dy; oy += dy > 2 ? 2 : 1) {
      const v = fit(bm, s, ox + s.ox, oy + s.oy, false, skip);
      if (v > best.v) best = { v, x: ox, y: oy, s, l: ox + s.ox, r: ox + s.ox + s.w, name };
    }
  }
  return best;
}
/** Running totals, so the ink in any rectangle can be read off at once. */
function totals(bm) {
  const W = bm.w + 1;
  const t = new Int32Array(W * (bm.h + 1));
  for (let y = 0; y < bm.h; y++) { let r = 0; for (let x = 0; x < bm.w; x++) { r += bm.d[y * bm.w + x]; t[(y + 1) * W + x + 1] = t[y * W + x + 1] + r; } }
  return (x0, y0, x1, y1) => {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(bm.w, x1); y1 = Math.min(bm.h, y1);
    return x1 > x0 && y1 > y0 ? (t[y1 * W + x1] - t[y0 * W + x1] - t[y1 * W + x0] + t[y0 * W + x0]) / ((x1 - x0) * (y1 - y0)) : 0;
  };
}

// ------------------------------------------------------------- Staves and systems
export function findStaves(gray, w, h) {
  const staves = stavesOf(gray, w, h, 0.3);
  // The last line of a song can be short: it must match the others.
  const more = stavesOf(gray, w, h, 0.07).filter((s) => staves.every((o) => (s.top > o.top + 5 * o.d || s.top + 5 * s.d < o.top) && Math.abs(s.d - o.d) < o.d * 0.08));
  return staves.concat(more).sort((a, b) => a.top - b.top);
}
function stavesOf(gray, w, h, share) {
  const rows = [];
  const need = w * share;
  for (let y = 0; y < h; y++) {
    let best = 0; let bs = 0; let run = 0; let start = 0; let miss = 0;
    for (let x = 0, i = y * w; x <= w; x++, i++) {
      if (x < w && gray[i] < 215) { if (!run) start = x; run = x - start + 1; miss = 0; } else if (run && (++miss > 3 || x === w)) { if (run > best) { best = run; bs = start; } run = 0; miss = 0; }
    }
    if (best >= need) {
      let ink = 0;
      for (let x = bs, i = y * w + bs; x < bs + best; x++, i++) ink += 255 - gray[i];
      rows.push({ y, x0: bs, x1: bs + best, ink: ink / best });
    }
  }
  const lines = [];
  for (const r of rows) {
    const l = lines[lines.length - 1];
    if (l && r.y - l.y1 <= 1) { l.y1 = r.y; l.sum += r.ink; l.m += r.ink * r.y; l.x0 = Math.min(l.x0, r.x0); l.x1 = Math.max(l.x1, r.x1); l.t++; } else lines.push({ y1: r.y, sum: r.ink, m: r.ink * r.y, x0: r.x0, x1: r.x1, t: 1 });
  }
  const ls = lines.map((l) => ({ y: l.m / l.sum, x0: l.x0, x1: l.x1, t: l.t })).filter((l) => l.t < h * 0.02 + 6);
  const staves = [];
  for (let i = 0; i + 4 < ls.length;) {
    const g = ls.slice(i, i + 5);
    const d = (g[4].y - g[0].y) / 4;
    const even = g.every((l, k) => Math.abs(l.y - (g[0].y + k * d)) < Math.max(0.9, d * 0.09));
    const same = g.every((l) => Math.abs(l.x0 - g[0].x0) < d * 3 && Math.abs(l.x1 - g[0].x1) < d * 3);
    if (even && same && d >= 4 && d < 80 && g.every((l) => l.t < d * 0.6)) {
      staves.push({ top: g[0].y, d, x0: Math.min(...g.map((l) => l.x0)), x1: Math.max(...g.map((l) => l.x1)) });
      i += 5;
    } else i++;
  }
  return staves;
}

function findSystems(gray, w, staves) {
  const joined = (a, b) => {
    const y0 = Math.ceil(a.top + 4 * a.d);
    const y1 = Math.floor(b.top);
    if (y1 - y0 > a.d * 22) return false;
    for (let x = Math.max(0, Math.round(a.x0 - a.d * 0.4)); x <= a.x0 + a.d * 2; x++) {
      let dark = 0;
      for (let y = y0; y <= y1; y++) dark += gray[y * w + x] < 150 ? 1 : 0;
      if (dark >= (y1 - y0 + 1) * 0.95) return true;
    }
    return false;
  };
  const systems = [];
  for (const s of staves) {
    const cur = systems[systems.length - 1];
    if (cur && joined(cur[cur.length - 1], s)) cur.push(s);
    else systems.push([s]);
  }
  return systems;
}

// ------------------------------------------------------------- One system
/** Cut a system out of the page and scale it. */
function cutSystem(gray, w, h, sys, above, below) {
  const d = sys.reduce((s, x) => s + x.d, 0) / sys.length;
  const k = D / d;
  const x0 = Math.max(0, Math.floor(sys[0].x0 - 1.2 * d));
  const x1 = Math.min(w, Math.ceil(sys[0].x1 + 0.6 * d));
  const y0 = Math.max(0, Math.floor(above));
  const y1 = Math.min(h, Math.ceil(below));
  const W = Math.round((x1 - x0) * k);
  const Hh = Math.round((y1 - y0) * k);
  const bm = new Bitmap(W, Hh);
  const pale = new Bitmap(W, Hh); // also keeps thin, faint strokes
  // Area average when shrinking, linear when enlarging.
  const box = Math.max(0, Math.floor(1 / k / 2));
  for (let y = 0; y < Hh; y++) {
    const sy = (y + 0.5) / k - 0.5 + y0;
    const iy = Math.max(0, Math.min(h - 2, Math.floor(sy)));
    const fy = Math.max(0, Math.min(1, sy - iy));
    for (let x = 0; x < W; x++) {
      const sx = (x + 0.5) / k - 0.5 + x0;
      const ix = Math.max(0, Math.min(w - 2, Math.floor(sx)));
      const fx = Math.max(0, Math.min(1, sx - ix));
      let v;
      if (box) {
        let s = 0; let n = 0;
        for (let yy = Math.max(0, iy - box); yy <= Math.min(h - 1, iy + box); yy++) for (let xx = Math.max(0, ix - box); xx <= Math.min(w - 1, ix + box); xx++) { s += gray[yy * w + xx]; n++; }
        v = s / n;
      } else {
        const i = iy * w + ix;
        v = (gray[i] * (1 - fx) + gray[i + 1] * fx) * (1 - fy) + (gray[i + w] * (1 - fx) + gray[i + w + 1] * fx) * fy;
      }
      bm.d[y * W + x] = v < 158 ? 1 : 0;
      pale.d[y * W + x] = v < 205 ? 1 : 0;
    }
  }
  return { bm, pale, k, x0, y0, staves: sys.map((s) => ({ y: (s.top - y0 + 0.5) * k - 0.5 })) };
}

/** Remove staff lines where nothing crosses them. */
function eraseLines(bm, staves, xa) {
  const out = bm.copy();
  const { w } = bm;
  for (const s of staves) for (let l = 0; l < 5; l++) {
    const y = Math.round(s.y + l * D);
    for (let x = xa; x < w; x++) {
      let c = -1;
      for (const o of [0, -1, 1, -2, 2]) if (bm.at(x, y + o)) { c = y + o; break; }
      if (c < 0) continue;
      let a = c; let b = c;
      while (bm.at(x, a - 1) && c - a < 9) a--;
      while (bm.at(x, b + 1) && b - c < 9) b++;
      if (b - a + 1 <= 6) for (let yy = a; yy <= b; yy++) out.d[yy * w + x] = 0;
    }
  }
  return out;
}

function findBarlines(bm, staves, xa) {
  const y0 = Math.round(staves[0].y);
  const last = staves[staves.length - 1];
  const y1 = Math.round(last.y + 4 * D);
  const cols = [];
  for (let x = 0; x < bm.w; x++) {
    let n = 0;
    for (let y = y0; y <= y1; y++) n += bm.at(x, y);
    if (n < (y1 - y0 + 1) * 0.97) continue;
    if (staves.length === 1) {
      // On a single staff a stem can look like a bar line: a bar line stops exactly at the outer lines.
      if (bm.fill(x, y0 - 9, x + 1, y0 - 4) > 0.3 || bm.fill(x, y1 + 5, x + 1, y1 + 10) > 0.3) continue;
    }
    cols.push(x);
  }
  const lines = [];
  for (const x of cols) {
    const l = lines[lines.length - 1];
    if (l && x - l.x1 <= 2) l.x1 = x; else lines.push({ x0: x, x1: x });
  }
  const groups = [];
  for (const l of lines) {
    l.thick = l.x1 - l.x0 + 1 >= D * 0.33;
    const g = groups[groups.length - 1];
    if (g && l.x0 - g.x1 < D * 1.1) { g.x1 = l.x1; g.lines.push(l); } else groups.push({ x0: l.x0, x1: l.x1, lines: [l] });
  }
  // Judged for the whole group, so that the thick line of a repeat sign does not rule itself out.
  if (staves.length === 1) for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (bm.fill(g.x0 - 14, y0 - 6, g.x0 - 3, y1 + 6) > 0.42 || bm.fill(g.x1 + 4, y0 - 6, g.x1 + 15, y1 + 6) > 0.42) groups.splice(i, 1);
  }
  const dots = (x) => {
    let ok = 0;
    for (const st of staves) for (const y of [1.5, 2.5]) {
      let best = 0;
      for (let xx = x - 5; xx <= x + 5; xx++) best = Math.max(best, bm.fill(xx - 3, st.y + y * D - 3, xx + 3, st.y + y * D + 3));
      if (best > 0.8) ok++;
    }
    return ok >= staves.length * 2;
  };
  for (const g of groups) {
    const thick = g.lines.some((l) => l.thick);
    g.repeatEnd = thick && dots(g.x0 - 0.62 * D);
    g.repeatStart = thick && dots(g.x1 + 0.62 * D);
    const wide = g.lines.map((l) => l.x1 - l.x0 + 1);
    g.double = g.lines.length > 1 && !g.repeatEnd && !g.repeatStart && Math.max(...wide) < 1.6 * Math.min(...wide);
    g.x = (g.x0 + g.x1) / 2;
  }
  return groups;
}

const SHARP_AT = { G: [0, 3, -1, 2, 5, 1, 4], F: [2, 5, 1, 4, 7, 3, 6] }; // half spaces from the top line
const FLAT_AT = { G: [4, 1, 5, 2, 6, 3, 7], F: [6, 3, 7, 4, 8, 5, 9] };

function readKey(bm, y, clef, x, min = 1) {
  let best = { n: 0, x };
  for (const [name, at, sign] of [['sharp', SHARP_AT[clef], 1], ['flat', FLAT_AT[clef], -1]]) {
    let cx = x; let n = 0;
    while (n < 7) {
      const m = find(bm, name, cx, cx + (n ? 0.9 : 1.8) * D, y + at[n] * H, 2);
      if (m.v < 0.55) break;
      n++; cx = m.r - 2;
    }
    if (n >= min && n > Math.abs(best.n)) best = { n: n * sign, x: cx };
  }
  return best;
}

function readTime(bm, y, x, reach = 3) {
  const digits = (yy) => {
    let got = '';
    let cx = x; let left = Infinity; let conf = 1;
    for (let i = 0; i < 2; i++) {
      let b = { v: 0 };
      for (let n = 0; n < 10; n++) {
        const m = find(bm, `t${n}`, cx - 2, cx + (i ? 0.5 : reach) * D, yy, 2);
        if (m.v > b.v) b = { ...m, n };
      }
      if (b.v < 0.62) break;
      got += b.n; cx = b.r; left = Math.min(left, b.l); conf = Math.min(conf, b.v);
    }
    return { got, x: cx, left, conf };
  };
  const a = digits(y + D);
  const b = digits(y + 3 * D);
  if (a.got && b.got && Math.abs(a.left - b.left) < D * 1.2 && [1, 2, 4, 8, 16].includes(+b.got) && +a.got >= 2 && +a.got <= 15) return { time: [+a.got, +b.got], x: Math.max(a.x, b.x) };
  const c = find(bm, 'common', x, x + reach * D, y + 2 * D, 2);
  const u = find(bm, 'cut', x, x + reach * D, y + 2 * D, 2);
  if (Math.max(c.v, u.v) > 0.66) return u.v > c.v ? { time: [2, 2], x: u.r } : { time: [4, 4], x: c.r };
  return null;
}

/** Vertical strokes long enough to be stems. */
function findStems(bm, pale, bars) {
  // Clear stems first, then the faint ones in places where no clear one was found.
  const sure = stemRuns(bm, null, bars);
  const out = [...sure];
  for (const s of stemRuns(bm, pale, bars)) {
    const o = sure.find((q) => Math.abs(q.x - s.x) < 0.7 * D && q.y0 < s.y1 && q.y1 > s.y0);
    if (!o) out.push(s);
    else if (Math.abs(o.x - s.x) < 4 && (s.y1 - s.y0) - (o.y1 - o.y0) > 0.4 * D) { o.y0 = Math.min(o.y0, s.y0); o.y1 = Math.max(o.y1, s.y1); }
  }
  out.sort((a, b) => a.x - b.x);
  // Two short strokes side by side belong to a sharp or a natural.
  const len = (s) => s.y1 - s.y0;
  const pair = (a, b) => a !== b && Math.abs(a.x - b.x) > 0.25 * D && Math.abs(a.x - b.x) < 0.85 * D && len(b) < 3.1 * D && Math.abs(len(a) - len(b)) < 0.4 * D && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5 * Math.min(len(a), len(b));
  // Pieces of one stem.
  for (let i = out.length - 1; i > 0; i--) {
    const a = out.slice(Math.max(0, i - 4), i).find((o) => Math.abs(o.x - out[i].x) < 4 && Math.min(o.y1, out[i].y1) - Math.max(o.y0, out[i].y0) > 0);
    if (a) { a.y0 = Math.min(a.y0, out[i].y0); a.y1 = Math.max(a.y1, out[i].y1); out.splice(i, 1); }
  }
  return out.filter((s) => len(s) >= 3.1 * D || !out.some((o) => pair(s, o)));
}
function stemRuns(bm, pale, bars) {
  const raw = [];
  const min = 2.1 * D;
  for (let x = 1; x < bm.w - 1; x++) {
    let y = 0;
    while (y < bm.h) {
      if (!bm.d[y * bm.w + x]) { y++; continue; }
      let e = y;
      let weak = 0;
      // A thin line that falls between two pixel columns is only faintly visible in each of them.
      while (e < bm.h && (bm.d[e * bm.w + x] ? ((weak = 0), true) : pale && pale.d[e * bm.w + x] && ++weak < 1.5 * D)) e++;
      e -= weak < 1.5 * D && e < bm.h && !bm.d[(e - 1) * bm.w + x] ? weak : 0;
      if (e - y >= min) raw.push({ x0: x, x1: x, y0: y, y1: e - 1 });
      y = e + 1;
    }
  }
  const out = [];
  for (const r of raw) {
    let hit = null;
    for (let i = out.length - 1; i >= 0 && out[i].x1 >= r.x0 - 2; i--) {
      const o = out[i];
      if (Math.min(o.y1, r.y1) - Math.max(o.y0, r.y0) > 0.7 * Math.min(o.y1 - o.y0, r.y1 - r.y0)) { hit = o; break; }
    }
    if (hit) { hit.x1 = r.x0; if (r.y1 - r.y0 > hit.y1 - hit.y0) { hit.y0 = r.y0; hit.y1 = r.y1; } } else out.push({ ...r });
  }
  return out.filter((s) => s.x1 - s.x0 <= 0.46 * D && !bars.some((b) => s.x1 >= b.x0 - 3 && s.x0 <= b.x1 + 3)).map((s) => ({ ...s, x: (s.x0 + s.x1) / 2, heads: [] }));
}

const lineRows = (y, h) => {
  const skip = new Uint8Array(h + 80);
  for (let l = -6; l <= 10; l++) for (let o = -3; o <= 3; o++) { const q = Math.round(y + l * D) + o; if (q >= 0) skip[q] = 1; }
  return skip;
};
/** Outside the staff every head needs its ledger lines. */
function ledgers(B, y, cx, p) {
  const line = (q) => [-0.82 * D, 0.82 * D].some((dx) => {
    let f = 0;
    for (let o = -2; o <= 2; o++) f = Math.max(f, B.fill(cx + dx - 2, y + q * H + o, cx + dx + 2, y + q * H + o + 1));
    return f > 0.6;
  });
  for (let q = -2; q >= p; q -= 2) if (!line(q)) return false;
  for (let q = 10; q <= p; q += 2) if (!line(q)) return false;
  return true;
}
/**
 * In a tight chord the neighbours above and below spoil the match of a head. Once one head is known,
 * the others are looked for in the same column, judged only by their own ink.
 */
function moreHeads(L, B, y, known, type, from, to, limit) {
  const skip = lineRows(y, L.h);
  const out = [];
  const ps = known.map((h) => h.p);
  const xs = known.map((h) => h.x).sort((a, b) => a - b);
  const x = xs[xs.length >> 1];
  for (let p = Math.min(...ps) - 7; p <= Math.max(...ps) + 7; p++) {
    const cy = Math.round(y + p * H);
    if (cy < from || cy > to || cy < limit[0] + 8 || cy > limit[1] - 8 || known.concat(out).some((h) => Math.abs(h.p - p) < 2)) continue;
    const mask = type === 'black' && p % 2 === 0 && p >= 0 && p <= 8 ? null : skip;
    let best = null;
    for (const sh of shapes[type]) for (let ox = x - 2; ox <= x + 2; ox++) for (let oy = cy - 2; oy <= cy + 2; oy++) {
      let on = 0; let n = 0;
      for (const [px, py] of sh.on) { if (mask?.[oy + sh.oy + py]) continue; n++; on += L.at(ox + sh.ox + px, oy + sh.oy + py); }
      const v = on / n;
      if (!best || v > best.v) best = { v, x: ox, l: ox + sh.ox, r: ox + sh.ox + sh.w, type };
    }
    if (best.v < 0.9) continue;
    const cx = (best.l + best.r) / 2;
    if (type !== 'black' && L.fill(cx - 3, cy - 2, cx + 3, cy + 3) > 0.7) continue;
    if (L.fill(best.r + 4, cy - 4, best.r + 8, cy + 5) > 0.4 && L.fill(best.l - 8, cy - 4, best.l - 4, cy + 5) > 0.4) continue; // a beam runs on
    if (!ledgers(B, y, cx, p)) continue;
    out.push({ p, x: best.x, r: best.r, cx, cy, v: best.v * 0.8, type });
  }
  return out;
}
/** Grace notes are printed at about two thirds of the size. */
function isSmall(L, h) {
  let most = 0;
  for (let y = h.cy - 4; y <= h.cy + 4; y++) {
    let a = Math.round(h.cx); let b = a;
    while (L.at(a - 1, y) && h.cx - a < 20) a--;
    while (L.at(b + 1, y) && b - h.cx < 20) b++;
    most = Math.max(most, b - a + 1);
  }
  return most < 0.98 * D;
}

function findHeads(L, B, y, x0, x1, bars, limit) {
  const cand = [];
  const ink = totals(L);
  // Erasing staff lines nibbles at heads that sit in a space, so those rows are not judged.
  const skip = lineRows(y, L.h);
  for (let p = -11; p <= 19; p++) {
    const cy = Math.round(y + p * H);
    if (cy < limit[0] + 8 || cy > limit[1] - 8) continue;
    for (let x = Math.round(x0); x < x1 - 20; x += 2) {
      const f = ink(x + 2, cy - 6, x + 24, cy + 7);
      if (f < 0.26) continue;
      let best = null;
      for (const name of ['black', 'half', 'whole']) {
        if (name === 'black' ? f < 0.72 : f > 0.88) continue;
        const mask = name === 'black' && p % 2 === 0 && p >= 0 && p <= 8 ? null : skip;
        for (const sh of shapes[name]) {
          if (fit(L, sh, x + sh.ox, cy + sh.oy, true, mask) < 0.4) continue;
          for (let ox = x - 1; ox <= x + 1; ox++) for (let oy = cy - 2; oy <= cy + 2; oy++) {
            const v = fit(L, sh, ox + sh.ox, oy + sh.oy, false, mask);
            if (!best || v > best.v) best = { v, x: ox, l: ox + sh.ox, r: ox + sh.ox + sh.w, name };
          }
        }
      }
      if (!best || best.v < (best.name === 'black' ? 0.58 : best.name === 'half' ? 0.53 : 0.56)) continue;
      cand.push({ p, x: best.x, r: best.r, cx: (best.l + best.r) / 2, cy, v: best.v, type: best.name });
    }
  }
  cand.sort((a, b) => b.v - a.v);
  const out = [];
  for (const c of cand) {
    if (out.some((o) => Math.abs(o.cx - c.cx) < (o.p === c.p && o.type !== 'whole' ? 1.05 : 0.85) * D && Math.abs(o.p - c.p) < 2)) continue;
    if (bars.some((b) => c.cx > b.x0 - 0.5 * D && c.cx < b.x1 + 0.5 * D)) continue;
    // Beams run on past both sides of where a head would end.
    const side = (dx) => L.fill(c.cx + dx - 2, c.cy - 5, c.cx + dx + 2, c.cy + 5);
    if (c.type === 'black' && side(-0.92 * D) > 0.6 && side(0.92 * D) > 0.6) continue;
    if (!ledgers(B, y, c.cx, c.p)) continue;
    out.push(c);
  }
  return out;
}

function components(bm, x0, y0, x1, y1) {
  const seen = new Uint8Array(bm.w * bm.h);
  const out = [];
  const st = [];
  for (let y = Math.max(0, y0 | 0); y < Math.min(bm.h, y1); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(bm.w, x1); x++) {
    const i = y * bm.w + x;
    if (!bm.d[i] || seen[i]) continue;
    const c = { x0: x, x1: x, y0: y, y1: y, n: 0 };
    st.push(i); seen[i] = 1;
    while (st.length) {
      const j = st.pop();
      const cx = j % bm.w; const cy = (j / bm.w) | 0;
      c.n++;
      if (cx < c.x0) c.x0 = cx; if (cx > c.x1) c.x1 = cx; if (cy < c.y0) c.y0 = cy; if (cy > c.y1) c.y1 = cy;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx; const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= bm.w || ny >= bm.h) continue;
        const k = ny * bm.w + nx;
        if (bm.d[k] && !seen[k]) { seen[k] = 1; st.push(k); }
      }
    }
    c.w = c.x1 - c.x0 + 1; c.h = c.y1 - c.y0 + 1; c.cx = (c.x0 + c.x1) / 2; c.cy = (c.y0 + c.y1) / 2;
    out.push(c);
  }
  return out;
}

function readStaff(B, L, pale, y, clef, bars, xStart, limit, stems) {
  const heads = findHeads(L, B, y, xStart, B.w - 4, bars, limit);
  const mine = [];
  // Attach heads to stems
  for (const h of heads) {
    if (h.type === 'whole') continue;
    let best = null;
    for (const s of stems) {
      const gap = Math.min(Math.abs(s.x - (h.cx + 0.6 * D)), Math.abs(s.x - (h.cx - 0.6 * D)));
      if (gap > 0.34 * D || h.cy < s.y0 - 0.7 * D || h.cy > s.y1 + 0.7 * D) continue;
      // A stem to the right normally points up, one to the left points down.
      const right = s.x > h.cx;
      const reach = right ? h.cy - s.y0 : s.y1 - h.cy;
      // The other way round it is the stroke of a flat, natural or sharp.
      if (reach < 1.6 * D) continue;
      const score = gap - Math.min(reach, 3 * D) * 0.2;
      if (!best || score < best.score) best = { s, score };
    }
    if (best) { h.stem = best.s; best.s.heads.push(h); if (!mine.includes(best.s)) mine.push(best.s); }
  }
  // A faint head on the other side of a chord's stem is a piece of an accidental.
  for (const s of mine) for (const h of [...s.heads]) {
    const side = (o) => o.cx < s.x;
    if (h.v < 0.66 && s.heads.filter((o) => side(o) !== side(h) && o.v > h.v + 0.1).length > 1) {
      s.heads.splice(s.heads.indexOf(h), 1); heads.splice(heads.indexOf(h), 1);
      if (![-1, 0, 1].some((o) => find(L, 'sharp', h.cx - 1.2 * D, h.cx, h.cy + o * H, 2).v > 0.5)) s.unsure = true;
    }
  }
  // Notes a step apart: one of the heads sits on the far side of the shared stem.
  for (const h of heads) {
    if (h.stem || h.type === 'whole' || h.v < 0.6) continue;
    const s = mine.find((q) => Math.abs(Math.abs(q.x - h.cx) - 0.6 * D) < 0.34 * D && q.heads.some((o) => Math.abs(o.p - h.p) === 1 && (o.cx - q.x) * (h.cx - q.x) < 0));
    // The bars of a sharp in front of the chord look like heads too.
    if (s && h.cx < s.x && [-1, 1].some((o) => find(L, 'sharp', h.cx - 1.2 * D, h.cx, h.cy + o * H, 2).v > 0.6)) continue;
    if (s && h.v < 0.66) s.unsure = true; else if (s) { h.stem = s; s.heads.push(h); }
  }
  // Faint matches only count when a stem confirms them.
  const lone = (h) => h.v < 0.62 || (h.v <= 0.8 && !heads.some((o) => o.stem && Math.abs(o.cx - h.cx) < 0.5 * D && Math.abs(o.p - h.p) < 6));
  for (let i = heads.length - 1; i >= 0; i--) if (!heads[i].stem && heads[i].type !== 'whole' && lone(heads[i])) heads.splice(i, 1);
  // All heads on one stem are either filled or hollow; the odd ones out are bits of flags and beams.
  for (const s of mine) {
    const sum = (t) => s.heads.reduce((n, h) => n + ((h.type === 'black') === t ? h.v : 0), 0);
    if (!sum(true) || !sum(false)) continue;
    const black = sum(true) >= sum(false) * 0.8;
    for (const h of s.heads.filter((q) => (q.type === 'black') !== black)) heads.splice(heads.indexOf(h), 1);
    s.heads = s.heads.filter((q) => (q.type === 'black') === black);
  }
  for (const s of mine.slice()) {
    if (s.heads.length === 1 && s.heads[0].type === 'black' && isSmall(L, s.heads[0])) {
      heads.splice(heads.indexOf(s.heads[0]), 1);
      mine.splice(mine.indexOf(s), 1);
      continue;
    }
    const up = Math.min(...s.heads.map((h) => h.cy)) - s.y0 > s.y1 - Math.max(...s.heads.map((h) => h.cy));
    const main = s.heads.filter((h) => (up ? h.cx < s.x : h.cx > s.x));
    if (!main.length) continue;
    for (const h of moreHeads(L, B, y, main, main[0].type, up ? s.y0 + 1.7 * D : s.y0 - 8, up ? s.y1 + 8 : s.y1 - 1.7 * D, limit)) {
      if (s.heads.some((o) => Math.abs(o.p - h.p) < 2)) continue;
      h.stem = s; s.heads.push(h); heads.push(h);
    }
  }
  // A stem always sticks out well past its last head. Heads at both ends mean one is really a beam or flag.
  for (const s of mine) {
    for (let guard = 0; guard < 3 && s.heads.length > 1; guard++) {
      const hi = s.heads.reduce((a, b) => (b.cy < a.cy ? b : a));
      const lo = s.heads.reduce((a, b) => (b.cy > a.cy ? b : a));
      if (Math.max(hi.cy - s.y0, s.y1 - lo.cy) >= 1.7 * D) break;
      const score = (h) => h.v + (h.type === 'black' ? 0.05 : 0) + (s.heads.some((o) => o !== h && Math.abs(o.p - h.p) <= 3) ? 0.1 : 0);
      const drop = score(hi) < score(lo) ? hi : lo;
      s.heads.splice(s.heads.indexOf(drop), 1);
      heads.splice(heads.indexOf(drop), 1);
    }
  }
  // Whole notes stand free of stems and other heads.
  for (let i = heads.length - 1; i >= 0; i--) {
    const h = heads[i];
    if (h.type !== 'whole') continue;
    const crowded = mine.some((s) => Math.abs(s.x - h.cx) < D && h.cy > s.y0 - 0.8 * D && h.cy < s.y1 + 0.8 * D) || heads.some((o) => o !== h && o.type !== 'whole' && Math.abs(o.cx - h.cx) < 1.6 * D && Math.abs(o.p - h.p) < 4);
    // The arrow head of an arpeggio sign is a weaker copy next to the real note.
    const copy = heads.some((o) => o !== h && o.type === 'whole' && o.p === h.p && o.v > h.v + 0.1 && Math.abs(o.cx - h.cx) < 1.5 * D);
    const ghost = heads.some((o) => o !== h && o.type === 'whole' && o.v > h.v + 0.22 && Math.abs(o.cx - h.cx) < 0.5 * D);
    if (h.v < 0.62 || crowded || copy || ghost) heads.splice(i, 1);
  }
  const M = L.copy();
  for (const h of heads) {
    M.clear(h.x - 1, h.cy - H - 1, h.r + 2, h.cy + H + 2);
    for (let q = -2; q >= h.p; q -= 2) M.clear(h.x - 0.55 * D, y + q * H - 3, h.r + 0.55 * D, y + q * H + 4);
    for (let q = 10; q <= h.p; q += 2) M.clear(h.x - 0.55 * D, y + q * H - 3, h.r + 0.55 * D, y + q * H + 4);
  }
  for (const b of bars) M.clear(b.x0 - 1, y - 2 * D, b.x1 + 2, y + 6 * D);
  const events = [];
  for (const s of mine) {
    const ys = s.heads.map((h) => h.cy);
    const hi = Math.min(...ys); const lo = Math.max(...ys);
    s.up = hi - s.y0 > s.y1 - lo;
    s.tip = s.up ? s.y0 : s.y1;
    s.room = s.up ? hi - s.y0 : s.y1 - lo;
  }
  mine.sort((a, b) => a.x - b.x);
  // Beams: a dark band between two neighbouring stem tips
  const link = (a, b) => {
    if (a.up !== b.up || b.x - a.x > 16 * D) return false;
    const inward = a.up ? 1 : -1;
    let dark = 0; let n = 0;
    for (let x = a.x + 3; x < b.x - 3; x += 2) {
      const yy = a.tip + ((b.tip - a.tip) * (x - a.x)) / (b.x - a.x) + inward * 0.25 * D;
      n++; dark += L.at(Math.round(x), Math.round(yy)) || L.at(Math.round(x), Math.round(yy + inward * 2)) ? 1 : 0;
    }
    return n > 2 && dark / n > 0.93;
  };
  mine.forEach((s) => { s.groups = 0; });
  for (const dir of [true, false]) {
    const list = mine.filter((s) => s.up === dir);
    for (let i = 0; i + 1 < list.length; i++) if (!bars.some((b) => b.x > list[i].x && b.x < list[i + 1].x) && link(list[i], list[i + 1])) { list[i].next = list[i + 1]; list[i + 1].prev = list[i]; }
  }
  const levels = (s, side) => {
    // Count beam strokes next to the stem.
    const inward = s.up ? 1 : -1;
    // Stop before the neighbour's note head, which can reach over when notes stand close together.
    const nb = side < 0 ? s.prev : s.next;
    const free = nb ? Math.min(...nb.heads.map((h) => inward * (h.cy - s.tip))) - 0.65 * D : 99 * D;
    const len = Math.min(s.room - 0.55 * D, 2.6 * D, Math.max(0.6 * D, free));
    let best = 0;
    const counts = [];
    for (const off of [0.32, 0.45]) {
      const x = Math.round(s.x + side * off * D);
      let run = 0; let c = 0; let gap = 0;
      for (let i = -4; i <= len + 1; i++) {
        const on = i <= len && L.at(x, Math.round(s.tip + inward * i));
        if (on) { run++; gap = 0; } else if (run) { gap++; if (run >= 0.3 * D) c += Math.max(1, Math.round((run + 0.25 * D) / (0.75 * D))); run = 0; }
      }
      counts.push(c);
    }
    best = Math.min(...counts);
    return best;
  };
  for (const s of mine) {
    const half = s.heads.filter((h) => h.type === 'half').length > s.heads.length / 2;
    let b;
    if (s.prev || s.next) { s.level = Math.min(3, Math.max(1, s.prev ? levels(s, -1) : 0, s.next ? levels(s, 1) : 0)); b = 4 * 2 ** s.level; }
    else {
      b = half ? 2 : 4;
      if (!half) {
        const f = ['f8', 'f16'].map((n) => find(L, n + (s.up ? 'u' : 'd'), s.x - 3, s.x + 3, s.tip, 4));
        const inward = s.up ? 1 : -1;
        const box = (x0, x1, a, z) => { const y0 = s.tip + inward * a * D; const y1 = s.tip + inward * z * D; return L.fill(s.x + x0 * D, Math.min(y0, y1), s.x + x1 * D, Math.max(y0, y1)); };
        const curl = box(0.15, 0.6, 0.1, 1.5) > 0.32 && box(-0.6, -0.2, 0.1, 1.5) < 0.12;
        if (Math.max(f[0].v, f[1].v) > 0.45 || (curl && s.room > 1.8 * D)) b = f[1].v > f[0].v + 0.04 ? 16 : 8;
      }
    }
    const main = s.heads.filter((h) => (s.up ? h.cx < s.x : h.cx > s.x));
    const cx = (main.length ? main : s.heads).reduce((t, h) => t + h.cx, 0) / (main.length || s.heads.length);
    events.push({ x: cx, b, heads: s.heads, up: s.up, stem: s, unsure: s.unsure });
  }
  for (const h of heads) {
    if (h.stem) continue;
    if (h.type === 'whole') {
      const e = events.find((q) => q.whole && Math.abs(q.x - h.cx) < 0.6 * D);
      if (e) e.heads.push(h); else events.push({ x: h.cx, b: 1, heads: [h], whole: true, up: true });
    } else {
      const e = events.find((q) => Math.abs(q.x - h.cx) < 0.5 * D && !q.whole && q.heads.some((z) => z.type === h.type && Math.abs(z.p - h.p) < 6) && !(q.stem && (q.stem.up ? h.cy - q.stem.tip : q.stem.tip - h.cy) < 1.6 * D));
      if (e) e.heads.push(h); else if (h.v > 0.8) events.push({ x: h.cx, b: h.type === 'half' ? 2 : 4, heads: [h], up: true, unsure: true });
    }
  }

  // The curl of a flag can pass for a hollow head on a stem of its own.
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e.stem || e.heads.some((h) => h.type === 'black')) continue;
    if (events.some((f) => f !== e && f.stem && f.b >= 8 && !f.stem.prev && !f.stem.next && e.stem.x > f.stem.x && e.stem.x - f.stem.x < 1.4 * D
      && e.heads.every((h) => h.cy > f.stem.y0 - 0.2 * D && h.cy < f.stem.y1 + 0.2 * D))) {
      for (const h of e.heads) heads.splice(heads.indexOf(h), 1);
      events.splice(i, 1);
    }
  }

  // Everything else that is left on the staff
  for (const s of mine) {
    M.clear(s.x0 - 1, s.y0, s.x1 + 2, s.y1 + 1);
    if (!s.next) continue;
    const inward = s.up ? 1 : -1;
    const deep = Math.max(1, s.level || 1, s.next.level || 1) * 0.78 * D + 2;
    for (let x = s.x0; x <= s.next.x1; x++) {
      const t = s.tip + ((s.next.tip - s.tip) * (x - s.x)) / (s.next.x - s.x);
      M.clear(x, Math.min(t - inward * 4, t + inward * deep), x + 1, Math.max(t - inward * 4, t + inward * deep) + 1);
    }
  }
  const comps = components(M, xStart, limit[0], B.w, limit[1]);
  // Accidentals
  const taken = [];
  const all = events.flatMap((e) => e.heads).sort((a, b) => a.cx - b.cx);
  for (const h of all) {
    let best = { v: 0 };
    for (const name of ['flat', 'nat', 'sharp', 'dsharp']) {
      const m = find(M, name, h.cx - 4.1 * D, h.cx - 1.25 * D, h.cy, 2);
      if (m.v > best.v) best = m;
    }
    if (best.v < (best.name === 'dsharp' ? 0.5 : 0.57) || best.l < xStart - 4) continue;
    if (all.some((o) => o !== h && Math.abs(o.p - h.p) < 2 && !(o.p !== h.p && o.stem && o.stem === h.stem) && o.cx > best.x && o.cx < h.cx - 0.5 * D)) continue;
    const near = all.some((o) => o !== h && Math.abs(o.cx - h.cx) < 1.4 * D); // chords may stack signs further out
    if (!near && h.cx - best.r > 1.5 * D) continue;
    if (taken.some((t) => Math.abs(t.x - best.x) < 0.4 * D && Math.abs(t.y - best.y) < 0.6 * D)) continue;
    taken.push(best);
    h.acc = { flat: -1, nat: 0, sharp: 1, dsharp: 2 }[best.name];
    if (best.name === 'flat') {
      // Two flats side by side lower the note twice.
      const two = find(M, 'flat', best.x - 1.1 * D, best.x - 0.5 * D, best.y, 1);
      if (two.v > 0.57) { h.acc = -2; taken.push(two); }
    }
    h.accX = best.l;
  }
  for (const t of taken) for (const c of comps) if (c.cx > t.l - 2 && c.cx < t.r + 2 && c.cy > t.y - 1.9 * D && c.cy < t.y + 1.5 * D) c.used = true;

  // Dots
  for (const c of comps) {
    if (c.used || c.w < 0.2 * D || c.w > 0.62 * D || c.h < 0.2 * D || c.h > 0.62 * D || c.n < c.w * c.h * 0.6) continue;
    if (bars.some((b) => Math.abs(c.cx - b.x0) < 1.1 * D || Math.abs(c.cx - b.x1) < 1.1 * D) && Math.abs(Math.abs(c.cy - y - 2 * D) - H) < 4) continue;
    // Right above or below another chord it is a staccato dot.
    const stacc = events.some((e) => Math.abs(c.cx - e.x) < 0.3 * D && e.heads.every((h) => Math.abs(h.cy - c.cy) > 0.8 * D));
    let best = null;
    for (const e of events) for (const h of e.heads) {
      const dx = c.x0 - h.r;
      const dy = Math.abs(c.cy - h.cy);
      if (dx > -2 && dx < 1.5 * D && dy < 0.72 * D && (!best || dx + dy < best.v)) best = { e, v: dx + dy, dx };
    }
    // Next to a longer note of the other voice it may still be that note's dot: the rhythm decides.
    if (best && stacc) { if (!best.e.dotAt) best.e.maybeDot = true; } else if (best) { c.used = true; (best.e.dotAt ||= []).push(c); }
  }
  for (const e of events) if (e.dotAt) { e.dots = e.dotAt.some((a) => e.dotAt.some((b) => b.x0 - a.x0 > 0.45 * D && Math.abs(a.cy - b.cy) < 4)) ? 2 : 1; } // side by side, not a staccato dot below

  // A thin stroke that crosses staff lines may have been cut into pieces there.
  for (const top of comps.slice()) {
    if (top.used || top.w < 0.5 * D || top.w > 1.3 * D || top.h > 1.2 * D) continue;
    let a = top;
    for (let b; (b = comps.find((q) => !q.used && q !== a && q.w < 0.9 * D && q.y0 > a.y1 && q.y0 - a.y1 < 9 && q.x0 > a.x0 - 4 && q.x1 < a.x1 + 4));) {
      a = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: a.y0, y1: b.y1, n: a.n + b.n };
      a.w = a.x1 - a.x0 + 1; a.h = a.y1 - a.y0 + 1; a.cx = (a.x0 + a.x1) / 2; a.cy = (a.y0 + a.y1) / 2;
    }
    if (a.h > 1.2 * D) comps.push(a);
  }

  // Rests
  const rests = [];
  for (const c of comps) {
    if (c.used || c.cy < y - 1.6 * D || c.cy > y + 5.6 * D || c.x0 < xStart) continue;
    // The flat top of a short tie is no rest.
    const tie = events.some((e) => e.heads.some((h) => h.cx < c.cx && c.cx - h.cx < 2.5 * D && Math.abs(h.cy - c.cy) < 1.5 * D && events.some((f) => f.heads.some((o) => o.p === h.p && o.cx > c.cx && o.cx - h.cx < 4 * D))));
    if (!tie && c.w > 0.9 * D && c.w < 1.7 * D && c.h > 0.33 * D && c.h < 0.8 * D && c.n > c.w * c.h * 0.86) {
      const off = ((c.cy - y) / D % 1 + 1) % 1; // below a line: whole rest; on top of a line: half rest
      rests.push({ x: c.cx, b: off < 0.5 ? 1 : 2, heads: [], rest: true, y: c.cy });
      c.used = true;
      continue;
    }
    // A wavy line right in front of a chord is an arpeggio sign.
    const chord = events.find((e) => { const l = Math.min(...e.heads.map((h) => h.x)); return l - c.x1 > -2 && l - c.x1 < 1.0 * D && c.y1 > Math.min(...e.heads.map((h) => h.cy)) - D && c.y0 < Math.max(...e.heads.map((h) => h.cy)) + D; });
    const wavy = chord && c.w < 0.95 * D && c.h > 1.4 * D;
    if (!wavy && (c.h < 1.2 * D || c.h > 3.4 * D || c.w < 0.5 * D || c.w > 1.7 * D)) continue;
    let best = { v: 0 };
    for (const [n, b] of [['r4', 4], ['r8', 8], ['r16', 16]]) for (const s of shapes[n]) {
      if (Math.abs(s.h - c.h) > 0.42 * D || Math.abs(s.w - c.w) > 0.42 * D) continue;
      for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) { const v = fit(M, s, c.x0 + dx, c.y0 + dy); if (v > best.v) best = { v, b }; }
    }
    if (wavy && best.v < 0.64) { if (chord.heads.length > 1) chord.arp = true; c.used = true; continue; }
    if (best.v > 0.5) { rests.push({ x: c.cx, b: best.b, heads: [], rest: true, y: c.cy }); c.used = true; }
  }
  for (const c of comps) { // dotted rests
    if (c.used || c.w > 0.6 * D || c.h > 0.6 * D || c.w < 0.2 * D || c.n < c.w * c.h * 0.6) continue;
    const r = rests.find((q) => c.cx - q.x > 0.4 * D && c.cx - q.x < 1.6 * D && (Math.abs(c.cy - (y + 1.5 * D)) < 0.4 * D || Math.abs(c.cy - (q.y - 0.5 * D)) < 0.4 * D));
    if (r) { r.dots = 1; c.used = true; }
  }

  // The "3" of a triplet
  const threes = [];
  const zone = tripletZone(pale, xStart, y, limit);
  for (const c of zone) {
    if (c.h < 1.05 * D || c.h > 1.9 * D || c.w < 0.6 * D || c.w > 1.5 * D) continue;
    if (all.some((h) => Math.abs(h.cx - c.cx) < 0.8 * D && Math.abs(h.cy - c.cy) < 0.8 * D)) continue;
    // One digit of a longer number, as in a tempo mark.
    if (zone.some((o) => o !== c && Math.abs(o.cy - c.cy) < 0.3 * D && o.h > c.h * 0.8 && o.h < c.h * 1.25 && o.w < 1.6 * D && Math.max(o.x0 - c.x1, c.x0 - o.x1) < 0.45 * D)) continue;
    let v = 0;
    for (const s of shapes.tup3) {
      const kx = s.w / c.w; const ky = s.h / c.h;
      let a = 0; let b = 0; let n = 0; let m = 0;
      for (let yy = 0; yy < c.h; yy++) for (let xx = 0; xx < c.w; xx++) {
        const on = pale.at(c.x0 + xx, c.y0 + yy);
        const t = s.grid ||= grid(s);
        const q = t[Math.min(s.h - 1, (yy * ky) | 0) * s.w + Math.min(s.w - 1, (xx * kx) | 0)];
        if (q) { n++; a += on; } else { m++; b += on; }
      }
      v = Math.max(v, a / n - (0.75 * b) / m);
    }
    if (v > 0.45) threes.push(c);
  }

  return { events: events.concat(rests).sort((a, b) => a.x - b.x), threes };
}
/** Loose marks above and below the staff, where triplet numbers live. */
function tripletZone(pale, xStart, y, limit) {
  const up = components(pale, xStart, Math.max(limit[0], y - 6 * D), pale.w, y - 3);
  const down = components(pale, xStart, y + 4 * D + 4, pale.w, Math.min(limit[1], y + 10 * D));
  return up.concat(down);
}
function grid(s) { const g = new Uint8Array(s.w * s.h); for (const [x, y] of s.on) g[y * s.w + x] = 1; return g; }

function markTies(evs, pale, y, lines, start, open) {
  // Rows and columns covered by staff and bar lines say nothing about a curve.
  const row = new Uint8Array(pale.h + 1);
  for (let l = 0; l < 5; l++) for (let o = -3; o <= 3; o++) { const q = Math.round(y + l * D) + o; if (q >= 0 && q <= pale.h) row[q] = 1; }
  const near = (x) => lines.some((g) => x > g.x0 - 4 && x < g.x1 + 4);
  const notes = evs.filter((e) => e.heads.length);
  notes.forEach((a, i) => {
    for (let j = i + 1; j < notes.length; j++) {
      const b = notes[j];
      const both = a.heads.map((h) => [h, b.heads.find((q) => q.p === h.p)]).filter((q) => q[1] && q[1].cx > q[0].cx + 0.8 * D).sort((p, q) => p[0].p - q[0].p);
      if (both.length) {
        // In a chord the outer notes decide for all of them.
        if (curve(...both[0]) && curve(...both[both.length - 1])) both.forEach(([h, o]) => { o.held = h; o.heldBy = a; });
        break;
      }
      // Another note of the same line in between: no tie can reach across it.
      if (b.x > a.x + 0.6 * D && (b.up === a.up || a.whole || b.whole)) break;
    }
  });
  // Over a line break a tie is drawn as two arcs: one up to the end of the line, one in front of the first note.
  const end = lines[lines.length - 1]?.x0 ?? pale.w;
  const spot = (h, x) => ({ cx: x, x, r: x, cy: h.cy, p: h.p });
  const outer = (list, ok) => { const l = [...list].sort((p, q) => p.p - q.p); return l.length > 0 && ok(l[0]) && ok(l[l.length - 1]); };
  const first = notes.filter((e) => e.x < notes[0].x + 0.8 * D);
  for (const e of first) for (const o of open) {
    const both = o.heads.map((h) => [h, e.heads.find((q) => q.p === h.p)]).filter((q) => q[1]);
    const into = (h) => [1.4, 1.8, 2.3, 2.9].some((k) => h.cx - k * D > start - D && curve(spot(h, h.cx - k * D - 0.45 * D), h));
    if (outer(both.map((q) => q[1]), into)) both.forEach(([h, q]) => { q.held = h; q.heldBy = o; });
  }
  const tail = notes.filter((e, i) => !notes.slice(i + 1).some((q) => q.x > e.x + 0.6 * D && (q.up === e.up || q.whole || e.whole)));
  return tail.filter((e) => end - e.x > 1.5 * D && outer(e.heads, (h) => curve(h, spot(h, end + 0.2 * D)) || curve(h, spot(h, end - 0.3 * D))));

  /** Below a curve it is empty; straight strokes have ink there. */
  function flat(xa, xb, yy) {
    let on = 0; let n = 0;
    for (let x = Math.round(xa + (xb - xa) * 0.3); x < xb - (xb - xa) * 0.3; x += 2) for (const o of [-1, 1]) if (!row[Math.max(0, Math.round(yy) + o)]) { n++; on += pale.at(x, Math.round(yy) + o); }
    return n < 4 || on > n * 0.25;
  }
  /** Short ties are too small to trace: look for a little free standing arch between the notes. */
  function arch(a, b) {
    if (b.cx - a.cx > 3.2 * D) return false;
    for (const dir of [-1, 1]) {
      const reach = (x) => { for (let q = Math.round(1.7 * D); q > 0.6 * D; q--) { const yy = Math.round(a.cy + dir * q); if (!row[Math.max(0, yy)] && pale.at(x, yy)) return q; } return 0; };
      let run = [];
      for (let x = Math.round(a.cx + 0.3 * D); x <= b.cx + 0.2 * D; x++) {
        const q = reach(x);
        if (q) { run.push(q); continue; }
        const n = run.length;
        if (n >= 0.7 * D && n < 1.8 * D && Math.abs(x - n / 2 - (a.cx + b.cx) / 2) < 0.7 * D) {
          const m = Math.round(x - n / 2);
          const mid = Math.max(...run.slice(Math.floor(n / 3), Math.ceil((n * 2) / 3)));
          let deep = 0;
          while (deep < 14 && pale.at(m, Math.round(a.cy + dir * (mid - deep)))) deep++;
          if (mid < 1.6 * D && deep < 10 && mid - Math.max(run[0], run[1], run[n - 1], run[n - 2]) >= 2 && Math.min(...run.slice(3, -3)) > mid - 5) return true;
        }
        run = [];
      }
    }
    return false;
  }
  /** Is there a thin arc from a to b, just above or just below the two heads? */
  function curve(a, b) {
    // The last ones are for short ties that start behind a stem or a flag.
    const places = [[a.cx + 0.45 * D, b.cx - 0.45 * D], [a.r + 0.15 * D, b.x - 0.15 * D]];
    for (const o of [-4, 0, 4]) places.push([a.cx + 0.75 * D + o, b.cx - 0.25 * D + o, true], [a.cx + 1.3 * D + o, b.cx + 0.1 * D + o, true]);
    places.push([a.cx + 1.6 * D, b.cx - 0.1 * D, true]);
    // Ledger lines next to the heads look like flat curves.
    const led = (q) => { const k = Math.round((q - y) / D); return (k < 0 || k > 4) && Math.abs(q - y - k * D) < 5.5 && (k < 0 ? k * 2 >= a.p : k * 2 <= a.p); };
    for (const [xa, xb, strict] of places) {
      const w = xb - xa;
      if (w < 0.5 * D) continue;
      const n = Math.max(8, Math.min(40, Math.round(w / 3)));
      for (const dir of [-1, 1]) for (let ya = 0; ya <= 1.3 * D; ya += 2.5) for (let bow = strict ? 5 : 3; bow <= 2 * D; bow += 2.5) {
        if (bow > w * 0.45) break;
        if (ya > 1.05 * D && (bow < 5 || ya + bow > 1.75 * D)) continue;
        let seen = 0; let on = 0; let thick = 0; let free = 0; let miss = 0;
        for (let i = 0; i <= n; i++) {
          const u = 0.08 + (0.84 * i) / n;
          const x = Math.round(xa + w * u);
          const yy = Math.round((a.cy + b.cy) / 2 + dir * (ya + bow * 4 * u * (1 - u)));
          if (near(x) || row[Math.max(0, yy)] || led(yy)) continue;
          seen++;
          if (pale.at(x, yy) || pale.at(x, yy - 1) || pale.at(x, yy + 1)) on++; else if (++miss > 3 + n * 0.1) break;
          if (u > 0.24 && u < 0.76) for (const o of [-8, 8]) if (!row[Math.max(0, yy + o)]) { free++; thick += pale.at(x, yy + o); }
        }
        if (seen >= n * (n > 10 ? 0.4 : 0.65) && seen >= 5 && on >= seen * 0.92 && thick <= free * 0.3 && !(strict && !free) && !((strict || ya > 1.05 * D) && flat(xa, xb, (a.cy + b.cy) / 2 + dir * ya))) return true;
      }
    }
    return arch(a, b);
  }
}

/** A clef change is printed at about four fifths of the size. Returns the first one from x0 on. */
function findSmall(bm, name, x0, x1, y) {
  let best = { v: -1 };
  for (const s of shapes[name]) {
    const t = (s.small ||= shrink(s, 0.8));
    for (let ox = Math.round(x0); ox <= x1 && !(best.v >= 0.6 && ox + t.ox > best.r); ox += 2) for (const oy of [-3, 0, 3]) {
      if (fit(bm, t, ox + t.ox, Math.round(y) + oy + t.oy, true) < 0.35) continue;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const v = fit(bm, t, ox + dx + t.ox, Math.round(y) + oy + dy + t.oy);
        if (v > best.v) best = { v, l: ox + dx + t.ox, r: ox + dx + t.ox + t.w };
      }
    }
  }
  return best;
}
function shrink(s, k) {
  const g = grid(s); const w = Math.round(s.w * k); const h = Math.round(s.h * k);
  const on = []; const off = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) (g[Math.min(s.h - 1, Math.round(y / k)) * s.w + Math.min(s.w - 1, Math.round(x / k))] ? on : off).push([x, y]);
  const thin = (l) => l.filter((_, i) => i % 7 === 3);
  return { w, h, ox: Math.round(s.ox * k), oy: Math.round(s.oy * k), on, off, on1: thin(on), off1: thin(off) };
}
/** Naturals that cancel the old key and the signs of the new one, right behind a bar line. */
function readChange(bm, y, clef, x, old) {
  const at = (old > 0 ? SHARP_AT : FLAT_AT)[clef].slice(0, Math.abs(old));
  let signs = 0; let kept = 0; let cx = x;
  for (const p of at) {
    const m = find(bm, 'nat', cx, cx + (signs ? 0.9 : 1.6) * D, y + p * H, 2);
    if (m.v >= 0.55) { signs++; cx = m.r - 2; } else if (signs) break; else kept++;
  }
  const k = readKey(bm, y, clef, cx);
  if (!signs && !k.n) return { signs: 0, key: old, x };
  return { signs: signs + Math.abs(k.n), key: k.n || Math.sign(old) * kept, x: k.x };
}

/** Brackets of first and second endings: a long line above the staff, with a hook down at its start. */
/** Octave signs: an 8 with a dashed line (or just its corner) behind it. Returns the stretch each one covers. */
function findOctaves(bm, y0, y1) {
  const comps = components(bm, 0, y0, bm.w, y1).filter((c) => c.y0 >= y0 && c.y1 < y1);
  const dash = comps.filter((c) => c.h <= 0.3 * D && c.w >= 0.25 * D && c.w < 1.6 * D);
  const corner = comps.filter((c) => c.w >= 0.2 * D && c.w < 1.6 * D && c.h >= 0.35 * D && c.h < 1.6 * D
    && c.n < 0.6 * c.w * c.h && [0, 1, 2, 3].some((o) => bm.fill(c.x1 - o, c.y0, c.x1 - o + 1, c.y1 + 1) > 0.75)
    && [0, 1, 2, 3].some((o) => bm.fill(c.x0, c.y0 + o, c.x1 + 1, c.y0 + o + 1) > 0.75 || bm.fill(c.x0, c.y1 - o, c.x1 + 1, c.y1 - o + 1) > 0.75));
  const out = [];
  for (const c of comps) {
    if (c.h < 0.75 * D || c.h > 2.4 * D || c.w < 0.45 * D || c.w > 1.2 * c.h || holes(bm, c) !== 2) continue;
    let end = 0;
    let x = c.x1 + 2.6 * D; // room for "va"
    let line = null;
    for (;;) {
      const d = dash.filter((q) => q.x0 > c.x1 && q.x0 <= x && q.x0 > end && (line === null ? q.cy > c.y0 - 0.4 * D && q.cy < c.y1 + 0.3 * D : Math.abs(q.cy - line) < 4)).sort((p, q) => p.x0 - q.x0)[0];
      if (!d) break;
      line = d.cy; end = d.x1; x = end + 2 * D;
    }
    const k = corner.find((q) => q.x0 > (end || c.x1) - 1 && q.x0 <= x && (line === null ? q.y1 > c.y0 - 0.3 * D && q.y0 < c.y1 : q.y0 < line + 4 && q.y1 > line - 4));
    if (k) end = k.x1; else if (end - c.x1 < 2 * D) continue;
    out.push({ x0: c.x0 - 0.9 * D, x1: end + 0.8 * D, y: c.cy });
  }
  return out;
}

/** How many separate holes a shape has: an 8 has two. */
function holes(bm, c) {
  const w = c.w + 2; const h = c.h + 2;
  const free = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) free[y * w + x] = bm.at(c.x0 + x - 1, c.y0 + y - 1) ? 0 : 1;
  let n = -1;
  for (let i = 0; i < free.length; i++) {
    if (!free[i]) continue;
    const st = [i]; free[i] = 0; let size = 0;
    while (st.length) {
      const j = st.pop(); size++;
      const x = j % w;
      for (const k of [x ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) if (k >= 0 && k < free.length && free[k]) { free[k] = 0; st.push(k); }
    }
    if (n < 0 || size > 3) n++;
  }
  return n;
}

function findBrackets(bm, y) {
  const out = [];
  for (let yy = 4; yy < y - 1.2 * D; yy++) for (let x = 0, run = 0; x <= bm.w; x++) {
    if (x < bm.w && (bm.at(x, yy) || bm.at(x, yy + 1))) { run++; continue; }
    const x0 = x - run;
    // A beam is much thicker than a bracket.
    if (run > 5 * D && bm.fill(x0 + D, yy + 7, x - D, yy + 9) < 0.3 && bm.fill(x0 + D, yy - 4, x - D, yy - 2) < 0.3 && !out.some((q) => Math.abs(q.y - yy) < 8 && q.x0 < x && q.x1 > x0)) out.push({ x0, x1: x, y: yy, hook: [0, 1, 2, 3].some((o) => bm.fill(x0 + o, yy + 2, x0 + o + 1, yy + 1.2 * D) > 0.9) });
    run = 0;
  }
  return out;
}

// ------------------------------------------------------------- A whole page
/**
 * gray: Uint8 brightness per pixel. ctx carries key, time and clefs over from the previous page.
 * Returns { bars, boxes } where boxes are the bars' places on the page.
 */
export function readGray(gray, w, h, ctx = {}, onSystem = () => {}) {
  useFonts(null);
  const staves = findStaves(gray, w, h);
  const systems = findSystems(gray, w, staves);
  const bars = [];
  const boxes = [];
  ctx.key ??= 0;
  const debug = [];
  const open = []; // ties that go on in the next line, per staff
  systems.forEach((full, si) => {
    onSystem(si, systems.length);
    const sys = full.length > 2 ? full.slice(-2) : full;
    const d = sys[0].d;
    const prev = si ? systems[si - 1] : null;
    const next = systems[si + 1];
    const topLimit = full.length > 2 ? full[full.length - 3].top + 5 * d : prev ? prev[prev.length - 1].top + 5 * d : 0;
    const above = Math.max(topLimit, sys[0].top - 11 * d);
    const bottom = sys[sys.length - 1].top + 4 * d;
    const below = Math.min(next ? next[0].top - d : h, bottom + 8 * d);
    const cut = cutSystem(gray, w, h, sys, above, below);
    const { bm: B } = cut;
    const xl = Math.round((sys[0].x0 - cut.x0) * cut.k);
    const groups = findBarlines(cut.pale, cut.staves, xl);
    const L = eraseLines(B, cut.staves, Math.max(0, xl - 4));
    // Clef, key, time
    let content = xl;
    const clefs = [];
    let strange = true;
    let time = null;
    const keysSeen = [];
    const head0 = groups.length && groups[0].x0 < xl + 2 * D ? groups[0].x1 + 1 : xl;
    if (!ctx.fonts) ctx.fonts = guessFonts(L, head0, cut.staves);
    useFonts(ctx.fonts);
    cut.staves.forEach((s, k) => {
      const g = find(L, 'gclef', head0, head0 + 2 * D, s.y + 3 * D, 3);
      const f = find(L, 'fclef', head0, head0 + 2 * D, s.y + D, 3);
      const isF = f.v > g.v;
      const m = isF ? f : g;
      const seen = m.v > 0.45;
      if (m.v > 0.72) strange = false;
      clefs.push(seen ? (isF ? 'F' : 'G') : (ctx.clefs?.[k] || (k ? 'F' : 'G')));
      let x = seen ? m.r : head0;
      const kk = readKey(L, s.y, clefs[k], x);
      keysSeen.push(kk);
      x = kk.x;
      const t = readTime(L, s.y, x);
      if (t) { time ||= t.time; x = t.x; }
      content = Math.max(content, x);
    });
    ctx.clefs = clefs;
    // A key signature stands on every staff; a sign on only one of them belongs to a note.
    const agree = keysSeen.every((q) => q.n === keysSeen[0].n);
    let key = agree ? keysSeen[0].n : 0;
    if (!agree) {
      const small = keysSeen.reduce((m, q) => (Math.abs(q.n) < Math.abs(m.n) ? q : m));
      if (keysSeen.every((q) => q.n * small.n > 0)) key = small.n;
      if (!time) content = Math.max(head0 + 2.7 * D, ...(small.n ? [small.x] : []));
    }
    const keyChanged = key !== ctx.key && (bars.length > 0 || ctx.started);
    ctx.key = key;
    if (time) { ctx.timeFound = true; }
    const timeChanged = time && ctx.time && time.join() !== ctx.time.join() && ctx.started;
    if (time) ctx.time = time;
    if (!ctx.started) { ctx.firstKey = key; ctx.firstTime = ctx.time || [4, 4]; }

    const inner = groups.filter((g) => g.x0 > content + 0.5 * D);
    const allLines = groups;
    const stems = findStems(B, cut.pale, allLines);
    const read = cut.staves.map((s, k) => {
      // A staff owns the space up to the middle of the gap to its neighbour, plus ledger notes checked by their lines.
      const lim = [k ? cut.staves[k - 1].y + 4.6 * D : 0, k + 1 < cut.staves.length ? cut.staves[k + 1].y - 0.6 * D : B.h];
      return readStaff(B, L, cut.pale, s.y, clefs[k], allLines, content + 2, lim, stems.filter((q) => q.y1 > lim[0] && q.y0 < lim[1]));
    });
    // A stem through both staves: each hand keeps its own notes. A note between the staves
    // can be found from both sides: the better reading stays.
    read.forEach((r, k) => { for (const e of r.events) for (const h of e.heads) h.staff ??= k; });
    read.forEach((r, k) => { for (const e of r.events) e.heads = e.heads.filter((h) => h.staff === k); });
    if (read.length > 1) for (const e of read[0].events) for (const h of [...e.heads]) for (const f of read[1].events) {
      const o = f.heads.find((q) => Math.abs(q.cx - h.cx) < 0.6 * D && Math.abs(q.cy - h.cy) < 0.9 * D);
      if (!o || !e.heads.includes(h)) continue;
      const [ev, weak] = o.v >= h.v ? [e, h] : [f, o];
      ev.heads.splice(ev.heads.indexOf(weak), 1);
    }
    for (const r of read) r.events = r.events.filter((e) => e.heads.length || e.rest);
    // A repeat sign right behind the clef or the metre opens the first bar; it does not end one.
    let opening = groups[0] && groups[0].x0 < content ? groups[0] : null;
    if (inner[0]?.repeatStart && !inner[0].repeatEnd && !read.some((r) => r.events.some((e) => e.x < inner[0].x0))) { opening = inner.shift(); content = opening.x1; }
    // A new clef in the middle of a line is printed smaller.
    const turns = cut.staves.map((s, k) => {
      const list = [];
      let now = clefs[k]; let from = content + D;
      for (let guard = 0; guard < 8; guard++) {
        const m = findSmall(L, now === 'G' ? 'fclef' : 'gclef', from, B.w - 2 * D, s.y + (now === 'G' ? D : 3 * D));
        if (m.v < 0.6) break;
        now = now === 'G' ? 'F' : 'G';
        list.push({ l: m.l, r: m.r, clef: now });
        from = m.r;
      }
      read[k].events = read[k].events.filter((e) => !(list.some((c) => e.x > c.l - 3 && e.x < c.r + 3) && (e.rest || e.heads.some((h) => h.cy > s.y - 0.7 * D && h.cy < s.y + 4.7 * D))));
      return list;
    });
    const clefAt = (k, x) => turns[k].reduce((c, t) => (t.r < x ? t.clef : c), clefs[k]);
    // Octave signs above the top staff and below the bottom staff; in between it is not clear whose they are.
    const octaves = [];
    const top = cut.staves[0].y; const low = cut.staves[cut.staves.length - 1].y + 4 * D;
    const last = cut.staves.length - 1;
    for (const o of findOctaves(B, 0, Math.round(top - 0.7 * D))) if (!prev || top - o.y < o.y + (above - prev[prev.length - 1].top - 4 * d) * cut.k) octaves.push({ ...o, k: 0, by: 1 });
    for (const o of findOctaves(B, Math.round(low + 0.7 * D), B.h)) if (!next || o.y - low < (next[0].top - above) * cut.k - o.y) octaves.push({ ...o, k: last, by: -1 });
    if (last) for (const o of findOctaves(B, Math.round(top + 4.7 * D), Math.round(cut.staves[last].y - 0.7 * D))) octaves.push({ ...o, k: -1, by: 0 });
    const brackets = findBrackets(cut.pale, cut.staves[0].y);
    const edges = [content, ...inner.map((g) => g.x)];
    if (B.w - 4 - edges[edges.length - 1] > 3 * D && read.some((r) => r.events.some((e) => e.x > edges[edges.length - 1] + D))) edges.push(B.w);
    for (let i = 0; i + 1 < edges.length; i++) {
      const [a, z] = [edges[i], edges[i + 1]];
      const lineL = i ? inner[i - 1] : opening;
      const lineR = inner[i];
      const hands = sys.length > 1 ? ['R', 'L'] : [clefs[0] === 'F' ? 'L' : 'R'];
      const bar = { R: [], L: [] };
      if (i === 0 && bars.length + (ctx.started ? 1 : 0) > 0) { if (keyChanged) bar.key = ctx.key; if (timeChanged) bar.time = ctx.time; }
      let from = a;
      if (i) {
        // A new key or metre right behind a bar line, the same on every staff.
        const x = inner[i - 1].x1 + 2;
        const news = cut.staves.map((s, k) => readChange(L, s.y, clefAt(k, x), x, ctx.key));
        const n = news[0];
        if (n.signs && news.every((q) => q.signs === n.signs && q.key === n.key) && (n.signs > 1 || inner[i - 1].double)) { bar.key = ctx.key = n.key; from = Math.max(...news.map((q) => q.x)); }
        const times = cut.staves.map((s) => readTime(L, s.y, Math.max(from, x), 1.5));
        if (times.every((t) => t && t.time.join() === times[0].time.join())) { if (times[0].time.join() !== (ctx.time || [4, 4]).join()) bar.time = times[0].time; ctx.time = times[0].time; from = Math.max(...times.map((t) => t.x)); }
      }
      const staffEvents = read.map((r) => ({
        ev: r.events.filter((e) => e.x > from && e.x < z), threes: r.threes.filter((c) => c.cx > a && c.cx < z),
      }));
      if (!i) read.forEach((r, k) => { open[k] = markTies(r.events, cut.pale, cut.staves[k].y, allLines, content, open[k] || []); });
      const barNo = bars.length;
      let res = solveBar(staffEvents.map((s) => s.ev), staffEvents.map((s) => s.threes), ctx.time || [4, 4], a, z, D);
      let short = false;
      if (!bars.length && !ctx.bars && (!res.ok || res.gap)) {
        // The song may start with a bar that is only a few beats long.
        const [n, u] = ctx.time || [4, 4];
        for (let len = 1; len < n; len++) {
          const r = solveBar(staffEvents.map((s) => s.ev), staffEvents.map((s) => s.threes), [len, u], a, z, D);
          if (r.ok && !r.gap && r.voices.some((v) => v.length)) { res = r; short = true; break; }
        }
      }
      for (const v of res.voices.flat()) { let t = 0; for (const q of v) { if (q.e) Object.assign(q.e, { barNo, at: t, end: t + ticksOf(q.b, q.dots, q.tup) }); t += ticksOf(q.b, q.dots, q.tup); } for (const q of v) if (q.e) q.e.full = t; }
      const follows = (x, y) => (x.barNo === y.barNo ? Math.abs(x.end - y.at) < 2 : x.barNo === y.barNo - 1 && Math.abs(x.end - x.full) < 2 && y.at === 0);
      hands.forEach((h, k) => {
        const clef = clefAt(k, staffEvents[k].ev[0]?.x ?? a);
        if (clef !== (h === 'R' ? 'G' : 'F')) bar[`clef${h}`] = clef;
        const acc = new Map();
        const pitched = new Map();
        for (const e of staffEvents[k].ev) for (const hd of e.heads) {
          const step = TOP[clefAt(k, e.x)] - hd.p;
          const p0 = pitchFromStep(step);
          let al = keyAcc(ctx.key, p0.l);
          if (acc.has(step)) al = acc.get(step);
          if (hd.acc != null && !(from > a && hd.accX < from)) { al = hd.acc; acc.set(step, al); } else if (hd.held?.al != null && follows(hd.heldBy, e)) al = hd.held.al; // a held note keeps its sign across the bar line
          hd.al = al;
          const up = octaves.find((q) => q.k === k && e.x > q.x0 && e.x < q.x1);
          const p = { l: p0.l, a: al, o: p0.o + (up ? up.by : 0) };
          hd.pitch = p;
          const was = hd.held?.pitch;
          if (was && was.l === p.l && was.o === p.o && was.a === p.a && follows(hd.heldBy, e)) was.tie = true;
          const m = midiOf(p);
          if (m < 21 || m > 108) continue;
          (pitched.get(e) || pitched.set(e, []).get(e)).push(p);
        }
        for (const v of res.voices[k]) {
          bar[h].push(v.map((q) => ({ b: q.b, dots: q.dots || 0, tup: q.tup || null, ...(q.e?.arp ? { arp: true } : {}), n: q.e ? (pitched.get(q.e) || []).filter((p, pi, arr) => arr.findIndex((z2) => z2.l === p.l && z2.o === p.o) === pi).sort((s, t) => s.o * 7 + s.l - t.o * 7 - t.l) : [], ...(q.hid ? { hid: true } : {}) })));
        }
      });
      if (short) bar.pickup = true;
      if (!res.ok || res.gap) bar.unsure = 'The rhythm of this bar was hard to read';
      else if (staffEvents.some((s) => s.ev.some((e) => e.unsure))) bar.unsure = 'A note in this bar was hard to read';
      // An empty staff has a rest in it, so something was missed.
      else if (staffEvents.some((s) => !s.ev.length) && staffEvents.some((s) => s.ev.length)) bar.unsure = 'One hand of this bar could not be read';
      if (!bar.unsure && octaves.some((q) => q.k < 0 && q.x0 < z && q.x1 > a)) bar.unsure = 'An octave sign (8va) in this bar may be missing';
      if (strange) bar.unsure = 'The clef and key were hard to read, perhaps because of an unusual music font';
      for (const q of brackets) {
        if (Math.min(q.x1, z) - Math.max(q.x0, a) < 0.6 * (z - a)) continue;
        const before = bars[bars.length - 1];
        if (!q.hook && q.x0 > content + 2 * D && !edges.some((x) => Math.abs(x - q.x0) < 1.5 * D)) continue;
        if (i === 0 && !q.hook && !before?.repeatEnd) q.n = before?.ending; // goes on from the line above
        else q.n ||= before?.repeatEnd ? 2 : 1;
        if (q.n) bar.ending = q.n;
      }
      if (lineR?.repeatEnd) bar.repeatEnd = true;
      if (lineL?.repeatStart) bar.repeatStart = true;
      if (lineR?.double) bar.double = true;
      bars.push(bar);
      boxes.push({ x0: cut.x0 + a / cut.k - (i ? 0 : 0.3 * d), x1: cut.x0 + z / cut.k, y0: Math.max(above, sys[0].top - 4.5 * d), y1: Math.min(below, bottom + 4.5 * d) });
      debug.push({ read: staffEvents, res });
    }
    ctx.started = true;
  });
  // Tidy up clefs: only write them where they change.
  const cur = { R: 'G', L: 'F' };
  for (const b of bars) for (const h of ['R', 'L']) { const c = b[`clef${h}`] || (h === 'R' ? 'G' : 'F'); if (c === (ctx[`last${h}`] || cur[h])) delete b[`clef${h}`]; else b[`clef${h}`] = c; ctx[`last${h}`] = c; }
  return { bars, boxes, systems: systems.length, debug };
}

/** Runs the reader in the background, so the screen stays alive on slower phones. */
function worker() {
  let w;
  try { w = new Worker(new URL('./omr-worker.js', import.meta.url), { type: 'module' }); } catch { return null; }
  return {
    read: (gray, width, height, ctx) => new Promise((ok, fail) => {
      w.onmessage = (e) => (e.data.error ? fail(new Error(e.data.error)) : ok(e.data));
      w.onerror = (e) => { e.preventDefault?.(); fail(new Error('worker')); };
      w.postMessage({ gray, w: width, h: height, ctx });
    }),
    end: () => w.terminate(),
  };
}

/** Reads screenshots in the browser: returns bars, a cut-out picture per bar, and key, time and tempo. */
export async function readPages(files, progress = () => {}) {
  let ctx = {};
  const bars = [];
  const crops = [];
  const failed = [];
  let bg = worker();
  try {
    for (let i = 0; i < files.length; i++) {
      progress((i + 0.15) / files.length, files.length > 1 ? `Reading page ${i + 1} of ${files.length}` : 'Reading the page');
      const img = await createImageBitmap(files[i]).catch(() => null);
      if (!img) {
        if (files.length === 1) throw new Error('This picture could not be opened. Try taking the screenshot again.');
        failed.push(i + 1);
        continue;
      }
      // Limit by width and area: a long scrolled screenshot must not shrink until its staves are unreadable.
      const s = Math.min(1, 2400 / img.width, Math.sqrt(14e6 / (img.width * img.height)));
      const w = Math.round(img.width * s); const h = Math.round(img.height * s);
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const c = cv.getContext('2d', { willReadFrequently: true });
      c.fillStyle = '#fff'; c.fillRect(0, 0, w, h);
      c.drawImage(img, 0, 0, w, h);
      img.close?.();
      const px = c.getImageData(0, 0, w, h).data;
      const gray = new Uint8Array(w * h);
      let sum = 0;
      for (let k = 0; k < gray.length; k++) { gray[k] = (px[k * 4] * 77 + px[k * 4 + 1] * 151 + px[k * 4 + 2] * 28) >> 8; sum += gray[k]; }
      if (sum / gray.length < 100) for (let k = 0; k < gray.length; k++) gray[k] = 255 - gray[k]; // dark mode
      let r = null;
      if (bg) try { r = await bg.read(gray, w, h, ctx); ctx = r.ctx; } catch (e) { if (e.message !== 'worker') throw e; bg.end(); bg = null; }
      if (!r) { await new Promise((ok) => setTimeout(ok, 30)); r = readGray(gray, w, h, ctx); }
      progress((i + 0.9) / files.length, `Found ${bars.length + r.bars.length} bar${bars.length + r.bars.length === 1 ? '' : 's'}`);
      if (!r.bars.length) failed.push(i + 1);
      bars.push(...r.bars);
      for (const b of r.boxes) {
        const o = document.createElement('canvas');
        const bw = b.x1 - b.x0; const bh = b.y1 - b.y0;
        const z = Math.min(2, 260 / bh);
        o.width = Math.max(1, Math.round(bw * z)); o.height = Math.max(1, Math.round(bh * z));
        const oc = o.getContext('2d');
        oc.imageSmoothingQuality = 'high';
        oc.drawImage(cv, b.x0, b.y0, bw, bh, 0, 0, o.width, o.height);
        crops.push(o.toDataURL('image/webp', 0.8));
      }
    }
  } finally { bg?.end(); }
  return { bars, crops, failed, key: ctx.firstKey ?? 0, time: ctx.firstTime || [4, 4], tempo: 100, timeFound: !!ctx.timeFound };
}
