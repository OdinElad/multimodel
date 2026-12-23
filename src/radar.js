// ===== Rain radar, Israel (2.6.0; decided by Elad on 16.12.2026, with the forecast for the next hour from 17.12.2026) =====
// Images: Israel Meteorological Service, through our server (api.php?radar=1), because the site has no CORS. The credit line is part of the screen.
// The map under the rain is drawn here: coastline and lakes only (Natural Earth, public domain), no borders and no outside map service.
// Coordinates are thousandths of a degree, [lon, lat, dlon, dlat, ...].
const RD_BASE={"land":[[33476,31142,-177,71,-29,4,31,-1,105,-32],[33262,31224,-109,8,-50,-5,-168,-79,11,15,159,77],[31945,31521,80,-121,32,-25,47,-14,96,-66,-31,6,-99,53,21,-7,-7,12,-28,4,-61,32,-27,42,26,1,-94,97],[31913,31211,7,-8,7,8,-1,-24,61,43,22,-6,-14,0,14,-13,14,13,14,-7,-7,-27,14,6,-14,-20,7,-26,-21,-22,34,14,20,-35,-26,-21,13,-6,27,4,7,-4,-7,-14,22,-13,14,0,12,13,-25,7,-9,20,48,-13,-8,13,21,0,-6,14,13,7,14,-7,-4,11,8,7,11,1,11,-17,28,-4,38,14,11,18,-2,18,-19,15,28,0,5,43,-24,45,12,7,-36,14,-33,-1,-7,17,124,-24,13,-29,46,-15,91,-78,29,-42,56,-36,36,-10,86,3,74,17,165,74,0,-7,-87,-47,-173,-49,48,0,-14,-13,30,0,18,13,21,-6,61,34,62,21,25,-9,-11,-12,10,3,24,10,0,8,-27,0,13,11,42,-26,6,-20,-14,0,49,-10,13,17,-14,13,48,15,-4,7,11,27,-34,-21,-6,-6,6,-7,-76,6,31,3,45,52,49,14,19,16,11,4,17,0,0,-6,-27,0,0,-7,59,-65,-32,-17,-7,6,26,-29,-12,-32,55,16,33,-2,-13,13,-13,-7,0,7,67,28,8,0,-8,-8,8,-7,15,7,19,-13,-1,20,15,1,-41,6,109,7,-8,19,28,4,0,18,94,-27,92,-14,0,7,56,-4,206,46,193,66,176,98,58,50,21,31,46,30,20,30,111,110,131,188,102,186,31,108,14,7,81,214,72,289,46,264,14,7,58,-14,39,40,13,39,-2,12,-13,5,13,76,18,51,-4,18,14,13,-6,20,25,32,23,7,20,30,-6,7,13,-7,30,55,4,30,-21,25,37,32,19,44,6,54,25,35,-4,13,78,56,52,129,-7,7,16,11,12,41,16,9,39,93,6,68,-13,30,17,11,30,-10,55,7,21,35,-7,6,28,42,27,6,-14,21,0,24,21,75,-18,34,-3,48,21,21,5,63,12,26,24,17,17,-11,45,73,55,25,18,20,-19,30,19,-4,79,17,80,61,4,82,-58,129,1821,0,0,-6050,-2961,0,50,129,-6,17,9,44,-17,10,31,64,8,42,-11,39,21,40,35,146,33,19,-6,54,12,-6,8,7,-11,32,17,23,7,91,29,67,-1,16,-37,26,-49,-70,-24,0,-27,-18,-22,-39,-13,-4,8,-8,-15,-9,1,-11,-14,-5,7,-8,-75,-77,8,-20,-16,-41,0,-51,-34,-35,-20,-57,0,-73,12,-22,-1,-23,-39,-22,-7,-18,7,-86,-27,-17,0,-55,13,-20,-9,-6,1,-29,-19,-36,-1400,0,22,64,-53,73,-8,63,11,18,-12,58,12,14,-7,13,-18,10,-8,19,-19,-1,-47,34,-18,36,-103,101,-72,41,-18,54,-29,19,-22,44,0,54,-75,42,7,0,-4,7,-16,7,6,14,-14,-17,8,-11,-14,0,9,84,-12,40,-31,20,10,134,-43,61,-43,29,20,22,0,28,-53,55,12,10,-6,10,7,3,-23,24,16,8,0,27,-21,-35,15,-33,-18,19,-41,0,-36,-30,-9,-17,5,-33,37,-15,-117,-133,-29,-46,-7,-57,-19,-39,50,-66,63,-39,130,-118,24,-77,27,-49,-3,-24,30,-108,1,-22,-35,-41,7,-10,-7,-65,48,-51,8,-41,68,-76,36,-6,22,-21,28,-78,-935,0,0,2503],[33371,34731,-125,-33,-72,7,-88,-10,-60,-44,-16,-26,-1,-28,21,-28,-89,0,4,25,-31,63,-80,14,-85,-21,-83,2,-109,47,-81,14,-59,37,982,0]],"lakes":[[32560,30180,-16,30,-7,-7,0,27,-6,-1,-39,36,-34,-24,-60,39,-54,19,-47,48,13,34,-4,19,20,13,46,16,14,-7,62,-75,6,-34,-4,-10,10,-11,29,-14,38,-5,24,-23,6,8,7,-8,-7,-6,15,-7,-8,-2,9,-23,-4,-22],[35528,31164,-24,-25,13,-23,-7,-12,-34,-18,-60,8,-15,7,-8,12,-5,29,-24,34,-5,34,11,25,31,-5,20,22,40,-33,65,-30],[35578,31701,-23,-163,17,-70,-27,-114,3,-22,-24,-22,-20,-4,6,62,-19,-1,-49,-45,-27,5,-9,18,-12,91,7,36,-8,42,22,52,-7,49,69,116,30,25,52,10,27,-13,2,-22],[35641,32821,-6,-27,6,-22,-6,-2,-1,-18,-35,-34,-22,2,-11,37,-17,13,-32,51,7,31,31,29,37,17,22,-2,24,-21]]};
const RD_CITY=[[32.794,34.99,'חיפה','Haifa','حيفا','Хайфа',0],[32.08,34.78,'תל אביב','Tel Aviv','تل أبيب','Тель-Авив',0],[31.778,35.22,'ירושלים','Jerusalem','القدس','Иерусалим',0],[31.252,34.791,'באר שבע','Beersheba','بئر السبع','Беэр-Шева',0],
  [29.557,34.95,'אילת','Eilat','إيلات','Эйлат',0],[33.207,35.57,'קריית שמונה','Kiryat Shmona','كريات شمونة','Кирьят-Шмона',0],[32.794,35.53,'טבריה','Tiberias','طبريا','Тверия',1],[30.61,34.801,'מצפה רמון','Mitzpe Ramon','متسبيه رمون','Мицпе-Рамон',0],
  [32.434,34.92,'חדרה','Hadera','الخضيرة','Хадера',1],[32.329,34.857,'נתניה','Netanya','نتانيا','Нетания',1],[31.8,34.65,'אשדוד','Ashdod','أشدود','Ашдод',1],[32.607,35.289,'עפולה','Afula','العفولة','Афула',1],[33.008,35.098,'נהריה','Nahariya','نهاريا','Нагария',1]];
