import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { server, setClock, freeClock } from './harness.js';

after(freeClock);
const person = (st, who) => st.members.find((m) => m.id === who.id);

test('starting, joining and getting back in', async () => {
  const s = server();
  assert.equal((await s.get('hello')).claimed, false);
  const { Ann, Ben } = await s.crew('Ann', 'Ben');
  assert.equal((await s.get('hello')).claimed, true);
  assert.equal((await s.post('create', { group: 'x', name: 'Eve' })).status, 409);
  assert.equal((await s.post('join', { code: 'wrong', name: 'Eve' })).status, 404);
  assert.equal((await s.post('join', { code: s.invite, name: ' ben ' })).status, 409, 'same name');
  for (const name of ['', '   ', '\u202e', 'x'.repeat(21), 5, null]) assert.equal((await s.post('join', { code: s.invite, name })).status, 400, String(name));
  const st = await s.get('state', Ann.token);
  const cookie = st.cookie.split(';')[0];
  assert.match(st.cookie, /HttpOnly.*Secure/);
  assert.equal((await s.get('session', null, { cookie })).token, Ann.token);
  assert.equal((await s.get('session', null, { cookie: 'stepoff=abc' })).token, null);
  assert.equal((await s.get('state', 'nope')).status, 401);
  assert.equal((await s.get('state')).status, 401);
  assert.ok(!JSON.stringify(await s.state(Ann.token)).includes(Ben.token), 'nobody sees tokens of others');
  assert.ok(!JSON.stringify(await s.state(Ann.token)).includes(Ben.push));
});

test('synced and typed steps', async () => {
  const s = server();
  const { Ann } = await s.crew('Ann');
  const day = async () => person(await s.state(Ann.token), Ann).days['2026-03-02'];
  await s.walk(Ann, { '2026-03-02': 4000 });
  assert.deepEqual(await day(), { s: 4000, m: false });
  await s.post('steps', { day: '2026-03-02', steps: 6000 }, Ann.token);
  assert.deepEqual(await day(), { s: 6000, m: true });
  await s.walk(Ann, { '2026-03-02': 7000 });
  assert.deepEqual(await day(), { s: 7000, m: false });
  await s.walk(Ann, { '2026-03-02': 0 });
  assert.equal((await day()).s, 7000, 'a zero never wipes steps');
  s.restart();
  assert.equal((await day()).s, 7000, 'survives a restart');
  await s.post('steps', { day: '2026-03-02', steps: null }, Ann.token);
  for (const [d, n] of [['2026-03-03', 5], ['2026-02-10', 5], ['x', 5], ['2026-03-02', -1], ['2026-03-02', 1.5], ['2026-03-02', 200001], ['2026-03-02', '5']]) {
    assert.equal((await s.post('steps', { day: d, steps: n }, Ann.token)).status, 400, `${d} ${n}`);
  }
});

test('push codes only push', async () => {
  const s = server();
  const { Ann } = await s.crew('Ann');
  assert.equal((await s.get('state', Ann.push)).status, 401);
  assert.equal((await s.post('push', { days: [] }, Ann.push)).status, 200, 'code in the header');
  assert.equal((await s.post(`push/${Ann.token}`, { steps: '5' })).status, 401);
  assert.equal((await s.post('push', { steps: '5' })).status, 401);
  const bad = await s.post(`push/${Ann.push}`, 'not json');
  assert.equal(bad.ok, false);
  assert.ok((await s.state(Ann.token)).me.problem);
  await s.post(`push/${Ann.push}`, { steps: '5' });
  assert.equal((await s.state(Ann.token)).me.problem, '');
  await s.post('push/reset', {}, Ann.token);
  assert.equal((await s.post(`push/${Ann.push}`, { steps: '5' })).status, 401);
});

test('a battle from start to a fixed result', async () => {
  const s = server();
  const { Ann, Ben } = await s.crew('Ann', 'Ben');
  await s.post('challenges', { type: 'battle', start: '2026-03-02', end: '2026-03-03', people: [Ben.id] }, Ann.token);
  await s.walk(Ann, { '2026-03-02': 5000 });
  await s.walk(Ben, { '2026-03-02': 4000 });
  let c = (await s.state(Ben.token)).challenges[0];
  assert.deepEqual([c.phase, c.people[0].id, c.canEdit], ['live', Ann.id, false]);
  setClock('2026-03-04T08:00:00Z');
  await s.walk(Ben, { '2026-03-03': 1500 });
  c = (await s.state(Ann.token)).challenges[0];
  assert.deepEqual([c.phase, c.winners[0]], ['waiting', Ben.id], 'late steps count until noon');
  setClock('2026-03-04T11:00:00Z'); // noon in Berlin
  await s.walk(Ann, { '2026-03-03': 9000 });
  c = (await s.state(Ann.token)).challenges[0];
  assert.deepEqual([c.phase, c.winners, c.total], ['done', [Ben.id], 10500], 'nothing changes the result afterwards');
  assert.equal(person(await s.state(Ann.token), Ann).days['2026-03-03'].s, 9000);
  assert.equal((await s.post(`challenges/${c.id}`, { end: '2026-03-09' }, Ann.token)).status, 409);
  assert.equal((await s.post(`challenges/${c.id}/join`, {}, Ann.token)).status, 409);
});

