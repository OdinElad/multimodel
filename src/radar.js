// ===== Rain radar, Israel (2.6.0; decided by Elad on 16.12.2026, with the forecast for the next hour from 17.12.2026; full-screen map from 2.8.0) =====
// Images: Israel Meteorological Service, through our server (api.php?radar=1), because the site has no CORS. The credit line is part of the screen.
// The map under the rain is ours: map/base.webp (relief) and map/lines.json (coast, lakes, roads, towns' areas), built by tools/radar_map from public data
// and loaded only when the radar opens. No outside map service, and no borders. Credits: map/CREDITS.md.
// Towns: [lat, lon, level, he, en, ar, ru]. Level 1 always, 2 from the region view, 3 when closer. The first that fits wins, so order matters.
const RD_CITY=[[32.794,34.99,1,'חיפה','Haifa','حيفا','Хайфа'],[32.08,34.78,1,'תל אביב','Tel Aviv','تل أبيب','Тель-Авив'],[31.778,35.22,1,'ירושלים','Jerusalem','القدس','Иерусалим'],[31.252,34.791,1,'באר שבע','Beersheba','بئر السبع','Беэр-Шева'],[29.557,34.95,1,'אילת','Eilat','إيلات','Эйлат'],
  [31.95,35.93,1,'עמאן','Amman','عمّان','Амман'],[33.89,35.5,1,'ביירות','Beirut','بيروت','Бейрут'],[33.51,36.29,1,'דמשק','Damascus','دمشق','Дамаск'],
  [33.207,35.57,2,'קריית שמונה','Kiryat Shmona','كريات شمونة','Кирьят-Шмона'],[32.794,35.53,2,'טבריה','Tiberias','طبريا','Тверия'],[33.008,35.098,2,'נהריה','Nahariya','نهاريا','Нагария'],[32.607,35.289,2,'עפולה','Afula','العفولة','Афула'],[32.329,34.857,2,'נתניה','Netanya','نتانيا','Нетания'],
  [31.8,34.65,2,'אשדוד','Ashdod','أشدود','Ашдод'],[31.669,34.571,2,'אשקלון','Ashkelon','عسقلان','Ашкелон'],[32.434,34.92,2,'חדרה','Hadera','الخضيرة','Хадера'],[30.61,34.801,2,'מצפה רמון','Mitzpe Ramon','متسبيه رمون','Мицпе-Рамон'],[31.07,35.033,2,'דימונה','Dimona','ديمونا','Димона'],
  [32.221,35.262,2,'שכם','Nablus','نابلس','Наблус'],[31.53,35.095,2,'חברון','Hebron','الخليل','Хеврон'],[31.505,34.464,2,'עזה','Gaza','غزة','Газа'],[32.556,35.85,2,'אירביד','Irbid','إربد','Ирбид'],[33.27,35.204,2,'צור','Tyre','صور','Тир'],[33.557,35.373,2,'צידון','Sidon','صيدا','Сидон'],[31.132,33.803,2,'אל-עריש','Arish','العريش','Эль-Ариш'],[31.185,35.705,2,'כרכ','Karak','الكرك','Карак'],[30.195,35.736,2,'מעאן','Maan','معان','Маан'],
  [32.965,35.496,3,'צפת','Safed','صفد','Цфат'],[32.919,35.304,3,'כרמיאל','Karmiel','كرميئيل','Кармиэль'],[32.7,35.297,3,'נצרת','Nazareth','الناصرة','Назарет'],[32.927,35.083,3,'עכו','Acre','عكا','Акко'],[32.497,35.497,3,'בית שאן','Beit Shean','بيسان','Бейт-Шеан'],[32.992,35.691,3,'קצרין','Katzrin','كتسرين','Кацрин'],[33.28,35.574,3,'מטולה','Metula','المطلة','Метула'],[33.017,35.271,3,'מעלות','Maalot','معالوت','Маалот'],
  [32.659,35.11,3,'יקנעם','Yokneam','يوكنعام','Йокнеам'],[32.573,34.953,3,'זכרון יעקב','Zikhron Yaakov','زخرون يعقوب','Зихрон-Яаков'],[32.517,35.152,3,'אום אל-פחם','Umm al-Fahm','أم الفحم','Умм-эль-Фахм'],[32.165,34.844,3,'הרצליה','Herzliya','هرتسليا','Герцлия'],[32.178,34.907,3,'כפר סבא','Kfar Saba','كفار سابا','Кфар-Сава'],[32.087,34.887,3,'פתח תקווה','Petah Tikva','بيتاح تكفا','Петах-Тиква'],[31.894,34.811,3,'רחובות','Rehovot','رحوفوت','Реховот'],[31.898,35.01,3,'מודיעין','Modiin','موديعين','Модиин'],[31.747,34.988,3,'בית שמש','Beit Shemesh','بيت شيمش','Бейт-Шемеш'],
  [31.61,34.764,3,'קריית גת','Kiryat Gat','كريات جات','Кирьят-Гат'],[31.525,34.596,3,'שדרות','Sderot','سديروت','Сдерот'],[31.423,34.589,3,'נתיבות','Netivot','نتيفوت','Нетивот'],[31.393,34.754,3,'רהט','Rahat','رهط','Рахат'],[31.258,35.213,3,'ערד','Arad','عراد','Арад'],[31.46,35.392,3,'עין גדי','Ein Gedi','عين جدي','Эйн-Геди'],[30.988,34.929,3,'ירוחם','Yeruham','يروحام','Йерухам'],[30.612,35.187,3,'ספיר','Sapir','سابير','Сапир'],[29.893,35.06,3,'יטבתה','Yotvata','يطبتا','Йотвата'],
  [32.461,35.3,3,'ג\'נין','Jenin','جنين','Дженин'],[31.905,35.204,3,'רמאללה','Ramallah','رام الله','Рамалла'],[31.857,35.444,3,'יריחו','Jericho','أريحا','Иерихон'],[32.105,35.172,3,'אריאל','Ariel','أريئيل','Ариэль'],[29.53,35.006,3,'עקבה','Aqaba','العقبة','Акаба'],[32.07,36.09,3,'זרקא','Zarqa','الزرقاء','Эз-Зарка'],[32.62,36.1,3,'דרעא','Daraa','درعا','Даръа'],[31.72,35.793,3,'מידבא','Madaba','مادبا','Мадаба']];
