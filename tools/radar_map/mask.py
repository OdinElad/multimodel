# map/land.webp: white where there is land, see-through over the sea. Same corners and mercator as base.webp. Lakes count as water.
import json,math
from PIL import Image,ImageDraw
from shapely.geometry import shape
W,S,E,N=31.8,27.9,38.5,34.8
j=json.load(open('coast.json'));M=lambda a:180/math.pi*math.log(math.tan(math.pi/4+a*math.pi/360))
w=1024;q=w/(E-W);h=round((M(N)-M(S))*q);K=4
m=Image.new('L',(w*K,h*K),0);d=ImageDraw.Draw(m)
px=lambda c:[((x-W)*q*K,(M(N)-M(y))*q*K) for x,y in c]
for g in getattr(shape(j['land']),'geoms',[shape(j['land'])]):
  if g.geom_type!='Polygon':continue
  d.polygon(px(g.exterior.coords),fill=255)
  for r in g.interiors:d.polygon(px(r.coords),fill=0)
for g in j['lakes']:d.polygon(px(shape(g).exterior.coords),fill=0)
m=m.resize((w,h),Image.LANCZOS)
o=Image.new('RGBA',(w,h),(255,255,255,0));o.putalpha(m)
o.save('land.webp',lossless=True,quality=100,method=6,exact=False)
