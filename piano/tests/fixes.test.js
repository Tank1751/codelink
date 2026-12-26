// One test for every bug that was found once, so it does not come back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSongText, parseVoice, formatVoice } from '../js/text.js';
import { compile, playOrder, findIssues, evTicks } from '../js/model.js';
import { makeChunks } from '../js/analyze.js';
import { applyFingering } from '../js/fingering.js';
import { cleanSong } from '../js/store.js';
import { Engine } from '../js/engine.js';
import { stamp } from './stamp.mjs';
import { song } from './helpers.js';

const hits = (s) => compile(s).notes.map((n) => [n.t, n.dur, n.midi]);

test('a tie joins two notes only, across bars and inside a bar', () => {
  assert.deepEqual(hits(song('bar 1\nR: C4/1~\nbar 2\nR: C4/2 C4/2\n')), [[0, 2880, 60], [2880, 960, 60]]);
  assert.deepEqual(hits(song('bar 1\nR: C4/2~ C4/4 r/4\n')), [[0, 1440, 60]]);
  assert.deepEqual(hits(song('bar 1\nR: C4/4~ C4/4~ C4/4~ C4/4~\nbar 2\nR: C4/1\n')), [[0, 3840, 60]]);
});

test('a first ending of two bars is skipped the second time', () => {
  const s = song('bar 1\nR: C4/1\nbar 2 ending=1\nR: D4/1\nbar 3 repeat-end\nR: E4/1\nbar 4 ending=2\nR: F4/1\nbar 5\nR: G4/1\n');
  assert.deepEqual(playOrder(s).map((i) => i + 1), [1, 2, 3, 1, 4, 5]);
});

test('groups of five survive the text format', () => {
  const v = parseVoice('C4/16t5:4 D4/16t5:4 E4/16t5:4 F4/16t5:4 G4/16t5:4');
  assert.equal(Math.round(v.reduce((s, e) => s + evTicks(e), 0)), 480);
  assert.deepEqual(parseVoice(formatVoice(v)), v);
});

test('a short first bar counts in so that the music lands on the right beat', () => {
  const s = song('bar 1 pickup\nR: C4/4 D4/4\nL: r/2\nbar 2\nR: E4/1\nL: C3/1\n');
  assert.equal(findIssues(s).length, 0);
  const clicks = [];
  const e = new Engine({ now: 0, latency: 0, begin() {}, stop() {}, click: (t, strong) => clicks.push(strong) });
  e.load(compile(s));
  e.sound.begin(); const r = e.round(0, 0); clicks.push(...r.queue.count.map((q) => q.strong));
  assert.deepEqual(clicks, [true, false, false, false, true, false]);
});

test('parts follow a tune when it comes back', () => {
  const tune = (n) => ['C4 D4 E4 F4', 'G4 A4 G4 E4', 'F4 D4 E4 C4', 'D4 E4 F4 G4'].map((x, i) => `bar ${n + i}\nR: ${x.split(' ').map((q) => `${q}/4`).join(' ')}\nL: C3/1`).join('\n');
  const s = song(`${tune(1)}\nbar 5\nR: B4/1\nL: G2/1\nbar 6\nR: A4/1\nL: A2/1\n${tune(7)}\n`);
  const last = makeChunks(s).chunks.at(-1);
  assert.deepEqual([last.from + 1, last.to + 1, last.sameAs], [7, 10, 1]);
});

test('bars that come back get the same fingers', () => {
  const s = song('bar 1\nR: E4/4 E4/4 F4/4 G4/4\nbar 2\nR: G4/4 F4/4 E4/4 D4/4\nbar 3\nR: C4/4 C4/4 D4/4 E4/4\nbar 4\nR: E4/4 E4/4 F4/4 G4/4\nbar 5\nR: G4/4 F4/4 E4/4 D4/4\n');
  applyFingering(s);
  const f = (i) => s.bars[i].R[0].map((e) => e.n[0].f);
  assert.deepEqual(f(3), f(0));
});

test('damaged songs in a backup are refused', () => {
  const good = parseSongText('title: T\nbar 1\nR: C4/1\nL: C3/1\n').song;
  assert.ok(cleanSong(structuredClone(good)));
  assert.equal(cleanSong({ ...good, bars: [null] }), null);
  assert.equal(cleanSong({ ...good, title: { html: '<img src=x onerror=alert(1)>' } }).title, '[object Object]');
  assert.deepEqual(cleanSong({ ...good, time: undefined }).time, [4, 4]);
});

