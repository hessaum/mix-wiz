/* MixWiz service worker — app-shell offline + installability.
 * - navigations: network-first, fall back to cached shell (offline SPA)
 * - other same-origin GETs (hashed assets, range JSON): stale-while-revalidate
 * Bump CACHE to invalidate old caches on deploy. */
const CACHE = "mixwiz-v2"; // v2: network-first for solution data (no stale ranges)
const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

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

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigations AND solved-data JSON (ranges/*.json) are NETWORK-FIRST: always
  // serve fresh data online (so re-solves/reclassifications show immediately),
  // falling back to cache only when offline. Stale-while-revalidate is wrong for
  // solution data — it served an old class_examples.json after a re-solve.
  const isData = url.pathname.includes("/ranges/");
  if (req.mode === "navigate" || isData) {
    const cacheKey = req.mode === "navigate" ? "/index.html" : req;
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(cacheKey, copy));
          }
          return res;
        })
        .catch(() => caches.match(cacheKey).then((r) => r || caches.match("/")))
    );
    return;
  }

  // Hashed static assets (immutable per build): stale-while-revalidate is safe.
  e.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || net;
    })
  );
});
