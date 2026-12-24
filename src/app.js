// avg, med, majority, consensus and dayCounts live in calc.js (pure functions, tested in tests/calc.test.js)
const r1=v=>Math.round(v*10)/10;
const q2=v=>Math.round(+v*100)/100; // coordinates leave the device rounded to 2 decimals (about 1 km)
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function store(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function load(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}}

// ===== שפה ויחידות (לפי האדם, לא לפי המקום) =====
function navLangs(){const a=(navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language||'en']);return a.map(x=>String(x))}
function detectLang(){for(const l of navLangs()){let p=l.toLowerCase().split(/[-_]/)[0];if(p==='iw')p='he';if(L.includes(p))return p}return 'en'}
// אזור "אמריקאי" נקבע רק אם גם הגדרת האזור וגם אזור הזמן מתאימים (הרבה מחשבים בישראל מוגדרים en-US).
// התוצאה נשמרת בפעם הראשונה, כך שמי שטס לחו"ל ממשיך לקבל את אותן יחידות.
function detectImperial(){
  const saved=load('mm_units_det');if(saved==='imperial'||saved==='metric')return saved==='imperial';
  const IMP=['US','LR','MM','PR','GU','VI','AS','MP','UM','BS','BZ','KY','PW','FM','MH'];
  let region='';
  for(const l of navLangs()){const m=l.match(/[-_]([A-Za-z]{2})\b/);if(m){region=m[1].toUpperCase();break}}
  if(!region){try{region=new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).maximize().region||''}catch(e){}}
  let tz='';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(e){}
  const tzOk=!tz||/^(America|Pacific|US)\//.test(tz)||tz==='Africa/Monrovia'||tz==='Asia/Yangon'||tz==='Asia/Rangoon';
  const imp=IMP.includes(region)&&tzOk;
  store('mm_units_det',imp?'imperial':'metric');
  return imp;
}
let LANG='en',LI=1,LOC='en';
const U={imp:false};
function applyPrefs(){
  const pl=load('mm_lang')||'auto',pu=load('mm_units')||'auto';
  LANG=pl==='auto'?detectLang():pl;LI=L.indexOf(LANG);if(LI<0){LANG='en';LI=1}
  LOC={zh:'zh-CN',he:'he-IL',ar:'ar',ru:'ru-RU',ja:'ja-JP',fr:'fr-FR',de:'de-DE',es:'es-ES',it:'it-IT',pt:'pt-PT',nl:'nl-NL',pl:'pl-PL',uk:'uk-UA'}[LANG]||'en';
  U.imp=pu==='auto'?detectImperial():pu==='imperial';
  document.documentElement.lang=LANG;document.documentElement.dir=RTL[LANG]?'rtl':'ltr';
  document.title=t('appName')+' | '+t('tagline');
}
function t(k,p){const a=S[k];let s=a?(a[LI]??a[1]):k;if(p)for(const x in p)s=s.split('{'+x+'}').join(p[x]);return s}
const cap=s=>s?s.charAt(0).toUpperCase()+s.slice(1):s;

// המרות תצוגה (כל החישובים נעשים במטרי)
const cT=c=>U.imp?c*9/5+32:c;
const neg=s=>s[0]==='-'?'\u2066'+s+'\u2069':s; // keeps the minus on the left of the number inside Hebrew and Arabic lines
const fT=c=>c==null?'·':neg((Math.round(cT(c))||0)+'°');
const fT1=c=>c==null?'·':neg((r1(cT(c))||0)+'°');
const fDiff=d=>r1(U.imp?d*9/5:d)+'°';
const wU=()=>U.imp?'mph':t('kmh');
const cW=k=>U.imp?k*0.621371:k;
const fW=k=>Math.round(cW(k))+' '+wU();
const rU=()=>U.imp?'in':t('mm');
const cR=m=>U.imp?m/25.4:m;
const nR=m=>U.imp?Math.round(m/25.4*100)/100:r1(m);
const fR=m=>nR(m)+' '+rU();
const fSea=m=>U.imp?r1(m*3.28084)+' ft':r1(m)+' '+t('mU'); // wave height
const fDist=k=>U.imp?r1(k*0.621371)+' mi':r1(k)+' '+t('km');
const tUnit=()=>U.imp?'°F':'°C';
function fmtH(iso){const h=+iso.slice(11,13),m=iso.slice(14,16);if(!U.imp)return iso.slice(11,16);return (h%12||12)+(m!=='00'?':'+m:'')+(h<12?' AM':' PM')}
function wd(dateStr,style){try{return new Intl.DateTimeFormat(LOC,{weekday:style,timeZone:'UTC'}).format(new Date(dateStr+'T12:00:00Z'))}catch(e){return dateStr}}
function dayRef(dateStr,i){return i===0?t('today'):i===1?t('tomorrow'):t('onDay',{d:wd(dateStr,'long')})}
function dayLabel(dateStr,i){return cap(i===0?t('today'):i===1?t('tomorrow'):wd(dateStr,'long'))}
function dayShort(dateStr,i){return cap(i===0?t('today'):i===1?t('tomorrow'):wd(dateStr,'short'))}
function dmy(s){const [y,m,d]=s.split('-');return U.imp?`${+m}/${+d}`:`${+d}.${+m}`}

// ===== מודלים =====
const MODELS=[
  {id:'ecmwf_ifs025',name:'ECMWF',org:'ECMWF · EU',flag:'🇪🇺',color:'#4f9cf9'},
  {id:'gfs_seamless',name:'GFS',org:'NOAA · USA',flag:'🇺🇸',color:'#f59e0b'},
  {id:'icon_seamless',name:'ICON',org:'DWD · Germany',flag:'🇩🇪',color:'#22c55e'},
  {id:'ukmo_seamless',name:'UKMO',org:'Met Office · UK',flag:'🇬🇧',color:'#ec4899'},
  {id:'meteofrance_seamless',name:'Météo-France',short:'Météo-Fr',org:'Météo-France · France',flag:'🇫🇷',color:'#a78bfa'}
];
const WCK={0:['☀️','clear'],1:['🌤️','mostlyClear'],2:['⛅','partly'],3:['☁️','cloudy'],45:['🌫️','fog'],48:['🌫️','fog'],
51:['🌦️','drizzle'],53:['🌦️','drizzle'],55:['🌦️','drizzle'],56:['🌧️','freezing'],57:['🌧️','freezing'],
61:['🌧️','lightRain'],63:['🌧️','rain'],65:['🌧️','heavyRain'],66:['🌧️','freezing'],67:['🌧️','freezing'],
71:['🌨️','snow'],73:['🌨️','snow'],75:['❄️','snow'],77:['🌨️','snow'],80:['🌦️','showers'],81:['🌧️','showers'],82:['⛈️','heavyRain'],
85:['🌨️','snow'],86:['🌨️','snow'],95:['⛈️','thunder'],96:['⛈️','hail'],99:['⛈️','hail']};
const wc=c=>{const w=WCK[c]||['🌡️','unknown'];return [w[0],t('c_'+w[1])]};
// Night: between sunset and sunrise of that date (from the daily data), else 18:00 to 06:00. Clear and partly cloudy codes get a moon.
function isNight(P,tm){const D=P.D||{},d=tm.slice(0,10),k=(D.time||[]).indexOf(d);
  if(k>=0)for(const m of MODELS){const a=pick(D,'sunrise',m.id),b=pick(D,'sunset',m.id);if(a&&a[k]&&b&&b[k])return tm<a[k]||tm>=b[k]}
  const h=+tm.slice(11,13);return h<6||h>=18}
const NIGHT_IC={0:'🌙',1:'🌙',2:'☁️'};
const wcAt=(c,P,tm)=>{const w=wc(c);if(tm&&NIGHT_IC[c]&&isNight(P,tm))w[0]=NIGHT_IC[c];return w};

let state={place:null,data:null,tab:'temp',obs:null,cached:false};

async function fetchForecast(p){
  const ids=MODELS.map(m=>m.id).join(',');
  const u=`https://api.open-meteo.com/v1/forecast?latitude=${q2(p.lat)}&longitude=${q2(p.lon)}`+
   `&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,uv_index,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,cape,shortwave_radiation,dew_point_2m,snowfall,pressure_msl,cloud_cover`+
   `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_gusts_10m_max,weather_code,sunrise,sunset`+
   `&models=${ids}&timezone=auto&forecast_days=7&past_days=1`;
  // A weak connection must not leave the spinner forever: after 15 seconds the saved forecast is used instead.
  const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000);
  try{
    const r=await fetch(u,{signal:ac.signal});
    if(!r.ok)throw new Error('HTTP '+r.status);
    return splitYday(await r.json());
  }finally{clearTimeout(tm)}
}

// מדידה מתחנה (דרך api.php בהוסטינגר).
const OBS_API='https://maromcyber.com/weather/api.php'; // אם הקובץ לא קיים, האפליקציה ממשיכה בלי מדידות.
async function fetchObs(p){
  if(!/^https?:/.test(location.protocol))return null;
  try{
    const ac=new AbortController();const tm=setTimeout(()=>ac.abort(),7000);
    const r=await fetch(`${OBS_API}?lat=${q2(p.lat)}&lon=${q2(p.lon)}`,{signal:ac.signal});clearTimeout(tm);
    if(!r.ok)return null;const j=await r.json();
    if(!j||!j.ok)return null;
    // Candidates (new server) or the single nearest station (older server). Each one gets its age in minutes.
    const now=Date.now()/1000;
    const cands=(Array.isArray(j.cands)?j.cands:[j]).filter(c=>c&&typeof c.temp_c==='number').map(c=>({...c,age:Math.max(0,Math.round((now-c.time)/60)),_age:Math.round((now-c.time)/60)}))
      .filter(c=>c.dist_km<=25&&c._age<=120&&c._age>=-10);
    if(!cands.length)return null;
    return {cands,user_coast_km:typeof j.user_coast_km==='number'?j.user_coast_km:null};
  }catch(e){return null}
}

// past_days=1 (stage 2): yesterday's 24 hours are kept aside as d.yday and removed, so index 0 is still today 00:00
// everywhere else. A response without the extra day (older cache, test fixtures) passes through unchanged.
function splitYday(d){
  const H=d&&d.hourly,D=d&&d.daily;if(!H||!D||!D.time||D.time.length<8)return d;
  const y={};for(const k in H)if(k.startsWith('temperature_2m_'))y[k]=H[k].slice(0,24);
  for(const k in H)H[k]=H[k].slice(24);for(const k in D)D[k]=D[k].slice(1);
  d.yday=y;return d;
}
function pick(obj,key,id){return obj[`${key}_${id}`]||null}

