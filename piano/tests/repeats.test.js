// Finding where a song repeats itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { barRepeats, linkParts, likeText } from '../js/repeats.js';
import { song } from './helpers.js';

const L = ['[D3 F3 A3]/1', '[E3 G3 B3]/1', '[F3 A3 C4]/1', '[C3 E3 G3]/1'];
const R = ['C5/1', 'B4/2 G4/4 A4/4', 'B4/2 A4/2', 'r/2 E5/4 A4/4'];
const make = (rs) => song(rs.map((r, i) => `bar ${i + 1}\nR: ${r}\nL: ${L[i % 4]}\n`).join(''));

test('a left hand going round is found with its beginnings and ends', () => {
  const s = make([...R, 'F4/1', 'G4/1', 'E4/1', 'D4/1', ...R.slice(0, 3), 'r/2 E5/4 B4/4']);
  const { R: r, L: l } = barRepeats(s);
  assert.deepEqual(l.map((x) => x && x.src), [null, null, null, null, 0, 1, 2, 3, 0, 1, 2, 3]);
  assert.deepEqual(l.map((x) => (x ? `${+x.first}${+x.last}` : '')), ['', '', '', '', '10', '00', '00', '01', '10', '00', '00', '01']);
  assert.deepEqual(r.map((x) => x && x.src), [null, null, null, null, null, null, null, null, 0, 1, 2, null]);
  const chunks = [[0, 3], [4, 7], [8, 11]].map(([from, to], i) => ({ id: `c${i}`, n: i + 1, from, to, sameAs: null }));
  linkParts(s, chunks);
  assert.deepEqual(chunks.map((c) => c.likeL), [[], [1], [1, 2]]);
  assert.equal(likeText(s, chunks[0]), '');
  assert.equal(likeText(s, chunks[1]), 'Left hand as in part 1');
  assert.equal(likeText(s, chunks[2]), 'Like bars 1\u20134, only 1 note is different');
});
test('one bar alone, or nothing but rests, is no repetition', () => {
  const s = song('bar 1\nR: C4/1\nL: r/1\nbar 2\nR: D4/1\nL: r/1\nbar 3\nR: C4/1\nL: r/1\nbar 4\nR: F4/1\nL: r/1\n');
  const x = barRepeats(s);
  assert.deepEqual([...x.R, ...x.L], [null, null, null, null, null, null, null, null]);
});
