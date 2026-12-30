"use strict";
const CACHE = "psaltyr-v5";
// Аудио кафизм лежит в репо (audio/wp-content/uploads/psalms/) — держим его в
// отдельном кэше навсегда: первое прослушивание качает файл, дальше он всегда
// из локального кэша (и офлайн). Запасной путь (сайт храма) не перехватываем —
// там кэширует обычный HTTP-кэш браузера.
const AUDIO_CACHE = "psaltyr-audio-v1";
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
      Promise.all(keys.filter((k) => k !== CACHE && k !== AUDIO_CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Полный файл из кэша; Range-запрос (перемотка Safari/iOS) режем из полного,
// иначе cache-first на 206-ответах ломается.
async function audioFromCache(request, cache) {
  const u = request.url.split("#")[0];
  const full = await cache.match(u);
  if (!full) return null;
  const range = request.headers.get("range");
  if (!range) return full;
  const buf = await full.clone().arrayBuffer();
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : buf.byteLength - 1;
  if (isNaN(start) || start < 0) start = 0;
  if (isNaN(end) || end >= buf.byteLength) end = buf.byteLength - 1;
  if (start > end) { start = 0; end = buf.byteLength - 1; }
  const slice = buf.slice(start, end + 1);
  return new Response(slice, {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": full.headers.get("Content-Type") || "audio/mpeg",
      "Content-Range": "bytes " + start + "-" + end + "/" + buf.byteLength,
      "Content-Length": String(slice.byteLength),
      "Accept-Ranges": "bytes"
    }
  });
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // аудио из репо: cache-first; храним ПОЛНЫЙ файл, Range режем из него
  if (url.origin === self.location.origin && url.pathname.endsWith(".mp3")) {
    e.respondWith((async () => {
      const c = await caches.open(AUDIO_CACHE);
      const hit = await audioFromCache(e.request, c);
      if (hit) return hit;
      const full = await fetch(new Request(url.href));
      if (full.ok) c.put(url.href, full.clone());
      return full;
    })());
    return;
  }
  if (url.origin !== self.location.origin) return; // прочие внешние запросы — напрямую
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
