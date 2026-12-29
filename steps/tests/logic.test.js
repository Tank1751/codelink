import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, clock, isDay, phase, readDay, readNumber, readPush, standings, streak } from '../server/logic.js';

test('days', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-30', -1), '2026-03-29');
  assert.ok(isDay('2028-02-29'));
  for (const bad of ['2026-02-29', '2026-13-01', '26-1-1', '', null, 5, '2026-01-01T00']) assert.ok(!isDay(bad), String(bad));
  assert.deepEqual(clock(Date.parse('2026-06-30T22:30:00Z'), 'Europe/Berlin'), { today: '2026-07-01', hour: 0 });
});

test('step counts as phones write them', () => {
  const cases = { '8123': 8123, '8,123': 8123, '8.123': 8123, '8 123': 8123, '8\u202f123': 8123, "8'123": 8123, '8123.4': 8123, '8123,6': 8124, '8.123,4': 8123, '12,345.6 count': 12346, '8123 Schritte': 8123, '0': 0, '1,234,567': 1234567 };
  for (const [k, v] of Object.entries(cases)) assert.equal(readNumber(k), v, k);
  assert.equal(readNumber(8123.4), 8123);
  for (const bad of ['', 'abc', '-5', 'NaN', '1e5', null, {}, -1, Infinity]) assert.equal(readNumber(bad), null, String(bad));
});

test('dates as iPhones write them', () => {
  const same = ['2026-12-29T00:00:00+01:00', '2026-12-29', '29. Dez 2026 um 00:00', '29.12.2026, 00:00', '29 Dec 2026 at 00:00', 'Dec 29, 2026 at 12:00 AM', '29. Dezember 2026', 'December 29, 2026'];
  for (const s of same) assert.equal(readDay(s), '2026-12-29', s);
  assert.equal(readDay('3. Mär. 2026 um 00:00'), '2026-03-03');
  for (const bad of ['12/29/2026', '29/12/2026', 'yesterday', '', '2026-02-31', '31 Feb 2026']) assert.equal(readDay(bad), null, bad);
});

test('Shortcut: several days, the cut-off oldest day is ignored', () => {
  const r = readPush({ steps: '900\n8,100\n3,000', dates: '2026-03-01T00:00:00+01:00\n2026-03-02T00:00:00+01:00\n2026-03-03T00:00:00+01:00' }, '2026-03-03');
  assert.deepEqual(r, [{ day: '2026-03-02', steps: 8100 }, { day: '2026-03-03', steps: 3000 }]);
});

test('Shortcut: ungrouped samples are added up per day', () => {
  const r = readPush({ steps: '100\n200\n50', dates: '2026-03-03T08:00:00+01:00\n2026-03-03T09:00:00+01:00\n2026-03-02T09:00:00+01:00' }, '2026-03-03');
  assert.deepEqual(r, [{ day: '2026-03-03', steps: 300 }, { day: '2026-03-02', steps: 50, cutOff: true }]);
});

test('Shortcut: a single number means today', () => {
  assert.deepEqual(readPush({ steps: '5,021' }, '2026-03-03'), [{ day: '2026-03-03', steps: 5021 }]);
  assert.deepEqual(readPush({ steps: 5021 }, '2026-03-03'), [{ day: '2026-03-03', steps: 5021 }]);
});

test('bad pushes explain themselves', () => {
  for (const [b, re] of [[null, /Nothing/], [{}, /no steps/], [{ steps: '1\n2' }, /no dates/], [{ steps: '1\n2', dates: '2026-03-03' }, /2 step counts but 1/], [{ steps: 'x', dates: '2026-03-03' }, /"x"/],
    [{ steps: '5', dates: '03/03/2026' }, /ISO 8601/], [{ steps: '900000', dates: '2026-03-03' }, /can't be right/], [{ days: [{ day: 'x', steps: 1 }] }, /makes no sense/], [{ days: [null] }, /makes no sense/]]) {
    assert.throws(() => readPush(b, '2026-03-03'), re);
  }
});

test('phases', () => {
  const c = { start: '2026-03-02', end: '2026-03-04' };
  const at = (today, hour = 9) => phase(c, { today, hour });
  assert.deepEqual([at('2026-03-01'), at('2026-03-02'), at('2026-03-04', 23), at('2026-03-05', 11), at('2026-03-05', 12), at('2026-03-06', 0)], ['soon', 'live', 'live', 'waiting', 'done', 'done']);
});

test('standings: ranks, ties and winners', () => {
  const c = { type: 'most', start: '2026-03-02', end: '2026-03-03', people: { a: { in: true }, b: { in: true }, c: { in: true }, d: { in: false } } };
  const data = { a: [5000, 100], b: [5000, 100], c: [10, 0] };
  const r = standings(c, (id, d) => ({ s: data[id][d === '2026-03-02' ? 0 : 1], m: false }), '2026-03-03');
  assert.deepEqual(r.people.map((p) => p.rank), [1, 1, 3]);
  assert.deepEqual(r.winners, ['a', 'b']);
  assert.equal(r.total, 10210);
  assert.deepEqual(standings(c, () => null, '2026-03-03').winners, []);
});

test('streak', () => {
  const run = (list, today, hour = 15) => streak((d) => list[d] ?? 0, () => 100, { today, hour });
  const l = { '2026-03-01': 100, '2026-03-02': 150, '2026-03-03': 20 };
  assert.equal(run(l, '2026-03-03'), 2);
  assert.equal(run({ ...l, '2026-03-03': 100 }, '2026-03-03'), 3);
  assert.equal(run(l, '2026-03-04', 11), 2, 'yesterday may still sync');
  assert.equal(run(l, '2026-03-04', 12), 0);
  assert.equal(run({}, '2026-03-04'), 0);
});
