// The playing screen: moving sheet music, keyboard, transport, and the guided practice steps.
import { el, icon, iconBtn, btn, sheet, toast, seg, toggleRow, sheetOpen, vibrate, settle } from './ui.js';
import { state, saveSettings, logPractice } from './store.js';
import { compile, playOrder } from './model.js';
import { ScoreView, readTheme } from './score.js';
import { KeysView } from './keys.js';
import { Engine } from './engine.js';
import { Sound } from './sound.js';
import { stepsFor, chunkState, markStep, speedOf, nextUp, progressOf, noteWaits } from './practice.js';
import { saveProgress } from './store.js';
import { chunksOf, back, go, barsText } from './app.js';
import { drawPrint } from './songprint.js';
import { reasonText, leadIn, isCalm } from './analyze.js';
import { midi } from './midi.js';
import { mic } from './mic.js';

const sound = new Sound();
let waiting = false; // "Wait for me" stays on from part to part
const watch = (r) => { const [a, b] = r.split(': '); return (b ? `${b} (${a})` : a).toLowerCase(); };
const pct = (v) => `${Math.round(v * 100)}%`;

export function openPlayer(song, params) {
  const S = state.settings;
  const { chunks } = chunksOf(song);
  let chunk = chunks[+params.get('chunk') - 1] || null;
  if (chunk?.sameAs) chunk = chunks[chunk.sameAs - 1];
  if (chunk?.empty) chunk = null;
  const guided = !!chunk;
  const listen = !guided && params.get('listen') === '1';
  // Parts are practised as written; the whole song follows its repeat signs.
  const comp = compile(song, playOrder(song, !guided && song.playRepeats !== false));
  const hasHand = { R: comp.notes.some((n) => n.hand === 'R'), L: comp.notes.some((n) => n.hand === 'L') };

  const eng = new Engine(sound);
  Object.assign(eng.opts, { backing: S.backing, style: S.style || (isCalm(comp) ? 'pad' : 'band'), click: S.click, notes: listen ? 'all' : S.notes, countIn: S.countIn, loop: guided });
  const canvas = el('canvas.score');
  const kcanvas = el('canvas.keys');
  const score = new ScoreView(canvas);
  const keys = new KeysView(kcanvas);
  score.fingers = S.fingers;
  score.zoom = S.zoom;
  keys.names = S.names;
  keys.key = song.key;
  keys.readTheme();

  // --- Controls ---
  const playB = iconBtn('play', 'Play', () => toggle(), 'playb');
  const prevB = iconBtn('prev', 'Back one note', () => step(-1), 'step');
  const nextB = iconBtn('next', 'Forward one note', () => step(1), 'step');
  const speedB = el('button.speed', { type: 'button', onclick: () => speedSheet() });
  speedB.setAttribute('aria-label', 'Speed');
  const handBtn = (h, label) => {
    const b = el(`button.hand.${h}`, { type: 'button', onclick: () => { const v = { ...eng.hands, [h]: !eng.hands[h] }; if (!v.R && !v.L) v[h === 'R' ? 'L' : 'R'] = true; setHands(v); } }, h);
    b.setAttribute('aria-label', label);
    return b;
  };
  const lh = handBtn('L', 'Left hand');
  const rh = handBtn('R', 'Right hand');
  const flag = (name, label, key) => {
    const b = iconBtn(name, label, () => { if (key === 'backing') eng.setBacking(!eng.opts.backing); else eng.opts[key] = !eng.opts[key]; S[key] = eng.opts[key]; saveSettings(); sync(); toast(`${label} ${eng.opts[key] ? 'on' : 'off'}${eng.opts.wait && eng.opts[key] ? ', but silent while the music waits for you' : ''}`, eng.opts.wait ? 2500 : 1200); }, 'flag');
    b.dataset.k = key;
    return b;
  };
  const bandB = flag('band', 'Backing music', 'backing');
  const clickB = flag('metro', 'Metronome', 'click');
  const waitB = iconBtn('mic', 'Wait for me', () => setWait(!eng.opts.wait), 'flag');
  waitB.dataset.k = 'wait';
  const moreB = iconBtn('more', 'More options', () => moreSheet());
  const title = el('button.ptitle', { type: 'button', onclick: () => partSheet() });
  const count = el('div.count', { hidden: true });
  const hint = el('div.hint', { hidden: true });
  const hardB = btn('Too hard', () => rate('hard'), 'ghost slim');
  const okB = btn('Got it', () => rate('ok'), 'slim', 'check');
  const guide = el('div.guide', { hidden: !guided }, hardB, okB);
  const strip = el('canvas.strip');
  strip.setAttribute('role', 'slider');
  strip.setAttribute('aria-label', 'Position in the song');

  const node = el('main.player',
    el('div.ptop', iconBtn('back', 'Back', () => back(`#/song/${song.id}`)), title, guide),
    el('div.pscore', canvas, count, hint),
    strip,
    el('div.pctl', el('div.grp.hands', lh, rh), el('div.grp.trans', prevB, playB, nextB), el('div.grp', speedB), el('div.grp', bandB, clickB, listen ? null : waitB, moreB)),
    kcanvas);
  if (guided) node.classList.add('guided');

  // --- Practice steps ---
  let steps = [];
  let st = null;
  let stepI = 0;
  let loops = 0;
  const reps = new Map();

  const bar = (i) => comp.bars[i];
  const rangeOf = (c) => [bar(c.from).t, bar(c.to).t + bar(c.to).len];

  function loadStep(autoplay) {
    steps = stepsFor(chunk, chunks[chunk.n - 2]);
    st = chunkState(song.id, chunk, steps.length);
    stepI = Math.min(st.step, steps.length - 1);
    if (st.status === 'due' || st.status === 'done') stepI = steps.findIndex((x) => x.hands === (chunk.R && chunk.L ? 'RL' : x.hands) && x.speed >= 0.8);
    applyStep(autoplay);
  }
  function applyStep(autoplay) {
    const s = steps[stepI];
    const [a, b] = rangeOf(chunk);
    const from = s.link ? bar(chunks[chunk.n - 2].from).t : s.hands.includes('R') ? leadIn(comp, chunk.from) : a;
    eng.pause();
    eng.setRange(from, b);
    score.range = [from, b];
    setHands({ R: s.hands.includes('R'), L: s.hands.includes('L') });
    setSpeed(speedOf(s, st));
    loops = 0;
    keys.fit(comp.notes.filter((n) => n.t >= from && n.t < b));
    sync();
    if (autoplay) eng.play();
  }
  let ratedAt = 0;
  function rate(result) {
    if (performance.now() - ratedAt < 800) return; // a double tap counts once
    ratedAt = performance.now();
    const wasLearned = st.status === 'done' || st.status === 'due';
    if (wasLearned) {
      if (result === 'ok') { markStep(song.id, chunk, steps, 'touch'); eng.pause(); partDone(true); return; }
      setSpeed(Math.max(0.3, eng.speed - 0.1));
      toast(`Slower: ${pct(eng.speed)}`);
      return;
    }
    vibrate(12);
    const before = stepI;
    const p = markStep(song.id, chunk, steps, result, eng.speed);
    st = { ...st, ...p };
    toast('', 1);
    if (result === 'hard') {
      setSpeed(speedOf(steps[stepI], p));
      const was = eng.playing;
      if (was) toast(`Slower: ${pct(eng.speed)}. Take your time.`); else showHint(`Slower: ${pct(eng.speed)}. Take your time.`);
      eng.pause();
      eng.seek(eng.range[0]);
      if (was) eng.play();
      loops = 0; sync();
      return;
    }
    if (p.done) { eng.pause(); partDone(); return; }
    const was = eng.playing;
    stepI = p.step;
    applyStep(false);
    const s = steps[stepI];
    showHint(before === stepI ? `Good. Now at ${pct(eng.speed)}` : `Next: ${s.label.toLowerCase()} at ${pct(eng.speed)}`);
    if (was) setTimeout(() => { if (!sheetOpen() && node.isConnected && !eng.playing) eng.play(); }, 900);
  }
  function partDone(again = false) {
    const next = nextUp(song.id, chunks);
    vibrate([15, 60, 25]);
    const c = el('canvas.print.big');
    const own = chunks.filter((x) => !x.empty && !x.sameAs);
    const stand = (x) => chunkState(song.id, x, stepsFor(x, chunks[x.n - 2]).length);
    const n = own.filter((x) => stand(x).part === 1).length;
    const refresh = next && stand(next).status === 'due';
    const s = sheet(`Part ${chunk.n} ${again ? 'refreshed' : 'learned'}`, [c,
      el('p', el('b', n === own.length ? 'You know every part now.' : `${n} of ${own.length} parts learned`)),
      el('p.muted', next ? `${refresh ? `Time to refresh part ${next.n}, which you learned a while ago` : `Up next: part ${next.n}`}, ${barsText(next)}. ${next.reasons.length ? `Watch for: ${watch(next.reasons[0])}.` : ''}` : 'That was the last one. Play the whole song from start to end.'),
      next ? btn(refresh ? `Refresh part ${next.n}` : 'Next part', () => openPart(next), 'wide', 'play') : btn('Play the whole song', () => go(`#/play/${song.id}`), 'wide', 'play'),
      btn('Stop for today', () => { s.close(); settle().then(() => back(`#/song/${song.id}`)); }, 'ghost wide')]);
    const still = again || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now() + 250;
    const paint = () => { // the new part fills with colour
      const k = still ? 1 : Math.max(0, Math.min(1, (performance.now() - t0) / 900));
      drawPrint(c, song, chunks, { grow: { id: chunk.id, k: 1 - (1 - k) ** 3 } });
      if (k < 1 && c.isConnected) requestAnimationFrame(paint);
    };
    requestAnimationFrame(paint);
  }
  const openPart = (c) => go(`#/play/${song.id}?chunk=${c.n}`, true);

  // --- State ---
  function setHands(h) {
    eng.setHands(h);
    score.hands = h;
    sync();
  }
  function setSpeed(v) {
    eng.setSpeed(Math.max(0.2, Math.min(1.5, Math.round(v * 100) / 100)));
    sync();
  }
  function sync() {
    playB.innerHTML = icon(eng.playing ? 'pause' : 'play', 28);
    playB.setAttribute('aria-label', eng.playing ? 'Pause' : 'Play');
    speedB.textContent = pct(eng.speed);
    for (const [b, h] of [[lh, 'L'], [rh, 'R']]) { b.setAttribute('aria-pressed', String(!!eng.hands[h])); b.disabled = !hasHand[h]; }
    node.classList.toggle('waits', eng.opts.wait);
    for (const b of [bandB, clickB, waitB]) b.setAttribute('aria-pressed', String(!!eng.opts[b.dataset.k]));
    title.replaceChildren(el('b', guided ? steps[stepI]?.label || '' : song.title),
      el('small', guided ? `Part ${chunk.n}, step ${stepI + 1}/${steps.length}${loops ? `, round ${loops + 1}` : ''}` : eng.range[0] > 0 || eng.range[1] < comp.end ? `Looping ${rangeText()}` : song.composer || 'Whole song'));
    if (eng.playing) hint.hidden = true;
  }
  const rangeText = () => {
    const a = comp.bars[comp.barAtTick(eng.range[0] + 1)].no;
    const b = comp.bars[comp.barAtTick(eng.range[1] - 1)].no;
    return a === b ? `bar ${a}` : `bars ${Math.max(1, a)}–${b}`;
  };
  function showHint(t) { hint.textContent = t; hint.hidden = false; }

  let began = 0;
  let lock = null;
  let warnedSilent = false;
  async function goBig() {
    if (!S.landscape || !matchMedia('(pointer: coarse)').matches) return;
    try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* fine without */ }
    try { await screen.orientation?.lock?.('landscape'); } catch { /* not supported */ }
  }
  async function toggle() {
    if (!eng.playing) {
      goBig();
      if (opening) return; // the microphone is just being opened
      if (eng.opts.wait && !midi.name && !mic.on) { // the microphone was closed while the app was in the background
        await sound.unlock();
        const wrong = await openMic();
        if (!node.isConnected) { mic.close(); return; }
        if (wrong) { setWait(false); toast(wrong, 4500); return; }
      }
    }
    eng.toggle();
  }
  eng.on.state = async () => {
    if (eng.playing) {
      began = performance.now();
      if (!lock) { try { const l = await navigator.wakeLock?.request('screen'); if (eng.playing && node.isConnected) lock = l; else l?.release(); } catch { /* battery saver */ } }
      if (!warnedSilent && !eng.opts.backing && !eng.opts.click && eng.opts.notes === 'off') warnedSilent = true;
    } else {
      keepWaits();
      if (began) logPractice((performance.now() - began) / 1000);
      began = 0;
      lock?.release?.(); lock = null;
      keysAt = null;
    }
    sync();
  };
  eng.on.speed = () => (ramp && eng.speed < ramp - 0.001 ? Math.min(ramp, Math.round((eng.speed + 0.05) * 100) / 100) : 0);
  eng.on.blocked = () => { toast('The sound could not start. Close other apps that play sound, then tap again.', 4500); sync(); };
  sound.onlost = () => { if (eng.playing) { eng.pause(); showHint('Paused. Tap to go on.'); } };
  mic.onlost = () => {
    if (!eng.opts.wait || midi.name) return;
    eng.pause();
    showHint('The microphone stopped. Tap to try again.');
  };
  midi.onchange = () => {
    if (midi.name) mic.close(); // the cable knows better
    if (midi.name || !eng.opts.wait || mic.on) return;
    eng.pause(); eng.opts.wait = waiting = false;
    keys.held.clear(); keys.wrong.clear(); keys.draw();
    sync();
    toast('The piano was disconnected.');
  };
  eng.on.loop = () => {
    loops++;
    sync();
  };
  eng.on.finish = () => {
    sync();
    if (guided) return;
    if (listen) { showHint('Tap to hear it again'); return; }
    const sp = progressOf(song.id);
    sp.last = Date.now();
    sp.plays = (sp.plays || 0) + 1;
    saveProgress();
    const next = nextUp(song.id, chunks);
    const s = sheet('Played to the end', [
      el('p.muted', eng.opts.wait ? 'Every note found. Now try it without waiting, at a slow speed.' : `That was ${pct(eng.speed)} speed${eng.speed < 1 ? '. Ready for a little faster?' : eng.speed > 1 ? ', faster than the real thing. Well done.' : ', full speed. Well done.'}`),
      judged(),
      btn('Play again', () => { s.close(); settle().then(() => eng.play()); }, 'wide', 'play'),
      eng.opts.wait ? btn('Play without waiting', () => { s.close(); settle().then(() => setWait(false)).then(() => eng.play()); }, 'ghost wide') : eng.speed < 1 ? btn(`Try ${pct(Math.min(1, eng.speed + 0.1))}`, () => { setSpeed(Math.min(1, eng.speed + 0.1)); s.close(); settle().then(() => eng.play()); }, 'ghost wide') : null,
      next ? btn('Practice in parts', () => openPart(next), 'ghost wide') : null]);
  };

  // --- Note by note ---
  function step(d) {
    if (d > 0 && eng.playing && eng.opts.wait) { eng.accept(true); return; }
    const o = eng.step(d);
    if (!o) return;
    sync();
    if (eng.opts.notes !== 'off') sound.unlock().then(() => o.notes.filter((n) => eng.hears(n.hand)).forEach((n) => sound.note(sound.now + 0.01, n.midi, 0.6)));
  }

  // --- Dragging and tapping the music ---
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, moved: false, was: eng.playing, tick: eng.tick };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 9) return;
    if (!drag.moved) { drag.moved = true; eng.pause(); drag.tick = comp.secToTick(eng.sec); }
    eng.seek(drag.tick - dx / score.pxPerTick);
  });
  const endDrag = (cancelled) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.moved) { if (!cancelled) toggle(); return; }
    // Land on the nearest beat so playing starts cleanly.
    const tk = comp.secToTick(eng.sec);
    const b = comp.bars[Math.max(0, comp.barAtTick(tk))];
    const bt = 1920 / b.time[1];
    eng.seek(Math.min(eng.range[1] - 1, b.t + Math.round((tk - b.t) / bt) * bt));
    if (d.was) eng.play();
  };
  canvas.addEventListener('pointerup', () => endDrag(false));
  canvas.addEventListener('pointercancel', () => endDrag(true));

  let slide = null;
  const stripTick = (e) => { const r = strip.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * comp.end; };
  strip.addEventListener('pointerdown', (e) => { strip.setPointerCapture(e.pointerId); slide = { x: e.clientX, moved: false, was: eng.playing }; });
  strip.addEventListener('pointermove', (e) => {
    if (!slide || (!slide.moved && Math.abs(e.clientX - slide.x) < 6)) return;
    if (!slide.moved) { slide.moved = true; eng.pause(); hint.hidden = true; }
    const b = comp.bars[Math.max(0, comp.barAtTick(stripTick(e)))];
    eng.seek(b.t);
  });
  strip.addEventListener('pointerup', (e) => {
    const s = slide; slide = null;
    if (!s) return;
    if (!s.moved) tapStrip(e); else if (s.was) eng.play();
  });
  strip.addEventListener('pointercancel', () => { slide = null; });
  function tapStrip(e) {
    const was = eng.playing;
    const tk = stripTick(e);
    if (guided && (tk < eng.range[0] || tk >= eng.range[1])) { toast('You are practicing one part. Use "Play all" to jump around.'); return; }
    const b = comp.bars[Math.max(0, comp.barAtTick(tk))];
    eng.seek(b.t);
    if (was) eng.play();
  }
  function drawStrip() {
    const r = strip.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(3, devicePixelRatio || 1);
    if (strip.width !== Math.round(r.width * dpr)) { strip.width = Math.round(r.width * dpr); strip.height = Math.round(r.height * dpr); }
    const c = strip.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, r.width, r.height);
    const T = score.theme;
    const x = (t) => (t / comp.end) * r.width;
    const y = r.height / 2;
    c.fillStyle = T.soft;
    c.fillRect(0, y - 1.5, r.width, 3);
    c.fillStyle = T.ink;
    c.globalAlpha = 0.25;
    if (score.range) c.fillRect(x(score.range[0]), y - 3, x(score.range[1]) - x(score.range[0]), 6);
    c.globalAlpha = 0.85;
    const a = eng.range[0];
    c.fillRect(x(a), y - 1.5, Math.max(0, x(Math.max(a, eng.tick)) - x(a)), 3);
    c.globalAlpha = 1;
    c.beginPath(); c.arc(Math.max(5, Math.min(r.width - 5, x(Math.max(a, eng.tick)))), y, 5, 0, 7); c.fill();
  }

  // --- Sheets ---
  let ramp = 0;
  let autoLoop = false; // loop was switched on by choosing bars, not by hand
  let loopRow = null;
  function speedSheet() {
    const big = el('b.bigpct', pct(eng.speed));
    const sl = el('input.range', { type: 'range', min: 30, max: 120, step: 5, oninput: () => put(sl.value / 100) });
    sl.value = Math.round(eng.speed * 100);
    sl.setAttribute('aria-label', 'Speed in percent');
    const chips = seg([[1, 'Full'], [0.8, '80%'], [0.6, '60%'], [0.4, '40%']], eng.speed, (v) => put(v), 'Speed');
    const bpm = el('small');
    const put = (v) => { setSpeed(v); big.textContent = pct(eng.speed); sl.value = Math.round(eng.speed * 100); chips.set(eng.speed); bpm.textContent = `${Math.round(song.tempo * eng.speed)} beats per minute`; };
    put(eng.speed);
    sheet('Speed', [el('div.speedbig', big, bpm), chips, sl,
      toggleRow('Speed up every round', 'Adds 5% each time a loop repeats, up to full speed', !!ramp, (v) => { ramp = v ? 1 : 0; if (v && !eng.opts.loop) { eng.opts.loop = true; toast('Loop is on'); } })]);
  }
  function moreSheet() {
    const save = (k) => (v) => { S[k] = v; if (k in eng.opts) eng.opts[k] = v; saveSettings(); sync(); };
    sheet('Playing options', [
      el('div.lab', el('span', 'Backing music'), seg([['band', 'Band'], ['pad', 'Soft chords'], ['beat', 'Drums']], eng.opts.style, (v) => { S.style = v; saveSettings(); eng.setStyle(v); if (!eng.opts.backing) { eng.setBacking(true); save('backing')(true); } }, 'Backing music')),
      el('div.lab', el('span', 'Piano notes from the phone'), seg([['off', 'Off'], ['other', 'Other hand'], ['all', 'Both hands']], eng.opts.notes, save('notes'), 'Piano notes')),
      toggleRow('Count-in', 'One bar of clicks before the music starts', eng.opts.countIn, save('countIn')),
      guided ? null : (loopRow = toggleRow('Loop', 'Start again at the end', eng.opts.loop, (v) => { eng.opts.loop = v; autoLoop = false; })),
      guided ? null : barsRow(),
      toggleRow('Finger numbers', null, S.fingers, (v) => { save('fingers')(v); score.fingers = v; score.relayout(); }),
      el('div.lab', el('span', 'Space between notes'), seg([[0.8, 'Tight'], [1, 'Normal'], [1.35, 'Wide']], S.zoom, (v) => { S.zoom = v; saveSettings(); score.zoom = v; score.relayout(); }, 'Space between notes')),
      el('div.lab', el('span', 'Note names on the keys'), seg([['off', 'None'], ['c', 'Only C'], ['all', 'All']], S.names, (v) => { S.names = v; saveSettings(); keys.names = v; keys.draw(); }, 'Note names'))]);
  }
  function barsRow() {
    const n = comp.bars.length;
    const opt = (sel) => comp.bars.map((b, i) => el('option', { value: i, selected: i === sel }, (b.no ? String(b.no) : 'Upbeat') + (comp.order.indexOf(b.bi) < i ? ' (repeat)' : '')));
    const cur = [comp.barAtTick(eng.range[0] + 1), comp.barAtTick(eng.range[1] - 1)];
    const a = el('select.field', { onchange: () => put(true) }, opt(cur[0]));
    const b = el('select.field', { onchange: () => put(false) }, opt(cur[1]));
    a.setAttribute('aria-label', 'From bar'); b.setAttribute('aria-label', 'To bar');
    const put = (first) => {
      if (+a.value > +b.value) { if (first) b.value = a.value; else a.value = b.value; }
      const x = comp.bars[+a.value]; const z = comp.bars[+b.value];
      const all = +a.value === 0 && +b.value === n - 1;
      eng.setRange(x.t, z.t + z.len);
      score.range = all ? null : [x.t, z.t + z.len];
      if (!all) { if (!eng.opts.loop) autoLoop = true; eng.opts.loop = true; } else if (autoLoop) { eng.opts.loop = false; autoLoop = false; }
      if (loopRow) loopRow.querySelector('input').checked = eng.opts.loop;
      keys.fit(comp.notes.filter((m) => m.t >= x.t && m.t < z.t + z.len));
      sync();
    };
    return el('div.lab', el('span', 'Only these bars'), el('div.row.tight', a, el('span.muted', 'to'), b));
  }
  function partSheet() {
    if (!guided) { back(`#/song/${song.id}`); return; }
    eng.pause();
    const list = el('div.steps', steps.map((s, i) => el(`button.stepb${i === stepI ? '.on' : ''}${i < st.step ? '.did' : ''}`, { type: 'button', onclick: () => { box.close(); settle().then(() => { stepI = i; st.ease = 0; st.step = i; const p = progressOf(song.id).chunks[chunk.id]; if (p && !p.done) { p.step = i; p.ease = 0; saveProgress(); } else if (!p) { progressOf(song.id).chunks[chunk.id] = { step: i, ease: 0, last: Date.now() }; saveProgress(); } st.status = p?.done ? 'done' : 'going'; applyStep(false); }); } },
      el('b', s.label), el('small', pct(s.speed)), i < st.step ? el('span', { html: icon('check', 18) }) : null)));
    const box = sheet(`Part ${chunk.n}, ${barsText(chunk)}`, [el('p.muted.tight', chunk.reasons.length ? `${reasonText(chunk.reasons)}.` : 'Nothing tricky in this part.'), list]);
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  // --- Wait for me: a connected piano tells us, otherwise the microphone listens ---
  let opening = false;
  const openMic = async () => { opening = true; try { return await mic.open(sound.ctx); } finally { opening = false; } };
  async function setWait(on) {
    if (opening) return;
    eng.pause();
    if (!on) { eng.opts.wait = waiting = false; mic.close(); sync(); toast('Wait for me off', 1200); return; }
    if (!midi.name && !S.micKnown) {
      const s = sheet('Wait for me', [
        el('p', 'The music stops at each note and goes on when you play it. Take all the time you need.'),
        el('p.muted', 'The phone listens through its microphone, so put it close to the piano. It is best with one hand at a time. In thick chords it can miss a note or let a wrong one pass. If it gets stuck, play again or tap the arrow next to Play.'),
        el('p.muted', 'Nothing is recorded or sent anywhere. Backing music is silent while it listens.'),
        btn('Turn on', () => { S.micKnown = true; saveSettings(); s.close(); settle().then(() => setWait(true)); }, 'wide', 'mic')]);
      return;
    }
    if (!midi.name) {
      await sound.unlock();
      const wrong = await openMic();
      if (wrong || !node.isConnected) { if (!node.isConnected) mic.close(); else toast(wrong, 4500); sync(); return; }
    }
    eng.opts.wait = waiting = true;
    sync();
    showHint(midi.name ? 'Tap to start. The music waits for your keys.' : 'Tap to start. The music waits until it hears you.');
  }
  const waits = new Map(); // bar in the song -> [seconds waited, times]
  eng.on.target = (b, late, skipped) => {
    const w = waits.get(comp.bars[b].bi) || waits.set(comp.bars[b].bi, [0, 0]).get(comp.bars[b].bi);
    if (late > 15) return; // went away for a while
    w[0] += Math.min(6, late); w[1]++;
  };
  const keepWaits = () => { noteWaits(song.id, waits); waits.clear(); };
  let aim = null;
  let since = 0;
  const listening = setInterval(() => {
    if (!eng.playing || !eng.opts.wait) { aim = null; return; }
    const t = eng.aim;
    if (!t) return;
    if (t !== aim) { aim = t; since = performance.now(); if (mic.on) mic.ear.expect(t.need); }
    if (midi.name || !mic.on) return;
    if (mic.hear()) { eng.accept(); return; }
    if (performance.now() - since > 7000) {
      since = performance.now() + 20000;
      toast(!mic.heard && mic.level < 0.01 ? 'I can hardly hear anything. Is the phone close to the piano?' : 'Still waiting for this note. Play it again, or tap the arrow to go on.', 4000);
    }
  }, 25);

  // --- Connected piano ---
  const hits = new Map(); // bar index -> [right, wrong]
  midi.listener = (m, down) => {
    if (down) keys.held.add(m); else { keys.held.delete(m); keys.wrong.delete(m); }
    if (down && eng.playing) {
      let r = eng.press(m);
      if (!r && !eng.opts.wait) {
        const near = comp.onsets.filter((o) => Math.abs(comp.tickToSec(o.t) - eng.pos()) < 0.3 * eng.speed + 0.05);
        if (near.length) r = { ok: near.some((o) => o.notes.some((n) => n.midi === m)), bar: near[0].notes[0].bar };
      }
      if (r) {
        const h = hits.get(r.bar) || hits.set(r.bar, [0, 0]).get(r.bar);
        h[r.ok ? 0 : 1]++;
        if (!r.ok) keys.wrong.add(m);
      }
    }
    keys.draw();
  };
  function judged() {
    if (!hits.size) return null;
    let ok = 0; let no = 0;
    for (const [a, b] of hits.values()) { ok += a; no += b; }
    const worst = [...hits].filter((x) => x[1][1] > 1).sort((a, b) => b[1][1] - a[1][1]).slice(0, 3).map(([k]) => comp.bars[k].no);
    hits.clear();
    return el('p', `${Math.round((ok / Math.max(1, ok + no)) * 100)}% of your notes were right.${worst.length ? ` Most slips: bar ${worst.join(', ')}.` : ''}`);
  }

  // --- Frame loop ---
  let raf = 0;
  let keysAt = null;
  let lastDraw = '';
  function frame() {
    raf = requestAnimationFrame(frame);
    const tick = eng.tick;
    const c = eng.count;
    if (c) { count.hidden = false; if (count.textContent !== String(c.n)) { count.textContent = c.n; count.classList.remove('pop'); void count.offsetWidth; count.classList.add('pop'); } } else if (!count.hidden) { count.hidden = true; count.textContent = ''; }
    const sig = `${tick.toFixed(1)}|${eng.playing}|${eng.hands.R}${eng.hands.L}|${score.w}x${score.h}|${score.zoom}${score.fingers}|${score.range}|${score.theme.paper}`;
    if (sig === lastDraw) return;
    lastDraw = sig;
    score.draw(tick, { active: true });
    drawStrip();
    updateKeys(tick, !!c);
  }
  function updateKeys(tick, counting) {
    const at = comp.onsets.length ? tick : 0;
    const now = new Map();
    const next = new Map();
    let nextT = null;
    for (const o of comp.onsets) {
      if (o.t > at + 1920 * 2) break;
      if (o.t >= eng.range[1]) break;
      for (const n of o.notes) {
        if (n.t + n.dur <= eng.range[0] + 1) continue; // over before this part begins
        if (!eng.hands[n.hand]) continue;
        if (n.t <= at + 1 && n.t + n.dur - Math.min(60, n.dur * 0.15) > at && !counting) now.set(n.midi, { hand: n.hand, finger: n.finger });
        else if (Math.max(n.t, eng.range[0]) > at + 1 && (nextT == null || Math.max(n.t, eng.range[0]) === nextT)) { nextT = Math.max(n.t, eng.range[0]); next.set(n.midi, { hand: n.hand, finger: n.finger }); }
      }
    }
    keys.set(now, next);
  }

  const onResize = () => { score.resize(); keys.resize(); lastDraw = ''; };
  const onHide = () => { if (document.hidden) { eng.pause(); mic.close(); } };
  const onKey = (e) => {
    if (sheetOpen() || e.target.closest?.('input,select,textarea')) return;
    if (e.key === ' ') { e.preventDefault(); toggle(); }
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
  };
  const ro = new ResizeObserver(onResize);

  return {
    node,
    shown() {
      score.theme = readTheme();
      score.setSong(comp);
      eng.load(comp);
      eng.opts.wait = waiting && !listen;
      if (guided) {
        loadStep(false);
        const first = !Object.keys(progressOf(song.id).chunks).length;
        showHint(first ? 'Tap to start. It loops until you tap "Got it".' : 'Tap to start');
      } else {
        const last = state.settings.speeds?.[song.id];
        keys.fit(comp.notes);
        setHands({ R: hasHand.R || !hasHand.L, L: hasHand.L });
        setSpeed(listen ? 1 : last || 0.8);
        const spot = +params.get('spot');
        if (params.has('spot') && !listen && song.bars[spot]) { // one slow spot: that bar with its neighbours, round and round
          const k = Math.max(0, comp.order.indexOf(spot));
          const x = bar(Math.max(0, k - 1)); const z = bar(Math.min(comp.bars.length - 1, k + 1));
          eng.setRange(x.t, z.t + z.len);
          score.range = [x.t, z.t + z.len];
          eng.opts.loop = autoLoop = true;
          setSpeed(Math.min(eng.speed, 0.6));
          keys.fit(comp.notes.filter((n) => n.t >= x.t && n.t < z.t + z.len));
          sync();
        }
        showHint(listen ? 'Tap to hear the song' : 'Tap to start. Drag to move.');
      }
      ro.observe(canvas);
      ro.observe(kcanvas);
      document.addEventListener('visibilitychange', onHide);
      addEventListener('keydown', onKey);
      frame();
    },
    close() {
      cancelAnimationFrame(raf);
      eng.pause();
      if (!guided && !listen && !params.has('spot')) { (S.speeds ||= {})[song.id] = eng.speed; saveSettings(); }
      clearInterval(listening);
      if (!/^#\/play\//.test(location.hash)) { mic.close(); waiting = false; }
      midi.listener = null;
      midi.onchange = null;
      mic.onlost = null;
      sound.onlost = null;
      ro.disconnect();
      document.removeEventListener('visibilitychange', onHide);
      removeEventListener('keydown', onKey);
      if (!/^#\/play\//.test(location.hash)) {
        try { screen.orientation?.unlock?.(); } catch { /* fine */ }
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      }
    },
  };
}
