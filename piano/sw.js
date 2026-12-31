// Keeps the whole app on the phone so it opens offline.
// Run "npm run stamp" after changing any file: phones fetch the new version only when this name changes.
const CACHE = 'kanade-2773f96f1d';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/leland.woff2', 'fonts/figtree-latin-wght-normal.woff2', 'fonts/figtree-latin-ext-wght-normal.woff2',
  ...['add', 'analyze', 'app', 'bars', 'coach', 'demo', 'drill', 'ear', 'ear-net', 'ear-net2', 'editor', 'engine', 'fingering', 'harmony', 'import', 'keys', 'layout', 'mic', 'midi', 'model', 'omr', 'omr-glyphs', 'omr-rhythm', 'omr-worker', 'page', 'picker', 'player', 'practice', 'repeats', 'report', 'score', 'songprint', 'sound', 'stats', 'through', 'statspage', 'store', 'text', 'theory', 'ui'].map((n) => `js/${n}.js`),
  ...['C2', 'Fs2', 'C3', 'Fs3', 'C4', 'Fs4', 'C5', 'Fs5', 'C6', 'Fs6'].map((n) => `sounds/${n}.mp3`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('kanade-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok) c.put(e.request, r.clone());
    return r;
  })());
});
