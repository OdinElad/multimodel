// ===== Map layers (2.9.0, asked by Elad on 23.12.2026) =====
// The full-screen map shows one layer at a time: rain (radar.js), temperature, wind, agreement between the models, waves, official warnings,
// satellite clouds and lightning. Numbers beside the towns come straight from Open-Meteo, asked by the browser for a fixed list of towns.
const LY_IDS=['rain','temp','wind','agree','sea','warn','sat','lit'];
const LY_DAYS=5,LY_TTL=36e5; // days on the time bar; one answer is used for an hour (it also counts against the free limit of the person's address)
// Colour scales: [value, colour]. Temperature in °C, wind in km/h, waves in metres. Chosen to be told apart without red against green.
const LY_COL={
  temp:[[-5,'#5b3fb8'],[0,'#2563eb'],[8,'#0ea5e9'],[14,'#2dd4d4'],[20,'#a7e8b4'],[25,'#fde047'],[31,'#fb923c'],[37,'#e5364b'],[45,'#a21caf']],
  wind:[[0,'#64748b'],[12,'#38bdf8'],[28,'#5eead4'],[45,'#fde047'],[65,'#fb923c'],[90,'#e11d74']],
  sea:[[0,'#38bdf8'],[.5,'#5eead4'],[1.25,'#fde047'],[2.5,'#fb923c'],[4,'#e11d74'],[6,'#a21caf']]};
// Points of the sea: [lat, lon, index of the town in RD_CITY whose name it carries, or -1 for a point that only feeds the colours]
const LY_SEA=[[33.01,35.05,10],[32.84,34.94,0],[32.45,34.83,15],[32.33,34.8,12],[32.08,34.72,1],[31.82,34.58,13],[31.66,34.5,14],[29.4,34.88,4],[33.27,35.1,22],[33.57,35.3,23],[33.91,35.42,6],[31.5,34.36,20],[31.25,33.8,24],[32.8,34.2,-1],[31.9,33.6,-1],[33.6,34.5,-1],[32.6,33.2,-1]];
const lyCol=id=>id==='temp'&&rdA.temp||LY_COL[id]; // the scale of this area
const lyHex=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
// The colour of a value on a scale, as [r, g, b]. Beyond the ends the last colour stays.
function lyRgb(S,v){
  if(v<=S[0][0])return lyHex(S[0][1]);const n=S.length-1;if(v>=S[n][0])return lyHex(S[n][1]);
  let i=0;while(v>S[i+1][0])i++;const a=lyHex(S[i][1]),b=lyHex(S[i+1][1]),q=(v-S[i][0])/(S[i+1][0]-S[i][0]);return a.map((x,k)=>Math.round(x+(b[k]-x)*q));
}
// Dark or white text, whichever is easier to read on that colour
const lyInk=c=>{const f=x=>(x/=255)<=.03928?x/12.92:((x+.055)/1.055)**2.4;return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])>.195?'#0b1424':'#ffffff'};
// Mean direction of several winds (degrees they blow from), weighted by their speed. null when they cancel out or there are none.
function lyDir(D,V){let x=0,y=0,n=0;D.forEach((d,i)=>{if(d==null||V[i]==null)return;n++;x+=Math.sin(d*Math.PI/180)*V[i];y+=Math.cos(d*Math.PI/180)*V[i]});return n&&Math.hypot(x,y)>.05?(Math.atan2(x,y)*180/Math.PI+360)%360:null}
// How close the models are on the temperature of one hour: the gap between the warmest and the coldest of all of them. null with fewer than 2 models.
function lyAgree(vals){const v=vals.filter(x=>x!=null&&Number.isFinite(x));if(v.length<2)return null;const a=Math.min(...v),b=Math.max(...v),d=b-a;return {a,b,k:d<=2.5?'hi':d<=5?'md':'lo'}}

// ----- A smooth field of colour between the points -----
// Weights of the nearest points for every cell of a grid over the map, worked out once for a list of points: near a point its own value wins,
// and further than `far` km from any point the colour fades out, because nothing is known there.
const LY_CELL=.1; // degrees
function lyGrid(P,near,far){
  const B=RD_BOX.map,W=Math.round((B.e-B.w)/LY_CELL),yn=mercY(B.n),ys=mercY(B.s),H=Math.round((yn-ys)/LY_CELL),K=Math.min(6,P.length),idx=new Uint8Array(W*H*K),wt=new Float32Array(W*H*K),al=new Float32Array(W*H);
  for(let y=0;y<H;y++){const la=mercLat(yn-(y+.5)*(yn-ys)/H),cs=Math.cos(la*Math.PI/180);for(let x=0;x<W;x++){
    const lo=B.w+(x+.5)*(B.e-B.w)/W,D=P.map((p,i)=>[((p[0]-la)*111.2)**2+((p[1]-lo)*111.2*cs)**2,i]).sort((a,b)=>a[0]-b[0]),c=y*W+x;let s=0;
    for(let k=0;k<K;k++){const w=1/(D[k][0]+150);idx[c*K+k]=D[k][1];wt[c*K+k]=w;s+=w}for(let k=0;k<K;k++)wt[c*K+k]/=s;
    al[c]=Math.max(0,Math.min(1,(far-Math.sqrt(D[0][0]))/(far-near)))}}
  return {W,H,K,idx,wt,al,yn,ys};
}
// The field of one hour as pixels. val(i): the value at point i, or null when it is missing.
function lyField(G,val,S,out,n){
  const V=[];for(let i=0;i<n;i++)V.push(val(i));
  for(let c=0;c<G.W*G.H;c++){let s=0,w=0;if(G.al[c]>0)for(let k=0;k<G.K;k++){const v=V[G.idx[c*G.K+k]];if(v!=null){s+=v*G.wt[c*G.K+k];w+=G.wt[c*G.K+k]}}
    if(!w){out[c*4+3]=0;continue}const q=lyRgb(S,s/w);out[c*4]=q[0];out[c*4+1]=q[1];out[c*4+2]=q[2];out[c*4+3]=Math.round(G.al[c]*255)}
}
// The Sea of Galilee and the Dead Sea have no wave data: the colour of the sea stops at the coast
function lyNoLakes(G){const B=RD_BOX.map;for(let y=0;y<G.H;y++){const la=mercLat(G.yn-(y+.5)*(G.yn-G.ys)/G.H);if(la>33.15||la<30)continue;for(let x=0;x<G.W;x++)if(B.w+(x+.5)*(B.e-B.w)/G.W>35.2)G.al[y*G.W+x]=0}}
const lyGrids={};let lyPad=null;
// Paints the field on a canvas in the map's place, on land only or on water only
function lyWash(g,id,P,val,al,water){
  if(!rdMap.land)return;const key=rdA.id+id;let G=lyGrids[key];if(!G){G=lyGrids[key]=lyGrid(P,...(water?[35,110]:rdA.grid));if(water)lyNoLakes(G)}
  const [W,H]=rdSize(),v=rd.v,B=RD_BOX.map;
  const c=lyPad||(lyPad=document.createElement('canvas'));c.width=G.W;c.height=G.H;const d=new ImageData(G.W,G.H);lyField(G,val,lyCol(id),d.data,P.length);c.getContext('2d').putImageData(d,0,0);
  const x=rdX(v,B.w,W),y=rdY(v,B.n,H),w=(B.e-B.w)*v.k,h=rdY(v,B.s,H)-y;g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.globalAlpha=al;g.drawImage(c,x,y,w,h);g.globalAlpha=1;
  g.globalCompositeOperation=water?'destination-out':'destination-in';g.drawImage(rdMap.land,x,y,w,h);g.globalCompositeOperation='source-over';
}

