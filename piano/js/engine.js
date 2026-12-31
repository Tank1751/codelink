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
        return Array.from({ length: Math.max(1, Math.round(b.len / bt)) }, (_, i) => ({ s: c.tickToSec(b.t + i * bt), strong: i === 0 && !b.bar.pickup }));
      }),
    };
  }

  setStyle(style) {
    this.opts.style = style;
    if (this.comp) { this.queue.band = backing(this.comp, style); this.restartBand(); }
  }

  setRange(a, b) {
    this.range = [a, b];
    this.seek(a);
  }

  get startSec() { return this.comp.tickToSec(this.range[0]); }
  get endSec() { return this.comp.tickToSec(this.range[1]); }

  /**
   * Time runs in rounds. A round starts at audio time `at` and song second `sec`, which lies
   * before `from` while counting in. The next round is lined up before this one ends, so that
   * looping never adds a gap.
   */
  roundAt(t) { return this.next && t >= this.next.at ? this.next : this.cur; }

  /** Song position in seconds as heard right now. */
  pos(latency = 0) {
    if (!this.playing) return this.sec;
    const t = this.sound.now - latency;
    const r = this.roundAt(t);
    const p = r.sec + (t - r.at) * r.speed;
    return this.hold != null ? Math.min(p, this.hold) : p;
  }
  get tick() { return this.comp ? this.comp.secToTick(this.pos(this.sound.latency)) : 0; }

  /** During the count-in: { n: beat number, of }. Otherwise null. */
  get count() {
    if (!this.playing) return null;
    const { cin } = this.roundAt(this.sound.now - this.sound.latency);
    if (!cin) return null;
    const p = this.pos(this.sound.latency);
    if (p >= cin.to) return null;
    const i = Math.floor((p - cin.from) / cin.beat + 1e-6);
    return { n: (Math.max(0, i) % cin.per) + 1, of: cin.per };
  }

  /** at: the audio time at which the music here was already begun, by the player's first note. */
  async play({ at = null } = {}) {
    if (this.playing || !this.comp) return;
    const token = (this.token = {});
    const ok = await this.sound.unlock();
    if (this.token !== token || this.playing) return; // paused again while waking up
    if (ok === false) { this.token = null; this.on.blocked?.(); return; }
    if (this.sec >= this.endSec - 0.02 || this.sec < this.startSec - 0.02) this.sec = this.startSec;
    if (at == null && this.opts.countIn && !this.opts.wait) { // the count leads to a beat, not to the middle of one
      const c = this.comp;
      const tk = c.secToTick(this.sec);
      const b = c.bars[Math.max(0, c.barAtTick(tk + 1))];
      const bt = beatTicks(b.time);
      this.sec = Math.max(this.startSec, c.tickToSec(b.t + Math.floor((tk - b.t + 1) / bt) * bt));
    }
    this.sound.begin();
    this.sound.mute('backing', !this.opts.backing);
    if (at == null) this.cur = this.round(this.sec, this.sound.now + 0.08);
    else {
      this.cur = this.round(this.sec, at, false);
      this.point(this.cur, this.sec + Math.max(0, this.sound.now + 0.02 - at) * this.speed);
    }
    this.next = null;
    this.hold = null;
    if (this.opts.wait) this.arm(this.sec);
    this.playing = true;
    this.timer = setInterval(() => this.pump(), 25);
    this.pump();
    this.on.state?.();
  }

  /** Set up a round that starts sounding at audio time `at`. */
  round(from, at, count = this.opts.countIn && !this.opts.wait) {
    const r = { from, at, sec: from, speed: this.speed, cin: null, queue: { ...this.queue, count: [] }, ptr: {} };
    if (count) {
      const c = this.comp;
      const tk = c.secToTick(from);
      const b = c.bars[Math.max(0, c.barAtTick(tk + 1))];
      const bt = beatTicks(b.time);
      const per = Math.max(1, Math.round(b.full / bt));
      // One bar of clicks, then on to the beat where the music comes in (a short first bar comes in late).
      const into = Math.max(0, Math.round((tk - b.t + (b.bar.pickup ? b.full - b.len : 0)) / bt) % per);
      const beats = (per < 3 ? per * 2 : per) + into;
      const beat = bt * b.spt;
      r.sec = from - beats * beat;
      r.cin = { from: r.sec, to: from, beat, beats, per };
      r.queue.count = Array.from({ length: beats }, (_, i) => ({ s: r.sec + i * beat, strong: i % per === 0 }));
    }
    this.point(r, from);
    return r;
  }

  /** Aim every queue at the first event not yet due. What already sounds at that point starts there again. */
  point(r, at, only) {
    for (const k of Object.keys(r.queue)) {
      if (only && k !== only) continue;
      if (k === 'count') { r.ptr[k] = 0; continue; }
      const q = r.queue[k];
      const i = search(q, (e) => e.s < at - 1e-4) + 1;
      const held = q.slice(0, i).filter((e) => e.d && e.s + e.d > at + 0.12).map((e) => ({ ...e, s: at, d: e.s + e.d - at }));
      r.queue[k] = held.length ? [...held, ...q.slice(i)] : q;
      r.ptr[k] = held.length ? 0 : i;
    }
  }

  pump() {
    if (!this.playing) return;
    const now = this.sound.now;
    if (this.next && now - this.sound.latency >= this.next.at) { this.cur = this.next; this.next = null; this.on.loop?.(); }
    const r = this.cur;
    const here = this.pos();
    if (!this.next && this.hold == null) {
      const endAt = r.at + (this.endSec - r.sec) / r.speed;
      if (this.opts.loop && endAt - now < AHEAD) {
        const v = this.on.speed?.();
        if (v) this.speed = v;
        this.next = this.round(this.startSec, Math.max(now, endAt));
        if (this.opts.wait) this.again(this.next);
      } else if (!this.opts.loop && here >= this.endSec) { this.finish(); return; }
    }
    if (this.opts.wait) return;
    this.schedule(r);
    if (this.next) this.schedule(this.next);
  }

  schedule(r) {
    const now = this.sound.now;
    const until = Math.min(this.endSec - 1e-3, r.sec + (now + AHEAD - r.at) * r.speed);
    const when = (s) => Math.max(now, r.at + (s - r.sec) / r.speed);
    const run = (k, fn) => {
      const q = r.queue[k];
      while (r.ptr[k] < q.length && q[r.ptr[k]].s < until) fn(q[r.ptr[k]++]);
    };
    const cap = (e) => Math.min(e.d, this.endSec - e.s);
    run('count', (e) => this.sound.click(when(e.s), e.strong));
    run('band', (e) => this.sound.band(when(e.s), e.d ? { ...e, d: cap(e) } : e, r.speed));
    run('click', (e) => { if (this.opts.click) this.sound.click(when(e.s), e.strong); });
    run('notes', (e) => {
      if (!this.hears(e.n.hand)) return;
      this.sound.note(when(e.s) + (e.n.arp ? e.n.ni * 0.045 : 0), e.n.midi, cap(e) / r.speed);
    });
  }

  /** Start the backing afresh from here, for a new style or speed. */
  restartBand() {
    if (!this.playing || this.opts.wait) return;
    this.sound.cutBacking();
    this.sound.mute('backing', !this.opts.backing);
    for (const r of [this.cur, this.next]) if (r) { r.queue.band = this.queue.band; this.point(r, Math.max(r.from, r === this.cur ? this.pos() : r.from), 'band'); }
  }

  setBacking(on) {
    this.opts.backing = on;
    if (this.playing) this.sound.mute('backing', !on);
  }

  hears(hand) {
    return this.opts.notes === 'all' || (this.opts.notes === 'other' && !this.hands[hand]);
  }

  finish() {
    this.pause(true);
    this.sec = this.startSec;
    this.on.finish?.();
  }

  /** gently: let the last notes ring out. */
  pause(gently = false) {
    this.token = null;
    if (!this.playing) return;
    const p = Math.max(this.pos(), this.roundAt(this.sound.now).from); // pausing in the count-in stays put
    clearInterval(this.timer);
    clearTimeout(this.bandT);
    this.playing = false;
    this.sec = Math.max(this.startSec, Math.min(this.endSec, p));
    this.cur = this.next = null;
    this.hold = null;
    this.sound.stop(gently ? 0.5 : 0.05);
    this.on.state?.();
  }

  toggle() { if (this.playing) this.pause(); else return this.play(); }

  seek(tick) {
    const was = this.playing;
    if (was) this.pause();
    this.sec = this.comp.tickToSec(Math.max(this.range[0], Math.min(this.range[1], tick)));
  }

  setSpeed(v) {
    if (v === this.speed) return;
    if (this.playing) {
      const now = this.sound.now;
      const r = this.next || this.cur; // the last instants of a round run out at the old speed
      if (now >= r.at) { r.sec += (now - r.at) * r.speed; r.at = now; }
      r.speed = v;
      clearTimeout(this.bandT);
      this.bandT = setTimeout(() => this.restartBand(), 200);
    }
    this.speed = v;
  }

  setHands(h) {
    this.hands = h;
    if (this.playing && this.opts.wait) this.arm(this.pos());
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

  // --- Wait mode (a connected piano, or the microphone) ---
  arm(fromSec) {
    this.targets = this.targetsFrom(fromSec);
    this.first = this.targetsFrom(this.startSec)[0];
    this.hold = this.targets.length ? this.targets[0].s : null;
    this.fresh = true; // finding the first note takes everyone a moment
  }

  targetsFrom(fromSec, held = false) {
    const c = this.comp;
    const tk = c.secToTick(fromSec);
    const at = new Map();
    for (const n of c.notes) {
      if (!this.hands[n.hand] || n.t + n.dur <= tk + 1 || n.t >= this.range[1]) continue;
      if (n.t < tk - 1 && tk > this.range[0] + 1) continue; // only a part's very start asks for notes held over
      const t = Math.max(n.t, tk);
      (at.get(t) || at.set(t, []).get(t)).push(n);
    }
    const make = (t, ns, need) => ({ t, notes: ns, s: c.tickToSec(t), need: new Set(need.map((n) => n.midi)), bar: ns[0].bar });
    // What is only held over from before a part begins need not be struck; `held` gives just that.
    return [...at].sort((a, b) => a[0] - b[0]).map(([t, ns]) => { const now = ns.filter((n) => (n.t < t - 1) === held); return now.length ? make(t, ns, now) : null; }).filter(Boolean);
  }

  /** The next round of a loop, while waiting for each note. */
  again(round) {
    this.cur = round;
    this.next = null;
    this.on.loop?.();
    const heard = this.first; // perhaps already half played
    this.arm(this.startSec);
    if (heard && this.targets.length) this.targets[0] = heard;
  }

  /** What to listen for: after a loop's last note already its first one, so nobody has to sit out a long final note. */
  get aim() {
    if (!this.playing || !this.opts.wait) return null;
    return this.targets[0] || (this.opts.loop && this.first) || null;
  }

  /** The expected notes were played (or skipped): the music goes on from here, early or late. */
  accept(skipped = false, at = null) {
    if (!this.aim) return null;
    const now = Math.min(this.sound.now, at ?? Infinity);
    if (!this.targets.length) this.again(this.round(this.startSec, now));
    const t = this.targets[0];
    if (!t) return null;
    const late = Math.max(0, now - (this.cur.at + (t.s - this.cur.sec) / this.cur.speed));
    this.targets.shift();
    this.cur.sec = t.s;
    this.cur.at = now;
    this.hold = this.targets.length ? this.targets[0].s : null;
    t.late = this.fresh ? 0 : late;
    if (!this.fresh) this.on.target?.(t, late, skipped);
    this.fresh = false;
    return t;
  }
}
