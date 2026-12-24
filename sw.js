// Keeps the app itself (a few small files) available offline. Videos are never cached here.
const CACHE = 'rally-reel-v17';
const SHELL = ['./', 'styles.css?v=17', 'config.js?v=17', 'app.js?v=17', 'ui.js?v=17', 'lineups.js?v=17',
  ...['home', 'room', 'camera', 'gallery', 'editor'].map((s) => `screens/${s}.js?v=17`), 'drive.js?v=17', 'recorder.js?v=17', 'analyzer.js?v=17',
  'highlights.js?v=17', 'renderer.js?v=17', 'demo.js?v=17', 'importer.js?v=17', 'rooms.js?v=17', 'positions.js?v=17', 'vendor/qrcode.js?v=17', 'privacy.html', 'fonts/inter.woff2', 'fonts/barlow-600.woff2', 'fonts/barlow-700.woff2', 'fonts/barlow-800.woff2', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // the page itself is always re-checked so it never pairs with old code
  const req = e.request.mode === 'navigate' ? fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(e.request);
  e.respondWith(req.then((r) => {
    const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});