function process(d,ids){
  const H=d.hourly,D=d.daily;
  const models=MODELS.filter(m=>(!ids||ids.includes(m.id))&&(()=>{const a=pick(H,'temperature_2m',m.id);return a&&a.some(v=>v!==null)})());
  const nowLocal=new Date(Date.now()+d.utc_offset_seconds*1000).toISOString().slice(0,13);
  let ni=H.time.findIndex(x=>x.slice(0,13)===nowLocal); if(ni<0)ni=0;
  // Today counts only the hours still ahead (rain that already fell tonight is not "expected today").
  const rest=(m,key,i,f)=>{const a=pick(H,key,m.id);if(!a)return undefined;const s=a.slice(i===0?ni:i*24,i*24+24).filter(v=>v!=null);return s.length?f(s):undefined};
  const sum=s=>s.reduce((a,b)=>a+b,0),mx=s=>Math.max(...s);
  // Typical sky of the day for quiet cells in the storm grid: median hourly code in daylight (07:00-18:00, today from now).
  // On a day with under 0.5 mm, brief drizzle codes count as cloudy so a dry day does not show a rain icon.
  const skyCode=(m,i,rain)=>{const a=pick(H,'weather_code',m.id);if(!a)return null;
    let from=i*24+7,to=i*24+19;if(i===0){from=Math.max(from,ni);if(from>=to){from=ni;to=24}}
    const s=a.slice(from,to).filter(v=>v!=null).map(c=>c>=51&&(rain??0)<0.5?3:c).sort((p,q)=>p-q);
    return s.length?s[Math.floor((s.length-1)/2)]:null};
  const days=D.time.map((tm,i)=>{
    const per=models.map(m=>{
      const x={m,
      max:pick(D,'temperature_2m_max',m.id)?.[i],min:pick(D,'temperature_2m_min',m.id)?.[i],
      rain:pick(D,'precipitation_sum',m.id)?.[i],gust:pick(D,'wind_gusts_10m_max',m.id)?.[i],
      code:pick(D,'weather_code',m.id)?.[i],
      cape:rest(m,'cape',i,mx)??null};
      if(i===0&&ni>0&&x.max!=null){
        const r=rest(m,'precipitation',0,sum),g=rest(m,'wind_gusts_10m',0,mx),c=rest(m,'weather_code',0,mx);
        if(r!==undefined)x.rain=Math.round(r*10)/10;if(g!==undefined)x.gust=g;if(c!==undefined)x.code=c;
      }
      x.sky=skyCode(m,i,x.rain);
      return x}).filter(x=>x.max!=null);
    const n=per.length;
    const maxs=per.map(x=>x.max),mins=per.map(x=>x.min);
    const dc=dayCounts(per);
    const codes=per.map(x=>x.code).filter(c=>c!=null).sort((a,b)=>a-b);
    return {idx:i,date:tm,per,n,max:n?avg(maxs):null,min:n?avg(mins):null,...dc,
      spread:n?Math.max(...maxs)-Math.min(...maxs):0,
      code:codes.length?codes[Math.floor(codes.length/2)]:0};
  });
  return {models,ni,days,H,D};
}

function conf(d){
  if(!d.n)return 0;
  const p=d.nRain?d.rainN/d.nRain:0;
  let c=100-Math.min(40,d.spread*7)-(1-Math.abs(2*p-1))*35-(d.idx||0)*3;
  if(d.n<3)c-=10;
  return Math.max(30,Math.min(97,Math.round(c)));
}
function agree(day){const c=conf(day);return [c>=80?'hi':c>=60?'md':'lo',t(c>=80?'confHi':c>=60?'confMd':'confLo')]}

function hourStats(P,i,key,thr){
  const v=P.models.map(m=>(pick(P.H,key,m.id)||[])[i]).filter(x=>x!=null);
  return {n:v.length,k:v.filter(x=>x>=thr).length,mean:v.length?avg(v):null};
}
function dph(P,i){return dayRef(P.H.time[i].slice(0,10),Math.floor(i/24))}

function rainLine(P){
  const T=P.H.time,end=Math.min(P.ni+72,T.length);
  const rs=i=>hourStats(P,i,'precipitation',0.2);
  let st=-1;
  for(let i=P.ni;i<end;i++){if(majority(rs(i))){st=i;break}}
  if(st<0){
    for(let i=P.ni;i<end;i++){const s=rs(i);if(s.k>=1)return ['🌦️',t('mostNo'),t('onlyK',{k:s.k,n:s.n,d:dph(P,i),t:fmtH(T[i])})]}
    return ['☀️',t('noRain3'),t('noneModel')];
  }
  let en=st,gap=0,kmax=0,nn=0;
  for(let i=st;i<T.length;i++){const s=rs(i);
    if(majority(s)){en=i;gap=0;if(s.k>kmax){kmax=s.k;nn=s.n}}else if(++gap>2)break}
  let sum=0;for(let i=st;i<=en;i++)sum+=rs(i).mean||0;
  const e=T[en+1];
  const same=e&&Math.floor((en+1)/24)===Math.floor(st/24);
  // Rain that runs into another day: "tomorrow from 03:00 until Thursday 07:00", not "between 03:00 and 07:00 (Thursday)"
  const d2=!e?'':Math.floor((en+1)/24)===1?t('tomorrow'):wd(T[en+1].slice(0,10),'long');
  const endTxt=!e?t('endRange'):same?fmtH(e):t('untilDay',{d:d2,t:fmtH(e)});
  const title=st===P.ni?t('rainNow',{e:endTxt}):!e||!same?t('rainSpan',{d:dph(P,st),a:fmtH(T[st]),b:endTxt}):t('rainAt',{d:dph(P,st),a:fmtH(T[st]),b:endTxt});
  return ['🌧️',title,t('rainMeta',{k:kmax,n:nn,s:fR(sum)})];
}

