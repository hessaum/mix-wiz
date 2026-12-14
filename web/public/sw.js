/* Mix Wiz service worker (SPEC §7.5, D19). Owner: WP0b.
 * - navigations: network-first → cached /index.html → /
 * - /ranges/: network-first; cache.put only for status 200 (never 206 / opaque); every response returned is re-wrapped
 *   with `x-mixwiz-source: network | cache` (read by the loaders for the status bar)
 * - large solution files (> 1,000,000 stored bytes) are capped at 24 entries, oldest first; sizes are tracked in
 *   /__sw_sizes.json inside the cache (measured from the stored body, not content-length)
 * - other same-origin GETs (hashed assets): stale-while-revalidate
 * - non-GET and cross-origin requests bypass the worker
 * Bump CACHE to invalidate old caches on deploy. */
const CACHE = "mixwiz-v3";
const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons.svg",
  "/icons/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/fonts/inter-latin-var.woff2",
  "/fonts/jetbrains-mono-latin-var.woff2",
];
const SIZES_KEY = "/__sw_sizes.json";
const BIG_BYTES = 1000000;
const MAX_BIG = 24;

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/** Re-wraps a response with the x-mixwiz-source header (the body stream is passed through). */
function tagged(res, source) {
  const headers = new Headers(res.headers);
  headers.set("x-mixwiz-source", source);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** Serializes size-map updates (several large puts may finish together). */
let sizesChain = Promise.resolve();

async function readSizes(cache) {
  try {
    const r = await cache.match(SIZES_KEY);
    if (!r) return { order: [] };
    const j = await r.json();
    return j && Array.isArray(j.order) ? j : { order: [] };
  } catch {
    return { order: [] };
  }
}

/** Records a stored /ranges/ entry and evicts the oldest large entries beyond MAX_BIG. */
function trackSize(cache, url, bytes) {
  sizesChain = sizesChain
    .then(async () => {
      const s = await readSizes(cache);
      s.order = s.order.filter((x) => x.url !== url);
      if (bytes > BIG_BYTES) s.order.push({ url, bytes });
      const big = s.order.filter((x) => x.bytes > BIG_BYTES);
      while (big.length > MAX_BIG) {
        const old = big.shift();
        s.order = s.order.filter((x) => x.url !== old.url);
        await cache.delete(old.url);
      }
      await cache.put(SIZES_KEY, new Response(JSON.stringify(s), { headers: { "content-type": "application/json" } }));
    })
    .catch(() => {});
  return sizesChain;
}

async function putRanges(req, res) {
  const cache = await caches.open(CACHE);
  const buf = await res.arrayBuffer();
  const headers = new Headers(res.headers);
  headers.delete("x-mixwiz-source");
  await cache.put(req.url, new Response(buf, { status: 200, statusText: res.statusText, headers }));
  await trackSize(cache, req.url, buf.byteLength);
}

function rangesFetch(e) {
  const req = e.request;
  const isRange = req.headers.has("range");
  return fetch(req)
    .then((res) => {
      if (res && res.status === 200 && res.type !== "opaque" && !isRange) {
        e.waitUntil(putRanges(req, res.clone()).catch(() => {}));
      }
      return tagged(res, "network");
    })
    .catch(async (err) => {
      const cached = await caches.match(req.url);
      if (cached) return tagged(cached, "cache");
      throw err;
    });
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            e.waitUntil(caches.open(CACHE).then((c) => c.put("/index.html", copy)).catch(() => {}));
          }
          return res;
        })
        .catch(() => caches.match("/index.html").then((r) => r || caches.match("/")))
    );
    return;
  }

  if (url.pathname.includes("/ranges/")) {
    e.respondWith(rangesFetch(e));
    return;
  }

  // Hashed static assets (immutable per build): stale-while-revalidate.
  e.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type !== "opaque") {
            const copy = res.clone();
            e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}));
          }
          return res;
        })
        .catch(() => cached || Response.error());
      return cached || net;
    })
  );
});

/** Settings › Data › "Clear cached solution files": postMessage({ t: 'clear-ranges' }). */
self.addEventListener("message", (e) => {
  if (!e.data || e.data.t !== "clear-ranges") return;
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      const keys = await c.keys();
      await Promise.all(keys.filter((k) => k.url.includes("/ranges/") || k.url.endsWith(SIZES_KEY)).map((k) => c.delete(k)));
    })
  );
});
