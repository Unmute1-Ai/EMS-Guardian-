/**
 * EMS Guardian offline service worker — precached app shell with a
 * cache-first runtime pass and network fallback. Registered by ALL builds
 * (OD-5 spec D1): without it the app is unreachable on a hotspot with no
 * internet. AI endpoints stay uncached and unreachable offline.
 *
 * Plain ES, no build step, no dependencies. `PRECACHE_URLS` is rewritten at
 * build time by the sw-precache-manifest plugin in vite.config.ts.
 */
const CACHE_NAME = 'ems-guardian-offline-v3';

/** App-shell entries installed on first visit; asset list injected by the
 *  build. Missing entries are skipped — the runtime cache covers them after
 *  first use. */
const PRECACHE_URLS = /* @precache */ [
  '/index.html',
  '/manifest.webmanifest',
];

// Cross-origin assets cached for offline use after first load.
const MODEL_ASSET_RE = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@mediapipe\//i; // MediaPipe hands model (ASL)
const TILE_RE = /^https:\/\/([a-d]\.)?tile\.openstreetmap\.org\//i; // map tiles (OSM + subdomains)

// AI endpoints are dynamic and carry the caller's API key — never cached.
function isAiEndpoint(url) {
  return (
    url.hostname === 'generativelanguage.googleapis.com' ||
    url.hostname === 'api.elevenlabs.io'
  );
}

async function precacheShell() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(
    PRECACHE_URLS.map(async (url) => {
      try {
        const response = await fetch(new Request(url, { cache: 'reload' }));
        if (response.ok) await cache.put(url, response);
      } catch {
        // A skipped precache entry only costs an offline replay until the
        // next online visit; never block installation on it.
      }
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (isAiEndpoint(url)) return;

  const cacheable =
    url.origin === self.location.origin ||
    request.mode === 'navigate' ||
    MODEL_ASSET_RE.test(request.url) ||
    TILE_RE.test(request.url);
  if (!cacheable) return;

  event.respondWith(cacheFirst(request));
});

const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>U1 Field — Offline</title><style>body{background:#070B12;color:#22c55e;font-family:monospace;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}p{border:1px solid #1f2937;padding:16px;font-size:12px;letter-spacing:.2em;text-transform:uppercase}</style></head><body><p>Offline — reopen the app once online to refresh the shell.</p></body></html>`;

/**
 * Cache-first with network fallback: any GET the SW sees for a cacheable
 * target is served from the runtime cache when present, otherwise fetched and
 * stored for the next offline use (opaque responses from models/tiles included).
 */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === 'opaque')) {
      // Best-effort write; a failed cache entry only costs an offline replay.
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    if (request.mode === 'navigate') {
      // Argus 911 Access must open as itself offline, never as the responder app.
      const is911 = new URL(request.url).pathname.startsWith('/911');
      const shell = is911
        ? (await cache.match('/911/index.html', { ignoreVary: true })) || (await cache.match('/911/', { ignoreVary: true }))
        : (await cache.match('/index.html', { ignoreVary: true })) || (await cache.match('/', { ignoreVary: true }));
      if (shell) return shell;
      return new Response(OFFLINE_HTML, {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    // Nothing cached and the network is down: surface the failure instead of
    // answering with a fake success.
    throw error;
  }
}
