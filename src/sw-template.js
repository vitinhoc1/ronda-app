/* Ronda service worker: app shell offline. Never caches patient data (patient data lives only in encrypted IndexedDB). */
const VERSION = '__VERSION__';
const CACHE = 'ronda-' + VERSION;
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('ronda-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only the app's own static files. External requests (e.g. lab integration) are never cached.
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // no-store: ignora o cache HTTP do GitHub Pages (10 min), para que cada abertura pegue a versão nova
    e.respondWith(fetch(req.url, { cache: 'no-store', credentials: 'same-origin' }).catch(() => caches.match('./index.html', { ignoreSearch: true, ignoreVary: true }).then((r) => r || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req)));
});
