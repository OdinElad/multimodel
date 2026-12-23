// ===== Insights engine (daily-life features, 15.12.2026) =====
// One engine, two consumers: the app computes its cards from data it already downloaded, and the server computes
// only what notifications need. Thresholds are shared through server/rules.json (embedded by build.py as RULES).
// Each insight: id, icon, label (i18n key), compute(P) -> {lvl:'hi'|'lt'|'md'|'lo', word, text} or null when it has nothing to say.
// lvl colours: hi = yes (green), lt = likely (light orange), md = maybe (orange), lo = no (red).
const INS=[];
function insight(def){INS.push(def)}

// Which cards the user shows. Stored on the device only (localStorage mm_cards); unset = the default of rules.json.
function cardIds(){return Object.keys(RULES.cards).filter(id=>RULES.cards[id].ready)}
function cardOn(id){const c=RULES.cards[id];if(!c||!c.ready)return false;const st=load('mm_cards')||{};return id in st?!!st[id]:Array.isArray(c.default)?c.default.includes(LANG):!!c.default}
function setCard(id,on){const st=load('mm_cards')||{};st[id]=!!on;store('mm_cards',st)}

// Notification topics and the two summaries. Stored on the device and sent with the subscription.
function topicIds(){return Object.keys(RULES.topics).filter(id=>RULES.topics[id].ready)}
function topicsChosen(){const st=load('mm_topics');return Object.keys(RULES.topics).filter(id=>st&&id in st?!!st[id]:!!RULES.topics[id].default)}
function setTopic(id,on){const st=load('mm_topics')||{};st[id]=!!on;store('mm_topics',st)}
function sumOn(ch){const st=load('mm_sum')||{};return ch in st?!!st[ch]:!!RULES.summary[ch].default}
function setSum(ch,on){const st=load('mm_sum')||{};st[ch]=!!on;store('mm_sum',st)}
function quietHours(){const q=load('mm_quiet');return q&&Number.isInteger(q.f)&&Number.isInteger(q.t)?q:{f:RULES.quiet.from,t:RULES.quiet.to}}
function notifPrefs(){const q=quietHours();return {topics:topicsChosen(),eve:sumOn('eve'),morn:sumOn('morn'),qf:q.f,qt:q.t}}

// Shared helpers for insights
function _rs(P,i){return hourStats(P,i,'precipitation',RULES.rain_mm_h)}
function _tm(P,i){return hourStats(P,i,'temperature_2m',-999).mean}
function _wn(P,i){return hourStats(P,i,'wind_speed_10m',-999).mean}
function _hr(P,i){return +P.H.time[i].slice(11,13)}

insight({id:'laundry',icon:'🧺',label:'laundry',compute(P){
  const R=RULES.laundry,T=P.H.time,base=_hr(P,P.ni)<R.after_h?0:24,lab=base?t('tomorrow'):t('today');
  let maj=0,minr=0,wmax=0;
  for(let i=Math.max(P.ni,base+R.from_h);i<Math.min(base+R.to_h,T.length);i++){const s=_rs(P,i);if(majority(s))maj++;else if(s.k>=1)minr++;wmax=Math.max(wmax,_wn(P,i)||0)}
  return maj?{lvl:'lo',word:t('no'),text:t('laundryNo',{d:lab})}:
    minr?{lvl:'md',word:t('maybe'),text:t('laundryMaybe',{d:lab})}:
    {lvl:'hi',word:t('yes'),text:t('laundryYes',{d:lab})+(wmax>=R.windy_kmh?t('windyAdd'):'')};
}});

// Colour by how many models forecast rain at the chosen hour: 0 green, 1 light orange, 2 or more (no majority) orange
insight({id:'run',icon:'🏃',label:'run',compute(P){
  const R=RULES.run,T=P.H.time;let best=-1,bs=1e9;
  for(let i=P.ni;i<Math.min(P.ni+24,T.length);i++){
    if(_hr(P,i)<R.from_h||_hr(P,i)>R.to_h)continue;const s=_rs(P,i);if(majority(s))continue;
    const x=_tm(P,i),w=_wn(P,i)||0;if(x==null)continue;
    const sc=Math.abs(x-R.ideal_c)+w/R.wind_div+s.k*R.rain_model_penalty;if(sc<bs){bs=sc;best=i}}
  if(best<0)return {lvl:'lo',word:t('no'),text:t('runNo')};
  const rb=_rs(P,best),txt=t('runYes',{d:dph(P,best),t:fmtH(T[best]),v:fT(_tm(P,best)),w:fW(_wn(P,best)||0)});
  return rb.k===0?{lvl:'hi',word:t('yes'),text:txt}:{lvl:rb.k===1?'lt':'md',word:rb.k===1?t('likely'):t('maybe'),text:txt+t('runRainK',{k:rb.k,n:rb.n})};
}});

