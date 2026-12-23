import numpy as np,math,sys
from PIL import Image,ImageFilter
el=np.load('el.npy');land=np.asarray(Image.open('landmask.png')).astype(np.float32)/255;lake=np.asarray(Image.open('lakemask.png')).astype(np.float32)/255
W,S,E,N=31.8,27.9,38.5,34.8;n=512
mx=lambda lo:((lo+180)/360*n-301)*256
my=lambda la:((1-math.asinh(math.tan(math.radians(la)))/math.pi)/2*n-203)*256
def blur(a,r):
  k=np.exp(-np.arange(-3*r,3*r+1)**2/(2*r*r));k/=k.sum()
  a=np.apply_along_axis(lambda v:np.convolve(np.pad(v,len(k)//2,mode='edge'),k,'valid'),0,a)
  return np.apply_along_axis(lambda v:np.convolve(np.pad(v,len(k)//2,mode='edge'),k,'valid'),1,a)
def shade(e,z,az=315,alt=42):
  gy,gx=np.gradient(e,130.);sl=np.arctan(z*np.hypot(gx,gy));asp=np.arctan2(gy,-gx)
  a=math.radians(360-az+90);h=math.radians(alt)
  return np.sin(h)*np.cos(sl)+np.cos(h)*np.sin(sl)*np.cos(a-asp)
hexc=lambda h:np.array([int(h[i:i+2],16) for i in (1,3,5)],np.float32)
def ramp(v,st):
  xs=[s[0] for s in st];return np.stack([np.interp(v,xs,[hexc(s[1])[i] for s in st]) for i in range(3)],-1)
C=dict(land=[(-430,'#1d2735'),(0,'#222d3c'),(400,'#293546'),(1000,'#344254'),(2200,'#44546a'),(2800,'#576a82')],sea=[(-2500,'#0b1526'),(-1000,'#0d192b'),(-200,'#101e34'),(-30,'#142540'),(0,'#162a45')],lake='#13253d',ks=.95,kw=.35)
if __name__=='__main__':
  e1=blur(el,1);sh=shade(e1,4.5);flat=math.sin(math.radians(42))
  sb=blur(np.minimum(el,0),4);ss=shade(sb,7)
  L=ramp(e1,C['land'])*(1+C['ks']*(sh-flat))[...,None]
  Q=ramp(sb,C['sea'])*(1+C['kw']*(ss-flat))[...,None]
  Q=np.where(lake[...,None]>0,hexc(C['lake']),Q)
  m=blur(land*(1-lake),1)[...,None]
  out=np.clip(L*m+Q*(1-m),0,255).astype(np.uint8)
  im=Image.fromarray(out).crop((round(mx(W)),round(my(N)),round(mx(E)),round(my(S))))
  print(im.size);im.save('base.png')
  for w,q in ((2048,58),):
    j=im.resize((w,round(w*im.size[1]/im.size[0])),Image.LANCZOS);j.save(f'base_{w}.webp',quality=q,method=6);import os;print(w,os.path.getsize(f'base_{w}.webp'))
