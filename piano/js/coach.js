// Follows the player, by microphone or by cable: starts the music with the first right note, waits for the
// next one or checks each note against the beat, and reads the two highest keys as speed buttons.
import { midi } from './midi.js';
import { mic } from './mic.js';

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
    Object.assign(this, { eng, sound, on, mode: 'off', passive: false, keys: [], aim: null, slips: 0, round: null, tally: null, usual: 1.5 });
  }

  /** 'off', 'wait' (stops at each note) or 'keep' (the music goes on). passive: only checks, starts nothing. */
  set(mode, passive = false) { this.mode = mode; this.passive = passive; this.eng.opts.wait = mode === 'wait'; this.reset(); }
  get ears() { return midi.name ? 'cable' : mic.on ? 'mic' : ''; }
  get listening() { return this.mode !== 'off' && !!this.ears; }
  reset() { this.aim = this.before = null; this.list = []; this.round = null; this.slips = 0; this.tally = null; }

  look(t, since = null) {
    this.aim = t;
    this.slips = 0;
    this.left = new Set(t ? t.need : []);
    if (mic.on) mic.ear.expect(t ? t.need : [], since);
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
    if (byEar && this.aim) {
      const { ear } = mic;
      if (ear.go()) { ear.heardAt = Math.max(ear.heardAt || 0, ear.struck); this.last = ear.struck; this.hit(ear.struck - LAG); return; }
      const o = ear.other();
      if (o && o.t > (this.last || 0) + 0.2 && !this.near(o.midi, o.t - LAG)) this.slip(o.midi, o.t - LAG);
    }
  }

  /** Is this one of the notes around here? A bit early or late is not wrong. */
  near(m, at) {
    const i = this.j || 0;
    const around = this.eng.playing && this.mode === 'keep' ? [this.list[i - 1], this.list[i + 1]].filter((t) => t && Math.abs(at - this.due(t)) < 0.35) : [this.before];
    return [this.aim, ...around].some((t) => t && t.notes.some((n) => n.midi === m));
  }

  /** A key on a connected piano, or one of the switches heard by microphone. */
  press(m) {
    const i = this.keys.indexOf(m);
    if (i >= 0 && !this.aim?.need.has(m)) { if (this.on.busy()) { if (!i) this.on.go(); } else this.on.speed(i ? -1 : 1); return; }
    if (!this.aim || this.on.busy() || this.starting) return;
    if (this.eng.playing && this.mode === 'keep' && (!this.round || this.round !== this.eng.cur && this.round !== this.eng.next)) this.check(); // the music has only just begun
    if (!this.aim) return;
    if (this.left.delete(m)) { if (!this.left.size) this.hit(this.sound.now); } else if (!this.aim.need.has(m)) this.slip(m, this.sound.now);
  }

  // Not playing yet: the first right notes start the music.
  ready() {
    const { eng } = this;
    this.round = this.tally = null;
    if (this.passive) { this.aim = null; return; }
    const at = eng.sec >= eng.endSec - 0.02 || eng.sec < eng.startSec - 0.02 ? eng.startSec : eng.sec;
    const sig = `${at.toFixed(3)}|${eng.hands.R}${eng.hands.L}|${eng.range}`;
    if (this.aim && this.sig === sig) return;
    this.sig = sig;
    this.look(eng.targetsFrom(at)[0] || eng.targetsFrom(eng.startSec)[0] || null); // nothing left from here: from the top
  }

  async start(t, at) {
    if (this.starting) return;
    this.starting = true;
    this.on.begin();
    const { eng } = this;
    eng.sec = t.s;
    await eng.play({ at: at - this.sound.latency });
    this.starting = false;
    if (!eng.playing) return;
    this.on.ok(t);
    this.on.heard?.(t, 'ok');
    this.aim = null;
    if (this.mode === 'wait') { this.tally = { n: 1, ok: 1, bad: 0, hard: 0 }; eng.accept(false, at); } else { this.begin(eng.cur); this.tally.ok = 1; this.j = 1; this.look(this.list[1] || null, at + LAG + 0.05); }
  }

  hit(at) {
    const t = this.aim;
    if (!t || this.starting) return;
    if (!this.eng.playing) { this.start(t, at); return; }
    if (this.mode === 'wait') {
      const slips = this.slips;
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
    this.on.ok(t);
    this.on.key(t, false);
    this.on.heard?.(t, this.slips ? 'slip' : 'ok');
    this.j++;
    this.look(this.list[this.j] || null);
  }

  slip(m, at) {
    if (this.eng.playing && this.mode === 'keep' && at < this.due(this.aim) - Math.min(0.25, this.early())) return;
    this.slips++;
    if (this.eng.playing) this.on.wrong(m);
  }

  // Waiting for each note
  follow() {
    const t = this.eng.aim;
    if (t && t !== this.aim) this.look(t);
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
