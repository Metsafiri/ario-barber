// Offline support: always try the network first so updates arrive, fall back to the saved copy.
const C = "ario-v3";
const SHELL = ["./","index.html","barber/","barber/index.html","app.css","store.js","config.js","customer.js","barber.js","manifest.json","barber/manifest.json","icons/logo.svg","icons/logo-tools.svg","icons/logo-ring.svg","icons/logo-face.svg","icons/logo-banner.svg"];
self.addEventListener("install", e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).catch(()=>{})); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const u = new URL(e.request.url);
  const mine = u.origin === location.origin, font = /fonts\.(googleapis|gstatic)\.com$/.test(u.host);
  if (!mine && !font) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); } return r; })
    .catch(() => caches.match(e.request, {ignoreSearch:true})));
});
