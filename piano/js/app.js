import { el, icon, iconBtn, btn, sheet, toast, popSheet, dropSheets, closeSheets, settle, confirmSheet, promptSheet, seg, toggleRow, plural } from './ui.js';
import { state, songs, meta, loadState, saveSettings, saveProgress, saveStats, dayKey, exportBackup, importBackup } from './store.js';
import { makeChunks, reasonText } from './analyze.js';
import { applyFingering } from './fingering.js';
import { findIssues, compile, barNo } from './model.js';
import { formatSongText, parseSongText } from './text.js';

import { drawPrint } from './songprint.js';
import { likeText } from './repeats.js';
import { lastRun } from './through.js';
import { reportSheet } from './report.js';
import { nextUp, songPart, chunkState, planOf, speedOf, slowBars, hardKeys, mixable, goalOf, nextGoal, raiseGoal } from './practice.js';
import { drillSong, keyText as keyLabel } from './drill.js';
import { openPlayer } from './player.js';
import { openEditor } from './editor.js';
import { openAdd } from './add.js';
import { statsPage, songStatsPage, sayTime } from './statspage.js';
import { secondsOf, rates, troubles, sayTrouble } from './stats.js';
import { DEMO } from './demo.js';
import { midi } from './midi.js';

const app = document.getElementById('app');
let cleanup = null;

// ---- Navigation -------------------------------------------------------
const depthNow = () => history.state?.d || 0;
export function go(hash, replace = false) {
  closeSheets();
  settle().then(() => {
    if (location.hash !== hash) {
      if (replace) history.replaceState({ d: depthNow() }, '', hash);
      else history.pushState({ d: depthNow() + 1 }, '', hash);
    }
    route();
  });
}
let leaving = false;
export function back(parent = '#/') {
  if (leaving) return; // a double tap goes back one page, not two
  leaving = true;
  setTimeout(() => { leaving = false; }, 400);
  closeSheets();
  settle().then(() => { if (depthNow() > 0) history.back(); else go(parent, true); });
}
let shown = null;
addEventListener('popstate', () => { popSheet(); });
addEventListener('hashchange', () => route());
// A write that failed must never go unnoticed.
addEventListener('unhandledrejection', (e) => { if (e.reason?.full) toast(e.reason.message, 4500); });
// The app and a browser tab share the same storage: pick up what the other one saved.
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadState().catch(() => {}); });

const chunkCache = new Map();
export function chunksOf(song) {
  const k = `${song.id}:${song.rev || 0}`;
  if (!chunkCache.has(k)) chunkCache.set(k, makeChunks(song));
  return chunkCache.get(k);
}
export async function saveSong(song, updated = Date.now()) {
  song.rev = (song.rev || 0) + 1;
  song.updated = updated;
  await songs.put(song);
  navigator.storage?.persist?.().catch(() => {});
}
/** Finish an imported song: fingers, id, save. */
export async function adopt(song, updated) {
  applyFingering(song);
  song.created = Date.now();
  await saveSong(song, updated);
  return song;
}

async function route() {
  const [, page = '', id = '', q = ''] = /^#\/([^/?]*)\/?([^/?]*)\??(.*)$/.exec(location.hash) || [];
  const params = new URLSearchParams(q);
  dropSheets();
  cleanup?.();
  cleanup = null;
  const token = (shown = {});
  let view;
  try {
    if (page === 'song' || page === 'play' || page === 'edit' || (page === 'stats' && id)) {
      const song = await songs.get(id);
      if (shown !== token) return;
      if (!song) { toast('That song is no longer here.'); go('#/', true); return; }
      if (page === 'song') view = songPage(song);
      else if (page === 'stats') view = songStatsPage(song);
      else if (page === 'play') {
        const ks = (params.get('keys') || '').split('-').map(Number).filter((k) => k >= 21 && k <= 108).slice(0, 2);
        view = ks.length ? openPlayer(drillSong(ks, song.key), new URLSearchParams(), song) : openPlayer(song, params);
      }
      else view = openEditor(song, params);
    } else if (page === 'stats') view = await statsPage();
    else if (page === 'add') view = await openAdd(params);
    else if (page === 'settings') view = settingsPage();
    else view = await homePage();
  } catch (err) {
    console.error(err);
    view = { node: el('main.page', topbar('Something went wrong', '#/'), el('p.muted', String(err.message || err)), btn('Back to my songs', () => go('#/', true))) };
  }
  if (shown !== token) { view.close?.(); return; }
  app.replaceChildren(view.node);
  document.body.dataset.page = page || 'home';
  scrollTo(0, 0);
  cleanup = view.close || null;
  view.shown?.();
}

