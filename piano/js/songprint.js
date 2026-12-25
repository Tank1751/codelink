// The "songprint": a tiny picture of the whole song that fills with colour as parts are learned.
import { barInfo, evTicks } from './model.js';
import { midiOf } from './theory.js';
import { chunkState, stepsFor } from './practice.js';

export function drawPrint(canvas, song, chunks, { focus = null, head = null, grow = null } = {}) {
  const r = canvas.getBoundingClientRect();
  if (!r.width) return;
  const dpr = Math.min(3, devicePixelRatio || 1);
  canvas.width = r.width * dpr; canvas.height = r.height * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const v = (n) => css.getPropertyValue(n).trim();
  const col = { R: v('--rh'), L: v('--lh'), off: v('--print'), ink: v('--ink') };
  const info = barInfo(song);
  const total = info.reduce((s, b) => s + b.len, 0) || 1;
  const notes = [];
  let at = 0;
  const partOf = new Map();
  for (const c of chunks || []) {
    const st = chunkState(song.id, c, stepsFor(c, chunks[c.n - 2]).length);
    for (let i = c.from; i <= c.to; i++) partOf.set(i, grow && grow.id === c.id ? st.part * grow.k : st.part);
  }
  song.bars.forEach((b, i) => {
    for (const h of ['R', 'L']) for (const vo of b[h] || []) {
      let t = at;
      for (const e of vo) { const d = evTicks(e); for (const p of e.n) notes.push({ t, d, m: midiOf(p), h, i }); t += d; }
    }
    at += info[i].len;
  });
  if (!notes.length) return;
  const lo = Math.min(...notes.map((n) => n.m));
  const hi = Math.max(...notes.map((n) => n.m));
  const W = r.width; const H = r.height;
  const nh = Math.max(2, Math.min(4, H / (hi - lo + 4) * 1.6));
  for (const n of notes) {
    const part = partOf.get(n.i) || 0;
    const dim = focus && (n.i < focus.from || n.i > focus.to);
    const y = nh + ((hi - n.m) / Math.max(12, hi - lo)) * (H - nh * 2);
    const x = (n.t / total) * W;
    const w = Math.max(1.2, (n.d / total) * W - 0.6);
    ctx.globalAlpha = dim ? 0.35 : 1;
    ctx.fillStyle = col.off;
    ctx.fillRect(x, y - nh / 2, w, nh);
    if (part > 0) { ctx.globalAlpha = (0.25 + part * 0.75) * (dim ? 0.35 : 1); ctx.fillStyle = col[n.h]; ctx.fillRect(x, y - nh / 2, w, nh); }
  }
  ctx.globalAlpha = 1;
  if (head != null) { ctx.fillStyle = col.ink; ctx.fillRect(head * W - 1, 0, 2, H); }
}