insight({id:'garden',icon:'🌱',label:'garden',compute(P){
  const R=RULES.garden,T=P.H.time;let sum=0,mh=0,tmin=Infinity;
  for(let i=P.ni;i<Math.min(P.ni+R.hours,T.length);i++){sum+=hourStats(P,i,'precipitation',0).mean||0;if(majority(_rs(P,i)))mh++;const x=_tm(P,i);if(x!=null&&x<tmin)tmin=x}
  return tmin<=R.frost_c?{lvl:'lo',word:t('no'),text:t('gardenFrost',{v:fT(tmin)})}:
    sum>=R.much_mm&&mh?{lvl:'lo',word:t('no'),text:t('gardenNo',{v:fR(sum)})}:
    sum>=R.some_mm?{lvl:'md',word:t('little'),text:t('gardenLittle',{v:fR(sum)})}:
    {lvl:'hi',word:t('yes'),text:t('gardenYes')};
}});

// ===== Stage 4 (15.12.2026): home. Solar water heater, airing the home, sleep comfort =====
function _md(P,i,key){const v=P.models.map(m=>(pick(P.H,key,m.id)||[])[i]).filter(x=>x!=null).sort((a,b)=>a-b);return v.length?v[Math.floor((v.length-1)/2)]:null}

insight({id:'boiler',icon:'♨️',label:'boiler',compute(P){
  const R=RULES.boiler,T=P.H.time,day=_hr(P,P.ni)<R.switch_h?0:1,d=T[day*24]?T[day*24].slice(0,10):null;if(!d)return null;
  let wh=0,n=0;for(let i=day*24;i<day*24+24&&i<T.length;i++){const v=_md(P,i,'shortwave_radiation');if(v!=null){wh+=v;n++}}
  if(n<20)return null;const k=Math.round(wh/100)/10,v=k.toFixed(1),l0=day?t('tomorrow'):t('today'),lab=l0.charAt(0).toUpperCase()+l0.slice(1); // compare what is shown
  return k>=R.good_kwh?{lvl:'hi',word:t('yes'),text:t('boilerYes',{d:lab,v})}:k>=R.some_kwh?{lvl:'md',word:t('maybe'),text:t('boilerMaybe',{d:lab,v})}:{lvl:'lo',word:t('no'),text:t('boilerNo',{d:lab,v})};
}});

insight({id:'vent',icon:'🪟',label:'vent',compute(P){
  const R=RULES.vent,T=P.H.time,end=Math.min(P.ni+24,T.length),hrs=[];
  for(let i=P.ni;i<end;i++){const x=_tm(P,i);if(x==null)continue;hrs.push({i,x,dry:!majority(_rs(P,i)),h:_hr(P,i)})}
  if(!hrs.length)return null;
  const day=hrs.filter(o=>o.h>=R.from_h&&o.h<R.to_h),mx=Math.max(...hrs.map(o=>o.x)),mean=day.length?day.reduce((a,o)=>a+o.x,0)/day.length:mx;
  const hot=mx>=R.hot_max_c,cold=!hot&&mean<R.cold_mean_c,pool=hot?hrs:day;
  let best=null;for(let k=0;k+R.hours<=pool.length;k++){const w=pool.slice(k,k+R.hours);if(w.some(o=>!o.dry)||w[R.hours-1].i-w[0].i!==R.hours-1)continue;
    const a=w.reduce((s,o)=>s+o.x,0)/R.hours;if(!best||(hot?a<best.a:a>best.a))best={a,i:w[0].i}}
  if(!best)return {lvl:'lo',word:t('no'),text:t('ventRain')};
  const a=T[best.i],b=T[best.i+R.hours]||T[best.i+R.hours-1],dp=_md(P,best.i,'dew_point_2m');
  const hum=dp!=null&&dp>=R.humid_dp_c?t('ventHumid'):'';
  if(!hot&&!cold)return {lvl:'hi',word:t('yes'),text:t('ventMild',{v:fT(mean)})+hum};
  return {lvl:'hi',word:fmtH(a),text:t(hot?'ventCool':'ventWarm',{d:dph(P,best.i),a:fmtH(a),b:fmtH(b),v:fT(best.a)})+hum};
}});