export const topbar = (title, parent, ...actions) =>
  el('header.top', parent ? iconBtn('back', 'Back', () => back(parent)) : null, el('h1', title), ...actions);

// ---- Home -------------------------------------------------------------
async function homePage() {
  const list = (await songs.all()).sort((a, b) => lastSeen(b) - lastSeen(a));
  const draw = [];
  const node = el('main.page.home');
  node.append(el('header.top.brand', el('h1', 'Kanade'), iconBtn('gear', 'Settings', () => go('#/settings'))));

  const practised = list.filter((s) => state.progress[s.id]?.last);
  const cur = practised[0] || list[0];
  // The song played last, or the next one that still has something to learn.
  const todo = [...practised, ...list].find((s) => nextUp(s.id, chunksOf(s).chunks));
  if (todo) node.append(nextCard(todo, nextUp(todo.id, chunksOf(todo).chunks), practised.includes(todo)));
  if (cur) node.append(...week());

  if (list.length) {
    node.append(el('h2.sec', 'Songs'));
    const ul = el('div.songs');
    for (const s of list) {
      const c = el('canvas.print');
      const ch = chunksOf(s).chunks;
      const pct = Math.round(songPart(s.id, ch) * 100);
      ul.append(el('button.song', { type: 'button', onclick: () => go(`#/song/${s.id}`) },
        el('span.song-t', el('b', s.title), el('small', [s.composer, plural(s.bars.length, 'bar')].filter(Boolean).join(' · '))),
        el('span.pct', pct ? `${pct}%` : ''), c));
      draw.push(() => drawPrint(c, s, ch));
    }
    node.append(ul);
  } else {
    node.append(el('div.empty', el('h2', 'Add your first song'), el('p.muted', 'Take a screenshot of sheet music and Kanade turns it into something you can practice with.')));
  }
  node.append(el('div.dock', btn('Add a song', () => go('#/add'), 'wide', 'plus')));
  const redraw = () => draw.forEach((f) => f());
  addEventListener('resize', redraw);
  return { node, shown: redraw, close: () => removeEventListener('resize', redraw) };
}
const lastSeen = (s) => Math.max(state.progress[s.id]?.last || 0, s.created || 0);

function nextCard(song, chunk, going) {
  const { chunks } = chunksOf(song);
  const steps = planOf(song.id, chunk, chunks);
  const st = chunkState(song.id, chunk, steps);
  const step = steps[Math.min(st.step, steps.length - 1)];
  return el('button.next', { type: 'button', onclick: () => go(`#/play/${song.id}?chunk=${chunk.n}`) },
    el('span.next-t', el('small', going ? `Continue · ${song.title}` : song.title),
      el('b', `Part ${chunk.n}, ${barsText(chunk)}`),
      el('small', st.status === 'due' ? 'Learned a while ago, worth a refresh' : st.status === 'faster' ? `You know it. Now up to ${Math.round(step.speed * 100)}%` : `${step.label} at ${Math.round(speedOf(step, st) * 100)}%`)),
    el('span.next-p', { html: icon('play', 28) }));
}
const keyText = (k) => (k ? `${Math.abs(k)} ${k > 0 ? 'sharp' : 'flat'}${Math.abs(k) > 1 ? 's' : ''} (${(k > 0 ? 'F♯ C♯ G♯ D♯ A♯ E♯ B♯' : 'B♭ E♭ A♭ D♭ G♭ C♭ F♭').split(' ').slice(0, Math.abs(k)).join(' ')})` : 'No sharps or flats');
export const barsText = (c) => (c.a === c.b ? `bar ${c.a}` : `bars ${c.a}–${c.b}`);