// Colours of the IMS scale from the weakest rain to the strongest: a pixel is read as a place on this scale (1 to 16) and painted again in our colours.
const RD_COL=['#0165ef','#00c3c9','#00a09b','#008c4d','#00b02c','#01d31c','#12f218','#7cff21','#fefd19','#ffcf00','#ffa800','#ff7d01','#fb3f00','#e10a12','#d00078','#ff00fe'];
// Our colours for the same scale: [place on the scale 0 to 1, colour, alpha]. Blue to amber to magenta, so it can be read without telling red from green.
const RD_PAL=[[0,'#3a7bbd',.42],[.1,'#4aa7e3',.6],[.23,'#64d4e6',.74],[.38,'#f2cf6b',.82],[.5,'#f29932',.86],[.64,'#e3563b',.9],[.77,'#c2277b',.93],[.9,'#e272ed',.96],[1,'#fcefff',.98]];
// Where each kind of image lies: m (measured) is a web-mercator image, f (forecast) is a plain latitude and longitude grid, map is our base map (mercator)
const RD_BOX={m:{s:29.387,n:34.627,w:31.976,e:37.653},f:{s:28.78,n:33.99,w:33.46,e:36.5},map:{s:27.9,n:34.8,w:31.8,e:38.5}};RD_BOX.s=RD_BOX.z=RD_BOX.map; // s, z: the pictures of the clouds and of the lightning cover the whole map
const RD_K=190,RD_KMAX=720; // pixels to one degree of longitude: when the radar opens, and the closest
const RD_LATE_MIN=30; // a normal image is up to about 15 minutes old
const mercY=lat=>180/Math.PI*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
const mercLat=y=>360/Math.PI*Math.atan(Math.exp(y*Math.PI/180))-90;
// The areas that have a map. here: the places it opens for. box: the area of the picture (map/, tools/radar_map). k, kmax: pixels to a degree of longitude when it
// opens and at the closest. u: how many times more kilometres of Israel a pixel to a degree is worth here, so towns and roads appear at the same distance.
// ly: the layers whose sources cover it. The first one opens when none was chosen before.
const RD_MOW=[[55.755,37.617,1,'מוסקבה','Moscow','موسكو','Москва'],[56.859,35.912,1,'טבר','Tver','تفير','Тверь'],[54.193,37.617,1,'טולה','Tula','تولا','Тула'],[54.514,36.261,1,'קלוגה','Kaluga','كالوغا','Калуга'],[54.626,39.736,1,'ריאזן','Ryazan','ريازان','Рязань'],[56.129,40.407,1,'ולדימיר','Vladimir','فلاديمير','Владимир'],[57.626,39.884,1,'ירוסלבל','Yaroslavl','ياروسلافل','Ярославль'],[57,40.974,1,'איוואנובו','Ivanovo','إيفانوفو','Иваново'],[57.768,40.927,1,'קוסטרומה','Kostroma','كوستروما','Кострома'],
  [55.08,38.785,2,'קולומנה','Kolomna','كولومنا','Коломна'],[54.916,37.411,2,'סרפוחוב','Serpukhov','سربوخوف','Серпухов'],[55.097,36.61,2,'אובנינסק','Obninsk','أوبنينسك','Обнинск'],[56.333,36.729,2,'קלין','Klin','كلين','Клин'],[56.3,38.134,2,'סרגייב פוסאד','Sergiyev Posad','سيرغييف بوساد','Сергиев Посад'],[56.733,37.167,2,'דובנה','Dubna','دوبنا','Дубна'],[55.507,36.024,2,'מוז\'אייסק','Mozhaysk','موجايسك','Можайск'],[55.806,38.962,2,'אורחובו-זויבו','Orekhovo-Zuyevo','أوريخوفو-زويفو','Орехово-Зуево'],
  [56.036,35.959,2,'וולוקולמסק','Volokolamsk','فولوكولامسك','Волоколамск'],[54.834,38.152,2,'קשירה','Kashira','كاشيرا','Кашира'],[55.577,39.544,2,'שאטורה','Shatura','شاتورا','Шатура'],[56.738,38.856,2,'פרסלבל','Pereslavl','بيريسلافل','Переславль'],[56.262,34.328,2,'רז\'ב','Rzhev','رجيف','Ржев'],[55.21,34.3,2,'ויאזמה','Vyazma','فيازما','Вязьма'],[57.527,38.333,2,'אוגליץ\'','Uglich','أوغليتش','Углич'],[57.186,39.414,2,'רוסטוב','Rostov','روستوف','Ростов'],[58.048,38.858,2,'ריבינסק','Rybinsk','ريبينسك','Рыбинск'],[54.01,38.291,2,'נובומוסקובסק','Novomoskovsk','نوفوموسكوفسك','Новомосковск'],[56.357,41.311,2,'קוברוב','Kovrov','كوفروف','Ковров'],[55.572,42.052,2,'מורום','Murom','موروم','Муром'],[54.937,41.39,2,'קסימוב','Kasimov','كاسيموف','Касимов'],
  [55.43,37.545,3,'פודולסק','Podolsk','بودولسك','Подольск'],[55.889,37.445,3,'חימקי','Khimki','خيمكي','Химки'],[55.982,37.181,3,'זלנוגרד','Zelenograd','زيلينوغراد','Зеленоград'],[55.809,37.958,3,'בלשיחה','Balashikha','بالاشيخا','Балашиха'],[55.677,37.278,3,'אודינצובו','Odintsovo','أودينتسوفو','Одинцово'],[55.91,37.736,3,'מיטישצ\'י','Mytishchi','ميتيشي','Мытищи'],[56.345,37.52,3,'דמיטרוב','Dmitrov','دميتروف','Дмитров'],[55.388,36.733,3,'נארו-פומינסק','Naro-Fominsk','نارو فومينسك','Наро-Фоминск'],[55.917,36.86,3,'איסטרה','Istra','إسترا','Истра'],[55.87,38.443,3,'נוגינסק','Noginsk','نوغينسك','Ногинск'],[55.567,38.23,3,'רמנסקויה','Ramenskoye','رامينسكويه','Раменское'],[55.323,38.681,3,'ווסקרסנסק','Voskresensk','فوسكريسنسك','Воскресенск'],[55.148,37.477,3,'צ\'כוב','Chekhov','تشيخوف','Чехов'],[56.398,38.715,3,'אלכסנדרוב','Aleksandrov','ألكسندروف','Александров'],[55.383,39.036,3,'יגורייבסק','Yegoryevsk','يغورييفسك','Егорьевск'],[55.012,36.463,3,'מאלויארוסלבץ','Maloyaroslavets','مالوياروسلافيتس','Малоярославец'],[55.553,34.995,3,'גגארין','Gagarin','غاغارين','Гагарин']];
const RD_AREA={
  il:{id:'il',here:[29.3,33.5,34.1,36],box:RD_BOX.map,dir:'map/',k:RD_K,kmax:RD_KMAX,u:1,city:RD_CITY,tz:'Asia/Jerusalem',ly:['rain','temp','wind','agree','sea','warn','sat','lit'],grid:[28,70],lit:413},
  // Moscow and its region (2.10.0): no rain radar and no official warnings from a source we may use, and no sea. Winters are colder than the scale of Israel.
  mow:{id:'mow',here:[54.2,57,35,40.3],box:{s:53.3,n:58.2,w:32.9,e:42.3},dir:'map/mow/',k:127,kmax:480,u:1.5,city:RD_MOW,tz:'Europe/Moscow',ly:['temp','wind','agree','sat','lit'],grid:[45,110],lit:580,no:true,
    temp:[[-30,'#d8b4fe'],[-20,'#9d6ef0'],[-10,'#5b3fb8'],[0,'#2563eb'],[8,'#0ea5e9'],[14,'#2dd4d4'],[20,'#a7e8b4'],[25,'#fde047'],[31,'#fb923c'],[37,'#e5364b']],marks:[-30,-20,-10,0,10,20,30]}};