insight({id:'sleep',icon:'🛏️',label:'sleep',compute(P){
  const R=RULES.sleep,T=P.H.time,h=_hr(P,P.ni);
  // tonight: from 22:00 today to 06:00 tomorrow; after midnight, the rest of this night
  const st=h<R.to_h?P.ni:Math.max(P.ni,Math.floor(P.ni/24)*24+R.from_h),en=h<R.to_h?Math.floor(P.ni/24)*24+R.to_h:Math.floor(P.ni/24)*24+24+R.to_h;
  let ts=0,ds=0,n=0,nd=0;for(let i=st;i<en&&i<T.length;i++){const x=_tm(P,i),d=_md(P,i,'dew_point_2m');if(x!=null){ts+=x;n++}if(d!=null){ds+=d;nd++}}
  if(n<3)return null;const tm=ts/n,dp=nd?ds/nd:null,v=fT(tm);
  if(dp!=null&&dp>=R.muggy_dp_c)return {lvl:'md',word:t('slMuggy'),text:t('sleepMuggy',{v,dp:fT(dp)})};
  if(tm>=R.warm_c)return {lvl:'md',word:t('slWarm'),text:t('sleepWarm',{v})};
  if(tm<R.cold_c)return {lvl:'lt',word:t('slCold'),text:t('sleepCold',{v})};
  return {lvl:'hi',word:t('slGood'),text:t('sleepOk',{v})};
}});

// ===== Stage 5 (15.12.2026): outdoors. Hike, driving, what to wear, car wash, frost, air pressure, sky, mosquitoes =====
// Same thresholds as the server (rules.json). Snow, ice and thunder by a strict majority of the models, as in the safety alerts.
// Numbers with units kept left to right inside Hebrew and Arabic lines ("15°" not "°15", "1012 hPa" not "hPa 1012")
// A Hebrew or Arabic unit already reads in the right order by itself ("0.5 מ'"), and would be turned around
function _l(x){return /[\u0590-\u06ff]/.test(x)?x:'\u2066'+x+'\u2069'}
function _cap(x){return x.charAt(0).toUpperCase()+x.slice(1)}
// Models at hour i for which f(value of each key...) holds: {n, k}
function _cnt(P,i,keys,f){let n=0,k=0;for(const m of P.models){const v=keys.map(key=>(pick(P.H,key,m.id)||[])[i]);if(v.some(x=>x==null))continue;n++;if(f(...v))k++}return {n,k}}
function _ice(P,i){const S=RULES.safety;return majority(_cnt(P,i,['temperature_2m','dew_point_2m','precipitation'],(x,d,p)=>(x<=S.ice_c&&p>=S.ice_wet_mm)||(x<=S.ice_frost_c&&x-d<=S.ice_spread_c)))}
function _fog(P,i){const R=RULES.drive;return majority(_cnt(P,i,['temperature_2m','dew_point_2m','wind_speed_10m'],(x,d,w)=>x-d<=R.fog_spread_c&&w<R.fog_wind_kmh))}
function _thunder(P,i){return majority(hourStats(P,i,'weather_code',RULES.safety.thunder_code))}
// Day window [from_h, to_h) of today (from now) or tomorrow: {a, b, day}
function _win(P,from,to,sw){const h=_hr(P,P.ni),day=h<sw?0:1;return {a:Math.max(day?0:P.ni,day*24+from),b:Math.min(day*24+to,P.H.time.length),day}}
function _dlab(day){return _cap(day?t('tomorrow'):t('today'))}

