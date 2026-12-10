// Keeps the app and the editor on the device, so Skizz opens without a network (D15). Drawings are not
// handled here: src/app/offline-storage.js keeps them.
const CACHE = "skizz-app";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const own = url.origin === location.origin;
  if (event.request.method !== "GET" || (own && url.pathname.startsWith("/api/"))) return;
  // A versioned module or a pinned package never changes: the kept copy is the file.
  if (url.origin === "https://esm.sh" || (own && url.searchParams.has("v"))) event.respondWith(keptFirst(event.request, own));
  else if (own) event.respondWith(networkFirst(event.request, url));
});

async function keptFirst(request, own) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) {
    if (own) await cache.delete(request, { ignoreSearch: true }); // the previous version of the same file
    await cache.put(request, response.clone());
  }
  return response;
}

// The page and its pictures: the current ones when there is a network.
async function networkFirst(request, url) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    // Never an address with a query: GitHub's sign-in code comes back in one.
    if (response.ok && !url.search) await cache.put(request, response.clone());
    return response;
  } catch (err) {
    const kept = await cache.match(request, { ignoreSearch: true });
    if (kept) return kept;
    throw err;
  }
}
