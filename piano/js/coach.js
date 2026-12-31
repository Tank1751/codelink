// Follows the player, by microphone or by cable: starts the music with the first right note, waits for the
// next one or checks each note against the beat, and reads the two highest keys as speed buttons.
import { midi } from './midi.js';
import { mic, audible } from './mic.js';

const EXTRA = 0.3; // skipping notes takes a clearer sound
const LAG = 0.12; // the listener is this much behind the key
const TOP = { 49: 84, 61: 96, 76: 103, 88: 108 };
/** The highest key and the white key below it, for a keyboard with this many keys. */
export const speedKeys = (size) => { const t = TOP[size] || 96; return t === 103 ? [103, 101] : [t, t - 1]; };

export class Coach {
  /**
   * on: ok(target) and bad(target): how an expected note went; wrong(midi): a key that is not expected;
   * key(target, hard): for the statistics; round({ n, ok, bad, hard, part }), part: it was not a whole one; speed(+1 or -1); begin(); go(): the
   * highest key while a sheet is open; busy(): is one open?
   */
  constructor(eng, sound, on) {
    Object.assign(this, { eng, sound, on, mode: 'off', passive: false, keys: [], aim: null, slips: 0, round: null, tally: null, usual: 1.5, alts: [], held: null, retry: null, okAt: 0, missed: 0, ahead: null, left0: null, through: false });
  }

  /** 'off', 'wait' (stops at each note) or 'keep' (the music goes on). passive: only checks, starts nothing. */
  set(mode, passive = false) { this.mode = mode; this.passive = passive; this.eng.opts.wait = mode === 'wait'; this.reset(); }
  get ears() { return midi.name ? 'cable' : mic.on ? 'mic' : ''; }
  get listening() { return this.mode !== 'off' && !!this.ears; }
  reset() { this.alts = []; this.ahead = this.left0 = null; this.held = this.retry = null; this.sig = ''; this.aim = this.before = null; this.list = []; this.round = null; this.slips = 0; this.tally = null; }

  look(t, since = null) {
    this.aim = t;
    this.ahead = null;
    this.slips = 0;
    this.left = new Set(t ? t.need : []);
    if (mic.on) mic.ear.expect(t ? audible(t.need) : [], since);
  }

  /** Every 25 ms. */
  tick() {
    if (!this.listening) return;
    const byEar = this.ears === 'mic';
    if (byEar) {
      mic.take();
      const k = mic.pressed();
      if (k) this.press(k);
    }
    if (this.on.busy()) { this.aim = null; return; }
    if (!this.eng.playing) this.ready(); else this.sig = '';
    if (!this.eng.playing) { /* waiting for the first note */ } else if (this.mode === 'wait') this.follow();
    else this.check();
    if (this.held && !this.eng.playing && this.sound.now >= this.held.until) { const h = this.held; this.start(h.t, h.at); return; }
    if (byEar && this.aim) {
      const { ear } = mic;
      if (!this.eng.playing) {
        for (const a of this.alts) if (!a.later && a.ear?.go()) { ear.heardAt = this.last = a.ear.struck; this.found(a.t, a.ear.struck - LAG); return; }
      } else if (this.retry?.ear?.go()) { const at = this.retry.ear.struck; ear.heardAt = this.last = at; this.again(at - LAG); return; }
      if (ear.go()) { ear.heardAt = Math.max(ear.heardAt || 0, ear.struck); this.last = ear.struck; this.hit(ear.struck - LAG); return; }
      if (!this.eng.playing) for (const a of this.alts) if (a.later && a.ear?.go()) { ear.heardAt = this.last = a.ear.struck; this.found(a.t, a.ear.struck - LAG); return; }
      if (this.ahead) for (const a of this.ahead) if (a.ear?.go() && this.soon(a, a.ear.struck - LAG)) { ear.heardAt = this.last = a.ear.struck; this.jump(a.t, a.ear.struck - LAG); return; }
      const o = ear.other();
      if (o && o.t > (this.last || 0) + 0.2 && !this.near(o.midi, o.t - LAG)) this.slip(o.midi, o.t - LAG);
    }
  }

  /** Is this one of the notes around here? A bit early or late is not wrong. */
  near(m, at) {
    const i = this.j || 0;
    const around = this.eng.playing && this.mode === 'keep' ? [this.list[i - 1], this.list[i + 1]].filter((t) => t && Math.abs(at - this.due(t)) < 0.35) : [this.before];
    return [this.aim, ...around, ...(this.left0 || [])].some((t) => t && t.notes.some((n) => n.midi === m));
  }