// When a saved forecast was fetched, e.g. " (22.12, 18:40)". Empty for copies saved before 2.6.0.
function savedAt(at){
  if(!at)return '';
  try{return ' <bdi>('+esc(new Intl.DateTimeFormat(LOC,{day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(at)))+')</bdi>'}catch(e){return ''}
}
function render(){
  const {data,place,obs}=state;
  let P=process(data,activeIds());
  const PA=process(data);
  if(!P.models.length)P=PA;
  const {models,ni,days,H}=P;
  const one=models.length===1,skillTop=state.skill&&state.skill.list[0].id;
  sky(P);
  if(!models.length){$('#app').innerHTML=`<div class="err">${t('noData')}</div>`;return}
  const nowPer=models.map(m=>({m,t:pick(H,'temperature_2m',m.id)[ni],c:pick(H,'weather_code',m.id)?.[ni],w:pick(H,'wind_speed_10m',m.id)?.[ni]})).filter(x=>x.t!=null);
  if(!nowPer.length){$('#app').innerHTML=`<div class="err">${t('noData')}</div>`;return} // no model has a value for this hour
  const cs=consensus(nowPer.map(x=>x.t)); // outliers are filtered only while at least 2 models remain; otherwise median of all + a disagreement note
  nowPer.forEach((x,i)=>x.out=cs.out[i]);
  const nowIn=nowPer.filter(x=>!x.out),outs=nowPer.filter(x=>x.out);
  const nowT=cs.med,nowMin=cs.min,nowMax=cs.max;
  const fl=nowIn.map(x=>pick(H,'apparent_temperature',x.m.id)?.[ni]).filter(v=>v!=null).sort((a,b)=>a-b);
  const feelsRaw=fl.length?fl[Math.floor(fl.length/2)]:null;
  const nowCodes=nowPer.map(x=>x.c??0).sort((a,b)=>a-b);
  const nowCode=nowCodes[Math.floor(nowCodes.length/2)]||0;
  const nowC=wcAt(nowCode,P,H.time[ni]);
  const nowW=avg(nowPer.map(x=>x.w??0));
  const today=days[0];
  const ag=agree(today);
  const rl=rainLine(P),qa=practical(P);
  const hrNow=+H.time[ni].slice(11,13);
  // Estimate for this place: the models' median corrected by how far off the models are at nearby stations right now (calc.js obsEstimate).
  const est=obs?obsEstimate(nowT,obs.cands,obs.user_coast_km,typeof data.elevation==='number'?data.elevation:null):null;
  const estSrc=est?[...new Set(obs.cands.filter(c=>Number.isFinite(c.model_c)).map(c=>c.source))]:[];
  const nightNote=!est&&(hrNow<=8||hrNow>=19)&&nowW<12&&nowCode<=2;

  const al=[];
  PA.days.slice(0,4).forEach((d,i)=>{
    const dr=dayRef(d.date,i);
    if(d.nThunder&&d.thunderN>=needFor(d.nThunder))al.push(['red','⛈️',t('thunder',{d:dr}),t('thunderMeta',{k:d.thunderN,n:d.nThunder})]);
    else if(d.thunderN>=1)al.push(['orange','⛈️',t('thunderEarly',{d:dr}),t('thunderEarlyMeta',{k:d.thunderN,n:d.nThunder})]);
    if(d.nRain&&d.heavyN>=needFor(d.nRain))al.push(['red','🌊',t('heavy',{d:dr}),t('heavyMeta',{k:d.heavyN,v:fR(20)})]);
    if(d.nWind&&d.windN>=needFor(d.nWind))al.push(['orange','💨',t('windA',{d:dr}),t('windMeta',{k:d.windN,v:fW(60),m:fW(d.gustMax)})]);
  });
  const nextRain=PA.days.findIndex(d=>d.nRain&&d.rainN>=needFor(d.nRain));
  if(!al.length)al.push(['green','✅',t('calm'),nextRain<0?t('calmNone'):t('calmRain',{d:dayRef(PA.days[nextRain].date,nextRain)})]);

  const bigT=est?est.value:nowT;
  const srcName=x=>x==='IMS'?t('imsName'):'NOAA Aviation Weather Center (METAR)';
  const html=`
  ${dateLine(P)}
  ${state.cached?`<div class="err" style="margin-bottom:14px">${t('cached')}${savedAt(state.loadedAt)}</div>`:''}
  <section class="card hero2">
    <div class="place">📍 ${esc(place.name)}</div>
    <div class="bigt" dir="ltr">${Math.round(cT(bigT))}<sup>°</sup></div>
    <div class="cond">${nowC[0]} ${nowC[1]}</div>
    <div class="feels">${feelsRaw!=null?t('feels',{v:Math.round(cT(feelsRaw+(bigT-nowT)))+'°'})+' · ':''}${t('todayRange',{a:fT(today.min),b:fT(today.max)})}</div>
    ${ydayLine(P)}
    <div class="headline">${rl[0]} ${rl[1]}</div>
    <details class="bymodel"><summary>${t('byModelsNow')}${one?'':` · <span class="pill ${ag[0]}" title="${esc(t('confHint'))}">${ag[1]}</span>`}</summary>
      ${est?`<div class="updated" style="color:#6ee7a0">✅ ${t('estLine')}</div>
        <div class="updated">${t('srcLine',{s:estSrc.map(srcName).join(', ')})}</div>
        ${estSrc.includes('IMS')?`<div class="updated" style="font-size:11px">${t('imsDisc')}</div>`:''}
        <div class="updated">${t('modelsSay',{v:fT(nowT)})}</div>`
      :one?`<div class="updated">${t(models[0].id===skillTop?'oneModel':'oneModelPick',{m:models[0].name,t:fmtH(H.time[ni])})}</div>`
      :`<div class="updated">${t('medianOf',{n:nowIn.length,t:fmtH(H.time[ni])})}${outs.length?' · '+t('excluded',{m:outs.map(x=>x.m.name).join(', ')}):''}${cs.disagree?' · '+t('highDisagree'):''}</div>`}
      <div class="now-models">
        ${nowPer.map(x=>`<div class="nm"${x.out?' style="opacity:.55;border-style:dashed"':''}><span class="dot" style="background:${x.m.color}"></span>${x.m.id===skillTop?'⭐ ':''}${x.m.name} <b dir="ltr">${fT1(x.t)}</b>${x.out?' ⚠️':''}</div>`).join('')}
        <button class="nm addm" id="addModel">${t('addModel')}</button>
      </div>
      ${one?'':`<div class="rangeline">${t('spreadNow',{v:fDiff(nowMax-nowMin)})}${outs.length?' '+t('spreadEx',{v:fDiff(cs.inMax-cs.inMin)}):''}</div>`}
      <div class="rangeline">${rl[2]}</div>
      ${nightNote?`<div class="rangeline" style="color:#fcd34d">${t('nightNote',{v:U.imp?t('range24',{a:4,b:7}):t('range24',{a:2,b:4})})}</div>`:''}
    </details>
    <div class="attr"><a href="https://open-meteo.com/" target="_blank" rel="noopener" dir="ltr">Weather data by Open-Meteo.com</a></div>
  </section>

  <section class="card">
    <h2>${t('hourlyTitle')}</h2>
    ${hourStrip(P)}
    <details class="bymodel"><summary>${t('byModel')}</summary>
      <p class="sub">${t('hourlySub',{w:state.tab==='temp'?t('wTemp',{u:tUnit()}):state.tab==='rain'?t('wRain',{u:rU()}):t('wGust',{u:wU()})})}</p>
      <div class="tbl-wrap" style="max-height:420px;overflow:auto;margin-top:10px">${hourly(P)}</div>
    </details>
  </section>

  ${tiles(P,nowW)}

  ${radarHere(state.place)?`<button class="card opener" id="openR"><span>🗺️ ${t('lyMap')}<small>${t(rdAreaOf(state.place).no?'lyMapSub2':'lyMapSub')}</small></span><span class="chev">›</span></button>`:''}

  ${airCard()}

  <section class="card dmini">
    <button class="opener2" id="openD"><span>📅 ${t('daysTitle')}</span><span class="chev">›</span></button>
    ${P.models.length>1&&P.days.some(d=>d.rainN)?`<div class="dmleg">${t('rainLegend',{k:2,n:P.models.length})}</div>`:''}
    ${miniDays(P)}
  </section>
  <section class="card alerts">
    <h2>${t('alertsTitle')}</h2>
    <p class="sub">${t('alertsSub')}</p>
    ${al.map(a=>`<div class="al ${a[0]}"><div style="font-size:22px">${a[1]}</div><div><b>${a[2]}</b><span>${a[3]}</span></div></div>`).join('')}
  </section>

  <section class="card">
    <h2>${t('stTitle')}</h2>
    <p class="sub">${t('stSub')}</p>
    <div id="stInline"></div>
  </section>

  ${qa.length?`<section class="card" id="qaCard">
    <h2>${t('qaTitle')}</h2>
    <p class="sub">${t('qaSub')}</p>
    ${qa.map(q=>`<div class="qa"><div class="e">${q[0]}</div><div><b>${q[1]} <span class="pill ${q[2]}">${q[3]}</span></b><span class="t">${q[4]}</span></div></div>`).join('')}
    ${qa.some(q=>q[5]==='sea')?`<p class="qan">${t('seaNote')}<span dir="ltr">Sea: <a href="https://marine.copernicus.eu/" target="_blank" rel="noopener">E.U. Copernicus Marine Service</a>, ECMWF, NOAA, DWD via <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a></span></p>`:''}
  </section>`:''}

  ${state.skill===null?'':`<section class="card" id="skillCard">${state.skill===undefined?`<h2>${t('skillTitle')}</h2><p class="sub">${t('loading')}</p>`:skillHTML(state.skill)}</section>`}


  <button class="card opener" id="openC"><span>📈 ${t('chartTitle')}</span><span class="chev">›</span></button>


  <section class="card">
    <h2>${t('modelsTitle')}</h2>
    <p class="sub">${t('modelsSub')}</p>
    <button class="btn" id="addModel2" style="margin-bottom:10px">${t('mTitle')}</button>
    <div class="models-info">${PA.models.map(m=>`<div class="mi"><b><span class="dot" style="background:${m.color}"></span>${m.flag} ${m.name}</b><span>${mOrg(m)}</span></div>`).join('')}</div>
  </section>`;
  const openD=[...document.querySelectorAll('#app details.bymodel')].map(x=>x.open),strip=$('#app .strip'),sx=strip?strip.scrollLeft:0;
  $('#app').innerHTML=html;
  // a quiet refresh keeps what the user opened and where the hour strip was
  document.querySelectorAll('#app details.bymodel').forEach((x,i)=>{if(openD[i])x.open=true});
  if(sx&&$('#app .strip'))$('#app .strip').scrollLeft=sx;
  state.P=P;state.hourKey=H.time[ni];
  $('#openD').onclick=()=>openDays();
  document.querySelectorAll('.dm:not(.nod)').forEach(el=>asButton(el,()=>openDays(+el.dataset.i)));$('#openC').onclick=openChart;if($('#openR'))$('#openR').onclick=openRadar;
  drawDays();drawChart();
  $('#addModel').onclick=$('#addModel2').onclick=openModels;
  stP=PA;drawStorm();
}

// ===== 7 days and the comparison chart open in their own screens =====
function daysHTML(P){
  const {days,models}=P,one=models.length===1;
  return `
<div class="days"${dnStyle(days)}>
      ${days.map((d,i)=>{if(!d.n)return noDay(d,i,'day');const a=agree(d);const c=wc(d.code);const snowy=isSnowDay(d);const pct=d.nRain?Math.round(d.rainN/d.nRain*100):0;return `
      <div class="day" data-i="${i}">
        <div><div class="dn">${dayLabel(d.date,i)}</div><div class="dd">${dmy(d.date)}</div></div>
        <div class="ico">${c[0]}</div>
        <div class="sum">${c[1]}${one?'':` · <span class="pill ${a[0]}" style="padding:1px 7px" title="${esc(t('confHint'))}">${a[1]}</span>`}<br>
          <span class="m">${one?(d.rainMax>=0.1?t(snowy?'snowAmt':'rainAmt',{v:fR(d.rainMax)}):t('noRainD')):(d.nRain?t(snowy?'snowOf':'rainOf',{k:d.rainN,n:d.nRain}):'·')+(d.rainN?' · '+t('upTo',{v:fR(d.rainMax)}):'')}</span>
          <div class="bar"><i style="width:${pct}%"></i></div></div>
        <div class="tt" dir="ltr"><b>${fT(d.max)}</b> <span>${fT(d.min)}</span></div>
        <div class="detail"><div class="tbl-wrap"><table>
          <tr><th class="l">${t('model')}</th><th>${t('max')}</th><th>${t('min')}</th><th>${t('rainH')} (${rU()})</th><th>${t('gustH')} (${wU()})</th><th>${t('condH')}</th></tr>
          ${d.per.map(x=>`<tr><td class="l"><span class="dot" style="background:${x.m.color}"></span> ${x.m.name}</td><td>${fT1(x.max)}</td><td>${fT1(x.min)}</td><td>${x.rain==null?'·':nR(x.rain)}</td><td>${x.gust==null?'·':Math.round(cW(x.gust))}</td><td>${wc(x.code??0)[0]}</td></tr>`).join('')}
          ${one?'':`<tr class="cons"><td class="l">${t('mean')}</td><td>${fT1(d.max)}</td><td>${fT1(d.min)}</td><td>${d.nRain?nR(d.rainAvg):'·'}</td><td>${d.nWind?Math.round(cW(avg(d.per.filter(x=>x.gust!=null).map(x=>x.gust)))):'·'}</td><td>${c[0]}</td></tr>`}
        </table></div></div>
      </div>`}).join('')}
    </div>
`;
}
// A day beyond the range of the chosen models: says so, instead of an empty row with a sun
function noDay(d,i,cls){
  return cls==='dm'?`<div class="dm nod"><span class="dmn">${esc(dayShort(d.date,i))}</span><span class="dmi">·</span><span class="nodt">${esc(t('stNoData'))}</span></div>`
    :`<div class="day nod" data-i="${i}"><div><div class="dn">${dayLabel(d.date,i)}</div><div class="dd">${dmy(d.date)}</div></div><div class="ico">·</div><div class="sum nodt">${esc(t('stNoData'))}</div></div>`;
}
// compact week on the main page: one line per day, tap opens the full screen
function miniDays(P){
  const {days,models}=P,one=models.length===1;
  const anyRain=days.some(d=>d.rainN);
  const has=days.filter(d=>d.n),lo=Math.min(...has.map(d=>d.min)),hi=Math.max(...has.map(d=>d.max)),sp=(hi-lo)||1;
  return `<div class="dmlist">${days.map((d,i)=>{if(!d.n)return noDay(d,i,'dm');const c=wc(d.code),a=agree(d),snowy=isSnowDay(d);
    const pr=one?(d.rainMax>=0.1?(snowy?'❄️':'💧')+' '+fR(d.rainMax):''):(anyRain&&d.nRain?`<span class="${d.rainN?'':'z'}">${snowy?'❄️':'💧'} ${d.rainN}/${d.nRain}</span>`:'');
    return `<div class="dm" data-i="${i}">
      <span class="dmn">${esc(dayShort(d.date,i))}</span>
      <span class="dmi">${c[0]}</span>
      <span class="dmp">${pr}</span>
      ${one?'':`<span class="dma ${a[0]}" title="${esc(a[1])}"></span>`}
      <span class="dmt" dir="ltr"><span class="lo">${fT(d.min)}</span><span class="rng"><i style="left:${Math.round((d.min-lo)/sp*100)}%;right:${Math.round((hi-d.max)/sp*100)}%"></i></span><b>${fT(d.max)}</b></span>
    </div>`}).join('')}</div>`;
}
function drawDays(){const P=state.P,el=$('#dBody');if(!P||!el)return;
  const was=[...el.querySelectorAll('.day.open')].map(x=>x.dataset.i);el.innerHTML=daysHTML(P);
  was.forEach(i=>{const x=el.querySelector(`.day[data-i="${i}"]:not(.nod)`);if(x)x.classList.add('open')});
  el.querySelectorAll('.day:not(.nod)').forEach(d=>asButton(d,()=>d.setAttribute('aria-expanded',d.classList.toggle('open')?'true':'false'),{'aria-expanded':d.classList.contains('open')?'true':'false'}))}
function openDays(open){document.querySelectorAll('#dBody .day.open').forEach(x=>x.classList.remove('open'));drawDays();
  if(open!=null){const d=$('#dBody').querySelector(`.day[data-i="${open}"]`);if(d){d.classList.add('open');setTimeout(()=>d.scrollIntoView({block:'nearest'}),50)}}
$('#ovD').classList.add('show');lockBg()}
function closeDays(){$('#ovD').classList.remove('show');lockBg()}
state.chartOff=new Set(load('mm_chart_off')||[]);
function drawChart(){
  const P=state.P,el=$('#cBody');if(!P||!el)return;
  const on=P.models.filter(m=>!state.chartOff.has(m.id)),Q={...P,models:on.length?on:P.models};
  const bst=starId();
  el.innerHTML=`<div class="tabs">${[['temp','tabTemp'],['rain','tabRain'],['gust','tabGust']].map(([k,l])=>`<button class="tab ${state.tab===k?'on':''}" data-t="${k}">${t(l)}</button>`).join('')}</div>
    <p class="sub" style="margin:4px 0 0">${t('chartFilter')}</p>
    <div class="cfilter">${P.models.map(m=>`<button class="cf${state.chartOff.has(m.id)?' off':''}" data-m="${m.id}"><i class="dot" style="background:${m.color}"></i>${m.id===bst?'⭐ ':''}${m.name}</button>`).join('')}
      ${Q.models.length>1?`<span class="cf mean"><i class="dot" style="background:#fff"></i>${t('mean')}</span>`:''}</div>
    <div id="chart">${chart(Q,true)}</div>`;
  el.querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.t;drawChart()});
  el.querySelectorAll('.cf[data-m]').forEach(b=>b.onclick=()=>{const id=b.dataset.m,o=state.chartOff;
    if(o.has(id))o.delete(id);else if(P.models.filter(m=>!o.has(m.id)).length>1)o.add(id);
    store('mm_chart_off',[...o]);drawChart()});
}
function openChart(){drawChart();$('#ovC').classList.add('show');lockBg()}
function closeChart(){$('#ovC').classList.remove('show');lockBg()}
function wireSheets(){
  $('#closeD').onclick=closeDays;$('#ovD').addEventListener('click',e=>{if(e.target.id==='ovD')closeDays()});
  $('#closeR').onclick=closeRadar;$('#ovR').addEventListener('click',e=>{if(e.target.id==='ovR')closeRadar()});
  $('#closeC').onclick=closeChart;$('#ovC').addEventListener('click',e=>{if(e.target.id==='ovC')closeChart()});
}

// The ranking is about temperature only, so the star is shown on the temperature tab and not on rain or wind.
const starId=()=>state.tab==='temp'?bestId():null;
function seriesRaw(P,m){const k=state.tab==='temp'?'temperature_2m':state.tab==='rain'?'precipitation':'wind_gusts_10m';return pick(P.H,k,m.id)||[]}
const conv=v=>v==null?null:state.tab==='temp'?cT(v):state.tab==='rain'?cR(v):cW(v);

