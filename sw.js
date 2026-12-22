// Offline support: always try the network first so updates arrive, fall back to the saved copy when offline or when the host fails.
self.window = self; importScripts("config.js"); // service names and Persian dates, for notifications
const C = "ario-v10";
const SHELL = ["./","index.html","barber/","barber/index.html","app.css","store.js","config.js","customer.js","barber.js","manifest.json","barber/manifest.json","icons/logo.svg","icons/logo-tools.svg","icons/logo-ring.svg","icons/logo-face.svg","icons/logo-banner.svg","icons/barber-192.png","icons/customer-192.png","icons/badge.png"];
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

// A message from supabase/functions/notify. Phones require that every message shows something.
// "for" says which app it belongs to: the barber's phone may also have the customer app.
self.addEventListener("push", e => {
  let title = "آرایشگاه آریو", body = "برای دیدن جزئیات، برنامه را باز کنید.", tag = "ario", to = "barber";
  try {
    const A = self.ARIO, m = e.data.json(), b = m.booking;
    const when = b ? (A.svc(b.service)?.name || b.service) + " · " + A.jd(b.date, {weekday:"long", day:"numeric", month:"long"}) + " ساعت " + A.fa(b.time) : "";
    const note = b?.note ? "\nپیام آرایشگر: " + b.note : "";
    if (m.test) { title = "اعلان‌ها روشن است"; body = "نوبت‌های جدید، لغوها و یادآوری ۳۰ دقیقه قبل از هر نوبت همین‌طور به شما خبر داده می‌شوند."; tag = "ario-test"; }
    else if (b) {
      tag = b.id + "-" + (m.kind || "new"); to = m.for || "barber";
      const T = {
        new: ["نوبت جدید: " + b.name, when],
        cancel: ["لغو نوبت: " + b.name, "مشتری این نوبت را لغو کرد. " + when],
        approved: ["نوبت شما تأیید شد ✓", when],
        moved: ["زمان نوبت شما تغییر کرد", "زمان جدید: " + when + note],
        declined: ["درخواست نوبت شما پذیرفته نشد", when + note],
        rejected: ["آرایشگر نوبت شما را لغو کرد", when + note],
        remind: ["یادآوری: نوبت شما ساعت " + A.fa(b.time), (A.svc(b.service)?.name || b.service) + " · حدود یک ساعت دیگر. منتظرتان هستیم!"],
        soon: ["۳۰ دقیقه دیگر: " + b.name, when],
        done: ["ممنون که آمدید!", "به «" + (A.svc(b.service)?.name || b.service) + "» از ۱ تا ۵ ستاره امتیاز بدهید."]
      }[m.kind || "new"];
      if (T) [title, body] = T;
    }
  } catch (_) {}
  e.waitUntil(self.registration.showNotification(title, { body, tag, renotify:true, lang:"fa", dir:"rtl", data:{ to },
    icon: to === "customer" ? "icons/customer-192.png" : "icons/barber-192.png", badge:"icons/badge.png", vibrate:[200,100,200] }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const customer = e.notification.data?.to === "customer";
  const page = new URL(customer ? "./" : "barber/", self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({type:"window", includeUncontrolled:true});
    const open = all.find(c => customer ? !c.url.includes("/barber/") && c.url.startsWith(page) : c.url.startsWith(page));
    if (open) { open.postMessage(customer ? "ario-mine" : "ario-requests"); try { return await open.focus(); } catch (_) {} }
    return self.clients.openWindow(customer ? page + "?go=mine" : page);
  })());
});
