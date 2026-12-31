// Ordinary sheet music: the chosen bars in lines, one below the other, and nothing moves.
import { compile } from './model.js';
import { PPQ } from './theory.js';
import { layoutSong, idealBeatWidth, clefKeyLayout, G } from './layout.js';
import { ScoreView, readTheme, repeatLine } from './score.js';
import { el } from './ui.js';

const MUSIC = 'Leland';
const UI = 'Figtree, system-ui, sans-serif';

/** Divide bars into lines: as few as fit, and all about equally full. */
export function breakLines(widths, room) {
  const n = widths.length;
  const best = [0];
  const cut = [0];
  for (let i = 1; i <= n; i++) {
    best[i] = Infinity;
    for (let j = i - 1, w = 0; j >= 0; j--) {
      w += widths[j];
      if (w > room && j < i - 1) break;
      const cost = best[j] + 1 + (Math.max(0, room - w) / room) ** 2;
      if (cost < best[i]) { best[i] = cost; cut[i] = j; }
    }
  }
  const out = [];
  for (let i = n; i > 0; i = cut[i]) out.unshift([cut[i], i - 1]);
  return out;
}

/** weak and shaky: sets of bars to tint; reps: see repeats.js; size: 1 is what fits best. */
export function drawPage(box, song, bars, { size = 1, zoom = 1, fingers = true, reps = [], weak = new Set(), shaky = new Set() } = {}) {
  const W = box.clientWidth;
  const H = box.clientHeight;
  if (!W || !H) return;
  const comp = compile(song, bars, true);
  const T = readTheme();
  const base = Math.max(4.4, idealBeatWidth(comp) * 0.8) * zoom;
  const memo = new Map();
  const layAt = (bw) => { const k = bw.toFixed(3); return memo.get(k) || memo.set(k, layoutSong(comp, { beatWidth: bw, fingers })).get(k); };
  const head = (b, first) => 4.4 + Math.abs(b.key) * 0.95 + (first ? 2 : 0) + 1.6;
  const plan = (sp) => {
    const room = W / sp - 1.2;
    const lines = breakLines(comp.bars.map((b) => (b.len / PPQ) * base), room - head(comp.bars[0], true));
    let y = 0;
    return lines.map(([a, z], i) => {
      const ticks = comp.bars.slice(a, z + 1).reduce((s, b) => s + b.len, 0);
      const bw = Math.min(base * 1.7, ((room - head(comp.bars[a], i === 0)) * PPQ) / ticks);
      const lay = layAt(bw);
      let lo = -1; let hi = lay.topL + 5;
      for (let k = a; k <= z; k++) for (const it of lay.bars[k].items) if (it.y0 != null) { lo = Math.min(lo, it.y0); hi = Math.max(hi, it.y1); }
      const some = comp.bars.slice(a, z + 1).some((b) => reps.some((r) => r.from <= b.bi && b.bi <= r.to));
      const h = (hi - lo + 2.2 + (some ? 2 : 0.6)) * sp;
      y += h;
      return { a, z, lay, lo, hi, h, first: i === 0, end: y };
    });
  };
  // As large as fits without scrolling, but never too small to read.
  let sp = Math.min(11, W / 34);
  const small = Math.min(sp, 7.5);
  while (sp > small && plan(sp).at(-1).end > H) sp -= 0.25;
  sp = Math.max(4.5, Math.min(W / 24, sp * size));
  const lines = plan(sp);
  const dpr = Math.min(lines.length > 6 ? 2 : 3, devicePixelRatio || 1);
  box.replaceChildren(...lines.map((l) => {
    const c = el('canvas.sys', { style: `height:${Math.ceil(l.h)}px` });
    c.width = Math.round(W * dpr);
    c.height = Math.round(Math.ceil(l.h) * dpr);
    c.dataset.from = comp.bars[l.a].bi;
    c.dataset.to = comp.bars[l.z].bi;
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', `Sheet music, bars ${comp.bars[l.a].no} to ${comp.bars[l.z].no}`);
    line(c, l, { comp, sp, dpr, W, T, head, reps, weak, shaky, last: l === lines[lines.length - 1] });
    return c;
  }));
}