let rdA=RD_AREA.il;
const rdAreaOf=p=>p?Object.values(RD_AREA).find(({here:[a,b,c,d]})=>p.lat>=a&&p.lat<=b&&p.lon>=c&&p.lon<=d)||null:null;
const radarHere=p=>!!rdAreaOf(p);
// From here on the map, the towns and the clock are of this area
function rdUse(a){if(a!==rdA||a.no){if(typeof lyMem!=='undefined'){delete lyMem.sat;delete lyMem.lit}rdMap.img=null}rdA=a;RD_BOX.map=RD_BOX.s=RD_BOX.z=a.box;rdMap=rdMaps[a.id]||(rdMaps[a.id]={})}
// A view: {x, y: the centre in mercator degrees, k: pixels to a degree}, on a screen of W x H. It never leaves the map.
const rdMinK=(W,H)=>{const B=RD_BOX.map;return Math.max(W/(B.e-B.w),H/(mercY(B.n)-mercY(B.s)))};
function rdFit(v,W,H){
  const B=RD_BOX.map,k=Math.max(rdMinK(W,H),Math.min(rdA.kmax,v.k)),w=W/2/k,h=H/2/k,cl=(a,lo,hi)=>lo>hi?(lo+hi)/2:Math.min(hi,Math.max(lo,a));
  return {k,x:cl(v.x,B.w+w,B.e-w),y:cl(v.y,mercY(B.s)+h,mercY(B.n)-h)};
}
// The place in the middle of the part of the map that the panels leave open (top and bottom: the height they cover)
const rdHome=(p,k,W,H,top,bot)=>rdFit({k:Math.max(k,rdMinK(W,H)),x:p.lon,y:mercY(p.lat)+(top-bot)/2/Math.max(k,rdMinK(W,H))},W,H);
// Zoom by a factor around a point of the screen: what is under the finger stays there
function rdZoomAt(v,q,cx,cy,W,H){const k=Math.max(rdMinK(W,H),Math.min(rdA.kmax,v.k*q)),d=1/v.k-1/k;return rdFit({k,x:v.x+(cx-W/2)*d,y:v.y-(cy-H/2)*d},W,H)}
const rdX=(v,lon,W)=>(lon-v.x)*v.k+W/2,rdY=(v,lat,H)=>(v.y-mercY(lat))*v.k+H/2;
let rd={fr:[],all:[],i:0,play:false,tm:0,poll:0,run:0};
const rdOpen=()=>$('#ovR').classList.contains('show'),rdCalm=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;

// ----- From the colours of an image to a smooth field of rain -----
const rdHex=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
let rdLut=null;
// A colour to its place on the IMS scale: the nearest point on the line through the 16 colours (the images hold the colours between them too)
function rdScale(r,g,b){
  if(!rdLut){rdLut=new Uint8Array(32768);const C=RD_COL.map(rdHex);
    for(let n=0;n<32768;n++){const p=[(n>>10)*8+4,(n>>5&31)*8+4,(n&31)*8+4];let best=1e9,at=0;
      for(let i=0;i<15;i++){const a=C[i],d=C[i+1],u=[d[0]-a[0],d[1]-a[1],d[2]-a[2]],q=Math.max(0,Math.min(1,((p[0]-a[0])*u[0]+(p[1]-a[1])*u[1]+(p[2]-a[2])*u[2])/(u[0]*u[0]+u[1]*u[1]+u[2]*u[2]))),e=(p[0]-a[0]-q*u[0])**2+(p[1]-a[1]-q*u[1])**2+(p[2]-a[2]-q*u[2])**2;if(e<best){best=e;at=i+q}}
      rdLut[n]=Math.round((at+1)*15)}}
  return rdLut[(r>>3)<<10|(g>>3)<<5|b>>3]/15;
}
// The wet part of an image as numbers (0 dry, 1 to 16 on the scale), softened by a little over one pixel of the radar (0.6 km), so the edge of the rain
// is a curve and not steps. Nothing is added further than 3 pixels. Strength is kept: inside the rain, and in a thin line or a small core that has no
// inside of its own, a measured pixel is never shown more than 1.5 of the 16 steps weaker. A lone speck (echo) stays faint. null = nothing wet.
function rdField(a,w,h){
  let x0=w,x1=-1,y0=h,y1=-1;for(let y=0,i=3;y<h;y++)for(let x=0;x<w;x++,i+=4)if(a[i]>30){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;y1=y}
  if(x1<0)return null;
  x0-=4;y0-=4;const W=x1-x0+5,H=y1-y0+5,N=W*H,s=new Float32Array(N),t=new Float32Array(N),o=new Float32Array(N),c=new Uint8Array(N),D=[-W-1,-W,-W+1,-1,0,1,W-1,W,W+1];
  for(let y=4;y<H-4;y++)for(let x=4;x<W-4;x++){const i=((y+y0)*w+x+x0)*4;if(a[i+3]>30)s[y*W+x]=rdScale(a[i],a[i+1],a[i+2])}
  for(let i=3;i<N-3;i++)t[i]=(20*s[i]+15*(s[i-1]+s[i+1])+6*(s[i-2]+s[i+2])+s[i-3]+s[i+3])/64;
  for(let i=3*W;i<N-3*W;i++)o[i]=(20*t[i]+15*(t[i-W]+t[i+W])+6*(t[i-2*W]+t[i+2*W])+t[i-3*W]+t[i+3*W])/64;
  for(let i=W+1;i<N-W-1;i++)if(s[i])for(const d of D)if(s[i+d])c[i]++; // wet pixels around, 9 = inside the rain
  for(let i=W+1;i<N-W-1;i++){if(!s[i]||c[i]<2)continue;let keep=c[i]===9;if(!keep){keep=true;for(const d of D)if(c[i+d]===9&&s[i+d]>=s[i]-1.5){keep=false;break}}
    if(keep)o[i]=Math.max(o[i],s[i]-1.5,Math.min(1,s[i]))}
  return {x0,y0,w:W,h:H,v:o};
}
// One hidden canvas for reading pixels, used again and again
let rdPad=null;
function rdRead(I,x,y,w,h){const c=rdPad||(rdPad=document.createElement('canvas'));if(c.width<w)c.width=w;if(c.height<h)c.height=h;const g=c.getContext('2d',{willReadFrequently:true});g.clearRect(0,0,w,h);g.drawImage(I,-x,-y);return g.getImageData(0,0,w,h).data}
let rdPal=null;
// Our colour for a place on the scale: 256 steps for 0 to 16. Under 1 only the edge of the rain fades out.
function rdPaint(v,out){
  if(!rdPal){rdPal=new Uint8ClampedArray(257*4);const P=RD_PAL.map(q=>[q[0],...rdHex(q[1]),q[2]*255]);
    for(let n=0;n<257;n++){const s=n/16,p=Math.max(0,Math.min(1,(s-1)/15));let i=0;while(i<P.length-2&&p>P[i+1][0])i++;const A=P[i],B=P[i+1],q=(p-A[0])/(B[0]-A[0]);
      for(let c=0;c<4;c++)rdPal[n*4+c]=A[c+1]+(B[c+1]-A[c+1])*q;if(s<1)rdPal[n*4+3]*=s*s*(3-2*s)}}
  for(let i=0;i<v.length;i++){const n=Math.min(256,Math.round(v[i]*16))*4;out[i*4]=rdPal[n];out[i*4+1]=rdPal[n+1];out[i*4+2]=rdPal[n+2];out[i*4+3]=rdPal[n+3]}
}
// The forecast comes in even steps of latitude: its rows are moved to where the mercator map has them. {f: field, top and bottom row as mercator}
function rdMerc(f,h){
  const B=RD_BOX.f,lat=r=>B.n-(B.n-B.s)*r/h,a=mercY(lat(f.y0)),b=mercY(lat(f.y0+f.h)),v=new Float32Array(f.v.length);
  for(let y=0;y<f.h;y++){const r=(B.n-mercLat(a+(b-a)*(y+.5)/f.h))/(B.n-B.s)*h-f.y0-.5,i=Math.max(0,Math.min(f.h-1,Math.floor(r))),j=Math.min(f.h-1,i+1),q=Math.max(0,Math.min(1,r-i));
    for(let x=0;x<f.w;x++)v[y*f.w+x]=f.v[i*f.w+x]*(1-q)+f.v[j*f.w+x]*q}
  return {...f,v};
}
// Paints one frame once: f.c = canvas and its corners in mercator degrees, or null when it is dry. Later the map only moves it.
function rdLayer(f){
  f.c=null;const I=f.img,w=I.naturalWidth||I.width,h=I.naturalHeight||I.height,B=RD_BOX[f.k];
  try{let q=rdField(rdRead(I,0,0,w,h),w,h);if(!q)return;
    const mx=x=>B.w+(B.e-B.w)*x/w,yn=mercY(B.n),ys=mercY(B.s),my=y=>f.k==='m'?yn-(yn-ys)*y/h:mercY(B.n-(B.n-B.s)*y/h);
    if(f.k==='f')q=rdMerc(q,h);
    const o=document.createElement('canvas');o.width=q.w;o.height=q.h;const d=new ImageData(q.w,q.h);rdPaint(q.v,d.data);o.getContext('2d').putImageData(d,0,0);
    f.c={o,x0:mx(q.x0),x1:mx(q.x0+q.w),y0:my(q.y0),y1:my(q.y0+q.h)};
  }catch(e){f.img=null} // not painted is not dry: the frame is left out, like one that did not arrive
}

