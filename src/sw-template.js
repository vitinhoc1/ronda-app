/* Ronda service worker: app shell offline. Never caches patient data (patient data lives only in encrypted IndexedDB). */
const VERSION = '__VERSION__';
const CACHE = 'ronda-' + VERSION;
// Arquivos grandes (OCR, leitor de PDF): cache próprio, mantido entre versões, preenchido em segundo plano.
const RT = 'rondaheavy-1';
const FILES = __FILES__;
const HEAVY = __HEAVY__;
const MATCH = { ignoreSearch: true, ignoreVary: true };

self.addEventListener('install', (e) => {
  // Instalação pequena (só o app). cache: 'reload' ignora o cache HTTP do GitHub Pages.
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

/** Baixa, um a um, os arquivos grandes que faltam (falhas não impedem nada; tenta de novo depois). */
let warming = null;
function warmHeavy() {
  if (warming) return warming;
  warming = caches.open(RT).then(async (c) => {
    for (const f of HEAVY) {
      if (await c.match(f, MATCH)) continue;
      try { const r = await fetch(new Request(f, { cache: 'reload' })); if (r.ok) await c.put(f, r); } catch { /* offline: tenta depois */ }
    }
    // remove versões antigas que não fazem mais parte do app
    const want = new Set(HEAVY.map((f) => new URL(f, self.location.href).href));
    for (const k of await c.keys()) if (!want.has(k.url.split('?')[0])) await c.delete(k);
  }).catch(() => undefined).then(() => { warming = null; });
  return warming;
}

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ronda-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
  warmHeavy();
});

self.addEventListener('message', (e) => { if (e.data === 'warm') e.waitUntil(warmHeavy()); });

/** Resolve com undefined se a promessa não responder a tempo (o cache do iOS às vezes trava). */
function within(p, ms) {
  return Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Só os arquivos do próprio app. Requisições externas (ex.: integração laboratorial) nunca são cacheadas.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/sw.js')) return; // sempre da rede
  // Recuperação da tela de carregamento (?r=, ?p=): sempre direto da rede
  if (/[?&](r|p)=\d+/.test(url.search)) return;
  if (req.mode === 'navigate') {
    // Abre na hora com a versão instalada (sem tela branca em rede lenta); se o cache não responder, usa a rede.
    e.respondWith(
      within(caches.open(CACHE).then((c) => c.match('./index.html', MATCH)), 3000)
        .then((hit) => hit || fetch(req)),
    );
    return;
  }
  e.respondWith(
    within(caches.match(req, MATCH), 3000).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok && HEAVY.some((f) => url.href.split('?')[0] === new URL(f, self.location.href).href)) {
        const copy = r.clone();
        caches.open(RT).then((c) => c.put(req, copy)).catch(() => undefined);
      }
      return r;
    })),
  );
});
