// Saves everything on the phone (IndexedDB). Nothing is sent anywhere.
let dbp;
function db() {
  dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('kanade', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('songs', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => ok(req && req.result);
    t.onerror = t.onabort = () => no(mode === 'readwrite' ? Object.assign(new Error('Could not save. The phone may be out of space.'), { full: true, cause: t.error }) : t.error);
  });
}
export const songs = {
  all: () => tx('songs', 'readonly', (s) => s.getAll()),
  get: (id) => tx('songs', 'readonly', (s) => s.get(id)),
  put: (song) => tx('songs', 'readwrite', (s) => s.put(song)),
  del: (id) => tx('songs', 'readwrite', (s) => s.delete(id)),
};
export const meta = {
  get: (k) => tx('meta', 'readonly', (s) => s.get(k)),
  put: (k, v) => tx('meta', 'readwrite', (s) => s.put(v, k)),
  del: (k) => tx('meta', 'readwrite', (s) => s.delete(k)),
};

const DEFAULTS = { theme: 'auto', names: 'c', fingers: true, backing: true, style: null, click: false, countIn: true, notes: 'off', landscape: true, zoom: 1, goal: 0.8, climb: true, hear: 'off', free: true, together: false, repeats: true, paperSize: 1, practice: 'wait', freeHear: 'keep', keysSize: 61, speedKeys: true, phones: false, strict: 'normal' };
export const state = { settings: { ...DEFAULTS }, progress: {}, log: {}, keys: {}, stats: {} };

/** Practice needs to listen; without that it is Free play. */
function tidyMode() { if (state.settings.hear === 'off') state.settings.free = true; }
export async function loadState() {
  const [s, p, l, k, z] = await Promise.all(['settings', 'progress', 'log', 'keys', 'stats'].map(meta.get));
  Object.assign(state.settings, s);
  if (s && !('free' in s)) { // before Free play could listen, listening always meant Practice
    state.settings.free = (s.hear || 'off') === 'off';
    if (state.settings.free && s.micKnown) state.settings.hear = 'keep';
  }
  tidyMode();
  state.progress = p || {};
  state.log = l || {};
  state.keys = k || {};
  state.stats = z || {};
}
export const saveSettings = () => meta.put('settings', { ...state.settings });
export const saveKeys = () => meta.put('keys', state.keys);
export const saveStats = () => meta.put('stats', state.stats);
export const saveProgress = () => meta.put('progress', state.progress);

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function logPractice(seconds) {
  if (!(seconds > 0)) return;
  const k = dayKey();
  state.log[k] = (state.log[k] || 0) + seconds;
  meta.put('log', state.log);
}