function week() {
  const days = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push([d, state.log[dayKey(d)] || 0]); }
  const today = Math.round(days[6][1] / 60);
  const total = days.reduce((s, d) => s + d[1], 0);
  if (!total) return [];
  const max = Math.max(600, ...days.map((d) => d[1]));
  return [el('button.week', { type: 'button', onclick: () => go('#/stats') }, el('span.today', el('b', today || !days[6][1] ? `${today} min` : 'Under 1 min'), el('small', 'today')),
    el('div.days', days.map(([d, s]) => el('span', { title: `${Math.round(s / 60)} min` }, el('i', { style: `height:${s ? Math.max(8, (s / max) * 100) : 0}%` }), el('small', 'SMTWTFS'[d.getDay()])))), el('span.more', el('span', 'Stats'), el('i', { html: icon('right', 18) })))];
}

// ---- Song page --------------------------------------------------------
function songPage(song) {
  const { chunks, always } = chunksOf(song);
  const issues = findIssues(song);
  const node = el('main.page');
  const c = el('canvas.print.big');
  const comp = compile(song);
  const mins = Math.floor(comp.endSec / 60);
  const secs = String(Math.round(comp.endSec % 60)).padStart(2, '0');
  node.append(topbar(song.title, '#/', iconBtn('dots', 'Song options', () => songMenu(song))));
  node.append(el('p.meta', [song.composer, keyText(song.key), song.time.join('/'), `${song.tempo} bpm`, `${mins}:${secs}`].filter(Boolean).map((x) => el('span', x))));
  node.append(c);
  if (issues.length) {
    const n = new Set(issues.map((i) => i.bar)).size;
    node.append(el('button.warn', { type: 'button', onclick: () => go(`#/edit/${song.id}?check=1`) }, el('span', el('b', `${plural(n, 'bar')} may have been read wrong`), el('small', 'Tap to compare and fix')), el('span', { html: icon('right', 20) })));
  }
  const next = nextUp(song.id, chunks);
  const slow = slowBars(song.id, song.bars.length);
  const steps = (x) => planOf(song.id, x, chunks);
  const playAll = () => go(`#/play/${song.id}`);
  const goal = Math.round(goalOf(song.id) * 100);
  const up = nextGoal(song.id);
  if (!next) node.append(el('p.muted.tight', `You have learned every part at ${goal}%. Now play it from start to end${up ? ', then take it further' : ''}.`));
  node.append(el('div.row.lead', next ? btn('Practice', () => go(`#/play/${song.id}?chunk=${next.n}`), 'grow', 'play') : btn('Play all', playAll, 'grow', 'play'),
    next ? btn('Play all', playAll, 'ghost grow') : null, btn('Listen', () => go(`#/play/${song.id}?listen=1`), 'ghost grow')));
  const run = lastRun(song);
  const bad = run && (run.weak.length || run.shaky.length);
  node.append(el('div.row', btn('Find my weak bars', () => go(`#/play/${song.id}?through=1`), 'ghost grow', 'check'), run ? btn(bad ? `Last time: ${plural(bad, 'bar')}` : 'Last time: none', () => reportSheet(song, chunks), 'ghost grow') : null));
  const mix = mixable(song.id, chunks);
  if (mix.length > 1 || (!next && up)) {
    node.append(el('div.row', mix.length > 1 ? btn('Mix learned parts', () => go(`#/play/${song.id}?chunk=${mix[Math.floor(Math.random() * mix.length)].n}&mix=1`), 'ghost grow', 'mix') : null,
      !next && up ? btn(`Go for ${Math.round(up * 100)}%`, () => { raiseGoal(song.id); route(); }, 'ghost grow', 'up') : null));
  }
  const done = secondsOf(song.id);
  if (done >= 60) {
    const r = rates(song.id);
    node.append(el('button.statline', { type: 'button', onclick: () => go(`#/stats/${song.id}`) },
      el('span', `${sayTime(done)}${r ? `, ${r.wrong ? plural(r.wrong, 'mistake') : 'no mistakes'} in 100 notes` : ' practiced'}`), el('span.more', el('span', 'Stats'), el('i', { html: icon('right', 18) }))));
  }
  const trouble = troubleRow(song, comp);
  if (trouble) node.append(trouble);

  const slips = troubles(song);
  const rest = slow.filter((b) => !slips.some((x) => x.bars.includes(b))).slice(0, 3 - slips.length);
  if (slips.length || rest.length) {
    node.append(el('h2.sec', 'Your tricky spots'), el('p.muted.tight', slips.length ? 'Where the same notes keep slipping. Tap one to loop just those notes.' : 'Where the music had to wait for you longest. Tap one to loop it with the bars around it.'),
      el('div.row.spots', slips.map((x) => btn(`${cap(sayTrouble(song, x))}, ${plural(x.count, 'note')}`, () => go(`#/play/${song.id}?notes=${x.q}`), 'ghost grow')), rest.map((b) => btn(barNo(song, b) ? `Bar ${barNo(song, b)}` : 'Upbeat', () => go(`#/play/${song.id}?spot=${b}`), 'ghost grow'))));
  }
  const uniq = chunks.filter((x) => !x.empty && !x.sameAs);
  const hard = uniq.filter((x) => x.level === 3).length;
  node.append(el('h2.sec', 'Practice parts'), el('p.muted.tight', `${plural(uniq.length, 'part')} to learn${hard ? `, ${hard} of them tricky` : ''}. ${chunks.some((x) => x.sameAs) ? 'Repeats are marked, so you only learn them once.' : ''}${always.length ? ` Most parts have this in common: ${reasonText(always).replace(/^./, (x) => x.toLowerCase()).replace(': ', ', ')}.` : ''}`));
  const list = el('div.parts');
  for (const x of chunks) {
    if (x.section) list.append(el('h3', x.section));
    if (x.empty) continue;
    const st = chunkState(song.id, x, steps(x));
    const label = st.status === 'done' ? 'Learned' : st.status === 'faster' ? `Up to ${goal}%` : st.status === 'due' ? 'Refresh' : st.status === 'going' ? `Step ${Math.min(st.step + 1, steps(x).length)} of ${steps(x).length}` : '';
    list.append(el(`button.part${x === next ? '.is-next' : ''}${x.sameAs ? '.same' : ''}`, { type: 'button', onclick: () => go(`#/play/${song.id}?chunk=${x.sameAs || x.n}`) },
      el('span.num', String(x.n)),
      el('span.part-t', el('b', cap(barsText(x))), el('small', x.sameAs ? `Same as part ${x.sameAs}` : likeText(song, x) ? likeText(song, x) : x.reasons.length ? reasonText(x.reasons) : ['', 'Nothing tricky here', 'A bit more to play', 'A lot to play'][x.level])),
      el('span.part-r', label ? el(`small.st.${st.status}`, label) : null, x.sameAs ? null : level(x.level))));
  }
  node.append(list);
  const redraw = () => drawPrint(c, song, chunks);
  addEventListener('resize', redraw);
  return { node, shown: redraw, close: () => removeEventListener('resize', redraw) };
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);
function level(n) {
  const e = el('span.lvl', [1, 2, 3].map((i) => el(i <= n ? 'i.on' : 'i')));
  e.setAttribute('role', 'img');
  e.setAttribute('aria-label', ['', 'Easy', 'Medium', 'Tricky'][n]);
  return e;
}

