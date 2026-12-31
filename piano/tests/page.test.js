// The still sheet music: how bars are divided into lines, and how choices are named.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sayChoice } from '../js/bars.js';
import { song } from './helpers.js';

globalThis.addEventListener ||= () => {};
const { breakLines } = await import('../js/page.js');

test('lines are about equally full, and every bar is there once', () => {
  assert.deepEqual(breakLines([10, 10, 10, 10, 10], 42), [[0, 2], [3, 4]]);
  assert.deepEqual(breakLines([10], 5), [[0, 0]]); // wider than the screen: still shown
  assert.deepEqual(breakLines([50, 10, 10], 40), [[0, 0], [1, 2]]);
  const l = breakLines(Array(49).fill(10), 42);
  assert.deepEqual(l.flatMap(([a, z]) => Array.from({ length: z - a + 1 }, (_, i) => a + i)), Array.from({ length: 49 }, (_, i) => i));
});
test('whole parts are called parts', () => {
  const s = song(Array.from({ length: 8 }, (_, i) => `bar ${i + 1}\nR: C4/1\n`).join(''));
  const chunks = [0, 2, 4, 6].map((from, i) => ({ n: i + 1, from, to: from + 1 }));
  assert.equal(sayChoice(s, [0, 1, 2, 3, 6, 7], chunks), 'parts 1–2, 4');
  assert.equal(sayChoice(s, [0, 1], chunks), 'bars 1–2');
  assert.equal(sayChoice(s, [0, 1, 2], chunks), 'bars 1–3');
});
