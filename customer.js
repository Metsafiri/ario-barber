// Ario Barber — customer app
window.ArioCustomer = {boot(){
const A = window.ARIO;
const {SERVICES,HOURS,STEP,DAYS,LEAD,DRINKS,STATUS,dstr,parseD,toMin,toT,slotKeys,svc,fa,en,money,jd,dayLabel,esc,okDate,okTime,okStatus,okItem} = A;
const $ = i => document.getElementById(i);
const app = $("app");

const QUOTES = [
 "امروز همان روزی است که دیروز منتظرش بودی؛ از آن بهترین استفاده را کن.",
 "هر قدم کوچک، تو را به هدف بزرگت نزدیک‌تر می‌کند.",
 "ظاهر مرتب، اعتمادبه‌نفس را دوچندان می‌کند.",
 "لبخندت زیباترین چیزی است که امروز می‌توانی به تن کنی.",
 "باور داشته باش که می‌توانی؛ نیمی از راه را رفته‌ای.",
 "موفقیت، جمع تلاش‌های کوچکی است که هر روز تکرار می‌شوند.",
 "هیچ‌وقت برای شروعی دوباره دیر نیست.",
 "به خودت برس؛ تو ارزشش را داری.",
 "سختی‌ها می‌گذرند، اما تجربه‌شان همیشه با تو می‌ماند.",
 "روزت را با انرژی شروع کن تا شب با رضایت آرام بگیری.",
 "آدم‌های بزرگ، رؤیاهای بزرگ را با کارهای کوچک می‌سازند.",
 "اگر مسیر را دوست داشته باشی، مقصد خودش پیدا می‌شود.",
 "هر روز یک صفحهٔ سفید است؛ زیبا بنویسش.",
 "نظم امروز، آرامش فردای توست.",
 "با خودت مهربان باش؛ داری بهترین تلاشت را می‌کنی.",
 "انرژی مثبت مسری است؛ امروز سرچشمه‌اش تو باش.",
 "شکست فقط یک درس است، نه پایان راه.",
 "وقتی خوب به نظر می‌رسی، بهتر هم کار می‌کنی.",
 "فرصت‌ها در خانهٔ کسی را می‌زنند که آماده است.",
 "صبور باش؛ بهترین‌ها گاهی کمی دیرتر می‌رسند.",
 "تغییر از خودت شروع می‌شود، از همین امروز.",
 "قدر لحظه‌ها را بدان؛ هیچ‌کدام تکرار نمی‌شوند.",
 "هدفت را بنویس، برایش برنامه بریز و قدم بردار.",
 "استایل تو، امضای توست.",
 "امروز کمی بهتر از دیروز؛ همین کافی است.",
 "ذهن آرام، تصمیم درست می‌گیرد.",
 "کسی که تلاش را رها نمی‌کند، هرگز نمی‌بازد.",
 "زیبایی واقعی از اعتمادبه‌نفس می‌آید.",
 "رؤیاهایت را جدی بگیر؛ آن‌ها نقشهٔ آینده‌اند.",
 "امروز برای خودت وقت بگذار؛ فردا از تو ممنون می‌شود.",
 "پشتکار، استعداد را شکست می‌دهد."
];
const quoteOfDay = () => { const s=dstr(new Date()); let h=7; for(const c of s) h=(h*31+c.charCodeAt(0))>>>0; return QUOTES[h%QUOTES.length]; };

const blank = () => ({page:"home",svc:null,date:null,time:null,address:"",addrNote:"",drinks:[],drinkOther:"",name:"",phone:"",note:"",full:false,back:"home"});
let S = blank();
let db=null, uid=null, mine=null, mineLoaded=false, conn="connecting";
let claims=new Map(), blocks=new Set();
const API=window.ARIO_API; // shared mode: changes go through the database's own checks
let sending=false;
const decs=new Map(), decSubs=new Map(), cleaned=new Set();
// The customer's profile: signed up once, then bookings need no name or number. undefined while loading.
let prof, people=[], profOk=true;
const needJoin = () => conn==="ok" && profOk && prof===null;
const club = () => !!prof?.club;
const MOBILE = /^(\+98|0098|0)?9\d{9}$/;
const mobile = x => "0"+en(x).replace(/[\s-]/g,"").slice(-10);

/* ---------- availability ---------- */
function dayList(){ const out=[],d=new Date(); d.setHours(0,0,0,0); for(let i=0;i<DAYS;i++){ const x=new Date(d); x.setDate(d.getDate()+i); out.push(dstr(x)); } return out; }
function avail(s,date){
  const h=A.hoursOn(date); if(!h) return [];
  const now=new Date(), today=dstr(now)===date, nowM=now.getHours()*60+now.getMinutes()+LEAD;
  const out=[];
  for(let m=h[0]*60; m+s.min<=h[1]*60; m+=STEP){
    if(today && m<nowM) continue;
    const t=toT(m), keys=slotKeys(date,t,s.min);
    if(keys.some(k=>blocks.has(k))) continue;
    const cl=keys.flatMap(k=>claims.get(k)||[]);
    if(!cl.length) out.push({date,t,pre:false});
    else if(s.vip && cl.every(c=>(c.rank||9)>2)) out.push({date,t,pre:true});
  }
  return out;
}
function suggestions(s){
  // earliest open times, at most two per day, favouring times that move no one
  const out=[];
  for(const d of dayList()){ const free=avail(s,d).filter(x=>!x.pre); out.push(...free.slice(0,2)); }
  if(out.length<3 && s.vip) for(const d of dayList()){ out.push(...avail(s,d).filter(x=>x.pre).slice(0,1)); }
  return out.slice(0,6);
}

/* ---------- helpers ---------- */
const timeRange = (t,min) => fa(t)+" تا "+fa(toT(toMin(t)+min));
const longDate = d => dayLabel(d)+"، "+jd(d,{day:"numeric",month:"long"});
const steps = () => ["svc","time"].concat(svc(S.svc)?.home?["addr"]:["drinks"]).concat(["info"]);
const effective = it => {
  if(it.status==="cancelled") return {...it,st:"cancelled"};
  const d=decs.get(it.id);
  if(!d) return {...it,st:"pending"};
  return {...it,st:okStatus(d.status)?d.status:"pending",date:okDate(d.date)?d.date:it.date,time:okTime(d.time)?d.time:it.time,barberNote:d.note||""};
};
const items = () => (Array.isArray(mine?.items)?mine.items:[]).filter(it=>okItem(it)&&okDate(it.origDate)&&okTime(it.origTime)).map(effective);
const CONN_ERR = `<p class="empty">اتصال برقرار نشد. اینترنت خود را بررسی کنید و دوباره تلاش کنید.</p><button class="btn" data-retry="1">تلاش دوباره</button>`;
// A request may be withdrawn at any time; a confirmed booking until 2 hours before it starts.
const CANCEL_H = 2;
const startsIn = it => (parseD(it.date).getTime() + toMin(it.time)*60000 - Date.now()) / 3600000;
const canCancel = it => it.st==="pending" || startsIn(it) >= CANCEL_H;
// Stars for a finished service, for 30 days.
const rateable = it => it.st==="done" && (Date.now()-parseD(it.date).getTime()) < 31*864e5;
const STARS = (it,big) => `<div class="stars${big?" big":""}" role="group" aria-label="امتیاز از ۱ تا ۵">${[1,2,3,4,5].map(n=>`<button class="star${(it.rating||0)>=n?" on":""}" data-rate="${esc(it.id)}|${n}" aria-label="${fa(n)} ستاره" aria-pressed="${it.rating===n}">★</button>`).join("")}</div>`;
function rateBox(it,big){
  if(!rateable(it)) return it.rating?`<div class="rate"><span class="m">امتیاز شما: ${"★".repeat(it.rating)}</span>${it.ratingNote?`<div class="m">«${esc(it.ratingNote)}»</div>`:""}</div>`:"";
  const note=it.rating&&!it.ratingNote&&S.noteFor===it.id;
  return `<div class="rate"><span class="m">${it.rating?"امتیاز شما (برای تغییر، ستاره دیگری بزنید):":"به این خدمت از ۱ تا ۵ ستاره امتیاز دهید:"}</span>${STARS(it,big)}
    ${it.ratingNote?`<div class="m">نظر شما: «${esc(it.ratingNote)}»</div>`:""}
    ${note?`<label class="f">نظرتان (اختیاری)<textarea id="f-rnote" maxlength="300" rows="2" placeholder="مثلاً: خیلی راضی بودم">${esc(S.rnote||"")}</textarea></label><button class="btn sm" data-rnote="${esc(it.id)}">ثبت نظر</button>`:""}
    ${S.rateMsg===it.id?`<div class="ok-line">ممنون از امتیاز شما!</div>`:""}</div>`;
}
// Notifications on this phone: "none", "ios", "blocked", "off", "on"; "" until known.
let push="";
function pushCard(){
  if(push==="off") return `<div class="push-card"><span><b>از تأیید یا تغییر نوبت باخبر شوید</b><br>حتی وقتی برنامه بسته است.</span><button class="btn sm" data-push="on">روشن کردن اعلان</button></div>`;
  if(push==="blocked") return `<div class="push-card"><span>اعلان‌های این برنامه بسته است. برای باخبر شدن از تأیید یا لغو نوبت، در تنظیمات گوشی اعلان‌ها را مجاز کنید.</span></div>`;
  if(push==="ios") return `<div class="push-card"><span>برای دریافت اعلان در آیفون، در Safari «Add to Home Screen» را بزنید و برنامه را از صفحهٔ اصلی باز کنید.</span></div>`;
  if(push==="on" && S.page==="mine") return `<p class="m push-on">🔔 اعلان‌های نوبت روشن است · <button class="lnk2" data-push="off">خاموش کردن</button></p>`;
  return "";
}
const upcoming = it => it.date>dstr(new Date()) || (it.date===dstr(new Date()) && toMin(it.time)+((svc(it.service)?.min)||30) > new Date().getHours()*60+new Date().getMinutes());

/* ---------- pages ---------- */
function header(title, back){
  const st=steps(), i=st.indexOf(S.page);
  const pct = i<0?0:Math.round((i+1)/st.length*100);
  return `<div class="bar-h"><div class="in"><button class="back" data-go="${back}" aria-label="بازگشت">→</button><h2>${esc(title)}</h2></div>${i<0?"":`<div class="prog"><i style="width:${pct}%"></i></div>`}</div>`;
}
function footer(label, enabled, id="next"){
  const s=svc(S.svc);
  return `<div class="foot"><div class="in"><div class="tot">${s?esc(s.name)+(S.time?" · "+esc(dayLabel(S.date))+" "+fa(S.time):""):""}<b>${s?money(s.price):""}</b></div><button class="btn" id="${id}" ${enabled?"":"disabled"}>${esc(label)}</button></div></div>`;
}

function pHome(){
  if(needJoin()) return pJoin();
  const nx = items().filter(it=>["approved","moved"].includes(it.st) && upcoming(it)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))[0];
  const pend = items().filter(it=>it.st==="pending" && upcoming(it)).length;
  return `<section class="home">
   <div class="top"><div class="brand"><img src="icons/logo-face.svg" alt="">آرایشگاه آریو</div>
     <div class="clock" aria-live="off"><b id="clk-t"></b><span id="clk-d"></span></div></div>
   <div class="hero">
     <div class="logo"><img class="tools" src="icons/logo-tools.svg" alt=""><img class="ring" src="icons/logo-ring.svg" alt=""><img src="icons/logo-face.svg" alt="لوگوی آریو"><img class="tools" src="icons/logo-banner.svg" alt=""></div>
     <h1>${prof?.name?"سلام، "+esc(prof.name.split(" ")[0]):"خوش آمدید"}</h1>
     ${club()?`<div class="club-badge">★ عضو باشگاه مشتریان آریو</div>`:""}
     <p>نوبتت را در چند ثانیه رزرو کن؛ بقیه‌اش با ما.</p>
     <button class="cta" data-go="svc">رزرو نوبت</button>
     ${nx?`<div class="next">نوبت بعدی شما: <b>${esc(svc(nx.service)?.name||"")}</b><br>${esc(longDate(nx.date))} · ساعت ${fa(nx.time)}</div>`:""}
     ${(()=>{ const r=items().filter(it=>rateable(it)&&(!it.rating||S.rateMsg===it.id)&&(Date.now()-parseD(it.date).getTime())<15*864e5).sort((a,b)=>b.date.localeCompare(a.date))[0];
        return r?`<div class="next rate-home"><b>«${esc(svc(r.service)?.name||"")}» چطور بود؟</b><span class="m">${esc(longDate(r.date))}</span>${rateBox(r,true)}</div>`:""; })()}
     <button class="lnk" data-go="mine">نوبت‌های من${pend?" ("+fa(pend)+" در انتظار تأیید)":""}</button>
     ${prof?`<button class="lnk" data-me="home">حساب من</button>`:""}
   </div>
   <figure class="quote"><blockquote>«${esc(quoteOfDay())}»</blockquote><figcaption>جملهٔ امروز</figcaption></figure>
  </section>`;
}

function pJoin(){
  return `<section class="home"><div class="hero join">
     <div class="logo"><img class="tools" src="icons/logo-tools.svg" alt=""><img class="ring" src="icons/logo-ring.svg" alt=""><img src="icons/logo-face.svg" alt="لوگوی آریو"><img class="tools" src="icons/logo-banner.svg" alt=""></div>
     <h1>به آریو خوش آمدید</h1>
     <p>یک بار ثبت‌نام کنید؛ از این به بعد برای رزرو، نام و شماره لازم نیست.</p>
     <div class="jf">${profForm("ثبت‌نام")}</div></div></section>`;
}
function profForm(label){
  return `<label class="f">نام و نام خانوادگی<input id="f-name" maxlength="80" autocomplete="name" value="${esc(S.name)}"></label>
   <label class="f">شمارهٔ موبایل<input id="f-phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="۰۹۱۲۳۴۵۶۷۸۹" value="${esc(S.phone)}"></label>
   <p class="err" id="f-err" role="alert"></p>
   <button class="btn" id="save-prof">${esc(label)}</button>`;
}
function pMe(){
  if(!prof) return header("حساب من","home")+`<div class="pg"><p class="empty">در حال بارگذاری…</p></div>`;
  return header("حساب من",S.back)+`<div class="pg">
   ${club()?`<div class="club-card"><b>★ عضو باشگاه مشتریان آریو</b><span>${prof.since?"از "+esc(jd(new Date(prof.since),{day:"numeric",month:"long",year:"numeric"}))+" · ":""}پیشنهادها و تخفیف‌های ویژهٔ اعضا برای شما فرستاده می‌شود.</span></div>`
     :`<div class="club-card no"><b>باشگاه مشتریان</b><span>هنوز عضو باشگاه نیستید. برای عضویت و استفاده از تخفیف‌های ویژه، به آرایشگر بگویید.</span></div>`}
   <h3 class="sec">مشخصات شما</h3>
   ${profForm("ذخیره")}
  </div>`;
}

function pSvc(){
  return header("انتخاب خدمت","home")+`<div class="pg">
   <p class="lead">خدمات به ترتیب اولویت رزرو مرتب شده‌اند.</p>
   <div class="svcs">${SERVICES.map(s=>`<button class="svc${s.vip?" v":""}" data-s="${s.id}" aria-pressed="${S.svc===s.id}">
     <span class="n">${fa(s.rank)}</span><b>${esc(s.name)}${s.vip?`<span class="tag">ویژه</span>`:""}</b>
     <small>${esc(s.desc)}</small>
     <span class="p">${money(s.price)}<span>${fa(s.min)} دقیقه</span></span></button>`).join("")}</div>
  </div>`;
}

function pTime(){
  const s=svc(S.svc);
  // never offer times before the booked ones are known
  if(conn!=="ok") return header("انتخاب زمان","svc")+`<div class="pg"><p class="lead">${esc(s.name)} · ${fa(s.min)} دقیقه</p>${conn==="err"?CONN_ERR:`<p class="empty">${conn==="off"?"برای دیدن زمان‌های آزاد وارد حساب Claude شوید.":"در حال دریافت زمان‌های آزاد…"}</p>`}</div>`;
  const days=dayList();
  if(!S.date || !days.includes(S.date)) S.date = days.find(d=>avail(s,d).length) || days[0];
  const sg=suggestions(s), list=avail(s,S.date);
  if(S.time && ![...list,...sg].some(x=>x.date===S.date&&x.t===S.time)) S.time=null;
  const sel=[...list].find(x=>x.t===S.time);
  return header("انتخاب زمان","svc")+`<div class="pg">
   <p class="lead">${esc(s.name)} · ${fa(s.min)} دقیقه</p>
   ${S.full?`<p class="err" role="alert">این زمان دیگر آزاد نیست؛ لطفاً زمان دیگری انتخاب کنید.</p>`:""}
   ${sg.length?`<h3 class="sec">پیشنهاد ما برای شما</h3><div class="sugg">${sg.map(x=>`<button class="sg" data-pick="${x.date}|${x.t}" aria-pressed="${S.date===x.date&&S.time===x.t}"><small>${esc(longDate(x.date))}</small><b>${fa(x.t)}</b></button>`).join("")}</div>`:`<p class="empty">در چهار روز آینده زمان آزادی برای این خدمت نمانده است.</p>`}
   <h3 class="sec">یا روز و ساعت دلخواه را انتخاب کنید</h3>
   <div class="days">${days.map(d=>{const n=avail(s,d).length;return `<button class="day" data-d="${d}" aria-pressed="${S.date===d}" ${A.hoursOn(d)?"":"disabled"}><b>${esc(dayLabel(d))}</b><small>${jd(d,{day:"numeric",month:"short"})}</small><small>${A.hoursOn(d)?(n?fa(n)+" زمان آزاد":"تکمیل"):"تعطیل"}</small></button>`}).join("")}</div>
   <div style="margin-top:12px">${list.length?`<div class="times">${list.map(x=>`<button class="t${x.pre?" pre":""}" data-t="${x.t}" aria-pressed="${S.time===x.t}">${fa(x.t)}</button>`).join("")}</div>`:`<p class="empty">در این روز زمان آزادی نیست.</p>`}</div>
   ${s.vip?`<p class="hint">خدمات ویژه اولویت دارند. زمان‌های خط‌چین فعلاً رزرو شده‌اند و در صورت تأیید آرایشگر، نوبت‌های دیگر جابه‌جا می‌شوند.</p>`:""}
   ${sel&&sel.pre?`<p class="warn">این زمان با جابه‌جایی نوبت مشتری دیگری آزاد می‌شود.</p>`:""}
  </div>`+footer("ادامه", !!S.time);
}

function pAddr(){
  return header("آدرس شما","time")+`<div class="pg">
   <p class="lead">آرایشگر در ${esc(longDate(S.date))}، ساعت ${fa(S.time)} به این آدرس می‌آید.</p>
   <label class="f">آدرس کامل<textarea id="f-addr" maxlength="500" placeholder="شهر، خیابان، کوچه، پلاک">${esc(S.address)}</textarea></label>
   <label class="f">طبقه، واحد یا نشانهٔ کمکی <small>(اختیاری)</small><input id="f-addrnote" maxlength="200" value="${esc(S.addrNote)}"></label>
   <p class="hint">پذیرایی برای خدمت در محل ارائه نمی‌شود.</p>
  </div>`+footer("ادامه", S.address.trim().length>=8);
}

function pDrinks(){
  return header("پذیرایی","time")+`<div class="pg">
   <p class="lead">هنگام انتظار و اصلاح، چه چیزی برایتان آماده کنیم؟ می‌توانید چند مورد انتخاب کنید.</p>
   <div class="chips">${DRINKS.map(d=>`<button class="chip" data-dr="${esc(d)}" aria-pressed="${S.drinks.includes(d)}">${esc(d)}</button>`).join("")}</div>
   <label class="f" style="margin-top:18px">سفارش دیگر <small>(اختیاری)</small><input id="f-dro" maxlength="200" placeholder="مثلاً چای سبز با عسل" value="${esc(S.drinkOther)}"></label>
  </div>`+footer(S.drinks.length||S.drinkOther.trim()?"ادامه":"بدون پذیرایی، ادامه", true);
}

function pInfo(){
  const s=svc(S.svc), prev=steps()[steps().indexOf("info")-1];
  const drinks=[...S.drinks,S.drinkOther.trim()].filter(Boolean).join("، ");
  return header("مشخصات و ثبت","" + prev)+`<div class="pg">
   ${prof?`<div class="who"><span>رزرو به نام <b>${esc(prof.name)}</b><br><span dir="ltr">${esc(fa(prof.phone))}</span></span><button class="lnk2" data-me="info">ویرایش</button></div>`
   :`<label class="f">نام و نام خانوادگی<input id="f-name" maxlength="80" autocomplete="name" value="${esc(S.name)}"></label>
   <label class="f">شمارهٔ موبایل<input id="f-phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="۰۹۱۲۳۴۵۶۷۸۹" value="${esc(S.phone)}"></label>`}
   <label class="f">توضیح برای آرایشگر <small>(اختیاری)</small><textarea id="f-note" maxlength="1000" placeholder="مدل مو، حساسیت پوستی و…">${esc(S.note)}</textarea></label>
   <h3 class="sec">خلاصهٔ نوبت</h3>
   <dl class="sum"><dt>خدمت</dt><dd>${esc(s.name)}</dd><dt>زمان</dt><dd>${esc(longDate(S.date))}، ${timeRange(S.time,s.min)}</dd>
   ${s.home?`<dt>آدرس</dt><dd>${esc(S.address)}${S.addrNote?"، "+esc(S.addrNote):""}</dd>`:`<dt>پذیرایی</dt><dd>${drinks?esc(drinks):"ندارد"}</dd>`}
   <dt>هزینه</dt><dd>${money(s.price)}</dd></dl>
   <p class="hint">پرداخت در محل انجام می‌شود. نوبت شما پس از تأیید آرایشگر قطعی می‌شود.</p>
   <p class="err" id="f-err" role="alert"></p>
  </div>`+footer("ثبت درخواست", conn==="ok"&&mineLoaded, "submit");
}

function pDone(){
  return `<div class="pg done"><div class="ic">✓</div><h2>درخواست شما ثبت شد</h2>
   <p>به محض تأیید آرایشگر، نوبت در بخش «نوبت‌های من» قطعی نمایش داده می‌شود.</p>${pushCard()}
   <button class="btn" data-go="mine">نوبت‌های من</button><button class="lnk" style="color:inherit" data-go="home">بازگشت به صفحهٔ اصلی</button></div>`;
}

function pMine(){
  let body;
  if(conn==="off") body=`<p class="empty">برای دیدن نوبت‌ها وارد حساب Claude شوید.</p>`;
  else if(conn==="err") body=CONN_ERR;
  else if(!mineLoaded) body=`<p class="empty">در حال بارگذاری…</p>`;
  else {
    const all=items().sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
    const ok=all.filter(it=>["approved","moved"].includes(it.st)&&upcoming(it));
    const wait=all.filter(it=>it.st==="pending"&&upcoming(it));
    const past=all.filter(it=>!ok.includes(it)&&!wait.includes(it)).reverse();
    const card=(it,cancel)=>{const s=svc(it.service)||{name:it.service,min:30,price:0};return `<div class="bk${["approved","moved"].includes(it.st)?" ok":""}">
      <div class="h"><b>${esc(s.name)}</b><span class="st ${it.st}">${esc(STATUS[it.st]||it.st)}</span></div>
      <div class="w">${esc(longDate(it.date))} · ${timeRange(it.time,s.min)}</div>
      ${it.st==="moved"?`<div class="m">زمان قبلی: ${esc(longDate(it.origDate))} ساعت ${fa(it.origTime)}</div>`:""}
      <div class="m">${money(Number.isFinite(it.price)?it.price:s.price)}${it.address?" · "+esc(it.address):""}${it.drinks?.length||it.drinkOther?" · پذیرایی: "+esc([...(it.drinks||[]),it.drinkOther].filter(Boolean).join("، ")):""}</div>
      ${it.barberNote?`<div class="bn">پیام آرایشگر: ${esc(it.barberNote)}</div>`:""}
      ${it.st==="done"?rateBox(it):""}
      ${cancel?(canCancel(it)?`<button class="x" data-cx="${esc(it.id)}">${it.st==="pending"?"انصراف از درخواست":"لغو نوبت"}</button>${it.st!=="pending"?`<div class="m">لغو تا ${fa(CANCEL_H)} ساعت پیش از نوبت ممکن است.</div>`:""}`
        :`<div class="m late">کمتر از ${fa(CANCEL_H)} ساعت به نوبت مانده و لغو از برنامه ممکن نیست. برای تغییر با آرایشگاه تماس بگیرید.</div>`):""}</div>`};
    body = pushCard() + (!all.length?`<p class="empty">هنوز نوبتی ثبت نکرده‌اید.</p>`:"")
     + (ok.length?`<h3 class="sec">نوبت‌های قطعی</h3>${ok.map(it=>card(it,true)).join("")}`:"")
     + (wait.length?`<h3 class="sec">در انتظار تأیید آرایشگر</h3>${wait.map(it=>card(it,true)).join("")}`:"")
     + (past.length?`<h3 class="sec">سابقه</h3>${past.slice(0,10).map(it=>card(it,false)).join("")}`:"");
  }
  return header("نوبت‌های من","home")+`<div class="pg">${body}<button class="btn" data-go="svc" style="margin-top:14px">رزرو نوبت جدید</button></div>`;
}

const PAGES={home:pHome,me:pMe,svc:pSvc,time:pTime,addr:pAddr,drinks:pDrinks,info:pInfo,done:pDone,mine:pMine};
function render(){
  if(!PAGES[S.page]||((["time","addr","drinks","info"].includes(S.page))&&!svc(S.svc))) S.page="home";
  app.innerHTML=PAGES[S.page]();
  if(S.page==="home") tick();
}
function go(p){ S.page=p; render(); scrollTo(0,0); }

/* ---------- clock ---------- */
function tick(){
  const t=$("clk-t"), d=$("clk-d"); if(!t) return;
  const n=new Date();
  t.textContent=fa(A.pad(n.getHours())+":"+A.pad(n.getMinutes()));
  d.textContent=jd(n,{weekday:"long",day:"numeric",month:"long",year:"numeric"});
}
setInterval(tick,10000);

/* ---------- actions ---------- */
function next(){
  const st=steps(), i=st.indexOf(S.page);
  go(st[i+1]||"info");
}
async function submit(){
  if(sending) return;
  const err=$("f-err");
  const name=(prof?prof.name:S.name).trim(), phone=prof?prof.phone:en(S.phone).replace(/[\s-]/g,"");
  if(name.length<2){err.textContent="نام خود را وارد کنید.";$("f-name")?.focus();return}
  if(!MOBILE.test(phone)){err.textContent="شمارهٔ موبایل معتبر نیست (مثلاً ۰۹۱۲۳۴۵۶۷۸۹).";$("f-phone")?.focus();return}
  const s=svc(S.svc);
  if(!S.time || !avail(s,S.date).some(x=>x.t===S.time)){ S.time=null; S.full=true; go("time"); return; }
  const keys=slotKeys(S.date,S.time,s.min);
  const b=$("submit"); b.disabled=true; b.textContent="در حال ثبت…"; err.textContent="";
  const id=Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  const it={id,service:s.id,rank:s.rank,date:S.date,time:S.time,origDate:S.date,origTime:S.time,slots:keys,status:"pending",created:Date.now(),
    note:S.note.trim(), address:s.home?S.address.trim():"", addrNote:s.home?S.addrNote.trim():"",
    drinks:s.home?[]:S.drinks, drinkOther:s.home?"":S.drinkOther.trim(), price:s.price};
  sending=true;
  try{
    if(API) await API.book(it,name,phone);
    else {
    for(const k of keys) await db.doc("taken/"+k+"_"+id).set({slot:k,date:S.date,rank:s.rank,bid:id,uid});
    await db.doc("bookings/"+uid).set({name,phone,items:[...(mine?.items||[]),it],updated:Date.now()});
    if(!prof && profOk) await saveTest(name,phone).catch(()=>{}); // the first booking also signs them up
    }
    const keep={name:S.name,phone:S.phone}; S={...blank(),...keep,page:"done"}; render(); scrollTo(0,0);
  }catch(e){
    if(!API) for(const k of keys){try{await db.doc("taken/"+k+"_"+id).delete()}catch(_){}}
    if(["slot_taken","closed"].includes(e?.message)){ S.time=null; S.full=true; go("time"); return; }
    const er=$("f-err"), bt=$("submit"); // the page may have been redrawn meanwhile
    if(er) er.textContent=e?.message==="too_many"?"شما ۵ نوبت فعال دارید. برای رزرو جدید، یکی را لغو کنید.":"ثبت انجام نشد. دوباره تلاش کنید.";
    if(bt){ bt.disabled=false; bt.textContent="ثبت درخواست"; }
  }finally{ sending=false; }
}
// test mode: the profile is customers/<this device>. A row the barber made with the same number becomes this one.
async function saveTest(name,phone){
  const other=people.find(x=>x.id!==uid && x.phone===phone);
  const on=!!(prof?.club||other?.club), since=on?Math.min(...[prof?.since,other?.since].filter(Boolean),Date.now()):null;
  await db.doc("customers/"+uid).set({name,phone,club:on,since,uid,created:prof?.created||other?.created||Date.now()});
  if(other) await db.doc("customers/"+other.id).delete();
}
async function saveProfile(){
  if(sending) return;
  const err=$("f-err"), name=S.name.trim(), raw=en(S.phone).replace(/[\s-]/g,"");
  if(name.length<2){err.textContent="نام خود را وارد کنید.";$("f-name").focus();return}
  if(!MOBILE.test(raw)){err.textContent="شمارهٔ موبایل معتبر نیست (مثلاً ۰۹۱۲۳۴۵۶۷۸۹).";$("f-phone").focus();return}
  const b=$("save-prof"), label=b.textContent; b.disabled=true; b.textContent="در حال ذخیره…"; err.textContent="";
  sending=true;
  try{
    if(API) await API.profile(name,mobile(raw)); else await saveTest(name,mobile(raw));
    const back=S.page==="me"?S.back:"home"; S.name=""; S.phone=""; sending=false; go(back);
  }catch(e){
    const er=$("f-err"), bt=$("save-prof");
    if(er) er.textContent="ذخیره نشد. اینترنت را بررسی کنید و دوباره تلاش کنید.";
    if(bt){ bt.disabled=false; bt.textContent=label; }
  }finally{ sending=false; }
}
const TOO_LATE = "کمتر از ۲ ساعت به نوبت مانده و لغو از برنامه ممکن نیست. برای تغییر با آرایشگاه تماس بگیرید.";
async function cancel(id){
  const cur=items().find(x=>x.id===id);
  if(cur && !canCancel(cur)){ render(); alertLine(TOO_LATE); return; }
  if(API){ try{ await API.cancel(id); }catch(e){ render(); alertLine(e?.message==="too_late"?TOO_LATE:"لغو انجام نشد. دوباره تلاش کنید."); } return; }
  const list=(mine?.items||[]).map(it=>it.id===id?{...it,status:"cancelled",cancelledAt:Date.now()}:it);
  const it=items().find(x=>x.id===id);
  try{
    await db.doc("bookings/"+uid).set({...mine,items:list,updated:Date.now()});
    const ks=new Set([...(it?.slots||[]), ...(it?slotKeys(it.date,it.time,svc(it.service)?.min||30):[])]);
    for(const k of ks) { try{await db.doc("taken/"+k+"_"+id).delete()}catch(_){} }
  }catch(e){ alertLine("لغو انجام نشد. دوباره تلاش کنید."); }
}
async function rate(id,stars,note){
  const it=items().find(x=>x.id===id); if(!it||!rateable(it)) return;
  const first=!it.rating;
  try{
    if(API) await API.rate(id,stars,note??it.ratingNote??"");
    else { const list=(mine?.items||[]).map(x=>x.id===id?{...x,rating:stars,ratingNote:note??x.ratingNote??"",ratedAt:Date.now()}:x);
      await db.doc("bookings/"+uid).set({...mine,items:list,updated:Date.now()}); }
    S.rateMsg=id; if(first) S.noteFor=id; if(note!==undefined){ S.noteFor=null; S.rnote=""; }
    render();
  }catch(e){ render(); alertLine("امتیاز ثبت نشد. اینترنت را بررسی کنید و دوباره تلاش کنید."); }
}
const PUSH=window.ARIO_PUSH;
async function readPush(){ if(!PUSH) return; try{ push=await PUSH.state(); }catch(e){ push=""; } refresh(); }
async function doPush(act){
  try{ await PUSH[act](); }
  catch(e){ if(e?.message==="blocked") push="blocked"; else alertLine("اعلان روشن نشد. دوباره تلاش کنید."); }
  await readPush();
}
function alertLine(t){ const p=document.querySelector(".pg"); if(p){const e=document.createElement("p");e.className="err";e.textContent=t;p.prepend(e)} }

document.addEventListener("click",e=>{
  const b=e.target.closest("button"); if(!b) return;
  const d=b.dataset;
  if(d.go){ if(d.go==="svc"&&S.page!=="time"){S.time=null} go(d.go); }
  else if(d.me){ S.back=d.me; S.name=prof?.name||""; S.phone=prof?fa(prof.phone):""; go("me"); }
  else if(d.s){ if(S.svc!==d.s){S.svc=d.s;S.time=null;S.date=null;S.full=false} go("time"); }
  else if(d.pick){ const [dt,t]=d.pick.split("|"); S.date=dt; S.time=t; S.full=false; render(); }
  else if(d.d){ S.date=d.d; S.time=null; render(); }
  else if(d.t){ S.time=d.t; S.full=false; render(); }
  else if(d.dr){ S.drinks=S.drinks.includes(d.dr)?S.drinks.filter(x=>x!==d.dr):[...S.drinks,d.dr]; render(); }
  else if(d.rate){ const [id,n]=d.rate.split("|"); rate(id,+n); }
  else if(d.rnote){ rate(d.rnote,(items().find(x=>x.id===d.rnote)||{}).rating,(S.rnote||"").trim()); }
  else if(d.push) doPush(d.push);
  else if(d.cx){ if(b.classList.contains("arm")) cancel(d.cx); else { b.classList.add("arm"); b.textContent="برای لغو دوباره بزنید"; } }
  else if(d.retry) location.reload();
  else if(b.id==="next") next();
  else if(b.id==="submit") submit();
  else if(b.id==="save-prof") saveProfile();
});
document.addEventListener("input",e=>{
  if(e.target.id==="f-rnote"){ S.rnote=e.target.value; return; }
  const m={"f-addr":"address","f-addrnote":"addrNote","f-dro":"drinkOther","f-name":"name","f-phone":"phone","f-note":"note"}[e.target.id];
  if(!m) return; S[m]=e.target.value;
  if(m==="address"){ const n=$("next"); if(n) n.disabled=S.address.trim().length<8; }
  if(m==="drinkOther"){ const n=$("next"); if(n) n.textContent=S.drinks.length||S.drinkOther.trim()?"ادامه":"بدون پذیرایی، ادامه"; }
});
addEventListener("claude:export",e=>e.detail.setRows("#app",items().map(it=>({خدمت:svc(it.service)?.name||it.service,تاریخ:longDate(it.date),ساعت:fa(it.time),وضعیت:STATUS[it.st]||it.st}))));

/* ---------- data ---------- */
function watchDecisions(){
  for(const it of (mine?.items||[])){
    if(decSubs.has(it.id)) continue;
    decSubs.set(it.id, db.doc("decisions/"+it.id).onSnapshot(snap=>{
      if(snap.exists) decs.set(it.id,{...snap.data()}); else decs.delete(it.id);
      const d=decs.get(it.id);
      if(!API && d && d.status==="rejected" && !cleaned.has(it.id)){ cleaned.add(it.id); for(const k of (it.slots||[])) db.doc("taken/"+k+"_"+it.id).delete().catch(()=>{}); }
      refresh();
    },()=>{}));
  }
}
function refresh(){ if(["home","mine","svc","time","info","me","done"].includes(S.page)){ const y=scrollY; const f=document.activeElement?.id; if(f==="f-rnote") return; if(["home","me"].includes(S.page)&&/^f-/.test(f||"")) return; if(S.page==="info"&&f) { const b=$("submit"); if(b) b.disabled=!(conn==="ok"&&mineLoaded); return; } render(); scrollTo(0,y); } }

async function connect(){
  const fail=()=>{ conn="err"; refresh(); };
  // "ok" only once both booked and closed times have arrived
  const need=new Set(["taken","blocks"]), got=n=>{ need.delete(n); if(!need.size&&conn!=="err") conn="ok"; refresh(); };
  try{
    const C=window.claude;
    const [d,u]=await Promise.all([C?.use?C.use("db"):null, C?.use?C.use("user"):null]);
    if(!d||!u){ conn="off"; refresh(); return; }
    db=d; uid=await u.id();
    db.collection("taken").onSnapshot(snap=>{
      const m=new Map(); for(const x of snap.docs){ const v=x.data(); if(!v.slot) continue; (m.get(v.slot)||m.set(v.slot,[]).get(v.slot)).push(v); }
      claims=m; got("taken");
    },fail);
    db.collection("hours").onSnapshot(snap=>{ const m={}; for(const x of snap.docs){ const v=x.data(); m[x.id]=v.open==null?null:[v.open/60,v.close/60]; } A.setDayHours(m); refresh(); },()=>{});
    db.collection("prices").onSnapshot(snap=>{ const m={}; for(const x of snap.docs) m[x.id]=Number(x.data().price); A.setPrices(m); refresh(); },()=>{});
    db.collection("blocks").onSnapshot(snap=>{ blocks=new Set(snap.docs.map(x=>x.data().slot||x.id)); got("blocks"); },fail);
    need.add("customers");
    db.doc("meta/customers").onSnapshot(snap=>{ profOk=!snap.exists||!!snap.data()?.ok; refresh(); },()=>{});
    db.collection("customers").onSnapshot(snap=>{
      people=snap.docs.map(x=>({id:x.id,...x.data()}));
      const p=people.find(x=>x.id===uid);
      prof=p&&typeof p.name==="string"&&typeof p.phone==="string"?p:null;
      got("customers");
    },()=>{ profOk=false; prof=null; got("customers"); });
    db.doc("bookings/"+uid).onSnapshot(snap=>{
      mine=snap.exists?{...snap.data()}:null; mineLoaded=true;
      if(mine&&!S.name&&!S.phone){ S.name=mine.name||""; S.phone=mine.phone?fa(mine.phone):""; }
      watchDecisions(); refresh();
    },fail);
    refresh();
  }catch(e){ conn="err"; refresh(); }
}

function start(data){
  if(data && data.S) S={...blank(),...data.S};
  if(new URLSearchParams(location.search).get("go")==="mine"){ S.page="mine"; history.replaceState(null,"",location.pathname); } // opened from a notification
  render(); connect(); readPush();
}
navigator.serviceWorker?.addEventListener("message",e=>{ if(e.data==="ario-mine"){ go("mine"); } });
document.addEventListener("visibilitychange",()=>{ if(!document.hidden) readPush(); });
window.claude?.hot?.snapshot?.(()=>({S}));
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data??{});
}};
