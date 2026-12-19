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
        status:r.status==="cancelled"?"cancelled":"pending", created:Date.parse(r.created_at), note:r.note, address:r.address, addrNote:r.addr_note, drinks:r.drinks, drinkOther:r.drink_other, byBarber:!!r.by_barber }; };

    let turn = 0;
    const pull = async () => {
      const mine = ++turn, today = day(new Date());
      const [books, claims, blocks] = await Promise.all([
        barber ? all(() => sb.from("bookings").select("*").gte("date",today).order("date").order("id"))
               : sb.from("bookings").select("*").order("created_at",{ascending:false}).limit(50).then(must),
        all(() => sb.from("claims").select("slot,vip,date,booking_id").gte("date",today).order("slot").order("vip")),
        all(() => sb.from("blocks").select("slot,date").gte("date",today).order("slot"))
      ]);
      if (mine !== turn) return; // a newer read is on its way
      cache.clear();
      if (barber) for (const r of books) cache.set("bookings/"+r.id, { uid:r.user_id, name:r.name, phone:r.phone, items:[toItem(r)] });
      else if (books.length) cache.set("bookings/"+uid, { name:books[0].name, phone:books[0].phone, items:books.map(toItem) });
      for (const r of books) if (!["pending","cancelled"].includes(r.status)) cache.set("decisions/"+r.id, { status:r.status, date:r.date, time:r.time.slice(0,5), note:r.barber_note });
      for (const c of claims) cache.set("taken/"+c.slot+"_"+c.booking_id, { slot:c.slot, date:c.date, rank:c.vip?1:9, bid:c.booking_id });
      for (const b of blocks) cache.set("blocks/"+b.slot, b);
      notify();
    };
    let timer = 0;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => pull().catch(()=>{}), 200); };
    const call = async (fn, args) => {
      const { error } = await sb.rpc(fn, args);
      await pull().catch(()=>{}); // also after a refusal: it usually means the screen was out of date
      if (error) throw error;
    };

    const open = async () => {
      await pull();
      // live updates, and a catch-up read after the phone wakes or reconnects
      const ch = sb.channel("ario");
      for (const table of ["bookings","claims","blocks"]) ch.on("postgres_changes", {event:"*", schema:"public", table}, soon);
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

    if (barber) {
      let opened;
      ready = new Promise((res, rej) => { opened = () => open().then(res, rej); });
      const check = async () => { if (must(await sb.rpc("is_barber"))) { opened(); return true; } await sb.auth.signOut({scope:"local"}); return false; };
      window.ARIO_LOGIN = {
        // true: signed in as the barber
        resume: async () => { await client; const { session } = must(await sb.auth.getSession()); return session ? check() : false; },
        signIn: async (email, password) => { await client; const { error } = await sb.auth.signInWithPassword({ email, password });
          if (error) { if (error.status === 400) return false; throw error; } return check(); },
        signOut: async () => { await sb.auth.signOut({scope:"local"}); location.reload(); }
      };
    } else {
      ready = (async () => {
        await client;
        let { session } = must(await sb.auth.getSession());
        if (!session) session = must(await sb.auth.signInAnonymously()).session;
        uid = session.user.id;
        await open();
      })();
    }

    window.ARIO_API = {
      book: (it, name, phone) => call("book", { p_service:it.service, p_minutes:window.ARIO.svc(it.service).min, p_date:it.date, p_time:it.time, p_name:name, p_phone:phone,
        p_address:it.address, p_addr_note:it.addrNote, p_drinks:it.drinks, p_drink_other:it.drinkOther, p_note:it.note }),
      cancel: id => call("cancel_booking", { p_id:id }),
      add: (it, name, phone) => call("barber_book", { p_service:it.service, p_minutes:window.ARIO.svc(it.service).min, p_date:it.date, p_time:it.time, p_name:name, p_phone:phone, p_address:it.address, p_note:it.note }),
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
