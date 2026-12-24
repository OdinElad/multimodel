# Another area for the weather map (Moscow, 2.10.0): relief, coast and lakes, rivers, roads and towns' areas in one go.
# python3 area.py mow <folder with gs/ and the ne_10m_*.geojson files> : writes base.webp, land.webp and lines.json into map/mow/ (see README.md here)
import json,math,sys,os,gzip,urllib.request,numpy as np
from concurrent.futures import ThreadPoolExecutor
from PIL import Image,ImageDraw,ImageFilter
from shapely.geometry import shape,box,Polygon,LineString,MultiLineString
from shapely.ops import unary_union,linemerge
# box = RD_AREA.<id>.box in src/radar.js. ramp: height in metres to colour. shade: how much the slopes are stressed (flat land needs more).
AREAS=dict(mow=dict(box=(32.9,53.3,42.3,58.2),z=8,shade=16,ramp=[(60,'#1e2838'),(130,'#243040'),(200,'#2c3949'),(320,'#3a485a')],river=4,riverlen=.4))
A=AREAS[sys.argv[1]];SRC=sys.argv[2];OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../map',sys.argv[1]);os.makedirs(OUT,exist_ok=True)
W,S,E,N=A['box'];Z=A['z'];n=2**Z;P=256;Q=5000
mx=lambda lo:(lo+180)/360*n
my=lambda la:(1-math.asinh(math.tan(math.radians(la)))/math.pi)/2*n
X0,X1,Y0,Y1=int(mx(W)),int(mx(E)),int(my(N)),int(my(S));B=box(W,S,E,N);BP=box(W-.1,S-.1,E+.1,N+.1)
def tile(a):
  x,y=a;f=os.path.join(SRC,'ter_%d_%d_%d.png'%(Z,x,y))
  if not os.path.exists(f):urllib.request.urlretrieve(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png',f)
  a=np.asarray(Image.open(f).convert('RGB')).astype(np.float32);return a[...,0]*256+a[...,1]+a[...,2]/256-32768
T=[(x,y) for y in range(Y0,Y1+1) for x in range(X0,X1+1)]
with ThreadPoolExecutor(8) as ex:R=list(ex.map(tile,T))
nx,ny=X1-X0+1,Y1-Y0+1;el=np.block([[R[y*nx+x] for x in range(nx)] for y in range(ny)])
print('heights',el.shape,np.percentile(el,[0,1,50,99,100]).round())
D=os.path.join(SRC,'gs/mpl_toolkits/basemap_data/')
def gshhs(kind):
  with open(D+kind+'_f.dat','rb') as fd:
    for L in open(D+kind+'meta_f.dat'):
      t=L.split();typ,la0,la1,off,nb=int(t[0]),float(t[3]),float(t[4]),int(t[5]),int(t[6])
      if la1<S-1 or la0>N+1:continue
      fd.seek(off);c=np.frombuffer(fd.read(nb),'<f4').reshape(-1,2).astype(float)
      for sh in (0,-360,360):
        q=c.copy();q[:,0]+=sh
        if q[:,0].max()>=W-.2 and q[:,0].min()<=E+.2:yield typ,q
land=[];lakes=[]
for typ,q in gshhs('gshhs'):
  if typ>2 or len(q)<4:continue
  g=Polygon(q);g=(g if g.is_valid else g.buffer(0)).intersection(BP)
  if not g.is_empty:(land if typ==1 else lakes).append(g)
land=unary_union(land);poly=lambda g:[p for p in getattr(g,'geoms',[g]) if p.geom_type=='Polygon']
lk=[p for g in lakes for p in poly(g) if p.area>1.2e-3]
def flat(g):
  if g.is_empty:return []
  if g.geom_type=='LineString':return [g]
  return [y for x in g.geoms for y in flat(x)] if hasattr(g,'geoms') else []
def enc(cs):
  o=[];px=py=0
  for i,(x,y) in enumerate(cs):
    a,b=round(x*Q),round(y*Q)
    if i and a==px and b==py:continue
    o+=[a-px,b-py] if i else [a,b];px,py=a,b
  return o
def join(L,tol,least):
  L=[l for g in L for l in flat(g)];m=linemerge(L) if L else MultiLineString()
  return [enc(l.simplify(tol).coords) for l in flat(m) if l.length>least]
edge=BP.exterior.buffer(.002)
coast=[LineString(r.coords).difference(edge) for g in poly(land) for r in [g.exterior,*g.interiors]]
rv=[LineString(q).intersection(BP) for typ,q in gshhs('rivers') if typ<=A['river'] and len(q)>1]
water=unary_union(lk) if lk else None
if water:rv=[g.difference(water) for g in rv] # a reservoir is drawn once, as a lake
rd={1:[],2:[]}
for f in json.load(open(os.path.join(SRC,'ne_10m_roads.geojson')))['features']:
  if not f['geometry']:continue
  g=shape(f['geometry'])
  if not g.intersects(B):continue
  p=f['properties'];t=p['type'];s=p['scalerank']
  if 'Ferry' in t or 'Track' in t or s>10:continue
  rd[1 if t=='Major Highway' or s<=4 else 2].append(g.intersection(BP))
ub=[]
for f in json.load(open(os.path.join(SRC,'ne_10m_urban_areas.geojson')))['features']:
  g=shape(f['geometry'])
  if g.intersects(B):ub+=[enc(p.simplify(.0025).exterior.coords) for p in poly((g if g.is_valid else g.buffer(0)).intersection(BP)) if p.area>4e-5]
o=dict(q=Q,coast=join(coast,.0009,.02),lakes=[enc(p.simplify(.0012).exterior.coords) for p in lk],rivers=join(rv,.0015,A['riverlen']),major=join(rd[1],.0015,.02),minor=join(rd[2],.002,.03),urban=ub)
s=json.dumps(o,separators=(',',':'));open(OUT+'/lines.json','w').write(s)
print('lines',len(s),len(gzip.compress(s.encode())),{k:(len(v),sum(len(x)//2 for x in v)) for k,v in o.items() if k!='q'})
# The picture under it
def blur(a,r):
  k=np.exp(-np.arange(-3*r,3*r+1)**2/(2*r*r));k/=k.sum()
  for ax in (0,1):a=np.apply_along_axis(lambda v:np.convolve(np.pad(v,len(k)//2,mode='edge'),k,'valid'),ax,a)
  return a
hexc=lambda h:np.array([int(h[i:i+2],16) for i in (1,3,5)],np.float32)
def mask(big,px,grow=1):
  m=Image.new('L',big,0);d=ImageDraw.Draw(m)
  for g in poly(land):
    d.polygon(px(g.exterior.coords),fill=255)
    for r in g.interiors:d.polygon(px(r.coords),fill=0)
  for g in lk:d.polygon(px(g.exterior.coords),fill=0)
  return m
m=np.asarray(mask((nx*P,ny*P),lambda c:[((mx(x)-X0)*P,(my(y)-Y0)*P) for x,y in c])).astype(np.float32)/255
e1=blur(el,1);gy,gx=np.gradient(e1,40075016/n/P*math.cos(math.radians((S+N)/2)));sl=np.arctan(A['shade']*np.hypot(gx,gy));asp=np.arctan2(gy,-gx);az,h=math.radians(135),math.radians(42)
sh=np.sin(h)*np.cos(sl)+np.cos(h)*np.sin(sl)*np.cos(az-asp)-math.sin(h)
xs=[q[0] for q in A['ramp']];L=np.stack([np.interp(e1,xs,[hexc(q[1])[i] for q in A['ramp']]) for i in range(3)],-1)*(1+.8*sh)[...,None]
mm=blur(m,1)[...,None];im=Image.fromarray(np.clip(L*mm+hexc('#13253d')*(1-mm),0,255).astype(np.uint8)).crop(tuple(round(v) for v in ((mx(W)-X0)*P,(my(N)-Y0)*P,(mx(E)-X0)*P,(my(S)-Y0)*P)))
w=2048;j=im.resize((w,round(w*im.size[1]/im.size[0])),Image.LANCZOS);j.save(OUT+'/base.webp',quality=55,method=6);print('base',im.size,j.size,os.path.getsize(OUT+'/base.webp'))
M=lambda a:180/math.pi*math.log(math.tan(math.pi/4+a*math.pi/360));w=1024;q=w/(E-W);h=round((M(N)-M(S))*q);K=4
a=mask((w*K,h*K),lambda c:[((x-W)*q*K,(M(N)-M(y))*q*K) for x,y in c]).resize((w,h),Image.LANCZOS)
t=Image.new('RGBA',(w,h),(255,255,255,0));t.putalpha(a);t.save(OUT+'/land.webp',lossless=True,quality=100,method=6,exact=False);print('land',t.size,os.path.getsize(OUT+'/land.webp'))
