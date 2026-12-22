// Storage for the GitHub version.
// Test mode (default): data stays on this phone/browser only.
// Shared mode: fill in SUPABASE_URL and SUPABASE_KEY below (see README.md).
window.ARIO_BACKEND = {
  SUPABASE_URL: "https://obeoctekbpmudkuzrwvy.supabase.co",
  SUPABASE_KEY: "sb_publishable_O2OLvJCpVLYoqYAJAJ3MhQ_wFxrzoAs", // public key, safe to publish; never a secret key
  BARBER_PIN: "1234"  // test mode only; in shared mode the barber signs in with email and password
};

(() => {
  if (window.claude) return; // running inside Claude: use its own database
  const cfg = window.ARIO_BACKEND;
  const shared = !!(cfg.SUPABASE_URL && cfg.SUPABASE_KEY);
  window.ARIO_MODE = shared ? "shared" : "test";

  // one id per device, so customers see their own bookings
  let uid;
  try { uid = localStorage.getItem("ario-uid"); if(!uid){ uid="d"+Date.now().toString(36)+Math.random().toString(36).slice(2,8); localStorage.setItem("ario-uid",uid); } }
  catch(e){ uid="d"+Math.random().toString(36).slice(2,10); }

  const cache = new Map();      // path -> data
  const subs = new Set();       // listener functions
  const notify = () => subs.forEach(f => { try{ f(); }catch(e){} });
  const coll = p => p.split("/")[0];
  const snap = (p) => ({ id:p.split("/").pop(), exists:cache.has(p), data:()=>cache.get(p) });
  let ready, backend;

  if (!shared) {
    const K = "ario-db";
    const load = () => { cache.clear(); try{ const o=JSON.parse(localStorage.getItem(K)||"{}"); for(const k in o) cache.set(k,o[k]); }catch(e){} };
    const save = () => { try{ localStorage.setItem(K, JSON.stringify(Object.fromEntries(cache))); }catch(e){} };
    load();
    addEventListener("storage", e => { if(e.key===K){ load(); notify(); } });
    backend = { set: async (p,v)=>{ cache.set(p,JSON.parse(JSON.stringify(v))); save(); notify(); },
                del: async (p)=>{ cache.delete(p); save(); notify(); } };
    ready = Promise.resolve();
  } else {
    // The apps read through the same small "db" as test mode. Changes go through ARIO_API,
    // where the database checks who is asking and that the time is still free.
    const barber = window.ARIO_APP === "barber";
    const day = d => window.ARIO.dstr(d);
    let sb;
    const must = ({ data, error }) => { if (error) throw error; return data; };
    // Supabase returns a limited number of rows per request, so keep asking until none are left.
    const all = async build => { const out=[]; for(;;){ const rows=must(await build().range(out.length, out.length+999)); if(!rows.length) return out; out.push(...rows); } };
    const toItem = r => { const date=r.orig_date, time=r.orig_time.slice(0,5), s=window.ARIO.svc(r.service);
      return { id:r.id, service:r.service, rank:s?.rank||(r.vip?1:9), date, time, origDate:date, origTime:time, slots:[],
        status:r.status==="cancelled"?"cancelled":"pending", created:Date.parse(r.created_at), note:r.note, address:r.address, addrNote:r.addr_note, drinks:r.drinks, drinkOther:r.drink_other, byBarber:!!r.by_barber, cid:r.customer_id||null,
        rating:r.rating||null, ratingNote:r.rating_note||"", price:r.price??null }; };
    const toCust = r => ({ name:r.name, phone:r.phone||"", club:!!r.club, since:r.club_since?Date.parse(r.club_since):null, uid:r.user_id||null, created:Date.parse(r.created_at) });
    // The customers table may not exist yet (supabase.sql not run again): then everything works as before, without it.
    const soft = p => p.then(r => r.error ? null : r.data, () => null);
    const list = x => Array.isArray(x) ? x : x ? [x] : []; // a list of rows, whatever arrived

    let turn = 0, hasPeople = false, hasHours = false;
    const pull = async () => {
      const mine = ++turn, today = day(new Date());
      const [books, claims, blocks, people, stats, reviews, hours, prices] = await Promise.all([
        barber ? all(() => sb.from("bookings").select("*").gte("date",today).order("date").order("id"))
               : sb.from("bookings").select("*").order("created_at",{ascending:false}).limit(50).then(must),
        all(() => sb.from("claims").select("slot,vip,date,booking_id").gte("date",today).order("slot").order("vip")),
        all(() => sb.from("blocks").select("slot,date").gte("date",today).order("slot")),
        barber ? all(() => sb.from("customers").select("*").order("created_at").order("id")).catch(() => null)
               : soft(sb.from("customers").select("*").eq("user_id", uid)),
        barber ? soft(sb.rpc("barber_customer_stats")) : null,
        barber ? soft(sb.rpc("barber_reviews")) : null,
        // the barber's hours and prices; before supabase.sql is run again these are missing, and config.js is used
        all(() => sb.from("work_hours").select("*").gte("date", today).order("date")).catch(() => null),
        all(() => sb.from("services").select("id,price").order("id")).catch(() => null)
      ]);
      if (mine !== turn) return; // a newer read is on its way
      cache.clear();
      if (barber) for (const r of books) cache.set("bookings/"+r.id, { uid:r.user_id, name:r.name, phone:r.phone, items:[toItem(r)] });
      else if (books.length) cache.set("bookings/"+uid, { name:books[0].name, phone:books[0].phone, items:books.map(toItem) });
      for (const r of books) if (!["pending","cancelled"].includes(r.status)) cache.set("decisions/"+r.id, { status:r.status, date:r.date, time:r.time.slice(0,5), note:r.barber_note });
      for (const c of claims) cache.set("taken/"+c.slot+"_"+c.booking_id, { slot:c.slot, date:c.date, rank:c.vip?1:9, bid:c.booking_id });
      for (const b of blocks) cache.set("blocks/"+b.slot, b);
      hasPeople = !!people; hasHours = hours !== null && prices !== null;
      cache.set("meta/customers", { ok: hasPeople });
      if (people) {
        const st = new Map(list(stats).map(x => [x.customer_id, x]));
        // the customer's own row is kept under their id, as in test mode
        for (const r of people) { const x = st.get(r.id) || {};
          cache.set("customers/"+(barber ? r.id : uid), { ...toCust(r), ...(barber ? { visits:x.visits||0, last:x.last_visit||null, cancels:x.cancels||0,
            rated:x.rated||0, stars:x.stars==null?null:Number(x.stars), bstars:x.barber_stars||null } : {}) }); }
      }
      for (const h of list(hours)) cache.set("hours/"+h.date, { open:h.open_min, close:h.close_min });
      for (const p of list(prices)) if (p.price != null) cache.set("prices/"+p.id, { price:p.price });
      for (const r of list(reviews)) cache.set("reviews/"+r.booking_id, { cid:r.customer_id, name:r.name, service:r.service, date:r.date, rating:r.rating, note:r.note, at:Date.parse(r.rated_at) });
      notify();
    };
    let timer = 0;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => pull().catch(()=>{}), 200); };
    const call = async (fn, args) => {
      const { data, error } = await sb.rpc(fn, args);
      await pull().catch(()=>{}); // also after a refusal: it usually means the screen was out of date
      if (error) throw error;
      return data;
    };

    const open = async () => {
      await pull();
      // live updates, and a catch-up read after the phone wakes or reconnects
      const ch = sb.channel("ario");
      const tables = ["bookings","claims","blocks"].concat(hasPeople ? ["customers"] : [], hasHours ? ["work_hours","services"] : []);
      for (const table of tables) ch.on("postgres_changes", {event:"*", schema:"public", table}, soon);
      ch.subscribe(s => { if (s === "SUBSCRIBED") soon(); });
      document.addEventListener("visibilitychange", () => { if(!document.hidden) soon(); });
      addEventListener("online", soon);
    };
    const client = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
      s.onload = () => { try { // separate sign-ins, so both apps work on one phone
        sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, { auth:{ storageKey: barber?"ario-barber-auth":"ario-customer-auth" } }); res();
      } catch(e){ rej(e); } };
      s.onerror = () => rej(new Error("supabase-js failed to load"));
      document.head.append(s);
    });
    client.catch(()=>{});

    // Notifications, also while the app is closed (see sw.js and supabase/functions/notify).
    const able = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const fail = m => { throw new Error(m); };
    const late = (p, ms, m) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(m)), ms))]);
    const reg = () => late(navigator.serviceWorker.ready, 15000, "no_worker");
    const current = async () => (await reg()).pushManager.getSubscription();
    const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
    const pushState = async tell => {
      if (!able) return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1) ? "ios" : "none";
      if (Notification.permission === "denied") return "blocked";
      const sub = Notification.permission === "granted" && await current();
      if (!sub) return "off";
      return (await tell(sub)) === false ? "off" : "on";
    };
    const pushOn = async (keyFn, tell) => {
      if (await Notification.requestPermission() !== "granted") fail("blocked"); // first, while the tap still counts
      let k = null; for (let i=0; i<8 && !k; i++) { k = must(await keyFn()); if (!k) await new Promise(r=>setTimeout(r,1500)); }
      if (!k) fail("no_sender");
      const pm = (await reg()).pushManager;
      let sub = await pm.getSubscription();
      if (sub && b64(sub.options.applicationServerKey||[]) !== k) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await late(pm.subscribe({ userVisibleOnly:true, applicationServerKey:k }), 30000, "no_service").catch(() => fail("no_service"));
      await tell(sub);
    };
    const keys = sub => { const j = sub.toJSON(); return { p_endpoint:j.endpoint, p_p256dh:j.keys.p256dh, p_auth:j.keys.auth }; };

    if (barber) {
      let opened;
      ready = new Promise((res, rej) => { opened = () => open().then(res, rej); });
      const check = async () => { if (must(await sb.rpc("is_barber"))) { opened(); return true; } await sb.auth.signOut({scope:"local"}); return false; };
      window.ARIO_LOGIN = {
        // true: signed in as the barber
        resume: async () => { await client; const { session } = must(await sb.auth.getSession()); return session ? check() : false; },
        signIn: async (email, password) => { await client; const { error } = await sb.auth.signInWithPassword({ email, password });
          if (error) { if (error.status === 400) return false; throw error; } return check(); },
        signOut: async () => { await Promise.race([window.ARIO_PUSH.off(), new Promise(r=>setTimeout(r,4000))]).catch(()=>{}); await sb.auth.signOut({scope:"local"}); location.reload(); }
      };
      const tell = async sub => { must(await sb.rpc("barber_push_on", keys(sub))); };
      window.ARIO_PUSH = {
        // "none" (this browser cannot), "ios" (add to the home screen first), "blocked", "off" or "on"
        state: () => pushState(tell), // also tells the database again: it may have lost this phone
        on: () => pushOn(() => sb.rpc("barber_push_key"), tell),
        off: async () => { if (!able) return; const sub = await current(); if (!sub) return;
          const { error } = await sb.rpc("barber_push_off", { p_endpoint:sub.endpoint }).then(r=>r, error=>({ error }));
          if (!await sub.unsubscribe() && error) throw error; },
        test: async () => { const sub = await current(); if (!sub) fail("changed"); must(await sb.rpc("barber_push_test", { p_endpoint:sub.endpoint })); }
      };
    } else {
      ready = (async () => {
        await client;
        let { session } = must(await sb.auth.getSession());
        if (!session) session = must(await sb.auth.signInAnonymously()).session;
        uid = session.user.id;
        await open();
      })();
      // The customer's own notifications: confirmed, moved, declined, cancelled, done.
      // The phone's subscription is never removed here: on the barber's phone it also brings the barber's notifications.
      window.ARIO_PUSH = {
        state: async () => { await ready; return pushState(async sub => must(await sb.rpc("customer_push_has", { p_endpoint:sub.endpoint }))); },
        on: async () => { await ready; return pushOn(() => sb.rpc("push_key"), async sub => { must(await sb.rpc("customer_push_on", keys(sub))); }); },
        off: async () => { await ready; const sub = able && await current(); if (sub) must(await sb.rpc("customer_push_off", { p_endpoint:sub.endpoint })); }
      };
    }

    window.ARIO_API = {
      book: (it, name, phone) => call("book", { p_service:it.service, p_minutes:window.ARIO.svc(it.service).min, p_date:it.date, p_time:it.time, p_name:name, p_phone:phone,
        p_address:it.address, p_addr_note:it.addrNote, p_drinks:it.drinks, p_drink_other:it.drinkOther, p_note:it.note }),
      cancel: id => call("cancel_booking", { p_id:id }),
      rate: (id, stars, note) => call("rate_booking", { p_id:id, p_stars:stars, p_note:note||"" }),
      rateCustomer: (id, stars) => call("barber_rate_customer", { p_id:id, p_stars:stars }),
      setHours: (date, open, close, closed) => call("barber_set_hours", { p_date:date, p_open:open, p_close:close, p_closed:!!closed }),
      setPrice: (id, price) => call("barber_set_price", { p_service:id, p_price:price }),
      add: (it, name, phone, cid) => call("barber_book", { p_service:it.service, p_minutes:window.ARIO.svc(it.service).min, p_date:it.date, p_time:it.time, p_name:name, p_phone:phone, p_address:it.address, p_note:it.note, ...(cid?{ p_customer:cid }:{}) }),
      profile: (name, phone) => call("customer_profile", { p_name:name, p_phone:phone }),
      saveCustomer: (id, name, phone, club) => call("barber_save_customer", { p_id:id||null, p_name:name, p_phone:phone, p_club:club }),
      club: (id, on) => call("barber_club", { p_id:id, p_on:on }),
      dropCustomer: id => call("barber_delete_customer", { p_id:id }),
      importCustomers: (rows, club) => call("barber_import_customers", { p_rows:rows, p_club:!!club }),
      approve: (id, note, moves, moveNote) => call("barber_approve", { p_id:id, p_note:note, p_moves:moves, p_move_note:moveNote }),
      move: (id, date, time, note) => call("barber_move", { p_id:id, p_date:date, p_time:time, p_note:note }),
      reject: (id, note) => call("barber_reject", { p_id:id, p_note:note }),
      done: id => call("barber_done", { p_id:id }),
      block: (slots, on) => call("barber_block", { p_slots:slots, p_on:on })
    };
  }

  ready.catch(()=>{}); // each listener reports the failure itself

  const db = {
    doc: p => ({
      get: async () => snap(p),
      set: async v => { await ready; return backend.set(p, v); },
      delete: async () => { await ready; return backend.del(p); },
      onSnapshot: (cb, err) => { let last = NaN; const f=()=>{ const j=JSON.stringify(cache.get(p)); if(j!==last){ last=j; cb(snap(p)); } }; ready.then(()=>{ subs.add(f); f(); }, e=>err&&err(e)); return ()=>subs.delete(f); }
    }),
    collection: c => ({
      onSnapshot: (cb, err) => { let last = NaN; const f=()=>{ const docs=[...cache.keys()].filter(k=>coll(k)===c && k.split("/").length===2).sort().map(snap); const j=JSON.stringify(docs.map(d=>[d.id,d.data()])); if(j!==last){ last=j; cb({docs}); } }; ready.then(()=>{ subs.add(f); f(); }, e=>err&&err(e)); return ()=>subs.delete(f); }
    })
  };
  window.claude = { use: async n => n==="db" ? db : n==="user" ? { id: async () => { await ready; return uid; } } : null };
})();
