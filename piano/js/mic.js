// The microphone, open only on the playing screen while the app listens. Nothing is recorded or sent.
import { Ear } from './ear.js';

const SIZE = 8192;
const STRICT = { easy: -1.2, normal: 0, strict: 0.9 };
/** The upper note of an octave in a chord, or over a very low note, melts into the lower one: do not insist on hearing it. */
export const audible = (need) => { const l = [...need]; const out = l.filter((m) => !l.includes(m - 12) || (l.length < 3 && m - 12 >= 37)); return out.length ? out : l; };
class Mic {
  constructor() { this.buf = new Float32Array(SIZE); this.onlost = null; }

  /** Returns '' when listening, otherwise what went wrong in plain words. */
  async open(ctx) {
    if (this.stream?.active && this.ctx === ctx) return '';
    this.close();
    if (!navigator.mediaDevices?.getUserMedia) return 'This browser has no access to the microphone. Use Chrome.';
    const token = (this.token = {});
    let stream;
    try {
      // Phones clean up speech by default, which eats piano notes.
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      return e.name === 'NotAllowedError' ? 'Chrome was not allowed to use the microphone. You can change that in Chrome\'s site settings.' : e.name === 'NotFoundError' ? 'No microphone found.' : 'The microphone is not available. Is another app using it?';
    }
    if (this.token !== token) { stream.getTracks().forEach((t) => t.stop()); return ''; } // closed meanwhile
    stream.getTracks()[0].onended = () => { if (this.stream === stream) { this.close(); this.onlost?.(); } }; // permission withdrawn, headset unplugged
    this.ctx = ctx;
    this.stream = stream;
    this.src = ctx.createMediaStreamSource(stream);
    this.an = ctx.createAnalyser();
    this.an.fftSize = SIZE;
    this.src.connect(this.an);
    this.ear = new Ear(ctx.sampleRate);
    this.level = 0; // how loud it is right now
    this.highs = [];
    return '';
  }

  /** Was the microphone allowed before, so that it can open without asking? */
  async allowed() {
    try { return (await navigator.permissions.query({ name: 'microphone' })).state === 'granted'; } catch { return false; }
  }

  get on() { return !!this.stream?.active; }

  strictness(name) { if (this.ear) this.ear.bar = STRICT[name] ?? 0; }

  /** Keys that work as switches; they are heard along with everything else. */
  switches(midis) { this.highs = midis.map((m) => { const e = this.ear.side([m]); e.bar = -1; return e; }); }

  /** Take in what sounded last. Call about every 25 ms. */
  take() {
    this.an.getFloatTimeDomainData(this.buf);
    let m = 0;
    for (let i = SIZE - 1200; i < SIZE; i++) m = Math.max(m, Math.abs(this.buf[i]));
    this.level = Math.max(m, this.level * 0.85);
    this.ear.take(this.buf, this.ctx.currentTime);
  }

  /** The switch key just pressed, or 0. */
  pressed() {
    let hit = null;
    for (const e of this.highs) if (e.lone()) { hit = e; break; }
    if (!hit) return 0;
    const at = hit.struck;
    for (const e of this.highs) { e.struck = at; e.expect(e.need); }
    this.ear.heardAt = at; // not a wrong note
    return hit.need[0];
  }

  close() {
    this.token = null;
    this.src?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.src = this.stream = this.an = null;
  }
}
export const mic = new Mic();