// Colours of the IMS scale, mm per hour: the legend under the map
const RD_COL=['#0165ef','#00c3c9','#00a09b','#008c4d','#00b02c','#01d31c','#12f218','#7cff21','#fefd19','#ffcf00','#ffa800','#ff7d01','#fb3f00','#e10a12','#d00078','#ff00fe'];
// Where each kind of image lies: m (measured) is a web-mercator image, f (forecast) is a plain latitude and longitude grid
const RD_BOX={m:{s:29.387,n:34.627,w:31.976,e:37.653},f:{s:28.78,n:33.99,w:33.46,e:36.5}};
const RD_SPAN=[1.3,2.9,5.6]; // width of the map in degrees of longitude: close, region, all
const RD_LATE_MIN=30; // a normal image is up to about 15 minutes old
const mercY=lat=>180/Math.PI*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
const mercLat=y=>360/Math.PI*Math.atan(Math.exp(y*Math.PI/180))-90;
function radarHere(p){return !!p&&p.lat>=29.3&&p.lat<=33.5&&p.lon>=34.1&&p.lon<=36}
// The visible square: centred on the place, and pushed back inside the area of the images. {x,y: centre in mercator degrees, s: width}
function rdView(p,z){
  const s=RD_SPAN[z],B=RD_BOX.m,h=s/2,yn=mercY(B.n),ys=mercY(B.s),cl=(v,a,b)=>a>b?(a+b)/2:Math.min(b,Math.max(a,v));
  return {s,x:cl(p.lon,B.w+h,B.e-h),y:cl(mercY(p.lat),ys+h,yn-h)};
}
const rdX=(v,lon,W)=>(lon-v.x)/v.s*W+W/2,rdY=(v,lat,W)=>(v.y-mercY(lat))/v.s*W+W/2;
// Horizontal strips that bend the forecast image (even steps of latitude) onto the mercator map: [source y, source height, screen y, screen height]
function rdStrips(v,W,ih,n){
  const B=RD_BOX.f,out=[];for(let i=0;i<n;i++){const a=B.n-(B.n-B.s)*i/n,b=B.n-(B.n-B.s)*(i+1)/n,y0=rdY(v,a,W),y1=rdY(v,b,W);if(y1<0||y0>W)continue;out.push([ih*i/n,ih/n,y0,y1-y0])}
  return out;
}
let rd={fr:[],i:0,z:1,play:false,tm:0,poll:0,run:0};
const rdOpen=()=>$('#ovR').classList.contains('show');

