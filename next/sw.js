// The preview is retired: remove its caches (its own prefix only) and itself.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("gs2-preview-")).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister()),
  );
});
