// Keeps the app itself (a few small files) available offline. Videos are never cached here.
const CACHE = 'rally-reel-v16';
const SHELL = ['./', 'styles.css?v=16', 'config.js?v=16', 'app.js?v=16', 'ui.js?v=16', 'lineups.js?v=16',
  ...['home', 'room', 'camera', 'gallery', 'editor'].map((s) => `screens/${s}.js?v=16`), 'drive.js?v=16', 'recorder.js?v=16', 'analyzer.js?v=16',
  'highlights.js?v=16', 'renderer.js?v=16', 'demo.js?v=16', 'importer.js?v=16', 'rooms.js?v=16', 'positions.js?v=16', 'vendor/qrcode.js?v=16', 'privacy.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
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