  /** A key on a connected piano, or one of the switches heard by microphone. */
  press(m) {
    const i = this.keys.indexOf(m);
    if (i >= 0 && !this.aim?.need.has(m)) { if (this.on.busy()) { if (!i) this.on.go(); } else this.on.speed(i ? -1 : 1); return; }
    if (!this.aim || this.on.busy() || this.starting) return;
    if (!this.eng.playing) {
      const all = [{ t: this.aim, left: this.left }, ...this.alts].filter((a) => a.left.delete(m) && !a.left.size).sort((a, b) => b.t.need.size - a.t.need.size);
      if (all.length) this.found(all[0].t, this.sound.now);
      return;
    }
    if (this.retry?.left.delete(m)) { if (!this.retry.left.size) { this.again(this.sound.now); return; } }
    if (this.eng.playing && this.mode === 'keep' && (!this.round || this.round !== this.eng.cur && this.round !== this.eng.next)) this.check(); // the music has only just begun
    if (!this.aim) return;
    if (this.through && !this.left.has(m)) {
      const { now } = this.sound;
      const a = this.ahead?.find((x) => x.t.need.has(m) && this.soon(x, now));
      if (a) {
        if (now - a.at > 0.4) { a.left = new Set(a.t.need); a.at = now; }
        a.left.delete(m);
        if (!a.left.size) this.jump(a.t, now);
        return;
      }
    }
    if (this.through && this.left0?.some((t) => t.need.has(m)) && !this.aim.need.has(m)) return; // put right after all
    if (this.left.delete(m)) { if (!this.left.size) this.hit(this.sound.now); } else if (!this.aim.notes.some((n) => n.midi === m)) this.slip(m, this.sound.now);
  }

  // Not playing yet: the first right notes start the music.
  ready() {
    const { eng } = this;
    this.round = this.tally = null;
    this.retry = null;
    if (this.passive) { this.aim = null; this.alts = []; return; }
    const at = eng.sec >= eng.endSec - 0.02 || eng.sec < eng.startSec - 0.02 ? eng.startSec : eng.sec;
    const sig = `${at.toFixed(3)}|${eng.hands.R}${eng.hands.L}|${eng.range}`;
    if (this.aim && this.sig === sig) return;
    this.sig = sig;
    // People stop in the middle and begin again from the top, or from the start of the bar: all of that starts it.
    const top = eng.targetsFrom(eng.startSec);
    const c = eng.comp;
    const bar = c.bars[Math.max(0, c.barAtTick(c.secToTick(at) + 1))];
    const list = [];
    const same = (a, b) => a.need.size === b.need.size && [...a.need].every((m) => b.need.has(m));
    const add = (t) => { if (t && !list.some((o) => same(o, t))) list.push(t); };
    if (eng.opts.loop) add(top[0]);
    const here = eng.targetsFrom(at)[0] || top[0]; // nothing left from here: from the top
    add(here);
    if (bar) add(eng.targetsFrom(Math.max(eng.startSec, c.tickToSec(bar.t)))[0]);
    const over = eng.opts.loop && eng.targetsFrom(eng.startSec, true)[0]; // held over from before: may be struck too
    if (over && over.s <= eng.startSec + 0.01) add(over);
    const main = here && list.find((o) => same(o, here));
    this.held = null;
    this.look(main || null);
    this.alts = list.filter((o) => o !== main).map((t) => ({ t, left: new Set(t.need), ear: mic.on ? mic.ear.side(audible(t.need)) : null }));
    // Playing through: nobody waits for a first note that went unheard, so the next few start it as well.
    if (this.through && here) for (const t of eng.targetsFrom(here.s + 0.01).slice(0, 4)) {
      if (list.some((o) => [...t.need].every((m) => o.notes.some((n) => n.midi === m)))) continue;
      add(t);
      const ear = mic.on ? mic.ear.side(audible(t.need)) : null;
      if (ear) ear.bar = (mic.ear.bar || 0) + EXTRA;
      this.alts.push({ t, left: new Set(t.need), ear, later: true });
    }
  }

  /** The first notes were played. If they are only part of another possible beginning, wait a moment for the rest. */
  found(t, at) {
    if (this.starting) return;
    const more = [this.aim, ...this.alts.map((a) => a.t)].some((o) => o && o !== t && o.need.size > t.need.size && [...t.need].every((m) => o.need.has(m)));
    if (more && !this.held) { this.held = { t, at, until: this.sound.now + 0.1 }; return; }
    if (this.held && t.need.size <= this.held.t.need.size) return;
    this.start(t, at);
  }

