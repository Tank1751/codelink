// Following the player: first note starts the music, waiting, checking against the beat, speed keys, and the practice plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Coach, speedKeys } from '../js/coach.js';
import { Engine } from '../js/engine.js';
import { compile } from '../js/model.js';
import { midi } from '../js/midi.js';
import { state } from '../js/store.js';
import { stepsFor, planOf, chunkState, markStep, speedOf, nextUp, nextGoal, raiseGoal, noteKey, hardKeys, mixNext } from '../js/practice.js';
import { drillSong } from '../js/drill.js';
import { song } from './helpers.js';

globalThis.indexedDB ||= { open: () => ({}) }; // nothing is really saved here
const settle = () => new Promise((ok) => setTimeout(ok, 2));

/** Two bars of quarter notes at 60 bpm, a piano by cable, and a clock that is moved by hand. */
async function table(mode, { loop = false, body = 'bar 1\nR: C4/4 D4/4 E4/4 F4/4\n' } = {}) {
  midi.name = 'Test';
  const snd = { now: 10, latency: 0, unlock: async () => true, begin() {}, stop() {}, mute() {}, cutBacking() {}, click() {}, note() {}, band() {} };
  const eng = new Engine(snd);
  Object.assign(eng.opts, { loop, countIn: false });
  eng.load(compile(song(body, 'title: T\nkey: 0\ntime: 4/4\ntempo: 60\n'), [0]));
  clearInterval(eng.timer);
  const log = [];
  const rounds = [];
  const c = new Coach(eng, snd, {
    busy: () => c.open, go: () => log.push('go'), begin: () => log.push('begin'), speed: (d) => log.push(`speed ${d}`),
    ok: (t) => log.push(`ok ${[...t.notes].map((n) => n.midi)}`), bad: (t) => log.push(`bad ${t.notes[0].midi}`), wrong: (m) => log.push(`wrong ${m}`),
    key: () => {}, round: (r) => rounds.push({ ...r }),
  });
  c.keys = [96, 95];
  c.set(mode);
  const run = async (sec) => { for (let t = 0; t < sec - 1e-9; t += 0.025) { snd.now += 0.025; if (eng.playing) { clearInterval(eng.timer); eng.pump(); } c.tick(); } await settle(); };
  const press = async (m) => { c.press(m); await settle(); clearInterval(eng.timer); };
  return { snd, eng, c, log, rounds, run, press, end() { eng.pause(); clearInterval(eng.timer); midi.name = ''; } };
}

test('the right first note starts the music, a wrong one does not', async () => {
  for (const mode of ['wait', 'keep']) {
    const t = await table(mode);
    await t.run(0.5);
    await t.press(62);
    await t.press(71);
    assert.equal(t.eng.playing, false);
    assert.deepEqual(t.log, []); // searching for the first key is not a mistake
    await t.press(60);
    assert.equal(t.eng.playing, true, mode);
    assert.deepEqual(t.log, ['begin', 'ok 60']);
    t.end();
  }
});

test('waiting: only the right key goes on, however long it takes', async () => {
  const t = await table('wait');
  await t.run(0.1); await t.press(60);
  await t.run(20);
  assert.equal(t.eng.targets[0].notes[0].midi, 62);
  await t.press(64); await t.press(50);
  assert.equal(t.eng.targets[0].notes[0].midi, 62);
  await t.press(62); await t.run(0.05);
  assert.equal(t.eng.targets[0].notes[0].midi, 64);
  assert.deepEqual(t.log.slice(2), ['wrong 64', 'wrong 50', 'ok 62']);
  t.end();
});

test('waiting: a round is reported once, with its slips', async () => {
  const t = await table('wait', { loop: true });
  await t.run(0.1); await t.press(60); await t.run(1); await t.press(62); await t.run(1); await t.press(61); await t.press(64); await t.run(1); await t.press(65); await settle();
  assert.equal(t.rounds.length, 1);
  assert.deepEqual([t.rounds[0].n, t.rounds[0].ok, t.rounds[0].bad], [4, 3, 1]);
  await t.run(0.3); await t.press(60); await t.run(0.1); // the next round
  assert.equal(t.eng.targets[0].notes[0].midi, 62);
  t.end();
});