function chart(P,big){
  const W=big?Math.max(300,Math.min(720,Math.round(innerWidth-56))):720,Hh=big?Math.round(Math.min(320,W*0.75)):240,pl=34,pr=8,pt=12,pb=28;
  const N=P.H.time.length;
  const all=P.models.map(m=>seriesRaw(P,m).map(conv));
  const mean=P.H.time.map((_,i)=>{const v=all.map(a=>a[i]).filter(x=>x!=null);return v.length?avg(v):null});
  const vals=all.flat().filter(v=>v!=null);
  let lo=Math.min(...vals),hi=Math.max(...vals);
  if(state.tab!=='temp'){lo=0;hi=Math.max(hi,state.tab==='rain'?cR(2):cW(30))}
  else{lo=Math.floor(lo-1);hi=Math.ceil(hi+1)}
  const x=i=>pl+(W-pl-pr)*i/(N-1);
  const y=v=>pt+(Hh-pt-pb)*(1-(v-lo)/(hi-lo||1));
  let g='';
  for(let s=0;s<=4;s++){const v=lo+(hi-lo)*s/4;g+=`<line x1="${pl}" x2="${W-pr}" y1="${y(v)}" y2="${y(v)}" stroke="#22305a" stroke-width="1"/><text x="${pl-5}" y="${y(v)+4}" fill="#8e9cc4" font-size="10" text-anchor="end">${state.tab==='rain'?(U.imp?Math.round(v*100)/100:r1(v)):Math.round(v)}</text>`}
  P.H.time.forEach((tm,i)=>{if(tm.endsWith('T00:00'))g+=`<line x1="${x(i)}" x2="${x(i)}" y1="${pt}" y2="${Hh-pb}" stroke="#2c3c6c" stroke-dasharray="2 3"/>`;
    if(tm.endsWith('T12:00'))g+=`<text x="${x(i)}" y="${Hh-8}" fill="#8e9cc4" font-size="11" text-anchor="middle">${esc(big?cap(wd(tm.slice(0,10),'short')):dayShort(tm.slice(0,10),Math.floor(i/24)))}</text>`});
  g+=`<line x1="${x(P.ni)}" x2="${x(P.ni)}" y1="${pt}" y2="${Hh-pb}" stroke="#4f9cf9" stroke-width="1.5"/><text x="${x(P.ni)}" y="${pt+9}" fill="#4f9cf9" font-size="10" text-anchor="middle">${t('now')}</text>`;
  const path=a=>{let d='',on=false;a.forEach((v,i)=>{if(v==null){on=false;return}d+=(on?'L':'M')+x(i).toFixed(1)+' '+y(v).toFixed(1);on=true});return d};
  if(state.tab==='rain'){const bw=(W-pl-pr)/N;mean.forEach((v,i)=>{if(v&&v>cR(0.05))g+=`<rect x="${x(i)-bw/2}" y="${y(v)}" width="${bw}" height="${y(0)-y(v)}" fill="#3b82f655"/>`})}
  const bst=starId(),hl=bst&&P.models.length>1&&P.models.some(m=>m.id===bst);
  P.models.forEach((m,k)=>{if(m.id!==bst||!hl)g+=`<path d="${path(all[k])}" fill="none" stroke="${m.color}" stroke-width="${hl?1.3:1.6}" opacity="${hl?.55:.85}"/>`});
  if(hl){const k=P.models.findIndex(m=>m.id===bst);g+=`<path d="${path(all[k])}" fill="none" stroke="${P.models[k].color}" stroke-width="3.2"/>`}
  if(P.models.length>1)g+=`<path d="${path(mean)}" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="5 4"/>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${Hh}" style="direction:ltr">${g}</svg>`;
}

// Small detail tiles (median of the models)
function tiles(P,nowW){
  const med=arr=>{const v=arr.filter(x=>x!=null).sort((a,b)=>a-b);return v.length?v[Math.floor(v.length/2)]:null};
  const at=k=>med(P.models.map(m=>pick(P.H,k,m.id)?.[P.ni]));
  const hum=at('relative_humidity_2m'),gust=at('wind_gusts_10m');
  let uv=null;{const vals=[];for(let i=P.ni;i<Math.min(P.ni+24,P.H.time.length)&&P.H.time[i].slice(0,10)===P.H.time[P.ni].slice(0,10);i++){const v=med(P.models.map(m=>pick(P.H,'uv_index',m.id)?.[i]));if(v!=null)vals.push(v)}if(vals.length)uv=Math.max(...vals)}
  const D=P.D||{};let sr=null,ss=null;for(const m of MODELS){const x=pick(D,'sunrise',m.id),y=pick(D,'sunset',m.id);if(x&&x[0]&&y&&y[0]){sr=x[0];ss=y[0];break}}
  const uvW=uv==null?'':uv<3?t('uvLow'):uv<6?t('uvMod'):uv<8?t('uvHigh'):t('uvVHigh');
  const tile=(e,l,v,s)=>`<div class="tile"><div class="tl">${e} ${l}</div><div class="tv">${v}</div>${s?`<div class="ts">${s}</div>`:''}</div>`;
  const out=[];
  if(hum!=null)out.push(tile('💧',t('humid'),Math.round(hum)+'%'));
  out.push(tile('💨',t('wind'),fW(nowW),gust!=null?t('gustsUp',{v:fW(gust)}):''));
  if(uv!=null)out.push(tile('🔆',t('uvL'),Math.round(uv),uvW));
  if(sr&&ss&&!cardOn('date'))out.push(tile('🌅',t('sunL'),`<span dir="ltr" style="font-size:18px;white-space:nowrap">${fmtH(sr)} · ${fmtH(ss)}</span>`,''));
  return `<section class="card"><div class="tiles">${out.join('')}</div></section>`;
}
// Friendly strip: one card per 4 hours, median of all models
function hourStrip(P){
  const med=arr=>{const v=arr.filter(x=>x!=null).sort((a,b)=>a-b);return v.length?v[Math.floor(v.length/2)]:null};
  const at=(k,i)=>med(P.models.map(m=>pick(P.H,k,m.id)?.[i]));
  const cards=[];
  for(let i=P.ni;i<Math.min(P.ni+48,P.H.time.length);i+=4){
    const tm=P.H.time[i],day=Math.round((Date.parse(tm.slice(0,10))-Date.parse(P.H.time[P.ni].slice(0,10)))/864e5);
    const newDay=i>P.ni&&tm.slice(0,10)!==P.H.time[i-4].slice(0,10);
    const tv=at('temperature_2m',i),code=at('weather_code',i);
    let rain=0;for(let j=i;j<i+4&&j<P.H.time.length;j++)rain+=at('precipitation',j)||0;
    const lbl=i===P.ni?t('nowLbl'):newDay?`<b>${esc(dayShort(tm.slice(0,10),day))}</b> ${fmtH(tm)}`:fmtH(tm);
    cards.push(`<div class="hc"><div class="hh">${lbl}</div><div class="hic">${code!=null?wcAt(Math.round(code),P,tm)[0]:''}</div><div class="ht" dir="ltr">${tv!=null?Math.round(cT(tv))+'°':'·'}</div><div class="hr">${rain>=0.2?'💧 '+nR(rain):'&nbsp;'}</div></div>`);
  }
  return `<div class="strip">${cards.join('')}</div>`;
}
function hourly(P){
  const rows=[];
  for(let i=P.ni;i<Math.min(P.ni+48,P.H.time.length);i++){
    const tm=P.H.time[i];
    const raw=P.models.map(m=>seriesRaw(P,m)[i]);
    const ok=raw.filter(a=>a!=null);const mean=ok.length?avg(ok):null;
    const fmt=a=>a==null?'·':state.tab==='temp'?fT1(a):state.tab==='rain'?(a<0.05?'0':nR(a)):Math.round(cW(a));
    const hot=a=>{if(a==null)return '';if(state.tab==='rain'&&a>=1)return 'style="color:#93c5fd;font-weight:700"';if(state.tab==='gust'&&a>=50)return 'style="color:#fcd34d;font-weight:700"';return ''};
    const lbl=tm.endsWith('T00:00')?`<b>${esc(dayShort(tm.slice(0,10),Math.floor(i/24)))}</b> ${fmtH(tm)}`:fmtH(tm);
    rows.push(`<tr><td class="l">${lbl}</td>${raw.map(a=>`<td ${hot(a)}>${fmt(a)}</td>`).join('')}${P.models.length>1?`<td class="cons">${fmt(mean)}</td>`:''}</tr>`);
  }
  return `<table${P.models.length<=3?' style="min-width:0"':''}><tr><th class="l">${t('hourH')}</th>${P.models.map(m=>`<th${m.id===starId()?' style="color:#fff"':''}><span class="dot" style="background:${m.color}"></span> ${m.id===starId()&&P.models.length>1?'⭐ ':''}${m.name}</th>`).join('')}${P.models.length>1?`<th>${t('mean')}</th>`:''}</tr>${rows.join('')}</table>`;
}

// ===== Which model was most accurate here: day-ahead forecasts vs. what a nearby station measured (last 7 days) =====
// The server (api.php?verify=) does the comparison at the station's own position. Only the station id is sent.
async function fetchSkill(p,obs){
  if(!obs||!/^https?:/.test(location.protocol))return null;
  const st=pickVerifyStation(obs.cands,obs.user_coast_km,state.data&&typeof state.data.elevation==='number'?state.data.elevation:null);
  if(!st)return null;
  const dist=km(p.lat,p.lon,st.lat,st.lon),key='mm_ver_'+st.key;
  const c=load(key);let r=c&&Date.now()-c.at<3600e3?c.r:null;
  if(!r){
    try{
      const ac=new AbortController();const tm=setTimeout(()=>ac.abort(),15000);
      const res=await fetch(`${OBS_API}?verify=${encodeURIComponent(st.key)}`,{signal:ac.signal});clearTimeout(tm);
      if(!res.ok)return null;r=await res.json();store(key,{at:Date.now(),r});
    }catch(e){return null}
  }
  if(!r||!r.ok||!Array.isArray(r.list))return null;
  const list=r.list.filter(x=>MODELS.some(m=>m.id===x.id)&&Number.isFinite(x.mae));
  return list.length>=3?{list,out:MODELS.filter(m=>(Array.isArray(r.left_out)?r.left_out:[]).includes(m.id)),days:r.days||7,name:r.name||st.name,dist}:null;
}
function mOrg(m){return t('nat_'+m.id)+' · '+m.org.split(' · ')[0]}
function skillHTML(s){
  if(!s)return '';
  const top=MODELS.find(m=>m.id===s.list[0].id),sec=MODELS.find(m=>m.id===s.list[1].id);
  const tie=s.list[1].mae-s.list[0].mae<TIE;
  const worst=s.list[s.list.length-1].mae||1;
  return `<div class="skbest">⭐ ${tie?t('skillBest2',{m:top.name,n:sec.name}):t('skillBest',{m:top.name})}</div>
    <p class="sub" style="margin:4px 0 0">${t('skillLine',{s:esc(s.name),k:`<bdi>${fDist(s.dist)}</bdi>`,d:s.days})}</p>
    <div class="skchips">${s.list.map((x,i)=>{const m=MODELS.find(y=>y.id===x.id);
      return `<span class="skchip${i===0||(tie&&i===1)?' top':''}"><span class="dot" style="background:${m.color}"></span>${m.short||m.name} · <b>${t('skillGap',{v:`<span dir="ltr">${fDiff(x.mae)}</span>`})}</b></span>`}).join('')}</div>
    <details class="skdet" id="skillDet"${state.skillOpen?' open':''}><summary>${t('skillMore')}</summary>
    <p class="sub" style="margin-top:8px">${t('skillSub',{d:s.days})}</p>
    ${s.list.map((x,i)=>{const m=MODELS.find(y=>y.id===x.id);const b=Math.abs(x.bias)>=0.5?(x.bias>0?t('skillWarm',{v:fDiff(x.bias)}):t('skillCold',{v:fDiff(-x.bias)})):'';
      return `<div class="qa"><div class="e">${i+1}</div><div><b><span class="dot" style="background:${m.color}"></span> ${m.name} · ${t('skillGap',{v:`<span dir="ltr">${fDiff(x.mae)}</span>`})}</b>
      <div class="bar"><i style="width:${Math.max(8,Math.round((1-x.mae/(worst*1.15))*100))}%;background:${m.color}"></i></div>
      ${b?`<span class="t">${b}</span>`:''}</div></div>`}).join('')}
    ${(s.out||[]).map(m=>`<div class="qa"><div class="e">·</div><div><b><span class="dot" style="background:${m.color}"></span> ${m.name} · ${esc(t('stNoData'))}</b></div></div>`).join('')}
    <p class="sub" style="margin-top:8px;font-size:11.5px">${t('skillNote')}</p></details>`;
}
// keep the details open/closed across re-renders
document.addEventListener('toggle',e=>{if(e.target&&e.target.id==='skillDet')state.skillOpen=e.target.open},true);
// snow day: the typical condition is snow, or it stays below freezing with precipitation
function isSnowDay(d){const c=d.code;return (c>=71&&c<=77)||c===85||c===86||(d.max!=null&&d.max<=0&&d.rainN>0)}
// widen the day-name column when a weekday name is long (e.g. Russian "Воскресенье")
function dnStyle(days){
  const n=Math.max(...days.map((d,i)=>dayLabel(d.date,i).length));
  return n>7?` style="--dnw:${Math.min(86,Math.round(n*7.8))}px"`:'';
}