// ----- The forecast of the towns -----
const lyMem={}; // kind: {at, key, T: [seconds], P: [one object per point: {time series by name}]}. Kept while the app is open.
async function lyGet(url){const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),20000);try{const r=await fetch(url,{signal:ac.signal});if(!r.ok)throw new Error('HTTP '+r.status);const j=await r.json();return Array.isArray(j)?j:[j]}finally{clearTimeout(tm)}}
// Two requests: the towns, the same for everyone, and the person's place, with the same rounded position as the forecast of the main screen. Both are kept
// on the device for an hour, so opening the map again asks nothing. When the source does not answer, the last answer serves for up to a day, and it is said.
async function lyAsk(id,P,url){
  const key=P.map(p=>(+p[0]).toFixed(2)+','+(+p[1]).toFixed(2)).join(' '),good=m=>m&&m.key===key&&Array.isArray(m.T)&&Array.isArray(m.P)&&m.P.length===P.length,at='https://map.invalid/'+id;let m=lyMem[id];
  if(!good(m))try{const r=await(await caches.open('mm-map')).match(at);m=r?await r.json():null}catch(e){m=null}
  if(!good(m))m=null;const age=m?Date.now()-m.at:1/0;if(m&&age>=0&&age<LY_TTL){m.fail=false;return lyMem[id]=m}
  try{
    const L=await lyGet(url(`latitude=${P.map(p=>(+p[0]).toFixed(2)).join(',')}&longitude=${P.map(p=>(+p[1]).toFixed(2)).join(',')}&timezone=${encodeURIComponent(rdA.tz)}&timeformat=unixtime&forecast_days=${LY_DAYS+1}`));
    if(L.length!==P.length||!L[0].hourly||!Array.isArray(L[0].hourly.time))throw new Error('format');
    m=lyMem[id]={at:Date.now(),key,T:L[0].hourly.time,P:L.map(x=>x.hourly||{})};
    try{const c=await caches.open('mm-map');await c.put(at,new Response(JSON.stringify(m)))}catch(e){}
    return m;
  }catch(e){if(m&&age<864e5){m.fail=true;return lyMem[id]=m}throw e}
}
async function lyFetch(kind){
  if(kind==='sea')return lyAsk('sea',LY_SEA,q=>`https://marine-api.open-meteo.com/v1/marine?${q}&hourly=wave_height,wave_direction&cell_selection=sea`);
  const url=q=>`https://api.open-meteo.com/v1/forecast?${q}&hourly=${kind==='wind'?'wind_speed_10m,wind_gusts_10m,wind_direction_10m':'temperature_2m'}&models=${MODELS.map(x=>x.id).join(',')}`;
  const at=kind+(rdA.id==='il'?'':'_'+rdA.id),[a,b]=await Promise.all([lyAsk(at,rdA.city,url),lyAsk(at+'_me',[[q2(rd.p.lat),q2(rd.p.lon)]],url).catch(()=>null)]);
  return {T:a.T,P:[...a.P,b?lyShift(b.P[0],a.T[0],b.T[0],a.T.length):{}],at:Math.min(a.at,b?b.at:1/0),fail:a.fail||!!(b&&b.fail)};
}
// The same hours under the same index, also when one answer was read before midnight and the other after it
function lyShift(h,a,b,n){const d=Math.round((b-a)/3600);if(!d)return h;const o={};for(const k in h)if(Array.isArray(h[k]))o[k]=Array.from({length:n},(_,j)=>h[k][j-d]??null);return o}
const lyOld=()=>rd.old?t('lyOld',{t:lyDay(lyIso(rd.old))+' '+lyClock(rd.old)}):'';
const lySer=(h,key,ids)=>ids.map(id=>h[key+'_'+id]).filter(a=>Array.isArray(a));
// Hours from the current one on. iso = local time of the area, for the clock, the days and the nights on the bar.
const lyFmts={};
const lyIso=s=>{const lyFmt=lyFmts[rdA.tz]||(lyFmts[rdA.tz]=new Intl.DateTimeFormat('sv-SE',{timeZone:rdA.tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}));return lyFmt.format(new Date(s*1000)).replace(' ','T')};
function lyHours(T,now,has){let a=0;while(a<T.length-1&&T[a+1]<=now)a++;const L=[];for(let j=a;j<T.length&&L.length<=LY_DAYS*24;j++)if(has(j))L.push({k:'h',t:T[j],j,iso:lyIso(T[j])});return L}
const lyN=(a,j)=>a.map(s=>s[j]).filter(v=>v!=null);