insight({id:'hike',icon:'🥾',label:'cq_hike',compute(P){
  const R=RULES.hike;let w=_win(P,R.from_h,R.to_h,R.switch_h);if(w.b-w.a<4)w=_win(P,R.from_h,R.to_h,-1);
  if(w.b-w.a<4)return null;const d=_dlab(w.day);let rain=0,ts=[],g=0,th=false;
  for(let i=w.a;i<w.b;i++){if(majority(_rs(P,i)))rain++;if(_thunder(P,i))th=true;const x=_md(P,i,'temperature_2m');if(x!=null)ts.push(x);const y=_md(P,i,'wind_gusts_10m');if(y!=null)g=Math.max(g,y)}
  if(!ts.length)return null;const mean=ts.reduce((a,b)=>a+b,0)/ts.length,v=_l(fT(mean));
  if(th)return {lvl:'lo',word:t('no'),text:t('hkStorm',{d})};
  if(rain)return {lvl:'lo',word:t('no'),text:t('hkRain',{d})};
  if(mean>R.max_c)return {lvl:'md',word:t('maybe'),text:t('hkHot',{d,v})};
  if(mean<R.min_c)return {lvl:'md',word:t('maybe'),text:t('hkCold',{d,v})};
  if(g>=R.gust_kmh)return {lvl:'md',word:t('maybe'),text:t('hkWind',{d,w:_l(fW(g))})};
  return {lvl:'hi',word:t('yes'),text:t('hkYes',{d,v})};
}});

insight({id:'drive',icon:'🚗',label:'cq_drive',compute(P){
  const R=RULES.drive,T=P.H.time,end=Math.min(P.ni+R.hours,T.length),first={};
  const tests=[['drSnow',i=>majority(hourStats(P,i,'snowfall',0.1)),'lo'],['drIce',i=>_ice(P,i),'lo'],['drFog',i=>_fog(P,i),'md'],
    ['drRain',i=>majority(hourStats(P,i,'precipitation',R.heavy_mm_h)),'md'],['drGust',i=>majority(hourStats(P,i,'wind_gusts_10m',R.gust_kmh)),'md']];
  for(let i=P.ni;i<end;i++)for(const [k,f] of tests)if(!(k in first)&&f(i))first[k]=i;
  const hit=tests.filter(x=>x[0] in first);
  if(!hit.length)return {lvl:'hi',word:t('okW'),text:t('drOk',{h:R.hours})};
  const lo=hit.some(x=>x[2]==='lo');
  return {lvl:lo?'lo':'md',word:t(lo?'cautionW':'attnW'),text:hit.map(([k])=>t(k,{d:dph(P,first[k]),t:fmtH(T[first[k]])})).join(' ')};
}});

insight({id:'wear',icon:'👕',label:'cq_wear',compute(P){
  const R=RULES.wear;let w=_win(P,R.from_h,R.to_h,R.switch_h);if(w.b-w.a<2)w=_win(P,R.from_h,R.to_h,-1);
  let s=0,n=0,rain=false,wn=0;for(let i=w.a;i<w.b;i++){const x=_md(P,i,'apparent_temperature');if(x!=null){s+=x;n++}if(majority(_rs(P,i)))rain=true;const y=_md(P,i,'wind_speed_10m');if(y!=null)wn=Math.max(wn,y)}
  if(!n)return null;const v=s/n,b=R.bands.filter(x=>v>=x).length;
  return {lvl:'hi',word:fT(v),text:t('wearTx',{d:_dlab(w.day),v:_l(fT(v)),c:t('wear'+b)})+(rain?t('wearUmb'):'')+(wn>=R.wind_kmh?t('wearWind'):'')};
}});

insight({id:'carwash',icon:'🚿',label:'cq_carwash',compute(P){
  const T=P.H.time,end=Math.min(P.ni+RULES.carwash.days*24,T.length);let r=-1;
  for(let i=P.ni;i<end;i++)if(majority(_rs(P,i))){r=i;break}
  if(r<0)return {lvl:'hi',word:t('yes'),text:t('cwYes',{n:RULES.carwash.days})};
  const x={d:dph(P,r),t:fmtH(T[r])};
  return r-P.ni<24?{lvl:'lo',word:t('no'),text:t('cwNo',x)}:{lvl:'md',word:t('maybe'),text:t('cwMaybe',x)};
}});

insight({id:'frost',icon:'❄️',label:'cq_frost',compute(P){
  const R=RULES.frost,h=_hr(P,P.ni),base=Math.floor(P.ni/24)*24;
  const a=h<R.to_h?P.ni:Math.max(P.ni,base+R.from_h),b=Math.min(h<R.to_h?base+R.to_h:base+24+R.to_h,P.H.time.length);
  let lo=null,at=-1;for(let i=a;i<b;i++){const x=_md(P,i,'temperature_2m');if(x!=null&&(lo==null||x<lo)){lo=x;at=i}}
  if(lo==null)return null;const x={v:_l(fT(lo)),t:fmtH(P.H.time[at])};
  return lo<=R.frost_c?{lvl:'lo',word:t('frW'),text:t('frYes',x)}:lo<=R.near_c?{lvl:'md',word:t('maybe'),text:t('frNear',x)}:{lvl:'hi',word:t('frNoW'),text:t('frNo',x)};
}});

