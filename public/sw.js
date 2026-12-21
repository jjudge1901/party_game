/* ============================================================
   GameArcade — Offline Road-Trip Service Worker (public/sw.js)
   Pre-caches the Car Mode shell, isomorphic reducers, audio engine,
   and stored content packs for zero-signal highway gameplay.

   Strategy (Blind M7): NETWORK-FIRST with cache fallback, scoped
   strictly to Car Mode offline assets. Online phones always receive
   the latest deploy, and live routes (/arcade, /demo, /join/*,
   Socket.IO, auth APIs) bypass the Service Worker completely.
   ============================================================ */
const CACHE_VERSION = 'v4';
const CACHE_NAME = `game-arcade-car-${CACHE_VERSION}`;

const PRECACHE_URLS = [
  '/arcade/car',
  '/shared/common.css',
  '/shared/doublejs-theme.css',
  '/shared/visual-polish.css',
  '/shared/arcade-config.js',
  '/shared/arcade-audio.js',
  '/shared/games/wouldYouRather.js',
  '/shared/games/triviaCar.js',
  '/arcade/arcade.css',
  '/arcade/carAudioEngine.js',
  '/arcade/carOfflineRunner.js',
  '/manifest.json',
  '/api/packs/wouldYouRatherPack.json',
  '/api/packs/triviaPack.json',
];

const OFFLINE_PATHS = new Set(PRECACHE_URLS);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        const entries = typeof Request === 'function'
          ? PRECACHE_URLS.map((u) => new Request(u, { cache: 'reload' }))
          : PRECACHE_URLS;
        return cache.addAll(entries);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/socket.io/')) return;
  if (url.searchParams.has('includeSpicy')) return;
  if (!OFFLINE_PATHS.has(url.pathname)) return;

  const cacheKey = url.pathname;
  event.respondWith(
    fetch(request)
      .then((resp) => {
        const cacheControl = resp && resp.headers && typeof resp.headers.get === 'function'
          ? (resp.headers.get('cache-control') || '')
          : '';
        const isBasic = !resp || !resp.type || resp.type === 'basic';
        const cacheable = Boolean(
          resp &&
          resp.status === 200 &&
          !resp.redirected &&
          isBasic &&
          !cacheControl.includes('no-store')
        );
        if (cacheable) {
          const clone = resp.clone();
          const cacheWrite = caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, clone)).catch((err) => {
            console.warn('[SW] Cache write failed:', err && err.message ? err.message : err);
          });
          if (typeof event.waitUntil === 'function') event.waitUntil(cacheWrite);
        }
        return resp;
      })
      .catch(() => caches.match(cacheKey).then((cached) => {
        if (cached) return cached;
        if (typeof Response === 'function' && typeof Response.error === 'function') {
          return Response.error();
        }
        return Promise.reject(new Error('Offline and not cached'));
      }))
  );
});
