// Fix notes and fingers: tap a note, change it, hear it.
import { el, icon, iconBtn, btn, sheet, toast, settle } from './ui.js';
import { compile, findIssues, barNo } from './model.js';
import { ScoreView, readTheme } from './score.js';
import { applyFingering } from './fingering.js';
import { stepOf, midiOf, keyAcc, pitchFromStep, letterName } from './theory.js';
import { parseVoice, formatVoice } from './text.js';
import { Sound } from './sound.js';
import { meta } from './store.js';
import { saveSong, back, chunksOf } from './app.js';
import { carryProgress } from './practice.js';

const sound = new Sound();
const clone = (x) => JSON.parse(JSON.stringify(x));

export function openEditor(song, params) {
  let comp;
  let tick = 0;
  let sel = null; // [bar, hand, voice, event, note]
  const undo = [];
  let crops = null;
  let dirty = false;
  let before = chunksOf(song).chunks;

  const canvas = el('canvas.score');
  const score = new ScoreView(canvas);
  score.maxSp = 15;
  const crop = el('div.crop', { hidden: true });
  const where = el('button.ptitle', { type: 'button', onclick: () => barSheet() });
  const undoB = iconBtn('undo', 'Undo', () => { const u = undo.pop(); if (!u) return; song.bars = u.bars; if (crops && u.crops) { crops = u.crops; delete crop.dataset.b; meta.put(`crops:${song.id}`, crops).catch(() => {}); } sel = null; refresh(true); });
  const issueB = el('button.issue', { type: 'button', onclick: () => nextIssue() });
  const tools = el('div.tools');
  const node = el('main.player.editor',
    el('div.ptop', iconBtn('back', 'Back', () => back(`#/song/${song.id}`)), where, issueB, undoB),
    crop, el('div.pscore', canvas), tools);

  let issues = [];
  function refresh(save) {
    comp = compile(song, song.bars.map((_, i) => i));
    score.setSong(comp);
    issues = findIssues(song);
    if (save) { dirty = true; clearTimeout(refresh.t); refresh.t = setTimeout(flush, 0); }
    draw(); panel();
  }
  async function flush() {
    if (!dirty) return;
    dirty = false;
    try { await saveSong(song); const old = before; before = chunksOf(song).chunks; await carryProgress(song.id, old, before); } catch (e) { console.error(e); dirty = true; toast('Could not save. The phone may be out of space.', 4500); }
  }
  function change(fn, keepOk = false) {
    undo.push({ bars: clone(song.bars), crops: crops && [...crops] });
    if (undo.length > 40) undo.shift();
    if (!keepOk) approved(false);
    fn();
    applyFingering(song);
    refresh(true);
  }
  const name = (i) => (barNo(song, i) ? `Bar ${barNo(song, i)}` : 'Upbeat');
  const approved = (v) => { if (!v) delete song.bars[barNow()]?.ok; };
  const barNow = () => (sel ? sel[0] : Math.max(0, Math.min(song.bars.length - 1, comp.barAtTick(tick + 1))));
  const at = () => sel && song.bars[sel[0]]?.[sel[1]]?.[sel[2]]?.[sel[3]];
  const noteAt = () => { const e = at(); return e && sel[4] >= 0 ? e.n[sel[4]] : null; };
  const selKey = () => sel && `${sel[0]}.${sel[1]}.${sel[2]}.${sel[3]}.${sel[4]}`;

  function draw() {
    const bad = new Set(issues.map((i) => i.bar));
    score.draw(tick, { active: false, selected: selKey(), issues: bad });
    const b = barNow();
    where.replaceChildren(el('b', `${name(b)} of ${barNo(song, song.bars.length - 1)}`), el('small', issues.find((i) => i.bar === b)?.text || 'Tap a note to change it'));
    issueB.hidden = !issues.length;
    issueB.textContent = `${bad.size} to check`;
    undoB.disabled = !undo.length;
    const src = crops && crops[b];
    crop.hidden = !src;
    if (src && crop.dataset.b !== String(b)) { crop.dataset.b = b; crop.replaceChildren(el('img', { src, alt: `${name(b)} in your screenshot` })); }
  }
  function goBar(i) {
    const b = comp.bars[Math.max(0, Math.min(comp.bars.length - 1, i))];
    tick = b.t; sel = null; draw(); panel();
  }
  function nextIssue(first = false) {
    if (!issues.length) return;
    const list = [...new Set(issues.map((i) => i.bar))].sort((a, b) => a - b);
    const cur = barNow();
    goBar(list.find((b) => (first ? b >= cur : b > cur)) ?? list[0]);
  }

  // --- Tools ---
  function panel() {
    const e = at();
    const n = noteAt();
    if (!e) {
      const b = barNow();
      tools.replaceChildren(el('div.trow',
        iconBtn('back', 'Previous bar', () => goBar(barNow() - 1)), btn('Hear it', () => hear(barNow()), 'ghost slim'), btn('As text', () => barSheet(), 'ghost slim'),
        issues.some((i) => i.bar === b) ? btn('Looks right', () => change(() => { delete song.bars[b].unsure; song.bars[b].ok = true; }, true), 'ghost slim') : null,
        iconBtn('right', 'Next bar', () => goBar(barNow() + 1))));
      return;
    }
    const small = (label, fn, on, aria) => { const x = el('button.tk', { type: 'button', onclick: fn, html: label }); if (on) x.classList.add('on'); x.setAttribute('aria-label', aria || label); x.setAttribute('aria-pressed', String(!!on)); return x; };
    const rows = [];
    if (n) {
      rows.push(el('div.trow', el('span.tl', `${letterName(n)}${n.o}`),
        small(icon('up', 20), () => move(1), false, 'Higher'), small(icon('down', 20), () => move(-1), false, 'Lower'),
        el('span.gap'), ...[[-1, '♭', 'Flat'], [0, '♮', 'Natural'], [1, '♯', 'Sharp']].map(([a, s, l]) => small(s, () => change(() => { noteAt().a = a; ping(); }), n.a === a, l))));
      const auto = small('Auto', () => change(() => { delete noteAt().fu; }), false, 'Suggest a finger');
      auto.disabled = !n.fu;
      rows.push(el('div.trow', el('span.tl', 'Finger'), ...[1, 2, 3, 4, 5].map((f) => small(String(f), () => change(() => { const x = noteAt(); x.f = f; x.fu = true; }), n.f === f, `Finger ${f}`)), auto));
    } else rows.push(el('div.trow', el('span.tl', e.hid ? 'Gap' : 'Rest'), btn('Make it a note', () => change(() => { const ev = at(); delete ev.hid; ev.n = [nearPitch()]; sel[4] = 0; }), 'ghost slim')));
    rows.push(el('div.trow', el('span.tl', 'Length'),
      ...[[1, '1/1'], [2, '1/2'], [4, '1/4'], [8, '1/8'], [16, '1/16']].map(([b, s]) => small(s, () => change(() => { at().b = b; }), e.b === b, `${s} note`))));
    rows.push(el('div.trow',
      small('Dot', () => change(() => { const v = at(); v.dots = v.dots ? 0 : 1; }), e.dots, 'Dotted'), small('Triplet', () => change(() => { const v = at(); v.tup = v.tup ? null : [3, 2]; }), e.tup, 'Triplet'),
      n ? small('Tie', () => change(() => { const x = noteAt(); if (x.tie) delete x.tie; else x.tie = true; }), n.tie, 'Tie to the next note') : null,
      el('span.gap'), n ? small('+ above', addNote, false, 'Add a note above, played together') : null, small('+ after', addAfter, false, 'Add a note after this'), small(icon('trash', 20), remove, false, 'Delete')));
    tools.replaceChildren(...rows);
  }
  function nearPitch() {
    const v = song.bars[sel[0]][sel[1]][sel[2]];
    for (let d = 1; d < v.length; d++) for (const i of [sel[3] - d, sel[3] + d]) if (v[i]?.n.length) return { l: v[i].n[0].l, a: v[i].n[0].a, o: v[i].n[0].o };
    return sel[1] === 'R' ? { l: 0, a: 0, o: 5 } : { l: 0, a: 0, o: 3 };
  }
  const keyHere = () => comp.bars[sel[0]].key;
  function put(e, i, p) {
    // Keep chord notes in order and the selection on the same note.
    e.n[i] = p;
    e.n = e.n.filter((x, k) => k === i || stepOf(x) !== stepOf(p));
    e.n.sort((a, b) => stepOf(a) - stepOf(b));
    sel[4] = e.n.indexOf(p);
  }
  function move(d) {
    change(() => {
      const e = at(); const n = noteAt();
      let to = stepOf(n) + d;
      while (e.n.some((x) => x !== n && stepOf(x) === to)) to += d; // step over the other notes of the chord
      const p = pitchFromStep(to);
      p.a = keyAcc(keyHere(), p.l);
      if (midiOf(p) < 21 || midiOf(p) > 108) return;
      if (n.tie) p.tie = true;
      if (n.fu) { p.f = n.f; p.fu = true; }
      put(e, sel[4], p);
      ping();
    });
  }
  function addNote() {
    if (at().n.length >= 5) { toast('A hand has five fingers. Five notes is the limit.'); return; }
    change(() => {
      const e = at();
      const p = pitchFromStep(stepOf(e.n[e.n.length - 1]) + 2);
      p.a = keyAcc(keyHere(), p.l);
      if (midiOf(p) > 108) return;
      e.n.push(p); sel[4] = e.n.length - 1;
      ping();
    });
  }
  function remove() {
    change(() => {
      const v = song.bars[sel[0]][sel[1]][sel[2]];
      const e = at();
      if (sel[4] >= 0 && e.n.length > 1) { e.n.splice(sel[4], 1); sel[4] = Math.min(sel[4], e.n.length - 1); } else if (sel[4] >= 0) { e.n = []; sel[4] = -1; } else {
        v.splice(sel[3], 1);
        if (!v.length) song.bars[sel[0]][sel[1]].splice(sel[2], 1);
        sel = null;
      }
    });
  }
  function addAfter() {
    change(() => {
      const v = song.bars[sel[0]][sel[1]][sel[2]];
      const e = at();
      const p = e.n.length ? { l: e.n[0].l, a: e.n[0].a, o: e.n[0].o } : nearPitch();
      v.splice(sel[3] + 1, 0, { b: e.b, dots: 0, tup: e.tup, n: [p] });
      sel = [sel[0], sel[1], sel[2], sel[3] + 1, 0];
      ping();
    });
  }
  function ping() {
    const e = at(); if (!e) return;
    const ms = e.n.map(midiOf);
    sound.unlock().then(() => ms.forEach((m) => sound.note(sound.now + 0.01, m, 0.5)));
  }
  function hear(i) {
    const b = comp.bars[i];
    sound.unlock().then(() => {
      sound.begin();
      for (const n of comp.notes) if (n.t >= b.t && n.t < b.t + b.len) sound.note(sound.now + 0.05 + (n.t - b.t) * b.spt * 1.3, n.midi, n.dur * b.spt * 1.3);
    });
  }
  function barSheet() {
    const i = barNow();
    const b = song.bars[i];
    const text = ['R', 'L'].flatMap((h) => (b[h].length ? b[h] : [[]]).map((v, k) => `${h}${k ? k + 1 : ''}: ${formatVoice(v)}`)).join('\n');
    const ta = el('textarea.field.mono', { value: text, rows: 6, spellcheck: false, autocapitalize: 'off' });
    ta.setAttribute('aria-label', `${name(i)} as text`);
    const msg = el('p.muted.tight', 'R is the right hand, L the left. C4/4 is a quarter note, [C4 E4]/2 a half-note chord, r/4 a rest, s/4 an invisible gap, C4/8t a triplet.');
    const read = () => {
      const out = { R: [], L: [] }; const warn = [];
      for (const line of ta.value.split('\n')) {
        const m = /^\s*([RL])\d?\s*:(.*)$/i.exec(line);
        if (!m) { if (line.trim()) warn.push(`couldn't read "${line.trim().slice(0, 20)}"`); continue; }
        const v = parseVoice(m[2], (w) => warn.push(w));
        if (v.length) out[m[1].toUpperCase()].push(v);
      }
      return { out, warn };
    };
    const s = sheet(name(i), [ta, msg, btn('Save bar', () => {
      const { out, warn } = read();
      if (warn.length) { msg.textContent = `Please check: ${warn[0]}`; msg.classList.add('bad'); return; }
      sel = null;
      change(() => { song.bars[i].R = out.R; song.bars[i].L = out.L; delete song.bars[i].unsure; });
      s.close();
    }, 'wide'), el('div.row', btn('Add empty bar after', () => { sel = null; change(() => { song.bars.splice(i + 1, 0, { R: [emptyBar(i)], L: [emptyBar(i)] }); shiftCrops(i + 1, 1); }); s.close(); settle().then(() => goBar(i + 1)); }, 'ghost grow'),
      song.bars.length > 1 ? btn('Delete bar', () => { sel = null; change(() => { dropBar(i); shiftCrops(i, -1); }); s.close(); settle().then(() => goBar(Math.min(i, song.bars.length - 1))); }, 'ghost grow') : null)]);
  }
  const emptyBar = (i) => { const [n, d] = comp.bars[i].time; const v = []; for (let k = 0; k < n; k++) v.push({ b: d, dots: 0, tup: null, n: [] }); return v; };
  function dropBar(i) {
    // What was printed at this bar still counts for the bars after it.
    const [b] = song.bars.splice(i, 1);
    const after = song.bars[i];
    if (after) for (const k of ['time', 'key', 'tempo', 'clefR', 'clefL', 'section', 'repeatStart']) if (b[k] != null && after[k] == null) after[k] = b[k];
    if (b.repeatEnd && song.bars[i - 1]) song.bars[i - 1].repeatEnd = true;
  }
  function shiftCrops(i, d) {
    if (!crops) return;
    if (d > 0) crops.splice(i, 0, null); else crops.splice(i, 1);
    delete crop.dataset.b;
    meta.put(`crops:${song.id}`, crops).catch(() => {});
  }

  // --- Touch ---
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); drag = { x: e.clientX, t: tick, moved: false }; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 8) return;
    drag.moved = true;
    tick = Math.max(0, Math.min(comp.end - 1, drag.t - dx / score.pxPerTick));
    draw();
  });
  canvas.addEventListener('pointerup', (e) => {
    const d = drag; drag = null;
    if (!d) return;
    if (d.moved) { if (!sel) panel(); return; }
    const r = canvas.getBoundingClientRect();
    const hit = score.hit(e.clientX - r.left, e.clientY - r.top, tick);
    sel = hit ? [...hit.src] : null;
    if (hit && sel[4] >= 0) ping();
    draw(); panel();
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  const ro = new ResizeObserver(() => { score.resize(); draw(); });

  return {
    node,
    shown() {
      score.theme = readTheme();
      refresh(false);
      if (params.get('check')) nextIssue(true);
      if (params.get('bar')) goBar((parseInt(params.get('bar'), 10) || 1) - 1);
      ro.observe(canvas);
      meta.get(`crops:${song.id}`).then((c) => { if (Array.isArray(c)) { crops = c; draw(); } });
    },
    close() { clearTimeout(refresh.t); flush(); ro.disconnect(); if (sound.ctx) sound.stop(); },
  };
}