insight({id:'pressure',icon:'🧭',label:'cq_pressure',compute(P){
  const R=RULES.pressure,j=Math.min(P.ni+R.hours,P.H.time.length-1),p0=_md(P,P.ni,'pressure_msl'),p1=_md(P,j,'pressure_msl');
  if(p0==null||p1==null)return null;const dd=p1-p0,v=Math.round(Math.abs(dd)),p=_l(Math.round(p0)+' hPa'),x={v,p,h:j-P.ni},L=o=>({...o,text:o.text.replace(v+' hPa',_l(v+' hPa'))});
  if(Math.abs(dd)<R.steady_hpa)return L({lvl:'hi',word:t('prSteadyW'),text:t('prFlat',x)});
  const sharp=Math.abs(dd)>=R.sharp_hpa;
  return L({lvl:sharp?'md':'hi',word:t(dd<0?'prFallW':'prRiseW'),text:t(dd<0?(sharp?'prDownS':'prDown'):(sharp?'prUpS':'prUp'),x)});
}});

insight({id:'sky',icon:'🌅',label:'cq_sky',compute(P){
  const R=RULES.sky,D=P.D||{},now=P.H.time[P.ni];let ss=null,day=0;
  for(day=0;day<2&&!ss;day++)for(const m of MODELS){const a=pick(D,'sunset',m.id);if(a&&a[day]&&a[day]>now){ss=a[day];break}}
  if(!ss)return null;day--;const sm=Date.parse(ss+':00Z'),g=new Date(sm-R.golden_min*6e4).toISOString().slice(0,16);
  let text=t('skyGold',{d:day?t('tomorrow'):t('today'),a:fmtH(g),b:fmtH(ss)}),lvl='hi',word=fmtH(g);
  // stars: tonight from_h to to_h (or the rest of this night), median cloud cover
  const h=_hr(P,P.ni),base=Math.floor(P.ni/24)*24,a=h<R.to_h?P.ni:Math.max(P.ni,base+R.from_h),b=Math.min(h<R.to_h?base+R.to_h:base+24+R.to_h,P.H.time.length);
  let s=0,n=0;for(let i=a;i<b;i++){const c=_md(P,i,'cloud_cover');if(c!=null){s+=c;n++}}
  if(n){const c=s/n;text+=t(c<=R.clear_pct?'skyClear':c<=R.part_pct?'skyPart':'skyCloudy');
    if(c<=R.part_pct){const mp=moonPhase(Date.now());if(mp.lit>R.moon_lit)text+=t('skyMoon',{l:mp.lit})}}
  return {lvl,word,text};
}});

insight({id:'mosquito',icon:'🦟',label:'cq_mosquito',compute(P){
  const R=RULES.mosquito;let w=_win(P,R.from_h,R.to_h,R.to_h);if(w.b-w.a<2)w=_win(P,R.from_h,R.to_h,-1);
  let ts=0,ws=0,ds=0,n=0;for(let i=w.a;i<w.b;i++){const x=_md(P,i,'temperature_2m'),y=_md(P,i,'wind_speed_10m'),z=_md(P,i,'dew_point_2m');if(x==null||y==null||z==null)continue;ts+=x;ws+=y;ds+=z;n++}
  if(!n)return null;const tm=ts/n,wm=ws/n,dm=ds/n,x={d:_dlab(w.day),v:_l(fT(tm))};
  const calm=wm<R.wind_kmh&&dm>=R.dry_dp_c;
  if(calm&&tm>=R.hi_c&&tm<=R.max_c)return {lvl:'lo',word:t('mqWHi'),text:t('mqHi',x)};
  if(calm&&tm>=R.lo_c)return {lvl:'md',word:t('mqWMd'),text:t('mqMd',x)};
  return {lvl:'hi',word:t('mqWLo'),text:t('mqLo',x)};
}});