/** A quiet offer to practise the one or two keys that go wrong most. Nothing if there are none, or it was turned down lately. */
export function troubleRow(song, comp) {
  const away = state.settings.keysAway || {};
  const list = hardKeys(new Set(comp.notes.map((n) => n.midi))).filter((k) => !(away[k.midi] > Date.now() - 2 * 86400000));
  if (!list.length) return null;
  const later = () => { state.settings.keysAway = { ...away, ...Object.fromEntries(list.map((k) => [k.midi, Date.now()])) }; saveSettings(); };
  const names = list.map((k) => keyLabel(k.midi, song.key)).join(' and ');
  const row = el('div.trouble',
    el('button', { type: 'button', onclick: () => { later(); go(`#/play/${song.id}?keys=${list.map((k) => k.midi).join('-')}`); } }, el('b', `${names} ${list.length > 1 ? 'slip' : 'slips'} often`), el('small', 'Tap for a short exercise')),
    iconBtn('close', 'Not now', () => { later(); row.remove(); }));
  return row;
}

function songMenu(song) {
  const item = (ic, label, fn) => el('button.item', { type: 'button', html: icon(ic), onclick: () => { s.close(); settle().then(fn); } }, el('span', label));
  const s = sheet(song.title, el('div.menu',
    item('edit', 'Fix notes and fingers', () => go(`#/edit/${song.id}`)),
    item('plus', 'Add another page', () => go(`#/add?to=${song.id}`)),
    item('text', 'Title, speed and repeats', () => details(song)),
    item('share', 'Save as a text file', () => download(`${song.title}.txt`, formatSongText(song))),
    item('undo', 'Reset practice progress', async () => { if (await confirmSheet('Reset progress?', 'All parts of this song go back to the start. The song itself stays.', 'Reset', true)) { delete state.progress[song.id]; if (state.stats[song.id]) state.stats[song.id].spots = {}; await saveProgress(); await saveStats(); route(); } }),
    item('trash', 'Delete song', async () => { if (await confirmSheet('Delete this song?', `"${song.title}" and its practice progress will be removed from this phone.`, 'Delete', true)) { await songs.del(song.id); await meta.del(`crops:${song.id}`); delete state.progress[song.id]; delete state.stats[song.id]; await saveProgress(); await saveStats(); toast('Song deleted'); back('#/'); } })));
}

