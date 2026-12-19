/* ============================================================
   GameArcade — Offline Road-Trip Service Worker (public/sw.js)
   Pre-caches Car Mode shell, isomorphic reducers, audio engine,
   and stored content packs for zero-signal highway gameplay.
   ============================================================ */
const CACHE_NAME = 'game-arcade-car-v1';

const PRECACHE_URLS = [
  '/arcade',
  '/arcade/car',
  '/shared/common.css',
  '/shared/visual-polish.css',
  '/shared/arcade-config.js',
  '/shared/games/wouldYouRather.js',
  '/shared/games/triviaCar.js',
  '/arcade/arcade.css',
  '/arcade/wyrRenderer.js',
  '/arcade/arcade.js',
  '/arcade/carAudioEngine.js',
  '/arcade/carOfflineRunner.js',
  '/manifest.json',
  '/api/packs/wouldYouRatherPack.json',
  '/api/packs/triviaPack.json',
  '/api/packs/jeopardyPack.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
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
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/socket.io/')) return;
  if (url.searchParams.has('includeSpicy')) return;

  const isCacheablePath =
    url.pathname === '/arcade' ||
    url.pathname.startsWith('/arcade/') ||
    url.pathname.startsWith('/shared/') ||
    url.pathname.startsWith('/api/packs/') ||
    url.pathname === '/manifest.json';
  if (!isCacheablePath) return;

  const cacheKey = url.pathname;
  event.respondWith(
    caches.match(cacheKey).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((resp) => {
        const cacheControl = resp && resp.headers ? (resp.headers.get('cache-control') || '') : '';
        const cacheable = resp && resp.status === 200 && !cacheControl.includes('no-store');
        if (cacheable) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, clone));
        }
        return resp;
      });
    })
  );
});