// ----- The map -----
const rdMaps={il:{}};let rdMap=rdMaps.il; // of each area {img, coast, lakes, rivers, major, minor, urban}: loaded when the radar opens. A part that failed is asked for again with the next images.
function rdMapLoad(){
  const m=rdMap;
  if(!m.img&&!m.im){const im=m.im=new Image();im.onload=()=>{m.img=im;m.im=null;if(rdOpen())rdDraw()};im.onerror=()=>{m.im=null};im.src=rdA.dir+'base.webp'}
  if(!m.land&&!m.ln){const im=m.ln=new Image();im.onload=()=>{m.land=im;m.ln=null;if(rdOpen()&&rd.ly!=='rain')rdDraw()};im.onerror=()=>{m.ln=null};im.src=rdA.dir+'land.webp'} // where there is land: the colours of the layers are cut by it
  if(!m.coast&&!m.js){m.js=true;fetch(rdA.dir+'lines.json').then(r=>r.ok?r.json():Promise.reject()).then(j=>{
    for(const k of ['coast','lakes','rivers','major','minor','urban']){const p=new Path2D();for(const r of j[k]||[]){let x=0,y=0;for(let i=0;i<r.length;i+=2){x+=r[i];y+=r[i+1];const Y=-mercY(y/j.q);i?p.lineTo(x/j.q,Y):p.moveTo(x/j.q,Y)}if(k==='lakes'||k==='urban')p.closePath()}m[k]=p}
    if(rdOpen())rdDraw();
  }).catch(()=>{}).then(()=>{m.js=false})}
}
const rdSize=()=>{const e=$('#rdStage');return [e.clientWidth||360,e.clientHeight||640]};
function rdCtx(id,max){const c=$(id),[W,H]=rdSize(),q=Math.min(max,devicePixelRatio||1),w=Math.round(W*q),h=Math.round(H*q);if(c.width!==w||c.height!==h){c.width=w;c.height=h}const g=c.getContext('2d');g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,w,h);g.setTransform(q,0,0,q,0,0);g.q=q;return g}
// Lines are kept in mercator degrees: the canvas is stretched to the view, and the width of a line is given in pixels
function rdLine(g,p,W,H,col,px,fill,dash){if(!p)return;const v=rd.v,q=g.q;g.save();g.setTransform(q*v.k,0,0,q*v.k,q*(W/2-v.x*v.k),q*(H/2+v.y*v.k));g.lineJoin=g.lineCap='round';if(fill){g.fillStyle=col;g.fill(p)}else{g.strokeStyle=col;g.lineWidth=px/v.k;if(dash)g.setLineDash(dash.map(x=>x/v.k));g.stroke(p)}g.restore()}
function rdBase(){
  const g=rdCtx('#rdMap',2.5),[W,H]=rdSize(),v=rd.v,m=rdMap,B=RD_BOX.map,z=Math.min(1.5,Math.max(.8,v.k*rdA.u/260));
  g.fillStyle='#0f1c30';g.fillRect(0,0,W,H);
  if(m.img){g.imageSmoothingQuality='high';const x=rdX(v,B.w,W),y=rdY(v,B.n,H);g.drawImage(m.img,x,y,(B.e-B.w)*v.k,rdY(v,B.s,H)-y)}
  rdLine(g,m.urban,W,H,'rgba(122,146,176,.2)',0,true);
  if(v.k*rdA.u>130)rdLine(g,m.minor,W,H,'rgba(126,150,182,.3)',.9*z);
  rdLine(g,m.major,W,H,'rgba(146,170,202,.5)',1.5*z);
  rdLine(g,m.rivers,W,H,'rgba(96,142,192,.55)',1.1*z);
  rdLine(g,m.lakes,W,H,'rgba(120,156,196,.55)',1);rdLine(g,m.coast,W,H,'rgba(140,180,222,.7)',1.25*z);
}
// The rain, and where there are no data at all (outside the images) the map is a little darker
function rdRain(){
  if(rd.ly!=='rain'){const g=rdCtx('#rdRain',2),L=lyNow();if(L.wash&&(rd.fr.length||L.still))L.wash(g);if(!L.img)return}
  const g=rdCtx('#rdRain',2),[W,H]=rdSize(),v=rd.v,f=rd.fr[rd.i],from=rd.fade;if(!f)return;g.imageSmoothingQuality='high';
  const B=RD_BOX[f.k],bx=rdX(v,B.w,W),by=rdY(v,B.n,H),bw=(B.e-B.w)*v.k,bh=rdY(v,B.s,H)-by;
  g.beginPath();g.rect(0,0,W,H);g.rect(bx,by,bw,bh);g.fillStyle='rgba(4,9,18,.4)';g.fill('evenodd');
  const one=(F,al)=>{if(F&&F.c===undefined&&F.k!=='s'&&F.k!=='z'&&F.img)rdLayer(F);const c=F&&F.c;if(!c||al<=0)return;g.globalAlpha=al;const x=(c.x0-v.x)*v.k+W/2,y=(v.y-c.y0)*v.k+H/2;g.drawImage(c.o,x,y,(c.x1-c.x0)*v.k,(c.y0-c.y1)*v.k)};
  const q=from?Math.min(1,(performance.now()-from.t)/280):1;if(q<1)one(from.f,Math.pow(1-q,.72));one(f,Math.pow(q,.72));g.globalAlpha=1;
  if(q<1)rd.raf=requestAnimationFrame(rdRain);else rd.fade=null;
}
// Small towns only from close enough
const rdHid=(level,v)=>level===2&&v.k*rdA.u<125||level===3&&v.k*rdA.u<235;
function rdTop(){
  const g=rdCtx('#rdTop',2.5),[W,H]=rdSize(),v=rd.v;rdLine(g,rdMap.coast,W,H,'rgba(190,214,240,.28)',1);
  const me=$('#rdMe'),px=rdX(v,rd.p.lon,W),py=rdY(v,rd.p.lat,H);me.style.transform=`translate(${px.toFixed(1)}px,${py.toFixed(1)}px)`;
  const mw=me.lastElementChild.offsetWidth/2+3,used=[[px-mw,py-14,px+mw,py+42],...['#rdHead','.rdpan'].map(q=>{const b=$(q).getBoundingClientRect();return [b.left,b.top,b.right,b.bottom]})],hit=b=>used.some(u=>b[0]<u[2]&&b[2]>u[0]&&b[1]<u[3]&&b[3]>u[1]);
  lyMine();if(lyNow().num&&rd.fr.length)return lyTowns(g,W,H,used,hit,px,py);
  const L=Math.max(3,3+['he','en','ar','ru'].indexOf(LANG))+(['he','en','ar','ru'].includes(LANG)?0:1);
  const S=[0,[13,600,'#f1f5fb',2.2],[11.5,500,'#dce5f2',1.8],[10.5,400,'#c2cfe0',1.4]];
  g.textAlign='center';g.textBaseline='alphabetic';g.lineJoin='round';g.direction=LANG==='he'||LANG==='ar'?'rtl':'ltr';
  for(const q of rdA.city){if(rdHid(q[2],v))continue;const X=rdX(v,q[1],W),Y=rdY(v,q[0],H);if(X<-20||X>W+20||Y<-10||Y>H+20||Math.hypot(X-px,Y-py)<14)continue;
    const [z,wt,col,r]=S[q[2]];g.font=`${wt} ${z}px Heebo,system-ui,sans-serif`;const w=g.measureText(q[L]).width/2+3;
    let b=null;for(const dy of [-6,z+5]){const n=[X-w,Y+dy-z,X+w,Y+dy+3];if(!hit(n)){b=[n,dy];break}}if(!b)continue;used.push(b[0],[X-3,Y-3,X+3,Y+3]);
    g.fillStyle=col;g.strokeStyle='rgba(8,15,27,.88)';g.lineWidth=2;g.beginPath();g.arc(X,Y,r,0,7);g.stroke();g.fill();g.lineWidth=3.2;g.strokeText(q[L],X,Y+b[1]);g.fillText(q[L],X,Y+b[1])}
  rdEdge(g,W,H);
}
// Where the radar image ends above or below, it is said in words next to the edge
function rdEdge(g,W,H){
  const f=rd.fr[rd.i];if(!f||rd.ly!=='rain')return;const B=RD_BOX[f.k],[a,b]=rdPads(),x0=Math.max(0,rdX(rd.v,B.w,W)),x1=Math.min(W,rdX(rd.v,B.e,W));g.font='500 11px Heebo,system-ui,sans-serif';g.fillStyle='rgba(188,203,224,.85)';
  for(const [y,d] of [[rdY(rd.v,B.n,H),-8],[rdY(rd.v,B.s,H),17]])if(y+d>a+14&&y+d<H-b-8)g.fillText(t('rdOut'),(x0+x1)/2,y+d);
}
function rdDraw(){
  if(!rd.v||!rdOpen())return;rdBase();cancelAnimationFrame(rd.raf);rdRain();rdTop();
  $('#rdLoc').classList.toggle('on',!!rd.home);$('#rdP').setAttribute('aria-disabled',rd.v.k>=rdA.kmax-.5);$('#rdM').setAttribute('aria-disabled',rd.v.k<=rdMinK(...rdSize())+.5);
}
const rdSoon=()=>{if(!rd.q)rd.q=requestAnimationFrame(()=>{rd.q=0;rdDraw()})};
const rdPads=()=>{const [,H]=rdSize(),a=$('#rdHead').getBoundingClientRect(),b=$('#rdBox').getBoundingClientRect();return [a.bottom||0,b.height?H-b.top:0]};
// Moves the view, with a short glide (at once with reduced motion)
function rdGo(to){
  cancelAnimationFrame(rd.gl);const a=rd.v,t0=performance.now();if(rdCalm()){rd.v=to;rdDraw();rdNote();return}
  const step=()=>{if(!rdOpen())return;const q=Math.min(1,(performance.now()-t0)/240),e=1-(1-q)**3;rd.v={k:a.k*Math.pow(to.k/a.k,e),x:a.x+(to.x-a.x)*e,y:a.y+(to.y-a.y)*e};rdDraw();q<1?rd.gl=requestAnimationFrame(step):(rdNote(),rdStay())};step();
}
// Until the person moves the map, the place stays in the middle of the open part, also when the panel on top grows by a line
function rdStay(){if(!rd.home||!rd.v||!rdOpen())return;const [W,H]=rdSize(),v=rdHome(rd.p,rd.v.k,W,H,...rdPads());if(Math.abs(v.y-rd.v.y)*v.k>1||Math.abs(v.x-rd.v.x)*v.k>1){rd.v=v;rdDraw()}}
const rdZoom=q=>{rd.home=false;const [W,H]=rdSize(),[a,b]=rdPads();rdGo(rdZoomAt(rd.v,q,W/2,(a+H-b)/2,W,H))};
function rdHands(el){
  const P=new Map(),mid=()=>{const L=[...P.values()],n=L.length;return [L.reduce((s,q)=>s+q[0],0)/n,L.reduce((s,q)=>s+q[1],0)/n,n>1?Math.hypot(L[0][0]-L[1][0],L[0][1]-L[1][1]):0]};
  el.onpointerdown=e=>{if(P.size>1)return;cancelAnimationFrame(rd.gl);try{el.setPointerCapture(e.pointerId)}catch(x){}P.set(e.pointerId,[e.clientX,e.clientY])};
  el.onpointermove=e=>{if(!P.has(e.pointerId))return;const a=mid();P.set(e.pointerId,[e.clientX,e.clientY]);const b=mid(),[W,H]=rdSize();
    let v=rdFit({k:rd.v.k,x:rd.v.x-(b[0]-a[0])/rd.v.k,y:rd.v.y+(b[1]-a[1])/rd.v.k},W,H);if(a[2]>10&&b[2]>10)v=rdZoomAt(v,b[2]/a[2],b[0],b[1],W,H);rd.v=v;rd.home=false;rdSoon()};
  el.onpointerup=el.onpointercancel=e=>{if(P.delete(e.pointerId)&&!P.size)rdNote()};
  el.addEventListener('wheel',e=>{e.preventDefault();cancelAnimationFrame(rd.gl);rd.home=false;const [W,H]=rdSize();rd.v=rdZoomAt(rd.v,Math.exp(-Math.max(-120,Math.min(120,e.deltaY))/400),e.clientX,e.clientY,W,H);rdSoon();clearTimeout(rd.wh);rd.wh=setTimeout(()=>{if(rdOpen())rdNote()},250)},{passive:false});
  el.onkeydown=e=>{if(e.key==='+'||e.key==='='||e.key==='-'){e.preventDefault();return rdZoom(e.key==='-'?1/1.7:1.7)}const d={ArrowLeft:[-60,0],ArrowRight:[60,0],ArrowUp:[0,60],ArrowDown:[0,-60]}[e.key];if(!d)return;e.preventDefault();rd.home=false;const [W,H]=rdSize();rd.v=rdFit({k:rd.v.k,x:rd.v.x+d[0]/rd.v.k,y:rd.v.y+d[1]/rd.v.k},W,H);rdDraw();rdNote()};
}