// ----- The layers -----
// load(first): fills rd.fr. wash(g): colours of the map. pill(i): what a town shows, {txt, col, ...}. say(): the line for the person's place.
// scale: the colour scale. Everything is read for the hour rd.fr[rd.i].
const lyJ=()=>rd.fr[rd.i]?rd.fr[rd.i].j:-1,lyMe=()=>rdA.city.length;
const lyIds=()=>{const a=activeIds();return a.length?a:MODELS.map(m=>m.id)};
const LY={
  rain:{},
  temp:{kind:'temp',num:true,async load(){const m=await lyFetch('temp'),ids=lyIds();
      return ()=>{lyAge(m);rd.d=m.P.map(h=>lySer(h,'temperature_2m',ids));return lyHours(m.T,lyNowS(),j=>rd.d.some(a=>lyN(a,j).length))}},
    val:i=>{const v=lyN(rd.d[i]||[],lyJ());return v.length?consensus(v).med:null},
    wash(g){lyWash(g,'temp',rdA.city,this.val,.4)},
    pill(i){const v=this.val(i);return v==null?null:{txt:fT(v),col:lyRgb(lyCol('temp'),v)}},
    say(){const v=lyN(rd.d[lyMe()]||[],lyJ());if(!v.length)return '';const c=consensus(v),a=fT(c.inMin),b=fT(c.inMax);return a===b?t('lyT1',{v:fT(c.med)}):t('lyT',{v:fT(c.med),a,b})},
    note:()=>lyOld(),get marks(){return rdA.marks||[-5,5,15,25,35,45]},mark:v=>fT(v),cr:'lyCr'},
  wind:{kind:'wind',num:true,async load(){const m=await lyFetch('wind'),ids=lyIds();
      return ()=>{lyAge(m);rd.d=m.P.map(h=>['wind_speed_10m','wind_gusts_10m','wind_direction_10m'].map(k=>ids.map(id=>h[k+'_'+id]||[])));return lyHours(m.T,lyNowS(),j=>rd.d.some(a=>lyN(a[0],j).length))}},
    val:i=>{const v=lyN((rd.d[i]||[[]])[0],lyJ());return v.length?med(v):null},
    wash(g){lyWash(g,'wind',rdA.city,this.val,.34)},
    pill(i){const v=this.val(i),j=lyJ();if(v==null)return null;const d=rd.d[i];return {txt:String(Math.round(cW(v))),col:lyRgb(LY_COL.wind,v),line:true,dir:lyDir(d[2].map(a=>a[j]),d[0].map(a=>a[j]))}},
    say(){const i=lyMe(),v=this.val(i);if(v==null)return '';const g=lyN(rd.d[i][1],lyJ());return g.length?t('lyW',{v:fW(v),g:String(Math.round(cW(med(g))))}):t('lyW1',{v:fW(v)})},
    note:()=>lyOld(),marks:[0,20,40,60,80],mark:v=>Math.round(cW(v)),unit:()=>wU(),cr:'lyCr'},
  agree:{kind:'temp',num:true,async load(){const m=await lyFetch('temp');
      return ()=>{lyAge(m);rd.d=m.P.map(h=>lySer(h,'temperature_2m',MODELS.map(x=>x.id)));return lyHours(m.T,lyNowS(),j=>rd.d.some(a=>lyN(a,j).length>1))}},
    val:i=>lyAgree(lyN(rd.d[i]||[],lyJ())),
    pill(i){const q=this.val(i);if(!q)return null;return {txt:fDiff(Math.round((q.b-q.a)*10)/10),col:lyHex(LY_AG[q.k][0]),mark:q.k,line:true}},
    say(){const q=this.val(lyMe());return q?t('lyA',{s:t(LY_AG[q.k][1]),a:fT(q.a),b:fT(q.b)}):''},
    note:()=>(lyOld()+' '+t('lyANote')).trim(),cr:'lyCrA',
    legend:()=>`<div class="lyag">${['hi','md','lo'].map(k=>`<span><svg viewBox="-8 -8 16 16" aria-hidden="true"><path d="${LY_SH[k]}" fill="${LY_AG[k][0]}"/><path d="${LY_IN[k]}" fill="none" stroke="#0b1424" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>${esc(t(LY_AG[k][1]))}</span>`).join('')}</div>`},
  sea:{kind:'sea',num:true,async load(){const m=await lyFetch('sea');return ()=>{lyAge(m);rd.d=m.P;return lyHours(m.T,lyNowS(),j=>m.P.some(h=>(h.wave_height||[])[j]!=null))}},
    val:i=>{const v=((rd.d[i]||{}).wave_height||[])[lyJ()];return v==null?null:v},
    wash(g){lyWash(g,'sea',LY_SEA,this.val,.42,true)},
    pts:()=>LY_SEA.map((p,i)=>[p[0],p[1],p[2]<0?0:RD_CITY[p[2]][2],i,p[2]]).filter(p=>p[4]>=0),
    pill(i){const v=this.val(i);if(v==null)return null;const d=((rd.d[i]||{}).wave_direction||[])[lyJ()];return {txt:String(U.imp?r1(v*3.28084):r1(v)),col:lyRgb(LY_COL.sea,v),dir:d==null?null:d}},
    say(){let b=-1,bd=1e9;LY_SEA.forEach((p,i)=>{if(p[2]<0||this.val(i)==null)return;const d=km(rd.p.lat,rd.p.lon,p[0],p[1]);if(d<bd){bd=d;b=i}});return b<0?'':t('lyS',{c:lyName(RD_CITY[LY_SEA[b][2]]),v:fSea(this.val(b))})},
    note:()=>(lyOld()+' '+t('seaNote')).trim(),marks:[0,1,2,3,4,5],mark:v=>U.imp?Math.round(v*3.28084):v,unit:()=>U.imp?'ft':t('mU'),cr:'lyCrS'},
  // Official warnings: no time bar, a list instead. rd.d = {w: warnings, t: when the list was read, id: region of the person's place}
  warn:{still:true,async load(){const m=await lyWarnings(true);return ()=>{rd.d={w:m.w,t:m.t,id:lyRegion(rd.p.lat,rd.p.lon)};lyFrame();return []}},
    wash(g){lyRegions(g)},
    on:()=>rd.d?rd.d.w.filter(x=>!x.b||x.b>lyNowS()):[], // the ones that have not ended
    old:()=>rd.d&&lyNowS()-rd.d.t>2700, // the server reads the list every 5 minutes
    mine(){return rd.d&&rd.d.id?this.on().filter(x=>x.r.includes(rd.d.id)):[]},
    say(){if(!rd.d)return '';const w=this.mine()[0];return w?t('lyWHere',{l:t('lyW'+w.l+'n'),x:t('wt'+w.y),t:lyWhen(w)||'~'}).replace(/[,،、，]\s*~/,''):this.old()?t('lyFail'):!rd.d.id?t('lyWOut'):t(this.on().length?'lyWNo':'lyWNone')},
    wet(){return !!this.mine().length},
    note(){return rd.d?t('lyWAt',{t:(this.old()?lyDay(lyIso(rd.d.t))+' ':'')+lyClock(rd.d.t)}):''},cr:'lyCrW',
    legend(){const L=this.on();return L.length?`<div class="lyw">${L.map(w=>`<details><summary><i class="w${w.l}"></i><b>${esc(t('wt'+w.y))}</b><span>${esc(lyWhen(w))}</span></summary><p dir="auto">${esc(LANG==='he'?w.he||w.en:w.en||w.he)}</p></details>`).join('')}</div>`:''}},
  // Clouds from the satellite: the infrared picture, so it works at night. Grey is turned into white with see-through where the sky is clear.
  sat:{img:true,last:true,async load(first,live,put){const end=await lySatTime('ir105_hrfi'),T=[];for(let i=0;i<10;i++)T.push(end-i*1200);await lyShots('s','ir105_hrfi',T,700,'image/jpeg',f=>{f.c=lyCloud(f.img);f.img=true},live,put);return ()=>lyHave(T,'s')},
    say:()=>t('lySat'),note:()=>lyLate(60)||lyTilt(t('lySatNote')),cr:'lyCrE',legend:()=>`<i class="lysat"></i><div class="lym"><span class="a">${esc(t('lySat0'))}</span><span class="z">${esc(t('lySat1'))}</span></div>`},
  // Lightning from the satellite: every picture holds the flashes of 5 minutes, and a frame shows those of the last half hour, the newest brightest
  lit:{img:true,last:true,async load(first,live,put){const end=await lySatTime('li_afa'),T=[];for(let i=0;i<18;i++)T.push(end-i*300);await lyShots('z','li_afa',T,rdA.lit,'image/png',f=>{f.m=lyFlash(f.img);f.img=true},live,null);
      // All the pictures of the last half hour have to be here: a missing one is not "no lightning"
      return ()=>{const L=lyHave(T,'z');if(T.slice(0,6).some(t=>!L.some(f=>f.t===t)))throw new Error('a picture is missing');L.forEach(f=>{if(f.c===undefined)f.c=lyBolts(L.filter(q=>q.t<=f.t&&q.t>f.t-1800),f.t)});return L.filter(f=>f.t>end-3600)}},
    near(){const f=rd.fr[rd.now];return f?Math.min(1e9,...(lyMem.lit||[]).filter(q=>q.t<=f.t&&q.t>f.t-1800).map(q=>q.m.d)):null},
    say(){const d=this.near();return d==null?'':lyLate(40)||(d<10?t('lyLitIn'):d<=lyFar()?t('lyLitAt',{k:lyKm(d)}):t('lyLitNo',{k:lyKm(lyFar())}))},
    wet(){const d=this.near();return d!=null&&!lyLate(40)&&d<=lyFar()},note:()=>lyTilt(t('lyLitNote')),cr:'lyCrE',
    legend:()=>`<i class="lylit"></i><div class="lym"><span class="a">${esc(t('rdNow'))}</span><span class="z">${esc(t('rdAgo',{m:30}))}</span></div>`}
};
// Far north the satellite looks from the side (18 degrees above the horizon in Moscow): a cloud 10 km high is drawn about 30 km away from where it is
const lyTilt=x=>rdA.no?x+' '+t('lyTilt'):x;
const lyNowS=()=>Date.now()/1000,lyAge=m=>{rd.old=m.fail?m.at/1000:0};
const LY_AG={hi:['#5eead4','lyGhi'],md:['#fbbf24','lyGmd'],lo:['#f472b6','lyGlo']};
// Shapes for the three levels, so they are told apart without colour: a circle with a tick, a square with a wave, a diamond with a mark
const LY_SH={hi:'M7 0A7 7 0 1 1-7 0A7 7 0 1 1 7 0Z',md:'M-6-4Q-6-6-4-6H4Q6-6 6-4V4Q6 6 4 6H-4Q-6 6-6 4Z',lo:'M0-8L8 0L0 8L-8 0Z'},LY_IN={hi:'M-3.2 .2L-.9 2.6L3.3-2.3',md:'M-3.4 .8Q-1.7-1.9 0 0T3.4-.8',lo:'M0-3.6V.6M0 3.3V3.4'};
const lyName=q=>q[Math.max(3,3+['he','en','ar','ru'].indexOf(LANG))+(['he','en','ar','ru'].includes(LANG)?0:1)];
const lyNow=()=>LY[rd.ly]||LY.rain;