test('daily goal with personal goals, and team goal', async () => {
  const s = server();
  const { Ann, Ben } = await s.crew('Ann', 'Ben');
  const make = (b, t = Ann.token) => s.post('challenges', { start: '2026-03-02', end: '2026-03-03', people: [Ben.id], ...b }, t);
  await make({ type: 'goal', target: 8000, goals: { [Ben.id]: 3000 } });
  await make({ type: 'group', target: 20000 });
  await s.walk(Ann, { '2026-03-02': 8000 }); await s.walk(Ben, { '2026-03-02': 3100 });
  const goal = (await s.state(Ann.token)).challenges.find((c) => c.type === 'goal');
  assert.equal((await s.post(`challenges/${goal.id}/goal`, { goal: 4000 }, Ben.token)).status, 200);
  setClock('2026-03-03T10:00:00Z');
  assert.equal((await s.post(`challenges/${goal.id}/goal`, { goal: 3000 }, Ben.token)).status, 409);
  await s.walk(Ann, { '2026-03-03': 8001 }); await s.walk(Ben, { '2026-03-03': 4000 });
  setClock('2026-03-05T10:00:00Z');
  const st = await s.state(Ann.token);
  assert.deepEqual(st.challenges.find((c) => c.type === 'goal').winners, [Ann.id]);
  const team = st.challenges.find((c) => c.type === 'group');
  assert.deepEqual([team.total, team.winners.length], [23101, 2]);
  assert.equal(person(st, Ann).streak, 0);
});

test('bad challenges are refused', async () => {
  const s = server();
  const { Ann, Ben } = await s.crew('Ann', 'Ben');
  const ok = { type: 'most', start: '2026-03-02', end: '2026-03-08', people: [Ben.id] };
  for (const b of [{ type: 'x' }, { start: '2026-03-01' }, { end: '2026-03-01' }, { end: '2026-09-01' }, { start: '2026-08-01', end: '2026-08-02' }, { people: ['zz'] }, { type: 'battle', people: [] }, { type: 'battle', people: [Ann.id] },
    { type: 'goal' }, { type: 'goal', target: 1 }, { type: 'group', target: '5000' }, { title: 'x'.repeat(41) }, { title: 5 }, { type: 'goal', target: 5000, goals: { [Ben.id]: -1 } }]) {
    assert.equal((await s.post('challenges', { ...ok, ...b }, Ann.token)).status, 400, JSON.stringify(b));
  }
  assert.equal((await s.state(Ann.token)).challenges.length, 0);
  await s.post('challenges', ok, Ann.token);
  const { id } = (await s.state(Ann.token)).challenges[0];
  assert.equal((await s.post(`challenges/${id}/delete`, {}, Ben.token)).status, 403);
  assert.equal((await s.post(`challenges/${id}/delete`, {}, Ann.token)).challenges.length, 0);
});

test('private steps stay private, and need a yes', async () => {
  const s = server();
  const { Ann, Ben, Cat } = await s.crew('Ann', 'Ben', 'Cat');
  await s.post('me', { share: false }, Ben.token);
  await s.walk(Ben, { '2026-03-02': 4321 });
  assert.ok(!JSON.stringify(await s.state(Ann.token)).includes('4321'));
  assert.equal(person(await s.state(Ben.token), Ben).days['2026-03-02'].s, 4321);
  assert.equal((await s.post('react', { scope: 'today', to: Ben.id, emoji: '🔥' }, Ann.token)).status, 403);
  await s.post('challenges', { type: 'most', start: '2026-03-02', end: '2026-03-08', people: [Ben.id, Cat.id] }, Ann.token);
  let c = (await s.state(Ann.token)).challenges[0];
  assert.deepEqual([c.people.length, c.asked], [2, [Ben.id]]);
  assert.ok(!JSON.stringify(c).includes('4321'));
  await s.post(`challenges/${c.id}/join`, {}, Ben.token);
  c = (await s.state(Ann.token)).challenges[0];
  assert.equal(c.people[0].total, 4321);
  await s.post('challenges', { type: 'battle', start: '2026-03-02', end: '2026-03-08', people: [Ben.id] }, Ann.token);
  const b = (await s.state(Ben.token)).challenges.find((x) => x.type === 'battle');
  assert.equal((await s.post(`challenges/${b.id}/join`, {}, Cat.token)).status, 403);
  assert.equal((await s.post(`challenges/${b.id}/leave`, {}, Ben.token)).challenges.length, 1, 'declining removes the battle');
});

