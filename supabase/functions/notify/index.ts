// Ario Barber: sends notifications. The barber's phones: new bookings and cancellations.
// Customers' phones: their booking was confirmed, moved, declined, cancelled or done.
// Supabase: Dashboard > Edge Functions > Deploy a new function > Via Editor. Name it: notify
//
// The database wakes this function after a booking. The request itself is never trusted or read:
// the function only sends what is waiting in push_queue, so calling it from outside does nothing extra.
// No keys to paste: Supabase supplies the database key, and the notification keys are made on the first run.

const SITE = "https://metsafiri.github.io/ario-barber/"; // tells the push services who is sending

const enc = new TextEncoder();
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { out.set(x, i); i += x.length; } return out; };

function dbKey() {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default; if (k) return k; } catch { /* older projects */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
}
async function rpc(fn, args = {}) {
  const key = dbKey();
  const headers = { "content-type": "application/json", apikey: key };
  if (!key.startsWith("sb_")) headers.authorization = "Bearer " + key; // older key type
  const r = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/" + fn, { method: "POST", headers, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(fn + " " + r.status + " " + (await r.text()).slice(0, 300));
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

async function makeKeys() {
  const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", p.privateKey);
  await rpc("ario_push_keys", { p_public: b64(await crypto.subtle.exportKey("raw", p.publicKey)), p_private: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d } });
}

// RFC 8292: proves to the push service that we are the sender the phone subscribed to.
async function signer(jwk, pub) {
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return async (endpoint) => {
    const part = (o) => b64(enc.encode(JSON.stringify(o)));
    const body = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE });
    return "vapid t=" + body + "." + b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(body))) + ", k=" + pub;
  };
}

// RFC 8291: only the phone itself can read the message, not Google or Apple.
async function encrypt(sub, text) {
  const theirs = unb64(sub.p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const mine = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", mine.publicKey));
  const peer = await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, mine.privateKey, 256);
  const hkdf = async (ikm, s, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const ikm = await hkdf(shared, unb64(sub.auth), join(enc.encode("WebPush: info\0"), theirs, pub), 32);
  const cek = await hkdf(ikm, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(enc.encode(text), new Uint8Array([2])));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), pub, new Uint8Array(data)); // record size 4096
}

// "ok", "gone" (the phone unsubscribed) or "fail" (worth trying again later)
async function send(sub, text, sign) {
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * i));
    try {
      const r = await fetch(sub.endpoint, { method: "POST", body: await encrypt(sub, text), signal: AbortSignal.timeout(5000),
        headers: { authorization: await sign(sub.endpoint), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high" } });
      const why = r.ok ? "" : (await r.text()).slice(0, 200);
      if (r.ok) return "ok";
      if (r.status === 404 || r.status === 410) return "gone";
      console.error("push refused", new URL(sub.endpoint).host, r.status, why);
      if (r.status < 500 && r.status !== 429) return "fail";
    } catch (e) { console.error("push failed", String(e)); }
  }
  return "fail";
}

// The database says what to send and to which phones, so new kinds of message need no change here.
async function work() {
  let w = await rpc("ario_push_take", { p_v: 2 });
  if (!w.public) { await makeKeys(); const k = await rpc("ario_push_take", { p_v: 2 }); w = { ...k, jobs: [...w.jobs, ...k.jobs] }; }
  if (!w.jobs.length) return;
  const sign = await signer(w.private, w.public), gone = new Set(), done = [];
  await Promise.all(w.jobs.map(async (j) => {
    const text = JSON.stringify(j.data), to = j.to || [];
    const res = await Promise.all(to.map(async (s) => { const r = await send(s, text, sign); if (r === "gone") gone.add(s.endpoint); return r; }));
    // one phone reached is enough: trying again would ring that phone twice
    if (!res.length || res.includes("ok") || !res.includes("fail")) done.push(j.id);
  }));
  await rpc("ario_push_finish", { p_ids: done, p_gone: [...gone] });
}

Deno.serve(async () => {
  try { await work(); return Response.json({ ok: true }); }
  catch (e) { console.error(e); return Response.json({ ok: false }, { status: 500 }); }
});
