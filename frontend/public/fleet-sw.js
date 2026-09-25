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
const CACHE = 'fleetops-fleet-v31';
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
      event.respondWith(fetch(request).then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return resp;
      }).catch(() => caches.match(request)));
      return;
    }

    const dest = request.destination;
    const isCode = dest === 'script' || dest === 'style' || dest === 'worker'
      || url.pathname.startsWith('/assets/')
      || /\.(js|mjs|css|map)$/i.test(url.pathname);

    if (isCode) {
      // Vite filenames contain a content hash, so a cached asset is immutable.
      // Serve it immediately and revalidate in the background. This removes a
      // full network round-trip whenever a page/tab reuses a route chunk.
      const network = fetch(request).then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return resp;
      });
      event.waitUntil(network.catch(() => undefined));
      event.respondWith(
        caches.match(request).then((cached) => {
          if (cached) return cached;
          return network.catch(() => Response.error());
        })
      );
      return;
    }

    if (request.mode === 'navigate' || dest === 'document') {
      event.respondWith(
        fetch(request).then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put('/index.html', copy));
          }
          return resp;
        }).catch(() => caches.match('/index.html'))
      );
      return;
    }

    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((resp) => {
      if (resp.ok) {
        const copy = resp.clone();
        caches.open(CACHE).then((c) => c.put(request, copy));
      }
      return resp;
    })));
  }
});
