// ===== Stage 2 (15.12.2026): date line and comparison to yesterday. Client only, no extra API calls =====
// Sun times for any altitude (NOAA algorithm), moon phase, Hebrew date (Intl hebrew calendar),
// Shabbat and holiday times by local custom, and how today compares with yesterday at this hour.

// Minutes after 00:00 UTC of dateStr when the sun crosses altDeg (rising or setting). null if it never does.
function sunUTC(dateStr,lat,lon,altDeg,rising){
  const r=Math.PI/180,d=new Date(dateStr+'T12:00:00Z');
  const n=Math.floor((d-Date.UTC(d.getUTCFullYear(),0,1))/864e5)+1;
  let m=rising?360:1080; // first guess, then refine twice
  for(let k=0;k<3;k++){
    const g=2*Math.PI/365*(n-1+(m/60-12)/24);
    const eq=229.18*(0.000075+0.001868*Math.cos(g)-0.032077*Math.sin(g)-0.014615*Math.cos(2*g)-0.040849*Math.sin(2*g));
    const dec=0.006918-0.399912*Math.cos(g)+0.070257*Math.sin(g)-0.006758*Math.cos(2*g)+0.000907*Math.sin(2*g)-0.002697*Math.cos(3*g)+0.00148*Math.sin(3*g);
    const c=(Math.sin(altDeg*r)-Math.sin(lat*r)*Math.sin(dec))/(Math.cos(lat*r)*Math.cos(dec));
    if(c<-1||c>1)return null;
    const ha=Math.acos(c)/r;
    m=720-4*(lon+(rising?ha:-ha))-eq;
  }
  return m;
}
// Local 'YYYY-MM-DDTHH:MM' of a UTC-minutes value on dateStr, with offset in seconds
function locIso(dateStr,minUTC,off){return new Date(Date.parse(dateStr+'T00:00:00Z')+(minUTC*60+off)*1000).toISOString().slice(0,16)}
// UTC offset in seconds of a time zone on a date (noon). The forecast's own offset is today's, so a Shabbat after the
// clock change would be an hour off without this. Falls back to today's offset when the zone is unknown.
function offOn(tz,dateStr,fallback){
  try{
    const n=(new Intl.DateTimeFormat('en-US',{timeZone:tz,timeZoneName:'longOffset'}).formatToParts(new Date(dateStr+'T12:00:00Z')).find(x=>x.type==='timeZoneName')||{}).value||'';
    if(n==='GMT')return 0;const m=/^GMT([+-])(\d{2}):?(\d{2})?/.exec(n);
    return m?(m[1]==='-'?-1:1)*(+m[2]*3600+(+m[3]||0)*60):fallback;
  }catch(e){return fallback}
}
function addDays(dateStr,k){return new Date(Date.parse(dateStr+'T12:00:00Z')+k*864e5).toISOString().slice(0,10)}

// Moon phase from the mean synodic month (good to about half a day, enough for a name and an icon)
function moonPhase(ms){
  const age=(((ms/864e5+2440587.5)-2451550.1)/29.530588853)%1,a=age<0?age+1:age;
  const k=Math.floor(a*8+0.5)%8;
  return {k,icon:['🌑','🌒','🌓','🌔','🌕','🌖','🌗','🌘'][k],lit:Math.round((1-Math.cos(2*Math.PI*a))/2*100)};
}

