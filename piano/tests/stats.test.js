// Counting mistakes, and finding the notes that keep slipping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { state, dayKey, importBackup } from '../js/store.js';
import { Tally, plain, troubles, parseNotes, rates, handRates, barRate, bestAndWorst, addTime, secondsOf, hushTrouble } from '../js/stats.js';
import { song } from './helpers.js';

globalThis.indexedDB ||= { open: () => ({}) };
const body = Array.from({ length: 6 }, (_, i) => `bar ${i + 1}\nR: C4/4 D4/4 E4/4 F4/4\nL: C3/1\n`).join('');
const fresh = (id = 's') => { const s = song(body, 'title: T\nkey: 0\ntime: 4/4\ntempo: 60\n'); s.id = id; state.stats = {}; return s; };
const things = (comp, hand = 'R') => comp.notes.filter((n) => n.hand === hand).map((n) => ({ t: n.t, notes: [n], bar: n.bar }));
/** Play everything; wrong: numbers of the notes that go wrong. */
const play = (tally, list, wrong = [], how = 'bad') => list.forEach((t, i) => tally.note(t, wrong.includes(i) ? how : 'ok'));

test('the same note wrong three times is offered, with its neighbours, in whole beats', () => {
  const s = fresh(); const comp = plain(s); const y = new Tally(s, comp); const list = things(comp);
  play(y, list, [6]); play(y, list, [6]);
  assert.deepEqual(troubles(s), []);
  play(y, list, [6]);
  const [x, more] = troubles(s);
  assert.equal(more, undefined);
  assert.deepEqual([x.keys, x.count, x.bars, x.hands], [['1.960'], 1, [1], 'R']);
  assert.deepEqual([x.from, x.to], [1920, 3840]); // four quarters around it
  assert.deepEqual(parseNotes(x.q, 6), { bars: [1], a: 0, b: 1920 });
  assert.deepEqual(troubles(s, { hands: { L: true } }), []); // nothing for the other hand
  for (let i = 0; i < 3; i++) play(y, list, []);
  assert.deepEqual(troubles(s), []); // learned
});
test('neighbours belong together, across a bar line too', () => {
  const s = fresh(); const comp = plain(s); const y = new Tally(s, comp); const list = things(comp);
  for (let i = 0; i < 3; i++) play(y, list, [3, 4, 14]);
  const t = troubles(s);
  assert.deepEqual(t.map((x) => x.keys), [['0.1440', '1.0'], ['3.960']]);
  assert.equal(t[0].q, '1.960-2.960');
  hushTrouble('s', t[0].keys);
  assert.equal(troubles(s, { quiet: true }).length, 1);
  assert.equal(troubles(s).length, 2);
});
test('unheard notes alone are never a tricky spot; many in a row are a pause', () => {
  const s = fresh(); const comp = plain(s); const y = new Tally(s, comp); const list = things(comp);
  for (let i = 0; i < 6; i++) play(y, list, [6], 'miss');
  assert.deepEqual(troubles(s), []);
  const before = rates('s').n;
  for (const t of list.slice(0, 9)) y.note(t, 'miss');
  y.stop();
  list.slice(0, 5).forEach((t) => y.note(t, 'miss')); y.note(list[5], 'ok');
  assert.equal(state.stats.s.days[dayKey()][1], 6 * 24 + 1);
  assert.equal(rates('s').wrong, 0);
  assert.equal(rates('s').unheard, 4);
  assert.ok(before);
});
test('wrong everywhere: only what stands out is offered', () => {
  const s = fresh(); const comp = plain(s); const y = new Tally(s, comp); const list = things(comp);
  for (let i = 0; i < 6; i++) list.forEach((t, k) => y.note(t, k === 9 || (k + i) % 2 ? 'bad' : 'ok'));
  assert.deepEqual(troubles(s).map((x) => x.keys), [['2.480']]);
});
test('numbers: hands, bars, parts, time', () => {
  const s = fresh(); const comp = plain(s); const y = new Tally(s, comp);
  const beat = things(comp).filter((t) => t.t % 1920); // the right hand alone
  for (let i = 0; i < 4; i++) { play(y, beat, [0]); play(y, things(comp, 'L')); }
  const h = handRates('s');
  assert.ok(h.R > 4 && h.L === 0);
  assert.ok(barRate('s', 0).rate > 20 && barRate('s', 1).rate === 0);
  const chunks = [{ n: 1, from: 0, to: 2 }, { n: 2, from: 3, to: 5 }];
  assert.deepEqual([bestAndWorst('s', chunks).best.c.n, bestAndWorst('s', chunks).worst.c.n], [2, 1]);
  addTime('s', 90); addTime('s', 0); assert.equal(secondsOf('s'), 90);
});
test('repeats count for the same bar; a change of bars forgets the places', () => {
  const s = fresh(); const comp = plain(s); const y = new Tally(s, comp);
  play(y, things(comp), [0]);
  s.bars.pop(); new Tally(s, plain(s));
  assert.deepEqual(state.stats.s.spots, {});
  assert.equal(state.stats.s.days[dayKey()][1], 24);
});
test('a wrong stretch of notes in the address does no harm', () => {
  for (const q of ['', 'x', '0.0-1.10', '3.0-2.0', '2.480-2.480', '1.0-7.0', '1.0-99.9', '1.-2.0']) assert.equal(parseNotes(q, 6), null, q);
});