// ===== Air quality and pollen (CAMS via Open-Meteo Air Quality API) =====
// Pollen exists only inside the CAMS Europe domain (includes Israel) and only in season; elsewhere those arrays are null.
// Thresholds [moderate, high, very high] come from rules.json (air.pollen), shared with the server's pollen summary line.
const POL=[['olive','🫒'],['grass','🌾'],['birch','🌳'],['alder','🌳'],['mugwort','🌿'],['ragweed','🌿']].map(x=>[x[0],x[1],RULES.air.pollen[x[0]]]);
async function fetchAir(p){
  try{
    const ac=new AbortController();const tm=setTimeout(()=>ac.abort(),8000);
    const u=`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${q2(p.lat)}&longitude=${q2(p.lon)}`+
      `&hourly=european_aqi,us_aqi,dust,${POL.map(x=>x[0]+'_pollen').join(',')}&timezone=auto&forecast_days=2`;
    const r=await fetch(u,{signal:ac.signal});clearTimeout(tm);
    if(!r.ok)return null;return await r.json();
  }catch(e){return null}
}
function airInfo(d){
  if(!d||!d.hourly||!d.hourly.time)return null;
  const H=d.hourly,nowLocal=new Date(Date.now()+(d.utc_offset_seconds||0)*1000).toISOString().slice(0,13);
  let ni=H.time.findIndex(x=>x.slice(0,13)===nowLocal);if(ni<0)return null;
  const win=k=>(H[k]||[]).slice(ni,ni+24).filter(v=>v!=null);
  const mx=k=>{const a=win(k);return a.length?Math.max(...a):null};
  // Level 0..5: good, fair, moderate, poor, very poor, extremely poor
  let lvl=null,idx=null,kind=null;const e=H.european_aqi?.[ni],us=H.us_aqi?.[ni];
  if(e!=null){kind='aqEU';idx=e;lvl=e<=20?0:e<=40?1:e<=60?2:e<=80?3:e<=100?4:5}
  else if(us!=null){kind='aqUS';idx=us;lvl=us<=50?0:us<=100?2:us<=150?3:us<=200?4:5}
  const dust=mx('dust');
  const pol=POL.map(([k,ic,th])=>{const v=mx(k+'_pollen');return v!=null&&v>=1?{k,ic,v,l:th.filter(x=>v>=x).length}:null}).filter(Boolean).sort((a,b)=>b.l-a.l||b.v-a.v);
  if(lvl==null&&!pol.length)return null;
  return {lvl,idx,kind,dust,pol};
}
function airCard(){
  if(!cardOn('air'))return '';
  const A=airInfo(state.air);if(!A)return '';
  const cls=['hi','hi','lt','md','lo','lo'];
  const rows=[];
  if(A.lvl!=null)rows.push(`<div class="aqrow"><b>${t('aqNowL')}</b> <span class="pill ${cls[A.lvl]}">${t('aqL'+A.lvl)}</span> <span class="aqidx">${t(A.kind,{v:Math.round(A.idx)})}</span></div>`);
  if(A.dust!=null&&A.dust>=RULES.air.dust_high)rows.push(`<div class="aqdust">🌫️ ${t('aqDust',{v:'<span dir="ltr">'+Math.round(A.dust)+' µg/m³</span>'})}</div>`);
  if(A.pol.length){
    const pc=['hi','lt','md','lo'];
    rows.push(`<div class="aqsub">${t('aqPol')}</div><div class="aqpol">${A.pol.map(x=>`<div class="aqp">${x.ic} ${t('pol_'+x.k)} <span class="pill ${pc[x.l]}">${t('polL'+(x.l+1))}</span></div>`).join('')}</div>`);
  }
  // Israel (decision 3, 15.12.2026): show what CAMS has, and say plainly that cypress and Parietaria are not in it
  if(state.data&&state.data.timezone==='Asia/Jerusalem')rows.push(`<div class="aqnote">${t('polIlNote')}</div>`);
  return `<section class="card aq"><h2>${t(A.pol.length?'aqPolTitle':'aqTitle')}</h2>${rows.join('')}
    <p class="sub" style="margin-top:8px">${t('aqModelNote')}</p>
    <div class="attr" dir="ltr">Air quality: <a href="https://atmosphere.copernicus.eu/" target="_blank" rel="noopener">Copernicus Atmosphere Monitoring Service</a> via <a href="https://open-meteo.com/" target="_blank" rel="noopener" style="white-space:nowrap">Open-Meteo.com</a></div></section>`;
}
async function loadAir(p){
  const d=await fetchAir(p);
  if(state.place!==p)return;
  if(!d&&state.air)return; // a failed refresh keeps what is shown
  state.air=d;if(d&&state.data)render();
}
// Sea conditions: asked only while the card is on, with the same rounded position as the forecast. The answer names the sea point it used:
// farther than max_km, the sea is not "here" and the card stays hidden.
async function fetchSea(p){
  const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),8000);
  try{
    const r=await fetch(`https://marine-api.open-meteo.com/v1/marine?latitude=${q2(p.lat)}&longitude=${q2(p.lon)}&hourly=wave_height,sea_surface_temperature&timezone=auto&forecast_days=3`,{signal:ac.signal});
    if(!r.ok)return null;const d=await r.json();
    return d&&d.hourly&&km(p.lat,p.lon,d.latitude,d.longitude)<=RULES.sea.max_km?d:null;
  }catch(e){return null}finally{clearTimeout(tm)}
}
async function loadSea(p){
  const d=await fetchSea(p);
  if(state.place!==p||!d)return; // a failed refresh keeps what is shown
  state.sea=d;if(state.data)render();
}
async function loadSkill(p,obs){
  const s=await fetchSkill(p,obs);
  if(state.place!==p)return; // the place changed meanwhile: the ranking belongs to the previous one
  state.skill=s||state.skill||null;
  if(state.data)render();
}

