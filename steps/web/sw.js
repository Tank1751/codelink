// Always tries the network first, so a new version shows up at once; the copy is only for when there's no connection.
const CACHE = 'stepoff-1';
const FILES = [
  '/',
  '/css/app.css',
  '/js/api.js',
  '/js/app.js',
  '/js/challenge.js',
  '/js/sync.js',
  '/js/ui.js',
  '/js/views.js',
  '/fonts/barlow-condensed-latin-600-normal.woff2',
  '/fonts/barlow-condensed-latin-700-normal.woff2',
  '/fonts/barlow-condensed-latin-ext-600-normal.woff2',
  '/fonts/barlow-condensed-latin-ext-700-normal.woff2',
  '/fonts/barlow-latin-400-normal.woff2',
  '/fonts/barlow-latin-600-normal.woff2',
  '/fonts/barlow-latin-ext-400-normal.woff2',
  '/fonts/barlow-latin-ext-600-normal.woff2',
  '/icons/icon.svg',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/manifest.webmanifest' || url.pathname.endsWith('.apk')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(e.request);
      if (r.ok) e.waitUntil(cache.put(e.request, r.clone()));
      return r;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
