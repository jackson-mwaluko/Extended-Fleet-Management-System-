/* FleetOps service worker.
 *
 * Two jobs:
 *  1) App-shell caching so the driver UI still loads with no signal.
 *  2) An offline write queue: POST/PATCH/PUT requests that fail while offline
 *     are stored in IndexedDB and replayed when connectivity returns (via the
 *     Background Sync API, with a message fallback).
 *
 * NOTE: a service worker only registers over HTTPS (or localhost). This file is
 * the real, working pipeline; a production PWA still needs an HTTPS deployment
 * and, for live GPS, a device/telematics feed calling POST /api/fleet/tracking/ping.
 */
// Bump this whenever the fetch strategy changes so existing clients discard
// entries written by the older cache-first asset handler.
// v34: never keep the app's index.html as a file. A host that answers missing
// files with index.html (CloudFront/S3 error pages) had left HTML cached under
// /models/fleet-truck.glb, so the 3D truck kept failing after the real file was
// deployed. Bumping the name throws those entries away.
const CACHE = 'fleetops-fleet-v34';
const APP_SHELL = ['/', '/index.html', '/favicon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// ── IndexedDB helpers for the queue ──────────────────────────────────────────
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('fleetops-fleet-queue', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('requests', { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function queueAdd(entry) {
  const db = await idb();
  return new Promise((res, rej) => { const tx = db.transaction('requests', 'readwrite'); tx.objectStore('requests').add(entry); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}
async function queueAll() {
  const db = await idb();
  return new Promise((res) => { const tx = db.transaction('requests', 'readonly'); const r = tx.objectStore('requests').getAll(); r.onsuccess = () => res(r.result || []); });
}
async function queueDelete(id) {
  const db = await idb();
  return new Promise((res) => { const tx = db.transaction('requests', 'readwrite'); tx.objectStore('requests').delete(id); tx.oncomplete = res; });
}

async function replayQueue() {
  const items = await queueAll();
  for (const item of items) {
    try {
      const resp = await fetch(item.url, { method: item.method, headers: item.headers, body: item.body });
      if (resp.ok) await queueDelete(item.id);
    } catch { /* still offline — leave in queue */ }
  }
  const clients = await self.clients.matchAll();
  clients.forEach((c) => c.postMessage({ type: 'FLEET_SYNC_DONE' }));
}

self.addEventListener('sync', (event) => { if (event.tag === 'fleet-queue') event.waitUntil(replayQueue()); });
self.addEventListener('message', (event) => { if (event.data?.type === 'FLEET_REPLAY') replayQueue(); });

// ── Fetch strategy ───────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Queue mutating API calls that fail offline (fleet endpoints only).
  const isWrite = ['POST', 'PUT', 'PATCH'].includes(request.method);
  if (isWrite && url.pathname.startsWith('/api/fleet/')) {
    event.respondWith((async () => {
      try {
        return await fetch(request.clone());
      } catch {
        const body = await request.clone().text();
        const headers = {}; request.headers.forEach((v, k) => { headers[k] = v; });
        await queueAdd({ url: request.url, method: request.method, headers, body, queuedAt: Date.now() });
        try { await self.registration.sync.register('fleet-queue'); } catch { /* no bg sync */ }
        return new Response(JSON.stringify({ success: true, queued: true, message: 'Saved offline — will sync when back online.' }), { status: 202, headers: { 'Content-Type': 'application/json' } });
      }
    })());
    return;
  }

  // GET: network-first for API. Hashed JS/CSS must NEVER fall back to
  // index.html — that used to execute HTML as a module and white-screen the app
  // until a manual refresh. Document navigations keep an offline HTML shell.
  if (request.method === 'GET') {
    if (url.pathname.startsWith('/api/')) {
      event.respondWith(fetch(request).catch(() => caches.match(request)));
      return;
    }

    // A previous SPA fallback may have cached index.html under this URL.
    // Always refresh the manifest from the network before using the cache.
    if (url.pathname === '/manifest.webmanifest') {
      event.respondWith((async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            // An SPA fallback can return index.html with status 200 for a
            // missing manifest. Never cache that HTML as a web manifest.
            const contentType = response.headers.get('content-type') || '';
            let valid = /(?:application\/manifest\+json|application\/json)/i.test(contentType);
            if (valid) {
              try { valid = !!(await response.clone().json())?.name; } catch { valid = false; }
            }
            if (valid) {
              const copy = response.clone();
              event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
              return response;
            }
          }
          return (await caches.match(request)) || response;
        } catch {
          return (await caches.match(request)) || Response.error();
        }
      })());
      return;
    }

    const dest = request.destination;
    const isCode = dest === 'script' || dest === 'style' || dest === 'worker'
      || url.pathname.startsWith('/assets/')
      || /\.(js|mjs|css|map)$/i.test(url.pathname);

    if (isCode) {
      // Fetch code from this deployment first. Cache-first can serve a route
      // chunk from an old deployment after a new index.html has been installed;
      // the browser then fails the import and the app has to reload the tab.
      // Hashed files are still cached for offline use when the network is down.
      event.respondWith((async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
          }
          return response;
        } catch {
          return (await caches.match(request)) || Response.error();
        }
      })());
      return;
    }

    if (request.mode === 'navigate' || dest === 'document') {
      event.respondWith((async () => {
        try {
          const resp = await fetch(request);
          if (resp.ok) {
            const copy = resp.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.put('/index.html', copy)));
          }
          return resp;
        } catch {
          return (await caches.match('/index.html')) || Response.error();
        }
      })());
      return;
    }

    // Other files (images, the 3D model…). A web page is never a valid answer
    // for one of these: it is the host's fallback for a missing file, so it is
    // neither served from the cache nor stored in it.
    const isHtml = (resp) => /text\/html/i.test(resp?.headers?.get('content-type') || '');
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached && !isHtml(cached)) return cached;
      const resp = await fetch(request);
      if (resp.ok && !isHtml(resp)) {
        const copy = resp.clone();
        event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
      }
      return resp;
    })());
  }
});
