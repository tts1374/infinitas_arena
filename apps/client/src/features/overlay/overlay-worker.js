// The loopback server prepends the build revision and its exact static paths.
const cachePrefix = "infinitas-arena-overlay-";
const cacheName = cachePrefix + revision;

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(paths);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  // Only files from the static entry can be cached. SSE and health always go to the app.
  if (request.method !== "GET" || url.origin !== self.location.origin || !paths.includes(url.pathname)) return;

  event.respondWith((async () => {
    const path = url.pathname;
    let response;
    try {
      response = await fetch(request);
    } catch (error) {
      const cached = await caches.match(path, { cacheName });
      if (cached) return cached;
      throw error;
    }
    // A new build installs its own complete cache, keeping the old offline shell
    // usable until every file from the new build has arrived.
    if (response.ok && (path !== "/overlay" || response.headers.get("X-Overlay-Build") === revision)) {
      const cache = await caches.open(cacheName).catch(() => null);
      await cache?.put(path, response.clone()).catch(() => undefined);
    }
    return response;
  })());
});
