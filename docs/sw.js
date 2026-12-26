// Service worker of Adventure Lab Ops (installable app). Only the app shell is cached (cache-first); the Apps Script API is NEVER cached.
// IMPORTANT: bump CACHE on EVERY change under docs/ (index.html, manifest, icons). A new CACHE string makes sw.js differ → the phone installs it,
// downloads the fresh shell, deletes old caches, and the page reloads once.
// Round 93: the shell is fetched with a ?v=<CACHE> query (past the browser AND GitHub's CDN cache) and stored under its plain URL;
// activate only deletes OUR old SHELL caches (al-ops-v<N>), never the sellers' app cache (al-vend-*) nor the document files cache (al-ops-docs, round 95: opened Activos documents, kept across version bumps).
const CACHE = 'al-ops-v135';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-512-maskable.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u =>
    fetch(new Request(u + (u.indexOf('?') < 0 ? '?' : '&') + 'v=' + CACHE, { cache: 'reload' })).then(r => {
      if (!r.ok) throw new Error('shell ' + u + ' ' + r.status);
      // round 147: Cloudflare redirects index.html → ./ ; a redirected answer can't open a page from the cache, so it is stored as a clean copy
      return r.redirected ? r.blob().then(b => c.put(new Request(u), new Response(b, { headers: { 'Content-Type': r.headers.get('Content-Type') || 'text/html; charset=utf-8' } }))) : c.put(new Request(u), r);
    })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => /^al-ops-v\d+$/.test(k) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  // anything that is not a same-origin GET (the Apps Script web app is another origin and POST) goes straight to the network, untouched
  if (r.method !== 'GET' || u.origin !== self.location.origin) return;
  if (/\/(vendedores|opinion)\//.test(u.pathname)) return; // the sellers' app has its own worker; the guests' page (round 139) is never cached
  if (/\/sw\.js$/.test(u.pathname)) return;           // the version check always reaches the network
  const nav = r.mode === 'navigate';
  e.respondWith(caches.open(CACHE).then(c => c.match(nav ? './index.html' : r, { ignoreSearch: nav }).then(hit => hit || fetch(r))));
});
