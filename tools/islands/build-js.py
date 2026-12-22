"""Собирает js/islands-x.js — вращающиеся версии островов из maps.py: python3 tools/islands/build-js.py"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__)); import maps
R = lambda v: round(v, 2) if isinstance(v, float) else v
data = {k: [v.ground, v.rock, [[R(x) for x in o] for o in v.o]] for k, v in maps.M.items()}
js = """// Собрано tools/islands/build-js.py — вручную не править. Подгружается по кнопке «3D-модель».
;(function(){'use strict'
const D=""" + json.dumps(data, separators=(",", ":")) + """
window.tasherIslandX=function(key){
 const I=D[key];if(!I)return null
 let seed=927;const rng=()=>((seed=seed*16807%2147483647)/2147483647),pts=[],pi=Math.PI
 function tri(a,b,c,color,q=1){const [x,y,z]=b.map((n,i)=>n-a[i]),[u,v,w]=c.map((n,i)=>n-a[i]),X=y*w-z*v,Y=z*u-x*w,Z=x*v-y*u,f=(.66+.44*Math.abs(.43*X+.84*Y+.29*Z)/(Math.hypot(X,Y,Z)||1))*q,r=[color>>16,color>>8&255,color&255].map(n=>Math.min(n*f/255,1));for(const t of [a,b,c])pts.push(...t,...r)}
 const quad=(a,b,c,d,k,q)=>{tri(a,b,c,k,q);tri(a,c,d,k,q)}
 const ring=(x,y,z,r,n,r2=r,o=0)=>Array.from({length:n},(_,i)=>[x+r*Math.sin(2*pi*i/n+o),y,z+r2*Math.cos(2*pi*i/n+o)])
 const tube=(a,b,k,s=0)=>a.forEach((p,i)=>{const j=(i+1)%a.length;quad(p,a[j],b[j],b[i],k,1-s*rng())})
 const cap=(a,c,k,q)=>a.forEach((p,i)=>tri(p,a[(i+1)%a.length],c,k,q))
 const [g,rk,ops]=I,a=ring(0,0,0,5.45,54,4.05),rough=(l,w)=>l.map(([x,y,z])=>[x+w*(rng()-.5),y-w*rng(),z+w*(rng()-.5)])
 const b=rough(ring(0,-.24,0,5.37,54,4.05),.42),c=rough(ring(0,-.84,0,4.8,54,3.45),.9),e=rough(ring(0,-1.37,0,3.4,54,2.5),.94)
 a.forEach((p,i)=>tri(p,a[(i+1)%54],[0,0,0],g,1-rng()*.055));tube(a,b,g,.25);tube(b,c,rk,.4);tube(c,e,rk,.5);tube(e,ring(0,-2.2,0,.04,54),rk,.5)
 function box(x,y,z,w,h,d,k,r=0){const C=Math.cos(r),S=Math.sin(r),row=Y=>[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]].map(([X,Z])=>[x+X*C+Z*S,Y,z-X*S+Z*C]),lo=row(y),hi=row(y+h);tube(lo,hi,k);quad(...hi,k,1.06)}
 function drum(x,y,z,r,h,k,r2=r,n=12){n=n>8?12:n;const o=n===4?pi/4:0,A=ring(x,y,z,r,n,r,o),B=ring(x,y+h,z,r2,n,r2,o);tube(A,B,k,.05);cap(B,[x,y+h,z],k)}
 function lying(x,y,z,r,l,k,ax){const n=12,R=s=>Array.from({length:n},(_,i)=>{const t=2*pi*i/n;return ax?[x+s*l/2,y+r*Math.cos(t),z+r*Math.sin(t)]:[x+r*Math.sin(t),y+r*Math.cos(t),z+s*l/2]}),A=R(-1),B=R(1);tube(A,B,k);cap(A,ax?[x-l/2,y,z]:[x,y,z-l/2],k);cap(B,ax?[x+l/2,y,z]:[x,y,z+l/2],k)}
 function clump(x,y,z,r,k,sq=.8){const L=[[.0,.55],[.42,1],[.86,.82],[.99,.35]].map(([t,q])=>ring(x+(rng()-.5)*r*.2,y+t*2*r*sq,z+(rng()-.5)*r*.2,r*q*(.9+rng()*.2),8,r*q));for(let i=0;i<3;i++)tube(L[i],L[i+1],k,.32);cap(L[3],[x,y+2*r*sq,z],k,1.05)}
 for(const o of ops){const k=o[0]
  if(k==='b')box(o[1],o[2],o[3],o[4],o[5],o[6],o[7],o[9])
  else if(k==='d')drum(o[1],o[2],o[3],o[4],o[5],o[6],o[7],o[8])
  else if(k==='w')lying(o[1],o[2],o[3],o[4],o[5],o[6],o[7])
  else if(k==='g'){const [,x,y,z,w,h,d,q]=o,A=[x-w/2,y,z-d/2],B=[x+w/2,y,z-d/2],C=[x+w/2,y,z+d/2],E=[x-w/2,y,z+d/2],F=[x-w/2,y+h,z],G=[x+w/2,y+h,z];quad(A,B,G,F,q);quad(C,E,F,G,q);tri(A,F,E,q,.8);tri(B,C,G,q,.8)}
  else if(k==='a'){const [,x,y,z,r,h,q,m]=o;box(x,y,z,2*r,h,.05,q);for(const s of [-1,1])box(x+s*(r+.09),y,z+.03,.18,h,.17,m);for(let i=0;i<14;i++){const f=(j,t)=>[x+Math.cos(pi*j/14)*t,y+h+Math.sin(pi*j/14)*t,z+.06];tri(f(i,r),f(i+1,r),[x,y+h,z+.06],q);quad(f(i,r),f(i+1,r),f(i+1,r+.19),f(i,r+.19),m,i%2?1:.86)}}
  else if(k==='c'){const [,x,y,z,s,q,r]=o,C=Math.cos(r),S=Math.sin(r),dk=(q>>16)*.7<<16|(q>>8&255)*.7<<8|(q&255)*.7;box(x,y,z,s*.95,s*.97,s*.95,q,r);for(const X of [-1,1])for(const Z of [-1,1])box(x+(X*C+Z*S)*s*.45,y,z+(-X*S+Z*C)*s*.45,s*.13,s,s*.13,dk,r);for(const Y of [0,s*.87])for(const Z of [-1,1]){box(x+Z*S*s*.46,y+Y,z+Z*C*s*.46,s,s*.13,s*.1,dk,r);box(x+Z*C*s*.46,y+Y,z-Z*S*s*.46,s*.1,s*.13,s,dk,r)}}
  else if(k==='p'){const [,x,z,h]=o;drum(x,0,z,.13,h,0x7c4224,.075,9);for(let j=0;j<14;j++){const T=j*2.4,d=.95+rng()*.4,p=(t,w)=>[x+d*Math.sin(T)*t+w*Math.cos(T),h+.6*Math.sin(t*pi)-t*(j%3)*.38,z+d*Math.cos(T)*t-w*Math.sin(T)];for(let m=0;m<8;m++)for(const l of [-1,1]){const t=m/8;tri(p(t,0),p(t+.13,0),p(t+.14,(.2*Math.sin(t*pi)+.04)*l),[0x879339,0x566e24,0x3e792c][j%3])}}}
  else if(k==='t'){const [,x,z,h,r,q,con]=o;drum(x,0,z,.1,h*.55,0x5d4028,.06,8);if(con)for(let i=0;i<4;i++)drum(x,h*(.16+i*.2),z,r*(1-i*.2),h*.36,q,.02,9);else for(let i=0;i<5;i++){const t=i*2.4,m=i?r*.5:0;clump(x+Math.cos(t)*m,h*.46+rng()*h*.2,z+Math.sin(t)*m*.8,r*(.5+rng()*.14),q)}}
  else if(k==='v')clump(o[1],o[2],o[3],o[4],o[5],.62)
 }
 return new Float32Array(pts)
}})();
"""
open(os.path.join(os.path.dirname(__file__), "../../js/islands-x.js"), "w").write(js); print(len(js) // 1024, "КБ")