function line(canvas, { a, z, lay, lo, hi, first }, { comp, sp, dpr, W, T, head, reps, weak, shaky, last }) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const v = Object.assign(Object.create(ScoreView.prototype), { ctx, hands: { R: true, L: true }, marks: new Map() });
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = T.paper;
  ctx.fillRect(0, 0, W, canvas.height / dpr);
  const b0 = comp.bars[a];
  const ox = (0.6 + head(b0, first)) * sp - lay.bars[a].x0 * sp;
  const top = (1.9 - lo) * sp;
  const X = (x) => ox + x * sp;
  const Y = (y) => top + y * sp;
  const crisp = (n) => Math.round(n * dpr) / dpr;
  const music = (s) => { ctx.font = `${s * 4 * sp}px ${MUSIC}`; };
  const right = X(lay.bars[z].x1 - 1.15);
  const left = 0.6 * sp;
  const bot = Y(lay.topL + 4);
  for (let k = a; k <= z; k++) {
    const how = weak.has(comp.bars[k].bi) ? 0.17 : shaky.has(comp.bars[k].bi) ? 0.07 : 0;
    if (!how) continue;
    ctx.globalAlpha = how;
    ctx.fillStyle = T.mark;
    ctx.fillRect(X(lay.bars[k].x0 - 1.15), Y(0) - 1.6 * sp, (lay.bars[k].x1 - lay.bars[k].x0) * sp, bot - Y(0) + 3.2 * sp);
    ctx.globalAlpha = 1;
  }
  const lw = Math.max(1 / dpr, 0.11 * sp);
  ctx.fillStyle = T.line;
  for (const off of [0, lay.topL]) for (let i = 0; i < 5; i++) ctx.fillRect(left, crisp(Y(off + i) - lw / 2), right - left, lw);
  // Clefs, sharps or flats, and at the very beginning the time
  ctx.fillStyle = T.ink;
  ctx.globalAlpha = 0.75;
  ctx.fillRect(left, Y(0), Math.max(1, 0.16 * sp), bot - Y(0));
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  music(1);
  for (const [clef, off] of [[b0.clefR, 0], [b0.clefL, lay.topL]]) {
    ctx.fillText(clef === 'G' ? G.gClef : G.fClef, left + 0.6 * sp, Y(off + (clef === 'G' ? 3 : 1)));
    for (const x of clefKeyLayout(b0.key, clef)) ctx.fillText(x.c, left + (3.7 + x.x) * sp, Y(off + x.y));
    if (first) {
      ctx.textAlign = 'center';
      const x = left + (4.9 + Math.abs(b0.key) * 0.95) * sp;
      ctx.fillText(G.time(b0.time[0]), x, Y(off + 1));
      ctx.fillText(G.time(b0.time[1]), x, Y(off + 3));
      ctx.textAlign = 'left';
    }
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(X(lay.bars[a].x0) - 1.3 * sp - (first ? 0 : 1.2 * sp), 0, right + 1.4 * sp - X(lay.bars[a].x0) + 2.5 * sp, 1e5); // slurs that come from the line above begin here
  ctx.clip();
  for (let k = a; k <= Math.min(z + 1, comp.bars.length - 1); k++) {
    for (const i of lay.bars[k].items) if (k <= z || i.k === 'tie') v.item(i, { X, Y, sp, tick: -1, music, live: true, active: false, selected: null, bad: null, T });
  }
  ctx.restore();
  for (let k = a; k <= z; k++) {
    const cb = comp.bars[k];
    const pb = k ? comp.bars[k - 1] : null;
    const bx = X(lay.bars[k].x0 - 1.15);
    ctx.fillStyle = T.ink;
    ctx.globalAlpha = 0.75;
    if (k > a) {
      if (cb.jump) for (const d of [-0.32, 0.32]) ctx.fillRect(bx + d * sp - 0.1 * sp, Y(-0.8), 0.2 * sp, bot - Y(-1.6));
      else v.barline(bx, Y(0), bot, sp, pb.bar, cb.bar, lay, Y);
    } else if (cb.bar.repeatStart) v.barline(bx, Y(0), bot, sp, null, cb.bar, lay, Y);
    ctx.font = `600 ${Math.max(11, 1.25 * sp)}px ${UI}`;
    ctx.globalAlpha = weak.has(cb.bi) ? 1 : 0.6;
    if (weak.has(cb.bi)) ctx.fillStyle = T.mark;
    const words = [cb.no ? String(cb.no) : '', cb.bar.section, k && cb.bar.time ? cb.bar.time.join('/') : '', pb && pb.key !== cb.key && k > a ? (cb.key ? `now ${Math.abs(cb.key)} ${cb.key > 0 ? '\u266F' : '\u266D'}` : 'now no \u266F or \u266D') : '', cb.bar.ending ? `${cb.bar.ending}.` : ''].filter(Boolean);
    ctx.fillText(words.join('  \u00B7  '), k > a ? bx : left, Math.max(11, Y(lo - 0.45)));
    if (pb && k > a) { ctx.globalAlpha = 1; ctx.fillStyle = T.ink; music(0.7); for (const [q, off] of [['clefR', 0], ['clefL', lay.topL]]) if (pb[q] !== cb[q]) ctx.fillText(cb[q] === 'G' ? G.gClef : G.fClef, bx - 2.1 * sp, Y(off + (cb[q] === 'G' ? 3 : 1))); }
  }
  // The end of the line, and of everything
  ctx.fillStyle = T.ink;
  ctx.globalAlpha = 0.75;
  const nx = comp.bars[z + 1];
  if (last) {
    ctx.fillRect(right - 0.95 * sp, Y(0), Math.max(1, 0.16 * sp), bot - Y(0));
    ctx.fillRect(right - 0.5 * sp, Y(0), 0.5 * sp, bot - Y(0));
  } else v.barline(right, Y(0), bot, sp, comp.bars[z].bar, null, lay, Y);
  if (nx?.jump) ctx.fillRect(right - 0.64 * sp, Y(0), 0.2 * sp, bot - Y(0));
  ctx.globalAlpha = 1;
  for (let i = a; i <= z;) {
    const rep = reps.find((r) => r.from <= comp.bars[i].bi && comp.bars[i].bi <= r.to);
    let e = i;
    if (rep) while (e < z && !comp.bars[e + 1].jump && comp.bars[e + 1].bi <= rep.to) e++;
    if (rep) repeatLine(ctx, { x0: X(lay.bars[i].x0 - 0.8), x1: X(lay.bars[e].x1 - 1.5), y: Y(hi + 0.9), text: rep.text, color: rep.hand ? T[rep.hand] : T.ink, paper: T.paper, size: Math.max(11, 1.3 * sp), ends: [comp.bars[i].bi === rep.from, comp.bars[e].bi === rep.to] });
    i = e + 1;
  }
}