// ----- Official warnings -----
const LY_WCOL=[,'#facc15','#fb8c2a','#f43f5e'];
let lyReg=null,lyRegP=null; // the regions, as a path and as rings: they hardly ever change
const lyJson=async q=>{const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000);try{const r=await fetch(OBS_API+q,{signal:ac.signal});const j=r.ok?await r.json():null;if(!j||!j.ok)throw new Error('warnings');return j}finally{clearTimeout(tm)}};
async function lyWarnings(regions){
  const m=lyMem.warn,[w,r]=await Promise.all([m&&Date.now()-m.at<12e4?m:lyJson('?warn=1').then(j=>lyMem.warn={at:Date.now(),t:+j.t||0,w:(Array.isArray(j.warn)?j.warn:[]).filter(x=>x&&LY_WCOL[x.l]&&Array.isArray(x.r)&&S['wt'+x.y])}),lyReg||lyRegP||(lyRegP=lyJson('?warn_regions=1').then(j=>{
    lyReg={};for(const id in j.r)lyReg[id]={R:j.r[id].map(f=>{const o=[];for(let i=0;i<f.length;i+=2)o.push([f[i]/j.q,f[i+1]/j.q]);return o})};return lyReg}).finally(()=>{lyRegP=null}))]);
  return {...w,w:w.w.filter(x=>!x.b||x.b>lyNowS())};
}
const lyInRing=(la,lo,R)=>{let c=false;for(let i=0,j=R.length-1;i<R.length;j=i++){const [yi,xi]=R[i],[yj,xj]=R[j];if(yi>la!==yj>la&&lo<(xj-xi)*(la-yi)/(yj-yi)+xi)c=!c}return c};
// The region of a place: the one that holds it, or the nearest one within 12 km (a place on the coast can fall just outside). Sea regions are left out, as in the notifications.
function lyRegion(la,lo){
  let best=null,bd=144;const cs=Math.cos(la*Math.PI/180);for(const id in lyReg){if(['54','55','56'].includes(id))continue;for(const R of lyReg[id].R){if(lyInRing(la,lo,R))return id;for(const p of R){const d=((p[0]-la)*111.2)**2+((p[1]-lo)*111.2*cs)**2;if(d<bd){bd=d;best=id}}}}return best;
}
function lyRegions(g){
  if(!lyReg||!rd.d)return;const [W,H]=rdSize(),top={},next={};for(const w of LY.warn.on()){const o=w.a>lyNowS()?next:top;for(const id of w.r)o[id]=Math.max(o[id]||0,w.l)}
  const path=r=>r.path||(r.path=(()=>{const p=new Path2D();for(const R of r.R){R.forEach((q,i)=>i?p.lineTo(q[1],-mercY(q[0])):p.moveTo(q[1],-mercY(q[0])));p.closePath()}return p})());
  for(const id in lyReg)rdLine(g,path(lyReg[id]),W,H,'rgba(190,214,240,.2)',1);
  // In force: filled. Still ahead: only a dashed border
  for(const id in next)if(lyReg[id]&&next[id]>(top[id]||0))rdLine(g,path(lyReg[id]),W,H,LY_WCOL[next[id]],2,false,[7,6]);
  for(const l of [1,2,3])for(const id in lyReg){if(top[id]!==l)continue;const p=path(lyReg[id]),c=LY_WCOL[l],[r,q,b]=lyHex(c);rdLine(g,p,W,H,`rgba(${r},${q},${b},${[,.26,.34,.42][l]})`,0,true);if(l>1)lyHatch(g,p,W,H,c,l);rdLine(g,p,W,H,c,l===3?2.6:2)}
}
// Orange has thin lines and red has thick ones, so the levels are told apart without colour
function lyHatch(g,p,W,H,c,l){const v=rd.v,q=g.q,k=v.k,s=(l===3?8:13);g.save();g.setTransform(q*k,0,0,q*k,q*(W/2-v.x*k),q*(H/2+v.y*k));g.clip(p);g.setTransform(q,0,0,q,0,0);g.strokeStyle=c;g.globalAlpha=l===3?.5:.32;g.lineWidth=l===3?2.4:1.2;g.beginPath();for(let x=-H;x<W;x+=s){g.moveTo(x,H);g.lineTo(x+H,0)}g.stroke();g.restore()}
const lyClock=s=>fmtH(lyIso(s)),lyWhen=w=>{const f=s=>{const i=lyIso(s);return i.slice(0,10)===lyIso(lyNowS()).slice(0,10)?fmtH(i):lyDay(i)+' '+fmtH(i)};return w.a>lyNowS()?w.b?t('lyWFrom',{a:f(w.a),b:f(w.b)}):f(w.a):w.b?t('lyWTo',{t:f(w.b)}):''};
// When the map opens: a mark on the button when there is a warning for the person's place
async function lyPeek(){try{await lyWarnings();const id=lyRegion(rd.p.lat,rd.p.lon),l=Math.max(0,...lyMem.warn.w.filter(w=>w.r.includes(id)&&w.a<=lyNowS()&&(!w.b||w.b>lyNowS())).map(w=>w.l)),b=$('#lyBar [data-ly=warn]');if(!b)return;b.classList.toggle('al',l>0);if(!l)b.removeAttribute('aria-label');else{b.style.setProperty('--al',LY_WCOL[l]);b.setAttribute('aria-label',t('ly_warn')+', '+t('lyW'+l+'n'))}}catch(e){}}

