/* Ronda service worker: app shell offline. Never caches patient data (patient data lives only in encrypted IndexedDB). */
const VERSION = '__VERSION__';
const CACHE = 'ronda-' + VERSION;
const FILES = __FILES__;
const MATCH = { ignoreSearch: true, ignoreVary: true };

self.addEventListener('install', (e) => {
  // cache: 'reload' garante arquivos novos (ignora o cache HTTP do GitHub Pages)
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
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
  // Só os arquivos do próprio app. Requisições externas (ex.: integração laboratorial) nunca são cacheadas.
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Abre na hora com a versão instalada (sem tela branca em rede lenta).
    // Versões novas chegam pela atualização do service worker, e o app recarrega sozinho.
    e.respondWith(
      caches.open(CACHE)
        .then((c) => c.match('./index.html', MATCH))
        .then((hit) => hit || fetch(req)),
    );
    return;
  }
  e.respondWith(caches.match(req, MATCH).then((hit) => hit || fetch(req)));
});
