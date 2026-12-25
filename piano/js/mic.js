// The microphone, open only while "Wait for me" is on. Nothing is recorded or sent.
import { Ear } from './ear.js';

const SIZE = 8192;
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
    this.level = 0; // the loudest lately
    this.heard = 0; // how loud it was when notes were recognised
    return '';
  }

  get on() { return !!this.stream?.active; }

  /** True once the expected notes were struck. */
  hear() {
    this.an.getFloatTimeDomainData(this.buf);
    let m = 0;
    for (let i = SIZE - 1200; i < SIZE; i++) m = Math.max(m, Math.abs(this.buf[i]));
    this.level = Math.max(m, this.level * 0.997); // fades by half in about 6 seconds
    const ok = this.ear.hear(this.buf, this.ctx.currentTime);
    if (ok) this.heard = this.level;
    return ok;
  }

  close() {
    this.token = null;
    this.src?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.src = this.stream = this.an = null;
  }
}
export const mic = new Mic();