// ===== מיקום =====
const norm=s=>(s||'').replace(/[֑-ׇ'"׳״\-\s()]/g,'').toLowerCase();
const km=(a,b,c,d)=>{const R=6371,r=x=>x*Math.PI/180;const h=Math.sin(r(c-a)/2)**2+Math.cos(r(a))*Math.cos(r(c))*Math.sin(r(d-b)/2)**2;return 2*R*Math.asin(Math.sqrt(h))};
// On-device place naming: no request containing the user's position is sent to any naming service.
let GEO=null,geoP=null;
function loadGeo(){
  if(GEO)return Promise.resolve(GEO);
  if(!geoP)geoP=fetch('geo/cities15000.json').then(r=>r.ok?r.json():null).then(j=>{GEO=Array.isArray(j)?j:null;if(!GEO)geoP=null;return GEO}).catch(()=>{geoP=null;return null});
  return geoP;
}
async function reverseName(lat,lon){
  const near=LANG==='he'&&nearestIn(CITIES,lat,lon).d<=4;
  const geo=near?null:await loadGeo(); // offline or missing file: falls back to the Hebrew list or "My location"
  return resolveName({lang:LANG,cities:CITIES,geo,lat,lon,t});
}
// Temporary diagnostics (location detection in the Android app): what each attempt returned and when.
// Shown under the error only in the Android app, so the cause can be read from a screenshot. No position is recorded.
var geoDiag=[];
function getPos1(timeout,hi,fresh){
  const t0=Date.now();
  return new Promise((res,rej)=>{
    if(!navigator.geolocation){geoDiag.push('nogeo');return rej(new Error('nogeo'))}
    navigator.geolocation.getCurrentPosition(
      p=>{geoDiag.push(`${hi?'gps':'net'}:ok ${((Date.now()-t0)/1000).toFixed(1)}s acc${Math.round(p.coords.accuracy||0)}`);res(p.coords)},
      e=>{geoDiag.push(`${hi?'gps':'net'}:err${e&&e.code} ${((Date.now()-t0)/1000).toFixed(1)}s ${String(e&&e.message||'').slice(0,60)}`);rej(e)},
      {enableHighAccuracy:hi,timeout,maximumAge:hi||fresh?0:600000});
  });
}
async function geoDiagStart(){geoDiag=[];let st='?';try{st=(await navigator.permissions.query({name:'geolocation'})).state}catch(e){st='nq'}
  geoDiag.push('perm:'+st,'apk:'+(typeof APK_VER!=='undefined'&&APK_VER||'-'),'ref:'+(document.referrer||'-').slice(0,40))}
function geoDiagHtml(){return ''} // diagnostics line removed in 2.5.11 (location works since app 2.1.7)
// ===== Location found by the Android app itself (app 2.1.7+, versionCode 14) =====
// Chrome's location delegation did not deliver a position on some phones. From 2.1.7 the app gets it from
// Android directly: on every start from the icon, and when "detect" opens tahazit://location. The app then
// reopens this page with the result in the address fragment (never sent to any server):
// #loc=lat,lon&via=open|btn&d=diagnostics, or #locerr=reason&via=...&d=diagnostics. Older apps and browsers keep navigator.geolocation.
const APK_CODE=(()=>{const m=/\((\d+)\)/.exec(APK_VER||'');return m?+m[1]:0})();
const APP_LOC=APK_CODE>=14;
const APP_LOC_URL='intent://location#Intent;scheme=tahazit;package=io.github.odinelad.multimodel;end';
const APP_HASH=(()=>{try{
  const h=location.hash.slice(1);if(!APK_VER||!/^loc(err)?=/.test(h))return null; // only from the app
  history.replaceState(history.state,'',location.pathname+location.search); // the position does not stay in the address
  const q=new URLSearchParams(h),r={via:q.get('via')==='btn'?'btn':'open',d:(q.get('d')||'').slice(0,300)};
  const m=/^(-?\d{1,2}(?:\.\d{1,6})?),(-?\d{1,3}(?:\.\d{1,6})?)$/.exec(q.get('loc')||'');
  if(m&&Math.abs(+m[1])<=90&&Math.abs(+m[2])<=180){r.lat=+m[1];r.lon=+m[2]}
  else r.err=(q.get('locerr')||'bad').replace(/[^a-z]/g,'').slice(0,12)||'bad';
  try{sessionStorage.setItem('mm_locdiag',`${r.err?'err:'+r.err:'ok'} ${r.via} ${r.d}`)}catch(e){}
  return r}catch(e){return null}})();
function appLocErrText(err){return err==='denied'||err==='noperm'?t('permSteps'):t('geoSlow')}
// In the app: no steps to follow, one button. The app (2.1.7+) shows the permission dialog, the turn-on-location
// dialog or Tahazit's settings screen itself, then reopens the page with the position.
function showAppLocFix(err){
  const den=err==='denied'||err==='noperm';
  $('#list').innerHTML=`<div class="hint">${t(den?'locNoPerm':'locNoFix')}<br><button class="btn pri" id="locFix" style="margin-top:10px">${t(den?'locAllow':'locRetry')}</button></div>`;
  $('#locFix').onclick=()=>appLocStart($('#locFix'));
}
// "Detect" inside the app: the app shows its own dialogs (permission, turn on location) and reopens the page.
function appLocStart(b){
  if(b){b.disabled=true;b.textContent=t('detecting')}
  const a=document.createElement('a');a.href=APP_LOC_URL;a.click(); // same way as tahazit://notifications
  if(!b)return;
  const t0=Date.now(),reset=()=>{b.disabled=false;b.textContent=t('detectBtn');removeEventListener('focus',onF)},
    onF=()=>{if(Date.now()-t0>1500)reset()}; // back without a result (the app was closed with "back")
  addEventListener('focus',onF);setTimeout(reset,30000);
}
// Applies the app's position on start: from "detect" always; on opening the same rules as recheckLoc(true)
async function applyAppLoc(H,saved){
  const name=await reverseName(H.lat,H.lon),np={name,lat:+H.lat.toFixed(2),lon:+H.lon.toFixed(2),auto:true};
  if(H.via==='open'&&saved){
    const d=km(np.lat,np.lon,saved.lat,saved.lon);
    if(d<2||(name===saved.name&&d<5)){go(saved);return}
    go(np);return;
  }
  go(np);
  showBanner(`<div class="txt">${t('detectedQ',{p:esc(name)})}</div><button class="btn" id="bChg">${t('otherPlace')}</button><button class="btn pri" id="bOk">${t('yesBtn')}</button>`);
  $('#bOk').onclick=hideBanner;$('#bChg').onclick=()=>{hideBanner();openPicker()};
}

// Network location first (fast); if it times out or is unavailable, try GPS once with a longer timeout
async function getPos(timeout=12000,fresh=false){
  const run=(async()=>{
    try{return await getPos1(timeout,false,fresh)}
    catch(e){if(e&&e.code===1)throw e;return await getPos1(Math.max(timeout,20000),true)}
  })();
  const cap=new Promise((_,rej)=>setTimeout(()=>{geoDiag.push('cap');rej({code:3})},timeout+25000));
  return Promise.race([run,cap]);
}
async function geoState(){try{return (await navigator.permissions.query({name:'geolocation'})).state}catch(e){return null}}
// Re-checks the position on start and whenever the app returns to the foreground.
// On opening: always switches to where the phone is. Back from background: auto place switches by itself, a place picked by hand asks first.
let locCheckAt=0,locBusy=false,locStay=null;
async function recheckLoc(fromStart){
  const saved=state.place;if(!saved||locBusy)return;
  if(!fromStart&&Date.now()-locCheckAt<120000)return;
  locBusy=true;locCheckAt=Date.now();
  try{
    const st=navigator.permissions&&await navigator.permissions.query({name:'geolocation'});
    const ok=st&&(st.state==='granted'||(fromStart&&saved.auto&&st.state==='prompt'));
    if(!ok)return;
    const c=await getPos(10000,true); // always fresh: a cached fix can be from before the drive
    const d=km(c.latitude,c.longitude,saved.lat,saved.lon);
    if(d<2)return;
    const name=await reverseName(c.latitude,c.longitude);
    if(state.place!==saved)return; // the user changed place meanwhile
    const np={name,lat:+c.latitude.toFixed(2),lon:+c.longitude.toFixed(2),auto:true};
    // On opening the app the place always follows the phone (also a place picked by hand), with no question
    if(saved.auto||fromStart){if(name!==saved.name||d>=5){hideBanner();go(np)}return}
    if(d>=5&&name!==saved.name&&name!==locStay){
      showBanner(`<div class="txt">${t('movedQ',{p:esc(name)})}</div><button class="btn" id="bNo">${t('stay')}</button><button class="btn pri" id="bYes">${t('switchYes')}</button>`);
      $('#bYes').onclick=()=>{hideBanner();go(np)};
      $('#bNo').onclick=()=>{locStay=name;hideBanner()};
    }
  }catch(e){}finally{locBusy=false}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)recheckLoc(false)});
function setLocUI(p){$('#locName').textContent=p?p.name:t('pickTitle');$('#locTag').hidden=!(p&&p.auto)}
function showBanner(html){const b=$('#banner');b.innerHTML=html;b.hidden=false}
function hideBanner(){$('#banner').hidden=true}

async function go(p){
  state.place=p;state.data=null;state.obs=null;state.cached=false;state.skill=undefined;state.air=null;state.sea=null;store('mm_place',p);setLocUI(p);
  $('#app').innerHTML=`<div class="loading"><div class="spin"></div>${t('loading')}</div>`;
  await loadPlace(p,false);
}
// quiet: refresh what is on the screen without a spinner; if it fails, the forecast that is already shown stays.
let loadSeq=0,loading=false;
async function loadPlace(p,quiet){
  const my=++loadSeq,mine=()=>my===loadSeq&&state.place===p; // a slower answer for an earlier place (or load) is ignored
  loading=true;state.triedAt=Date.now();
  const obsP=fetchObs(p);if(cardOn('air'))loadAir(p);else state.air=null;if(cardOn('sea'))loadSea(p);else state.sea=null;
  try{
    const d=alignToday(await fetchForecast(p),Date.now());
    if(!mine())return;
    if(!d)throw new Error('no data for today');
    state.data=d;state.cached=false;state.loadedAt=Date.now();
    store('mm_last',{lat:p.lat,lon:p.lon,at:state.loadedAt,data:d});
  }catch(e){
    if(!mine())return;
    if(!quiet||!state.data){
      const last=load('mm_last'),d=last&&km(last.lat,last.lon,p.lat,p.lon)<2?alignToday(last.data,Date.now()):null;
      if(!d){showLoadErr(p);return}
      state.data=d;state.loadedAt=last.at||0;
    }else if(!alignToday(state.data,Date.now())){showLoadErr(p);return}
    state.cached=true;
  }finally{if(my===loadSeq)loading=false}
  render();
  alertsSync();
  const o=await obsP;
  if(!mine())return;
  // one failed answer during a quiet refresh does not take the station away: its last reading stays until it is 2 hours old
  const keep=!o&&quiet&&state.obs?state.obs.cands.map(c=>({...c,age:Math.max(0,Math.round((Date.now()/1000-c.time)/60))})).filter(c=>c.age<=120):[];
  const ob=o||(keep.length?{...state.obs,cands:keep}:null);
  if(ob||quiet){state.obs=ob;render()}
  loadSkill(p,ob);
}
function showLoadErr(p){
  state.data=null;
  $('#app').innerHTML=`<div class="err"><b>${t('loadErr')}</b><br>${t('checkNet')}<br><button class="btn pri" id="reload" style="margin-top:12px">${t('locRetry')}</button></div>`;
  $('#reload').onclick=()=>go(p);
}
// The page can stay open for hours (or come back from the background): refresh when the data is older than 15 minutes,
// and redraw when the local hour or day has changed, so "now" and "today" are always the real ones.
const FRESH_MS=15*60e3;
function keepFresh(){
  const p=state.place;if(document.hidden||!p||loading)return;
  if(!state.data)return;
  // after a failed try, wait 5 minutes before the next one (coming back online tries at once)
  if(Date.now()-(state.loadedAt||0)>FRESH_MS&&Date.now()-(state.triedAt||0)>5*60e3){loadPlace(p,true);return}
  const h=new Date(Date.now()+state.data.utc_offset_seconds*1000).toISOString().slice(0,13);
  if(state.hourKey&&state.hourKey.slice(0,13)!==h&&alignToday(state.data,Date.now()))render();
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)setTimeout(keepFresh,400)}); // after recheckLoc, which may switch place
setInterval(keepFresh,60e3);
addEventListener('online',()=>{const p=state.place;if(!p||loading)return;if(!state.data)go(p);else if(state.cached)loadPlace(p,true)});