function rdDraw(){
  const c=$('#rdMap');if(!c||!rd.p)return;const W=Math.round((c.clientWidth||340)*Math.min(2.5,devicePixelRatio||1));if(c.width!==W){c.width=W;c.height=W}
  const g=c.getContext('2d'),v=rdView(rd.p,rd.z),k=W/(c.clientWidth||340);
  const poly=(rings,fill,line)=>{g.beginPath();for(const r of rings){let x=0,y=0;for(let i=0;i<r.length;i+=2){x+=r[i];y+=r[i+1];const X=rdX(v,x/1000,W),Y=rdY(v,y/1000,W);i?g.lineTo(X,Y):g.moveTo(X,Y)}g.closePath()}g.fillStyle=fill;g.fill('evenodd');if(line){g.strokeStyle=line;g.lineWidth=1.2*k;g.stroke()}};
  g.fillStyle='#16325f';g.fillRect(0,0,W,W);
  poly(RD_BASE.land,'#2c4a45','#7fa3b8');poly(RD_BASE.lakes,'#16325f','#7fa3b8');
  const f=rd.fr[rd.i];
  if(f&&f.img){g.save();g.globalAlpha=.85;g.imageSmoothingEnabled=true;const B=RD_BOX[f.k],x=rdX(v,B.w,W),w=rdX(v,B.e,W)-x;
    if(f.k==='m')g.drawImage(f.img,x,rdY(v,B.n,W),w,rdY(v,B.s,W)-rdY(v,B.n,W));
    else for(const s of rdStrips(v,W,f.img.naturalHeight||f.img.height,48))g.drawImage(f.img,0,s[0],f.img.naturalWidth||f.img.width,s[1],x,s[2],w,s[3]+.6);
    g.restore()}
  g.font=`600 ${12.5*k}px Heebo,system-ui,sans-serif`;g.textAlign='center';g.lineJoin='round';
  const li=2+Math.max(0,['he','en','ar','ru'].indexOf(LANG)),L=LANG==='he'?2:li<3?3:li;
  const px=rdX(v,rd.p.lon,W),py=rdY(v,rd.p.lat,W);
  for(const q of RD_CITY){if(q[6]&&rd.z>0)continue;const X=rdX(v,q[1],W),Y=rdY(v,q[0],W);if(X<20*k||X>W-20*k||Y<16*k||Y>W-6*k||Math.hypot(X-px,Y-py)<26*k)continue;
    g.fillStyle='#fff';g.beginPath();g.arc(X,Y,2.2*k,0,7);g.fill();g.strokeStyle='rgba(8,20,45,.85)';g.lineWidth=3.5*k;g.strokeText(q[L],X,Y-6*k);g.fillText(q[L],X,Y-6*k)}
  g.beginPath();g.arc(px,py,7*k,0,7);g.fillStyle='#fff';g.fill();g.beginPath();g.arc(px,py,4.6*k,0,7);g.fillStyle='#e11d48';g.fill();
}
function rdTxt(){
  const f=rd.fr[rd.i];if(!f)return;const off=(state.data&&state.data.utc_offset_seconds)||7200,iso=new Date((f.t+off)*1000).toISOString();
  const m=Math.round((f.t-(Date.now()/1000+rd.skew))/60);
  $('#rdClock').textContent=fmtH(iso.slice(0,16));const a=$('#rdAgo');
  a.textContent=f.k==='f'?t('rdIn',{m:Math.max(1,m)}):t('rdAgo',{m:Math.max(0,-m)});a.classList.toggle('fc',f.k==='f');
  const s=$('#rdSl');s.value=rd.i;s.setAttribute('aria-valuetext',$('#rdClock').textContent+', '+a.textContent);
}
function rdShow(i){rd.i=Math.max(0,Math.min(rd.fr.length-1,i));rdDraw();rdTxt()}
function rdPlay(on){
  clearTimeout(rd.tm);rd.play=on&&rd.fr.length>1;const b=$('#rdPlay');b.textContent=rd.play?'⏸':'▶';b.setAttribute('aria-label',t(rd.play?'rdPause':'rdPlay'));
  if(!rd.play)return;
  const step=()=>{if(!rdOpen()||!rd.play)return rdPlay(false);if(!document.hidden)rdShow(rd.i>=rd.fr.length-1?0:rd.i+1);rd.tm=setTimeout(step,rd.i===rd.fr.length-1?1600:rd.i===rd.now?900:380)};
  rd.tm=setTimeout(step,500);
}
// Is there rain in these pixels? A dry radar image still has up to about 20 lone specks (echoes, seen on 22.12.2026), so rain is a solid spot, or many pixels.
function rdRainIn(a,w,h){
  const on=(x,y)=>a[(y*w+x)*4+3]>30;let n=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(on(x,y)){if(++n>40)return true;if(x&&y&&x<w-1&&y<h-1&&on(x-1,y)&&on(x+1,y)&&on(x,y-1)&&on(x,y+1))return true}
  return false;
}
// Is it wet at one point? A fifth of the pixels within about 2 km, so one speck next to the point is not rain. null = cannot tell.
function rdWetIn(a,w,h,cx,cy,r){let n=0,k=0;for(let y=Math.max(0,Math.floor(cy-r));y<=Math.min(h-1,cy+r);y++)for(let x=Math.max(0,Math.floor(cx-r));x<=Math.min(w-1,cx+r);x++){if((x+.5-cx)**2+(y+.5-cy)**2>r*r)continue;n++;if(a[(y*w+x)*4+3]>30)k++}return n?k>=n*.2:null}
// Where a point lies in an image of kind m or f: {x, y, r} in pixels, r = 2 km
function rdPix(k,p,w,h){const B=RD_BOX[k],yn=mercY(B.n),ys=mercY(B.s);return {x:(p.lon-B.w)/(B.e-B.w)*w,y:k==='m'?(yn-mercY(p.lat))/(yn-ys)*h:(B.n-p.lat)/(B.n-B.s)*h,r:2/111.2/Math.cos(p.lat*Math.PI/180)/(B.e-B.w)*w}}
function rdWetAt(f,p){
  try{const I=f.img,q=rdPix(f.k,p,I.naturalWidth||I.width,I.naturalHeight||I.height),s=Math.ceil(q.r)+2,x0=Math.floor(q.x)-s,y0=Math.floor(q.y)-s,c=document.createElement('canvas');c.width=c.height=2*s+1;
    const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(I,-x0,-y0);return rdWetIn(g.getImageData(0,0,2*s+1,2*s+1).data,2*s+1,2*s+1,q.x-x0,q.y-y0,q.r);
  }catch(e){return null}
}
// The answer in one line: raining here now, about when it starts or stops, or no rain as far as the forecast goes (IMS publishes about 50 minutes ahead).
// now: wet at the last measurement. next: [{m: minutes from now, wet}] of the forecast. Without a forecast of at least 40 minutes, only "now" is said.
function rdOutlook(now,next){
  if(now==null)return null;const L=next.filter(x=>x.m>0&&x.wet!=null),far=L.length&&L[L.length-1].m>=40,r5=m=>Math.max(5,Math.round(m/5)*5);
  if(now){if(far&&!L[L.length-1].wet){let i=L.length-1;while(i>0&&!L[i-1].wet)i--;return ['rdPtStop',r5(L[i].m)]}return ['rdPtNow']}
  const s=L.find(x=>x.wet);return s?['rdPtIn',r5(s.m)]:far?['rdPtNo',Math.floor(L[L.length-1].m/5)*5]:null;
}
// Does the last measured image show any rain inside the visible square?
function rdAnyRain(f,v){
  try{const B=RD_BOX.m,I=f.img,w=I.naturalWidth||I.width,h=I.naturalHeight||I.height,yn=mercY(B.n),ys=mercY(B.s),kx=w/(B.e-B.w),ky=h/(yn-ys);
    const x0=Math.max(0,Math.floor((v.x-v.s/2-B.w)*kx)),y0=Math.max(0,Math.floor((yn-v.y-v.s/2)*ky)),cw=Math.max(1,Math.min(w-x0,Math.ceil(v.s*kx))),ch=Math.max(1,Math.min(h-y0,Math.ceil(v.s*ky)));
    const c=document.createElement('canvas');c.width=cw;c.height=ch;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(I,-x0,-y0);const a=g.getImageData(0,0,cw,ch).data;return rdRainIn(a,cw,ch);
  }catch(e){return null}
}
function rdNote(){
  const n=$('#rdNote'),f=rd.fr[rd.now];if(!f){n.hidden=true;return}
  const late=(Date.now()/1000+rd.skew-f.t)/60>RD_LATE_MIN,off=(state.data&&state.data.utc_offset_seconds)||7200;
  n.textContent=late?t('rdLate',{t:fmtH(new Date((f.t+off)*1000).toISOString().slice(0,16))}):rdAnyRain(f,rdView(rd.p,rd.z))===false?t('rdDry'):'';n.hidden=!n.textContent;
}
function rdPoint(){
  const e=$('#rdPt'),f=rd.fr[rd.now],now=Date.now()/1000+rd.skew;let o=null;
  if(f&&(now-f.t)/60<=RD_LATE_MIN)o=rdOutlook(rdWetAt(f,rd.p),rd.fr.filter(x=>x.k==='f').map(x=>({m:(x.t-now)/60,wet:rdWetAt(x,rd.p)})));
  e.textContent=o?t(o[0],{m:o[1]}):'';e.classList.toggle('wet',!!o&&o[0]!=='rdPtNo');
}
function rdImg(f){return new Promise(ok=>{const i=new Image();i.crossOrigin='anonymous';const tm=setTimeout(()=>ok(null),12000);i.onload=()=>{clearTimeout(tm);ok(i)};i.onerror=()=>{clearTimeout(tm);ok(null)};i.src=`${OBS_API}?radar_img=${encodeURIComponent(f)}`})}
async function rdLoad(first){
  const run=++rd.run,fail=()=>{if(run!==rd.run||!rdOpen())return;if(rd.fr.length){rdNote();rdPoint()}if(first||!rd.fr.length){$('#rdBox').hidden=true;$('#rdErr').hidden=false}};
  let j=null;try{const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000);const r=await fetch(OBS_API+'?radar=1',{signal:ac.signal,cache:'no-store'});clearTimeout(tm);j=r.ok?await r.json():null}catch(e){}
  if(run!==rd.run||!rdOpen())return;
  if(!j||!j.ok||!Array.isArray(j.frames)||!j.frames.some(f=>f.k==='m'))return fail();
  rd.skew=(+j.now||Date.now()/1000)-Date.now()/1000;
  const have=Object.fromEntries(rd.fr.map(f=>[f.f,f.img])),L=j.frames.filter(f=>f&&RD_BOX[f.k]&&Number.isFinite(f.t)&&typeof f.f==='string');
  // The newest measured image first, so the map shows something at once; then the rest
  const last=L.filter(f=>f.k==='m').pop();last.img=have[last.f]||await rdImg(last.f);
  if(run!==rd.run||!rdOpen())return;
  if(first&&last.img){rd.fr=[last];rd.now=rd.i=0;$('#rdErr').hidden=true;$('#rdBox').hidden=false;rdSlider();rdShow(0);rdNote()}
  // Four at a time, from now backwards and then the forecast, so a cold server is not asked for everything at once
  const todo=[...L.filter(f=>f.k==='m').reverse(),...L.filter(f=>f.k==='f')].filter(f=>!f.img&&f!==last&&!(f.img=have[f.f]));
  await Promise.all([0,1,2,3].map(async()=>{let f;while(run===rd.run&&rdOpen()&&(f=todo.shift()))f.img=await rdImg(f.f)}));
  if(run!==rd.run||!rdOpen())return;
  const cur=rd.fr[rd.i],atNow=rd.i===rd.now,ok=L.filter(f=>f.img);if(!ok.some(f=>f.k==='m'))return fail();
  rd.fr=ok;rd.now=ok.map(f=>f.k).lastIndexOf('m');$('#rdErr').hidden=true;$('#rdBox').hidden=false;
  const at=cur&&!atNow?ok.findIndex(f=>f.k===cur.k&&f.t===cur.t):-1;rdSlider();rdShow(at<0?rd.now:at);rdNote();rdPoint();
  if(first&&!matchMedia('(prefers-reduced-motion:reduce)').matches)rdPlay(true);
}
function rdSlider(){const s=$('#rdSl'),n=rd.fr.length-1;s.max=Math.max(1,n);s.disabled=n<1;s.style.setProperty('--p',(n>0?rd.now/n*100:100)+'%')}
function openRadar(){
  if(!radarHere(state.place))return;clearInterval(rd.poll);clearTimeout(rd.tm); // left running when Android's back button closed the screen
  rd={fr:[],i:0,now:0,z:1,play:false,tm:0,poll:0,run:rd.run,skew:0,p:{lat:state.place.lat,lon:state.place.lon}};
  $('#rBody').innerHTML=`<div id="rdErr" hidden><p class="hint">${esc(t('rdFail'))}</p><button class="btn" id="rdAgain" style="width:100%">${esc(t('locRetry'))}</button></div>
    <div id="rdBox"><p class="rdpt" id="rdPt" role="status"></p><div class="rdm"><canvas id="rdMap" role="img" aria-label="${esc(t('rdTitle'))}"></canvas><div class="rdz" role="group" aria-label="${esc(t('rdZoom'))}"><button id="rdP" aria-label="+">+</button><button id="rdM" aria-label="−">−</button></div></div>
    <div class="rdt"><b id="rdClock">&nbsp;</b><span id="rdAgo"></span></div>
    <div class="rdc"><button id="rdPlay" class="rdp">▶</button><input type="range" id="rdSl" min="0" max="1" step="1" value="0" aria-label="${esc(t('rdTime'))}"></div>
    <p class="rdn" id="rdNote" role="status" hidden></p>
    <div class="rdl"><span>${esc(t('rdLight'))}</span><i style="background:linear-gradient(to ${document.documentElement.dir==='rtl'?'left':'right'},${RD_COL.join(',')})"></i><span>${esc(t('rdHeavy'))}</span></div></div>
    <p class="attr rda">${esc(t('rdCredit'))}</p>`;
  $('#ovR').classList.add('show');lockBg();rdDraw();
  $('#rdPlay').onclick=()=>rdPlay(!rd.play);$('#rdPlay').setAttribute('aria-label',t('rdPlay'));$('#rdSl').oninput=e=>{rdPlay(false);rdShow(+e.target.value)};
  const zoom=d=>{rd.z=Math.max(0,Math.min(RD_SPAN.length-1,rd.z+d));$('#rdP').disabled=rd.z===0;$('#rdM').disabled=rd.z===RD_SPAN.length-1;rdDraw();rdNote()};
  $('#rdP').onclick=()=>zoom(-1);$('#rdM').onclick=()=>zoom(1);$('#rdAgain').onclick=()=>{$('#rdErr').hidden=true;$('#rdBox').hidden=false;rdLoad(true)};
  rdLoad(true);clearInterval(rd.poll);const pl=rd.poll=setInterval(()=>{if(!rdOpen())return clearInterval(pl);if(!document.hidden&&rd.fr.length){rdNote();rdPoint();rdLoad(false)}},150000);
}
// Back from the background: the minutes in the text are old by now
if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{if(!document.hidden&&rdOpen()&&rd.fr.length){rdTxt();rdNote();rdPoint();rdLoad(false)}});
function closeRadar(){rd.play=false;clearTimeout(rd.tm);clearInterval(rd.poll);$('#ovR').classList.remove('show');lockBg()}
if(typeof module!=='undefined'&&module.exports)module.exports={mercY,mercLat,rdView,rdX,rdY,rdStrips,rdRainIn,rdWetIn,rdPix,rdOutlook,radarHere,RD_BOX,RD_BASE,RD_SPAN};