// Sea (2.7.0): waves and water temperature of the nearest sea point, downloaded only while this card is on (state.sea, fetchSea in app.js).
// Inland the model has no values, so there is no card. Either value may be missing (the Red Sea has a temperature and no waves).
insight({id:'sea',icon:'🌊',label:'cq_sea',compute(P){
  const R=RULES.sea,S=state.sea,H=S&&S.hourly;if(!H||!H.time)return null;const i=H.time.indexOf(P.H.time[P.ni]);if(i<0)return null;
  const W=H.wave_height||[],w0=W[i],wt=(H.sea_surface_temperature||[])[i],mx=(a,b)=>{const v=W.slice(a,b).filter(x=>x!=null);return v.length?Math.max(...v):null};
  if(w0==null)return wt==null?null:{lvl:'hi',word:fT(wt),text:t('seaTemp',{v:_l(fT(wt))})};
  const day=i-_hr(P,P.ni),td=_hr(P,P.ni)<R.today_until_h?mx(i,day+24):null,tm=mx(day+24+6,day+24+21);
  // The word goes with the numbers in the text: today, and from the evening also tomorrow
  const top=Math.max(w0,td??tm??0),l=top<R.calm_m?0:top<R.low_m?1:top<R.mod_m?2:3;
  const txt=[t('seaNow',{v:_l(fSea(w0))})];
  if(td!=null&&fSea(td)!==fSea(w0))txt.push(t('seaDay',{d:_dlab(0),v:_l(fSea(td))}));
  if(tm!=null)txt.push(t('seaDay',{d:_dlab(1),v:_l(fSea(tm))}));
  if(wt!=null)txt.push(t('seaTemp',{v:_l(fT(wt))}));
  return {lvl:['hi','lt','md','lo'][l],word:t('seaW'+l),text:txt.join(' ')};
}});

// The cards shown in "Everyday questions": only the ones the user chose, each computed once.
function insights(P){
  const out=[];
  for(const x of INS){if(!cardOn(x.id))continue;let r=null;try{r=x.compute(P)}catch(e){r=null}if(r)out.push({id:x.id,icon:x.icon,label:t(x.label),...r})}
  return out;
}
// Same rows as before 2.5.18 (render() draws them): [icon, question, level, word, text]
function practical(P){return insights(P).map(r=>[r.icon,r.label,r.lvl,r.word,r.text,r.id])}

// ===== Settings: what to show, and which notifications =====
function hh(h){return U.imp?((h%12)||12)+(h<12?' AM':' PM'):String(h).padStart(2,'0')+':00'}
// Groups of the settings screen (Elad, 16.12.2026: grouped, closed by default). A ready id that is in no group still shows, under "More".
const stOpen=new Set();
function groupsOf(groups,ids){const out=Object.entries(groups).map(([g,a])=>[g,a.filter(id=>ids.includes(id))]),seen=out.flatMap(x=>x[1]),rest=ids.filter(id=>!seen.includes(id));
  if(rest.length)out.push(['other',rest]);return out.filter(x=>x[1].length)}
// One switch row: name, a short line under it, and the switch at the end of the line
function swRow(attr,id,on,name,desc,dis){return `<label class="swr${dis?' off':''}"><span class="swt"><b>${esc(name)}</b>${desc?`<small>${esc(desc)}</small>`:''}</span><input type="checkbox" role="switch" class="sw2" ${attr}="${id}"${on?' checked':''}${dis?' disabled':''}></label>`}
function grpBox(key,title,rows){return `<details class="sgrp" data-grp="${key}"${stOpen.has(key)?' open':''}><summary><span class="sgt">${esc(title)}</span><span class="sgn"></span><span class="sgc" aria-hidden="true"></span></summary><div class="sgb">${rows}</div></details>`}
// The "3/5" next to the title of each group follows the switches without rebuilding the list
function grpCount(box){box.querySelectorAll('details.sgrp').forEach(d=>{const a=[...d.querySelectorAll('input')],k=a.filter(x=>x.checked).length,e=d.querySelector('.sgn');
  e.textContent=k+'/'+a.length;e.classList.toggle('z',!k);e.setAttribute('role','img');e.setAttribute('aria-label',t('gCount',{k,n:a.length}))})}
function grpWire(box){box.querySelectorAll('details.sgrp').forEach(d=>d.ontoggle=()=>{d.open?stOpen.add(d.dataset.grp):stOpen.delete(d.dataset.grp)});grpCount(box)}