  /** Lost in a loop: whoever plays its first two notes once more starts over, without touching the phone. */
  over() {
    const { eng } = this;
    const lost = eng.opts.loop && this.aim && this.sound.now - this.okAt > 2.5 && (this.mode === 'wait' || this.missed >= 2);
    if (!lost) { this.retry = null; return; }
    if (this.retry) { if (this.retry.i && this.sound.now - this.retry.at > 4) this.seek(0); return; }
    const list = eng.targetsFrom(eng.startSec);
    if (list.length < 4 || this.aim.s <= list[1].s + 0.01) return;
    this.retry = { list };
    this.seek(0);
  }
  seek(i) {
    const r = this.retry;
    const { need } = r.list[i];
    Object.assign(r, { i, at: this.sound.now, left: new Set(need), ear: mic.on && this.ears === 'mic' ? mic.ear.side(audible(need)) : null });
  }
  again(at) {
    const r = this.retry;
    if (!r.i) { this.seek(1); return; }
    this.retry = null;
    this.eng.pause();
    this.start(r.list[1], at, 1);
  }

  /** before: how many notes of the round were already played. */
  async start(t, at, before = 0) {
    if (this.starting) return;
    this.starting = true;
    this.alts = [];
    this.held = null;
    this.on.begin();
    const { eng } = this;
    const gone = this.through ? eng.targetsFrom(eng.sec).filter((o) => o.s < t.s - 0.01) : [];
    eng.sec = t.s;
    await eng.play({ at: at - this.sound.latency });
    this.starting = false;
    if (!eng.playing) return;
    this.okAt = this.sound.now;
    this.missed = 0;
    for (const o of gone) this.on.heard?.(o, 'miss');
    this.on.ok(t);
    this.on.heard?.(t, 'ok');
    this.aim = null;
    this.before = t;
    this.pace = 0;
    if (this.mode === 'wait') { const own = Math.abs((eng.targets[0]?.s ?? -9) - t.s) < 0.01 ? 1 : 0; this.tally = { n: own + before, ok: own + before, bad: 0, hard: 0 }; if (own) eng.accept(false, at); } else { this.begin(eng.cur); const own = Math.abs((this.list[0]?.s ?? -9) - t.s) < 0.01 ? 1 : 0; this.tally.n += before; this.tally.ok = own + before; this.j = own; this.look(this.list[own] || null, at + LAG + 0.05); }
  }

  hit(at) {
    const t = this.aim;
    if (!t || this.starting) return;
    if (!this.eng.playing) { this.start(t, at); return; }
    if (this.mode === 'wait') {
      const slips = this.slips;
      this.left0 = null;
      const took = at - this.okAt;
      if (this.before && t.s > this.before.s && took > 0.05) { const v = Math.max(0.15, Math.min(2, (t.s - this.before.s) / took)); this.pace = (this.pace || v) * 0.7 + v * 0.3; }
      this.okAt = this.through ? at : this.sound.now;
      const did = this.eng.accept(false, at);
      this.on.ok(t);
      this.aim = null;
      this.before = t;
      if (!did) return;
      // Hard: a wrong key first, or much longer than this person usually needs.
      const slow = did.late > Math.max(1, this.usual * 2);
      if (did.late && did.late < 15) this.usual = this.usual * 0.9 + Math.min(6, did.late) * 0.1;
      const q = (this.tally ||= { n: 0, ok: 0, bad: 0, hard: 0 });
      q.n++;
      if (slips) q.bad++; else q.ok++;
      if (slips || slow) q.hard++;
      this.on.key(t, slips > 0 || slow);
      this.on.heard?.(t, slips ? 'slip' : slow ? 'slow' : 'ok');
      if (!this.eng.targets.length) this.done();
      return;
    }
    if (at < this.due(t) - this.early()) { this.look(t); return; } // far too early to be meant
    this.tally.ok++;
    this.okAt = this.sound.now;
    this.missed = 0;
    this.on.ok(t);
    this.on.key(t, false);
    this.on.heard?.(t, this.slips ? 'slip' : 'ok');
    this.j++;
    this.look(this.list[this.j] || null);
  }

  slip(m, at) {
    if (this.eng.playing && this.mode === 'keep' && at < this.due(this.aim) - Math.min(0.25, this.early())) return;
    if (this.retry?.list.slice(0, 2).some((t) => t.notes.some((n) => n.midi === m))) return; // starting over
    this.slips++;
    if (this.eng.playing) this.on.wrong(m);
  }

