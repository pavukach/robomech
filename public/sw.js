// ROBOMECH service worker. Hand-written, no build step. See docs/netcode.md "Offline".
// - assets/* (hashed, immutable): cache-first, cached on first fetch.
// - pages: network-first, cached copy when offline.
// - other same-origin files (manifest, icons): network-first with cache fallback.
// - cross-origin and non-GET requests: not touched.
// Bump VERSION to drop every cache.
const VERSION = "v1";
const SHELL = `robomech-shell-${VERSION}`;
const ASSETS = `robomech-assets-${VERSION}`;
const SCOPE = self.registration.scope; // ends with "/"
const ASSET_PREFIX = SCOPE + "assets/";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const keep = new Set([SHELL, ASSETS]);
      for (const k of await caches.keys()) if (k.startsWith("robomech-") && !keep.has(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !req.url.startsWith(SCOPE)) return;
  if (url.href.startsWith(ASSET_PREFIX)) e.respondWith(cacheFirst(req));
  else if (req.mode === "navigate") e.respondWith(page(e, url));
  else e.respondWith(networkFirst(req, req));
});

async function cacheFirst(req) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.status === 200) await cache.put(req, res.clone());
  return res;
}

async function networkFirst(req, key) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    if (res.status === 200) await cache.put(key, res.clone());
    return res;
  } catch (err) {
    const hit = (await cache.match(key)) ?? (await cache.match(SCOPE));
    if (hit) return hit;
    throw err;
  }
}

async function page(e, url) {
  url.search = "";
  url.hash = "";
  const key = url.pathname.endsWith("/index.html") ? SCOPE : url.href;
  const cache = await caches.open(SHELL);
  const old = await cache.match(key);
  const oldText = old ? await old.text() : null;
  const res = await networkFirst(e.request, key);
  // A new build: drop cached assets it no longer references.
  if (res.ok && oldText !== null && key === SCOPE) {
    e.waitUntil(res.clone().text().then((html) => (html !== oldText ? prune(html) : undefined)).catch(() => {}));
  }
  return res;
}

// Keeps cached assets reachable from the page: named in the HTML, or in the text of a kept JS/CSS file.
// The page's own JS/CSS is fetched (cache-first) so its references can be read. Assets only named by
// a lazy chunk that isn't cached yet get dropped and are simply fetched again later.
async function prune(html) {
  const cache = await caches.open(ASSETS);
  const cached = new Map(); // file name -> request
  for (const r of await cache.keys()) if (r.url.startsWith(ASSET_PREFIX)) cached.set(r.url.slice(ASSET_PREFIX.length), r);
  const kept = new Set();
  const queue = [];
  const scan = (text) => {
    for (const name of cached.keys()) if (!kept.has(name) && text.includes(name)) { kept.add(name); queue.push(name); }
  };
  for (const m of html.matchAll(/assets\/([\w.-]+\.(?:js|css))/g)) {
    if (cached.has(m[1])) continue;
    try {
      const req = new Request(ASSET_PREFIX + m[1]);
      await cacheFirst(req);
      cached.set(m[1], req);
    } catch {}
  }
  scan(html);
  while (queue.length) {
    const name = queue.pop();
    if (!/\.(?:js|css)$/.test(name)) continue;
    const res = await cache.match(cached.get(name));
    if (res) scan(await res.text());
  }
  for (const [name, req] of cached) if (!kept.has(name)) await cache.delete(req);
}
