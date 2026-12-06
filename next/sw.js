// Offline shell. Each Grandstand worker owns exactly one cache prefix and
// deletes only caches under it: the origin is shared with sibling apps, and
// the previous Grandstand at the site root has its own prefix (grandstand-).
//
//   shell (html, app/, css)  -> network first, cache fallback (never stale online)
//   vendor/, icons/          -> cache first; vendor paths carry their version,
//                               so a new library version is a new URL
//   data/                    -> not handled here: the app keeps its own copy
//                               of the snapshot (app/main.js)
const PREFIX = "gs2-preview-";
const CACHE = PREFIX + "shell-v1";
const KEEP = [CACHE, PREFIX + "data-v1"];

const PRECACHE = [
  "./",
  "./index.html",
  "./app/styles.css",
  "./app/main.js",
  "./app/views.js",
  "./app/config.js",
  "./app/lib/board.js",
  "./app/lib/espn.js",
  "./app/lib/live.js",
  "./app/lib/store.js",
  "./app/lib/time.js",
  "./suggest.js",
  "./suggest.css",
  "./vendor/preact-10.29.4/preact.module.js",
  "./vendor/preact-10.29.4/hooks.module.js",
  "./vendor/htm-3.1.1/htm.module.js",
  "./vendor/htm-3.1.1/preact.module.js",
  "./vendor/fonts/archivo-wdth-wght-v25.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const scope = new URL(self.registration.scope);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (url.pathname.includes("/data/")) return;

  if (url.pathname.includes("/vendor/") || url.pathname.includes("/icons/")) {
    e.respondWith(
      caches.open(CACHE).then((c) =>
        c.match(e.request).then(
          (hit) =>
            hit ||
            fetch(e.request).then((res) => {
              if (res.ok) c.put(e.request, res.clone());
              return res;
            }),
        ),
      ),
    );
    return;
  }

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || Response.error())),
  );
});
