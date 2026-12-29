// VERSION and FILES are generated from this build's public output.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      try {
        await cache.addAll(
          FILES.map(
            (path) =>
              new Request(path, { cache: "reload", credentials: "omit" }),
          ),
        );
      } catch (error) {
        await caches.delete(VERSION);
        throw error;
      }
    })(),
  );
  // Let updated workers wait until all tabs using the previous version close.
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("kyra-shell-") && key !== VERSION)
          await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const r = event.request,
    url = new URL(r.url);
  if (
    r.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  )
    return;
  const key =
    r.mode === "navigate" && url.pathname === "/" ? "/" : url.pathname;
  if (!FILES.includes(key)) return;
  event.respondWith(
    (async () => {
      const hit = await (await caches.open(VERSION)).match(key);
      return hit || fetch(r);
    })(),
  );
});