test('reactions', async () => {
  const s = server();
  const { Ann, Ben } = await s.crew('Ann', 'Ben');
  const r = (b, t = Ann.token) => s.post('react', { scope: 'today', to: Ben.id, emoji: '🔥', ...b }, t);
  assert.equal((await r()).reactions.today[Ben.id][Ann.id], '🔥');
  assert.equal((await r({ emoji: '👏' })).reactions.today[Ben.id][Ann.id], '👏');
  assert.deepEqual((await r({ emoji: null })).reactions, {});
  assert.equal((await r({ to: Ann.id })).status, 400);
  assert.equal((await r({ emoji: '<b>' })).status, 400);
  assert.equal((await r({ scope: 'nope' })).status, 404);
  await r();
  setClock('2026-03-03T10:00:00Z');
  assert.equal((await s.state(Ann.token)).reactions.today, undefined, 'a new day starts clean');
});

test('goal changes do not rewrite old streaks', async () => {
  const s = server();
  const { Ann } = await s.crew('Ann');
  await s.walk(Ann, { '2026-03-01': 10000, '2026-03-02': 10000 });
  setClock('2026-03-03T10:00:00Z');
  await s.post('me', { goal: 15000 }, Ann.token);
  assert.equal(person(await s.state(Ann.token), Ann).streak, 2);
  assert.equal((await s.post('me', { goal: 100 }, Ann.token)).status, 400);
});

test('looking after the group', async () => {
  const s = server();
  const { Ann, Ben, Cat } = await s.crew('Ann', 'Ben', 'Cat');
  assert.equal((await s.post('group', { name: 'x' }, Ben.token)).status, 403);
  assert.equal((await s.post(`members/${Ann.id}/link`, {}, Ben.token)).status, 403);
  assert.equal((await s.post(`members/${Ben.id}/link`, {}, Ann.token)).token, Ben.token);
  assert.equal((await s.post('group', { shortcut: 'javascript:alert(1)' }, Ann.token)).status, 400);
  assert.equal((await s.post('group', { shortcut: 'https://www.icloud.com/shortcuts/abc123' }, Ann.token)).status, 200);
  const old = s.invite;
  await s.post('newinvite', {}, Ann.token);
  assert.equal((await s.get(`invite/${old}`)).status, 404);
  await s.post('challenges', { type: 'battle', start: '2026-03-02', end: '2026-03-08', people: [Ben.id] }, Ann.token);
  await s.post('challenges', { type: 'most', start: '2026-03-02', end: '2026-03-08', people: [Ben.id, Cat.id] }, Ann.token);
  await s.walk(Ben, { '2026-03-02': 777 });
  const st = await s.post(`members/${Ben.id}/remove`, {}, Ann.token);
  assert.deepEqual(st.challenges.map((c) => c.type), ['most']);
  assert.ok(!JSON.stringify(st).includes('Ben'));
  assert.equal((await s.get('state', Ben.token)).status, 401);
  assert.equal((await s.walk(Ben, { '2026-03-02': 5 })).status, 401);
  await s.post('leave', {}, Ann.token);
  assert.equal(person(await s.state(Cat.token), Cat).admin, true, 'someone always looks after the group');
  await s.post('leave', {}, Cat.token);
  assert.equal((await s.get('hello')).claimed, false, 'the last one out deletes everything');
});

test('a retry after a lost answer does not make a second copy', async () => {
  const s = server();
  const key = 'k'.repeat(20);
  const first = await s.post('create', { group: 'G', name: 'Ann', key });
  assert.equal((await s.post('create', { group: 'G', name: 'Ann', key })).token, first.token);
  const code = (await s.state(first.token)).group.invite;
  const ben = await s.post('join', { code, name: 'Ben', key: 'b'.repeat(20) });
  assert.equal((await s.post('join', { code, name: 'Ben', key: 'b'.repeat(20) })).token, ben.token);
  const c = { type: 'most', start: '2026-03-02', end: '2026-03-03', people: [], key: 'c'.repeat(20) };
  await s.post('challenges', c, ben.token);
  assert.equal((await s.post('challenges', c, ben.token)).challenges.length, 1);
  await s.post('leave', {}, ben.token);
  assert.equal((await s.get('state', (await s.post('join', { code, name: 'Ben', key: 'b'.repeat(20) })).token)).status, 200, 'an old key never brings back a dead link');
});

