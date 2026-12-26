// The microphone listener and what the app learns from waiting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Ear, spectrum } from '../js/ear.js';
import { Engine } from '../js/engine.js';
import { compile } from '../js/model.js';
import { state } from '../js/store.js';
import { chunkState, noteWaits, slowBars, markStep, stepsFor } from '../js/practice.js';
import { song } from './helpers.js';

const RATE = 48000;
/** Struck strings: decaying partials. notes = [[second, midi]] */
function piano(notes, secs) {
  const x = new Float32Array(RATE * secs);
  let seed = 5;
  for (let i = 0; i < x.length; i++) { seed = (seed * 1103515245 + 12345) % 2147483648; x[i] = (seed / 2147483648 - 0.5) * 0.002; }
  for (const [s, m] of notes) for (let h = 1; h <= 8; h++) {
    const f = 440 * 2 ** ((m - 69) / 12) * h * Math.sqrt(1 + 0.0004 * h * h);
    for (let i = Math.round(s * RATE), t = 0; i < x.length; i++, t += 1 / RATE) x[i] += 0.12 / h ** 1.2 * Math.min(1, t * 400) * Math.exp(-t * (1.2 + h * 0.5)) * Math.sin(2 * Math.PI * f * t);
  }
  return x;
}
function heardAt(x, need, from = 0.4) {
  const ear = new Ear(RATE);
  let armed = false;
  for (let i = 8192; i <= x.length; i += 1200) {
    const t = i / RATE;
    if (!armed && t >= from) { ear.expect(need); armed = true; }
    if (ear.hear(x.subarray(i - 8192, i), t)) return t;
  }
  return null;
}

test('the spectrum peaks at the right pitch', () => {
  const x = new Float32Array(8192).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / RATE));
  const mag = spectrum(x, 8192);
  assert.ok(Math.abs((mag.indexOf(Math.max(...mag)) * RATE) / 8192 - 440) < 6);
});

test('the listener hears the expected note soon after it is struck, and not a neighbour', () => {
  for (const m of [55, 60, 66, 72, 79]) {
    const x = piano([[1, m]], 2);
    const at = heardAt(x, [m]);
    assert.ok(at > 1 && at < 1.3, `note ${m} heard at ${at}`);
    for (const d of [-2, -1, 1, 2]) assert.equal(heardAt(x, [m + d]), null, `${m} taken for ${m + d}`);
  }
  assert.equal(heardAt(piano([], 2), [60]), null);
});

test('a note still ringing does not count as played again', () => {
  assert.equal(heardAt(piano([[0.2, 64]], 2.5), [64], 0.6), null);
  assert.ok(heardAt(piano([[0.2, 64], [1.6, 64]], 2.5), [64], 0.6) > 1.6);
});

test('waiting is noted per bar and turned into slow spots', async () => {
  const s = song('bar 1\nR: C4/2 D4/2\nbar 2\nR: E4/2 F4/2\n');
  const snd = { now: 0, latency: 0, unlock: async () => true, begin() {}, stop() {}, mute() {}, cutBacking() {}, click() {}, note() {}, band() {} };
  const e = new Engine(snd);
  Object.assign(e.opts, { wait: true });
  e.load(compile(s, [0, 1]));
  const seen = [];
  e.on.target = (t, late, skipped) => seen.push([t.bar, Math.round(late * 10) / 10, skipped]);
  await e.play();
  clearInterval(e.timer);
  e.accept(); // the first note is not measured
  snd.now += 1.2 + 0.5; e.accept();
  snd.now += 1.2 + 3; e.accept();
  snd.now += 0.8; e.accept(true); // a little early
  assert.deepEqual(seen, [[0, 0.5, false], [1, 3, false], [1, 0, true]]);
  e.pause();
});

test('slow spots and the starting speed follow the player', () => {
  globalThis.indexedDB ||= { open: () => ({}) }; // nothing is really saved here
  state.progress = {};
  noteWaits('s', new Map([[4, [6, 2]], [7, [0.4, 2]], [9, [2, 1]]]));
  assert.deepEqual(slowBars('s', 20), [4, 9]);
  assert.deepEqual(slowBars('s', 8), [4]);
  noteWaits('s', new Map([[4, [0, 3]]])); noteWaits('s', new Map([[4, [0, 3]]])); noteWaits('s', new Map([[4, [0, 3]]]));
  assert.deepEqual(slowBars('s', 20), [9]);
  const c = (id) => ({ id, n: 1, level: 2, R: true, L: true });
  let day = 0;
  const learn = (id, hard) => { const steps = stepsFor(c(id), null); for (let i = 0; i < hard; i++) markStep('s', c(id), steps, 'hard'); for (let i = 0; i < 40 && !markStep('s', c(id), steps, 'ok').done; i++); state.progress.s.chunks[id].last = ++day; };
  const fresh = () => chunkState('s', c('n'), stepsFor(c('n'), null)).ease;
  assert.equal(fresh(), 0.2); // 40%, on the way to 60%
  learn('a', 2); learn('b', 2);
  assert.equal(fresh(), 0.3);
  learn('d', 0); learn('e', 0); learn('f', 0);
  assert.equal(fresh(), 0.1);
});

test('after the last note of a loop the first one counts at once, and so does the arrow', async () => {
  const s = song('bar 1\nR: C4/2 D4/2\n');
  const snd = { now: 0, latency: 0, unlock: async () => true, begin() {}, stop() {}, mute() {}, cutBacking() {}, click() {}, note() {}, band() {} };
  const e = new Engine(snd);
  Object.assign(e.opts, { wait: true, loop: true });
  e.load(compile(s, [0]));
  let rounds = 0;
  e.on.loop = () => rounds++;
  await e.play();
  clearInterval(e.timer);
  e.accept(); snd.now += 1; e.accept();
  assert.equal(e.targets.length, 0);
  assert.deepEqual([...e.aim.need], [60]);
  snd.now += 0.3; // D4 would last much longer
  assert.ok(e.accept());
  assert.equal(rounds, 1);
  assert.deepEqual([...e.aim.need], [62]);
  e.pause();
  assert.equal(e.aim, null);
});

test('slow spots stand out from how this person usually plays', () => {
  state.progress = {};
  noteWaits('u', new Map([0, 1, 2, 3, 4, 5].map((b) => [b, [6, 4]])));
  assert.deepEqual(slowBars('u', 20), []); // slow everywhere is not a slow spot
  noteWaits('u', new Map([[2, [16, 4]]]));
  assert.deepEqual(slowBars('u', 20), [2]);
});