// ----- Pictures from the satellite -----
// EUMETSAT's open map service (EUMETView), asked by the browser for the whole map of the area, always the same: nothing about the place of the person is sent.
const LY_EUM='https://view.eumetsat.int/geoserver/';
async function lySatTime(layer){
  const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000);
  try{const r=await fetch(`${LY_EUM}mtg_fd/${layer}/wms?service=WMS&version=1.3.0&request=GetCapabilities`,{signal:ac.signal}),x=r.ok?await r.text():'',m=x.match(/<Dimension[^>]*name="time"[^>]*default="([^"]+)"/),s=m?Date.parse(m[1])/1000:NaN;if(!Number.isFinite(s))throw new Error('time');return s}finally{clearTimeout(tm)}
}
const lyHave=(T,k)=>(lyMem[k==='s'?'sat':'lit']||[]).filter(f=>f.img&&T.includes(f.t));
// Loads the pictures of these times that are not here yet, the newest first and four at a time. make(f) turns a picture into what the map draws.
async function lyShots(k,layer,T,w,fmt,make,live,put){
  const id=k==='s'?'sat':'lit',B=RD_BOX.map,R=111319.4908,h=Math.round(w*(mercY(B.n)-mercY(B.s))/(B.e-B.w)),bb=[B.w,mercY(B.s),B.e,mercY(B.n)].map(x=>Math.round(x*R)).join(','),L=lyMem[id]=(lyMem[id]||[]).filter(f=>T.includes(f.t));
  const todo=T.filter(t=>!L.some(f=>f.t===t));
  const one=t=>new Promise(ok=>{const i=new Image();i.crossOrigin='anonymous';const tm=setTimeout(()=>ok(null),15000);i.onload=()=>{clearTimeout(tm);ok(i)};i.onerror=()=>{clearTimeout(tm);ok(null)};
    i.src=`${LY_EUM}wms?service=WMS&version=1.3.0&request=GetMap&layers=mtg_fd:${layer}&styles=&crs=EPSG:3857&bbox=${bb}&width=${w}&height=${h}&format=${fmt}&transparent=${fmt==='image/png'}&time=${new Date(t*1000).toISOString().slice(0,19)}Z`});
  await Promise.all([0,1,2,3].map(async()=>{let t;while(live()&&(t=todo.shift())!==undefined){const i=await one(t);if(!i||!live())continue;const f={k,t,img:i};try{make(f)}catch(e){continue}L.push(f);L.sort((a,b)=>a.t-b.t);if(put)put(()=>lyHave(T,k))}}));
}
const lyCorner=o=>({o,x0:RD_BOX.map.w,x1:RD_BOX.map.e,y0:mercY(RD_BOX.map.n),y1:mercY(RD_BOX.map.s)});
// Infrared grey to cloud: warm ground (dark) is see-through, cold high cloud (bright) is white
// from: the grey where cloud begins, to: where it is full white
function lyCloudPx(d,from=72,to=160){for(let i=0;i<d.length;i+=4){const v=d[i],q=Math.max(0,Math.min(1,(v-from)/(to-from))),a=q*q*(3-2*q);d[i]=200+55*a;d[i+1]=214+41*a;d[i+2]=234+21*a;d[i+3]=Math.round(a*242)}}
// In a Russian winter the ground itself is as cold as a low cloud, and would be painted as one. The grey of the picture is close to 80 - 2.35 for every degree
// (seas of a known temperature, 24.12.2026), so there cloud begins about 9 degrees under the air of now. In Israel the fixed numbers are right all year.
function lyCloudAt(T){if(!rdA.no)return [72,160];const a=Math.max(72,Math.min(150,100-2.35*(T==null?0:T)));return [a,Math.max(160,a+65)]}
function lyAir(){const d=state.data;if(!d||!d.hourly)return null;const h=new Date(Date.now()+(d.utc_offset_seconds||0)*1000).toISOString().slice(0,13),i=(d.hourly.time||[]).findIndex(x=>x.slice(0,13)===h),v=i<0?[]:lyN(lySer(d.hourly,'temperature_2m',MODELS.map(m=>m.id)),i);return v.length?med(v):null}
function lyCloud(I){const w=I.naturalWidth,h=I.naturalHeight,o=document.createElement('canvas');o.width=w;o.height=h;const g=o.getContext('2d');g.drawImage(I,0,0);const d=g.getImageData(0,0,w,h);lyCloudPx(d.data,...lyCloudAt(rdA.no?lyAir():null));g.putImageData(d,0,0);return lyCorner(o)}
// The flashes of one picture: a mask to paint (null when there are none), and how far the nearest one is from the person's place
function lyFlash(I){
  const w=I.naturalWidth,h=I.naturalHeight,B=RD_BOX.map,yn=mercY(B.n),ys=mercY(B.s),a=rdRead(I,0,0,w,h),m=new ImageData(w,h);let d=1e9,n=0;
  for(let y=0,i=3;y<h;y++){const la=mercLat(yn-(yn-ys)*(y+.5)/h);for(let x=0;x<w;x++,i+=4)if(a[i]>60){n++;m.data[i]=255;d=Math.min(d,km(rd.p.lat,rd.p.lon,la,B.w+(B.e-B.w)*(x+.5)/w))}}
  if(!n)return {o:null,d};const o=document.createElement('canvas');o.width=w;o.height=h;o.getContext('2d').putImageData(m,0,0);return {o,d};
}
const LY_AGE=[[600,'#fffbd6',1],[1200,'#fde047',.85],[1801,'#fb8c2a',.6]];
function lyBolts(L,now){
  L=L.filter(f=>f.m.o).sort((a,b)=>a.t-b.t);if(!L.length)return null;const mk=()=>{const c=document.createElement('canvas');c.width=L[0].m.o.width;c.height=L[0].m.o.height;return c},o=mk(),g=o.getContext('2d'),q=mk(),k=q.getContext('2d');g.shadowBlur=7;
  for(const f of L){const [,c,al]=LY_AGE.find(x=>now-f.t<x[0])||LY_AGE[2];k.globalCompositeOperation='source-over';k.fillStyle=c;k.fillRect(0,0,q.width,q.height);k.globalCompositeOperation='destination-in';k.drawImage(f.m.o,0,0);g.shadowColor=c;g.globalAlpha=al;g.drawImage(q,-.5,-.5);g.drawImage(q,.5,.5)}
  return lyCorner(o);
}
const lyFar=()=>U.imp?96.6:100,lyKm=k=>U.imp?Math.max(5,Math.round(k*.621371/5)*5)+' mi':Math.round(k/5)*5+' '+t('km'); // to the nearest 5
const lyLate=m=>{const f=rd.fr[rd.now];return f&&(lyNowS()-f.t)/60>m?t('rdLate',{t:lyClock(f.t)}):''};

