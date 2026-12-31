// The playing screen: moving sheet music, keyboard, transport, and the guided practice steps.
import { el, icon, iconBtn, btn, sheet, toast, seg, toggleRow, sheetOpen, vibrate, settle, plural } from './ui.js';
import { state, saveSettings, saveKeys, saveStats, logPractice } from './store.js';
import { Tally, plain, troubles, parseNotes, hushTrouble, sayTrouble, addTime } from './stats.js';
import { compile, playOrder, barNo } from './model.js';
import { ScoreView, readTheme } from './score.js';
import { KeysView } from './keys.js';
import { Engine } from './engine.js';
import { Sound } from './sound.js';
import { planOf, chunkState, markStep, speedOf, nextUp, progressOf, noteWaits, noteKey, goalOf, nextGoal, raiseGoal, mixNext, judge } from './practice.js';
import { saveProgress } from './store.js';
import { chunksOf, back, go, barsText, troubleRow } from './app.js';
import { drawPrint } from './songprint.js';
import { reasonText, leadIn, isCalm } from './analyze.js';
import { midi } from './midi.js';
import { mic } from './mic.js';
import { Coach, speedKeys } from './coach.js';
import { parseBars, formatBars, sayBars, sayChoice, keepChoice, choicesOf, shiftBars } from './bars.js';
import { cellGrid, barGrid, barsOf } from './picker.js';
import { stretches, likeText } from './repeats.js';
import { drawPage } from './page.js';
import { Through, saveRun, lastRun } from './through.js';
import { reportSheet } from './report.js';

const sound = new Sound();
const watch = (r) => { const [a, b] = r.split(': '); return (b ? `${b} (${a})` : a).toLowerCase(); };
const pct = (v) => `${Math.round(v * 100)}%`;
const cap = (t) => t[0].toUpperCase() + t.slice(1);
let held = false; // a bar was held: letting go is not a tap, even though the page has changed meanwhile
let onPaper = false; // the still sheet music stays open while changing bars
let carry = null; // what goes along when switching to other bars while playing: { hash, speed, hands, at, play }

