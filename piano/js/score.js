// Draws the moving grand staff on a canvas.
import { layoutSong, idealBeatWidth, clefKeyLayout, G } from './layout.js';
import { search } from './model.js';

const MUSIC = 'Leland';
const UI = 'Figtree, system-ui, sans-serif';

export function readTheme(el = document.documentElement) {
  const c = getComputedStyle(el);
  const v = (n) => c.getPropertyValue(n).trim();
  return { paper: v('--score'), ink: v('--score-ink'), line: v('--score-line'), soft: v('--score-soft'), R: v('--rh'), L: v('--lh'), mark: v('--mark'), good: v('--good'), on: v('--on-hand') };
}

/** A line with little ends below the staff, for bars that were there before. The words stay in view while the line passes. */
export function repeatLine(ctx, { x0, x1, y, text, color, paper, size, min = -1e9, ends = [true, true], alpha = 1 }) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(x0, y - 0.75, x1 - x0, 1.5);
  if (ends[0]) ctx.fillRect(x0, y - 7, 1.5, 7.5);
  if (ends[1]) ctx.fillRect(x1 - 1.5, y - 7, 1.5, 7.5);
  ctx.font = `600 ${size}px ${UI}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let t = text;
  const room = x1 - x0 - 20;
  if (ctx.measureText(t).width > room) t = t.replace('Right hand as in', 'Right:').replace(', left hand as in', ', left:').replace('Left hand as in', 'Left:').replace('Same as', '=');
  const w = ctx.measureText(t).width;
  if (w <= room) {
    const x = Math.max(x0 + 10, Math.min(min, x1 - w - 10));
    ctx.globalAlpha = 1;
    ctx.fillStyle = paper;
    ctx.fillRect(x - 4, y - size * 0.6, w + 8, size * 1.2);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillText(t, x, y + size * 0.05);
  }
  ctx.textBaseline = 'alphabetic';
  ctx.globalAlpha = 1;
}

export class ScoreView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.theme = readTheme();
    this.hands = { R: true, L: true };
    this.range = null;
    this.reps = []; // stretches that were there before, see repeats.js
    this.marks = new Map(); // note -> 'good' or 'mark', from listening
    this.zoom = 1;
    this.fingers = true;
    this.maxSp = 13.5;
  }

  setSong(comp) {
    this.comp = comp;
    this.base = idealBeatWidth(comp);
    this.relayout();
  }

  relayout() {
    if (!this.comp) return;
    this.lay = layoutSong(this.comp, { beatWidth: this.base * this.zoom, fingers: this.fingers });
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.dpr = dpr;
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    if (!this.lay) return;
    const units = this.lay.maxY - this.lay.minY + 1.6 + (this.reps.length ? 1.7 : 0); // room for bar numbers and repeats
    this.sp = Math.max(5, Math.min(this.maxSp, r.height / units));
    this.top = (r.height - units * this.sp) / 2 + (1.4 - this.lay.minY) * this.sp;
    const bar = this.comp.bars[0];
    const keyW = Math.max(...this.comp.bars.map((b) => Math.abs(b.key))) * 0.95;
    this.pin = (0.7 + 2.7 + 0.5 + keyW + (bar ? 1.9 : 0) + 0.7) * this.sp;
    this.x0 = Math.max(this.pin + 3.4 * this.sp, this.w * 0.22);
  }

  get pxPerTick() { return this.lay.spt * this.sp; }
  tickAt(px, tick) { return tick + (px - this.x0) / this.pxPerTick; }

  /** Find the note head nearest to a point; used by the editor. */
  hit(px, py, tick, reach = 26) {
    let best = null;
    let bd = reach;
    const ox = this.x0 - tick * this.pxPerTick;
    for (const b of this.lay.bars) {
      if (ox + b.x1 * this.sp < px - 60 || ox + b.x0 * this.sp > px + 60) continue;
      for (const i of b.items) {
        if (!i.head && !i.rest) continue;
        if (ox + i.x * this.sp < this.pin) continue; // scrolled under the clef
        const dx = ox + (i.x + i.w / 2) * this.sp - px;
        const dy = this.top + i.y * this.sp - py;
        const d = Math.hypot(dx, dy * 1.15);
        if (d < bd) { bd = d; best = i; }
      }
    }
    return best;
  }

  draw(tick, { selected = null, active = true, bad = null, issues = null } = {}) {
    const { ctx, theme: T, sp, lay, dpr } = this;
    if (!lay || !sp) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = T.paper;
    ctx.fillRect(0, 0, this.w, this.h);
    const ox = this.x0 - tick * lay.spt * sp;
    const X = (x) => ox + x * sp;
    const Y = (y) => this.top + y * sp;
    const crisp = (v) => Math.round(v * dpr) / dpr;
    const left = -4 * sp;
    const right = this.w + 4 * sp;
    const bars = lay.bars;
    const music = (s) => { ctx.font = `${s * 4 * sp}px ${MUSIC}`; };

    // Staff lines
    const lw = Math.max(1 / dpr, 0.11 * sp);
    const endX = bars.length ? X(bars[bars.length - 1].x1 - 0.8) : this.w;
    ctx.fillStyle = T.line;
    for (const off of [0, lay.topL]) for (let i = 0; i < 5; i++) ctx.fillRect(0, crisp(Y(off + i) - lw / 2), Math.min(this.w, Math.max(0, endX)), Math.max(lw, 1 / dpr));

    const first = Math.max(0, search(bars, (b) => X(b.x0) < left - 40) - 1);
    this.playhead(T, Y, sp, lay, active); // behind the notes, so it never runs through a finger number
    const inRange = (t) => !this.range || (t >= this.range[0] && t < this.range[1]);

    // Practice range: everything outside is veiled.
    ctx.textBaseline = 'alphabetic';
    for (let bi = first; bi < bars.length; bi++) {
      const b = bars[bi];
      if (X(b.x0) > right) break;
      const cb = this.comp.bars[bi];
      const live = inRange(b.t);
      const bx = X(b.x0 - 1.15);
      const top = Y(0);
      const bot = Y(lay.topL + 4);
      if (issues && issues.has(cb.bi)) {
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = T.mark;
        ctx.fillRect(bx, top - 2 * sp, (b.x1 - b.x0) * sp, bot - top + 4 * sp);
        ctx.globalAlpha = 1;
      }
      // Bar line with number
      const prev = bi ? this.comp.bars[bi - 1].bar : null;
      const cur = cb.bar;
      ctx.fillStyle = T.ink;
      ctx.globalAlpha = live ? 0.75 : 0.3;
      if (cb.jump) { // bars are left out here
        const thin = Math.max(1.5, 0.2 * sp);
        ctx.fillRect(bx - 0.32 * sp - thin / 2, top - 0.8 * sp, thin, bot - top + 1.6 * sp);
        ctx.fillRect(bx + 0.32 * sp - thin / 2, top - 0.8 * sp, thin, bot - top + 1.6 * sp);
      } else if (bi > 0) this.barline(bx, top, bot, sp, prev, cur, lay, Y);
      else if (cur.repeatStart) this.barline(bx, top, bot, sp, null, cur, lay, Y);
      ctx.globalAlpha = live ? 0.55 : 0.25;
      ctx.font = `600 ${Math.max(10, 1.15 * sp)}px ${UI}`;
      ctx.textAlign = 'left';
      const labelY = Math.max(11, Y(lay.minY - 0.35));
      const no = cb.no ? String(cb.no) : '';
      ctx.fillText(no, bx, labelY);
      let lx = bx + ctx.measureText(no).width + 8;
      const extra = [];
      if (cur.time && bi) extra.push(cur.time.join('/'));
      const pb = bi && this.comp.bars[bi - 1];
      if (pb && pb.key !== cb.key) extra.push(cb.key ? `now ${Math.abs(cb.key)} ${cb.key > 0 ? '♯' : '♭'}` : 'now no ♯ or ♭');
      if (pb) for (const [k, hand] of [['clefR', 'right'], ['clefL', 'left']]) if (pb[k] !== cb[k]) extra.push(`${hand} hand: ${cb[k] === 'F' ? 'bass' : 'treble'} clef`);
      if (cur.tempo && bi && this.comp.bars[bi - 1].tempo !== cb.tempo) extra.push(`${cb.tempo} bpm`);
      if (cur.ending) extra.push(`${cur.ending}.`);
      if (cur.section) extra.unshift(cur.section);
      if (extra.length) { ctx.globalAlpha = live ? 0.9 : 0.3; ctx.fillText(extra.join('  ·  '), lx, labelY); }
      // A small clef just before the bar line, as in print.
      if (pb) {
        ctx.fillStyle = T.ink; ctx.globalAlpha = live ? 1 : 0.3; ctx.textAlign = 'left'; music(0.7);
        for (const [k, off] of [['clefR', 0], ['clefL', lay.topL]]) if (pb[k] !== cb[k]) ctx.fillText(cb[k] === 'G' ? G.gClef : G.fClef, bx - 2.1 * sp, Y(off + (cb[k] === 'G' ? 3 : 1)));
      }
      ctx.globalAlpha = 1;

      for (const i of b.items) this.item(i, { X, Y, sp, tick, music, live: i.t != null ? inRange(i.t) : live, active, selected, bad, T });
    }
    // Final bar line
    if (bars.length) {
      const z = bars[bars.length - 1];
      const x = X(z.x1 - 0.8);
      if (x < right) {
        ctx.fillStyle = T.ink;
        ctx.globalAlpha = 0.75;
        ctx.fillRect(x - 0.95 * sp, Y(0), Math.max(1, 0.16 * sp), Y(lay.topL + 4) - Y(0));
        ctx.fillRect(x - 0.5 * sp, Y(0), 0.5 * sp, Y(lay.topL + 4) - Y(0));
        ctx.globalAlpha = 1;
      }
    }
    // Bars that were there before
    if (this.reps.length) {
      const y = Math.min(this.h - 9, Y(lay.maxY + 0.75));
      for (let i = first; i < bars.length && X(bars[i].x0) < right;) {
        const rep = this.reps.find((r) => r.from <= this.comp.bars[i].bi && this.comp.bars[i].bi <= r.to);
        if (!rep) { i++; continue; }
        const goes = (k) => k > 0 && k < bars.length && !this.comp.bars[k].jump && this.comp.bars[k].bi === this.comp.bars[k - 1].bi + 1 && this.comp.bars[k].bi > rep.from && this.comp.bars[k].bi <= rep.to;
        let a = i; while (goes(a)) a--;
        let z = i; while (goes(z + 1)) z++;
        repeatLine(ctx, { x0: X(bars[a].x0 - 0.8), x1: X(bars[z].x1 - 1.5), y, text: rep.text, color: rep.hand ? T[rep.hand] : T.ink, paper: T.paper, size: Math.max(11, 1.2 * sp), min: this.pin + 10,
          ends: [this.comp.bars[a].bi === rep.from, this.comp.bars[z].bi === rep.to], alpha: inRange(bars[i].t) || inRange(bars[z].t) ? 1 : 0.3 });
        i = z + 1;
      }
    }
    this.pinned(tick, { Y, sp, music, T, crisp, lw });
  }

  barline(x, top, bot, sp, prev, cur, lay, Y) {
    const { ctx } = this;
    const thin = Math.max(1, 0.16 * sp);
    const h = bot - top;
    const dots = (dx) => {
      for (const off of [0, lay.topL]) for (const y of [1.5, 2.5]) {
        ctx.beginPath(); ctx.arc(dx, Y(off + y), 0.22 * sp, 0, 7); ctx.fill();
      }
    };
    const end = prev && prev.repeatEnd;
    const start = cur && cur.repeatStart;
    if (end || start) {
      ctx.fillRect(x - 0.22 * sp, top, 0.45 * sp, h);
      if (end) { ctx.fillRect(x - 0.62 * sp, top, thin, h); dots(x - 1.0 * sp); }
      if (start) { ctx.fillRect(x + 0.45 * sp, top, thin, h); dots(x + 0.95 * sp); }
    } else {
      ctx.fillRect(x - thin / 2, top, thin, h);
      if (prev && prev.double) ctx.fillRect(x - thin / 2 - 0.5 * sp, top, thin, h);
    }
  }

  item(i, o) {
    const { ctx } = this;
    const { X, Y, sp, tick, music, T } = o;
    const h = i.h;
    const off = h ? !this.hands[h] : false;
    let alpha = 1;
    let color = T.ink;
    const isOn = o.active && i.t <= tick + 0.5 && tick < i.e - 1 && o.live && !off;
    const past = o.active && !isOn && i.e <= tick + 1;
    if (!o.live) alpha = 0.22;
    else if (off) alpha = 0.2;
    else if (past) alpha = 0.34;
    if (isOn && h && !i.rest && (i.head || i.hh || i.nk || i.ledger)) color = T[h];
    const how = i.nk && !i.rest && this.marks.get(i.nk);
    if (how && o.live) { color = T[how]; alpha = 1; }
    const sel = o.selected && i.nk === o.selected;
    if (sel) { color = T.mark; alpha = 1; }
    if (o.bad && i.nk && o.bad.has(i.nk)) { color = T.mark; alpha = 1; }
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    switch (i.k) {
      case 'g':
        if (i.head && isOn) {
          ctx.globalAlpha = 0.18;
          ctx.beginPath(); ctx.arc(X(i.x + i.w / 2), Y(i.y), 1.15 * sp, 0, 7); ctx.fill();
          ctx.globalAlpha = alpha;
        }
        music(1);
        ctx.textAlign = 'left';
        ctx.fillText(i.c, X(i.x), Y(i.y));
        break;
      case 'l': {
        const t = Math.max(1, 0.15 * sp);
        ctx.fillRect(X(i.x0), Y(i.y) - t / 2, (i.x1 - i.x0) * sp, t);
        break;
      }
      case 'stem': {
        const t = Math.max(1, 0.12 * sp);
        ctx.fillRect(X(i.x) - t / 2, Y(Math.min(i.y0s, i.y1s)), t, Math.abs(i.y1s - i.y0s) * sp);
        break;
      }
      case 'beam': {
        const d = (i.up ? 1 : -1) * 0.5 * sp;
        ctx.beginPath();
        ctx.moveTo(X(i.x0), Y(i.y0b)); ctx.lineTo(X(i.x1), Y(i.y1b));
        ctx.lineTo(X(i.x1), Y(i.y1b) + d); ctx.lineTo(X(i.x0), Y(i.y0b) + d);
        ctx.fill();
        break;
      }
      case 'tie': {
        const x0 = X(i.x0); const x1 = X(i.x1); const y = Y(i.y);
        const bow = i.dir * Math.min(1.8, 1.05 + (i.x1 - i.x0) * 0.06) * sp;
        ctx.beginPath(); ctx.moveTo(x0, y);
        ctx.quadraticCurveTo((x0 + x1) / 2, y + bow, x1, y);
        ctx.quadraticCurveTo((x0 + x1) / 2, y + bow - i.dir * 0.42 * sp, x0, y);
        ctx.fill();
        break;
      }
      case 'arp': {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.2, 0.17 * sp);
        ctx.beginPath();
        const x = X(i.x - 0.35);
        for (let y = i.y0; y <= i.y1; y += 0.12) {
          const px = x + Math.sin((y - i.y0) * Math.PI * 2) * 0.2 * sp;
          if (y === i.y0) ctx.moveTo(px, Y(y)); else ctx.lineTo(px, Y(y));
        }
        ctx.stroke();
        break;
      }
      case 'tup': {
        music(0.95);
        ctx.textAlign = 'center';
        ctx.fillText(i.c, X(i.x), Y(i.y));
        if (i.bracket) {
          const [a, b, d] = i.bracket;
          const y = Y(i.y - 0.55);
          ctx.lineWidth = Math.max(1, 0.12 * sp);
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.moveTo(X(a), y + d * 0.6 * sp); ctx.lineTo(X(a), y); ctx.lineTo(X(i.x) - 0.9 * sp, y);
          ctx.moveTo(X(i.x) + 0.9 * sp, y); ctx.lineTo(X(b), y); ctx.lineTo(X(b), y + d * 0.6 * sp);
          ctx.stroke();
        }
        break;
      }
      case 'f': {
        const size = Math.max(11, 1.72 * sp);
        const x = X(i.x); const y = Y(i.y);
        if (isOn || sel || (how && o.live)) {
          ctx.beginPath(); ctx.arc(x, y, size * 0.5, 0, 7); ctx.fill();
          ctx.fillStyle = T.on;
        } else ctx.fillStyle = T[h];
        ctx.font = `700 ${size}px ${UI}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(i.s, x, y + size * 0.05);
        ctx.textBaseline = 'alphabetic';
        break;
      }
      default:
    }
    ctx.globalAlpha = 1;
  }

  pinned(tick, { Y, sp, music, T, crisp, lw }) {
    const { ctx, lay } = this;
    const b = this.comp.bars[Math.max(0, this.comp.barAtTick(tick + 1))];
    if (!b) return;
    const g = ctx.createLinearGradient(this.pin - 1.2 * sp, 0, this.pin + 0.8 * sp, 0);
    g.addColorStop(0, T.paper);
    g.addColorStop(1, T.paper.startsWith('#') ? `${T.paper}00` : 'transparent');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.pin + 0.8 * sp, this.h);
    ctx.fillStyle = T.line;
    for (const off of [0, lay.topL]) for (let i = 0; i < 5; i++) ctx.fillRect(0, crisp(Y(off + i) - lw / 2), this.pin + 0.8 * sp, Math.max(lw, 1 / this.dpr));
    ctx.fillStyle = T.ink;
    ctx.textAlign = 'left';
    music(1);
    for (const [clef, off] of [[b.clefR, 0], [b.clefL, lay.topL]]) {
      ctx.fillText(clef === 'G' ? G.gClef : G.fClef, 0.7 * sp, Y(off + (clef === 'G' ? 3 : 1)));
      let x = 3.9;
      for (const a of clefKeyLayout(b.key, clef)) ctx.fillText(a.c, (x + a.x) * sp, Y(off + a.y));
      x += Math.abs(b.key) * 0.95;
      ctx.textAlign = 'center';
      ctx.fillText(G.time(b.time[0]), (x + 0.9) * sp, Y(off + 1));
      ctx.fillText(G.time(b.time[1]), (x + 0.9) * sp, Y(off + 3));
      ctx.textAlign = 'left';
    }
  }

  playhead(T, Y, sp, lay, line) {
    const { ctx } = this;
    const y0 = Math.max(0, Y(lay.minY + 0.2));
    const y1 = Math.min(this.h, Y(lay.maxY - 0.2));
    ctx.fillStyle = T.ink;
    ctx.globalAlpha = 0.07;
    ctx.fillRect(this.x0 - 0.95 * sp, y0, 1.9 * sp, y1 - y0);
    ctx.globalAlpha = 0.85;
    if (line) ctx.fillRect(this.x0 - 0.75, y0, 1.5, y1 - y0);
    ctx.globalAlpha = 1;
  }
}