// ----- Towns with a number -----
// The number sits on the town itself and the name under it. The first that fits wins, so big towns come before small ones.
function lyTowns(g,W,H,used,hit,px,py){
  const L=lyNow(),v=rd.v,pts=L.pts?L.pts():rdA.city.map((q,i)=>[q[0],q[1],q[2],i,i]);g.textAlign='center';g.textBaseline='middle';g.lineJoin='round';
  for(const p of pts){if(rdHid(p[2],v))continue;const X=rdX(v,p[1],W),Y=rdY(v,p[0],H);if(X<-30||X>W+30||Y<-10||Y>H+20||!L.pts&&Math.hypot(X-px,Y-py)<16)continue;
    const q=L.pill(p[3]);if(!q)continue;const nm=lyName(rdA.city[p[4]]),z=p[2]===1?12.5:11;g.direction='ltr';g.font='700 13px Heebo,system-ui,sans-serif';const ic=q.dir!==undefined||q.mark?17:0,w=Math.max(28,g.measureText(q.txt).width+13+ic),h=21;
    g.font=`${p[2]===1?600:500} ${z}px Heebo,system-ui,sans-serif`;const nw=g.measureText(nm).width,hw=Math.max(w,nw+4)/2+1,b=[X-hw,Y-h/2-1,X+hw,Y+h/2+z+4];if(hit(b))continue;used.push(b);
    const c=`rgb(${q.col.join()})`;g.beginPath();g.roundRect(X-w/2,Y-h/2,w,h,h/2);g.fillStyle=q.line?'rgba(11,20,36,.92)':c;g.fill();g.lineWidth=q.line?1.6:1;g.strokeStyle=q.line?c:'rgba(8,15,27,.75)';g.stroke();
    const ink=q.line?'#f8fafc':lyInk(q.col);let tx=X;if(ic){lyGlyph(g,X-w/2+12,Y,q,q.line?c:ink);tx=X+ic/2-1}
    g.font='700 13px Heebo,system-ui,sans-serif';g.fillStyle=ink;g.fillText(q.txt,tx,Y+1);
    g.direction=LANG==='he'||LANG==='ar'?'rtl':'ltr';g.font=`${p[2]===1?600:500} ${z}px Heebo,system-ui,sans-serif`;g.lineWidth=3.2;g.strokeStyle='rgba(8,15,27,.9)';g.fillStyle=p[2]===1?'#f1f5fb':'#d3deec';g.strokeText(nm,X,Y+h/2+z/2+2.5);g.fillText(nm,X,Y+h/2+z/2+2.5)}
}
// An arrow that points where the wind or the waves go, or the shape of the agreement
function lyGlyph(g,x,y,q,col){
  g.save();g.translate(x,y);
  if(q.mark){g.fillStyle=col;g.fill(new Path2D(LY_SH[q.mark]));g.strokeStyle='#0b1424';g.lineWidth=1.9;g.lineCap='round';g.stroke(new Path2D(LY_IN[q.mark]))}
  else if(q.dir==null){g.fillStyle=col;g.beginPath();g.arc(0,0,2,0,7);g.fill()}
  else{g.rotate((q.dir+180)*Math.PI/180);g.fillStyle=col;g.fill(LY_ARR||(LY_ARR=new Path2D('M0-7L5 6L0 3.2L-5 6Z')))}
  g.restore();
}
let LY_ARR=null;
// The person's own place: the same number, larger, in the page itself so it is always on top
function lyMine(){
  const e=$('#rdMeV'),L=lyNow(),q=L.num&&!L.pts&&rd.fr.length?L.pill(lyMe()):null;$('#rdMe').classList.toggle('num',!!q);if(!q){e.innerHTML='';return}
  const c=`rgb(${q.col.join()})`,ink=q.line?'#f8fafc':lyInk(q.col);e.style.cssText=q.line?`background:#0b1424;color:${ink}`:`background:${c};color:${ink}`;
  e.innerHTML=(q.mark?`<svg viewBox="-8 -8 16 16"><path d="${LY_SH[q.mark]}" fill="${c}"/><path d="${LY_IN[q.mark]}" fill="none" stroke="#0b1424" stroke-width="1.9" stroke-linecap="round"/></svg>`:q.dir!=null?`<svg viewBox="-8 -8 16 16"><path d="M0-7L5 6L0 3.2L-5 6Z" fill="${q.line?c:ink}" transform="rotate(${Math.round(q.dir+180)%360})"/></svg>`:'')+`<b dir="ltr">${esc(q.txt)}</b>`;
}

