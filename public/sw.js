// Service Worker for Proxmox VM Boot Manager (PWA offline shell, Directive 11).
const CACHE_NAME = 'proxmox-pwa-v2';

self.addEventListener('install', () => {
  self.skipWaiting();
});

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

// Chrome requires a physical fetch listener for PWA install criteria
self.addEventListener('fetch', (event) => {
  // Bypass non-GET requests, Next.js internal chunks, dev server HMR, and API endpoints
  if (
    event.request.method !== 'GET' ||
    event.request.url.includes('/_next/') ||
    event.request.url.includes('/api/') ||
    event.request.url.includes('webpack') ||
    event.request.url.includes('hot-update')
  ) {
    return;
  }

  // Pass through directly to network, with safe offline fallback
  event.respondWith(
    fetch(event.request).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request);
      if (cached) {
        return cached;
      }
      return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
    })
  );
});
