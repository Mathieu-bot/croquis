// Registers the service worker (sw.js) that lets Skizz open without a network.

/** @param {Promise<unknown>} loaded   settles once the editor's files have arrived */
export function installOffline(loaded) {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  // On the very first visit the files arrived before the worker could keep them: ask for them again
  // (they come from the browser's own cache).
  const keepWhatLoaded = () => {
    const urls = performance.getEntriesByType("resource").map((e) => e.name)
      .filter((u) => u.startsWith(location.origin) || u.startsWith("https://esm.sh/"));
    for (const url of [location.pathname, ...urls]) fetch(url).catch(() => {});
  };
  if (!workers.controller) workers.addEventListener("controllerchange", () => loaded.then(keepWhatLoaded, () => {}), { once: true });
  workers.register("/sw.js").catch((err) => console.error(err));
}
