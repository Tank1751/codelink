import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { song } from './helpers.js';
import { parseBars, formatBars, sayBars, runs, keepChoice, choicesOf, shiftBars } from '../js/bars.js';
import { compile } from '../js/model.js';

test('a choice of bars is read, written and put in order', () => {
  assert.deepEqual(parseBars('8,3-5', 10), [2, 3, 4, 7]);
  assert.equal(formatBars([7, 3, 2, 4]), '3-5,8');
  assert.deepEqual(parseBars('5-3,4,99,0,x,-2,7-99', 8), [2, 3, 4, 6, 7]);
  for (const t of ['', null, 'abc', '0', '20-30', '1.5', '<b>']) assert.deepEqual(parseBars(t, 8), []);
  assert.deepEqual(runs([1, 2, 5]), [[1, 2], [5, 5]]);
  for (let i = 1; i < 256; i++) { const l = [...Array(8).keys()].filter((b) => i & (1 << b)); assert.deepEqual(parseBars(formatBars(l), 8), l); }
});

test('it reads naturally, with or without an upbeat', () => {
  const s = { bars: Array.from({ length: 20 }, () => ({})) };
  assert.equal(sayBars(s, [4]), 'bar 5');
  assert.equal(sayBars(s, [2, 3, 4, 7]), 'bars 3–5, 8');
  assert.equal(sayBars(s, [0, 2, 4, 6, 8, 9]), 'bars 1, 3, 5 and 3 more');
  const u = { bars: [{ pickup: true }, ...s.bars] };
  assert.equal(sayBars(u, [0]), 'upbeat');
  assert.equal(sayBars(u, [0, 1, 2]), 'upbeat, bars 1–2');
  assert.equal(sayBars(u, [1]), 'bar 1');
});

const body = 'bar 1\nR: C4/1~\nL: C3/1\nbar 2\nR: C4/1~\nL: r/1\nbar 3\nR: C4/1~\nL: E3/1\nbar 4\nR: C4/1\nL: G3/1\n';
test('notes tied over a gap in the choice are played again, others stay tied', () => {
  const s = song(body);
  const at = (order) => compile(s, order, true).notes.filter((n) => n.hand === 'R').map((n) => [n.t, n.dur]);
  assert.deepEqual(at([0, 1]), [[0, 3840]]);
  assert.deepEqual(at([0, 2]), [[0, 1920], [1920, 1920]]);
  assert.deepEqual(at([0, 2, 3]), [[0, 1920], [1920, 3840]]);
  const c = compile(s, [1, 3], true);
  assert.deepEqual(c.bars.map((b) => [b.no, b.t, b.jump]), [[2, 0, false], [4, 1920, true]]);
  assert.equal(compile(s).bars.some((b) => b.jump), false);
});

test('the last five choices are kept, newest first, broken ones are ignored', () => {
  const sp = {};
  for (const b of ['1', '2', '3', '4', '5', '6']) keepChoice(sp, b, 0.5);
  keepChoice(sp, '3', 0.654);
  assert.deepEqual(sp.own.map((x) => x.b), ['3', '6', '5', '4', '2']);
  assert.equal(sp.own[0].v, 0.65);
  assert.deepEqual(choicesOf(sp, 4).map((x) => x.b), ['3', '4', '2']);
  assert.deepEqual(choicesOf({ own: [null, 3, { b: 5 }, { b: '9-12' }, { b: '1-2' }] }, 10).map((x) => x.b), ['1-2']);
  assert.deepEqual(choicesOf({ own: 'x' }, 10), []);
  assert.deepEqual(choicesOf(undefined, 10), []);
});

test('the whole choice moves on, up to the ends of the song', () => {
  assert.deepEqual(shiftBars([4, 5], 1, 10), [6, 7]);
  assert.deepEqual(shiftBars([4, 5], -1, 10), [2, 3]);
  assert.deepEqual(shiftBars([1, 2, 3], -1, 10), [0]);
  assert.deepEqual(shiftBars([5, 6, 7], 1, 10), [8, 9]);
  assert.equal(shiftBars([9], 1, 10), null);
  assert.equal(shiftBars([0, 4], -1, 10), null);
  assert.deepEqual(shiftBars([2, 6], 1, 10), [7, 8]);
});
