import json,math
from shapely.geometry import shape,box,LineString,MultiLineString
from shapely.ops import linemerge,unary_union
W,S,E,N=31.8,27.9,38.5,34.8;B=box(W,S,E,N);BP=box(W-.1,S-.1,E+.1,N+.1)
Q=5000 # 1/5000 degree, about 20 m
def enc(cs):
  o=[];px=py=0
  for i,(x,y) in enumerate(cs):
    a,b=round(x*Q),round(y*Q)
    if i and a==px and b==py:continue
    o+= [a-px,b-py] if i else [a,b];px,py=a,b
  return o
def lines(g):
  if g.is_empty:return []
  if g.geom_type=='LineString':return [g]
  if hasattr(g,'geoms'):return [y for x in g.geoms for y in lines(x)]
  return []
c=json.load(open('coast.json'));land=shape(c['land'])
coast=unary_union([LineString(r.coords) for g in getattr(land,'geoms',[land]) if g.geom_type=='Polygon' for r in [g.exterior,*g.interiors]])
edge=box(W-.12,S-.12,E+.12,N+.12).exterior.buffer(.002)
coast=linemerge([l for l in lines(coast.difference(edge))]) 
co=[enc(l.simplify(.0009).coords) for l in lines(coast.intersection(BP)) if l.length>.02]
lk=[enc(shape(g).simplify(.0009).exterior.coords) for g in c['lakes']]
R={1:[],2:[]}
for f in json.load(open('ne_10m_roads.geojson'))['features']:
  if not f['geometry']:continue
  g=shape(f['geometry'])
  if not g.intersects(B):continue
  p=f['properties'];t=p['type'];s=p['scalerank']
  if 'Ferry' in t or 'Track' in t or s>10:continue
  R[1 if t=='Major Highway' or s<=3 else 2].append(g.intersection(BP))
# GAP: Natural Earth has a short hole in route 6 east of Petah Tikva; its two ends are joined here
R[1].append(LineString([(34.966,32.1936),(34.961,32.14),(34.937077,32.098784)]))
rd={}
for k in R:
  m=linemerge([l for g in R[k] for l in lines(g)]) if R[k] else MultiLineString()
  rd[k]=[enc(l.simplify(.0015).coords) for l in lines(m) if l.length>.02]
ub=[]
for f in json.load(open('ne_10m_urban_areas.geojson'))['features']:
  g=shape(f['geometry'])
  if not g.intersects(B):continue
  if not g.is_valid:g=g.buffer(0)
  for p in getattr(g.intersection(BP),'geoms',[g.intersection(BP)]):
    if p.geom_type=='Polygon' and p.area>4e-5:ub.append(enc(p.simplify(.0025).exterior.coords))
o=dict(q=Q,coast=co,lakes=lk,major=rd[1],minor=rd[2],urban=ub)
s=json.dumps(o,separators=(',',':'));open('vec.json','w').write(s)
import gzip;print(len(s),len(gzip.compress(s.encode())),{k:(len(v),sum(len(x)//2 for x in v)) for k,v in o.items() if k!='q'})
