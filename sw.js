// Offline support: always try the network first so updates arrive, fall back to the saved copy when offline or when the host fails.
const C = "ario-v4";
const SHELL = ["./","index.html","barber/","barber/index.html","app.css","store.js","config.js","customer.js","barber.js","manifest.json","barber/manifest.json","icons/logo.svg","icons/logo-tools.svg","icons/logo-ring.svg","icons/logo-face.svg","icons/logo-banner.svg"];
const wait = ms => new Promise(r => setTimeout(r, ms));
// Save every file before taking over. If one keeps failing, the update is dropped and the previous version stays in use.
const add = async (c, f, tries = 3) => { try { await c.add(new Request(f, {cache:"no-cache"})); } catch (e) { if (tries < 2) throw e; await wait(800); return add(c, f, tries - 1); } };
self.addEventListener("install", e => { e.waitUntil(caches.open(C).then(c => Promise.all(SHELL.map(f => add(c, f)))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const u = new URL(e.request.url);
  const mine = u.origin === location.origin, font = /fonts\.(googleapis|gstatic)\.com$/.test(u.host);
  if (!mine && !font) return;
  const get = async () => { const r = await fetch(e.request); if (r.ok) { const cp = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(e.request, cp))); } return r; };
  e.respondWith((async () => {
    const r = await get().catch(() => null);
    if (r && r.status < 500) return r;
    // offline, or the host is failing; only this version's copy, so old and new files never mix
    const saved = await (await caches.open(C)).match(e.request, {ignoreSearch:true});
    if (saved) return saved;
    await wait(800);
    return get().catch(() => r || Response.error());
  })());
});
