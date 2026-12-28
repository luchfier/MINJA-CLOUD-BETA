// Minja Photobooth & Management Portals PWA Service Worker
const CACHE_NAME = 'minja-portal-v4';

const STATIC_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/partner-manifest.webmanifest',
  '/owner-manifest.webmanifest',
  '/operator-manifest.webmanifest',
  '/icons/minja-icon.png',
  '/icons/minja-icon-192.png',
  '/icons/minja-icon-512.png',
];

// Install Event
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

// Activate Event: Bersihkan cache versi lama
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// Fetch Event: Hanya tangani GET same-origin non-API; jangan pernah cegat R2/cross-origin atau fallback HTML untuk JS/CSS
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }

  // Abaikan cross-origin (Cloudflare R2, Google Fonts, CDN eksternal) & WebSocket
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/storage/')) return;

  // Aset statis hashed Vite (/assets/) & ikon/manifest lokal: Cache-First
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.png' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/partner-manifest.webmanifest' ||
    url.pathname === '/owner-manifest.webmanifest' ||
    url.pathname === '/operator-manifest.webmanifest'
  ) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        return (
          cached ||
          fetch(event.request).then((response) => {
            if (response && response.ok) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
            return response;
          })
        );
      })
    );
    return;
  }

  // Navigasi halaman HTML: Network-First dengan fallback offline ke '/'
  const acceptHeader = event.request.headers.get('accept') || '';
  if (event.request.mode === 'navigate' || acceptHeader.includes('text/html')) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok && (url.pathname === '/' || url.pathname === '/partner')) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => {
          return caches.match(event.request).then((cached) => {
            return cached || caches.match('/').then((root) => root || Response.error());
          });
        })
    );
  }
});

