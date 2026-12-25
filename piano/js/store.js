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
    t.onerror = t.onabort = () => no(t.error);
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

const DEFAULTS = { theme: 'auto', names: 'c', fingers: true, backing: true, style: 'band', click: false, countIn: true, notes: 'off', landscape: true, zoom: 1 };
export const state = { settings: { ...DEFAULTS }, progress: {}, log: {} };

export async function loadState() {
  const [s, p, l] = await Promise.all(['settings', 'progress', 'log'].map(meta.get));
  Object.assign(state.settings, s);
  state.progress = p || {};
  state.log = l || {};
}
export const saveSettings = () => meta.put('settings', { ...state.settings });
export const saveProgress = () => meta.put('progress', state.progress);

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function logPractice(seconds) {
  if (!(seconds > 0)) return;
  const k = dayKey();
  state.log[k] = (state.log[k] || 0) + seconds;
  meta.put('log', state.log);
}

export async function exportBackup() {
  return JSON.stringify({ kanade: 1, songs: await songs.all(), progress: state.progress, log: state.log });
}
export async function importBackup(data) {
  if (!data || data.kanade !== 1 || !Array.isArray(data.songs)) throw new Error('That file is not a Kanade backup.');
  let n = 0;
  for (const s of data.songs) if (s && s.id && Array.isArray(s.bars)) { await songs.put(s); n++; }
  Object.assign(state.progress, data.progress || {});
  for (const [k, v] of Object.entries(data.log || {})) state.log[k] = Math.max(state.log[k] || 0, +v || 0);
  await Promise.all([saveProgress(), meta.put('log', state.log)]);
  return n;
}
