"use strict";
const CACHE = "psaltyr-v5";
const SHELL = [
  "./", "index.html", "style.css", "app.js", "slavonic.js",
  "data/utro.json", "data/vecher.json",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png",
  "fonts/PonomarUnicode.ttf",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // внешние запросы — напрямую
  if (e.request.method !== "GET") return;
  // файл автообновления всегда берём свежий, с кэшем как запасом
  if (url.pathname.includes("data/latest.json")) {
    e.respondWith(
      fetch(e.request).then(
        (r) => {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
          return r;
        },
        () => caches.match(e.request)
      )
    );
    return;
  }
  // главные файлы интерфейса: сначала сеть — свежие правки видны сразу,
  // при недоступности сети — кэш
  if (url.pathname.endsWith("/") || /\/(index\.html|app\.js|style\.css)$/.test(url.pathname)) {
    e.respondWith(
      fetch(e.request, { cache: "reload" }).then(
        (r) => {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
          return r;
        },
        () => caches.match(e.request).then((hit) => hit || fetch(e.request))
      )
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request))
  );
});
