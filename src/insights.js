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

// The cards shown in "Everyday questions": only the ones the user chose, each computed once.
function insights(P){
  const out=[];
  for(const x of INS){if(!cardOn(x.id))continue;let r=null;try{r=x.compute(P)}catch(e){r=null}if(r)out.push({id:x.id,icon:x.icon,label:t(x.label),...r})}
  return out;
}
// Same rows as before 2.5.18 (render() draws them): [icon, question, level, word, text]
function practical(P){return insights(P).map(r=>[r.icon,r.label,r.lvl,r.word,r.text])}

// ===== Settings: what to show, and which notifications =====
function hh(h){return U.imp?((h%12)||12)+(h<12?' AM':' PM'):String(h).padStart(2,'0')+':00'}
function dayUI(){
  const box=$('#cardsBox');if(!box)return;
  const lab={laundry:'laundry',run:'run',garden:'garden',air:'aqTitle',date:'cd_date',hebdate:'cd_heb',yday:'cd_yday'};
  box.innerHTML=`<div class="stitle">${t('cardsTitle')}</div>`+cardIds().map(id=>
    `<label class="tgl"><input type="checkbox" data-card="${id}"${cardOn(id)?' checked':''}><span>${esc(t(lab[id]||id))}</span></label>`).join('');
  box.querySelectorAll('[data-card]').forEach(el=>el.onchange=()=>{setCard(el.dataset.card,el.checked);if(el.dataset.card==='air'&&el.checked&&!state.air&&state.place)loadAir(state.place);if(state.data)render()});
}
function notifUI(){
  const box=$('#notifBox');if(!box)return;
  const on=$('#alertsTgl')&&$('#alertsTgl').checked;box.hidden=!on;if(!on)return;
  const q=quietHours(),opts=v=>Array.from({length:24},(_,h)=>`<option value="${h}"${h===v?' selected':''}>${hh(h)}</option>`).join('');
  const tp=topicIds();
  box.innerHTML=`<label class="tgl"><input type="checkbox" data-sum="eve"${sumOn('eve')?' checked':''}><span>${t('sumEve',{h:hh(RULES.summary.eve.hour)})}</span></label>
    <label class="tgl"><input type="checkbox" data-sum="morn"${sumOn('morn')?' checked':''}><span>${t('sumMorn',{h:hh(RULES.summary.morn.hour)})}</span></label>
    <small>${t('sumSub')}</small>
    ${tp.length?`<div class="stitle">${t('topicsTitle')}</div>`+tp.map(id=>{const sub=id==='rain_heavy'&&topicsChosen().includes('rain_start');
      return `<label class="tgl${sub?' off':''}"><input type="checkbox" data-topic="${id}"${sub||topicsChosen().includes(id)?' checked':''}${sub?' disabled':''}><span>${esc(t('tp_'+id))}</span></label>`}).join('')+`<small>${t('topicsSub')}</small>`:''}
    <div class="stitle">${t('quietL')}</div>
    <div class="qh"><select id="qF" aria-label="${esc(t('quietL'))}">${opts(q.f)}</select><span>${t('quietTo')}</span><select id="qT" aria-label="${esc(t('quietL'))}">${opts(q.t)}</select></div>
    <small>${t('quietSub')}</small>`;
  const changed=()=>alertsSync(true);
  box.querySelectorAll('[data-sum]').forEach(el=>el.onchange=()=>{setSum(el.dataset.sum,el.checked);changed()});
  // Heavy rain is already sent to whoever gets every rain start: shown checked and greyed out while "rain starting" is on (Elad, 15.12.2026)
  box.querySelectorAll('[data-topic]').forEach(el=>el.onchange=()=>{setTopic(el.dataset.topic,el.checked);if(el.dataset.topic==='rain_start'){if(!el.checked)setTopic('rain_heavy',true);notifUI()}changed()});
  const qs=()=>{store('mm_quiet',{f:+$('#qF').value,t:+$('#qT').value});changed()};
  $('#qF').onchange=qs;$('#qT').onchange=qs;
}
