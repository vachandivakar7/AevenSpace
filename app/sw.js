/* AevenSpace — service worker.
 *
 * What this is for: the app keeps working on a phone with no signal, and
 * installs to the home screen. The data layer already falls back to
 * localStorage when Firestore is unreachable (see js/store.js), so offline is
 * mostly a matter of having the files.
 *
 * ── The boundary ─────────────────────────────────────────────────────────
 * This worker is scoped to /app and CANNOT touch the marketing site. That is
 * enforced by the browser, not by the code below: a worker's reach is limited
 * to the directory it is served from, widened only by the
 * `Service-Worker-Allowed: /app` header set in vercel.json. Nothing outside
 * /app is ever handed to this file — the homepage, blog, pricing and feature
 * pages load exactly as they always have.
 *
 * ── Why stale content is the thing to fear ───────────────────────────────
 * A cache-first worker will happily serve last month's JavaScript forever, and
 * once it is installed in someone's browser you cannot reach in and fix it.
 * Two rules keep that from happening:
 *
 *   1. HTML is ALWAYS network-first. A new deploy lands on the next load,
 *      every time, as long as the device is online. The cache is only a
 *      fallback for when the network fails.
 *   2. Only same-origin GETs are cached, and only for paths under /app or
 *      /assets. Anything dynamic — the API, Firebase, Google — is passed
 *      straight through, untouched.
 *
 * ── If this ever needs switching off ─────────────────────────────────────
 * Replace the body of this file with:
 *
 *     self.addEventListener("install", () => self.skipWaiting());
 *     self.addEventListener("activate", (e) => e.waitUntil(
 *       caches.keys().then((k) => Promise.all(k.map((n) => caches.delete(n))))
 *         .then(() => self.registration.unregister())
 *         .then(() => self.clients.matchAll())
 *         .then((cs) => cs.forEach((c) => c.navigate(c.url)))
 *     ));
 *
 * Deploy that and every installed copy uninstalls itself on next load.
 */

/* Bump on every deploy that changes app files. Matches the ?v= stamp used in
   index.html so there is one thing to update, not two. */
const VERSION = "20260808a";
const SHELL_CACHE = `aeven-shell-${VERSION}`;
const ASSET_CACHE = `aeven-assets-${VERSION}`;

/* The minimum needed to render something useful with no network. The rest of
   the JS modules are picked up as they are used — precaching forty files would
   make the first load slower for no benefit. */
const SHELL = [
  "/app",
  "/app/app.css?v=" + VERSION,
  "/app/organic.css?v=" + VERSION,
  "/app/js/main.js?v=" + VERSION,
  "/app/manifest.webmanifest",
  "/assets/brand/mark.svg",
  "/assets/brand/apple-touch-icon.png",
];

/* Never cached, always straight to the network. These are either secrets-
   bearing, per-request, or someone else's origin to manage. */
const NEVER_CACHE = [
  "/api/",           // the Groq/ElevenLabs/calendar proxies
  "/auth/",          // sign-in pages; must never be served stale
  "/admin/",         // the admin console
];

function isNeverCached(url) {
  return NEVER_CACHE.some((prefix) => url.pathname.startsWith(prefix));
}

/* Immutable, content-hashed by scripts/hash-assets.mjs and served by Vercel
   with `immutable` — safe to keep forever, because a change means a new URL. */
function isHashedAsset(url) {
  return url.pathname.startsWith("/assets/");
}

function isAppFile(url) {
  return url.pathname.startsWith("/app/");
}

// ── install ──────────────────────────────────────────────────────────────
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      // addAll fails the whole install if any single file 404s, which would
      // leave no worker at all. Add them individually and tolerate misses.
      Promise.all(
        SHELL.map((path) =>
          cache.add(new Request(path, { cache: "reload" })).catch(() => {})
        )
      )
    )
  );
});

// ── activate ─────────────────────────────────────────────────────────────
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Drop caches from previous versions so storage does not grow forever.
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("aeven-") && !name.endsWith(VERSION))
          .map((name) => caches.delete(name))
      );
      // Take over open tabs on first install, so offline works without a
      // second reload. On an update the new worker waits for the old one to
      // release, which avoids swapping JS underneath a running session.
      await self.clients.claim();
    })()
  );
});

// ── fetch ────────────────────────────────────────────────────────────────
self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Anything that is not a plain GET is a mutation. Never touch it.
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Someone else's origin (Firebase, Google Fonts, gstatic, Groq): pass
  // through. Caching cross-origin responses we cannot inspect is how a worker
  // ends up serving a stale auth library.
  if (url.origin !== self.location.origin) return;

  if (isNeverCached(url)) return;

  // 1. Page loads → network first, cache only as a fallback. This is what
  //    guarantees a deploy reaches people rather than being shadowed by a
  //    cached copy of last week's HTML.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put("/app", copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("/app");
          return (
            cached ||
            new Response(
              "<!doctype html><meta charset=utf-8><title>Offline</title>" +
                "<body style='font:16px system-ui;padding:2rem;color:#37352f'>" +
                "<h1>You're offline</h1><p>Open AevenSpace again once you have a connection.</p>",
              { headers: { "Content-Type": "text/html; charset=utf-8" }, status: 503 }
            )
          );
        })
    );
    return;
  }

  // 2. Hashed assets → cache first. The filename changes when the content
  //    does, so a hit is always correct.
  if (isHashedAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok && response.type === "basic") {
              const copy = response.clone();
              caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
      )
    );
    return;
  }

  // 3. App CSS and JS → serve the cached copy instantly, then refresh it in
  //    the background for next time. Fast now, current on the next load.
  if (isAppFile(url)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response.ok && response.type === "basic") {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }

  // Anything else same-origin: left alone, straight to the network.
});

// Lets the page ask a waiting worker to take over immediately, used by the
// "Update ready" prompt in js/installPrompt.js.
self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});