test('keeps going: right, wrong and missed notes are told apart', async () => {
  const t = await table('keep', { loop: true });
  await t.run(0.1); await t.press(60);
  await t.run(1.05); await t.press(62); // a little late is fine
  await t.run(0.95); await t.press(63); // wrong instead of E4
  await t.run(2.6); // F4 not played at all; the next round has begun
  assert.deepEqual(t.log, ['begin', 'ok 60', 'ok 62', 'wrong 63', 'bad 64']);
  assert.deepEqual(t.rounds, [{ n: 4, ok: 2, bad: 1, hard: 0 }]);
  assert.equal(t.eng.playing, true);
  t.end();
});

test('keeps going: a wrong key put right at once counts as right', async () => {
  const t = await table('keep', { loop: true });
  await t.run(0.1); await t.press(60); await t.run(1); await t.press(61); await t.run(0.1); await t.press(62); await t.run(1);
  assert.ok(t.log.includes('ok 62') && !t.log.includes('bad 62'));
  t.end();
});

test('back at the start after a pause, the first note is expected again, not the one it stopped at', async () => {
  for (const mode of ['wait', 'keep']) {
    const t = await table(mode, { loop: true });
    await t.run(0.1); await t.press(60); await t.run(1); await t.press(62); await t.run(0.1);
    t.eng.pause(); t.eng.seek(0); // what "Too hard" does
    await t.run(0.1);
    assert.deepEqual([...t.c.aim.need], [60], mode);
    await t.press(60);
    assert.equal(t.eng.playing, true);
    t.end();
  }
});

test('paused during the last note, the first note starts it over', async () => {
  const t = await table('keep', { loop: true });
  await t.run(0.1); await t.press(60); await t.run(3.3);
  t.eng.pause();
  await t.run(0.1);
  assert.deepEqual([...(t.c.aim?.need || [])], [60]);
  t.end();
});

test('only whole rounds count as rounds', async () => {
  for (const mode of ['wait', 'keep']) {
    const t = await table(mode, { loop: true });
    await t.run(0.1); await t.press(60); await t.run(1); await t.press(62); await t.run(1); t.eng.pause(); await t.run(0.1);
    await t.press([...t.c.aim.need][0]); await t.run(0.1); if (mode === 'wait') { await t.run(1); await t.press(65); }
    await t.run(2.8);
    assert.ok(t.rounds.length >= 1 && t.rounds[0].part, `${mode} ${JSON.stringify(t.rounds)}`);
    t.end();
  }
});

test('a key pressed in the very moment the music starts does no harm', async () => {
  const t = await table('keep');
  await t.run(0.1);
  await t.eng.play(); clearInterval(t.eng.timer); // by a tap; the coach has not looked yet
  t.c.press(61); t.c.press(60);
  t.end();
});

test('the two highest keys change the speed and never count as mistakes', async () => {
  assert.deepEqual([speedKeys(61), speedKeys(88), speedKeys(76), speedKeys(49)], [[96, 95], [108, 107], [103, 101], [84, 83]]);
  const t = await table('wait');
  await t.run(0.1); await t.press(96); await t.press(95);
  assert.deepEqual(t.log, ['speed 1', 'speed -1']);
  assert.equal(t.eng.playing, false);
  t.c.open = true;
  await t.press(96); await t.press(95); await t.press(60);
  assert.deepEqual(t.log.slice(2), ['go']); // with a sheet open the highest key means "go on"
  t.end();
});

