// The playback clock: position, count-in, looping, speed, wait mode and sound scheduling.
import { beatTicks, search } from './model.js';
import { backing } from './harmony.js';

const AHEAD = 0.14;

export class Engine {
  constructor(sound) {
    this.sound = sound;
    this.speed = 1;
    this.hands = { R: true, L: true };
    this.opts = { backing: true, style: 'band', click: false, notes: 'off', countIn: true, loop: false, wait: false };
    this.playing = false;
    this.sec = 0;
    this.on = {}; // finish, loop, state
  }

  load(comp) {
    this.pause();
    this.comp = comp;
    this.range = [0, comp.end];
    this.sec = 0;
    this.build();
  }

  build() {
    const c = this.comp;
    this.queue = {
      notes: c.notes.map((n) => ({ s: c.tickToSec(n.t), d: c.tickToSec(n.t + n.dur) - c.tickToSec(n.t), n })),
      band: backing(c, this.opts.style),
      click: c.bars.flatMap((b) => {
        const bt = beatTicks(b.time);
        return Array.from({ length: Math.max(1, Math.round(b.len / bt)) }, (_, i) => ({ s: c.tickToSec(b.t + i * bt), strong: i === 0 }));
      }),
    };
  }

  setStyle(style) {
    this.opts.style = style;
    if (this.comp) { this.queue.band = backing(this.comp, style); this.point(); }
  }

  setRange(a, b) {
    this.range = [a, b];
    this.seek(a);
  }

  get startSec() { return this.comp.tickToSec(this.range[0]); }
  get endSec() { return this.comp.tickToSec(this.range[1]); }

  /** Song position in seconds as heard right now. */
  pos(latency = 0) {
    if (!this.playing) return this.sec;
    const p = this.aSec + (this.sound.now - latency - this.aCtx) * this.speed;
    return this.hold != null ? Math.min(p, this.hold) : p;
  }
  get tick() { return this.comp ? this.comp.secToTick(this.pos(this.sound.latency)) : 0; }

  /** During the count-in: { n: beat number, of }. Otherwise null. */
  get count() {
    if (!this.playing || !this.cin) return null;
    const p = this.pos(this.sound.latency);
    if (p >= this.cin.to) return null;
    const i = Math.floor((p - this.cin.from) / this.cin.beat + 1e-6);
    return { n: Math.max(0, i) + 1, of: this.cin.beats };
  }

  async play() {
    if (this.playing || !this.comp) return;
    const token = (this.token = {});
    await this.sound.unlock();
    if (this.token !== token || this.playing) return; // paused again while waking up
    if (this.sec >= this.endSec - 0.02 || this.sec < this.startSec - 0.02) this.sec = this.startSec;
    this.start(this.sec);
    this.playing = true;
    this.timer = setInterval(() => this.pump(), 25);
    this.pump();
    this.on.state?.();
  }

  start(from) {
    this.sound.begin();
    const t0 = this.sound.now + 0.08;
    this.cin = null;
    let sec = from;
    if (this.opts.countIn && !this.opts.wait) {
      const c = this.comp;
      const tk = c.secToTick(from);
      const b = c.bars[Math.max(0, c.barAtTick(tk + 1))];
      const bt = beatTicks(b.time);
      let beats = Math.max(1, Math.round(b.full / bt));
      if (beats < 3) beats *= 2;
      const beat = bt * b.spt;
      sec = from - beats * beat;
      this.cin = { from: sec, to: from, beat, beats };
      for (let i = 0; i < beats; i++) this.sound.click(t0 + (i * beat) / this.speed, i === 0);
    }
    this.aSec = sec;
    this.aCtx = t0;
    this.from = from;
    this.point(from);
    this.hold = null;
    if (this.opts.wait) this.arm(from);
  }

  /** Move each queue to the first event that has not been scheduled yet. */
  point(at = this.playing ? Math.max(this.from ?? 0, this.pos() + AHEAD * this.speed) : this.sec) {
    if (!this.queue) return;
    this.ptr = {};
    for (const k of Object.keys(this.queue)) this.ptr[k] = search(this.queue[k], (e) => e.s < at - 1e-4) + 1;
  }

