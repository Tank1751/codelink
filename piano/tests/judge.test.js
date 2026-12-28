import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { judge } from '../js/practice.js';
import { keepChoice } from '../js/bars.js';

const r = (n, ok, bad = 0, hard = 0) => ({ n, ok, bad, hard });
test('it gets faster only when about three of four notes are right', () => {
  assert.equal(judge(r(8, 6, 1)).clean, true);
  assert.equal(judge(r(8, 5, 1)).clean, false);
  assert.equal(judge(r(20, 16, 4)).clean, true);
  assert.equal(judge(r(20, 15, 5)).clean, false); // too many wrong keys
  assert.equal(judge(r(20, 14)).clean, false);
  assert.equal(judge(r(20, 14), true).clean, true); // the microphone misses some
  assert.equal(judge(r(20, 13), true).clean, false);
  assert.equal(judge(r(0, 0)).clean, false);
  for (let n = 2; n < 60; n++) assert.equal(judge(r(n, Math.floor(n / 2)), true).clean, false, `half of ${n}`);
});
test('a flawless round counts more', () => {
  assert.equal(judge(r(20, 20)).perfect, true);
  assert.equal(judge(r(20, 19, 1)).perfect, false);
  assert.equal(judge(r(20, 17)).perfect, false);
});
test('bars whose notes are known stay known', () => {
  const sp = {};
  keepChoice(sp, '3', 0.5);
  assert.equal('k' in sp.own[0], false);
  keepChoice(sp, '3', 0.6, true);
  assert.deepEqual(sp.own, [{ b: '3', v: 0.6, k: 1 }]);
});
