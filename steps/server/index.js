import { Group } from './group.js';

export { Group };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/manifest.webmanifest') return manifest(url);
    if (url.pathname.startsWith('/api/')) {
      return env.GROUP.get(env.GROUP.idFromName('group')).fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

// On an iPhone the Home Screen app doesn't share storage with Safari, so its start address
// has to carry the personal link or the person would be asked to join again.
function manifest(url) {
  const me = url.searchParams.get('me') || '';
  const start = /^[A-Za-z0-9_-]{10,60}$/.test(me) ? `/#me=${me}` : '/';
  return Response.json({
    id: '/', name: 'Stepoff', short_name: 'Stepoff', start_url: start, scope: '/', display: 'standalone',
    background_color: '#0c0f12', theme_color: '#0c0f12',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-store' } });
}