test('a corrected iPhone count can go down, a cut-off day cannot', async () => {
  const s = server();
  const { Ann } = await s.crew('Ann');
  const push = (o) => s.post(`push/${Ann.push}`, { steps: Object.values(o).join('\n'), dates: Object.keys(o).map((d) => d + 'T00:00:00+01:00').join('\n') });
  await push({ '2026-02-26': 1, '2026-02-27': 20000, '2026-02-28': 18000, '2026-03-02': 9000 });
  await push({ '2026-02-26': 1, '2026-02-27': 10000, '2026-02-28': 9000, '2026-03-02': 4500 });
  let d = person(await s.state(Ann.token), Ann).days;
  assert.deepEqual([d['2026-02-27'].s, d['2026-02-28'].s, d['2026-03-02'].s, d['2026-02-26']], [10000, 9000, 4500, undefined]);
  await push({ '2026-03-01': 8000 });
  await push({ '2026-03-01': 300, '2026-03-02': 4600 });
  d = person(await s.state(Ann.token), Ann).days;
  assert.deepEqual([d['2026-03-01'].s, d['2026-03-02'].s], [8000, 4600]);
});

test('more days need a new yes from private people', async () => {
  const s = server();
  const { Ann, Ben } = await s.crew('Ann', 'Ben');
  await s.post('me', { share: false }, Ben.token);
  let c = (await s.post('challenges', { type: 'most', start: '2026-03-02', end: '2026-03-03', people: [Ben.id] }, Ann.token)).challenges[0];
  await s.post(`challenges/${c.id}/join`, {}, Ben.token);
  c = (await s.post(`challenges/${c.id}`, { title: 'x' }, Ann.token)).challenges[0];
  assert.deepEqual(c.asked, []);
  c = (await s.post(`challenges/${c.id}`, { end: '2026-05-01' }, Ann.token)).challenges[0];
  assert.deepEqual([c.asked, c.people.length], [[Ben.id], 1]);
});

test('personal goals survive leaving, and late joiners can set one', async () => {
  const s = server();
  const { Ann, Ben, Cat } = await s.crew('Ann', 'Ben', 'Cat');
  const { id } = (await s.post('challenges', { type: 'goal', target: 5000, start: '2026-03-02', end: '2026-03-08', people: [Ben.id], goals: { [Ben.id]: 2000 } }, Ann.token)).challenges[0];
  setClock('2026-03-04T10:00:00Z');
  await s.post(`challenges/${id}/leave`, {}, Ben.token);
  let c = (await s.post(`challenges/${id}/join`, {}, Ben.token)).challenges[0];
  assert.deepEqual([c.people.find((p) => p.id === Ben.id).goal, c.goalOpen, c.asked], [2000, false, []]);
  c = (await s.post(`challenges/${id}/join`, {}, Cat.token)).challenges[0];
  assert.equal(c.goalOpen, true);
  assert.equal((await s.post(`challenges/${id}/goal`, { goal: 3000 }, Cat.token)).status, 200);
  setClock('2026-03-05T10:00:00Z');
  assert.equal((await s.post(`challenges/${id}/goal`, { goal: 1000 }, Cat.token)).status, 409);
});

test('names that would confuse are refused, and unaccepted battles vanish', async () => {
  const s = server();
  const { Ann, Ben } = await s.crew('Ann', 'Ben');
  for (const name of ['You', 'Be\u200bn', 'BEN']) assert.ok((await s.post('me', { name }, Ann.token)).status >= 400, name);
  await s.post('me', { share: false }, Ben.token);
  await s.post('challenges', { type: 'battle', start: '2026-03-02', end: '2026-03-02', people: [Ben.id] }, Ann.token);
  setClock('2026-03-03T08:00:00Z');
  assert.equal((await s.state(Ann.token)).challenges.length, 0);
});

test('the offline copy knows every file of the page', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const web = new URL('../web/', import.meta.url);
  const sw = readFileSync(new URL('sw.js', web), 'utf8');
  for (const dir of ['js', 'css', 'fonts']) for (const f of readdirSync(new URL(dir, web))) if (!f.endsWith('.txt')) assert.ok(sw.includes(`/${dir}/${f}`), f);
});
