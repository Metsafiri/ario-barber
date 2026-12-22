// Shared settings for the customer app and the barber panel.
// Durations, and the starting prices (toman) and usual hours. The barber changes prices and each day's hours in the panel.
// Shared mode: a new service, or a changed min or vip, must also go in supabase.sql (see README.md).
window.ARIO = (() => {
  const SERVICES = [
    {id:"vip",    name:"VIP",               desc:"سرویس کامل اختصاصی با بیشترین اولویت",       min:120, price:2500000, vip:true},
    {id:"groom",  name:"داماد",             desc:"گریم و اصلاح کامل داماد برای روز ویژه",      min:180, price:4500000, vip:true},
    {id:"home",   name:"اصلاح در محل",      desc:"آرایشگر به آدرس شما می‌آید",                  min:120, price:1800000, home:true},
    {id:"full",   name:"اصلاح کامل",        desc:"کوتاهی مو، ریش، ابرو و شستشو",               min:90,  price:900000},
    {id:"facial", name:"فیشیال و پاکسازی",  desc:"پاکسازی عمقی و ماسک صورت",                   min:60,  price:750000},
    {id:"hair",   name:"اصلاح سر و صورت",   desc:"کوتاهی مو و مرتب کردن ریش",                  min:60,  price:500000},
    {id:"style",  name:"حالت و شستشو",      desc:"شستشو، سشوار و حالت‌دهی",                    min:30,  price:250000},
    {id:"kids",   name:"اصلاح کودک",        desc:"کوتاهی مو برای کودکان زیر ۱۲ سال",           min:30,  price:300000}
  ].map((s,i)=>({...s,rank:i+1}));

  // Usual hours, for days the barber has not set. JS day number -> [open hour, close hour]. 6 = شنبه ... 5 = جمعه
  const HOURS = {6:[10,21],0:[10,21],1:[10,21],2:[10,21],3:[10,21],4:[10,21],5:[10,14]};
  // The barber's hours for particular days: date -> [open hour, close hour] (halves allowed, up to 24), or null for closed.
  let DAY = {};
  const hoursOn = date => Object.hasOwn(DAY, date) ? DAY[date] : (HOURS[new Date(date+"T00:00").getDay()] || null);
  const daySet = date => Object.hasOwn(DAY, date);
  const setDayHours = m => { DAY = m || {}; };
  // The barber's prices: id -> toman. Unknown ids are ignored.
  const BASE = {}; // the starting prices, for "back to the starting price"
  const setPrices = m => { for (const s of SERVICES) { if (!(s.id in BASE)) BASE[s.id] = s.price; const p = m?.[s.id]; s.price = Number.isFinite(p) && p >= 0 ? p : BASE[s.id]; } };
  const STEP = 30, DAYS = 4, LEAD = 30;

  const DRINKS = ["چای","قهوه ترک","اسپرسو","لاته","کاپوچینو","شیک شکلات","شیک وانیل","آب‌میوه طبیعی","دمنوش","آب معدنی"];

  const pad = n => String(n).padStart(2,"0");
  const dstr = d => d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
  const parseD = s => { const [y,m,d] = s.split("-").map(Number); return new Date(y,m-1,d); };
  const toMin = t => { const [h,m] = t.split(":").map(Number); return h*60+m; };
  const toT = m => pad(Math.floor(m/60))+":"+pad(m%60);
  const key = (date,t) => date+"_"+t.replace(":","");
  const slotKeys = (date,t,min) => { const a=[]; for(let m=toMin(t); m<toMin(t)+min; m+=STEP) a.push(key(date,toT(m))); return a; };
  const svc = id => SERVICES.find(s=>s.id===id);
  const FA = "۰۱۲۳۴۵۶۷۸۹";
  const fa = x => String(x).replace(/\d/g, d=>FA[d]);
  const en = x => String(x).replace(/[۰-۹]/g, d=>FA.indexOf(d)).replace(/[٠-٩]/g, d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const money = n => fa(Number(n).toLocaleString("en-US")).replace(/,/g,"٬")+" تومان";
  const jd = (s,o) => new Intl.DateTimeFormat("fa-IR-u-ca-persian",o).format(typeof s==="string"?parseD(s):s);
  const dayLabel = s => { const t=dstr(new Date()); const diff=Math.round((parseD(s)-parseD(t))/864e5); return diff===0?"امروز":diff===1?"فردا":diff===2?"پس‌فردا":jd(s,{weekday:"long"}); };
  const esc = s => String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const STATUS = {pending:"در انتظار تأیید", approved:"تأیید شد", moved:"زمان تغییر کرد", rejected:"رد شد", cancelled:"لغو شد", done:"انجام شد"};

  // Stored bookings can be edited by others in shared mode, so check them before showing them.
  const okDate = d => typeof d==="string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const okTime = t => typeof t==="string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const okStatus = s => typeof s==="string" && Object.hasOwn(STATUS,s);
  const okItem = it => !!it && okDate(it.date) && okTime(it.time) && (it.drinks==null || Array.isArray(it.drinks));

  return {SERVICES,HOURS,hoursOn,daySet,setDayHours,setPrices,STEP,DAYS,LEAD,DRINKS,STATUS,pad,dstr,parseD,toMin,toT,key,slotKeys,svc,fa,en,money,jd,dayLabel,esc,okDate,okTime,okStatus,okItem};
})();