export async function exportBackup() {
  const all = await songs.all();
  const crops = {};
  for (const s of all) { const c = await meta.get(`crops:${s.id}`); if (c) crops[s.id] = c; }
  return JSON.stringify({ kanade: 1, songs: all, progress: state.progress, log: state.log, keys: state.keys, stats: state.stats, settings: state.settings, crops });
}
/** A song from a file may be damaged: keep it only if the app can work with it. */
export function cleanSong(s) {
  if (!s || typeof s.id !== 'string' || !Array.isArray(s.bars) || !s.bars.length) return null;
  const okTime = (t) => Array.isArray(t) && t.length === 2 && t[0] > 0 && t[0] <= 32 && [1, 2, 4, 8, 16, 32].includes(t[1]);
  const okEvent = (e) => e && [1, 2, 4, 8, 16, 32].includes(e.b) && Array.isArray(e.n) && e.n.every((p) => p && Number.isInteger(p.l) && p.l >= 0 && p.l < 7 && Number.isInteger(p.o) && p.o >= 0 && p.o < 10 && Number.isInteger(p.a) && Math.abs(p.a) <= 2)
    && (!e.dots || [1, 2, 3].includes(+e.dots)) && (e.tup == null || (Array.isArray(e.tup) && e.tup.length === 2 && e.tup.every((x) => Number.isInteger(x) && x > 0 && x < 64)));
  const okHand = (h) => Array.isArray(h) && h.every((v) => Array.isArray(v) && v.every(okEvent));
  if (!s.bars.every((b) => b && okHand(b.R) && okHand(b.L) && (b.time == null || okTime(b.time)))) return null;
  s.title = String(s.title ?? '') || 'Song';
  s.composer = typeof s.composer === 'string' ? s.composer : '';
  if (!okTime(s.time)) s.time = [4, 4];
  if (!Number.isInteger(s.key) || Math.abs(s.key) > 7) s.key = 0;
  if (!(s.tempo >= 20 && s.tempo <= 400)) s.tempo = 100;
  for (const b of s.bars) for (const k of ['section', 'unsure']) if (b[k] != null) b[k] = String(b[k]);
  return s;
}
export async function importBackup(data, force = false) {
  if (!data || data.kanade !== 1 || !Array.isArray(data.songs)) throw new Error('That file is not a Kanade backup.');
  const mine = new Map((await songs.all()).map((s) => [s.id, s]));
  let n = 0;
  const kept = []; // songs where the phone's version is newer and different
  for (const raw of data.songs) {
    const s = cleanSong(raw);
    if (!s) continue;
    const own = mine.get(s.id);
    if (!force && (own?.updated || 0) > (s.updated || 0)) {
      if (JSON.stringify([own.title, own.bars]) === JSON.stringify([s.title, s.bars])) n++; else kept.push(own.title);
      continue;
    }
    n++;
    await songs.put(s);
    const c = data.crops?.[s.id];
    if (Array.isArray(c)) await meta.put(`crops:${s.id}`, c.map((x) => (typeof x === 'string' && x.startsWith('data:image/') ? x : null)));
  }
  for (const [id, p] of Object.entries(data.progress || {})) {
    if (p && typeof p.chunks === 'object' && p.chunks && (p.last || 0) >= (state.progress[id]?.last || 0)) state.progress[id] = p;
  }
  if (['band', 'pad', 'beat'].includes(data.settings?.style)) state.settings.style = data.settings.style;
  for (const k of Object.keys(DEFAULTS)) if (typeof data.settings?.[k] === typeof DEFAULTS[k]) state.settings[k] = data.settings[k];
  const only = { goal: [0.7, 0.8, 0.9, 1], hear: ['off', 'wait', 'keep'], practice: ['wait', 'keep'], freeHear: ['off', 'wait', 'keep'], keysSize: [49, 61, 76, 88], strict: ['easy', 'normal', 'strict'] };
  for (const k of Object.keys(only)) if (!only[k].includes(state.settings[k])) state.settings[k] = DEFAULTS[k];
  if (data.settings && !('free' in data.settings)) state.settings.free = state.settings.hear === 'off';
  tidyMode();
  for (const [k, v] of Object.entries(data.log || {})) state.log[k] = Math.max(state.log[k] || 0, +v || 0);
  for (const [m, k] of Object.entries(data.keys || {})) if (+m >= 21 && +m <= 108 && k?.n > (state.keys[m]?.n || 0) && k.bad >= 0) state.keys[m] = { n: +k.n, bad: +k.bad, hand: k.hand === 'L' ? 'L' : 'R' };
  const fine = (a) => Array.isArray(a) && a.slice(0, 3).every((x) => Number.isFinite(x) && x >= 0);
  for (const [id, z] of Object.entries(data.stats || {})) {
    if (!z || typeof z !== 'object') continue;
    const own = (state.stats[id] ||= {});
    own.days ||= {}; own.spots ||= {};
    for (const [d, v] of Object.entries(z.days || {})) if (/^\d{4}-\d\d-\d\d$/.test(d) && fine(v) && v[3] >= 0 && !(own.days[d]?.[0] >= v[0])) own.days[d] = v.slice(0, 4);
    if (Object.keys(own.spots).length || !Number.isInteger(z.of)) continue; // what this phone heard is the newer
    own.of = z.of;
    for (const [k, v] of Object.entries(z.spots || {})) if (/^\d+\.\d+$/.test(k) && fine(v)) own.spots[k] = [v[0], v[1], v[2], ['R', 'L'].includes(v[3]) ? v[3] : 'RL'];
  }
  await Promise.all([saveProgress(), saveSettings(), saveKeys(), saveStats(), meta.put('log', state.log)]);
  return { n, kept };
}