test('the offline version name was updated after the last change (npm run stamp)', () => {
  const { want, have } = stamp();
  assert.equal(have, want);
});

test('answers from an AI are read in the shapes they come in', () => {
  const notes = (t) => compile(parseSongText(t).song).notes.map((n) => [n.bar, n.midi]);
  const want = [[0, 48], [0, 72], [1, 50], [1, 70]];
  assert.deepEqual(notes('Here you go!\n```\nbar 1\nR: C5/1\nL: C3/1\nbar 2\nR: Bb4/1\nL: D3/1\n```\nEnjoy'), want);
  assert.deepEqual(notes('### Bar 1\n- **R:** C5/w\n- **L:** C3/w\n### Bar 2\n- **R:** Bb-4/1\n- **L:** D3/1'), want);
  assert.deepEqual(notes('bar 1: R: C5/1 L: C3/1\nbar 2: R: Bb4/1 L: D3/1'), want);
  assert.deepEqual(notes('Right hand: C5/1 | Bb4/1\nLeft hand: C3/1 | D3/1'), want);
  const gap = parseSongText('bar 1\nR: C5/1\nL: C3/1\nbar 5\nR: C5/1\nL: C3/1\n').song;
  assert.match(gap.bars[1].unsure, /2 to 4/);
});

/** A pretend sound card whose clock is moved by hand. */
function fakeSound() {
  const s = { now: 0, latency: 0, log: [], unlock: async () => true, begin() {}, stop() {}, mute() {}, cutBacking() {} };
  s.click = (t, strong) => s.log.push(['click', t, strong]);
  s.note = (t, m, d) => s.log.push(['note', t, m, d]);
  s.band = (t, e) => s.log.push([e.k, t]);
  return s;
}
async function playFor(text, seconds, opts = {}, range = null, tweak = () => {}) {
  const sound = fakeSound();
  const e = new Engine(sound);
  Object.assign(e.opts, { countIn: false, notes: 'all', ...opts });
  const c = compile(song(text));
  e.load(c);
  if (range) e.setRange(c.bars[range[0]].t, c.bars[range[1]].t + c.bars[range[1]].len);
  await e.play();
  clearInterval(e.timer);
  while (sound.now < seconds) { sound.now += 0.025; e.pump(); tweak(e, sound); }
  const t0 = 0.08;
  const at = (k) => sound.log.filter((x) => x[0] === k).map((x) => Math.round((x[1] - t0) * 1000) / 1000);
  return { e, sound, at, notes: sound.log.filter((x) => x[0] === 'note') };
}
const twoBars = 'bar 1\nR: C4/4 D4/4 E4/4 F4/4\nL: C3/1\nbar 2\nR: G4/4 A4/4 B4/4 C5/4\nL: G2/1\n';

test('looping adds no gap between rounds', async () => {
  const { e, at } = await playFor(twoBars, 10, { loop: true, style: 'band' }, [0, 0]);
  const k = at('kick');
  assert.ok(k.length >= 8);
  k.forEach((t, i) => assert.ok(Math.abs(t - i * 1.2) < 0.002, `kick ${i} at ${t}`));
  e.pause();
});

test('a part that starts on a held note still plays it', async () => {
  const { e, notes } = await playFor('bar 1\nR: C4/1~\nL: C3/1\nbar 2\nR: C4/2 E4/2\nL: G2/1\n', 1, {}, [1, 1]);
  assert.ok(notes.some((n) => n[2] === 60 && n[1] < 0.1));
  e.pause();
});

test('pausing while counting in does not move the song back', async () => {
  const { e } = await playFor(twoBars, 0.5, { countIn: true }, [1, 1]);
  const from = e.startSec;
  e.pause();
  assert.equal(e.sec, from);
});

test('waiting for the piano takes early notes and follows the chosen hand', async () => {
  const { e } = await playFor(twoBars, 0.1, { wait: true });
  const need = () => [...e.aim.need];
  assert.ok(need().includes(60) && need().length > 1); // both hands
  e.setHands({ R: true, L: false });
  assert.deepEqual(need(), [60]);
  e.accept();
  assert.deepEqual(need(), [62]);
  e.accept(); // well before its time
  assert.deepEqual(need(), [64]);
  e.pause();
});
