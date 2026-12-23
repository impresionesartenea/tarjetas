// Guarda la app en el móvil para que abra al instante (la música siempre necesita internet).
const CACHE = "tarjetas-v8";
const FILES = ["./", "index.html", "styles.css", "app.js", "jsQR.js", "qr-worker.js", "zxing.js", "zxing_reader.wasm", "manifest.webmanifest",
               "Surco.ttf", "rotulo.svg", "surcos.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "share-qr.png", "manual/"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;  // APIs: siempre a la red
  // Red primero (para recibir actualizaciones); si no hay conexión, la copia guardada
  e.respondWith(
    fetch(e.request).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
