/* Factory Manager Pro service worker: app shell works fully offline.
   Bump CACHE_VERSION on every release so phones pick up the new files. */
const CACHE_VERSION = 'fmp-v1.0.0';
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './styles.css',
  './app.js',
  './backup.js',
  './cloud.js',
  './db.js',
  './i18n.js',
  './ledger.js',
  './money.js',
  './repo.js',
  './sync.js',
  './util.js',
  './charts.js',
  './common.js',
  './components.js',
  './receipt.js',
  './v_attendance.js',
  './v_expenses.js',
  './v_overview.js',
  './v_payments.js',
  './v_production.js',
  './v_reports.js',
  './v_settings.js',
  './v_workers.js',
  './views.js',
  './chart.umd.min.js',
  './jspdf.umd.min.js',
  './firebase-app.js',
  './firebase-auth.js',
  './firebase-firestore.js',
  './icon-192.png',
  './icon-512.png',
  './maskable-512.png',
  './apple-touch-icon.png',
];
// Your own Firebase web config. Optional (absent = local-only mode), so it is cached when present, never required.
const OPTIONAL = ['./firebase-config.js'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    await cache.addAll(PRECACHE);
    for (const url of OPTIONAL) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (res.ok) await cache.put(url, res);
      } catch { /* offline or missing: fine */ }
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('fmp-') && k !== CACHE_VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Firebase / Google APIs and anything else off-site go straight to the network.
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const net = await fetch(req);
        return net;
      } catch {
        const cache = await caches.open(CACHE_VERSION);
        return (await cache.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  const isConfig = url.pathname.endsWith('/firebase-config.js');
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    if (isConfig) {
      // Network first so a newly added config is picked up; cached copy when offline.
      try {
        const net = await fetch(req, { cache: 'no-store' });
        if (net.ok) cache.put(req, net.clone());
        return net;
      } catch {
        return (await cache.match(req, { ignoreSearch: true })) || new Response('', { status: 404 });
      }
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const net = await fetch(req);
      if (net.ok && net.type === 'basic') cache.put(req, net.clone());
      return net;
    } catch {
      return Response.error();
    }
  })());
});