function details(song) {
  const f = (label, v, attrs = {}) => { const i = el('input.field', { value: v, ...attrs }); return [i, el('label.lab', el('span', label), i)]; };
  const [t, tl] = f('Title', song.title);
  const [c, cl] = f('From / composer', song.composer || '');
  const [b, bl] = f('Full speed (beats per minute)', song.tempo, { type: 'number', min: 20, max: 400, inputMode: 'numeric' });
  let rep = song.playRepeats !== false;
  const hasRep = song.bars.some((x) => x.repeatEnd);
  const s = sheet('Song details', [tl, cl, bl, hasRep ? toggleRow('Play repeats', 'Follow the repeat signs when playing the whole song', rep, (v) => { rep = v; }) : null,
    btn('Save', async () => {
      song.title = t.value.trim() || song.title;
      song.composer = c.value.trim();
      const n = Math.round(+b.value);
      if (!(n >= 20 && n <= 400)) { toast('Full speed must be between 20 and 400.'); b.focus(); return; }
      song.tempo = n;
      song.playRepeats = rep;
      await saveSong(song);
      s.close(); settle().then(route);
    }, 'wide')]);
}

export function download(name, text, type = 'text/plain') {
  const file = new File([text], name.replace(/[\\/:*?"<>|]/g, '-'), { type });
  const a = el('a', { href: URL.createObjectURL(file), download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Saved to your downloads');
}

// ---- Settings ---------------------------------------------------------
export function applyTheme() {
  const t = state.settings.theme;
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = dark ? '#11131F' : '#F3F4F8'; });
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

function settingsPage() {
  const S = state.settings;
  const set = (k) => (v) => { S[k] = v; saveSettings(); if (k === 'theme') applyTheme(); };
  // No file type filter: Android labels downloads in its own way and would hide the backup.
  const pick = el('input', { type: 'file', hidden: true, onchange: async () => {
    const f = pick.files[0]; if (!f) return;
    const done = (r) => { chunkCache.clear(); applyTheme(); toast(`Restored ${plural(r.n, 'song')}`); route(); };
    try {
      const data = JSON.parse(await f.text());
      const r = await importBackup(data);
      if (!r.kept.length) done(r);
      else {
        let use = false;
        const s = sheet('Which version?', [el('p.muted.tight', `${r.kept.slice(0, 5).join(', ')}${r.kept.length > 5 ? ' and more' : ''}: you changed ${r.kept.length > 1 ? 'these songs' : 'this song'} on this phone after the backup was saved.`),
          btn('Keep what is on this phone', () => s.close(), 'wide'), btn("Use the backup's version", () => { use = true; s.close(); }, 'ghost wide')],
        { onclose: () => settle().then(async () => done(use ? await importBackup(data, true) : r)).catch((e) => toast(e.message, 4500)) });
      }
    } catch (e) { toast(e instanceof SyntaxError ? 'That is not a Kanade backup. Single songs go in with "Add a song", then "Open a file".' : e.message, 5000); }
    pick.value = '';
  } });
  const m = el('p.muted.tight');
  const midiBtn = btn('Connect a piano', async () => { m.textContent = await midi.connect(); show(); }, 'ghost');
  const show = () => { if (midi.name) { m.textContent = `Connected: ${midi.name}`; midiBtn.lastChild.textContent = 'Reconnect'; } };
  m.textContent = 'Optional. Plug your piano into the phone with a USB cable and adapter, and Kanade can wait for the right keys.';
  show();
  return { node: el('main.page', topbar('Settings', '#/'),
    el('h2.sec', 'Look'), el('div.lab', el('span', 'Theme'), seg([['auto', 'Phone'], ['light', 'Light'], ['dark', 'Dark']], S.theme, set('theme'), 'Theme')),
    el('div.lab', el('span', 'Note names on the keys'), seg([['off', 'None'], ['c', 'Only C'], ['all', 'All']], S.names, set('names'), 'Note names')),
    toggleRow('Finger numbers', 'Shown on the sheet music', S.fingers, set('fingers')),
    toggleRow('Turn sideways when playing', 'Full screen, with more music in view', S.landscape, set('landscape')),
    el('h2.sec', 'Practice'),
    el('div.lab', el('span', 'Learn parts up to'), seg([[0.7, '70%'], [0.8, '80%'], [0.9, '90%'], [1, '100%']], S.goal, set('goal'), 'Learn parts up to')),
    el('p.muted.tight', 'Parts count as learned at this speed. Once you know the whole song, you can take it faster from there.'),
    el('div.lab', el('span', 'Keys on your piano'), seg([[49, '49'], [61, '61'], [76, '76'], [88, '88']], S.keysSize, set('keysSize'), 'Keys on your piano')),
    el('p.muted.tight', 'While the app listens, the highest key makes the music 5% faster, and the white key below it 5% slower.'),
    el('h2.sec', 'Piano cable (MIDI)'), m, midiBtn,
    el('h2.sec', 'Backup'), el('p.muted.tight', 'Songs live only on this phone. Save a backup before you change phones or clear Chrome.'),
    el('div.row', btn('Save backup', async () => download(`kanade-backup-${dayKey()}.json`, await exportBackup(), 'application/json'), 'ghost grow'), btn('Restore', () => pick.click(), 'ghost grow')), pick,
    el('p.muted.credits', 'Music font: Leland (SIL OFL). Interface font: Figtree (SIL OFL). Piano sound: Salamander Grand Piano by Alexander Holm (CC BY 3.0).')) };
}

// ---- Start ------------------------------------------------------------
async function start() {
  if (history.state?.sheet) history.go(-history.state.sheet); // reloaded while a sheet was open
  await loadState();
  applyTheme();
  await Promise.allSettled([document.fonts.load('40px Leland', '\uE050'), document.fonts.load('700 16px Figtree')]);
  if (!state.settings.seeded) {
    state.settings.seeded = true;
    if (!(await songs.all()).length) await adopt({ ...parseSongText(DEMO).song, id: 'demo' }, 1); // never newer than the one in a backup
    await saveSettings();
  }
  midi.restore();
  if (!location.hash) history.replaceState(null, '', '#/');
  route();
}
start().catch((e) => { app.replaceChildren(el('main.page', el('h1', 'Kanade could not start'), el('p.muted', `${e.message || e}. If you use private browsing, open this page in a normal tab.`))); });

if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