  // Waiting for each note
  follow() {
    const t = this.eng.aim;
    if (t && t !== this.aim) this.look(t);
    if (this.through) { if (this.aim && !this.ahead) this.peer(); } else this.over();
  }

  // Playing a whole song through: whoever leaves notes out and goes on is followed.
  peer() {
    this.ahead = [];
    const seen = new Set([this.aim, this.before].flatMap((o) => (o ? o.notes.map((n) => n.midi) : [])));
    for (const t of this.eng.targets.slice(1, 5)) {
      if (this.ahead.some((a) => [...a.t.need].every((m) => t.need.has(m)))) continue; // the nearer one is meant
      const ear = mic.on && this.ears === 'mic' ? mic.ear.side(audible(t.need)) : null;
      if (ear) ear.bar = (mic.ear.bar || 0) + EXTRA; // surer than usual
      // What could be mistaken for the note that is due, or for the one before, needs its time.
      this.ahead.push({ t, left: new Set(t.need), at: 0, ear, far: [...t.need].every((m) => seen.has(m)) ? 0.8 : 0.45 });
    }
  }
  /** Could they have got that far by now, at the speed they play? */
  soon({ t, far }, at) { return !this.before || (at - this.okAt) * (this.pace || this.eng.speed) > (t.s - this.before.s) * far; }
  jump(t, at) {
    this.left0 = [];
    while (this.eng.targets.length && this.eng.targets[0] !== t) {
      const o = this.eng.targets[0];
      this.left0.push(o);
      const slips = o === this.aim ? this.slips : 0;
      this.eng.accept(true, at);
      this.on.bad(o);
      this.on.heard?.(o, slips ? 'bad' : 'miss');
      const q = (this.tally ||= { n: 0, ok: 0, bad: 0, hard: 0 });
      q.n++; q.bad++; q.hard++;
    }
    const gone = this.left0;
    this.aim = t;
    this.slips = 0;
    this.hit(at);
    this.left0 = gone;
  }

  // Going along with the music
  due(t) { const r = this.round; return r.at + (t.s - r.sec) / r.speed + this.sound.latency; }
  early() { const p = this.list[this.j - 1]; return p ? Math.min(0.45, (this.due(this.aim) - this.due(p)) * 0.55) : 0.45; }
  begin(r) {
    this.round = r;
    this.list = this.eng.targetsFrom(Math.max(r.from, this.eng.startSec));
    this.tally = { n: this.list.length, ok: 0, bad: 0, hard: 0 };
    this.j = 0;
  }
  check() {
    const { eng } = this;
    this.over();
    if (!this.round || (this.round !== eng.cur && this.round !== eng.next)) { this.begin(eng.cur); this.look(this.list[0] || null); }
    for (;;) {
      const t = this.list[this.j];
      if (!t) {
        if (eng.next && eng.next !== this.round) { this.done(); this.begin(eng.next); this.look(this.list[0] || null); continue; }
        return;
      }
      const d = this.due(t);
      const nx = this.list[this.j + 1];
      const late = Math.min(0.6, Math.max(0.16, (nx ? this.due(nx) - d : 1) * 0.55));
      if (this.sound.now < d + late + (this.ears === 'mic' ? LAG + 0.2 : 0)) return;
      if (this.slips) { this.tally.bad++; this.on.bad(t); this.on.key(t, true); }
      this.on.heard?.(t, this.slips ? 'bad' : 'miss');
      this.missed++;
      this.j++;
      this.look(this.list[this.j] || null, d + late + LAG);
    }
  }

  /** Skipped with the arrow while waiting. */
  skip() {
    const t = this.aim;
    this.eng.accept(true);
    this.aim = null;
    if (!t) return;
    this.on.heard?.(t, 'miss');
    const q = (this.tally ||= { n: 0, ok: 0, bad: 0, hard: 0 });
    q.n++; q.bad++; q.hard++;
    if (!this.eng.targets.length) this.done();
  }

  /** A round is over: report how it went, once. Not from inside the clock, unless it has stopped. */
  done(now = false) {
    const t = this.tally;
    this.tally = null;
    if (!t || !t.n) return;
    if (t.n < this.eng.targetsFrom(this.eng.startSec).length) t.part = true;
    if (now) this.on.round(t); else setTimeout(() => this.on.round(t), 0);
  }
  /** The music reached its end. */
  finish() {
    if (this.tally && this.mode === 'keep') this.tally.n = this.j; // the very last notes may still be on their way
    this.done(true);
    this.round = null;
  }
}
