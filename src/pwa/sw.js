/* Lucid service worker. Hand-written; the build replaces the two placeholders below
 * (see the `lucid-sw` plugin in vite.config.ts). Plain JS on purpose: it is copied, not bundled.
 *
 * - Precaches the app shell (HTML, scripts, styles, fonts, icons, manifest) under a cache named
 *   for this build, so a new deploy installs a fresh cache and the old one is deleted.
 * - Pages: network first, falling back to the cached shell when offline.
 * - Shell files: cache first. Bundled samples: cached the first time they are fetched.
 * - User images never pass through here: they are read from disk or the clipboard as blobs and
 *   never requested over the network. Anything not listed above is left to the network.
 */
const VERSION = '__LUCID_VERSION__';
const PRECACHE = __LUCID_PRECACHE__;
const CACHE = `lucid-${VERSION}`;
const SCOPE = new URL(self.registration.scope);
const SHELL = new URL('./', SCOPE).href;
const PRECACHE_URLS = new Set(PRECACHE.map((p) => new URL(p, SCOPE).href));
const RUNTIME_DIRS = ['samples/'].map((d) => new URL(d, SCOPE).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([...PRECACHE_URLS].map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('lucid-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin || !url.href.startsWith(SCOPE.href)) return;
  url.hash = '';

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => (await caches.match(SHELL, { cacheName: CACHE })) || (await caches.match(new URL('index.html', SCOPE).href, { cacheName: CACHE })) || Response.error()),
    );
    return;
  }

  const href = url.href.split('?')[0];
  if (PRECACHE_URLS.has(href)) {
    event.respondWith(caches.match(href, { cacheName: CACHE }).then((hit) => hit || fetch(req)));
    return;
  }

  if (RUNTIME_DIRS.some((d) => href.startsWith(d))) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(href);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && res.type === 'basic') await cache.put(href, res.clone());
        return res;
      }),
    );
  }
});