// ----- The time bar: even minutes along the bar, measured up to now, forecast after it -----
const rdHour=t=>{const off=(state.data&&state.data.utc_offset_seconds)||7200;return fmtH(new Date((t+off)*1000).toISOString().slice(0,16))};
// The span of the bar and where "now" stands on it: after the last measured image and before the first forecast. {a, b: seconds, now}
function rdSpan(all,now){const m=all.filter(f=>f.k!=='f').map(f=>f.t),f=all.filter(x=>x.k==='f').map(x=>x.t),last=Math.max(...m);return {a:Math.min(...m),b:Math.max(last,...f),now:f.length?Math.max(last,Math.min(now,Math.min(...f))):last}}
const rdPos=(s,t)=>s.b>s.a?(t-s.a)/(s.b-s.a)*100:0;
function rdSlider(){
  const s=$('#rdSl'),n=rd.fr.length-1;s.max=Math.max(1,n);s.disabled=n<1;$('#rdTr').dir=document.documentElement.dir;if(rd.fr[0]&&rd.fr[0].k==='h')return lySlider();
  const S=rd.sp=rdSpan(rd.all,Date.now()/1000+rd.skew),p=rdPos(S,S.now),I='inset-inline-start:',fc=rd.all.some(f=>f.k==='f');let h=`<i class="m" style="width:${p}%"></i>`+(fc?`<i class="f" style="${I}${p}%"></i>`:'')+`<i class="on" id="rdOn"></i><i class="onf" id="rdOnf" style="${I}${p}%"></i>`;
  for(const f of rd.all)h+=`<u class="${f.k}${f.t%1800?'':' h'}" style="${I}${rdPos(S,f.t)}%"></u>`;
  for(let t=Math.ceil(S.a/1800)*1800;t<=S.b;t+=1800){const q=rdPos(S,t);if(q>2&&q<98&&Math.abs(q-Math.max(6,Math.min(94,p)))>(U.imp?17:13))h+=`<s style="${I}${q}%">${esc(rdHour(t))}</s>`}
  $('#rdTr').innerHTML=h+`<em style="${I}${p}%"></em><s class="n" style="${I}${Math.max(6,Math.min(94,p))}%">${esc(rd.ly==='rain'?t('rdNow'):rdHour(S.now))}</s><b class="k" id="rdKn"></b>`;
}
function rdTxt(){
  const f=rd.fr[rd.i];if(!f)return;const m=Math.round((f.t-(Date.now()/1000+rd.skew))/60),fc=f.k==='f'||f.k==='h',a=$('#rdAgo'),S=rd.sp,p=rdPos(S,f.t),pn=rdPos(S,S.now);
  $('#rdClock').textContent=f.k==='h'?fmtH(f.iso):rdHour(f.t);a.textContent=f.k==='h'?rd.i?lyDay(f.iso):t('rdNow'):fc?t('rdIn',{m:Math.max(1,m)}):t('rdAgo',{m:Math.max(0,-m)});a.classList.toggle('fc',fc);
  for(const e of ['#rdBub','#rdKn'])$(e).classList.toggle('fc',fc);
  $('#rdKn').style.insetInlineStart=p+'%';$('#rdOn').style.width=Math.min(p,pn)+'%';$('#rdOnf').style.width=Math.max(0,p-pn)+'%';if(f.k==='h'){const d=f.iso.slice(0,10);document.querySelectorAll('#rdTr [data-d]').forEach(e=>e.classList.toggle('n',e.dataset.d===d))}
  const b=$('#rdBub'),W=$('#rdTr').clientWidth,w=b.offsetWidth;b.style.insetInlineStart=Math.max(0,Math.min(W-w,W*p/100-w/2))+'px';
  const s=$('#rdSl');s.value=rd.i;s.setAttribute('aria-valuetext',$('#rdClock').textContent+', '+a.textContent);
}
function rdSeek(e){
  const r=$('#rdTr').getBoundingClientRect();if(!rd.fr.length||!r.width)return;let q=(e.clientX-r.left)/r.width;if(document.documentElement.dir==='rtl')q=1-q;const T=rd.sp.a+(rd.sp.b-rd.sp.a)*q;
  let i=0;rd.fr.forEach((f,j)=>{if(Math.abs(f.t-T)<Math.abs(rd.fr[i].t-T))i=j});if(i!==rd.i)rdShow(i);
}
function rdShow(i,soft){
  const old=rd.fr[rd.i];rd.i=Math.max(0,Math.min(rd.fr.length-1,i));rd.fade=soft&&!rdCalm()&&old&&old!==rd.fr[rd.i]?{f:old,t:performance.now()}:null;
  if(rd.v&&rdOpen()){cancelAnimationFrame(rd.raf);rdRain();if(!old||old.k!==rd.fr[rd.i].k||rd.ly!=='rain')rdTop()}rdTxt();if(rd.ly!=='rain')rdPoint();
}
const RD_ICO={play:'<path d="M8.5 5.6c0-1 1.1-1.6 1.9-1.1l9.5 6.4c.8.5.8 1.7 0 2.2l-9.5 6.4c-.8.5-1.9-.1-1.9-1.1V5.6z" fill="currentColor" stroke="none"/>',pause:'<path d="M8.5 6.5v11M15.5 6.5v11" stroke-width="4"/>',plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',loc:'<circle cx="12" cy="12" r="6.2"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M12 2.5v3.1M12 18.4v3.1M2.5 12h3.1M18.4 12h3.1"/>'};
const rdIco=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true">${RD_ICO[k]}</svg>`;
function rdPlay(on){
  clearTimeout(rd.tm);rd.play=on&&rd.fr.length>1;const b=$('#rdPlay');b.innerHTML=rdIco(rd.play?'pause':'play');b.setAttribute('aria-label',t(rd.play?'rdPause':'rdPlay'));
  if(!rd.play)return;const calm=rdCalm();
  const step=()=>{if(!rdOpen())return rdFree();if(!rd.play)return rdPlay(false);if(!document.hidden)rdShow(rd.i>=rd.fr.length-1?0:rd.i+1,true);
    rd.tm=setTimeout(step,rd.i===rd.fr.length-1?1500:rd.fr[rd.i].k==='h'?(calm?800:330):calm?800:rd.i===rd.now?900:rd.fr[rd.i].k==='f'?650:430)};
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
  try{const I=f.img,q=rdPix(f.k,p,I.naturalWidth||I.width,I.naturalHeight||I.height),s=Math.ceil(q.r)+2,x0=Math.floor(q.x)-s,y0=Math.floor(q.y)-s;
    return rdWetIn(rdRead(I,x0,y0,2*s+1,2*s+1),2*s+1,2*s+1,q.x-x0,q.y-y0,q.r);
  }catch(e){return null}
}
// The answer in one line: raining here now, about when it starts or stops, or no rain as far as the forecast goes (IMS publishes about 50 minutes ahead).
// now: wet at the last measurement. next: [{m: minutes from now, wet}] of the forecast. "No rain" is said for as long as the forecast goes, from 15 minutes up; that the rain stops needs 40 minutes of forecast.
function rdOutlook(now,next){
  if(now==null)return null;const L=next.filter(x=>x.m>0&&x.wet!=null),end=L.length?L[L.length-1].m:0,far=end>=40,r5=m=>Math.max(5,Math.round(m/5)*5);
  if(now){if(far&&!L[L.length-1].wet){let i=L.length-1;while(i>0&&!L[i-1].wet)i--;return ['rdPtStop',r5(L[i].m)]}return ['rdPtNow']}
  const s=L.find(x=>x.wet);return s?['rdPtIn',r5(s.m)]:end>=15?['rdPtNo',Math.floor(end/5)*5]:null;
}
// Does the last measured image show any rain on the part of the map that is in view?
function rdAnyRain(f,v,W,H){
  try{const B=RD_BOX.m,I=f.img,w=I.naturalWidth||I.width,h=I.naturalHeight||I.height,yn=mercY(B.n),ys=mercY(B.s),kx=w/(B.e-B.w),ky=h/(yn-ys),sx=W/v.k,sy=H/v.k;
    const x0=Math.max(0,Math.floor((v.x-sx/2-B.w)*kx)),y0=Math.max(0,Math.floor((yn-v.y-sy/2)*ky)),x1=Math.min(w,Math.ceil((v.x+sx/2-B.w)*kx)),y1=Math.min(h,Math.ceil((yn-v.y+sy/2)*ky)),cw=x1-x0,ch=y1-y0;if(cw<1||ch<1)return null;
    return rdRainIn(rdRead(I,x0,y0,cw,ch),cw,ch);
  }catch(e){return null}
}
function rdNote(){
  if(!rdOpen())return;
  const n=$('#rdNote'),f=rd.fr[rd.now];if(rd.ly!=='rain'){const L=lyNow();n.textContent=L.note&&rd.ready&&(f||L.still)?L.note():'';n.hidden=!n.textContent;return rdStay()}if(!f){n.hidden=true;return}
  const late=(Date.now()/1000+rd.skew-f.t)/60>RD_LATE_MIN;
  n.textContent=late?t('rdLate',{t:rdHour(f.t)}):rdAnyRain(f,rd.v,...rdSize())===false?t('rdDry'):'';if(rd.nofc)n.textContent=(n.textContent+' '+t('rdNoFc')).trim();n.hidden=!n.textContent;rdStay();
}
function rdPoint(){
  const e=$('#rdPt'),f=rd.fr[rd.now],now=Date.now()/1000+rd.skew;let o=null;
  if(rd.ly!=='rain'){const L=lyNow();e.textContent=!rd.ready?t('lyLoad'):f||L.still?L.say():'';e.classList.toggle('wet',!!(rd.ready&&L.wet&&L.wet()));return rdStay()}
  if(f&&(now-f.t)/60<=RD_LATE_MIN)o=rdOutlook(rdWetAt(f,rd.p),rd.fr.filter(x=>x.k==='f').map(x=>({m:(x.t-now)/60,wet:rdWetAt(x,rd.p)})));
  // Never an empty line: while the forecast is on its way it says so, and when there is none it says that
  const wait=!rd.ready&&!rd.fcin,none=!wait&&!rd.fr.some(x=>x.k==='f');rd.nofc=none&&!!o;
  e.textContent=wait?t('rdWait'):o?t(o[0],{m:o[1]}):f&&(now-f.t)/60>RD_LATE_MIN?'':t('rdNoFc');e.classList.toggle('wet',!wait&&!!o&&o[0]!=='rdPtNo');rdStay();
}
// Closed: the images, the painted rain and the canvases are let go (up to about 100 MB on a wide rain day)
function rdFree(){rd.play=false;clearTimeout(rd.tm);clearInterval(rd.poll);cancelAnimationFrame(rd.raf);cancelAnimationFrame(rd.gl);rd.fr=[];rd.all=[];rd.st={};rd.d=null;delete lyMem.sat;delete lyMem.lit;rdPad=null;rdMap.img=null;$('#rBody').innerHTML=''}
function rdImg(f){return new Promise(ok=>{const i=new Image();i.crossOrigin='anonymous';const tm=setTimeout(()=>ok(null),12000);i.onload=()=>{clearTimeout(tm);f.img=i;rdLayer(f);ok(f.img)};i.onerror=()=>{clearTimeout(tm);ok(null)};i.src=`${OBS_API}?radar_img=${encodeURIComponent(f.f)}`})}
// Everything on the screen that depends on what time it is
const rdNow=()=>{if(rd.fr.length){rdSlider();rdTxt()}rdPoint();rdNote()};
async function rdLoad(first){
  const run=++rd.run,bad=()=>{$('#rdBox').hidden=true;$('#rdErr').hidden=false},fail=()=>{if(run!==rd.run||!rdOpen())return;if(rd.fr.length)rdNow();if(first||!rd.fr.length)bad()};
  let j=null;try{const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000);const r=await fetch(OBS_API+'?radar=1',{signal:ac.signal,cache:'no-store'});clearTimeout(tm);j=r.ok?await r.json():null}catch(e){}
  if(run!==rd.run||!rdOpen())return;
  if(!j||!j.ok||!Array.isArray(j.frames)||!j.frames.some(f=>f.k==='m'))return fail();
  rd.skew=(+j.now||Date.now()/1000)-Date.now()/1000;
  // Forecast images that are already in the past, or older than the last measurement, say nothing new
  let L=j.frames.filter(f=>f&&(f.k==='m'||f.k==='f')&&Number.isFinite(f.t)&&typeof f.f==='string');const lm=Math.max(...L.filter(f=>f.k==='m').map(f=>f.t)),edge=Math.max(lm,Date.now()/1000+rd.skew);L=L.filter(f=>f.k==='m'||f.t>edge);
  const have=Object.fromEntries(rd.fr.map(f=>[f.f,f]));for(const f of L)if(have[f.f]){f.img=have[f.f].img;f.c=have[f.f].c}
  // The newest measured image first, so the map shows something at once; then the rest
  const last=L.filter(f=>f.k==='m').pop();if(!last.img)await rdImg(last);
  if(run!==rd.run||!rdOpen())return;
  // The images that are here so far, on the bar and the map; the person stays on the image they were looking at
  const put=all=>{const cur=rd.fr[rd.i],atNow=rd.i===rd.now;rd.fr=L.filter(f=>f.img);rd.all=all;rd.now=rd.fr.map(f=>f.k).lastIndexOf('m');const at=cur&&!atNow?rd.fr.findIndex(f=>f.k===cur.k&&f.t===cur.t):-1;rdSlider();rdShow(at<0?rd.now:at)};
  if(first&&last.img){rd.i=rd.now=0;$('#rdErr').hidden=true;$('#rdBox').hidden=false;put(L);rdPoint();rdNote();rdTop()}
  // Then the forecast, so the answer comes first, and the past hour from now backwards. Four at a time, so a cold server is not asked for everything at once.
  const todo=[...L.filter(f=>f.k==='f'),...L.filter(f=>f.k==='m').reverse()].filter(f=>!f.img&&f!==last);let left=todo.filter(f=>f.k==='f').length;
  await Promise.all([0,1,2,3].map(async()=>{let f;while(run===rd.run&&rdOpen()&&(f=todo.shift())){await rdImg(f);if(run!==rd.run||!rdOpen())return;if(f.k==='f')left--;if(first&&rd.fr.length){put(L);if(!left&&!rd.fcin){rd.fcin=true;rdPoint();rdNote()}}}}));
  if(run!==rd.run||!rdOpen())return;
  const ok=L.filter(f=>f.img),miss=L.length-ok.length;if(!ok.some(f=>f.k==='m'))return fail();
  rd.ready=true;$('#rdErr').hidden=true;$('#rdBox').hidden=false;rdMapLoad();put(ok);rdPoint();rdNote();
  // Some did not arrive: once more in 20 seconds, and after that with the usual refresh
  if(first&&miss)setTimeout(()=>{if(run===rd.run&&rdOpen()&&!document.hidden)rdLoad(false)},20000);
 
  if(first&&!rdCalm())rdPlay(true);
}
function openRadar(){
  const area=rdAreaOf(state.place);if(!area)return;rdUse(area);clearInterval(rd.poll);clearTimeout(rd.tm); // left running when Android's back button closed the screen
  rd={fr:[],all:[],i:0,now:0,play:false,home:true,ready:false,fcin:false,nofc:false,tm:0,poll:0,run:rd.run,skew:0,st:{},ly:rdA.ly[0],p:{lat:state.place.lat,lon:state.place.lon}};
  {const k=load(lySave());if(rdA.ly.includes(k))rd.ly=k}
  const b=(id,k,ic)=>`<button id="${id}" aria-label="${esc(t(k))}">${rdIco(ic)}</button>`;
  $('#rdMsg').innerHTML=`<div id="rdErr" hidden><p>${esc(t('rdFail'))}</p><button class="btn" id="rdAgain">${esc(t('locRetry'))}</button></div><p class="rdpt" id="rdPt" role="status"></p><p class="rdn" id="rdNote" role="status" hidden></p>`;
  $('#rBody').innerHTML=`<div id="rdStage" tabindex="0" role="img" ><canvas id="rdMap"></canvas><canvas id="rdRain"></canvas><canvas id="rdTop"></canvas><div id="rdMe" class="rdme"><i></i><em id="rdMeV"></em><span dir="auto">${esc(state.place.name||'')}</span></div></div>
    <div class="rdfoot"><div class="rdz"><div class="rdg" role="group" aria-label="${esc(t('rdZoom'))}">${b('rdP','rdZin','plus')}${b('rdM','rdZout','minus')}</div>${b('rdLoc','rdLoc','loc').replace('<button','<button class="rdg"')}</div>
    <div class="rdg rdpan"><div id="rdBox"><div class="rdc"><button id="rdPlay" class="rdp"></button>
      <div class="rdtl" id="rdTl"><input type="range" id="rdSl" min="0" max="1" step="1" value="0" aria-label="${esc(t('rdTime'))}"><div class="rdbub" id="rdBub" aria-hidden="true"><b id="rdClock">&nbsp;</b> <span id="rdAgo"></span></div><div class="rdtr" id="rdTr" aria-hidden="true"></div></div></div>
      <div class="rdl" id="rdLeg"></div></div>${rdA.no?`<p class="rdno">${esc(t('lyNoHere'))}</p>`:''}
    <p class="rda"><span id="rdCr"></span><br><span>${esc(t('rdMapCr'))}: <span dir="ltr">USGS, NOAA, GSHHG, Natural Earth</span></span></p></div></div>`;
  $('#ovR').classList.add('show');lockBg();rdMapLoad();lyFrame();lyChips();if(rd.ly!=='rain')rdPoint();if(rdA.ly.includes('warn'))setTimeout(()=>{if(rdOpen()&&rdA.ly.includes('warn'))lyPeek()},1200);
  {const [W,H]=rdSize();rd.v=rdHome(rd.p,rdA.k,W,H,...rdPads())}rdDraw();rdHands($('#rdStage'));if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>{if(rdOpen())rdSoon()});
  $('#rdPlay').onclick=()=>rdPlay(!rd.play);rdPlay(false);$('#rdSl').oninput=e=>{rdPlay(false);rdShow(+e.target.value)};
  const tl=$('#rdTl');let dn=false;tl.onpointerdown=e=>{if(!rd.fr.length)return;dn=true;tl.classList.add('drag');try{tl.setPointerCapture(e.pointerId)}catch(x){}rdPlay(false);rdSeek(e);$('#rdSl').focus({preventScroll:true});e.preventDefault()};tl.onpointermove=e=>{if(dn)rdSeek(e)};tl.onpointerup=tl.onpointercancel=()=>{dn=false;tl.classList.remove('drag')};
  for(const [q,z] of [['#rdP',1.7],['#rdM',1/1.7]])$(q).onclick=e=>{if(e.currentTarget.getAttribute('aria-disabled')!=='true')rdZoom(z)};$('#rdLoc').onclick=()=>{rd.home=true;const [W,H]=rdSize();rdGo(rdHome(rd.p,Math.max(rdA.k,rd.v.k),W,H,...rdPads()))};
  $('#rdAgain').onclick=()=>{$('#rdErr').hidden=true;$('#rdBox').hidden=false;rdMapLoad();rdGet(true)};
  rdGet(true);clearInterval(rd.poll);const pl=rd.poll=setInterval(()=>{if(!rdOpen()){clearInterval(pl);if(pl===rd.poll)rdFree();return}if(!document.hidden&&rd.ready)rdGet(false);else if(rd.ready)rdNow()},150000);
}
// Back from the background: the minutes in the text are old by now
if(typeof document!=='undefined'){document.addEventListener('visibilitychange',()=>{if(document.hidden||!rdOpen()||!rd.fr.length&&!lyNow().still)return;rdNow();if(rd.ready)rdGet(false)});
  addEventListener('resize',()=>{if(!rdOpen()||!rd.v)return;const [W,H]=rdSize();rd.v=rdFit(rd.v,W,H);rdSoon();if(rd.fr.length)rdTxt();rdStay()})}
function closeRadar(){$('#ovR').classList.remove('show');lockBg();rdFree()}
if(typeof module!=='undefined'&&module.exports)module.exports={mercY,mercLat,rdFit,rdHome,rdZoomAt,rdMinK,rdX,rdY,rdScale,rdField,rdPaint,rdMerc,rdSpan,rdPos,rdRainIn,rdWetIn,rdPix,rdOutlook,radarHere,rdAreaOf,rdUse,RD_AREA,RD_BOX,RD_CITY,RD_COL,RD_PAL,RD_K,RD_KMAX};
