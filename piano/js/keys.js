// On-screen piano: shows which keys to press now, with which finger, and what comes next.
import { spell, letterName } from './theory.js';
const BLACK = new Set([1, 3, 6, 8, 10]);
const isBlack = (m) => BLACK.has(m % 12);

export class KeysView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lo = 48;
    this.hi = 72;
    this.names = 'c';
    this.key = 0;
    this.now = new Map(); // midi -> {hand, finger}
    this.next = new Map();
    this.held = new Set();
    this.wrong = new Set();
    this.right = new Set();
    this.timers = new Map();
  }

  /** Light a key up for a moment: 'right' or 'wrong'. */
  flash(midis, kind, ms = 380) {
    for (const m of midis) {
      clearTimeout(this.timers.get(m));
      this.right.delete(m); this.wrong.delete(m);
      this[kind].add(m);
      this.timers.set(m, setTimeout(() => { this[kind].delete(m); this.draw(); }, ms));
    }
    this.draw();
  }

  fit(notes) {
    let lo = Math.min(...notes.map((n) => n.midi));
    let hi = Math.max(...notes.map((n) => n.midi));
    if (!Number.isFinite(lo)) { lo = 60; hi = 72; }
    while (lo % 12 !== 0 && lo % 12 !== 5) lo--;
    while (hi % 12 !== 11 && hi % 12 !== 4) hi++;
    while (hi - lo < 28) { if (hi < 103) hi += 12; if (hi - lo < 28 && lo > 33) lo -= 12; }
    this.lo = Math.max(21, lo);
    this.hi = Math.min(108, hi);
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.dpr = dpr; this.w = r.width; this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    const whites = [];
    for (let m = this.lo; m <= this.hi; m++) if (!isBlack(m)) whites.push(m);
    this.kw = this.w / whites.length;
    this.rects = new Map();
    whites.forEach((m, i) => this.rects.set(m, { x: i * this.kw, w: this.kw, h: this.h }));
    const bw = this.kw * 0.6;
    for (let m = this.lo; m <= this.hi; m++) {
      if (!isBlack(m)) continue;
      const l = this.rects.get(m - 1);
      if (l) this.rects.set(m, { x: l.x + l.w - bw / 2, w: bw, h: this.h * 0.6, black: true });
    }
    this.sig = null;
    this.draw();
  }

  set(now, next) {
    this.now = now; this.next = next;
    this.draw();
  }

  draw() {
    const s = [...this.now].map(([m, v]) => m + v.hand + v.finger).join() + '|' + [...this.next].map(([m, v]) => m + v.hand + v.finger).join() + '|' + [...this.held].join() + '|' + [...this.wrong].join() + '|' + [...this.right].join() + this.names + this.key;
    if (s === this.sig || !this.rects) return;
    this.sig = s;
    const { ctx, theme: T } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    for (const pass of [false, true]) {
      for (const [m, r] of this.rects) {
        if (!!r.black !== pass) continue;
        const on = this.now.get(m);
        const nx = this.next.get(m);
        const wrong = this.wrong.has(m);
        const right = this.right.has(m);
        ctx.fillStyle = wrong ? T.mark : right ? T.good : on ? T[on.hand] : this.held.has(m) ? T.held : r.black ? T.black : T.white;
        ctx.beginPath();
        ctx.roundRect(r.x + (r.black ? 0 : 0.5), -4, r.w - (r.black ? 0 : 1), r.h + (r.black ? 4 : 3), Math.min(5, r.w * 0.2));
        ctx.fill();
        if (!on && !wrong && !right) { // key edges
          ctx.strokeStyle = T.edge;
          ctx.lineWidth = 1;
          if (!r.black) ctx.stroke();
        }
        const cx = r.x + r.w / 2;
        const size = Math.max(10, Math.min(16, r.w * (r.black ? 0.85 : 0.62)));
        const cy = r.h - size * 0.95;
        const v = on || nx;
        if (v) {
          if (!on && !right && !wrong) {
            ctx.strokeStyle = T[v.hand];
            ctx.lineWidth = 2;
            ctx.fillStyle = r.black ? T.black : T.white;
            ctx.beginPath(); ctx.arc(cx, cy, Math.min(size * 0.72, r.w / 2 - 1), 0, 7);
            ctx.fill(); ctx.stroke();
          }
          ctx.fillStyle = on || right || wrong ? T.on : r.black ? T.blackText : T[v.hand];
          ctx.font = `700 ${size}px Figtree, system-ui`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          if (v.finger) ctx.fillText(v.finger, cx, cy + size * 0.06);
        } else if (!r.black && (this.names === 'all' || (this.names === 'c' && m % 12 === 0))) {
          ctx.fillStyle = T.name;
          ctx.font = `600 ${Math.max(9, Math.min(12, r.w * 0.5))}px Figtree, system-ui`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
          const p = spell(m, 0);
          ctx.fillText(m % 12 === 0 && r.w > 16 ? `C${p.o}` : letterName(p), cx, r.h - 6);
        }
      }
    }
  }

  readTheme() {
    const c = getComputedStyle(document.documentElement);
    const v = (n) => c.getPropertyValue(n).trim();
    this.theme = { white: v('--key-white'), black: v('--key-black'), edge: v('--key-edge'), name: v('--key-name'), held: v('--key-held'), blackText: v('--key-black-text'), R: v('--rh-key'), L: v('--lh-key'), on: v('--on-key'), mark: '#C2185B', good: '#17764A' };
    this.sig = null;
  }
}