/** home: the song an exercise belongs to; the exercise itself is not kept anywhere. */
export function openPlayer(song, params, home = null) {
  const S = state.settings;
  const { chunks } = chunksOf(song);
  let chunk = chunks[+params.get('chunk') - 1] || null;
  if (chunk?.sameAs) chunk = chunks[chunk.sameAs - 1];
  if (chunk?.empty) chunk = null;
  const guided = !!chunk;
  const mixing = guided && params.get('mix') === '1';
  const from = carry?.hash === location.hash ? carry : null;
  carry = null;
  // Bars of one's own choice, round and round; or one slow spot with its neighbours.
  const spot = params.has('spot') && song.bars[+params.get('spot')] ? +params.get('spot') : null;
  // Only a few notes that keep slipping, from beat to beat.
  let notes = !guided && !home ? parseNotes(params.get('notes'), song.bars.length) : null;
  const chosen = guided || home ? [] : notes ? notes.bars : spot != null ? [spot - 1, spot, spot + 1].filter((i) => song.bars[i]) : parseBars(params.get('bars'), song.bars.length);
  const own = chosen.length ? chosen : null;
  const listen = !guided && !own && params.get('listen') === '1';
  // The whole song at one's own speed; the app notes which bars go wrong.
  const through = !guided && !own && !home && !listen && params.get('through') === '1';
  if (params.get('sheet') === '1') onPaper = true;
  if (home || listen || through) onPaper = false;
  // Parts are practised as written; the whole song follows its repeat signs.
  const all = compile(song, playOrder(song, !guided && song.playRepeats !== false));
  const comp = own ? compile(song, own, true) : all;
  if (notes) {
    const z = comp.bars[comp.bars.length - 1];
    notes.range = [comp.bars[0].t + notes.a, Math.min(comp.end, z.t + notes.b)];
    if (!comp.notes.some((n) => n.t >= notes.range[0] && n.t < notes.range[1])) notes = null; // the song has changed since
  }
  const cameFrom = notes && from?.ret; // where to go on afterwards
  const written = home || listen ? null : plain(song);
  const tally = written && new Tally(song, comp);
  let run = through ? new Through(comp) : null;
  const hasHand = { R: comp.notes.some((n) => n.hand === 'R'), L: comp.notes.some((n) => n.hand === 'L') };

  const eng = new Engine(sound);
  Object.assign(eng.opts, { backing: S.backing, style: S.style || (isCalm(all) ? 'pad' : 'band'), click: S.click, notes: listen ? 'all' : S.notes, countIn: S.countIn, loop: guided || !!own || !!home });
  const canvas = el('canvas.score');
  const kcanvas = el('canvas.keys');
  const score = new ScoreView(canvas);
  const keys = new KeysView(kcanvas);
  score.fingers = S.fingers;
  score.zoom = S.zoom;
  const reps = home ? [] : stretches(song);
  score.reps = S.repeats ? reps : [];
  keys.names = S.names;
  keys.key = song.key;
  keys.readTheme();

  // --- Controls ---
  const playB = iconBtn('play', 'Play', () => toggle(), 'playb');
  const prevB = iconBtn('prev', 'Back one note', () => step(-1), 'step');
  const nextB = iconBtn('next', 'Forward one note', () => step(1), 'step');
  const speedB = el('button.speed', { type: 'button', onclick: () => speedSheet() });
  speedB.setAttribute('aria-label', 'Speed');
  const slowerB = iconBtn('minus', '5% slower', () => nudge(-1));
  const fasterB = iconBtn('plus', '5% faster', () => nudge(1));
  const handBtn = (h, label) => {
    const b = el(`button.hand.${h}`, { type: 'button', onclick: () => { const v = { ...eng.hands, [h]: !eng.hands[h] }; if (!v.R && !v.L) v[h === 'R' ? 'L' : 'R'] = true; if (guided) pickHands(v); else setHands(v); } }, h);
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
  const hearB = iconBtn('mic', 'Listen to me', () => hearSheet(), 'flag hear');
  const moreB = iconBtn('more', 'More options', () => moreSheet());
  const title = el('button.ptitle', { type: 'button', onclick: () => (guided ? partSheet() : home ? back(`#/song/${home.id}`) : barsSheet()) });
  const count = el('div.count', { hidden: true });
  const hint = el('div.hint', { hidden: true });
  const ladder = el('span.ladder', { hidden: true });
  const hardB = btn('Too hard', () => rate('hard'), 'ghost slim');
  const okB = btn('Got it', () => rate('ok'), 'slim', 'check');
  const doneB = btn('Done', () => leaveNotes(), 'slim', 'check');
  const guide = el('div.guide', { hidden: !guided && !notes && !through }, ...(through ? [btn('Finish', () => finishRun(), 'slim', 'check')] : notes ? [doneB] : [hardB, okB]));
  // Appears by itself when the same notes keep slipping; the music goes on underneath.
  const offer = el('div.offer', { hidden: true });
  const barsB = btn('Bars', () => barsSheet(), 'ghost slim barsb', 'loop');
  barsB.setAttribute('aria-label', 'Choose other bars');
  const sheetB = el('button.btn.ghost.slim.sheetb', { type: 'button', onclick: () => setPaper(!onPaper) });
  // Ordinary sheet music of what is being practised. Nothing moves and nothing listens.
  const page = el('div.pagebox', { tabIndex: 0, hidden: true });
  page.setAttribute('aria-label', 'Sheet music');
  const sizeBy = (f) => { S.paperSize = Math.max(0.6, Math.min(2, (S.paperSize || 1) * f)); saveSettings(); drawSheet(); };
  const sizes = el('div.sizes', iconBtn('minus', 'Smaller notes', () => sizeBy(1 / 1.12)), el('span', 'Size'), iconBtn('plus', 'Larger notes', () => sizeBy(1.12)));
  // Practice: the app listens and goes faster when it went well. Free play: it may listen too, but the speed stays and nothing interrupts.
  const modeB = seg([['practice', 'Practice'], ['free', 'Free play']], S.free ? 'free' : 'practice', (v) => switchMode(v), 'Mode');
  modeB.classList.add('mode');
  // Every bar in reach: a tap loops it, holding adds it, the arrows move the whole choice.
  const prevBars = iconBtn('back', 'Previous bars', () => moveBars(-1));
  const nextBars = iconBtn('right', 'Next bars', () => moveBars(1));
  const barList = el('div.barlist', { role: 'group' });
  barList.setAttribute('aria-label', 'Bars: tap one to loop it, hold to add one');
  const strip = el('canvas.strip');
  strip.setAttribute('role', 'slider');
  strip.setAttribute('aria-label', 'Position in the song');

  const node = el('main.player',
    el('div.ptop', iconBtn('back', 'Back', () => back(`#/song/${(home || song).id}`)), title, sizes, guide),
    el('div.pscore', canvas, page, count, ladder, el('div.pfoot', hint, offer)),
    el('div.prow', listen || through ? null : modeB, home || listen ? strip : el('div.barrow', prevBars, barList, nextBars), home || listen || through ? null : sheetB, home ? null : barsB),
    el('div.pctl', el('div.grp.hands', lh, rh), el('div.grp.trans', prevB, playB, nextB), el('div.grp.more', moreB), el('div.grp.spd', slowerB, speedB, fasterB), el('div.grp.tog', bandB, clickB, listen ? null : hearB)),
    kcanvas);
  if (guided) node.classList.add('guided');
  if (through) node.classList.add('through');

  // --- Practice steps ---
  let steps = [];
  let st = null;
  let stepI = 0;
  let loops = 0;

  const bar = (i) => comp.bars[i];
  const rangeOf = (c) => [bar(c.from).t, bar(c.to).t + bar(c.to).len];

  let known = 0; // clean rounds of this step while the music waited
  let asked = false; // "Waits" was chosen just now, so it waits here too
  let rough = 0;
  let aside = false; // one hand for a while, though the plan is further on
  function loadStep() {
    steps = planOf(song.id, chunk, chunks);
    st = chunkState(song.id, chunk, steps);
    stepI = Math.min(st.step, steps.length - 1);
    if (st.status === 'due' || st.status === 'done') stepI = Math.max(0, steps.findIndex((x) => !x.link && x.hands === (chunk.R && chunk.L ? 'RL' : x.hands)));
    applyStep();
  }
  function applyStep() {
    const s = steps[stepI];
    const [a, b] = rangeOf(chunk);
    const speed = eng.speed;
    const from = s.link ? bar(chunks[chunk.n - 2].from).t : s.hands.includes('R') ? leadIn(comp, chunk.from) : a;
    eng.pause();
    eng.setRange(from, b);
    score.range = [from, b];
    setHands({ R: s.hands.includes('R'), L: s.hands.includes('L') });
    setSpeed(aside ? Math.min(s.speed, speed) : speedOf(s, st));
    loops = known = rough = 0;
    asked = false;
    score.marks.clear();
    keys.fit(comp.notes.filter((n) => n.t >= from && n.t < b));
    arrange();
    sync();
  }
  /** Straight to any step; everything before it counts as done with. */
  function goStep(i) {
    const s = steps[i];
    aside = false;
    stepI = i;
    const ease = i < st.step ? 0 : Math.round((s.speed - s.from) * 100) / 100;
    st.ease = ease; st.step = i;
    const p = progressOf(song.id).chunks[chunk.id];
    if (p && !p.done) { p.step = i; p.ease = ease; } else if (!p) progressOf(song.id).chunks[chunk.id] = { step: i, ease, v: 2, last: Date.now() };
    saveProgress();
    st.status = p?.done ? st.status : 'going';
    applyStep();
  }
  /** R and L choose what to practise at any time: both hands at once, or one hand for a while. */
  function pickHands(v) {
    const hs = `${v.R ? 'R' : ''}${v.L ? 'L' : ''}`;
    const i = steps[st.step]?.hands === hs ? st.step : steps.findIndex((s) => !s.link && s.hands === hs);
    if (learned() || steps[stepI].faster || i < 0) { setHands(v); return; }
    const was = eng.playing;
    if (i > st.step) goStep(i);
    else { aside = i < st.step; stepI = i; applyStep(); }
    if (was && (!coach.listening || coach.passive)) eng.play();
    else showHint(coach.listening && !coach.passive ? `${steps[i].label} at ${pct(eng.speed)}. Your first note starts it.` : `${steps[i].label} at ${pct(eng.speed)}. Tap to start.`);
  }
  const learned = () => st.status === 'done' || st.status === 'due';
  let ratedAt = 0;
  /** 'ok' and 'hard' come from the buttons, 'leap', 'up' and 'down' from a round the app listened to. */
  function rate(result) {
    const byHand = result === 'ok' || result === 'hard';
    if (byHand) {
      if (performance.now() - ratedAt < 800) return; // a double tap counts once
      ratedAt = performance.now();
      vibrate(12);
    }
    const good = ['ok', 'leap', 'up'].includes(result);
    if (aside) {
      if (byHand && good) { pickHands({ R: steps[st.step].hands.includes('R'), L: steps[st.step].hands.includes('L') }); return; }
      setSpeed(Math.max(0.3, Math.min(steps[stepI].speed, eng.speed + (good ? (result === 'leap' ? 0.1 : 0.05) : byHand ? -0.1 : -0.05))));
      toast(good ? `Well played. Now ${pct(eng.speed)}` : `Slower: ${pct(eng.speed)}. Take your time.`, 1600);
      return;
    }
    if (learned()) {
      if (good) {
        const due = st.status === 'due';
        markStep(song.id, chunk, steps, 'touch');
        st.status = 'done';
        if (mixing) { eng.pause(); nextMix(); return; }
        if (byHand) { nextPart(); return; }
        if (due) learnedNow('refreshed');
        return;
      }
      setSpeed(Math.max(0.3, eng.speed - (byHand ? 0.1 : 0.05)));
      toast(`Slower: ${pct(eng.speed)}`);
      return;
    }
    if (steps[stepI].faster && good && eng.speed < st.top - 0.001) { // taken slower for now: back up from there
      setSpeed(Math.min(st.top, eng.speed + (result === 'up' ? 0.05 : 0.1)));
      toast(`Good. Now ${pct(eng.speed)}`, 1600);
      return;
    }
    const before = stepI;
    const p = markStep(song.id, chunk, steps, result, eng.speed);
    const top = steps[stepI].faster && p.top < steps[stepI].speed; // a known part on its way to a higher speed
    st = { ...st, ...p, ease: steps[stepI].faster ? Math.max(0, steps[stepI].speed - p.top) : p.ease };
    toast('', 1);
    if (!good) {
      setSpeed(steps[stepI].faster ? Math.max(0.3, eng.speed - (byHand ? 0.1 : 0.05)) : speedOf(steps[stepI], p));
      const was = eng.playing;
      const say = `Slower: ${pct(eng.speed)}. Take your time.`;
      rough = 0;
      if (!byHand) { toast(say); return; }
      eng.pause();
      eng.seek(eng.range[0]);
      if (was && !coach.listening) { toast(say); eng.play(); } else showHint(coach.listening ? `Slower: ${pct(eng.speed)}. Your first note starts it.` : say);
      loops = 0; sync();
      return;
    }
    if (p.done && !top) {
      if (byHand || mixing) { eng.pause(); partDone(); return; }
      st.status = 'done';
      learnedNow(steps[stepI].faster ? `at ${pct(goalOf(song.id))}` : 'learned');
      return;
    }
    if (!byHand && (top || p.step === before)) { // the loop simply goes on, a little faster
      setSpeed(top ? p.top : speedOf(steps[stepI], p));
      toast(`${result === 'leap' ? 'Flawless' : 'Well played'}. Now ${pct(eng.speed)}`, 1600);
      return;
    }
    const was = eng.playing;
    stepI = top ? 0 : p.step;
    applyStep();
    if (top) setSpeed(p.top);
    const s = steps[stepI];
    showHint(before === stepI ? `Good. Now at ${pct(eng.speed)}` : `Next: ${s.label.toLowerCase()} at ${pct(eng.speed)}${coach.listening ? '. Your first note starts it.' : ''}`);
    if (was && !coach.listening) setTimeout(() => { if (!sheetOpen() && node.isConnected && !eng.playing) eng.play(); }, 900);
  }
  /** Learned while playing: say so and let the music go on. */
  function learnedNow(how) {
    vibrate([15, 60, 25]);
    sync();
    toast(`Part ${chunk.n} ${how}. "Next" at the top leads on.`, 4000);
  }
  /** On to what comes next, without asking. */
  function nextPart() {
    const c = nextUp(song.id, chunks);
    if (c && c !== chunk) openPart(c, eng.playing); else switchTo('', eng.playing);
  }
  function partDone() {
    vibrate([15, 60, 25]);
    if (mixing) { nextMix(); return; }
    const next = nextUp(song.id, chunks);
    const c = el('canvas.print.big');
    const own = chunks.filter((x) => !x.empty && !x.sameAs);
    const stand = (x) => chunkState(song.id, x, planOf(song.id, x, chunks));
    const n = own.filter((x) => stand(x).part === 1).length;
    const all = n === own.length;
    const status = next && stand(next).status;
    const goal = pct(goalOf(song.id));
    const does = status === 'due' ? `Refresh part ${next.n}` : status === 'faster' ? `Part ${next.n} up to ${goal}` : 'Next part';
    const primary = !next || (status === 'due' && all) ? ['Play the whole song', () => go(`#/play/${song.id}`)] : [does, () => openPart(next)];
    onHigh = primary[1];
    const s = sheet(`Part ${chunk.n} ${steps[0].faster ? `at ${goal}` : 'learned'}`, [c,
      el('p', el('b', !all ? `${n} of ${own.length} parts learned` : next && status === 'faster' ? `You know every part. Now they get faster, up to ${goal}.` : 'You know every part now.')),
      el('p.muted', next ? `${status === 'due' ? `Time to refresh part ${next.n}, which you learned a while ago` : `Up next: part ${next.n}`}, ${barsText(next)}. ${next.reasons.length ? `Watch for: ${watch(next.reasons[0])}.` : ''}` : `That was the last one. Play the whole song at ${goal} from start to end. More speed comes after that.`),
      highNote(),
      btn(primary[0], primary[1], 'wide', 'play'),
      troubleRow(home || song, comp),
      btn('Stop for today', () => { s.close(); settle().then(() => back(`#/song/${song.id}`)); }, 'ghost wide')], { onclose: () => { onHigh = null; } });
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now() + 250;
    const paint = () => { // the new part fills with colour
      const k = still ? 1 : Math.max(0, Math.min(1, (performance.now() - t0) / 900));
      drawPrint(c, song, chunks, { grow: { id: chunk.id, k: 1 - (1 - k) ** 3 } });
      if (k < 1 && c.isConnected) requestAnimationFrame(paint);
    };
    requestAnimationFrame(paint);
  }
  const openPart = (c, play = false) => {
    const hash = `#/play/${song.id}?chunk=${c.n}${mixing ? '&mix=1' : ''}`;
    carry = { hash, play };
    go(hash, true);
  };
  function nextMix() {
    const c = mixNext(song.id, chunks, chunk.n);
    if (c) { toast(`Good. Now part ${c.n}`, 1600); openPart(c); }
  }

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
  let byHandSpeed = false;
  /** Chosen by hand: climbing goes on from there. */
  function ownSpeed(v) {
    setSpeed(v);
    byHandSpeed = true;
    if (!guided || aside || learned() || steps[stepI].faster) return;
    st.ease = Math.max(0, Math.round((steps[stepI].speed - eng.speed) * 100) / 100);
    const p = progressOf(song.id).chunks[chunk.id];
    if (p && !p.done) { p.ease = st.ease; saveProgress(); }
  }
  function nudge(d) {
    ownSpeed(Math.max(0.3, Math.min(1.2, Math.round((eng.speed + d * 0.05) * 20) / 20)));
    if (ramp) ramp = Math.max(ramp, eng.speed);
    vibrate(8);
    toast(pct(eng.speed), 900);
  }
  function sync() {
    playB.innerHTML = icon(eng.playing ? 'pause' : 'play', 28);
    playB.setAttribute('aria-label', eng.playing ? 'Pause' : 'Play');
    speedB.textContent = pct(eng.speed);
    for (const [b, h] of [[lh, 'L'], [rh, 'R']]) { b.setAttribute('aria-pressed', String(!!eng.hands[h])); b.disabled = !hasHand[h]; }
    node.classList.toggle('waits', eng.opts.wait);
    modeB.set(S.free ? 'free' : 'practice');
    for (const [b, on] of [[bandB, eng.opts.backing], [clickB, eng.opts.click], [hearB, coach.listening && !coach.passive]]) b.setAttribute('aria-pressed', String(!!on));
    title.replaceChildren(el('b', guided ? steps[stepI]?.label || '' : own ? cap(notes ? sayBars(song, own) : sayChoice(song, own, chunks)) : song.title),
      el('small', guided ? (mixing ? `Mix, part ${chunk.n}` : `Part ${chunk.n}, step ${stepI + 1}/${steps.length}`) : home ? 'Tricky keys, a new tune each time' : through ? 'At your own speed' : notes ? 'Tricky notes' : own ? song.title : song.composer || 'Whole song'));
    if (guided) {
      climb();
      okB.replaceChildren(...(learned() ? [el('span', 'Next'), el('i', { html: icon('right', 18) })] : [el('i', { html: icon('check', 20) }), el('span', 'Got it')]));
    }
    if (guided) okB.setAttribute('aria-label', okB.textContent);
    showBars();
    if (eng.playing) hint.hidden = true;
  }
  function setPaper(v) {
    onPaper = v;
    if (v) { eng.pause(); hint.hidden = true; coach.reset(); }
    node.classList.toggle('paper', v);
    page.hidden = !v;
    sheetB.innerHTML = `<i>${icon(v ? 'play' : 'text', 20)}</i><span>${v ? 'Play' : 'Sheet'}</span>`;
    sheetB.setAttribute('aria-label', v ? 'Back to the moving music' : 'Sheet music that stands still');
    signAt = performance.now();
    if (v) { drawSheet(); const at = comp.bars[Math.max(0, comp.barAtTick(eng.tick + 1))]?.bi; if (!guided && !own) [...page.children].find((c) => +c.dataset.to >= at)?.scrollIntoView({ block: 'start' }); } else if (page.childElementCount) { onResize(); if (S.hear !== 'off') listenNow(); }
    sync();
    awake();
  }
  function drawSheet() {
    if (!onPaper) return;
    const last = lastRun(song);
    const s = guided && steps[stepI];
    drawPage(page, song, own || (guided ? barsOf({ from: s?.link ? chunks[chunk.n - 2].from : chunk.from, to: chunk.to }) : song.bars.map((_, i) => i)),
      { size: S.paperSize || 1, zoom: S.zoom, fingers: S.fingers, reps: S.repeats ? reps : [], weak: new Set(last?.weak), shaky: new Set(last?.shaky) });
  }
  // Practising from the still page counts too, as long as there is a sign of somebody.
  let signAt = 0;
  const paperTime = setInterval(() => {
    if (!onPaper || document.hidden) return;
    if (coach.ears === 'mic' && mic.level > 0.03) signAt = performance.now();
    if (performance.now() - signAt < 120000) { logPractice(5); addTime(song.id, 5); }
  }, 5000);
  page.addEventListener('pointerdown', () => { signAt = performance.now(); });

  /** The end of a play-through, or "Finish": which bars went wrong. */
  function finishRun() {
    eng.pause();
    if (!run || run.bars.size < 2) { showHint('Play at least two bars first.'); return; }
    saveRun(song, run.report());
    run = null;
    sync();
    reportSheet(song, chunks);
  }
  /** One rung per 5%, filled up to the speed right now. */
  function climb() {
    const s = steps[stepI];
    ladder.hidden = !s || learned() || s.speed - s.from < 0.04;
    if (ladder.hidden) return;
    const low = Math.min(s.from, eng.speed);
    const n = Math.round((s.speed - low) / 0.05) + 1;
    const at = Math.round((eng.speed - low) / 0.05);
    ladder.replaceChildren(...Array.from({ length: n }, (_, i) => el(i <= at ? 'i.on' : 'i')), el('em', pct(s.speed)));
    ladder.setAttribute('role', 'img');
    ladder.setAttribute('aria-label', `${pct(eng.speed)} on the way to ${pct(s.speed)}`);
  }
  function showHint(t) { hint.textContent = t; hint.hidden = false; }

  let began = 0;
  let heardAt = 0;
  let spent = 0;
  /** Practice time counts while music plays. If the app listens and hears nothing for long, nobody is practising. */
  function heardNow() {
    const now = performance.now();
    if (began) spent += Math.min(coach.listening && !coach.passive ? 60 : Infinity, (now - heardAt) / 1000);
    heardAt = now;
  }
  let lock = null;
  /** Keep the screen on while music plays or the app listens. */
  async function awake() {
    const want = () => node.isConnected && !document.hidden && (eng.playing || onPaper || (coach.listening && !coach.passive));
    if (!want()) { lock?.release?.(); lock = null; return; }
    if (lock && !lock.released) return;
    try { const l = await navigator.wakeLock?.request('screen'); if (want() && (!lock || lock.released)) lock = l; else l?.release(); } catch { /* battery saver */ }
  }
  async function goBig() {
    if (!S.landscape || !matchMedia('(pointer: coarse)').matches) return;
    try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* fine without */ }
    try { await screen.orientation?.lock?.('landscape'); } catch { /* not supported */ }
  }
  async function toggle() {
    if (onPaper) return;
    if (!eng.playing) {
      goBig();
      if (opening) return; // the microphone is just being opened
      if (hears() !== 'off' && !listen && !coach.ears) { // closed in the background, or not allowed to open without a tap
        await listenNow(true);
        if (!node.isConnected || eng.playing || coach.listening) return; // the first note starts it now
      }
    }
    eng.toggle();
  }
  eng.on.state = () => {
    if (eng.playing) { began = heardAt = performance.now(); spent = 0; if (own) progressOf(song.id).last = Date.now(); }
    else {
      keepWaits();
      if (began && !listen) { heardNow(); logPractice(spent); addTime((home || song).id, spent); }
      began = 0;
      tally?.stop();
      if (!listen) saveStats();
      keysAt = null;
    }
    awake();
    sync();
  };
  /** The app listens and decides about the speed. */
  const climbs = () => S.climb && !S.free && !through;
  const judging = () => climbs() && coach.listening && !coach.passive;
  eng.on.speed = () => (ramp && !judging() && eng.speed < ramp - 0.001 ? Math.min(ramp, Math.round((eng.speed + 0.05) * 100) / 100) : 0);
  eng.on.blocked = () => { toast('The sound could not start. Close other apps that play sound, then tap again.', 4500); sync(); };
  sound.onlost = () => { if (eng.playing) { eng.pause(); showHint('Paused. Tap to go on.'); } };
  mic.onlost = () => {
    if (hears() === 'off' || midi.name) return;
    eng.pause();
    awake(); sync();
    showHint('The microphone stopped. Tap to try again.');
  };
  let piano = midi.name;
  midi.onchange = async () => {
    const had = piano;
    piano = midi.name;
    if (had === piano) return;
    if (midi.name) mic.close(); // the cable knows better
    eng.pause();
    keys.held.clear(); keys.wrong.clear(); keys.draw();
    await listenNow();
    if (had && !piano) toast('The piano was disconnected.');
  };
  eng.on.loop = () => {
    loops++;
    score.marks.clear();
    sync();
  };
  eng.on.finish = () => {
    coach.finish();
    sync();
    if (guided || home) return;
    if (through) { progressOf(song.id).last = Date.now(); finishRun(); return; }
    if (own) { showHint(coach.listening && !coach.passive ? 'Your first note starts it again.' : 'Tap to play it again'); return; }
    if (listen) { showHint('Tap to hear it again'); return; }
    const sp = progressOf(song.id);
    sp.last = Date.now();
    sp.plays = (sp.plays || 0) + 1;
    saveProgress();
    if (S.free) { showHint(coach.listening && !coach.passive ? 'The end. Your first note starts it again.' : 'The end. Tap to play it again.'); return; }
    const next = nextUp(song.id, chunks);
    const goal = goalOf(song.id);
    // Heard from start to end: it decides whether the next time is faster.
    const heard = judging() && last && last.n >= eng.targetsFrom(eng.startSec).length * 0.9 ? judge(last, coach.ears === 'mic' && !eng.opts.wait) : null;
    const played = eng.speed;
    const up = heard?.clean && !eng.opts.wait && eng.speed < goal - 0.001 ? Math.min(goal, eng.speed + (heard.perfect ? 0.1 : 0.05)) : 0;
    const more = !next && eng.speed >= goal - 0.001 && (!heard || heard.clean) ? nextGoal(song.id) : 0; // everything is known at this speed
    const again = () => { s.close(); settle().then(() => { if (!coach.listening) eng.play(); else showHint('Your first note starts it.'); }); };
    onHigh = again;
    if (up) setSpeed(up);
    const s = sheet('Played to the end', [
      el('p.muted', eng.opts.wait ? 'Every note found. Now try it without waiting, at a slow speed.' : `That was ${pct(played)} speed${up ? `. Most notes were right, so it goes up to ${pct(up)}.` : heard && !heard.clean ? '. It gets faster once about three of four notes are right.' : more ? `. You know the whole song at this speed, so the parts can now go up to ${pct(more)}.` : eng.speed < 1 ? '. Ready for a little faster?' : eng.speed > 1 ? ', faster than the real thing. Well done.' : ', full speed. Well done.'}`),
      judged(),
      highNote(),
      btn(up ? `Play again at ${pct(up)}` : 'Play again', again, 'wide', 'play'),
      more ? btn(`Bring the parts up to ${pct(more)}`, () => { raiseGoal(song.id); const c = nextUp(song.id, chunks); if (c) openPart(c); else again(); }, 'ghost wide') : null,
      eng.opts.wait ? btn('Play without waiting', () => { s.close(); settle().then(() => { if (!judging() || S.hear !== 'wait') return setHear('keep'); known = 2; asked = false; arrange(); sync(); showHint('Your first note starts it.'); }); }, 'ghost wide') : up ? btn(`Stay at ${pct(played)}`, () => { setSpeed(played); again(); }, 'ghost wide') : heard ? null : eng.speed < 1 ? btn(`Try ${pct(Math.min(1, eng.speed + 0.05))}`, () => { setSpeed(Math.min(1, eng.speed + 0.05)); again(); }, 'ghost wide') : null,
      next ? btn('Practice in parts', () => openPart(next), 'ghost wide') : null,
      troubleRow(song, comp)], { onclose: () => { onHigh = null; } });
  };

  // --- Note by note ---
  function step(d) {
    if (onPaper) return;
    if (d > 0 && eng.playing && eng.opts.wait) { coach.skip(); return; }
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
  function speedSheet() {
    const big = el('b.bigpct', pct(eng.speed));
    const sl = el('input.range', { type: 'range', min: 30, max: 120, step: 5, oninput: () => put(sl.value / 100) });
    sl.value = Math.round(eng.speed * 100);
    sl.setAttribute('aria-label', 'Speed in percent');
    const chips = seg([[1, 'Full'], [0.8, '80%'], [0.6, '60%'], [0.4, '40%']], eng.speed, (v) => put(v), 'Speed');
    const bpm = el('small');
    const put = (v) => { ownSpeed(v); big.textContent = pct(eng.speed); sl.value = Math.round(eng.speed * 100); chips.set(eng.speed); bpm.textContent = `${Math.round(song.tempo * eng.speed)} beats per minute`; };
    const by = (d) => put(Math.max(0.3, Math.min(1.2, Math.round((eng.speed + d) * 20) / 20)));
    bpm.textContent = `${Math.round(song.tempo * eng.speed)} beats per minute`;
    sheet('Speed', [el('div.speedbig', big, bpm), el('div.row', btn('5% slower', () => by(-0.05), 'ghost grow', 'minus'), btn('5% faster', () => by(0.05), 'ghost grow', 'plus')), chips, sl,
      toggleRow('Speed up every round', climbs() ? 'Only for Free play. In Practice it gets faster when you play well.' : 'Adds 5% each time a loop repeats, up to full speed', !!ramp, (v) => { ramp = v ? 1 : 0; if (v && !eng.opts.loop) { eng.opts.loop = true; toast('Loop is on'); } })]);
  }
  function moreSheet() {
    const save = (k) => (v) => { S[k] = v; if (k in eng.opts) eng.opts[k] = v; saveSettings(); arrange(); sync(); };
    sheet('Playing options', [
      toggleRow('Backing music', 'Silent while the music waits for you', eng.opts.backing, (v) => { eng.setBacking(v); save('backing')(v); }),
      el('div.lab', el('span', 'Kind of backing'), seg([['band', 'Band'], ['pad', 'Soft chords'], ['beat', 'Drums']], S.style || eng.opts.style, (v) => { S.style = v; saveSettings(); arrange(); }, 'Kind of backing')),
      el('div.lab', el('span', 'Piano notes from the phone'), seg([['off', 'Off'], ['other', 'Other hand'], ['all', 'Both hands']], S.notes, save('notes'), 'Piano notes')),
      toggleRow('Metronome', null, eng.opts.click, save('click')),
      toggleRow('Count-in', 'One bar of clicks before the music starts', eng.opts.countIn, save('countIn')),
      guided ? null : toggleRow('Loop', 'Start again at the end', eng.opts.loop, (v) => { eng.opts.loop = v; }),
      home ? null : toggleRow('Repeated bars', 'A line under the notes shows what you have played before', S.repeats, (v) => { S.repeats = v; saveSettings(); score.reps = v ? reps : []; score.resize(); lastDraw = ''; }),
      toggleRow('Finger numbers', null, S.fingers, (v) => { save('fingers')(v); score.fingers = v; score.relayout(); }),
      el('div.lab', el('span', 'Space between notes'), seg([[0.8, 'Tight'], [1, 'Normal'], [1.35, 'Wide']], S.zoom, (v) => { S.zoom = v; saveSettings(); score.zoom = v; score.relayout(); }, 'Space between notes')),
      el('div.lab', el('span', 'Note names on the keys'), seg([['off', 'None'], ['c', 'Only C'], ['all', 'All']], S.names, (v) => { S.names = v; saveSettings(); keys.names = v; keys.draw(); }, 'Note names'))]);
  }
  let ownKnown = false; // the notes of these bars were learned before
  const keepOwn = () => { if (notes) return; keepChoice(progressOf(song.id), formatBars(own), eng.speed, ownKnown); saveProgress(); };
  /** Switch to something else in this song without leaving the player. */
  function switchTo(q, play) {
    const hash = `#/play/${song.id}${q}`;
    const whole = !q;
    carry = { hash, play, scroll: barList.scrollLeft, speed: listen ? null : cameFrom?.speed || eng.speed, hands: listen || (whole && guided) ? null : { ...eng.hands }, at: whole && own ? own[0] : null };
    go(hash, true);
  }
  // --- Notes that keep slipping ---
  const slipped = new Set(); // where it went wrong since this page was opened
  let offered = '';
  function look() {
    if (!tally || notes || mixing || through) return;
    const here = own || guided ? new Set(own || chunk && Array.from({ length: chunk.to - chunk.from + 1 }, (_, i) => chunk.from + i)) : null;
    const x = troubles(song, { comp: written, hands: eng.hands, quiet: true }).find((c) => c.keys.some((k) => slipped.has(k)) && (!here || c.bars.some((b) => here.has(b))));
    const sig = x ? `${x.q}|${x.count}` : '';
    if (sig === offered) return;
    offered = sig;
    offer.hidden = !x;
    node.classList.toggle('offers', !!x);
    if (!x) return;
    offer.replaceChildren(
      el('button', { type: 'button', onclick: () => toNotes(x) }, el('span', `${plural(x.count, 'note')} in ${sayTrouble(song, x)} ${x.count === 1 ? 'keeps' : 'keep'} slipping`), el('b', 'Practice')),
      iconBtn('close', 'Not now', () => { hushTrouble(song.id, x.keys); look(); }));
  }
  function toNotes(x) {
    const hash = `#/play/${song.id}?notes=${x.q}`;
    const ret = { hash: location.hash, speed: eng.speed, hands: { ...eng.hands }, at: guided || own ? null : comp.bars[Math.max(0, comp.barAtTick(spotNow() + 1))].bi };
    carry = { hash, ret, play: eng.playing, hands: ret.hands, speed: Math.max(0.3, Math.round(eng.speed * 14) / 20) };
    go(hash, true);
  }
  /** Back to where the slips were noticed. */
  function leaveNotes() {
    const r = cameFrom;
    if (!r) { back(`#/song/${song.id}`); return; }
    carry = { hash: r.hash, play: eng.playing, speed: r.speed, hands: guided ? null : r.hands, at: r.at };
    go(r.hash, true);
  }
  let sits = 0; // clean rounds of these notes in a row

  // --- The row of bars ---
  const allB = el('button.barb.all', { type: 'button', onclick: () => { if (guided || own) switchTo('', eng.playing); } }, 'All');
  allB.setAttribute('aria-label', 'Whole song');
  let barBs = [];
  let touchedAt = -1e9;
  function buildBars() {
    if (home || listen) return;
    const mine = new Set(own || (guided ? barsOf(chunk) : []));
    const red = lastRun(song);
    const heads = new Set(chunks.length > 1 ? chunks.slice(1).map((c) => c.from) : []);
    let hold = 0;
    let at = null;
    const drop = () => { clearTimeout(hold); hold = 0; };
    barBs = song.bars.map((_, i) => {
      const no = barNo(song, i);
      const b = el('button.barb', { type: 'button', onclick: () => {
        if (held) { held = false; return; }
        if (!notes && own?.length === 1 && own[0] === i) { toast('Hold another number to add it. "All" is the whole song.', 2600); return; }
        switchTo(`?bars=${i + 1}`, eng.playing);
      } }, no ? String(no) : 'Up');
      if (red?.weak.includes(i)) b.classList.add('weak');
      if (heads.has(i)) b.classList.add('head'); // a new part begins
      b.setAttribute('aria-label', no ? `Bar ${no}` : 'Upbeat');
      b.setAttribute('aria-pressed', String(mine.has(i)));
      b.addEventListener('pointerdown', (e) => {
        held = false;
        at = [e.clientX, e.clientY];
        drop();
        hold = setTimeout(() => {
          held = true;
          vibrate(15);
          const now = new Set(mine);
          if (!now.delete(i)) now.add(i);
          if (now.size) switchTo(`?bars=${formatBars(now)}`, eng.playing);
        }, 450);
      });
      return b;
    });
    barList.addEventListener('pointermove', (e) => { if (hold && at && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 10) drop(); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) barList.addEventListener(ev, drop);
    barList.addEventListener('scroll', drop, { passive: true });
    for (const ev of ['pointerdown', 'pointermove', 'wheel']) barList.addEventListener(ev, () => { touchedAt = performance.now(); }, { passive: true });
    barList.addEventListener('contextmenu', (e) => e.preventDefault());
    allB.setAttribute('aria-pressed', String(!guided && !own));
    barList.append(allB, ...barBs);
  }
  /** Bring a bar into view, beside the fixed "All". */
  function seeBar(i, smooth = false) {
    const b = barBs[i];
    if (!b) return;
    const from = b.offsetLeft - allB.offsetWidth - 6;
    const to = b.offsetLeft + b.offsetWidth - barList.clientWidth;
    if (barList.scrollLeft > from || barList.scrollLeft < to) barList.scrollTo({ left: Math.max(0, from - b.offsetWidth), behavior: smooth ? 'smooth' : 'auto' });
  }
  let hereAt = -1;
  /** Where the music is; while counting in, where it is about to start. */
  const spotNow = () => (eng.count && eng.cur ? comp.secToTick(Math.max(eng.cur.from, eng.pos())) : eng.tick);
  /** Underline the bar the music is at. */
  function showBars() {
    if (!barBs.length || !comp.bars.length) return;
    const i = comp.bars[Math.max(0, comp.barAtTick(spotNow() + 1))].bi;
    if (i === hereAt) return;
    barBs[hereAt]?.classList.remove('here');
    barBs[i]?.classList.add('here');
    hereAt = i;
    if (performance.now() - touchedAt > 3000) seeBar(i, eng.playing);
  }
  const own1 = chunks.filter((c) => !c.empty && !c.sameAs);
  function moveBars(d) {
    if (guided) { // to the part before or after
      const c = own1[own1.indexOf(chunk) + d];
      if (c) openPart(c, eng.playing); else toast(d > 0 ? 'This is the last part.' : 'This is the first part.', 1400);
      return;
    }
    if (own) {
      const to = shiftBars(own, d, song.bars.length);
      if (to) switchTo(`?bars=${formatBars(to)}`, eng.playing); else toast(d > 0 ? 'This is the end of the song.' : 'This is the start of the song.', 1400);
      return;
    }
    const was = eng.playing;
    const now = spotNow();
    const k = comp.barAtTick(now + 1);
    const b = comp.bars[Math.max(0, Math.min(comp.bars.length - 1, d < 0 && now - comp.bars[Math.max(0, k)].t > 480 ? k : k + d))];
    eng.seek(b.t);
    touchedAt = -1e9;
    if (was) eng.play();
  }
  function barsSheet() {
    if (sheetOpen()) return;
    const was = eng.playing;
    let left = false; // something was chosen
    const here = comp.bars.length ? comp.bars[Math.max(0, comp.barAtTick(spotNow() + 1))].bi : 0;
    eng.pause();
    const n = song.bars.length;
    const box = { sel: new Set(own || []) };
    const pick = (q) => { left = true; switchTo(q, was); };
    const now = own && formatBars(own);
    const chip = (label, on, q) => { const b = el('button.chip', { type: 'button', onclick: () => pick(q) }, label); b.setAttribute('aria-pressed', String(!!on)); return b; };
    const chips = el('div.chips',
      chip('Whole song', !guided && !own && !listen && !through, ''),
      chip('Find weak bars', through, '?through=1'),
      choicesOf(progressOf(song.id), n).map((x) => chip(cap(sayChoice(song, parseBars(x.b, n), chunks)), x.b === now, `?bars=${x.b}`)));
    const real = chunks.filter((c) => !c.empty);
    const show = () => {
      parts.show(); grid.show();
      const { sel } = box;
      const one = real.find((c) => formatBars(barsOf(c)) === formatBars(sel));
      clear.hidden = !sel.size;
      start.lastChild.textContent = one ? `Practice part ${one.n}` : sel.size ? `Loop ${sayChoice(song, [...sel], chunks)}` : `Loop ${sayBars(song, [here])}, where you are`;
      target = one ? `?chunk=${one.sameAs || one.n}` : `?bars=${formatBars(sel.size ? sel : [here])}`;
    };
    let target = '';
    const parts = cellGrid(real.map((c) => ({ label: String(c.n), name: `Part ${c.n}, ${barsText(c)}${c.sameAs ? `, same as part ${c.sameAs}` : ''}`, cls: c.sameAs ? 'twin' : '' })), box,
      { name: 'Parts of the song', on: (i) => barsOf(real[i]).every((k) => box.sel.has(k)), put: (i, yes) => { for (const k of barsOf(real[i])) if (yes) box.sel.add(k); else box.sel.delete(k); }, changed: show });
    const red = lastRun(song);
    const grid = barGrid(song, barNo, box, { cls: (i) => [i === here && 'here', red?.weak.includes(i) && 'weak'].filter(Boolean).join(' '), say: (i) => (i === here ? ', you are here' : ''), changed: show });
    const { cells } = grid;
    const start = btn('', () => pick(target), 'grow', 'loop');
    const clear = btn('Clear', () => { box.sel.clear(); show(); }, 'ghost');
    show();
    sheet('What to practice', [chips, real.length > 1 ? el('div.choose', el('b', 'Parts'), parts.grid) : null, el('div.choose', el('b', 'Bars'), grid.grid),
      el('p.muted.tight', 'Tap one or several, or slide sideways over them.'), el('div.row.stick', clear, start)], { onclose: () => {
      if (!left && was && (!coach.listening || coach.passive)) settle().then(() => { if (node.isConnected && !sheetOpen() && !document.hidden && !eng.playing) eng.play(); });
    } });
    chips.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  function partSheet() {
    eng.pause();
    const list = el('div.steps', steps.map((s, i) => el(`button.stepb${i === stepI ? '.on' : ''}${i < st.step ? '.did' : ''}`, { type: 'button', onclick: () => { box.close(); settle().then(() => goStep(i)); } },
      el('b', s.label), el('small', s.known && i >= st.step ? `known from part ${s.known}` : s.speed - s.from > 0.04 ? `${pct(s.from)} to ${pct(s.speed)}` : pct(s.speed)), i < st.step ? el('span', { html: icon('check', 18) }) : null)));
    const box = sheet(`Part ${chunk.n}, ${barsText(chunk)}`, [el('p.muted.tight', [likeText(song, chunk), chunk.reasons.length ? reasonText(chunk.reasons) : 'Nothing tricky in this part'].filter(Boolean).map((t) => `${t}.`).join(' ')), list,
      steps.some((s) => s.hands === 'R') && steps.some((s) => s.hands === 'L') ? toggleRow('Start with both hands', 'For every new part. R and L at the top still give you one hand.', S.together, (v) => { S.together = v; saveSettings(); steps = planOf(song.id, chunk, chunks); if (v && !learned() && !steps[stepI].faster && st.step < 2) { box.close(); settle().then(() => pickHands({ R: true, L: true })); } }) : null]);
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  // --- Listening: a connected piano tells us, otherwise the microphone ---
  let onHigh = null; // what the highest key does while a sheet is open
  let opening = false;
  let bars = new Map(); // bar index -> slips
  let last = null; // how the last round went
  const coach = new Coach(eng, sound, {
    busy: () => sheetOpen() || onPaper,
    go: () => { const f = onHigh; onHigh = null; f?.(); },
    begin: () => { score.marks.clear(); bars.clear(); lastDraw = ''; },
    speed: (d) => nudge(d), // always and only the speed
    ok: (t) => mark(t, 'good'),
    bad: (t) => { mark(t, 'mark'); bars.set(t.bar, (bars.get(t.bar) || 0) + 1); },
    heard: (t, how) => {
      if (how !== 'miss') heardNow();
      if (through) (run ||= new Through(comp)).note(t, how, coach.ears === 'mic');
      const k = tally?.note(t, how, coach.ears === 'cable');
      if (k) slipped.add(k);
      if (k || offered) look();
    },
    wrong: (m) => { heardNow(); if (!keys.held.has(m)) keys.flash([m], 'wrong', 700); else { keys.wrong.add(m); keys.draw(); } },
    key: (t, hard) => { if (t.need.size === 1 && t.notes.length === 1) { noteKey(t.notes[0].midi, t.notes[0].hand, hard); keysNew = true; } },
    round: played,
  });
  let keysNew = false;
  function mark(t, how) {
    if (coach.round && eng.cur && coach.round !== eng.cur) return; // belongs to the round before
    for (const n of t.notes) for (const k of n.parts || [n.k]) score.marks.set(k, how);
    if (how === 'good') keys.flash(t.need.size ? t.need : t.notes.map((n) => n.midi), 'right');
    lastDraw = '';
  }
  /** What the phone itself plays: near the microphone only drums, since it could not tell its own notes from yours. */
  function arrange() {
    const shy = coach.mode === 'keep' && !coach.passive && coach.ears === 'mic' && !S.phones;
    const style = shy ? 'beat' : S.style || (isCalm(all) ? 'pad' : 'band');
    eng.opts.notes = listen ? 'all' : shy ? 'off' : S.notes;
    if (style !== eng.opts.style) eng.setStyle(style);
    if (eng.playing) return;
    if (coach.mode === 'wait' && climbs() && !fresh()) coach.set('keep');
    else if (coach.mode === 'keep' && !coach.passive && S.hear === 'wait' && (!climbs() || fresh())) coach.set('wait'); else return;
    arrange();
  }
  /** Something new: the notes come first, so the music waits. */
  const fresh = () => {
    if (home) return true;
    if (known >= 2) return false;
    if (asked) return true;
    if (own) return !ownKnown;
    if (!guided) return chunks.some((c) => !c.empty && !c.sameAs && !['done', 'due', 'faster'].includes(chunkState(song.id, c, planOf(song.id, c, chunks)).status));
    const s = steps[stepI];
    return !learned() && !s.link && !s.faster && eng.speed <= s.from + 0.001;
  };

  /** A round is over; the app has listened. */
  function played(r) {
    if (!node.isConnected) return;
    last = r;
    if (r.n < 2 || r.part || coach.passive) return;
    const { clean, perfect } = judge(r, coach.ears === 'mic' && coach.mode === 'keep');
    const right = `${r.ok} of ${r.n} right`;
    if (home) { if (clean && !S.free && ++known >= 3) { eng.pause(); drillDone(); } return; }
    if (notes && (S.free || coach.mode === 'keep')) {
      sits = clean ? sits + 1 : 0;
      if (sits === 3) {
        vibrate([15, 60, 25]);
        toast('Three clean rounds. Tap "Done" to go back.', 4000);
        return;
      }
    }
    if (!climbs()) return;
    if (!guided && !eng.opts.loop) return; // the end of the song has its own say
    if (coach.mode === 'wait') { // learning the notes
      if (S.hear !== 'wait') return;
      if (!clean) { toast(`${right} at once. Once more.`, 1600); return; }
      if (++known < 2) { toast('No slips. Once more like that.', 1600); return; }
      eng.pause();
      eng.seek(eng.range[0]);
      if (own && !ownKnown) { ownKnown = true; if (!byHandSpeed) setSpeed(Math.min(eng.speed, 0.5)); keepOwn(); }
      arrange(); sync();
      showHint(`You know the notes. Now it keeps going, at ${pct(eng.speed)}.`);
      return;
    }
    if (!guided) { // bars of one's own climb too
      if (clean) rough = 0;
      const v = clean ? Math.min(goalOf(song.id), eng.speed + (perfect ? 0.1 : 0.05)) : r.bad >= r.n * 0.35 && ++rough >= 2 ? Math.max(0.3, eng.speed - 0.05) : eng.speed;
      if (Math.abs(v - eng.speed) < 0.01 || (clean && v < eng.speed)) { toast(clean ? `${right}, at your goal` : `${right}. Once more at ${pct(eng.speed)}.`, 1600); return; }
      rough = 0;
      setSpeed(v);
      toast(clean ? `Well played. Now ${pct(eng.speed)}` : `Slower: ${pct(eng.speed)}. Take your time.`, 1600);
      return;
    }
    if (clean) { rough = 0; if (st.status !== 'done' || mixing) rate(perfect ? 'leap' : 'up'); else toast(`${right}, at your goal`, 1600); return; }
    if (r.bad >= r.n * 0.35 && ++rough >= 2 && eng.speed > 0.3) rate('down'); else toast(`${right}. Once more at ${pct(eng.speed)}.`, 1600);
  }
  function drillDone() {
    vibrate([15, 60, 25]);
    const again = () => go(`${location.hash.replace(/&r=\d+/, '')}&r=${Date.now() % 1e6}`, true);
    onHigh = again;
    const s = sheet('Three clean rounds', [el('p.muted', `${song.title} should feel easier now. The app keeps an eye on it.`), highNote(),
      btn('One more tune', again, 'wide', 'play'),
      btn('Back to the song', () => { s.close(); settle().then(() => back(`#/song/${home.id}`)); }, 'ghost wide')], { onclose: () => { onHigh = null; } });
  }
  const highNote = () => (coach.listening && coach.keys.length ? el('p.muted.tight', 'Or press the highest key on your piano.') : null);

  /** Playing through always follows the player. */
  const hears = () => (through ? 'wait' : S.hear);
  coach.through = through;
  const openMic = async () => { opening = true; try { return await mic.open(sound.ctx); } finally { opening = false; } };
  /** Start listening the way it is set, or stop. byTap: the person just asked for it. */
  /** What is not new in this part. */
  function known0() {
    if (!guided || learned() || loops) return '';
    const k = steps.find((x) => x.known && x.skip);
    const t = k ? `You know the ${k.hands === 'R' ? 'right' : 'left'} hand from part ${k.known}` : likeText(song, chunk);
    return t ? `${t}. ` : '';
  }
  async function listenNow(byTap = false) {
    if (listen || opening) return;
    if (hears() !== 'off' && !midi.name && !mic.on) {
      if (!byTap && !(await mic.allowed())) { if (node.isConnected) showHint('Tap to start listening'); return; }
      const live = await sound.unlock();
      if (!node.isConnected) return;
      if (!live) { showHint('Tap to start'); return; }
      const wrong = await openMic();
      if (!node.isConnected) { if (!/^#\/play\//.test(location.hash)) mic.close(); return; }
      if (wrong && through) { toast(wrong, 4500); showHint('This needs the microphone, or a piano on a cable.'); return; }
      if (wrong) { S.hear = 'off'; S.free = true; toast(wrong, 4500); }
    }
    const [hi, lo] = speedKeys(S.keysSize);
    coach.keys = S.speedKeys && !through && !comp.notes.some((n) => n.midi >= lo) ? [hi, lo] : [];
    if (hears() === 'off') mic.close();
    if (mic.on) { mic.strictness(S.strict); mic.switches(coach.keys); }
    // A connected piano always shows right and wrong, even with listening off.
    if (through) coach.set('wait'); else if (S.hear === 'off') coach.set(midi.name ? 'keep' : 'off', true); else if (coach.passive || coach.mode === 'off' || !guided || !climbs()) coach.set(S.hear);
    else coach.reset();
    arrange();
    awake(); sync();
    if (onPaper) return;
    if (hears() !== 'off' && !document.fullscreenElement && navigator.userActivation?.isActive !== false) goBig(); // no tap on Play will come
    if (hears() !== 'off' && !eng.playing) showHint(through ? 'Play the first note, then go on at your own speed.' : known0() + (coach.mode === 'wait' ? 'Play the first note. The music waits for you.' : 'Play the first note to start, or tap for a count-in.'));
  }
  async function setHear(mode, picked = true) {
    if (opening) return;
    eng.pause();
    S.hear = mode;
    if (S.free) S.freeHear = mode; else S.practice = mode;
    S.micKnown = true;
    known = 0;
    asked = picked && mode === 'wait';
    coach.set('off');
    saveSettings();
    await listenNow(true);
    saveSettings();
  }
  /** One tap between Practice and Free play. */
  async function switchMode(v) {
    const was = eng.playing;
    const free = v === 'free';
    if (opening || free === S.free) { sync(); return; }
    S.free = free;
    await setHear(free ? S.freeHear : S.practice, false);
    if (!node.isConnected) return;
    sync();
    if (free) {
      toast(coach.listening && !coach.passive ? 'Free play. The app still listens, but the speed stays and nothing interrupts.' : 'Free play. The speed stays.', 2600);
      if (was && !sheetOpen() && !eng.playing) eng.play();
      return;
    }
    if (!coach.listening) return;
    if (eng.opts.loop) eng.seek(eng.range[0]); // only whole rounds count
    toast(!S.climb ? 'Practice. The app listens to you.' : coach.mode === 'wait' ? 'Practice. First it waits while you learn the notes.' : 'Practice. It gets faster when most notes are right.', 2600);
  }
  function hearSheet() {
    const note = el('p.muted.tight');
    const say = () => {
      const drums = midi.name || S.phones ? '' : ' Only drums play along, so the phone does not hear itself.';
      note.textContent = S.free
        ? { off: 'Nobody listens. The music just plays.', wait: 'The music stops at each note and goes on when you play it.', keep: `The music keeps going. Right notes turn green, wrong ones red, and the speed stays as it is.${drums}` }[S.hear]
        : { wait: `The music stops at each note and goes on when you play it.${S.climb ? ' Once you know the notes it keeps going and gets faster.' : ''}`, keep: `The music keeps going from the start. Right notes turn green, wrong ones red.${drums}` }[S.hear];
    };
    const size = { 49: 49, 61: 61, 76: 76, 88: 88 }[S.keysSize] || 61;
    say();
    const modes = seg(S.free ? [['off', 'Off'], ['wait', 'Waits'], ['keep', 'Keeps going']] : [['wait', 'Waits first'], ['keep', 'Keeps going']], S.hear, async (v) => { await setHear(v); modes.set(S.hear); say(); }, 'Listen to me');
    sheet(`Listening in ${S.free ? 'Free play' : 'Practice'}`, [modes, note,
      S.hear === 'off' && !midi.name ? el('p.muted.tight', 'The phone listens through its microphone, so put it close to the piano. Nothing is recorded or sent anywhere.') : null,
      S.free ? null : toggleRow('Faster when it goes well', 'When about three of four notes are right, the next round is a little faster. If not, the speed stays.', S.climb, (v) => { S.climb = v; saveSettings(); say(); eng.pause(); if (S.hear !== 'off') coach.set(S.hear); arrange(); sync(); }),
      toggleRow('Speed keys', coach.keys.length || !comp.notes.some((n) => n.midi >= speedKeys(size)[1]) ? 'Highest key of your piano: 5% faster. The white key below it: 5% slower.' : 'Off for this song, because it uses your highest keys itself.', S.speedKeys, (v) => { S.speedKeys = v; saveSettings(); listenNow(); }),
      toggleRow('I use headphones', 'Then the whole band can play along while it listens', S.phones, (v) => { S.phones = v; saveSettings(); eng.pause(); arrange(); say(); }),
      el('div.lab', el('span', 'How exact the microphone is'), seg([['easy', 'Easy'], ['normal', 'Normal'], ['strict', 'Strict']], S.strict, (v) => { S.strict = v; saveSettings(); mic.strictness(v); }, 'How exact')),
      el('p.muted.tight', 'Easy if it misses notes you played. Strict if it goes on by itself.')]);
  }
  const waits = new Map(); // bar in the song -> [seconds waited, times]
  eng.on.target = (t, late) => {
    const w = waits.get(comp.bars[t.bar].bi) || waits.set(comp.bars[t.bar].bi, [0, 0]).get(comp.bars[t.bar].bi);
    if (late > 15) return; // went away for a while
    w[0] += Math.min(6, late); w[1]++;
  };
  const keepWaits = () => { if (!home) noteWaits(song.id, waits); waits.clear(); if (keysNew) { keysNew = false; saveKeys(); } };
  const listening = setInterval(() => coach.tick(), 25);

  midi.listener = (m, down) => {
    if (down) { keys.held.add(m); coach.press(m); } else { keys.held.delete(m); keys.wrong.delete(m); }
    keys.draw();
  };
  function judged() {
    const r = last;
    last = null;
    if (!r || r.n < 4 || r.ok + r.bad < r.n * 0.3) return null;
    const worst = [...bars].filter((x) => x[1] > 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => comp.bars[k].no);
    return el('p', `${Math.round((r.ok / r.n) * 100)}% of the notes were right.${worst.length ? ` Most slips: bar ${worst.join(', ')}.` : ''}`);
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
    showBars();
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

  const onResize = () => { if (onPaper) return; score.resize(); keys.resize(); lastDraw = ''; };
  const ro2 = new ResizeObserver(() => drawSheet());
  const onHide = () => { if (document.hidden) { eng.pause(); mic.close(); awake(); } else if (hears() !== 'off') listenNow(); };
  const onKey = (e) => {
    if (sheetOpen() || e.target.closest?.('input,select,textarea')) return;
    if (onPaper) return;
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
      if (guided) {
        loadStep();
        const first = !Object.keys(progressOf(song.id).chunks).length;
        showHint(first ? 'Tap to start. It loops until you tap "Got it".' : 'Tap to start');
      } else {
        const last = state.settings.speeds?.[song.id];
        keys.fit(comp.notes);
        setHands({ R: hasHand.R || !hasHand.L, L: hasHand.L });
        setSpeed(listen ? 1 : home ? 0.6 : last || goalOf(song.id));
        if (own) {
          const old = choicesOf(progressOf(song.id), song.bars.length).find((x) => x.b === formatBars(own));
          const kept = old?.v;
          const know = (i) => chunks.some((c) => i >= c.from && i <= c.to && (c.empty || ['done', 'due', 'faster'].includes(chunkState(song.id, c.sameAs ? chunks[c.sameAs - 1] : c, planOf(song.id, c.sameAs ? chunks[c.sameAs - 1] : c, chunks)).status)));
          ownKnown = !!old?.k || (!notes && own.every(know));
          if (notes) { eng.setRange(...notes.range); score.range = [...notes.range]; keys.fit(comp.notes.filter((n) => n.t >= notes.range[0] && n.t < notes.range[1])); eng.seek(notes.range[0]); }
          setSpeed(notes ? from?.speed || Math.max(0.3, Math.min(0.5, eng.speed)) : kept ? Math.max(0.3, kept) : from?.speed || Math.min(eng.speed, 0.6));
          keepOwn();
        } else if (from?.at != null) eng.seek(bar(Math.max(0, comp.order.indexOf(from.at))).t);
        if (from?.hands && ['R', 'L'].some((h) => from.hands[h] && hasHand[h])) setHands({ R: from.hands.R && hasHand.R, L: from.hands.L && hasHand.L });
        showHint(listen ? 'Tap to hear the song' : from?.at != null && eng.sec > 0 ? `Tap to go on from ${sayBars(song, [from.at])}` : own ? 'Tap to start. It loops.' : 'Tap to start. Drag to move.');
      }
      setPaper(onPaper);
      ro2.observe(page);
      buildBars();
      if (from?.scroll != null) barList.scrollLeft = from.scroll;
      showBars();
      if (own || guided) { seeBar(own ? own[own.length - 1] : chunk.to); seeBar(own ? own[0] : chunk.from); }
      listenNow().then(() => { // it was playing, so it goes on playing
        if (from?.play && (!coach.listening || coach.passive) && node.isConnected && !sheetOpen() && !document.hidden && !eng.playing) eng.play();
      });
      ro.observe(canvas);
      ro.observe(kcanvas);
      document.addEventListener('visibilitychange', onHide);
      addEventListener('keydown', onKey);
      frame();
    },
    close() {
      cancelAnimationFrame(raf);
      eng.pause();
      lock?.release?.(); lock = null;
      if (own) keepOwn();
      if (!guided && !listen && !home && !own) { (S.speeds ||= {})[song.id] = eng.speed; saveSettings(); }
      clearInterval(listening);
      clearInterval(paperTime);
      if (onPaper) saveStats();
      if (!/^#\/play\//.test(location.hash)) onPaper = false;
      ro2.disconnect();
      if (!/^#\/play\//.test(location.hash)) { mic.close(); }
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