  pump() {
    if (!this.playing) return;
    const here = this.pos();
    if (this.hold == null && here >= this.endSec) { this.finish(); return; }
    if (this.opts.wait) return;
    const until = Math.min(this.endSec - 1e-3, here + AHEAD * this.speed);
    const when = (s) => Math.max(this.sound.now, this.aCtx + (s - this.aSec) / this.speed);
    const run = (k, fn) => {
      const q = this.queue[k];
      while (this.ptr[k] < q.length && q[this.ptr[k]].s < until) fn(q[this.ptr[k]++]);
    };
    run('band', (e) => { if (this.opts.backing) this.sound.band(when(e.s), e.d ? { ...e, d: Math.min(e.d, this.endSec - e.s) } : e, this.speed); });
    run('click', (e) => { if (this.opts.click) this.sound.click(when(e.s), e.strong); });
    run('notes', (e) => {
      if (!this.hears(e.n.hand)) return;
      this.sound.note(when(e.s) + (e.n.arp ? e.n.ni * 0.045 : 0), e.n.midi, e.d / this.speed);
    });
  }

  hears(hand) {
    return this.opts.notes === 'all' || (this.opts.notes === 'other' && !this.hands[hand]);
  }

  finish() {
    this.hold = null;
    if (this.opts.loop) {
      this.sec = this.startSec;
      this.on.loop?.();
      if (!this.playing) return;
      this.start(this.startSec);
      return;
    }
    this.pause();
    this.sec = this.startSec;
    this.on.finish?.();
  }

  pause() {
    this.token = null;
    if (!this.playing) return;
    const p = this.pos();
    clearInterval(this.timer);
    this.playing = false;
    this.sec = Math.max(this.startSec, Math.min(this.endSec, p));
    this.from = null;
    this.cin = null;
    this.hold = null;
    this.sound.stop();
    this.on.state?.();
  }

  toggle() { if (this.playing) this.pause(); else return this.play(); }

  seek(tick) {
    const was = this.playing;
    if (was) this.pause();
    this.sec = this.comp.tickToSec(Math.max(this.range[0], Math.min(this.range[1], tick)));
    this.from = null;
  }

  setSpeed(v) {
    if (this.playing) {
      const p = this.pos();
      this.aSec = p;
      this.aCtx = this.sound.now;
      this.speed = v;
    } else this.speed = v;
  }

  /** Jump to the next or previous thing to play, for going note by note. */
  step(dir) {
    if (this.playing) this.pause();
    const c = this.comp;
    const here = c.secToTick(this.sec);
    const list = c.onsets.filter((o) => o.t >= this.range[0] && o.t < this.range[1] && o.notes.some((n) => this.hands[n.hand]));
    const o = dir > 0 ? list.find((x) => x.t > here + 1) : [...list].reverse().find((x) => x.t < here - 1);
    if (!o) return null;
    this.sec = c.tickToSec(o.t);
    return o;
  }

  // --- Wait mode (needs a connected piano) ---
  arm(fromSec) {
    const c = this.comp;
    const tk = c.secToTick(fromSec);
    this.targets = c.onsets.filter((o) => o.t >= tk - 1 && o.t < this.range[1])
      .map((o) => ({ s: c.tickToSec(o.t), need: new Set(o.notes.filter((n) => this.hands[n.hand]).map((n) => n.midi)), bar: o.notes[0].bar }))
      .filter((o) => o.need.size);
    this.hold = this.targets.length ? this.targets[0].s : null;
  }

  press(midi) {
    if (!this.opts.wait || !this.playing) return null;
    const t = this.targets[0];
    if (!t) return null;
    if (!t.need.has(midi)) return { ok: false, bar: t.bar };
    if (t.s - this.pos() > 0.35) return null; // too early to count
    t.need.delete(midi);
    if (!t.need.size) {
      const p = this.pos();
      this.targets.shift();
      this.aSec = Math.max(p, 0);
      this.aCtx = this.sound.now;
      this.hold = this.targets.length ? this.targets[0].s : null;
    }
    return { ok: true, bar: t.bar };
  }
}
