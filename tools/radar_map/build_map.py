# Step 1 of the radar map: heights, coastline and lakes of the area (see README.md here)
import json,math,numpy as np
from PIL import Image,ImageDraw,ImageFilter
from shapely.geometry import shape,box,Polygon,LineString,MultiPolygon
from shapely.ops import unary_union,linemerge
W,S,E,N=31.8,27.9,38.5,34.8;PAD=0.12;B=box(W-PAD,S-PAD,E+PAD,N+PAD)
Z=9;n=2**Z
my=lambda la:(1-math.asinh(math.tan(math.radians(la)))/math.pi)/2*n
mx=lambda lo:(lo+180)/360*n
X0,Y0=301,203
P=256
el=np.zeros((12*P,10*P),np.float32)
for x in range(10):
  for y in range(12):
    a=np.asarray(Image.open(f'ter/9_{X0+x}_{Y0+y}.png').convert('RGB')).astype(np.float32)
    el[y*P:(y+1)*P,x*P:(x+1)*P]=a[...,0]*256+a[...,1]+a[...,2]/256-32768
# coast and lakes: GSHHG full resolution
D='gs/mpl_toolkits/basemap_data/'
land=[];lakes=[]
with open(D+'gshhs_f.dat','rb') as fd:
  for L in open(D+'gshhsmeta_f.dat'):
    t=L.split();typ,area,la0,la1,off,nb=int(t[0]),float(t[1]),float(t[3]),float(t[4]),int(t[5]),int(t[6])
    if la1<S-1 or la0>N+1 or typ>2:continue
    fd.seek(off);c=np.frombuffer(fd.read(nb),'<f4').reshape(-1,2).astype(float)
    for sh in (0,-360,360):
      q=c.copy();q[:,0]+=sh
      if q[:,0].max()<W-1 or q[:,0].min()>E+1:continue
      # clip long rings first
      g=Polygon(q)
      if not g.is_valid:g=g.buffer(0)
      g=g.intersection(B)
      if g.is_empty:continue
      (land if typ==1 else lakes).append(g)
land=unary_union(land);lk=[g for m in lakes for g in getattr(m,'geoms',[m]) if g.geom_type=='Polygon' and g.area>1.2e-3]
print('land',land.geom_type,'lakes',[(round(g.centroid.x,2),round(g.centroid.y,2),round(g.area,4)) for g in lk])
json.dump(dict(land=land.__geo_interface__,lakes=[g.__geo_interface__ for g in lk]),open('coast.json','w'))
def px(c):return [((mx(x)-X0)*P,(my(y)-Y0)*P) for x,y in c]
SS=1
m=Image.new('L',(10*P,12*P),0);d=ImageDraw.Draw(m)
for g in getattr(land,'geoms',[land]):
  if g.geom_type!='Polygon':continue
  d.polygon(px(g.exterior.coords),fill=255)
  for r in g.interiors:d.polygon(px(r.coords),fill=0)
lm=Image.new('L',(10*P,12*P),0);d=ImageDraw.Draw(lm)
for g in lk:d.polygon(px(g.exterior.coords),fill=255)
np.save('el.npy',el);m.save('landmask.png');lm.save('lakemask.png')