// ----- The time bar of several days -----
function lySlider(){
  const F=rd.fr,S=rd.sp={a:F[0].t,b:F[F.length-1].t,now:F[0].t},I='inset-inline-start:',P=x=>Math.max(0,Math.min(100,rdPos(S,x)));let h='<i class="dy" style="width:100%"></i>',i=0;
  // Nights (20:00 to 06:00) are darker; a line and a name for every day that has room
  const night=f=>{const q=+f.iso.slice(11,13);return q>=20||q<6};
  while(i<F.length){if(!night(F[i])){i++;continue}let j=i;while(j<F.length-1&&night(F[j]))j++;h+=`<i class="nt" style="${I}${P(F[i].t)}%;width:${P(F[j].t)-P(F[i].t)}%"></i>`;i=j+1}
  h+='<i class="onf dy" id="rdOnf"></i><i class="on" id="rdOn"></i>';
  const day=[];F.forEach((f,j)=>{const d=f.iso.slice(0,10);if(!day.length||day[day.length-1].d!==d)day.push({d,a:j});day[day.length-1].b=j});
  day.forEach((d,n)=>{const a=P(F[d.a].t),b=n<day.length-1?P(F[day[n+1].a].t):100;if(n)h+=`<u class="d" style="${I}${a}%"></u>`;if(b-a>11)h+=`<s data-d="${d.d}" style="${I}${(a+b)/2}%">${esc(wd(d.d,'short'))}</s>`});
  $('#rdTr').innerHTML=h+'<b class="k fc" id="rdKn"></b>';
}
const lyDay=iso=>{const d=iso.slice(0,10),a=lyIso(lyNowS()).slice(0,10),b=lyIso(lyNowS()+864e2).slice(0,10);return d===a?t('today'):d===b?t('tomorrow'):wd(d,'long')};

