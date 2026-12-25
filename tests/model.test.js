import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSongText, formatSongText } from '../piano/js/text.js';
import { compile, findIssues, playOrder } from '../piano/js/model.js';
import { applyFingering } from '../piano/js/fingering.js';
import { makeChunks, reasonText } from '../piano/js/analyze.js';
import { DEMO } from '../piano/js/demo.js';
import { song, scale } from './helpers.js';

test('song text survives a round trip', () => {
  const a = song(scale);
  const b = parseSongText(formatSongText(a)).song;
  assert.deepEqual(b.bars.map((x) => [x.R, x.L]), a.bars.map((x) => [x.R, x.L]));
});

test('bars that do not add up are reported', () => {
  assert.equal(findIssues(song(scale)).length, 0);
  assert.equal(findIssues(song('bar 1\nR: C4/4 D4/4\nL: C3/1\nbar 2\nR: C4/1\nL: r/1\n')).some((i) => i.bar === 0), true);
});

test('repeats and endings play in the right order', () => {
  const s = song('bar 1 repeat-start\nR: C4/1\nbar 2 ending=1 repeat-end\nR: D4/1\nbar 3 ending=2\nR: E4/1\n');
  assert.deepEqual(playOrder(s, true), [0, 1, 0, 2]);
  assert.deepEqual(playOrder(s, false).length, 3);
});

test('a bar of four quarters at 100 bpm lasts 2.4 seconds', () => {
  assert.ok(Math.abs(compile(song('bar 1\nR: C4/4 D4/4 E4/4 F4/4\n')).endSec - 2.4) < 1e-6);
});

test('the C major scale gets textbook fingers', () => {
  const s = song(scale);
  applyFingering(s);
  const f = s.bars.flatMap((b) => b.R[0].flatMap((e) => e.n.map((n) => n.f))).join('');
  assert.equal(f, '12312345');
});

test('every note of the demo song has a finger and all bars are covered by parts', () => {
  const s = parseSongText(DEMO).song;
  applyFingering(s);
  for (const b of s.bars) for (const h of ['R', 'L']) for (const v of b[h]) for (const e of v) for (const n of e.n) assert.ok(n.f >= 1 && n.f <= 5);
  const { chunks } = makeChunks(s);
  assert.equal(chunks[0].from, 0);
  assert.equal(chunks.at(-1).to, s.bars.length - 1);
  chunks.slice(1).forEach((c, i) => assert.equal(c.from, chunks[i].to + 1));
});

test('reasons are grouped by hand', () => {
  assert.equal(reasonText(['Left hand: jumps', 'Triplets', 'Left hand: wide stretch']), 'Left hand: jumps, wide stretch. Triplets');
});