// Hebrew date. Hebrew text uses Hebrew numerals (ה׳ בטבת תשפ״ז), other languages the Intl numbers.
function gem(n){
  const u=['','א','ב','ג','ד','ה','ו','ז','ח','ט'],t=['','י','כ','ל','מ','נ','ס','ע','פ','צ'],h=['','ק','ר','ש','ת','תק','תר','תש','תת','תתק'];
  let s=h[Math.floor(n/100)]+(n%100===15?'טו':n%100===16?'טז':t[Math.floor(n%100/10)]+u[n%10]);
  return s.length>1?s.slice(0,-1)+'״'+s.slice(-1):s+'׳';
}
function hebParts(dateStr){
  const f=new Intl.DateTimeFormat('en-u-ca-hebrew',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
  const p={};for(const x of f.formatToParts(new Date(dateStr+'T12:00:00Z')))p[x.type]=x.value;
  return {d:+p.day,m:p.month,y:+(p.year||p.relatedYear)};
}
function hebDate(dateStr){
  try{
    if(LANG==='he'){
      const f=new Intl.DateTimeFormat('he-u-ca-hebrew',{day:'numeric',month:'long',timeZone:'UTC'}).formatToParts(new Date(dateStr+'T12:00:00Z'));
      const p=hebParts(dateStr),mon=(f.find(x=>x.type==='month')||{}).value||'';
      return `${gem(p.d)} ${mon.startsWith('ב')?mon:'ב'+mon} ${gem(p.y%1000)}`;
    }
    return new Intl.DateTimeFormat(LOC+'-u-ca-hebrew',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(dateStr+'T12:00:00Z'));
  }catch(e){return ''}
}
// Yom tov (days with candle lighting and Havdalah). Israel: one day; abroad: the second days too.
function yomTov(dateStr,il){
  const p=hebParts(dateStr),T={Tishri:[1,2,10,15,22],Nisan:[15,21],Sivan:[6]},D={Tishri:[16,23],Nisan:[16,22],Sivan:[7]};
  return !!((T[p.m]||[]).includes(p.d)||(!il&&(D[p.m]||[]).includes(p.d)));
}
// Candle lighting by local custom (Elad, 15.12.2026: "by the area he is in"; minutes as Hebcal and MyZmanim):
// Jerusalem 40, Haifa, Zikhron Ya'akov and Tzfat 30, elsewhere in Israel 20, outside Israel 18. Exit: sun 8.5 degrees below the horizon.
function candleMin(lat,lon,il){
  for(const c of RULES.shabbat.local)if(geoKm(lat,lon,c[1],c[2])<=c[3])return c[4];
  return il?RULES.shabbat.il_min:RULES.shabbat.abroad_min;
}
// The current or next Shabbat or holiday block within the coming week: {chag, in:{date,k,iso}|null, out:{date,k,iso}}
function holyTimes(data,lat,lon,nowIso){
  const il=data.timezone==='Asia/Jerusalem',off=data.utc_offset_seconds||0,d0=nowIso.slice(0,10);
  const holy=k=>{const s=addDays(d0,k);return new Date(s+'T12:00:00Z').getUTCDay()===6||yomTov(s,il)};
  for(let k=-3;k<8;k++){
    if(!holy(k)||holy(k-1))continue; // start of a block
    let e=k;while(holy(e+1))e++;
    const ds=addDays(d0,k-1),de=addDays(d0,e);
    const ss=sunUTC(ds,lat,lon,-0.833,false),tz=sunUTC(de,lat,lon,-RULES.shabbat.exit_deg,false);
    if(ss==null||tz==null)return null; // polar day or night: no times
    const out=locIso(de,tz,offOn(data.timezone,de,off));if(out<=nowIso)continue;
    let chag=false;for(let j=k;j<=e;j++)if(yomTov(addDays(d0,j),il))chag=true;
    // Candle lighting from the forecast's own sunset when that day is in it (matches the sunset shown on screen)
    const api=apiSunset(data,ds),inIso=api?new Date(Date.parse(api+':00Z')-candleMin(lat,lon,il)*6e4).toISOString().slice(0,16):locIso(ds,ss-candleMin(lat,lon,il),offOn(data.timezone,ds,off));
    return {chag,in:inIso>nowIso?{k:k-1,iso:inIso}:null,out:{k:e,iso:out}};
  }
  return null;
}
function apiSunset(data,ds){const D=data.daily||{},k=(D.time||[]).indexOf(ds);if(k<0)return null;
  for(const m of MODELS){const b=pick(D,'sunset',m.id);if(b&&b[k])return b[k].slice(0,16)}return null}
function dRef(k,iso){return k===0?t('today'):k===1?t('tomorrow'):wd(iso.slice(0,10),'long')}

// Date line at the top of the screen (cards: date, hebdate)
function dateLine(P){
  const data=state.data,pl=state.place;if(!data||!pl)return '';
  const showD=cardOn('date'),showH=cardOn('hebdate');if(!showD&&!showH)return '';
  const off=data.utc_offset_seconds||0,nowIso=new Date(Date.now()+off*1000).toISOString().slice(0,16),d0=nowIso.slice(0,10);
  const rows=[];
  if(showD){
    let g='';try{g=new Intl.DateTimeFormat(LOC,{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(d0+'T12:00:00Z'))}catch(e){g=d0}
    rows.push(`<div class="dl1">${esc(g)}${showH?` <span class="heb">· ${esc(hebDate(d0))}</span>`:''}</div>`);
    const D=P.D||{};let sr=null,ss=null;for(const m of MODELS){const a=pick(D,'sunrise',m.id),b=pick(D,'sunset',m.id);if(a&&a[0]&&b&&b[0]){sr=a[0];ss=b[0];break}}
    const mp=moonPhase(Date.now());
    rows.push(`<div class="dl2">${sr&&ss?`<span>🌅 <b dir="ltr">${fmtH(sr)}</b></span><span>🌇 <b dir="ltr">${fmtH(ss)}</b></span>`:''}<span title="${mp.lit}%">${mp.icon} ${t('moon'+mp.k)}</span></div>`);
  }else rows.push(`<div class="dl1"><span class="heb">${esc(hebDate(d0))}</span></div>`);
  if(showH){
    const h=holyTimes(data,pl.lat,pl.lon,nowIso);
    if(h){const a=h.chag?['chagIn','chagOut']:['shabIn','shabOut'];
      rows.push(`<div class="dl3">🕯️ ${h.in?t(a[0],{d:dRef(h.in.k,h.in.iso),t:`<b dir="ltr">${fmtH(h.in.iso)}</b>`})+' · ':''}${t(a[1],{d:dRef(h.out.k,h.out.iso),t:`<b dir="ltr">${fmtH(h.out.iso)}</b>`})}</div>`)}
  }
  return `<section class="card dline" id="dateLine">${rows.join('')}</section>`;
}

// Today compared with yesterday at the same hour (median of the shown models; past_days=1, kept aside in fetchForecast)
function ydayLine(P){
  const y=state.data&&state.data.yday;if(!cardOn('yday')||!y)return '';
  const med=a=>{const v=a.filter(x=>x!=null).sort((p,q)=>p-q);return v.length?v[Math.floor(v.length/2)]:null};
  const h=+P.H.time[P.ni].slice(11,13);
  const now=med(P.models.map(m=>pick(P.H,'temperature_2m',m.id)?.[P.ni])),then=med(P.models.map(m=>(y['temperature_2m_'+m.id]||[])[h]));
  if(now==null||then==null)return '';
  const d=now-then,v=Math.round(Math.abs(cT(d)-cT(0)));
  return `<div class="yday">${Math.abs(d)<RULES.yday.same_c||v<1?t('ydSame'):t(d>0?'ydWarm':'ydCold',{v:v+'°'})}</div>`;
}