// ===== חלון בחירת מיקום: בחירה מרשימה ואישור =====
// A clickable row that also works with a keyboard and a screen reader
function asButton(el,fn,attrs){
  el.setAttribute('role','button');el.tabIndex=0;for(const k in attrs||{})el.setAttribute(k,attrs[k]);
  el.onclick=fn;el.onkeydown=e=>{if(e.target===el&&(e.key==='Enter'||e.key===' ')){e.preventDefault();fn()}};
}
let results=[],selected=null,active=-1,tmr,qid=0;
function lockBg(){document.documentElement.classList.toggle('lock',!!document.querySelector('.ov.show'));syncBack()}
// Back button: every open screen gets a history entry, so Android "back" closes the screen instead of leaving the app
var ovStack=[],ovDepth=0,ovSkip=0,ovFrom={};
document.addEventListener('keydown',e=>{if(e.key!=='Escape'||!ovStack.length)return;const o=document.getElementById(ovStack[ovStack.length-1]),x=o&&o.querySelector('.x');if(x)x.click()});
if(history.state&&history.state.mmov)history.replaceState(null,'',location.href);
function syncBack(){
  const open=[...document.querySelectorAll('.ov.show')].map(e=>e.id);
  ovStack=ovStack.filter(id=>open.includes(id));
  open.forEach(id=>{if(!ovStack.includes(id)){ovStack.push(id);history.pushState({mmov:1},'',location.href);ovDepth++;
    // keyboard and screen reader: focus moves into the screen that opened, and back when it closes
    const e=document.getElementById(id),x=e.querySelector('.x');ovFrom[id]=document.activeElement;if(x&&!e.contains(document.activeElement))x.focus({preventScroll:true})}});
  for(const id in ovFrom)if(!open.includes(id)){const f=ovFrom[id];delete ovFrom[id];if(f&&f.isConnected&&f!==document.body)f.focus({preventScroll:true})}
  const extra=ovDepth-ovStack.length;
  if(extra>0){ovDepth-=extra;ovSkip++;history.go(-extra)}
}
addEventListener('popstate',()=>{
  if(ovSkip>0){ovSkip--;return}
  if(ovDepth>0)ovDepth--;
  const id=ovStack.pop();if(id){const e=document.getElementById(id);if(e)e.classList.remove('show')}
  lockBg();
});
addEventListener('pageshow',lockBg);document.addEventListener('visibilitychange',lockBg);document.addEventListener('click',()=>setTimeout(lockBg,0),true);
function openPicker(){
  $('#ov').classList.add('show');lockBg();selected=null;$('#confirm').classList.remove('show');
  $('#q').value='';renderList(defaultList(),'');setTimeout(()=>$('#q').focus(),50);
}
function closePicker(){$('#ov').classList.remove('show');lockBg()}
function defaultList(){
  const recent=(load('mm_recent')||[]).slice(0,5).map(r=>({...r,recent:true}));
  const pop=LANG==='he'?['פרדס חנה-כרכור','תל אביב-יפו','ירושלים','חיפה','באר שבע','אילת'].map(n=>{const c=CITIES.find(x=>x[0]===n);return {name:c[0],lat:c[1],lon:c[2],sub:c[3]+', ישראל'}}):[];
  const seen=new Set();return [...recent,...pop].filter(x=>{const k=norm(x.name)+Math.round(x.lat*10);if(seen.has(k))return false;seen.add(k);return true});
}
function renderList(items,q){
  results=items;active=-1;
  const Lst=$('#list');
  if(!items.length){Lst.innerHTML=`<div class="hint">${q?t('noResults'):t('typeCity')}</div>`;return}
  Lst.innerHTML=(q?'':`<div class="hint" style="text-align:start;padding:8px 14px">${t('recentPop')}</div>`)+
    items.map((x,i)=>`<button class="opt" data-i="${i}"><span>${x.recent?'🕘':'📍'}</span><span>${esc(x.name)}<small>${esc(x.sub||'')}</small></span><span class="ck">✓</span></button>`).join('');
}
function localMatches(q){
  if(LANG!=='he')return [];
  const n=norm(q);if(!n)return [];
  const s=CITIES.filter(c=>norm(c[0]).startsWith(n)),inc=CITIES.filter(c=>!norm(c[0]).startsWith(n)&&norm(c[0]).includes(n));
  return [...s,...inc].slice(0,8).map(c=>({name:c[0],lat:c[1],lon:c[2],sub:c[3]+', ישראל'}));
}
async function search(q){
  const my=++qid;
  const loc=localMatches(q);
  renderList(loc,q);
  if(q.trim().length<2)return;
  try{
    const r=await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=${LANG}&format=json`);
    const j=await r.json();if(my!==qid)return;
    const api=(j.results||[]).map(x=>({name:x.name,lat:x.latitude,lon:x.longitude,sub:[x.admin1,x.country].filter(Boolean).join(', ')}));
    const all=[...loc];
    api.forEach(a=>{if(!all.some(b=>norm(b.name)===norm(a.name)&&km(a.lat,a.lon,b.lat,b.lon)<5))all.push(a)});
    renderList(all.slice(0,12),q);
  }catch(e){}
}
function choose(i){
  selected=results[i];if(!selected)return;
  document.querySelectorAll('.opt').forEach(o=>o.classList.toggle('sel',+o.dataset.i===i));
  $('#confirmTxt').innerHTML=`${t('switchTo',{p:esc(selected.name)})}<br><small style="color:var(--mut)">${esc(selected.sub||'')}</small>`;
  $('#confirm').classList.add('show');$('#ok').focus();
}
function confirmSel(){
  if(!selected)return;
  const p={name:selected.name,lat:+selected.lat,lon:+selected.lon,sub:selected.sub,auto:!!selected.auto};
  const rec=(load('mm_recent')||[]).filter(r=>!(norm(r.name)===norm(p.name)&&km(r.lat,r.lon,p.lat,p.lon)<5));
  rec.unshift({name:p.name,lat:p.lat,lon:p.lon,sub:p.sub});store('mm_recent',rec.slice(0,5));
  closePicker();hideBanner();go(p);
}
function geoErrText(e){return e&&e.code===1?t('permSteps'):e&&(e.code===2||e.code===3)?t('geoSlow'):t('geoFail')}


// ===== התראות על מזג אוויר חריג (Web Push) =====
const SUB_API='https://maromcyber.com/weather/subscribe.php';
const pushOK=()=>('serviceWorker' in navigator)&&('PushManager' in window)&&('Notification' in window)&&location.protocol==='https:';
function b64uToU8(s){s=s.replace(/-/g,'+').replace(/_/g,'/');s+='='.repeat((4-s.length%4)%4);const r=atob(s);return Uint8Array.from(r,c=>c.charCodeAt(0))}
function alertsMsg(txt,err){const m=$('#alertsMsg');if(!m)return;m.textContent=txt||'';m.classList.toggle('err',!!err)}
async function postSub(body){const r=await fetch(SUB_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return r.json()}
async function currentSub(){if(!pushOK())return null;const reg=await navigator.serviceWorker.ready;return reg.pushManager.getSubscription()}
// Alerts have their own place. It follows the phone's position and small moves, but looking at a far place picked by hand
// does not silently move the alerts there: the user is asked once per place.
const ALERT_NEAR_KM=30;
function alertPlace(){const a=load('mm_alert_place');return a&&Number.isFinite(a.lat)&&Number.isFinite(a.lon)?a:null}
function setAlertPlace(p){
  let tz='UTC';try{tz=(state.place===p&&state.data&&state.data.timezone)||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'}catch(e){}
  const a={name:p.name,lat:q2(p.lat),lon:q2(p.lon),tz};store('mm_alert_place',a);return a;
}
function alertPlaceFor(p){ // the place the alerts are for now, given the place on the screen; asks when it is far from it
  const a=alertPlace();
  if(!a||p.auto||km(a.lat,a.lon,p.lat,p.lon)<ALERT_NEAR_KM)return setAlertPlace(p);
  const key=q2(p.lat)+','+q2(p.lon);
  if(load('mm_alert_no')!==key&&$('#banner').hidden){
    showBanner(`<div class="txt">${t('alertMoveQ',{p:esc(p.name),o:esc(a.name)})}</div><button class="btn" id="bAN">${t('notNow')}</button><button class="btn pri" id="bAY">${t('yesBtn')}</button>`);
    $('#bAN').onclick=()=>{store('mm_alert_no',key);hideBanner()};
    $('#bAY').onclick=()=>{hideBanner();if(state.place===p){setAlertPlace(p);alertsSync(true)}};
  }
  return a;
}
async function sendSub(sub){
  const p=alertPlace()||(state.place&&setAlertPlace(state.place));if(!p||!sub)return false;
  const tz=p.tz||'UTC';
  const j=await postSub({action:'subscribe',subscription:sub.toJSON(),lat:q2(p.lat),lon:q2(p.lon),name:p.name,lang:LANG,imperial:U.imp,tz,...notifPrefs()});
  if(j&&j.ok){store('mm_alerts_sync',{sig:syncSig(p),at:Date.now()});return true}
  return false;
}
const syncSig=p=>[q2(p.lat),q2(p.lon),p.name,LANG,U.imp?1:0,JSON.stringify(notifPrefs())].join('|');
async function alertsEnable(){
  if(!pushOK()){alertsMsg(t('alertsUnsupported'),1);return false}
  if(NP_BLOCKED){showBlocked();return false}
  let perm=await Notification.requestPermission();
  // In the Android app the answer comes from the system dialog, and on the first request the browser can report it
  // a moment late. Re-read the permission briefly before treating it as refused.
  for(let i=0;perm!=='granted'&&i<6;i++){await new Promise(r=>setTimeout(r,500));perm=Notification.permission}
  if(perm!=='granted'){if(IN_APP)showBlocked();else alertsMsg(t('alertsDenied'),1);return false}
  try{
    const reg=await navigator.serviceWorker.ready;
    if(state.place&&!load('mm_alerts'))setAlertPlace(state.place); // turned on now: for the place on the screen
    let sub=await reg.pushManager.getSubscription();
    if(!sub){const k=await (await fetch(SUB_API+'?key=1')).json();sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64uToU8(k.key)})}
    if(!(await sendSub(sub)))throw new Error('server');
    if(load('mm_unsub_pending')===sub.endpoint)store('mm_unsub_pending',null); // re-enabled on the same subscription: nothing to delete
    store('mm_alerts',true);return true;
  }catch(e){alertsMsg(t('alertsErr'),1);return false}
}
// Turning alerts off must really delete the server copy. If the server cannot be reached, the endpoint is kept in
// mm_unsub_pending and the deletion is retried on every app start. The browser subscription is removed only after the server confirmed.
async function serverUnsub(endpoint){
  try{const j=await postSub({action:'unsubscribe',endpoint});return !!(j&&j.ok)}catch(e){return false}
}
async function alertsDisable(){
  store('mm_alerts',false);store('mm_alerts_sync',null);
  let done=true;
  try{
    const sub=await currentSub();
    if(sub){
      if(await serverUnsub(sub.endpoint)){store('mm_unsub_pending',null);await sub.unsubscribe()}
      else{store('mm_unsub_pending',sub.endpoint);done=false}
    }
  }catch(e){}
  return done;
}
async function alertsPending(){ // on startup: finish a deletion that failed earlier
  const ep=load('mm_unsub_pending');if(!ep||!pushOK())return;
  try{
    const sub=await currentSub();
    if(load('mm_alerts')&&sub&&sub.endpoint===ep){store('mm_unsub_pending',null);return}
    if(!(await serverUnsub(ep)))return;
    store('mm_unsub_pending',null);
    if(sub&&sub.endpoint===ep&&!load('mm_alerts'))await sub.unsubscribe();
  }catch(e){}
}
async function alertsSync(force){ // update location, language and units on the server when they changed, and at most once every 7 days otherwise (keeps the subscription from expiring)
  if(!load('mm_alerts')||!state.place)return;
  const p=alertPlaceFor(state.place);
  const last=load('mm_alerts_sync');
  if(!force&&last&&last.sig===syncSig(p)&&Date.now()-last.at<7*864e5)return;
  try{const sub=await currentSub();if(!sub)return;
    // a registration the server already removed as dead must not be sent again: make a new one
    if(last&&Notification.permission==='granted'&&await subGone(sub)){await renewSub(sub);return}
    await sendSub(sub)}catch(e){}
}
// The push service can drop a registration while the phone still holds it; the server then removes it and nothing arrives.
// True only when the server clearly answers that it does not know this registration (never on a network error).
async function subGone(sub){try{const j=await postSub({action:'check',endpoint:sub.endpoint});return !!(j&&j.ok&&j.known===false)}catch(e){return false}}
let renewing=null;
function renewSub(old){
  return renewing||(renewing=(async()=>{
    const cur=await currentSub();if(cur&&cur.endpoint!==old.endpoint)return true; // already renewed
    if(cur)await cur.unsubscribe();
    return alertsEnable();
  })().catch(()=>false).finally(()=>{renewing=null}));
}
// The server allows one test a minute. Instead of letting the user hit that limit (an error message),
// the button simply stays disabled for that minute after a test is sent.
let testLockUntil=0;
function lockTest(){
  testLockUntil=Date.now()+61000;const b=$('#alertsTest');if(b)b.disabled=true;
  setTimeout(()=>{const x=$('#alertsTest');if(x&&Date.now()>=testLockUntil)x.disabled=false},61000);
}
async function sendTest(fresh){
  if(Date.now()<testLockUntil)return;
  const b=$('#alertsTest');b.disabled=true;alertsMsg(t('aWorking'));
  try{
    let sub=await currentSub();
    // subscription lost, or the phone's notification permission was reset (e.g. the app was reinstalled from Google Play):
    // ask again and renew, instead of sending a test the phone will silently drop
    if(!sub||Notification.permission!=='granted'){if(!(await alertsEnable()))return;sub=await currentSub()}
    let j=await postSub({action:'test',endpoint:sub.endpoint}).catch(()=>null);
    if(j&&j.error==='not_found'){await sendSub(sub);j=await postSub({action:'test',endpoint:sub.endpoint}).catch(()=>null)}
    if(j&&(j.status===404||j.status===410)){ // the push service dropped this subscription (common after an app reinstall/update): make a fresh one
      await postSub({action:'unsubscribe',endpoint:sub.endpoint}).catch(()=>{});
      try{await sub.unsubscribe()}catch(e){}
      if(!(await alertsEnable()))return;
      sub=await currentSub();j=sub?await postSub({action:'test',endpoint:sub.endpoint,retry:1}).catch(()=>null):null;
    }
    if(j&&j.ok){alertsMsg(t(fresh?'aOnSent':'aSent',{p:(alertPlace()||state.place||{}).name||''}));askArrived();lockTest()}
    else if(j&&j.error==='too_soon'){alertsMsg(t('aSent'));askArrived();lockTest()} // a test went out less than a minute ago: no error, just wait for it
    else alertsMsg(t('aFail')+(j&&j.status?` (${j.status})`:''),1);
  }catch(e){alertsMsg(t('aFail'),1)}
  finally{b.disabled=Date.now()<testLockUntil}
}
// After a test is sent, ask whether it arrived. The page cannot see whether Android displayed it,
// so on "no" the user gets the exact steps to turn notifications on (app or browser).
function showBlocked(){ // only in the exact state: notifications off and Android will not ask again
  const f=$('#alertsFix');if(f){f.href=NOTIF_SETTINGS;f.hidden=false}
  alertsMsg(t('aBlockedApp'),1);
}
let askTimer=null;
// Inside the Android app the page opens tahazit://notifications: the app (2.1.3+) shows Android's permission
// dialog in the foreground, or opens Tahazit's notification screen when the dialog can no longer be shown.
// On an older app version Chrome cannot find that screen and opens the app's Google Play page instead (update).
const IN_APP=!!APK_VER;
function askArrived(){
  const box=$('#alertsAsk');if(!box)return;box.hidden=true;clearTimeout(askTimer);
  askTimer=setTimeout(()=>{box.hidden=false},6000);
}
async function answerArrived(yes){
  const box=$('#alertsAsk');if(box)box.hidden=true;clearTimeout(askTimer);
  if(yes){alertsMsg(t('aWorksOk'));return}
  // "No": the app opens what is needed itself, the user is never told to go through settings menus.
  if(IN_APP){alertsMsg('');const f=$('#alertsFix');if(f){f.href=NOTIF_SETTINGS;f.hidden=false;f.click()}return}
  // Website in a browser: ask the browser for the permission again (shows its own dialog when it still can).
  if(pushOK()&&Notification.permission!=='granted'){const ok=await alertsEnable();if(ok)await sendTest(true);return}
  alertsMsg(t('aFixWeb'),1); // browser only: the site cannot open the browser's settings
}
async function alertsHeal(){ // on startup: if alerts are on but the phone lost its subscription, or the server removed it as dead, renew it quietly
  if(!load('mm_alerts')||!pushOK())return;
  try{const sub=await currentSub();
    if(sub){if(Notification.permission==='granted'&&await subGone(sub))await renewSub(sub);return}
    if(Notification.permission==='granted'){await alertsEnable()}else{store('mm_alerts',false)}}catch(e){}
}
function alertsUI(){
  // alerts count as on only while the phone still allows notifications (a reinstall resets that permission)
  const on=!!load('mm_alerts')&&pushOK()&&Notification.permission==='granted';const tg=$('#alertsTgl');if(!tg)return;
  tg.checked=on&&!NP_BLOCKED;$('#alertsTest').hidden=!on||NP_BLOCKED;const f=$('#alertsFix');if(f)f.hidden=true;
  if(NP_BLOCKED&&load('mm_alerts')){showBlocked();return}
  if(on&&state.place)alertsMsg(t('alertsOn',{p:(alertPlace()||state.place).name}));else if(!pushOK())alertsMsg(t('alertsUnsupported'),1);else alertsMsg('');
  notifUI();
}

// ===== הגדרות =====
function openSettings(){
  const pl=load('mm_lang')||'auto',pu=load('mm_units')||'auto';
  $('#selLang').innerHTML=`<option value="auto">${t('langAuto')}</option>`+L.map(l=>`<option value="${l}">${LANG_NAMES[l]}</option>`).join('');
  $('#selUnits').innerHTML=`<option value="auto">${t('unitsAuto')}</option><option value="metric">${t('metric')}</option><option value="imperial">${t('imperial')}</option>`;
  $('#selLang').value=pl;$('#selUnits').value=pu;
  $('#aboutBox').innerHTML=aboutHTML();
  $('#ovS').classList.add('show');lockBg();alertsUI();dayUI();
}
function closeSettings(){$('#ovS').classList.remove('show');lockBg();const a=$('#alertsAsk');if(a)a.hidden=true;clearTimeout(askTimer)}

function applyStatic(){
  document.querySelectorAll('[data-i18n]').forEach(el=>el.textContent=t(el.dataset.i18n));
  document.querySelectorAll('[data-tp]').forEach(el=>el.placeholder=t(el.dataset.tp));
  document.querySelectorAll('[data-ta]').forEach(el=>el.setAttribute('aria-label',t(el.dataset.ta)));
  $('#credit').innerHTML=`<div class="made">👤 ${t('builtBy')}</div>
    <div style="margin-top:10px">${t('dataCredit',{l:'<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a>'}).replace('CC BY 4.0','<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>')}</div>
    <div>${t('modNote')}</div>
    <div>${t('geoCredit').replace('CC BY 4.0','<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>')}</div>
    <div>${t('obsCredit')}</div><div>${t('imsDisc')}</div><div>${t('disclaimer')}</div><div><a class="pp" href="privacy.html">${t('privacy')}</a></div>`;
}

function rerenderAll(){
  applyPrefs();applyStatic();
  if(state.place)setLocUI(state.place);
  if(state.data)render();
}

function wire(){
  wireV2();wireSheets();
  $('#locBtn').addEventListener('click',openPicker);
  $('#close').addEventListener('click',closePicker);
  $('#ov').addEventListener('click',e=>{if(e.target.id==='ov')closePicker()});
  $('#q').addEventListener('input',e=>{
    selected=null;$('#confirm').classList.remove('show');
    clearTimeout(tmr);const v=e.target.value.trim();
    if(!v){renderList(defaultList(),'');return}
    tmr=setTimeout(()=>search(v),250);
  });
  $('#q').addEventListener('keydown',e=>{
    const opts=[...document.querySelectorAll('.opt')];
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!opts.length)return;
      active=(active+(e.key==='ArrowDown'?1:-1)+opts.length)%opts.length;
      opts.forEach((o,i)=>o.classList.toggle('act',i===active));opts[active].scrollIntoView({block:'nearest'})}
    if(e.key==='Enter'){e.preventDefault();if(selected)return confirmSel();if(opts.length){selected=results[active>=0?+opts[active].dataset.i:+opts[0].dataset.i];$('#q').blur();confirmSel()}}
  });
  // A tap on a place switches at once, with no extra confirm step: on phones the confirm bar could sit under the keyboard.
  const pickNow=i=>{selected=results[i];if(!selected)return;$('#q').blur();confirmSel()};
  $('#list').addEventListener('click',e=>{const b=e.target.closest('.opt');if(b)pickNow(+b.dataset.i)});
  $('#ok').addEventListener('click',confirmSel);
  $('#back').addEventListener('click',()=>{selected=null;$('#confirm').classList.remove('show');document.querySelectorAll('.opt').forEach(o=>o.classList.remove('sel'));$('#q').focus()});
  $('#geo').addEventListener('click',async()=>{
    const b=$('#geo');
    if(APP_LOC){appLocStart(b);return} // synchronously, inside the tap: Chrome opens apps only from a user action
    if(await geoState()==='denied'){$('#list').innerHTML=`<div class="hint">${t('permSteps')}</div>`;return}
    b.disabled=true;b.textContent=t('detecting');
    await geoDiagStart();
    try{
      const c=await getPos();const name=await reverseName(c.latitude,c.longitude);
      selected={name,lat:+c.latitude.toFixed(2),lon:+c.longitude.toFixed(2),sub:t('detectedSub'),auto:true};
      results=[selected];renderList(results,'x');choose(0);
    }catch(e){$('#list').innerHTML=`<div class="hint">${geoErrText(e)}${geoDiagHtml()}</div>`}
    finally{b.disabled=false;b.textContent=t('detectBtn')}
  });
  $('#gear').addEventListener('click',openSettings);
  $('#closeS').addEventListener('click',closeSettings);
  $('#ovS').addEventListener('click',e=>{if(e.target.id==='ovS')closeSettings()});
  $('#selLang').addEventListener('change',e=>{store('mm_lang',e.target.value);rerenderAll();openSettings();alertsSync()});
  $('#selUnits').addEventListener('change',e=>{store('mm_units',e.target.value);rerenderAll();openSettings();alertsSync()});
  $('#alertsTgl').addEventListener('change',async e=>{
    const tg=e.target;tg.disabled=true;
    if(tg.checked){
      alertsMsg(t('aWorking'));
      const ok=await alertsEnable();tg.checked=ok;
      if(ok){$('#alertsTest').hidden=false;notifUI();await sendTest(true)}
    }else{const ok=await alertsDisable();alertsMsg(t(ok?'aOff':'aOffPending'))}
    tg.disabled=false;notifUI();
  });
  $('#alertsTest').addEventListener('click',()=>sendTest(false));
  $('#aYes').addEventListener('click',()=>answerArrived(true));
  $('#aNo').addEventListener('click',()=>answerArrived(false));
  $('#doneS').addEventListener('click',closeSettings);
}

// ===== הפעלה =====
// Offer once to follow the user's location (the permission prompt comes from tapping "yes")
async function askFollow(){
  const st=await geoState();if(st==='granted'||st==='denied'||!navigator.geolocation)return;
  showBanner(`<div class="txt">${t('askLocQ')}</div><button class="btn" id="bLN">${t('notNow')}</button><button class="btn pri" id="bLY">${t('useLoc')}</button>`);
  $('#bLN').onclick=()=>{store('mm_askloc_done',1);hideBanner()};
  $('#bLY').onclick=async()=>{
    store('mm_askloc_done',1);const b=$('#bLY');b.disabled=true;b.textContent=t('detecting');
    try{const c=await getPos();const name=await reverseName(c.latitude,c.longitude);hideBanner();
      go({name,lat:+c.latitude.toFixed(2),lon:+c.longitude.toFixed(2),auto:true})}
    catch(e){showBanner(`<div class="txt">${geoErrText(e)}</div><button class="btn pri" id="bLOk">${t('done')}</button>`);$('#bLOk').onclick=hideBanner}
  };
}
async function init(){
  applyPrefs();applyStatic();wire();setTimeout(()=>alertsPending().then(alertsHeal),3000);
  const saved=load('mm_place'),H=APP_HASH;
  if(H&&H.lat!=null){applyAppLoc(H,saved);return}
  if(H&&H.err&&H.via==='btn'){ // "detect" did not get a position: say why, with the diagnostics line
    if(saved)go(saved);else{setLocUI(null);$('#app').innerHTML=''}
    openPicker();showAppLocFix(H.err);
    return;
  }
  if(saved){
    go(saved);
    if(APP_LOC)return; // the app already looked for the position when it opened
    recheckLoc(true);
    if(!saved.auto&&!load('mm_askloc_done'))setTimeout(askFollow,1500);
    return;
  }
  if(APP_LOC){ // first start without a position from the app (location off or no fix within 4 s)
    setLocUI(null);
    $('#app').innerHTML=`<div class="card" style="text-align:center"><div style="font-size:34px">📍</div><b>${t('cantLocate')}</b><p class="sub" style="margin:6px 0 12px">${t('geoNA')} ${t('pickFromList')}</p><button class="btn pri" id="pick">${t('pickTitle')}</button></div>`;
    $('#pick').onclick=openPicker;
    return;
  }
  $('#locName').textContent=t('locating');
  $('#app').innerHTML=`<div class="loading"><div class="spin"></div>${t('locating')}</div>`;
  try{
    const c=await getPos();
    const name=await reverseName(c.latitude,c.longitude);
    if(state.place)return; // a place was picked by hand while the phone was still looking
    go({name,lat:+c.latitude.toFixed(2),lon:+c.longitude.toFixed(2),auto:true});
    showBanner(`<div class="txt">${t('detectedQ',{p:esc(name)})}</div><button class="btn" id="bChg">${t('otherPlace')}</button><button class="btn pri" id="bOk">${t('yesBtn')}</button>`);
    $('#bOk').onclick=hideBanner;$('#bChg').onclick=()=>{hideBanner();openPicker()};
  }catch(e){
    if(state.place)return;
    setLocUI(null);
    $('#app').innerHTML=`<div class="card" style="text-align:center"><div style="font-size:34px">📍</div><b>${t('cantLocate')}</b><p class="sub" style="margin:6px 0 12px">${e&&e.code===1?t('permShort'):t('geoNA')} ${t('pickFromList')}</p><button class="btn pri" id="pick">${t('pickTitle')}</button></div>`;
    $('#pick').onclick=openPicker;
  }
}
if('serviceWorker' in navigator&&location.protocol==='https:'){navigator.serviceWorker.register('sw.js').catch(()=>{})}
init();