test('parts climb from 40% to the goal in steps of 5%, then count as learned', () => {
  state.progress = {}; state.settings.goal = 0.8;
  const c = { id: 'x', n: 1, level: 2, R: true, L: true };
  const chunks = [c];
  const seen = [];
  for (let i = 0; i < 60; i++) {
    const steps = planOf('s', c, chunks);
    const st = chunkState('s', c, steps);
    if (st.status === 'done') break;
    const s = steps[st.step];
    seen.push(`${s.hands}${Math.round(speedOf(s, st) * 100)}`);
    markStep('s', c, steps, 'up', speedOf(s, st));
  }
  assert.deepEqual(seen, ['R40', 'R45', 'R50', 'R55', 'R60', 'L40', 'L45', 'L50', 'L55', 'L60', ...[40, 45, 50, 55, 60, 65, 70, 75, 80].map((v) => `RL${v}`)]);
  assert.equal(nextUp('s', chunks), null);
  // flawless rounds go up by 10%
  const q = markStep('t', c, planOf('t', c, chunks), 'leap', 0.4);
  assert.equal(speedOf(stepsFor(c, null)[0], q), 0.5);
  assert.equal(nextGoal('s'), 0.9);
  raiseGoal('s'); // the whole song is known: now the parts may get faster
  assert.equal(chunkState('s', c, planOf('s', c, chunks)).status, 'faster');
  assert.equal(nextUp('s', chunks), c);
  assert.equal(chunkState('s', c, planOf('s', c, chunks)).part, 1); // still learned
  let steps = planOf('s', c, chunks);
  assert.equal(speedOf(steps[0], chunkState('s', c, steps)), 0.8);
  markStep('s', c, steps, 'up', 0.8); markStep('s', c, steps, 'up', 0.85);
  assert.equal(chunkState('s', c, planOf('s', c, chunks)).status, 'done');
});

test('progress from the first version is kept', () => {
  state.progress = { s: { last: 1, chunks: { a: { done: true, step: 6, ease: 0, last: Date.now() }, b: { step: 3, ease: 0, last: Date.now() }, c: { step: 1, ease: 0.1, last: Date.now() } } } };
  const c = (id, n) => ({ id, n, level: 2, R: true, L: true });
  const chunks = [c('a', 1), c('b', 2), c('c', 3)];
  const st = chunks.map((x) => chunkState('s', x, planOf('s', x, chunks)));
  assert.deepEqual(st.map((x) => [x.status, x.step]), [['done', 6], ['going', 2], ['going', 1]]);
  for (const x of st.slice(1)) assert.ok(speedOf(stepsFor(chunks[1], null)[x.step], x) >= 0.3);
});

test('one tricky key stands out, an all-round beginner has none', () => {
  state.keys = {};
  for (let i = 0; i < 6; i++) for (const m of [60, 62, 64, 65]) noteKey(m, 'R', true);
  assert.deepEqual(hardKeys(), []);
  state.keys = {};
  for (let i = 0; i < 6; i++) for (const m of [60, 62, 64, 65, 67]) noteKey(m, 'R', m === 65);
  assert.deepEqual(hardKeys().map((k) => k.midi), [65]);
  assert.deepEqual(hardKeys(new Set([60, 62])), []); // not in this song
  for (let i = 0; i < 8; i++) noteKey(65, 'R', false);
  assert.deepEqual(hardKeys(), []); // practised away
});

test('exercises are playable and full of the tricky keys', () => {
  state.keys = { 65: { hand: 'R', n: 1, bad: 1 }, 51: { hand: 'L', n: 1, bad: 1 }, 68: { hand: 'R', n: 1, bad: 1 } };
  for (const ks of [[65], [65, 68], [51, 65], [61], [21], [108]]) for (const key of [-7, -3, 0, 2, 7]) for (let i = 0; i < 20; i++) {
    const s = drillSong(ks, key);
    const comp = compile(s, s.bars.map((_, k) => k));
    assert.equal(comp.end, 8 * 1920);
    assert.ok(comp.notes.filter((n) => ks.includes(n.midi)).length >= 8, `${ks} in ${key}`);
    assert.ok(comp.notes.every((n) => Math.abs(n.midi - ks[0]) < 25 && n.finger));
    for (const n of comp.notes) assert.equal(n.hand, state.keys[ks.find((k) => Math.abs(k - n.midi) < 8)]?.hand || n.hand);
  }
});

test('a mix never repeats the same part at once', () => {
  const chunks = ['a', 'b', 'c'].map((id, i) => ({ id, n: i + 1, level: 1, R: true, L: false }));
  state.progress = { s: { last: 1, chunks: Object.fromEntries(chunks.map((c) => [c.id, { done: true, top: 0.8, v: 2, step: 9, ease: 0, last: Date.now() }])) } };
  let now = 1;
  for (let i = 0; i < 50; i++) { const c = mixNext('s', chunks, now); assert.notEqual(c.n, now); now = c.n; }
});