// ----- Switching -----
// The frame closest to a time (0 = the first one)
const lyNear=(F,t)=>{let i=0;if(t)F.forEach((f,j)=>{if(Math.abs(f.t-t)<Math.abs(F[i].t-t))i=j});return i};
const lySave=()=>'mm_layer'+(rdA.no?'_'+rdA.id:''); // the layer that was open last, for each area
const lyKeep=['old','fr','all','i','now','ready','fcin','nofc','sp','d'];
function lyChips(){
  $('#lyBar').innerHTML=LY_IDS.filter(k=>rdA.ly.includes(k)).map(k=>`<button data-ly="${k}" aria-pressed="${k===rd.ly}">${lyIco(k)}<span>${esc(t('ly_'+k))}</span></button>`).join('');
  document.querySelectorAll('#lyBar button').forEach(b=>b.onclick=()=>lySet(b.dataset.ly));lyChipIn();
}
function lyChipIn(){const b=$('#lyBar [aria-pressed=true]'),p=$('#lyBar');if(!b)return;const a=b.getBoundingClientRect(),c=p.getBoundingClientRect();p.scrollBy({left:a.left+a.width/2-c.left-c.width/2,behavior:rdCalm()?'auto':'smooth'})}
function lySet(id){
  if(id===rd.ly||!rdA.ly.includes(id))return;rdPlay(false);rd.run++; // whatever is still loading for the old layer stops
  if(rd.fr[0]&&rd.fr[0].k==='h')rd.hr=rd.i===rd.now?0:rd.fr[rd.i].t; // the hour that was chosen stays when moving between temperature, wind and waves
  if(rd.ly==='rain')for(const f of rd.fr)delete f.c; // the painted rain is big: painted again when it is looked at
  rd.st[rd.ly]=Object.fromEntries(lyKeep.map(k=>[k,rd[k]]));const s=rd.st[id]||{fr:[],all:[],i:0,now:0,ready:false,fcin:false,nofc:false,sp:null,d:null};for(const k of lyKeep)rd[k]=s[k];if(!rd.fr.length&&!(LY[id].still&&rd.d))rd.ready=false;
  rd.ly=id;rd.fade=null;try{localStorage.setItem(lySave(),JSON.stringify(id))}catch(e){};document.querySelectorAll('#lyBar button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.ly===id));lyChipIn();lyFrame();
  if(rd.fr.length){if(rd.fr[0].k==='h')rd.i=lyNear(rd.fr,rd.hr);rdNow()}else rdPoint(),rdNote();rdDraw();rdGet(!rd.fr.length); // with pictures already here it is only a refresh: the rain does not start to play again
}
// The parts of the bottom panel that belong to a layer: the bar, the colour scale and the credits
function lyFrame(){
  const L=lyNow(),bar=!L.still;$('#rdErr').hidden=true;$('#rdBox').hidden=false;$('.rdc').hidden=!bar;const rtl=document.documentElement.dir==='rtl',to=`to ${rtl?'left':'right'}`;
  if(!rd.fr.length){$('#rdTr').innerHTML='';$('#rdClock').innerHTML='&nbsp;';$('#rdAgo').textContent='';$('#rdBub').classList.remove('fc')}
  let h='';if(L.legend)h=L.legend();else if(L.marks){const S=lyCol(rd.ly),a=L.marks[0],b=L.marks[L.marks.length-1],p=v=>(v-a)/(b-a)*100;
    h=`<i style="background:linear-gradient(${to},${[...S.filter(q=>q[0]<b).map(q=>`${q[1]} ${p(q[0]).toFixed(1)}%`),`rgb(${lyRgb(S,b).join()}) 100%`].join(',')})"></i><div class="lym">${L.marks.map((v,i)=>`<span style="inset-inline-start:${p(v)}%"${i?i===L.marks.length-1?' class="z"':'':' class="a"'}>${esc(String(L.mark(v)))}${i===L.marks.length-1&&L.unit?' '+esc(L.unit()):''}</span>`).join('')}</div>`}
  else if(rd.ly==='rain')h=`<i style="background:linear-gradient(${to},${RD_PAL.map(q=>`${q[1]} ${q[0]*100}%`).join(',')})"></i><div>${['rdL1','rdL2','rdL3','rdL4'].map(k=>`<span>${esc(t(k))}</span>`).join('')}</div>`;
  $('#rdLeg').innerHTML=h;$('#rdLeg').className='rdl'+(L.legend&&!L.img?' keep':'');$('#rdLeg').hidden=!h;$('#rdCr').textContent=t(L.cr||'rdCredit');$('#rdErr p').textContent=t(rd.ly==='rain'?'rdFail':'lyFail');$('#rdStage').setAttribute('aria-label',t('ly_'+rd.ly));
}
// Loads the layer that is open. The rain has its own way (radar.js).
function rdGet(first){return rd.ly==='rain'?rdLoad(first):lyLoad(first)}
async function lyLoad(first){
  const run=++rd.run,L=lyNow(),live=()=>run===rd.run&&rdOpen();let shown=false;
  // Puts what there is so far on the bar and the map. The person stays on the hour or the picture they chose.
  const put=fill=>{if(!live())return true;let F=null;try{F=fill()}catch(e){}if(!F||!F.length&&!L.still)return false;
    const cur=rd.fr[rd.i],at=rd.i===rd.now;rd.fr=rd.all=F;rd.now=L.last?F.length-1:0;rd.ready=true;$('#rdErr').hidden=true;$('#rdBox').hidden=false;
    let i=rd.now;if(cur&&!at)i=lyNear(F,cur.t);else if(!cur&&F[0]&&F[0].k==='h')i=lyNear(F,rd.hr);
    if(F.length){rdSlider();rdShow(i)}rdPoint();rdNote();rdDraw();return shown=true};
  let fill=null;try{fill=await L.load(first,live,put)}catch(e){}
  if(!live()||fill&&put(fill)||shown)return;
  if(rd.fr.length||L.still&&rd.d){rdNow();if(L.still){lyFrame();rdDraw()}return}$('#rdBox').hidden=true;$('#rdErr').hidden=false;rd.ready=true;rdPoint();rdNote();
}
const LY_ICO={
  rain:'<path d="M7 14.5a4 4 0 1 1 .6-7.9A5.2 5.2 0 0 1 17.5 8a3.4 3.4 0 0 1-.4 6.5"/><path d="M8.5 17.5l-1 2.5M12.5 15.5l-1.6 4M16 17.5l-1 2.5"/>',
  temp:'<path d="M10 13.6V5.5a2.5 2.5 0 0 1 5 0v8.1a4.2 4.2 0 1 1-5 0z"/><path d="M12.5 9v8"/><circle cx="12.5" cy="17" r="1.2" fill="currentColor"/>',
  wind:'<path d="M3 9h10.5a2.7 2.7 0 1 0-2.6-3.5M3 13h15a2.7 2.7 0 1 1-2.6 3.5M3 17h7.5a2 2 0 1 1-1.9 2.6"/>',
  agree:'<circle cx="9" cy="9.5" r="5"/><circle cx="15" cy="9.5" r="5"/><circle cx="12" cy="14.7" r="5"/>',
  sea:'<path d="M3 10c1.8 0 1.8-2 3.6-2s1.8 2 3.6 2 1.8-2 3.6-2 1.8 2 3.6 2S19.2 8 21 8M3 16c1.8 0 1.8-2 3.6-2s1.8 2 3.6 2 1.8-2 3.6-2 1.8 2 3.6 2 1.8-2 3.6-2"/>',
  warn:'<path d="M12 4.2L21 19.5H3z"/><path d="M12 10v4.5M12 17v.1"/>',
  sat:'<path d="M7 18a4 4 0 1 1 .6-7.9A5.2 5.2 0 0 1 17.5 11.5a3.4 3.4 0 0 1-.4 6.5z"/><path d="M12 5.5A4 4 0 0 1 19 7.5a2.8 2.8 0 0 1 1.8 3"/>',
  lit:'<path d="M13.5 3L6 13.5h5L10 21l8-11h-5.2z"/>'};
const lyIco=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LY_ICO[k]}</svg>`;
if(typeof module!=='undefined'&&module.exports)module.exports={lyCloudAt,lyInRing,lyShift,lyCloudPx,LY_COL,LY_SEA,LY_IDS,lyRgb,lyInk,lyDir,lyAgree,lyGrid,lyField};
