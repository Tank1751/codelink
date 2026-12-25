// Regressions found by the second round of testing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSongText } from '../js/text.js';
import { compile, findIssues, playOrder } from '../js/model.js';
import { applyFingering } from '../js/fingering.js';
import { makeChunks, leadIn, isCalm } from '../js/analyze.js';
import { layoutSong } from '../js/layout.js';
import { cleanSong } from '../js/store.js';

const read = (t) => parseSongText(t).song;
const fingers = (song, h) => song.bars.flatMap((b) => b[h][0].filter((e) => e.n.length).map((e) => e.n.map((p) => p.f).join('')));

test('scales are fingered the way they are taught', () => {
  const scale = (key, notes) => { const s = read(`key: ${key}\ntime: 4/4\nbar 1\nR: ${notes.replace(/(\S+)/g, '$1/8')}\nL: r/1`); applyFingering(s); return fingers(s, 'R').join(''); };
  assert.equal(scale('C', 'C4 D4 E4 F4 G4 A4 B4 C5'), '12312345');
  assert.equal(scale('F', 'F4 G4 A4 Bb4 C5 D5 E5 F5'), '12341234');
});

test('a repeat after an upbeat adds no silent beat', () => {
  const s = read('time: 3/4\nbar 1 pickup\nR: G4/4\nL: r/4\nbar 2\nR: C5/4 D5/4 E5/4\nL: C3/2.\nbar 3 repeat-end\nR: E5/2\nL: C3/2');
  assert.equal(s.bars[0].pickup, true);
  assert.deepEqual(findIssues(s), []);
  const c = compile(s, playOrder(s, true));
  assert.equal(c.end, 2 * 6 * 480);
});

test('a part starts on the run-up into its first bar', () => {
  const s = read('time: 4/4\nbar 1\nR: C5/2 r/4 G4/8 A4/8\nL: C3/1\nbar 2\nR: B4/1\nL: G2/1\nbar 3\nR: C5/1\nL: C3/1');
  const c = compile(s, [0, 1, 2]);
  assert.equal(leadIn(c, 1), 3 * 480);
  assert.equal(leadIn(c, 2), c.bars[2].t);
  assert.equal(leadIn(c, 0), 0);
  assert.equal(isCalm(c), true);
});

test('5-finger patterns are not called jumps, dotted quarters in 6/8 are on the beat', () => {
  const s = read(`time: 6/8\n${[1, 2, 3, 4].map((i) => `bar ${i}\nR: C5/4. D5/4.\nL: C3/8 G3/8 E3/8 C3/8 G3/8 E3/8`).join('\n')}`);
  const text = JSON.stringify(makeChunks(s));
  assert.doesNotMatch(text, /jumps/);
  assert.doesNotMatch(text, /[Oo]ff-beat/);
});

test('stems and beams know their hand', () => {
  const s = read('time: 4/4\nbar 1\nR: C5/8 D5/8 E5/8 F5/8 G5/2\nL: C3/2 G2/2');
  const items = layoutSong(compile(s, [0])).bars[0].items.filter((i) => i.k === 'stem' || i.k === 'beam');
  assert.ok(items.length > 5 && items.every((i) => i.h === 'R' || i.h === 'L'));
});

test('an approved bar is no longer listed, also after saving', () => {
  const s = read('time: 4/4\nbar 1\nR: C5/2.\nL: C3/1');
  assert.equal(findIssues(s).length, 1);
  s.bars[0].ok = true;
  assert.equal(findIssues(cleanSong(JSON.parse(JSON.stringify(s)))).length, 0);
});

test('a line with notes that cannot be read is never dropped silently', () => {
  const s = read('time: 4/4\nbar 1\nRH (melody): C5/4 D5/4 E5/4 F5/4\nLH: C3/1');
  assert.equal(findIssues(s).length, 1);
});

test('titles and section names keep their punctuation', () => {
  const s = read('title: Etude for Left hand: slow\ntime: 4/4\nbar 1 section="a=b"\nR: C5/1\nL: C3/1');
  assert.equal(s.title, 'Etude for Left hand: slow');
  assert.equal(s.bars.length, 1);
  assert.equal(s.bars[0].section, 'a=b');
});

test('a song with impossible values is refused', () => {
  const s = () => JSON.parse(JSON.stringify({ id: 'x', ...read('time: 4/4\nbar 1\nR: C5/1\nL: C3/1') }));
  assert.ok(cleanSong(s()));
  const a = s(); a.bars[0].R[0][0].n[0].o = 1e9;
  const b = s(); b.bars[0].R[0][0].tup = 'x';
  assert.equal(cleanSong(a), null);
  assert.equal(cleanSong(b), null);
});
