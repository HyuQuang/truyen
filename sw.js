/* ==========================================================================
   HYU MULTIVERSE — PWA SERVICE WORKER (NETWORK-FIRST SHELL + OFFLINE FALLBACK)
   - Never caches external APIs (Firebase, YouTube, Gemini, AniList, Google OAuth)
   - Online: always fetches latest GitHub Pages updates immediately
   - Offline: serves cached App Shell cleanly while IndexedDB loads all repos & AI data
   ========================================================================== */
const CACHE_NAME = 'hyu-multiverse-pwa-v10';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './site.webmanifest',
  './favicon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './favicon.ico',
  './css/tokens.css',
  './css/layout.css',
  './css/components.css',
  './css/views.css',
  './css/modals.css',
  './css/long-search.css',
  './css/scroll-craft.css',
  './css/mobile.css',
  './css/motion-fx.css',
  './js/idb-store.js',
  './js/story-extractor.js',
  './js/ai-story-scanner.js',
  './js/yt-bridge.js',
  './js/app.js',
  './js/long-search.js',
  './js/fx-engine.js',
  './js/scroll-craft.js',
  './js/pwa-manager.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(
        APP_SHELL_ASSETS.map((assetUrl) =>
          fetch(new Request(assetUrl, { cache: 'reload' }))
            .then((res) => {
              if (res && res.ok) return cache.put(assetUrl, res);
            })
            .catch(() => {})
        )
      ))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('hyu-multiverse-pwa-') && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Strictly handle same-origin assets ONLY (never intercept Firebase/YouTube/Gemini/AniList/OAuth!)
  if (url.origin !== self.location.origin) return;

  // Navigation requests (HTML): Network-First (bypass stale HTTP cache) -> fallback to cached ./index.html offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./')).then((res) => res || new Response('Offline', { status: 503, statusText: 'Offline' })))
    );
    return;
  }

  const path = url.pathname.toLowerCase();
  const isStaticIcon = /\.(png|ico|webp|jpg|jpeg|svg)$/.test(path) || path.endsWith('.webmanifest');

  if (isStaticIcon) {
    // Stale-While-Revalidate for icons & manifest
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) => {
        const netPromise = fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        }).catch(() => cached || new Response('Offline', { status: 503, statusText: 'Offline' }));
        return cached || netPromise;
      })
    );
    return;
  }

  // Network-First (bypass stale HTTP cache) for JS / CSS / JSON data so new GitHub Pages deploys apply immediately!
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((cached) => cached || new Response('Offline', { status: 503, statusText: 'Offline' })))
  );
});
