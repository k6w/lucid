/* Lucid service worker. Hand-written; the build replaces the two placeholders below
 * (see the `lucid-sw` plugin in vite.config.ts). Plain JS on purpose: it is copied, not bundled.
 *
 * - Precaches the app shell (HTML, scripts, styles, fonts, icons, manifest) under a cache named
 *   for this build, so a new deploy installs a fresh cache and the old one is deleted.
 * - Pages: network first, falling back to the cached shell when offline.
 * - Shell files: cache first. Bundled samples: cached the first time they are fetched.
 * - ONNX Runtime (29 MB, versioned path) has a cache of its own that survives deploys. The model
 *   weights are cached by the neural worker itself (src/neural/model.ts), so they pass through.
 * - Every response gets the two headers that make the page cross-origin isolated. GitHub Pages
 *   cannot send them, and without them the CPU engine is limited to one thread.
 * - User images never pass through here: they are read from disk or the clipboard as blobs and
 *   never requested over the network. Anything not listed above is left to the network.
 */
const VERSION = '__LUCID_VERSION__';
const PRECACHE = __LUCID_PRECACHE__;
const CACHE = `lucid-${VERSION}`;
const SCOPE = new URL(self.registration.scope);
const SHELL = new URL('./', SCOPE).href;
const PRECACHE_URLS = new Set(PRECACHE.map((p) => new URL(p, SCOPE).href));
const ORT_CACHE = 'ort-lucid';
const ORT_DIR = new URL('__LUCID_ORT__', SCOPE).href;
const RUNTIME_DIRS = ['samples/', 'models/'].map((d) => new URL(d, SCOPE).href);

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
      .then(() => caches.open(ORT_CACHE))
      .then(async (cache) => {
        for (const old of await cache.keys()) if (!old.url.startsWith(ORT_DIR)) await cache.delete(old);
      })
      .then(() => self.clients.claim()),
  );
});

/** The same response with the isolation headers. */
function isolate(res) {
  if (res.type === 'error' || res.type === 'opaque' || res.type === 'opaqueredirect') return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  const empty = res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(empty ? null : res.body, { status: res.status, statusText: res.statusText, headers });
}

/** From the cache if it is there, else from the network and into the cache. */
async function cacheFirst(cacheName, req, href) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(href);
  if (hit) return hit;
  const res = await fetch(req);
  // A full disk must not fail the request.
  if (res.ok && res.type === 'basic') await cache.put(href, res.clone()).catch(() => {});
  return res;
}

async function page(req) {
  try {
    return await fetch(req);
  } catch {
    const shell = (url) => caches.match(url, { cacheName: CACHE });
    return (await shell(SHELL)) || (await shell(new URL('index.html', SCOPE).href)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin || !url.href.startsWith(SCOPE.href)) return;
  url.hash = '';
  const href = url.href.split('?')[0];

  let answer;
  if (req.mode === 'navigate') answer = page(req);
  else if (PRECACHE_URLS.has(href)) answer = caches.match(href, { cacheName: CACHE }).then((hit) => hit || fetch(req));
  else if (href.startsWith(ORT_DIR)) answer = cacheFirst(ORT_CACHE, req, href);
  else if (!href.endsWith('.bin') && RUNTIME_DIRS.some((d) => href.startsWith(d))) answer = cacheFirst(CACHE, req, href);
  else answer = fetch(req);
  event.respondWith(answer.then(isolate));
});