function dayUI(){
  const box=$('#cardsBox');if(!box)return;
  box.innerHTML=`<h4 class="sth">${esc(t('st_screen'))}</h4>`+groupsOf(RULES.card_groups,cardIds()).map(([g,ids])=>
    grpBox('c_'+g,t('g_'+g),ids.map(id=>swRow('data-card',id,cardOn(id),t('s_'+id),t('sd_'+id))).join(''))).join('');
  box.querySelectorAll('[data-card]').forEach(el=>el.onchange=()=>{setCard(el.dataset.card,el.checked);grpCount(box);if(el.checked&&state.place){if(el.dataset.card==='air'&&!state.air)loadAir(state.place);if(el.dataset.card==='sea'&&!state.sea)loadSea(state.place)}if(state.data)render()});
  grpWire(box);
}
// Quiet hours: when they cover only the evening and the night, nothing is sent at all in them (Elad: "no notifications between 22:00 and 07:00").
// Hours in the middle of the day hold back only what is happening right now, so that is what the line says then.
function quietText(q){const inQ=h=>q.f<q.t?h>=q.f&&h<q.t:q.f>q.t?h>=q.f||h<q.t:false;
  if(q.f===q.t)return '';for(let h=RULES.summary.morn.hour;h<=RULES.summary.eve.retry_hour;h++)if(inQ(h))return t('quietSub');
  return t('quietLine',{a:hh(q.f),b:hh(q.t)})}
function notifUI(){
  const box=$('#notifBox');if(!box)return;
  const on=$('#alertsTgl')&&$('#alertsTgl').checked;box.hidden=!on;const sb=$('#alertsSub');if(sb)sb.hidden=on;if(!on)return;
  const q=quietHours(),opts=v=>Array.from({length:24},(_,h)=>`<option value="${h}"${h===v?' selected':''}>${hh(h)}</option>`).join('');
  const chosen=topicsChosen(),row=id=>{const sub=id==='rain_heavy'&&chosen.includes('rain_start');return swRow('data-topic',id,sub||chosen.includes(id),t('n_'+id),t('nd_'+id),sub)};
  const tg=Object.fromEntries(groupsOf(RULES.topic_groups,topicIds())),grp=(g,ti)=>tg[g]?grpBox('t_'+g,t(ti),tg[g].map(row).join('')):'';
  const S=RULES.summary;
  box.innerHTML=`<small class="alw">${esc(t('safetyAlways'))}</small>
    ${grp('now','n_now')}${tg.now?`<small>${esc(t('imsRain'))}</small>`:''}
    <div class="sgrp flat"><div class="sgh">${esc(t('n_day'))}</div>${swRow('data-sum','eve',sumOn('eve'),t('n_eve'),t('nd_eve',{h:hh(S.eve.hour)}))}${swRow('data-sum','morn',sumOn('morn'),t('n_morn'),t('nd_morn',{h:hh(S.morn.hour)}))}</div>
    ${grp('in','n_in')}${grp('other','g_other')}
    <div class="stitle" id="qL">${esc(t('quietL'))}</div>
    <div class="qh"><select id="qF" aria-labelledby="qL">${opts(q.f)}</select><span>${t('quietTo')}</span><select id="qT" aria-labelledby="qL">${opts(q.t)}</select></div>
    <small id="qS">${esc(quietText(q))}</small>`;
  const changed=()=>alertsSync(true);
  box.querySelectorAll('[data-sum]').forEach(el=>el.onchange=()=>{setSum(el.dataset.sum,el.checked);changed()});
  // Heavy rain is already sent to whoever gets every rain start: shown checked and greyed out while "rain starting" is on (Elad, 15.12.2026)
  box.querySelectorAll('[data-topic]').forEach(el=>el.onchange=()=>{setTopic(el.dataset.topic,el.checked);grpCount(box);
    if(el.dataset.topic==='rain_start'){if(!el.checked)setTopic('rain_heavy',true);notifUI();const n=box.querySelector('[data-topic="rain_start"]');if(n)n.focus()}changed()});
  const qs=()=>{const v={f:+$('#qF').value,t:+$('#qT').value};store('mm_quiet',v);$('#qS').textContent=quietText(v);changed()};
  $('#qF').onchange=qs;$('#qT').onchange=qs;
  grpWire(box);
}
