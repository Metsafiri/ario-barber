// Ario Barber — barber panel (#barber)
window.ArioBarber = {boot(){
const A = window.ARIO;
const {SERVICES,HOURS,STEP,STATUS,dstr,parseD,toMin,toT,slotKeys,svc,fa,en,money,jd,dayLabel,esc,okDate,okTime,okStatus,okItem} = A;
const $ = i => document.getElementById(i);
const app = $("app");
document.title = "Ario Barber — پنل آرایشگر";
document.body.classList.add("bb");

let V = {tab:"req", day:dstr(new Date())};
let db=null, conn="connecting", owner=null;
let custs=[], decs=new Map(), claims=new Map(), byBid=new Map(), blocks=new Set();
let B=[];          // all bookings, flattened
let sheet=null;    // open dialog state
let busy=false;
let push="";       // notifications on this phone: see ARIO_PUSH in store.js
let people=[], peopleOk=true; // the customers list, and whether the database has it yet
let reviews=new Map(), tscores=new Map(); // customers' ratings; test mode: the barber's stars per customer

const WEEK = () => { const out=[],d=new Date(); d.setHours(0,0,0,0); for(let i=0;i<7;i++){ const x=new Date(d); x.setDate(d.getDate()+i); out.push(dstr(x)); } return out; };
const longDate = d => dayLabel(d)+"، "+jd(d,{day:"numeric",month:"long"});
const range = (t,min) => fa(t)+" تا "+fa(toT(toMin(t)+min));
const nowM = () => { const n=new Date(); return n.getHours()*60+n.getMinutes(); };
const ACTIVE = ["pending","approved","moved"];
const CONF = ["approved","moved"];

function rebuild(){
  B=[];
  for(const c of custs) for(const it of (Array.isArray(c.items)?c.items:[])){
    if(!okItem(it)) continue;
    const d=decs.get(it.id), s=svc(it.service)||{name:it.service,min:30,price:0,rank:9};
    const st = it.status==="cancelled" ? "cancelled" : (okStatus(d?.status)?d.status:"pending");
    const date=okDate(d?.date)?d.date:it.date, time=okTime(d?.time)?d.time:it.time;
    B.push({...it, uid:c.uid, name:c.name||"", phone:c.phone||"", st, date, time, s, rank:Number(it.rank)||s.rank, keys:slotKeys(date,time,s.min), msg:d?.note||""});
  }
}
/* ---------- customers ---------- */
const normPhone = x => { let p=en(x||"").replace(/[\s()-]/g,""); if(/^\+98\d{10}$/.test(p)) p="0"+p.slice(3); else if(/^0098\d{10}$/.test(p)) p="0"+p.slice(4); else if(/^9\d{9}$/.test(p)) p="0"+p; return p; };
const person = id => people.find(c=>c.id===id);
const belongs = (b,c) => b.cid ? b.cid===c.id : (b.uid===c.id || (!!c.uid && b.uid===c.uid));
const custOf = b => people.find(c=>belongs(b,c));
const byName = (a,b) => a.name.localeCompare(b.name,"fa");
function stats(c){
  const today=dstr(new Date()), mine=B.filter(b=>belongs(b,c));
  const next=mine.filter(b=>ACTIVE.includes(b.st) && b.date>=today).length;
  const bstars=c.bstars||tscores.get(c.id)||null;
  if(typeof c.visits==="number") return {visits:c.visits,last:c.last,next,cancels:c.cancels||0,rated:c.rated||0,stars:c.stars??null,bstars}; // shared mode: counted by the database
  const past=mine.filter(b=>b.st==="done" || (CONF.includes(b.st) && b.date<today)), r=mine.filter(b=>b.rating);
  return {visits:past.length,last:past.map(b=>b.date).sort().pop()||null,next,cancels:mine.filter(b=>b.st==="cancelled").length,
    rated:r.length,stars:r.length?Math.round(r.reduce((n,b)=>n+b.rating,0)/r.length*10)/10:null,bstars};
}
// Customer score, 0 to 100: how often they come (40), how rarely they cancel (30), the barber's own stars (30).
function score(c){
  const st=stats(c);
  const often=Math.min(st.visits,10)/10, reliable=1-st.cancels/(st.visits+st.cancels+1), liked=st.bstars?(st.bstars-1)/4:.5;
  const n=Math.round(100*(.4*often+.3*reliable+.3*liked));
  return {...st,n,often,reliable,liked,tier:n>=80?"gold":n>=60?"good":n>=40?"mid":"low",label:n>=80?"عالی":n>=60?"خوب":n>=40?"معمولی":"ضعیف"};
}
const SCORE = sc => `<span class="bb-score ${sc.tier}" title="امتیاز مشتری">${fa(sc.n)} ${sc.label}</span>`;
const STARS_RO = n => n?`<span class="bb-stars">${"★".repeat(Math.round(n))}${"☆".repeat(5-Math.round(n))}</span>`:"";
const starBar = (attr,id,cur) => `<span class="bb-starbar">${[1,2,3,4,5].map(n=>`<button class="bb-sb${(cur||0)>=n?" on":""}" ${attr}="${esc(id)}|${n}" aria-label="${fa(n)} ستاره" aria-pressed="${cur===n}">★</button>`).join("")}</span>`;
// the customers' ratings: from the database, plus any on bookings already loaded
function allReviews(){
  const m=new Map(reviews);
  for(const b of B) if(b.rating && !m.has(b.id)) m.set(b.id,{cid:b.cid||custOf(b)?.id||null,name:b.name,service:b.service,date:b.date,rating:b.rating,note:b.ratingNote||"",at:b.ratedAt||0});
  return [...m.values()].sort((a,b)=>(b.at||0)-(a.at||0)||b.date.localeCompare(a.date));
}
const STAR = `<span class="bb-tag club">★ باشگاه</span>`;

// the price it was booked at; older bookings: today's price
const PRICE = b => Number.isFinite(b.price) ? b.price : b.s.price;
const overlaps = (b,keys=b.keys) => B.filter(x=>x.id!==b.id && ACTIVE.includes(x.st) && x.keys.some(k=>keys.includes(k)));

function freeFor(b, date, extra=new Set()){
  const h=A.hoursOn(date); if(!h) return [];
  const today=dstr(new Date())===date, out=[];
  for(let m=h[0]*60; m+b.s.min<=h[1]*60; m+=STEP){
    if(today && m+(b.id?0:STEP-1)<nowM()) continue; // a walk-in may start in the current half hour
    const t=toT(m), keys=slotKeys(date,t,b.s.min);
    const bad=keys.some(k=>blocks.has(k) || extra.has(k) || (claims.get(k)||[]).some(c=>c.bid!==b.id && isLive(c.bid)));
    if(!bad) out.push(t);
  }
  return out;
}
const isLive = bid => { const x=B.find(y=>y.id===bid); return !x || ACTIVE.includes(x.st); };
function nextFree(b, extra){
  for(const d of WEEK()){
    if(d<b.date) continue;
    const ts=freeFor(b,d,extra).filter(t=> d>b.date || toMin(t)>=toMin(b.time));
    if(ts.length) return {date:d,time:ts[0]};
  }
  return null;
}

/* ---------- writes ---------- */
const API=window.ARIO_API; // shared mode: changes go through the database's own checks
const MOVED_NOTE="به دلیل یک نوبت ویژه، زمان شما جابه‌جا شد. پوزش می‌خواهیم.";
async function setClaims(b, date, time){
  const keys=slotKeys(date,time,b.s.min);
  for(const k of keys) await db.doc("taken/"+k+"_"+b.id).set({slot:k,date,rank:b.rank,bid:b.id,uid:b.uid});
  for(const c of (byBid.get(b.id)||[])) if(!keys.includes(c.slot)) await db.doc("taken/"+c.slot+"_"+b.id).delete().catch(()=>{});
}
async function dropClaims(b){ for(const c of (byBid.get(b.id)||[])) await db.doc("taken/"+c.slot+"_"+b.id).delete().catch(()=>{}); }
const decide = (b, o) => db.doc("decisions/"+b.id).set({status:o.status, date:o.date||b.date, time:o.time||b.time, note:o.note||"", at:Date.now()});

async function run(fn){
  if(busy) return; busy=true; toast("در حال ذخیره…");
  try{ const r=await fn(); sheet=null; toast(r?.msg||"ذخیره شد"); }
  catch(e){
    if(e?.message==="phone_taken") toast("این شماره برای مشتری دیگری ثبت شده است.", true);
    else if(["slot_taken","changed"].includes(e?.message)){ if(sheet?.kind==="add") sheet.time=null; else sheet=null; toast("این نوبت یا زمان همین الان تغییر کرد؛ دوباره بررسی کنید.", true); }
    else if(e?.code==="PGRST202") toast("پایگاه داده هنوز به‌روز نشده است؛ فایل supabase.sql را دوباره اجرا کنید.", true);
    else toast("ذخیره نشد. دوباره تلاش کنید.", true);
  }
  finally{ busy=false; render(); }
}
const approve = (b, moves=[], note="") => run(async()=>{
  if(API) return API.approve(b.id,note,moves.map(m=>({id:m.b.id,date:m.date,time:m.time})),MOVED_NOTE);
  for(const m of moves){ await setClaims(m.b,m.date,m.time); await decide(m.b,{status:"moved",date:m.date,time:m.time,note:MOVED_NOTE}); }
  await setClaims(b,b.date,b.time);
  await decide(b,{status:"approved",note});
});
const moveTo = (b,date,time,note) => run(async()=>{ if(API) return API.move(b.id,date,time,note); await setClaims(b,date,time); await decide(b,{status:"moved",date,time,note}); });
const reject = (b,note) => run(async()=>{ if(API) return API.reject(b.id,note); await decide(b,{status:"rejected",note}); await dropClaims(b); });
const done = b => run(async()=>{ if(API) return API.done(b.id); await decide(b,{status:"done",note:b.msg}); });
// a customer who phoned or walked in: confirmed straight away
const addReady = f => !!(f.time && (person(f.cid) || f.name.trim().length>=2) && (!svc(f.svc)?.home || f.address.trim().length>=5));
function addBooking(){
  const f=sheet, s=svc(f.svc), cu=person(f.cid), phone=cu?cu.phone||"":normPhone(f.phone);
  if(busy || !s || !addReady(f)) return;
  if(!cu && phone && !/^\+?\d{10,14}$/.test(phone)){ $("ad-err").textContent="شمارهٔ تلفن کامل نیست؛ با کد وارد کنید یا خالی بگذارید."; $("ad-phone").focus(); return; }
  if(!freeFor({id:null,s},f.date).includes(f.time)){ f.time=null; render(); toast("این زمان همین الان پر شد؛ زمان دیگری انتخاب کنید.", true); return; }
  const name=cu?cu.name:f.name.trim(), id="m"+Date.now().toString(36)+Math.random().toString(36).slice(2,7), keys=slotKeys(f.date,f.time,s.min);
  const it={id,service:s.id,rank:s.rank,date:f.date,time:f.time,origDate:f.date,origTime:f.time,slots:keys,status:"pending",created:Date.now(),note:f.note.trim(),address:s.home?f.address.trim():"",addrNote:"",drinks:[],drinkOther:"",byBarber:true,price:s.price};
  return run(async()=>{
    if(API) await API.add(it,name,phone,cu?.id);
    else {
      // a new number joins the customers list, as in the database
      let c=cu||(phone&&people.find(x=>x.phone===phone));
      if(!c && phone && peopleOk){ c={id:"c"+id.slice(1),name,phone,club:false,since:null,created:Date.now()}; await db.doc("customers/"+c.id).set(c); }
      if(c) it.cid=c.id;
      for(const k of keys) await db.doc("taken/"+k+"_"+id).set({slot:k,date:f.date,rank:s.rank,bid:id,uid:id});
      await decide(it,{status:"approved"});
      await db.doc("bookings/"+id).set({name,phone,items:[it],updated:Date.now()});
    }
    V.tab="day"; V.day=f.date;
  });
}
function saveCust(){
  const f=sheet, name=f.name.trim(), phone=normPhone(f.phone), err=$("cu-err");
  if(busy) return;
  if(name.length<2){ err.textContent="نام مشتری را وارد کنید."; $("cu-name").focus(); return; }
  if(phone && !/^\+?\d{10,14}$/.test(phone)){ err.textContent="شمارهٔ تلفن کامل نیست؛ با کد وارد کنید یا خالی بگذارید."; $("cu-phone").focus(); return; }
  const twin=phone&&people.find(c=>c.phone===phone&&c.id!==f.id);
  if(twin){ err.textContent="این شماره برای «"+twin.name+"» ثبت شده است."; $("cu-phone").focus(); return; }
  return run(async()=>{
    if(API) return API.saveCustomer(f.id,name,phone,f.club);
    const old=person(f.id)||{created:Date.now()};
    await db.doc("customers/"+(f.id||"c"+Date.now().toString(36)+Math.random().toString(36).slice(2,6))).set({...old,id:undefined,name,phone,club:f.club,since:f.club?(old.since||Date.now()):null});
  });
}
const setClub = (c,on) => run(async()=>{
  if(API) await API.club(c.id,on); else await db.doc("customers/"+c.id).set({...c,id:undefined,club:on,since:on?(c.since||Date.now()):null});
  return {msg:on?c.name+" عضو باشگاه شد.":c.name+" از باشگاه خارج شد."};
});
async function rateCust(c,n){
  if(busy||!c) return; busy=true;
  const cur=stats(c).bstars, stars=cur===n?null:n; // the same star again clears it
  try{
    if(API) await API.rateCustomer(c.id,stars);
    else stars ? await db.doc("scores/"+c.id).set({stars}) : await db.doc("scores/"+c.id).delete();
    toast(stars?"امتیاز شما به "+c.name+": "+fa(stars)+" ستاره":"امتیاز "+c.name+" پاک شد.");
  }catch(e){ toast(e?.code==="PGRST202"?"پایگاه داده هنوز به‌روز نشده است؛ فایل supabase.sql را دوباره اجرا کنید.":"ذخیره نشد. دوباره تلاش کنید.", true); }
  finally{ busy=false; render(); }
}
const dropCust = c => run(async()=>{ if(API) return API.dropCustomer(c.id); await db.doc("customers/"+c.id).delete(); });
async function copyClub(){
  const nums=people.filter(c=>c.club&&c.phone).sort(byName).map(c=>c.phone);
  if(!nums.length){ toast("هیچ عضوی شمارهٔ تلفن ندارد.",true); return; }
  try{ await navigator.clipboard.writeText(nums.join("\n")); toast(fa(nums.length)+" شماره کپی شد؛ در پیامک یا پیام‌رسان بچسبانید."); }
  catch(e){ sheet={kind:"copy",text:nums.join("\n")}; render(); }
}

/* ---------- many customers at once: the phone's contacts, a contacts file (vCard or CSV), or pasted lines ---------- */
const PICKER = "contacts" in navigator && "ContactsManager" in window;
const cleanPhone = x => normPhone(en(String(x||"")).replace(/[^\d+]/g,""));
const okPhone = p => /^\+?\d{10,14}$/.test(p);
const bestPhone = list => { const ps=list.map(cleanPhone).filter(okPhone); return ps.find(p=>/^09\d{9}$/.test(p))||ps[0]||""; };
function vcards(txt){
  // unfold continued lines; quoted-printable lines end with "=" and continue on the next one
  const lines=[], out=[];
  for(const l of txt.replace(/\r\n?/g,"\n").replace(/\n[ \t]/g,"").split("\n")){
    const prev=lines[lines.length-1];
    if(prev!==undefined && /^[^:]*QUOTED-PRINTABLE[^:]*:/i.test(prev) && prev.endsWith("=")) lines[lines.length-1]=prev.slice(0,-1)+l;
    else lines.push(l);
  }
  const qp=s=>{ try{ const b=[]; for(let i=0;i<s.length;i++){ if(s[i]==="="&&/^[0-9A-F]{2}$/i.test(s.substr(i+1,2))){ b.push(parseInt(s.substr(i+1,2),16)); i+=2; } else b.push(...new TextEncoder().encode(s[i])); } return new TextDecoder().decode(new Uint8Array(b)); }catch(e){ return s; } };
  let c=null;
  for(const l of lines){
    const i=l.indexOf(":"); if(i<0) continue;
    const head=l.slice(0,i).toUpperCase(), key=head.split(";")[0].replace(/^ITEM\d+\./,"");
    let val=l.slice(i+1); if(/ENCODING=QUOTED-PRINTABLE/.test(head)) val=qp(val);
    val=val.replace(/\\([,;\\])/g,"$1").replace(/\\n/gi," ");
    if(key==="BEGIN") c={name:"",n:"",tels:[]};
    else if(!c) continue;
    else if(key==="FN") c.name=val.trim();
    else if(key==="N") c.n=val.split(";").slice(0,3).reverse().filter(Boolean).join(" ");
    else if(key==="TEL") c.tels.push(val);
    else if(key==="END"){ out.push({name:c.name||c.n.trim(),phone:bestPhone(c.tels)}); c=null; }
  }
  return out;
}
function csvRows(txt){
  const rows=[]; let row=[], f="", q=false;
  for(let i=0;i<txt.length;i++){ const ch=txt[i];
    if(q){ if(ch==='"'){ if(txt[i+1]==='"'){ f+='"'; i++; } else q=false; } else f+=ch; }
    else if(ch==='"') q=true;
    else if(ch===","||ch==="\t"||ch===";"||ch==="،"){ row.push(f); f=""; }
    else if(ch==="\n"||ch==="\r"){ if(ch==="\r"&&txt[i+1]==="\n") i++; row.push(f); rows.push(row); row=[]; f=""; }
    else f+=ch; }
  row.push(f); rows.push(row);
  return rows.map(r=>r.map(x=>x.trim())).filter(r=>r.some(Boolean));
}
function table(txt){
  const rows=csvRows(txt); if(!rows.length) return [];
  const h=rows[0], low=h.map(x=>x.toLowerCase());
  let names=[], phones=[];
  if(h.length>1 && !h.some(x=>okPhone(cleanPhone(x))) && low.some(x=>/name|phone|mobile|tel|cell|نام|شماره|تلفن|موبایل|همراه/.test(x))){ // a header row: find the name and number columns
    rows.shift();
    const has=re=>low.map((x,i)=>re.test(x)?i:-1).filter(i=>i>=0);
    names=has(/^(display ?name|full ?name|name|نام|نام و نام خانوادگی|نام کامل|مشتری)$/);
    if(!names.length) names=[...has(/first|given|^نام کوچک$/),...has(/middle/),...has(/last|family|surname|نام خانوادگی/)];
    phones=has(/phone|mobile|tel|cell|شماره|تلفن|موبایل|همراه/).filter(i=>!/type|label|نوع/.test(low[i]));
  }
  return rows.map(r=>{
    if(names.length||phones.length) return {name:names.map(i=>r[i]||"").filter(Boolean).join(" "),phone:bestPhone(phones.flatMap(i=>(r[i]||"").split(":::")))};
    const ph=r.filter(x=>okPhone(cleanPhone(x))); // no header: the field that looks like a number, the rest is the name
    return {name:r.filter(x=>!ph.includes(x)&&!/^\+?[\d\s()-]+$/.test(en(x))).join(" "),phone:bestPhone(ph)};
  });
}
function readContacts(list){
  const known=new Map(people.filter(c=>c.phone).map(c=>[c.phone,c])), seen=new Set(sheet.rows.map(r=>r.phone).filter(Boolean)), add=[];
  for(const x of list){
    const name=String(x.name||"").replace(/\s+/g," ").trim().slice(0,80), phone=x.phone||"";
    if(phone && seen.has(phone)) continue;
    if(phone) seen.add(phone);
    const old=phone&&known.get(phone), st=(!okPhone(phone)||name.length<2)?"bad":old?"old":"new";
    add.push({name,phone,st,on:st==="new",was:old?.name||""});
  }
  sheet.rows.push(...add); sheet.text="";
  const n=add.filter(r=>r.st==="new").length;
  toast(add.length?fa(add.length)+" مخاطب خوانده شد؛ "+fa(n)+" نفر تازه.":"مخاطب تازه‌ای پیدا نشد.", !add.length);
  render();
}
async function pickContacts(){
  try{
    const got=await navigator.contacts.select(["name","tel"],{multiple:true});
    if(got.length) readContacts(got.map(c=>({name:(c.name||[]).find(Boolean)||"",phone:bestPhone(c.tel||[])})));
  }catch(e){ toast("دسترسی به مخاطبین گوشی ممکن نشد؛ از فایل مخاطبین استفاده کنید.", true); }
}
async function readFile(file){
  if(!file) return;
  if(file.size>5e6){ toast("فایل خیلی بزرگ است.", true); return; }
  let txt=await file.text(); txt=txt.replace(/^\uFEFF/,"");
  readContacts(/BEGIN:VCARD/i.test(txt)?vcards(txt):table(txt));
}
const importCust = () => run(async()=>{
  const rows=sheet.rows.filter(r=>r.on&&r.st!=="bad"), club=sheet.club;
  let res;
  if(API) res=await API.importCustomers(rows.map(r=>({name:r.name,phone:r.phone})),club);
  else { // test mode: the same as the database does
    res={added:0,existing:0,bad:0,joined:0};
    for(const r of rows){
      const c=people.find(x=>x.phone===r.phone);
      if(!c){ await db.doc("customers/c"+Date.now().toString(36)+Math.random().toString(36).slice(2,6)).set({name:r.name,phone:r.phone,club,since:club?Date.now():null,created:Date.now()}); res.added++; }
      else { res.existing++; if(club&&!c.club){ await db.doc("customers/"+c.id).set({...c,id:undefined,club:true,since:Date.now()}); res.joined++; } }
    }
  }
  V.q="";
  return {msg:[fa(res.added)+" مشتری اضافه شد",res.existing?fa(res.existing)+" نفر از قبل بودند":"",res.joined?fa(res.joined)+" نفر به باشگاه پیوستند":"",res.bad?fa(res.bad)+" ردیف خوانده نشد":""].filter(Boolean).join("، ")};
});
// the list as a file, for Excel or another CRM
async function exportCust(){
  const q=s=>'"'+String(s??"").replace(/"/g,'""')+'"';
  const day=d=>d?new Date(d).toISOString().slice(0,10):"";
  const lines=[["name","phone","club","club_since","score","visits","cancels","last_visit","their_rating","your_stars","has_app","added"].join(",")];
  for(const c of [...people].sort(byName)){ const st=score(c); lines.push([q(c.name),q(c.phone||""),c.club?"yes":"no",day(c.since),st.n,st.visits,st.cancels,st.last||"",st.stars??"",st.bstars||"",c.uid?"yes":"no",day(c.created)].join(",")); }
  const file=new File(["\uFEFF"+lines.join("\r\n")],"ario-customers-"+dstr(new Date())+".csv",{type:"text/csv"});
  if(matchMedia("(pointer:coarse)").matches && navigator.canShare?.({files:[file]})){ try{ await navigator.share({files:[file],title:"مشتریان آریو"}); return; }catch(e){ if(e?.name==="AbortError") return; } }
  const a=document.createElement("a"); a.href=URL.createObjectURL(file); a.download=file.name; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  toast(fa(people.length)+" مشتری در فایل ذخیره شد.");
}

const toggleBlock = (date,slot) => run(async()=>{ if(API) return API.block([slot],!blocks.has(slot)); blocks.has(slot) ? await db.doc("blocks/"+slot).delete() : await db.doc("blocks/"+slot).set({slot,date}); });
const blockDay = (date,on) => run(async()=>{
  const h=A.hoursOn(date); if(!h) return;
  if(API){ const ks=[]; for(let m=h[0]*60; m<h[1]*60; m+=STEP) ks.push(A.key(date,toT(m))); return API.block(ks,on); }
  for(let m=h[0]*60; m<h[1]*60; m+=STEP){
    const k=A.key(date,toT(m));
    if(on){ if(!blocks.has(k) && !B.some(b=>ACTIVE.includes(b.st)&&b.keys.includes(k))) await db.doc("blocks/"+k).set({slot:k,date}); }
    else if(blocks.has(k)) await db.doc("blocks/"+k).delete();
  }
});

/* ---------- notifications ---------- */
const PUSH=window.ARIO_PUSH;
const PUSH_ERR={
  blocked:"اجازهٔ اعلان داده نشد.",
  no_sender:"فرستندهٔ اعلان هنوز در Supabase نصب نشده است.",
  no_service:"گوشی به سرویس اعلان وصل نشد. Google Play و اینترنت یا VPN را بررسی کنید و دوباره تلاش کنید."};
const readPush = async () => { if(!PUSH) return; try{ push=await PUSH.state(); }catch(e){ push="off"; } later(); };
async function doPush(act){
  if(busy) return; busy=true; toast("کمی صبر کنید…");
  try{ await PUSH[act](); toast({on:"اعلان‌ها روشن شد.",off:"اعلان‌ها خاموش شد.",test:"اعلان آزمایشی فرستاده شد؛ تا چند ثانیه دیگر می‌رسد."}[act]);
    if(act==="on") await PUSH.test().catch(()=>{}); }
  catch(e){ toast(e?.code==="PGRST202"?"پایگاه داده هنوز به‌روز نشده است؛ فایل supabase.sql را دوباره اجرا کنید.":PUSH_ERR[e?.message]||"انجام نشد. دوباره تلاش کنید.",true); }
  finally{ busy=false; await readPush(); }
}
function pPush(){
  if(push==="on") return `<div class="bb-push on"><span>اعلان نوبت جدید و لغو روشن است</span><button class="bb-b" data-push="test">آزمایش</button><button class="bb-b" data-push="off">خاموش</button></div>`;
  if(push==="off") return `<div class="bb-push"><span><b>از نوبت جدید و لغو فوری باخبر شوید</b><br>حتی وقتی برنامه بسته است.</span><button class="bb-b ok" data-push="on">روشن کردن اعلان</button></div>`;
  if(push==="blocked") return `<div class="bb-push"><span><b>اعلان‌ها بسته است</b><br>در تنظیمات گوشی، اعلان‌های این برنامه (یا مرورگر) را مجاز کنید و دوباره وارد شوید.</span></div>`;
  if(push==="ios") return `<div class="bb-push"><span><b>برای دریافت اعلان</b><br>ابتدا در Safari از دکمهٔ اشتراک‌گذاری، «Add to Home Screen» را بزنید و برنامه را از صفحهٔ اصلی باز کنید.</span></div>`;
  return "";
}

/* ---------- ui pieces ---------- */
function toast(t,err){ let e=$("bb-toast"); if(!e){ e=document.createElement("div"); e.id="bb-toast"; e.setAttribute("role","status"); document.body.append(e); } e.textContent=t; e.className=err?"on err":"on"; clearTimeout(e._t); e._t=setTimeout(()=>e.className="",err?4500:2200); }

function detail(b){
  const dr=[...(b.drinks||[]),b.drinkOther].filter(Boolean).join("، ");
  return `<div class="bb-who"><b>${esc(b.name)}</b>${custOf(b)?.club?" "+STAR:""}${b.phone?` · <a href="tel:${esc(b.phone)}" dir="ltr">${esc(fa(b.phone))}</a>`:""}${b.byBarber?` <span class="bb-st">تلفنی</span>`:""}</div>
   <div class="bb-meta">${esc(b.s.name)} · ${fa(b.s.min)} دقیقه · ${money(PRICE(b))}</div>
   ${b.address?`<div class="bb-meta">آدرس: ${esc(b.address)}${b.addrNote?"، "+esc(b.addrNote):""}</div>`:""}
   ${dr?`<div class="bb-meta">پذیرایی: ${esc(dr)}</div>`:""}
   ${b.note?`<div class="bb-note">«${esc(b.note)}»</div>`:""}`;
}

function pReq(){
  const pend=B.filter(b=>b.st==="pending" && (b.date>dstr(new Date()) || (b.date===dstr(new Date()) && toMin(b.time)+b.s.min>nowM())))
    .sort((a,b)=>a.rank-b.rank || a.created-b.created);
  if(!pend.length) return `<p class="bb-empty">درخواست جدیدی نیست. درخواست‌های تازه همین‌جا نمایش داده می‌شوند.</p>`;
  return `<p class="bb-lead">به ترتیب اولویت خدمت. خدمات ویژه در صورت تداخل، نوبت‌های دیگر را جابه‌جا می‌کنند.</p>`+pend.map(b=>{
    const ov=overlaps(b), hard=ov.filter(x=>CONF.includes(x.st)), soft=ov.filter(x=>x.st==="pending");
    const canBump = b.s.vip && hard.length && hard.every(x=>x.rank>2);
    return `<article class="bb-card${b.s.vip?" vip":""}">
      <div class="bb-h"><span class="bb-rank">${fa(b.rank)}</span><b>${esc(longDate(b.date))} · ${range(b.time,b.s.min)}</b>${b.s.vip?`<span class="bb-tag">ویژه</span>`:""}</div>
      ${detail(b)}
      ${hard.length?`<div class="bb-warn">تداخل با نوبت تأییدشدهٔ ${hard.map(x=>esc(x.name)+" ("+fa(x.time)+")").join("، ")}${canBump?" — با تأیید، جابه‌جا می‌شوند.":" — زمان را جابه‌جا کنید."}</div>`:""}
      ${soft.length?`<div class="bb-soft">هم‌زمان با درخواست ${soft.map(x=>esc(x.name)).join("، ")}</div>`:""}
      <div class="bb-act">
        <button class="bb-b ok" data-ap="${esc(b.id)}" ${hard.length&&!canBump?"disabled":""}>تأیید</button>
        <button class="bb-b" data-mv="${esc(b.id)}">زمان دیگر</button>
        <button class="bb-b no" data-rj="${esc(b.id)}">رد</button>
      </div></article>`;
  }).join("");
}

function dayChips(sel,attr){
  return `<div class="bb-days">${WEEK().map(d=>{const n=B.filter(b=>b.date===d&&CONF.includes(b.st)).length;return `<button class="bb-day" ${attr}="${d}" aria-pressed="${sel===d}"><b>${esc(dayLabel(d))}</b><small>${jd(d,{day:"numeric",month:"short"})}</small><small>${A.hoursOn(d)?(n?fa(n)+" نوبت":"خالی"):"تعطیل"}</small></button>`}).join("")}</div>`;
}

function pDay(){
  const d=V.day;
  const list=B.filter(b=>b.date===d && [...CONF,"done","pending","cancelled"].includes(b.st)).sort((a,b)=>a.time.localeCompare(b.time));
  const conf=list.filter(b=>CONF.includes(b.st)||b.st==="done"); // cancelled ones are listed but not counted
  const rev=conf.reduce((n,b)=>n+PRICE(b),0);
  const drinks={}; conf.forEach(b=>[...(b.drinks||[]),b.drinkOther].filter(Boolean).forEach(x=>drinks[x]=(drinks[x]||0)+1));
  const dk=Object.entries(drinks);
  return dayChips(d,"data-day")+`
   <div class="bb-kpis"><div><b>${fa(conf.length)}</b><small>نوبت قطعی</small></div><div><b>${money(rev)}</b><small>درآمد پیش‌بینی</small></div><div><b>${fa(list.filter(b=>b.st==="pending").length)}</b><small>در انتظار</small></div></div>
   ${dk.length?`<div class="bb-drinks"><b>پذیرایی امروز:</b> ${dk.map(([k,n])=>esc(k)+" ×"+fa(n)).join("، ")}</div>`:""}
   ${list.length?list.map(b=>`<article class="bb-row ${b.st}">
      <div class="bb-time">${fa(b.time)}<small>${fa(toT(toMin(b.time)+b.s.min))}</small></div>
      <div>${detail(b)}<span class="bb-st ${b.st}">${esc(STATUS[b.st]||b.st)}</span>
       ${CONF.includes(b.st)?`<div class="bb-act"><button class="bb-b ok" data-dn="${esc(b.id)}">انجام شد</button><button class="bb-b" data-mv="${esc(b.id)}">جابه‌جایی</button><button class="bb-b no" data-rj="${esc(b.id)}">لغو</button></div>`:""}
       ${b.st==="pending"?`<div class="bb-act"><button class="bb-b" data-tab="req">بررسی درخواست</button></div>`:""}
       ${b.st==="cancelled"?`<div class="bb-meta">مشتری این نوبت را لغو کرد؛ زمانش دوباره آزاد است.</div>`:""}
       ${b.st==="done"?`${b.rating?`<div class="bb-meta">امتیاز مشتری به این خدمت: ${STARS_RO(b.rating)}</div>${b.ratingNote?`<div class="bb-note">«${esc(b.ratingNote)}»</div>`:""}`:b.uid&&!b.byBarber?`<div class="bb-meta">مشتری هنوز امتیاز نداده است.</div>`:""}
         ${custOf(b)?`<div class="bb-rate-c">امتیاز شما به ${esc(custOf(b).name)}: ${starBar("data-cstar",custOf(b).id,stats(custOf(b)).bstars)}</div>`:""}`:""}
      </div></article>`).join(""):`<p class="bb-empty">برای ${esc(longDate(d))} نوبتی ثبت نشده است.</p>`}`;
}

const HM = m => m>=1440?"۲۴:۰۰":fa(toT(m));
const opts = (from,to,sel) => { let o=""; for(let m=from; m<=to; m+=STEP) o+=`<option value="${m}"${m===sel?" selected":""}>${HM(m)}</option>`; return o; };
function pHours(d){
  const h=A.hoursOn(d), set=A.daySet(d), f=V.hf?.date===d?V.hf:{date:d,open:h?h[0]*60:600,close:h?h[1]*60:1260};
  V.hf=f;
  const out=B.filter(b=>b.date===d && ACTIVE.includes(b.st) && (toMin(b.time)<f.open || toMin(b.time)+b.s.min>f.close));
  const now=h?`${HM(h[0]*60)} تا ${HM(h[1]*60)}`:"تعطیل";
  return `<section class="bb-hours"><h3 class="bb-sec">ساعات کاری ${esc(longDate(d))}</h3>
   <p class="bb-meta">الان: <b>${now}</b> ${set?"(تنظیم شما)":"(ساعات همیشگی)"}. مشتریان فقط در این ساعت‌ها می‌توانند رزرو کنند.</p>
   <div class="bb-hrow"><label>از <select id="hr-open">${opts(0,1410,f.open)}</select></label><label>تا <select id="hr-close">${opts(30,1440,f.close)}</select></label></div>
   ${f.open>=f.close?`<p class="bb-warn">ساعت پایان باید بعد از ساعت شروع باشد.</p>`:""}
   ${out.length&&f.open<f.close?`<p class="bb-warn">${fa(out.length)} نوبت بیرون از این ساعت‌هاست (${out.map(b=>esc(b.name)+" "+fa(b.time)).join("، ")}). لغو نمی‌شوند؛ اگر لازم است جابه‌جا کنید.</p>`:""}
   <div class="bb-act"><button class="bb-b ok" data-hset="1" ${f.open<f.close?"":"disabled"}>ذخیره برای این روز</button><button class="bb-b" data-hset="all" ${f.open<f.close?"":"disabled"}>همین ساعت برای امروز تا ${fa(A.DAYS-1)} روز بعد</button>
   <button class="bb-b no" data-hclosed="1">تعطیل این روز</button>${set?`<button class="bb-b" data-husual="1">برگشت به ساعات همیشگی</button>`:""}</div></section>`;
}
function pPrices(){
  const pr=V.pr||(V.pr={});
  const changed=SERVICES.filter(x=>pr[x.id]!=null && pr[x.id]!==x.price);
  return `<section class="bb-prices"><h3 class="bb-sec">قیمت خدمات</h3>
   <p class="bb-meta">به تومان. قیمت تازه از همین حالا برای رزروهای جدید است؛ نوبت‌های ثبت‌شده با قیمت قبلی می‌مانند.</p>
   ${SERVICES.map(x=>{ const v=pr[x.id]??x.price; return `<label class="bb-prow"><span><b>${esc(x.name)}</b><small>${fa(x.min)} دقیقه${v!==x.price?" · الان "+money(x.price):""}</small></span>
     <input id="pr-${x.id}" data-pr="${x.id}" inputmode="numeric" autocomplete="off" dir="ltr" value="${fa(Number(v).toLocaleString("en-US")).replace(/,/g,"٬")}"></label>`; }).join("")}
   <p class="err" id="pr-err" role="alert"></p>
   <div class="bb-act"><button class="bb-b ok" data-prsave="1" ${changed.length?"":"disabled"}>ذخیرهٔ ${changed.length?fa(changed.length)+" قیمت":"قیمت‌ها"}</button>${changed.length?`<button class="bb-b" data-prundo="1">انصراف</button>`:""}</div></section>`;
}
const readPrice = v => { const n=en(String(v)).replace(/[^\d]/g,""); return n===""?null:Number(n); };
const saveHours = (dates,open,close,closed) => run(async()=>{
  for(const d of dates){
    if(API) await API.setHours(d,open,close,closed);
    else if(closed) await db.doc("hours/"+d).set({open:null,close:null});
    else if(open==null) await db.doc("hours/"+d).delete();
    else await db.doc("hours/"+d).set({open,close});
  }
  V.hf=null;
  return {msg:closed?"این روز تعطیل شد.":open==null?"ساعات همیشگی برگشت.":"ساعات کاری ذخیره شد"+(dates.length>1?" ("+fa(dates.length)+" روز)":"")+"."};
});
const savePrices = () => run(async()=>{
  const ch=SERVICES.filter(x=>V.pr?.[x.id]!=null && V.pr[x.id]!==x.price);
  for(const x of ch){ if(API) await API.setPrice(x.id,V.pr[x.id]); else await db.doc("prices/"+x.id).set({price:V.pr[x.id]}); }
  V.pr={};
  return {msg:fa(ch.length)+" قیمت ذخیره شد."};
});
function pAvail(){
  const d=V.day, h=A.hoursOn(d);
  let grid="";
  if(!h) grid=`<p class="bb-empty">این روز تعطیل است. برای باز کردن، ساعت‌ها را بالا انتخاب و ذخیره کنید.</p>`;
  else{
    const cells=[];
    for(let m=h[0]*60; m<h[1]*60; m+=STEP){
      const t=toT(m), k=A.key(d,t);
      const bk=B.find(b=>CONF.includes(b.st)&&b.keys.includes(k)) || B.find(b=>b.st==="pending"&&b.keys.includes(k));
      if(bk) cells.push(`<div class="bb-slot bk${bk.st==="pending"?" pd":""}"><b>${fa(t)}</b><small>${esc(bk.name)}</small></div>`);
      else cells.push(`<button class="bb-slot${blocks.has(k)?" bl":""}" data-bl="${k}" aria-pressed="${blocks.has(k)}"><b>${fa(t)}</b><small>${blocks.has(k)?"بسته":"آزاد"}</small></button>`);
    }
    grid=`<div class="bb-grid">${cells.join("")}</div>`;
  }
  return dayChips(d,"data-day")+pHours(d)+`<h3 class="bb-sec">بستن زمان‌های خاص</h3><p class="bb-lead">روی زمان‌های آزاد بزنید تا برای مشتری بسته شوند (مثلاً استراحت یا کار شخصی). دوباره بزنید تا باز شوند.</p>
   ${h?`<div class="bb-act" style="margin-bottom:12px"><button class="bb-b no" data-bday="1">بستن کل روز</button><button class="bb-b" data-bday="0">باز کردن کل روز</button></div>`:""}${grid}
   <p class="bb-lead" style="margin-top:14px"><span class="bb-key bk"></span> رزرو شده <span class="bb-key pd"></span> در انتظار <span class="bb-key bl"></span> بسته</p>`+pPrices();
}

function pCust(){
  if(!peopleOk) return `<p class="bb-empty">برای فهرست مشتریان و باشگاه، فایل supabase.sql را یک بار دیگر در Supabase اجرا کنید.</p>`;
  const n=people.filter(c=>c.club).length, rv=allReviews(), avg=rv.length?rv.reduce((x,r)=>x+r.rating,0)/rv.length:0;
  return `<div class="bb-kpis"><div><b>${fa(people.length)}</b><small>مشتری</small></div><div><b>${fa(n)}</b><small>عضو باشگاه</small></div><div><b>${rv.length?"★"+fa(avg.toFixed(1)):"—"}</b><small>${rv.length?"از "+fa(rv.length)+" نظر":"بدون نظر"}</small></div></div>
   <div class="bb-act" style="margin-bottom:10px"><button class="bb-b ok" data-cnew="1">+ مشتری جدید</button><button class="bb-b ok" data-imp="1">+ افزودن گروهی / از مخاطبین</button>${n?`<button class="bb-b" data-copy="1">کپی شماره‌های اعضای باشگاه</button>`:""}${people.length?`<button class="bb-b" data-export="1">خروجی فایل (CSV)</button>`:""}</div>
   <input id="cu-q" class="bb-q" type="search" placeholder="جستجوی نام یا شماره" autocomplete="off" value="${esc(V.q||"")}">
   <div class="bb-sort">مرتب‌سازی: <button class="bb-chip" data-sort="name" aria-pressed="${V.sort!=="score"}">نام</button><button class="bb-chip" data-sort="score" aria-pressed="${V.sort==="score"}">امتیاز مشتری</button></div>
   <div id="cu-list">${cuList()}</div>
   ${pReviews(rv)}`;
}
function pReviews(rv){
  if(!rv.length) return "";
  const show=V.allRev?rv:rv.slice(0,5);
  return `<h3 class="bb-sec">نظرات مشتریان دربارهٔ خدمات (${fa(rv.length)})</h3>
   ${show.map(r=>`<article class="bb-rev"><div><b>${esc(r.name)}</b> ${STARS_RO(r.rating)}</div><div class="bb-meta">${esc(svc(r.service)?.name||r.service)} · ${esc(jd(r.date,{day:"numeric",month:"long"}))}</div>${r.note?`<div class="bb-note">«${esc(r.note)}»</div>`:""}</article>`).join("")}
   ${rv.length>5?`<button class="bb-b" data-allrev="1">${V.allRev?"نمایش کمتر":"نمایش همه"}</button>`:""}`;
}
function cuList(){
  const q=en(V.q||"").trim().toLowerCase(), qd=normPhone(q).replace(/\D/g,"");
  const sc=new Map(people.map(c=>[c.id,score(c)]));
  const list=people.filter(c=>!q || c.name.toLowerCase().includes(q) || (qd.length>=3 && (c.phone||"").includes(qd)))
    .sort(V.sort==="score"?(a,b)=>sc.get(b.id).n-sc.get(a.id).n||byName(a,b):byName);
  if(!people.length) return `<p class="bb-empty">هنوز مشتری‌ای نیست. مشتریانی که در برنامه ثبت‌نام می‌کنند یا برایشان نوبت می‌گذارید، این‌جا می‌آیند.</p>`;
  if(!list.length) return `<p class="bb-empty">مشتری‌ای با این نام یا شماره پیدا نشد.</p>`;
  const row=c=>{ const st=sc.get(c.id);
    return `<article class="bb-cu${c.club?" club":""}">
      <div class="bb-who"><b>${esc(c.name)}</b>${c.club?" "+STAR:""}${c.uid?` <span class="bb-st">برنامه</span>`:""}${c.phone?` · <a href="tel:${esc(c.phone)}" dir="ltr">${esc(fa(c.phone))}</a>`:""} ${SCORE(st)}</div>
      <div class="bb-meta">${st.visits?fa(st.visits)+" مراجعه"+(st.last?" · آخرین: "+esc(jd(st.last,{day:"numeric",month:"long"})):""):"بدون مراجعه"}${st.cancels?" · "+fa(st.cancels)+" لغو":""}${st.next?" · "+fa(st.next)+" نوبت پیش رو":""}${st.rated?" · امتیازش به ما: ★"+fa(st.stars):""}${c.club&&c.since?" · عضو از "+esc(jd(new Date(c.since),{day:"numeric",month:"long",year:"numeric"})):""}</div>
      <div class="bb-act"><button class="bb-b${c.club?"":" ok"}" data-club="${esc(c.id)}">${c.club?"خروج از باشگاه":"افزودن به باشگاه"}</button><button class="bb-b" data-cbook="${esc(c.id)}">نوبت</button><button class="bb-b" data-cedit="${esc(c.id)}">ویرایش</button></div></article>`; };
  const club=list.filter(c=>c.club), rest=list.filter(c=>!c.club);
  return (club.length?`<h3 class="bb-sec">اعضای باشگاه مشتریان (${fa(club.length)})</h3>${club.map(row).join("")}`:"")
    + (rest.length?`<h3 class="bb-sec">سایر مشتریان (${fa(rest.length)})</h3>${rest.map(row).join("")}`:"");
}
function pickList(f){
  if(!peopleOk || !people.length) return "";
  const q=f.name.trim().toLowerCase(), qd=normPhone(f.phone).replace(/\D/g,"");
  const hit=people.filter(c=>(q && c.name.toLowerCase().includes(q)) || (qd.length>=3 && (c.phone||"").includes(qd))).sort((a,b)=>b.club-a.club||byName(a,b)).slice(0,6);
  if(!q && qd.length<3) return `<p class="bb-meta">نام یا شماره را بنویسید تا مشتریان ثبت‌شده پیشنهاد شوند.</p>`;
  if(!hit.length) return `<p class="bb-meta">مشتری تازه است${qd.length>=10?"؛ با ثبت نوبت به فهرست مشتریان اضافه می‌شود":""}.</p>`;
  return `<div class="bb-picks">${hit.map(c=>`<button class="bb-pk" data-pick="${esc(c.id)}"><b>${esc(c.name)}</b>${c.club?" ★":""}<small dir="ltr">${esc(fa(c.phone||""))}</small></button>`).join("")}</div>`;
}
function pCustSheet(){
  const f=sheet, c=person(f.id);
  return `<h3>${c?"ویرایش مشتری":"مشتری جدید"}</h3>
   <label class="bb-f">نام<input id="cu-name" maxlength="80" autocomplete="off" value="${esc(f.name)}"></label>
   <label class="bb-f">شمارهٔ تلفن (اختیاری)<input id="cu-phone" type="tel" inputmode="tel" maxlength="20" autocomplete="off" value="${esc(f.phone)}"></label>
   <label class="bb-chk"><input type="checkbox" id="cu-club" ${f.club?"checked":""}> عضو باشگاه مشتریان (برای پیشنهادها و تخفیف‌ها)</label>
   ${c?.uid?`<p class="bb-meta">این مشتری برنامه را نصب کرده و عضویتش را در برنامه می‌بیند.</p>`:""}
   ${c?(()=>{ const sc=score(c); return `<div class="bb-scorebox"><div><b>امتیاز مشتری: ${fa(sc.n)} از ۱۰۰</b> ${SCORE(sc)}</div>
     <div class="bb-meta">مراجعه: ${fa(sc.visits)} (${fa(Math.round(sc.often*40))} از ۴۰) · لغو: ${fa(sc.cancels)} (${fa(Math.round(sc.reliable*30))} از ۳۰) · امتیاز شما: ${sc.bstars?fa(sc.bstars)+" ستاره":"نداده‌اید"} (${fa(Math.round(sc.liked*30))} از ۳۰)</div>
     <div class="bb-rate-c">امتیاز شما به این مشتری (فقط خودتان می‌بینید): ${starBar("data-cstar",c.id,sc.bstars)}</div></div>`; })():""}
   <p class="err" id="cu-err" role="alert"></p>
   <div class="bb-act"><button class="bb-b ok" id="sh-go">ذخیره</button><button class="bb-b" id="sh-x">انصراف</button>${c?`<button class="bb-b no" data-cdel="${esc(c.id)}">حذف از فهرست</button>`:""}</div>`;
}

function pImp(){
  const f=sheet, rows=f.rows, on=rows.filter(r=>r.on&&r.st!=="bad"), cnt=st=>rows.filter(r=>r.st===st).length;
  const tag={new:"",old:`<span class="bb-st">در فهرست هست</span>`,bad:`<span class="bb-warn">بدون نام یا شمارهٔ معتبر</span>`};
  return `<h3>افزودن گروهی مشتریان</h3>
   <p class="bb-meta">از مخاطبین گوشی انتخاب کنید، فایل مخاطبین (vCard یا CSV) را باز کنید، یا فهرست را بچسبانید. شماره‌هایی که در فهرست هستند دوباره اضافه نمی‌شوند.</p>
   <div class="bb-act">${PICKER?`<button class="bb-b ok" data-pickc="1">انتخاب از مخاطبین گوشی</button>`:""}<label class="bb-b bb-file">باز کردن فایل مخاطبین<input type="file" id="imp-file" accept=".vcf,.csv,.txt,text/vcard,text/x-vcard,text/csv,text/plain"></label></div>
   ${PICKER?"":`<p class="bb-meta">برای فایل مخاطبین: در برنامهٔ مخاطبین گوشی «مدیریت مخاطبین ← وارد/صادر کردن ← صادر کردن به فایل VCF» را بزنید.</p>`}
   <label class="bb-f">یا بچسبانید: هر خط یک نفر، نام و شماره<textarea id="imp-text" rows="4" placeholder="علی رضایی، ۰۹۱۲۱۲۳۴۵۶۷">${esc(f.text)}</textarea></label>
   <div class="bb-act"><button class="bb-b" data-imptext="1" ${f.text.trim()?"":"disabled"}>خواندن متن</button></div>
   ${rows.length?`<h3 class="bb-sec">${fa(cnt("new"))} نفر تازه${cnt("old")?"، "+fa(cnt("old"))+" در فهرست":""}${cnt("bad")?"، "+fa(cnt("bad"))+" نامعتبر":""}</h3>
   <div class="bb-act"><button class="bb-b" data-iall="1">انتخاب همهٔ تازه‌ها</button><button class="bb-b" data-iall="0">هیچ‌کدام</button><button class="bb-b" data-iclear="1">پاک کردن فهرست</button></div>
   <div class="bb-imp">${rows.map((r,i)=>`<label class="bb-ir${r.st==="bad"?" bad":""}"><input type="checkbox" data-ix="${i}" ${r.on?"checked":""} ${r.st==="bad"?"disabled":""}><span><b>${esc(r.name||"بی‌نام")}</b> ${tag[r.st]}${r.was&&r.was!==r.name?` <small>(${esc(r.was)})</small>`:""}<br><small dir="ltr">${esc(fa(r.phone||"—"))}</small></span></label>`).join("")}</div>
   <label class="bb-chk"><input type="checkbox" id="imp-club" ${f.club?"checked":""}> همه را عضو باشگاه کن (انتخاب‌شده‌هایی که در فهرست هستند هم عضو می‌شوند)</label>`:""}
   <div class="bb-act"><button class="bb-b ok" id="sh-go" ${on.length?"":"disabled"}>افزودن ${fa(on.length)} نفر</button><button class="bb-b" id="sh-x">بستن</button></div>`;
}

// customers added by the barber do not have the app, so it cannot tell them about a change
const CALL='<p class="bb-call">این نوبت را خودتان ثبت کرده‌اید؛ برای خبر دادن تغییر، با مشتری تماس بگیرید.</p>';
function pAdd(){
  const f=sheet, s=svc(f.svc), ts=s?freeFor({id:null,s},f.date):[], cu=person(f.cid);
  if(f.time && !ts.includes(f.time)) f.time=null;
  return `<h3>ثبت نوبت تلفنی</h3><p class="bb-meta">برای مشتری‌ای که تماس گرفته یا حضوری آمده است. نوبت همان لحظه قطعی می‌شود.</p>
     <label class="bb-f">خدمت<select id="ad-svc"><option value="">انتخاب کنید…</option>${SERVICES.map(x=>`<option value="${x.id}"${f.svc===x.id?" selected":""}>${esc(x.name)} · ${fa(x.min)} دقیقه</option>`).join("")}</select></label>
     ${s?`${dayChips(f.date,"data-sd")}${ts.length?`<div class="bb-times">${ts.map(t=>`<button class="bb-t" data-st="${t}" aria-pressed="${f.time===t}">${fa(t)}</button>`).join("")}</div>`:`<p class="bb-empty">زمان آزادی در این روز نیست.</p>`}`:""}
     ${cu?`<div class="bb-pick"><span>مشتری: <b>${esc(cu.name)}</b>${cu.club?" "+STAR:""}${cu.phone?`<br><span dir="ltr">${esc(fa(cu.phone))}</span>`:""}</span><button class="bb-b" data-unpick="1">تغییر</button></div>`
     :`<label class="bb-f">نام مشتری<input id="ad-name" maxlength="80" autocomplete="off" value="${esc(f.name)}"></label>
     <label class="bb-f">شمارهٔ تلفن (اختیاری)<input id="ad-phone" type="tel" inputmode="tel" maxlength="20" autocomplete="off" value="${esc(f.phone)}"></label>
     <div id="ad-pick">${pickList(f)}</div>`}
     ${s?.home?`<label class="bb-f">آدرس<textarea id="ad-address" maxlength="500">${esc(f.address)}</textarea></label>`:""}
     <label class="bb-f">یادداشت (اختیاری)<input id="ad-note" maxlength="500" autocomplete="off" value="${esc(f.note)}"></label>
     <p class="err" id="ad-err" role="alert"></p>
     <div class="bb-act"><button class="bb-b ok" id="sh-go" ${addReady(f)?"":"disabled"}>ثبت نوبت</button><button class="bb-b" id="sh-x">انصراف</button></div>`;
}
const wrapSheet = body => `<div class="bb-ov" id="sh-ov"><div class="bb-sheet" role="dialog" aria-modal="true">${body}</div></div>`;

function pSheet(){
  if(!sheet) return "";
  if(sheet.kind==="add") return wrapSheet(pAdd());
  if(sheet.kind==="cust") return wrapSheet(pCustSheet());
  if(sheet.kind==="imp") return wrapSheet(pImp());
  if(sheet.kind==="copy") return wrapSheet(`<h3>شماره‌های اعضای باشگاه</h3><p class="bb-meta">همه را انتخاب و کپی کنید، سپس در پیامک یا پیام‌رسان بچسبانید.</p><textarea class="bb-copy" readonly rows="8">${esc(sheet.text)}</textarea><div class="bb-act"><button class="bb-b" id="sh-x">بستن</button></div>`);
  const b=B.find(x=>x.id===sheet.id); if(!b) return "";
  let body="";
  if(sheet.kind==="move"){
    if(!sheet.date) sheet.date=b.date;
    const ts=freeFor(b,sheet.date);
    body=`<h3>زمان جدید برای ${esc(b.name)}</h3><p class="bb-meta">${esc(b.s.name)} · ${fa(b.s.min)} دقیقه · الان: ${esc(longDate(b.date))} ${fa(b.time)}</p>${b.byBarber?CALL:""}
     ${dayChips(sheet.date,"data-sd")}
     ${ts.length?`<div class="bb-times">${ts.map(t=>`<button class="bb-t" data-st="${t}" aria-pressed="${sheet.time===t}">${fa(t)}</button>`).join("")}</div>`:`<p class="bb-empty">زمان آزادی در این روز نیست.</p>`}
     <label class="bb-f">پیام به مشتری (اختیاری)<input id="sh-note" value="${esc(sheet.note||"")}" placeholder="مثلاً: ساعت قبلی پر شده بود"></label>
     <div class="bb-act"><button class="bb-b ok" id="sh-go" ${sheet.time?"":"disabled"}>ثبت زمان جدید</button><button class="bb-b" id="sh-x">انصراف</button></div>`;
  } else if(sheet.kind==="reject"){
    body=`<h3>${b.st==="pending"?"رد درخواست":"لغو نوبت"} ${esc(b.name)}</h3><p class="bb-meta">${esc(b.s.name)} · ${esc(longDate(b.date))} ${fa(b.time)}</p>${b.byBarber?CALL:""}
     <label class="bb-f">دلیل یا پیام به مشتری (اختیاری)<input id="sh-note" value="${esc(sheet.note||"")}" placeholder="مثلاً: آرایشگر در این ساعت در دسترس نیست"></label>
     <div class="bb-act"><button class="bb-b no" id="sh-go">${b.st==="pending"?"رد درخواست":"لغو نوبت"}</button><button class="bb-b" id="sh-x">انصراف</button></div>`;
  } else if(sheet.kind==="bump"){
    body=`<h3>تأیید نوبت ویژهٔ ${esc(b.name)}</h3><p class="bb-meta">${esc(b.s.name)} · ${esc(longDate(b.date))} ${range(b.time,b.s.min)}</p>
     <p>این نوبت‌ها به اولین زمان آزاد بعدی منتقل می‌شوند و به مشتری اطلاع داده می‌شود:</p>
     ${sheet.moves.map(m=>`<div class="bb-mvrow"><b>${esc(m.b.name)}</b> · ${esc(m.b.s.name)}<br>${fa(m.b.time)} ← ${m.date?esc(longDate(m.date))+" "+fa(m.time):"<span class='bb-warn'>زمان آزادی پیدا نشد</span>"}${m.b.byBarber?CALL:""}</div>`).join("")}
     <label class="bb-f">پیام به مشتری ویژه (اختیاری)<input id="sh-note" value="${esc(sheet.note||"")}"></label>
     <div class="bb-act"><button class="bb-b ok" id="sh-go" ${sheet.moves.every(m=>m.date)?"":"disabled"}>تأیید و جابه‌جایی</button><button class="bb-b" id="sh-x">انصراف</button></div>`;
  }
  return wrapSheet(body);
}

function render(){
  const y=scrollY, sy=document.querySelector(".bb-sheet")?.scrollTop||0;
  const pendN=B.filter(b=>b.st==="pending" && b.date>=dstr(new Date())).length;
  document.title=(pendN?"("+fa(pendN)+") ":"")+"پنل آرایشگر — آریو";
  const today=dstr(new Date()), tc=B.filter(b=>b.date===today&&(CONF.includes(b.st)||b.st==="done"));
  let main;
  if(conn==="off") main=`<p class="bb-empty">برای ورود به پنل، وارد حساب Claude شوید.</p>`;
  else if(conn==="err") main=`<p class="bb-empty">اتصال به پایگاه داده برقرار نشد. اینترنت و تنظیمات را بررسی کنید.</p><div class="bb-act" style="justify-content:center"><button class="bb-b" data-retry="1">تلاش دوباره</button></div>`;
  else if(conn!=="ok"||owner===null) main=`<p class="bb-empty">در حال بارگذاری…</p>`;
  else if(!owner) main=`<p class="bb-empty">این پنل فقط برای آرایشگر (صاحب برنامه) باز می‌شود.</p>`;
  else main = (["av","cu"].includes(V.tab)?"":`<button class="bb-b ok bb-add" data-add="1">+ ثبت نوبت تلفنی</button>`)+(V.tab==="req"?pPush()+pReq():V.tab==="day"?pDay():V.tab==="cu"?pCust():pAvail());
  app.innerHTML=`<header class="bb-top"><div class="bb-in"><div class="brand"><img src="../icons/logo-face.svg" alt="">پنل آرایشگر</div>
     <div class="bb-sum"><span>امروز: <b>${fa(tc.length)}</b> نوبت</span><span>درآمد: <b>${money(tc.reduce((n,b)=>n+PRICE(b),0))}</b></span>${window.ARIO_LOGIN?`<button class="bb-out" data-out="1">خروج</button>`:""}</div></div></header>
   <main class="bb-main">${main}</main>
   <nav class="bb-nav"><div class="bb-in">
     <button data-tab="req" aria-current="${V.tab==="req"}">درخواست‌ها${pendN?`<span class="bb-badge">${fa(pendN)}</span>`:""}</button>
     <button data-tab="day" aria-current="${V.tab==="day"}">برنامهٔ روز</button>
     <button data-tab="cu" aria-current="${V.tab==="cu"}">مشتریان</button>
     <button data-tab="av" aria-current="${V.tab==="av"}">ساعات و قیمت</button></div></nav>
   ${pSheet()}`;
  scrollTo(0,y); const sh=document.querySelector(".bb-sheet"); if(sh) sh.scrollTop=sy;
}

/* ---------- events ---------- */
const find = id => B.find(b=>b.id===id);
document.addEventListener("click",e=>{
  if(e.target.id==="sh-ov"){ if(["add","cust","imp"].includes(sheet?.kind)) return; sheet=null; render(); return; }
  const t=e.target.closest("button"); if(!t) return;
  const d=t.dataset;
  if(d.tab){ V.tab=d.tab; sheet=null; render(); scrollTo(0,0); }
  else if(d.retry) location.reload();
  else if(d.push) doPush(d.push);
  else if(d.out) window.ARIO_LOGIN.signOut();
  else if(d.add||d.cbook){ sheet={kind:"add",svc:"",date:V.tab==="day"?V.day:dstr(new Date()),time:null,name:"",phone:"",address:"",note:"",cid:d.cbook||null}; render(); }
  else if(d.pick){ sheet.cid=d.pick; render(); }
  else if(d.unpick){ sheet.cid=null; render(); }
  else if(d.cnew||d.cedit){ const c=person(d.cedit); sheet={kind:"cust",id:c?.id||null,name:c?.name||"",phone:c?.phone?fa(c.phone):"",club:!!c?.club}; render(); }
  else if(d.club){ const c=person(d.club); if(c) setClub(c,!c.club); }
  else if(d.cdel){ if(t.classList.contains("arm")){ const c=person(d.cdel); if(c) dropCust(c); } else { t.classList.add("arm"); t.textContent="برای حذف دوباره بزنید"; } }
  else if(d.copy) copyClub();
  else if(d.cstar){ const [id,n]=d.cstar.split("|"); rateCust(person(id),+n); }
  else if(d.sort){ V.sort=d.sort; render(); }
  else if(d.hset){ const f=V.hf, dates=d.hset==="all"?Array.from({length:A.DAYS},(_,i)=>{ const x=new Date(); x.setDate(x.getDate()+i); return dstr(x); }):[V.day]; if(f&&f.open<f.close) saveHours(dates,f.open,f.close,false); }
  else if(d.hclosed){ saveHours([V.day],null,null,true); }
  else if(d.husual){ saveHours([V.day],null,null,false); }
  else if(d.prsave){ savePrices(); }
  else if(d.prundo){ V.pr={}; render(); }
  else if(d.allrev){ V.allRev=!V.allRev; render(); }
  else if(d.export) exportCust();
  else if(d.imp){ sheet={kind:"imp",rows:[],text:"",club:false}; render(); }
  else if(d.pickc) pickContacts();
  else if(d.imptext) readContacts(table(sheet.text));
  else if(d.iall){ sheet.rows.forEach(r=>r.on=d.iall==="1"&&r.st==="new"); render(); }
  else if(d.iclear){ sheet.rows=[]; render(); }
  else if(d.day){ V.day=d.day; render(); }
  else if(d.ap){ const b=find(d.ap); const hard=overlaps(b).filter(x=>CONF.includes(x.st));
    if(!hard.length) approve(b);
    else { const extra=new Set(b.keys), moves=[]; for(const x of hard.sort((p,q)=>p.time.localeCompare(q.time))){ const n=nextFree(x,extra); moves.push({b:x,...(n||{})}); if(n) slotKeys(n.date,n.time,x.s.min).forEach(k=>extra.add(k)); } sheet={kind:"bump",id:b.id,moves}; render(); } }
  else if(d.mv){ sheet={kind:"move",id:d.mv}; render(); }
  else if(d.rj){ sheet={kind:"reject",id:d.rj}; render(); }
  else if(d.dn){ done(find(d.dn)); }
  else if(d.sd){ sheet.date=d.sd; sheet.time=null; render(); }
  else if(d.st){ sheet.time=d.st; render(); }
  else if(d.bl){ toggleBlock(V.day,d.bl); }
  else if(d.bday){ blockDay(V.day,d.bday==="1"); }
  else if(t.id==="sh-x"){ sheet=null; render(); }
  else if(t.id==="sh-go"&&sheet.kind==="add") addBooking();
  else if(t.id==="sh-go"&&sheet.kind==="cust") saveCust();
  else if(t.id==="sh-go"&&sheet.kind==="imp") importCust();
  else if(t.id==="sh-go"){ const b=find(sheet.id), note=($("sh-note")?.value||"").trim();
    if(sheet.kind==="move") moveTo(b,sheet.date,sheet.time,note);
    else if(sheet.kind==="reject") reject(b,note);
    else if(sheet.kind==="bump") approve(b,sheet.moves,note); }
});
document.addEventListener("input",e=>{ if(e.target.id==="sh-note"&&sheet) sheet.note=e.target.value;
  const k={"ad-name":"name","ad-phone":"phone","ad-address":"address","ad-note":"note"}[e.target.id];
  if(k&&sheet?.kind==="add"){ sheet[k]=e.target.value; $("ad-err").textContent=""; $("sh-go").disabled=!addReady(sheet); const pk=$("ad-pick"); if(pk&&["name","phone"].includes(k)) pk.innerHTML=pickList(sheet); }
  const ck={"cu-name":"name","cu-phone":"phone"}[e.target.id]; if(ck&&sheet?.kind==="cust"){ sheet[ck]=e.target.value; $("cu-err").textContent=""; }
  if(e.target.id==="cu-q"){ V.q=e.target.value; $("cu-list").innerHTML=cuList(); }
  if(e.target.dataset?.pr){ V.pr=V.pr||{}; const n=readPrice(e.target.value), id=e.target.dataset.pr;
    if(n==null||n>1e9) delete V.pr[id]; else V.pr[id]=n;
    const k=SERVICES.filter(x=>V.pr[x.id]!=null&&V.pr[x.id]!==x.price).length, b=document.querySelector("[data-prsave]");
    if(b){ b.disabled=!k; b.textContent="ذخیرهٔ "+(k?fa(k)+" قیمت":"قیمت‌ها"); } }
  if(e.target.id==="imp-text"&&sheet?.kind==="imp"){ sheet.text=e.target.value; document.querySelector("[data-imptext]").disabled=!sheet.text.trim(); } });
document.addEventListener("change",e=>{ if(["hr-open","hr-close"].includes(e.target.id)&&V.hf){ V.hf[e.target.id==="hr-open"?"open":"close"]=+e.target.value; render(); return; }
  if(e.target.id==="ad-svc"&&sheet){ sheet.svc=e.target.value; sheet.time=null; render(); } if(e.target.id==="cu-club"&&sheet) sheet.club=e.target.checked;
  if(e.target.id==="imp-club"&&sheet) sheet.club=e.target.checked;
  if(e.target.id==="imp-file"){ readFile(e.target.files[0]).catch(()=>toast("فایل خوانده نشد.",true)); }
  if(e.target.dataset?.ix&&sheet?.kind==="imp"){ const r=sheet.rows[+e.target.dataset.ix]; if(r) r.on=e.target.checked; const go=$("sh-go"), n=sheet.rows.filter(x=>x.on&&x.st!=="bad").length; go.disabled=!n; go.textContent="افزودن "+fa(n)+" نفر"; } });
addEventListener("keydown",e=>{ if(e.key==="Escape"&&sheet){ sheet=null; render(); } });
addEventListener("claude:export",e=>e.detail.setRows("#app",B.filter(b=>b.st!=="cancelled").map(b=>({تاریخ:longDate(b.date),ساعت:fa(b.time),مشتری:b.name,تلفن:b.phone,خدمت:b.s.name,وضعیت:STATUS[b.st]||b.st,آدرس:b.address||"",توضیح:b.note||""}))));

/* ---------- data ---------- */
let rt=0; const later=()=>{ clearTimeout(rt); rt=setTimeout(()=>{ rebuild(); const a=document.activeElement;
  if(a?.id==="cu-q"){ const l=$("cu-list"); if(l) l.innerHTML=cuList(); } // keep typing in the search box
  else if(!a?.matches?.(".bb-sheet input,.bb-sheet textarea,.bb-sheet select,.bb-prices input,.bb-hours select")) render(); },60); };
async function connect(){
  const timer=setTimeout(()=>{ if(conn==="connecting"){ toast("اتصال کند است…"); } },10000);
  try{
    const C=window.claude;
    const d=C?.use?await C.use("db"):null;
    clearTimeout(timer);
    if(!d){ conn="off"; render(); return; }
    db=d; conn="ok";
    db.collection("bookings").onSnapshot(s=>{ owner=true; custs=s.docs.map(x=>({uid:x.id,...x.data()})); later(); },()=>{ if(window.ARIO_MODE) conn="err"; else owner=false; render(); }); // inside Claude, a refusal means "not the owner"
    db.collection("decisions").onSnapshot(s=>{ decs=new Map(s.docs.map(x=>[x.id,x.data()])); later(); },()=>{});
    db.collection("taken").onSnapshot(s=>{ const m=new Map(),bb=new Map(); for(const x of s.docs){ const v=x.data(); if(!v.slot) continue; (m.get(v.slot)||m.set(v.slot,[]).get(v.slot)).push(v); (bb.get(v.bid)||bb.set(v.bid,[]).get(v.bid)).push(v); } claims=m; byBid=bb; later(); },()=>{});
    db.collection("blocks").onSnapshot(s=>{ blocks=new Set(s.docs.map(x=>x.data().slot||x.id)); later(); },()=>{});
    db.collection("customers").onSnapshot(s=>{ people=s.docs.map(x=>({...x.data(),id:x.id})).filter(c=>typeof c.name==="string"); later(); },()=>{ peopleOk=false; later(); });
    db.collection("hours").onSnapshot(s=>{ const m={}; for(const x of s.docs){ const v=x.data(); m[x.id]=v.open==null?null:[v.open/60,v.close/60]; } A.setDayHours(m); later(); },()=>{});
    db.collection("prices").onSnapshot(s=>{ const m={}; for(const x of s.docs) m[x.id]=Number(x.data().price); A.setPrices(m); later(); },()=>{});
    db.collection("reviews").onSnapshot(s=>{ reviews=new Map(s.docs.map(x=>[x.id,x.data()])); later(); },()=>{});
    db.collection("scores").onSnapshot(s=>{ tscores=new Map(s.docs.map(x=>[x.id,x.data().stars])); later(); },()=>{});
    db.doc("meta/customers").onSnapshot(s=>{ peopleOk=!s.exists||!!s.data()?.ok; later(); },()=>{});
    render();
  }catch(e){ clearTimeout(timer); conn="err"; render(); }
}
readPush();
document.addEventListener("visibilitychange",()=>{ if(!document.hidden && !busy) readPush(); });
navigator.serviceWorker?.addEventListener("message",e=>{ if(e.data==="ario-requests" && !sheet){ V.tab="req"; render(); scrollTo(0,0); } });
setInterval(()=>{ if(!sheet && conn==="ok") render(); },60000);

const start = data => { if(data&&data.V) V={...V,...data.V}; if(!WEEK().includes(V.day)) V.day=dstr(new Date()); render(); connect(); };
window.claude?.hot?.snapshot?.(()=>({V}));
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data??{});
}};
