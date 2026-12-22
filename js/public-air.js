;(function(root){
'use strict'
// Geometry in local units. The three compositions are original miniature illustrations.
function mesh(key){
 let seed=927
 const rng=()=>((seed=seed*16807%2147483647)/2147483647)
 const pts=[],winter=key==='dust2',it=key==='inferno',pi=Math.PI
 function tri(a,b,c,color,q=1){
  let [x,y,z]=b.map((n,i)=>n-a[i]),[u,v,w]=c.map((n,i)=>n-a[i])
  const X=y*w-z*v,Y=z*u-x*w,Z=x*v-y*u
  const f=(.66+.44*Math.abs(.43*X+.84*Y+.29*Z)/(Math.hypot(X,Y,Z)||1))*q
  const rgb=[color>>16,color>>8&255,color&255].map(n=>Math.min(n*f/255,1))
  for(let t of [a,b,c])pts.push(...t,...rgb)
 }
 function quad(a,b,c,d,col,q){tri(a,b,c,col,q);tri(a,c,d,col,q)}
 function ring(x,y,z,r,n=16,r2=r){return Array.from({length:n},(_,i)=>[x+r*Math.sin(2*pi*i/n),y,z+r2*Math.cos(2*pi*i/n)])}
 function tube(a,b,col,noise=0){
  a.forEach((p,i)=>{let j=(i+1)%a.length;quad(p,a[j],b[j],b[i],col,1-noise*rng())})
 }
 function drum(x,y,z,r,h,c,r2=r,n=14){
  const a=ring(x,y,z,r,n),b=ring(x,y+h,z,r2,n)
  tube(a,b,c,.09);b.forEach((p,i)=>tri(p,b[(i+1)%n],[x,y+h,z],c))
 }
 const B=(x,y,z,w,h,d,c,top=c)=>{
  let row=Y=>[[x-w/2,Y,z-d/2],[x+w/2,Y,z-d/2],[x+w/2,Y,z+d/2],[x-w/2,Y,z+d/2]]
  let a=row(y),b=row(y+h);tube(a,b,c);quad(...b,top);quad(...a,c,.6)
 }
 const sand=winter?0xa7bad7:it?0xe4aa7e:0xf2c48a,wall=winter?0x7585a5:it?0xe29662:0xde985b,wood=winter?0x795241:0x7c4224,roof=0xb94421,dark=0x342633,white=winter?0xe6f5ff:0xffdb9a,light=winter?0xffdb78:dark
 const a=ring(0,0,0,5.45,54,4.05)
 const rough=(row,w)=>row.map(([x,y,z])=>[x+w*(rng()-.5),y-w*rng(),z+w*(rng()-.5)])
 const b=rough(ring(0,-.24,0,5.37,54,4.05),.42),c=rough(ring(0,-.84,0,4.8,54,3.45),.9),e=rough(ring(0,-1.37,0,3.4,54,2.5),.94)
 a.forEach((p,i)=>tri(p,a[(i+1)%54],[0,0,0],winter?0xb3cdee:sand,1-rng()*.055))
 tube(a,b,white,.21);tube(b,c,winter?0x48546b:0x856454,.4);tube(c,e,0x554447,.4);tube(e,ring(0,-2.2,0,.04,54),0x3d3031,.3)
 for(let i=0;i<300;i++){
  let x=9*rng()-4.5,z=6.6*rng()-3.3
  if(x*x/25+z*z/13<1) B(x,.001,z,.08+rng()*.21,.003,.075,rng()>.8?white:sand)
 }
 function arch(x,y,z,r,h){
  B(x,y,z,2*r,h,.07,dark)
  for(let j of [-1,1])B(x+j*(r+.07),y,z+.03,.15,h,.19,white)
  for(let i=0;i<15;i++){
   let f=(i,t)=>[x+Math.cos(pi*i/15)*t,y+h+Math.sin(pi*i/15)*t,z+.08]
   tri(f(i,r),f(i+1,r),[x,y+h,z+.08],dark)
   quad(f(i,r),f(i+1,r),f(i+1,r+.18),f(i,r+.18),i%2?sand:white)
  }
 }
 function house(x,z,w,h,d,col=wall,tower=false){
  B(x,0,z,w,h,d,col)
  B(x,h-.14,z,w+.16,.18,d+.16,white)
  B(x,.02,z,w+.1,.19,d+.1,sand)
  let face=z+d/2,n=Math.max(1,Math.round(w/.88))
  for(let j=0;j<n;j++){
   const X=x+((j+.5)/n-.5)*w
   if(j===Math.floor(n/2))arch(X,.02,face,.26,.68)
   for(let k=h-.88;k>1.1;k-=1.04){
    B(X,k,face,.36,.49,.09,wood);B(X,k+.06,face+.05,.24,.34,.02,light)
    B(X,k-.05,face,.44,.065,.25,white)
    for(let m of [-1,1])B(x+m*w/2,k,z,.06,.49,.25,light)
   }
  }
  if(it){
   const row=Y=>[[x-w*.56,Y,z-d*.56],[x+w*.56,Y,z-d*.56],[x+w*.56,Y,z+d*.56],[x-w*.56,Y,z+d*.56]]
   let edge=row(h+.04),high=h+(tower?1.13:.5)
   let peak=edge.map(([X,Y,Z])=>[x+(X-x)*(tower?0:.61),high,z])
   tube(edge,peak,roof,.25)
   for(let m=0;m<9;m++){let q=m/10,lo=edge.map((p,j)=>p.map((v,k)=>v+q*(peak[j][k]-v)));tube(lo,lo.map(([X,Y,Z])=>[X,Y+.035,Z]),0xdc682b)}
   if(tower){drum(x,high,z,.025,.34,wood);B(x,high+.22,z,.27,.035,.035,wood)}
  }else{
   for(let i=0;i<n*2;i++)for(let m of [-1,1])B(x+((i+.5)/(n*2)-.5)*w,h,z+m*(d/2-.09),.22,.24,.17,col,white)
   if(tower){B(x,h,z,.68,.78,.68,wall);B(x,h+.71,z,.8,.09,.8,white);drum(x,h+.8,z,.53,.6,0x268078,0,4);drum(x,h+1.4,z,.042,.27,0xf4ab3b)}
  }
 }
 function crate(x,z,h=0){
  B(x,h,z,.73,.67,.71,0x994e25)
  for(let j of [-1,1]){
   B(x+.31*j,h,z,.07,.69,.76,0xc28451);B(x,h+.3+j*.27,z,.76,.066,.74,0xd19051)
   B(x+j*.19,h,z,.034,.71,.735,wood)
  }
  if(winter)B(x,h+.68,z,.75,.05,.73,white)
 }
 function tree(x,z,h,r){
  drum(x,0,z,.11,h*.48,wood,.09,7)
  for(let i=0;i<4;i++){
   let R=r*(1-i*.17),Y=h*(.14+i*.16)
   drum(x,Y,z,R,h*.39,0x1d563e,.02,9)
   if(winter)drum(x,Y+.095,z,R*.92,h*.37,white,.02,9)
  }
 }
 function palm(x,z,h){
  drum(x,0,z,.15,h,wood,.075,9)
  for(let j=0;j<13;j++){
   let theta=j*2.4,d=.86+rng()*.42
   const p=(t,w)=>[x+d*Math.sin(theta)*t+w*Math.cos(theta),h+.64*Math.sin(t*pi)-t*(j%3)*.38,z+d*Math.cos(theta)*t-w*Math.sin(theta)]
   for(let m=0;m<9;m++)for(let l of [-1,1]){
    let t=m/9,w=.2*Math.sin(t*pi)+.04
    tri(p(t,0),p(t+.13,0),p(t+.14,w*l),[0x879339,0x566e24,0x3e792c][j%3])
   }
  }
 }
 if(it){
  house(-3.51,-.84,1.18,4.23,1.1,0xefbb8e,true);house(-1.48,-2.08,2.56,2.62,1.56,0xca5241)
  house(.94,-2.27,2.02,3.21,1.41);house(3.31,-.55,2.37,2.41,1.8,0xf7af47)
  for(let [x,z] of [[-4.35,.44],[-2.64,-.26],[2.27,-2.25],[4.39,-1.1],[-2.78,1.83]])tree(x,z,2.5+rng(),.32)
  drum(.1,0,.95,1.24,.25,white,1.32,22);drum(.1,.25,.95,1.14,.035,0x33bad0,1.14,22)
  for(let [r,h] of [[.21,.29],[.67,.8],[.43,1.36]]){drum(.1,h,.95,r,.16,sand,r+.04);drum(.1,h+.15,.95,.14,.41,white,.08)}
  for(let j=0;j<11;j++)for(let i=0;i<10;i++)drum(.1+(.62+i*.045)*Math.cos(j),.35+i*.079,.95+(.62+i*.045)*Math.sin(j),.024,.1,0x73dbff,.023,4)
 }else{
  house(-3.53,-.38,2.21,2.16,1.62)
  house(-1.88,-2.07,1.74,3.04,1.25)
  house(1.46,-2.15,1.38,3.73,1.26,wall,!winter)
  house(3.51,-.34,2.02,2.52,1.69,winter?wall:0x749ab0)
  B(0,0,-1.88,2.66,2.75,.85,wall);arch(0,0,-1.43,.87,1.37)
  B(0,2.67,-1.88,2.77,.18,.99,white)
  if(winter){
   B(0,.03,-1.28,1.64,1.56,.06,wood)
   for(let i=-4;i<=4;i++)B(i*.17,.04,-1.21,.122,1.7,.07,0xa56335)
   for(let j of [0,1])B(0,.34+.85*j,-1.14,1.6,.076,.07,dark)
   tree(2.8,1.22,3.7,1.17);tree(-3.87,1.43,2.17,.55)
   for(let j=0;j<68;j++){let t=j/68,r=1.2-t;drum(2.8+r*Math.cos(j),.7+t*3.15,1.22+r*Math.sin(j),.059,.11,j%4?0xffbb38:0xff3532)}
   for(let i=-18;i<=18;i++){B(i*.21,1.83+i*i*.003,.49,.044,.077,.044,0xffdf6c)}
   B(-.56,.17,2,1.96,.42,.84,0x648bbb,white);B(-.56,.59,2,1.08,.36,.78,0x2a4660,white)
   for(let i of [-1,1])B(-.56+i*.65,0,2,.36,.39,.87,dark)
  }else{
   palm(-2.36,.31,3.37);palm(2.04,-.45,3.17);palm(-3.69,1.51,2.27)
   for(let i=0;i<6;i++)B(0,0,-1.38+i*.18,1.94,.45-i*.073,.25,white)
   for(let i=0;i<9;i++)B(1.18+.237*i,1.73,1,.239,.082,1.36,i%2?white:0xc1351c)
   for(let x of [1.1,3.14])for(let z of [.42,1.6])B(x,0,z,.055,1.74,.055,wood)
   B(.5,.018,2.36,1.8,.01,1.03,0xac251b)
  }
 }
 for(let [x,z] of [[-1.91,1.15],[-1.13,1.04],[-1.98,1.91],[3.05,1.96]])crate(x,z)
 crate(-1.91,1.15,.69)
 for(let i=0;i<120;i++){
  let a=i*.32,x=4.79*Math.sin(a),z=3.38*Math.cos(a)
  if(z>2.9||z< -2.7)continue
  const h=rng()*.39
  drum(x,.01,z,.12+rng()*.12,h,0x3e6721,.094,6)
  if(!winter)drum(x,h,z,.12,.12,rng()>.5?0xff466e:0xba1149,.064,6)
 }
 return new Float32Array(pts)
}


function view(c,key){
 const gl=c.getContext('webgl',{alpha:true,antialias:true})
 if(!gl)throw Error('WebGL unavailable')
 const p=gl.createProgram()
 function shader(type,src){
  let s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s)
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
  gl.attachShader(p,s);gl.deleteShader(s)
 }
 shader(gl.VERTEX_SHADER,`attribute vec3 pt,col;
 uniform vec4 params; uniform mediump float shadow; varying vec3 point;
 varying vec3 v;
 void main(){
 point=pt; if(shadow>0.5)point=vec3(pt.x-.43*pt.y,.012,pt.z+.27*pt.y);
 float a=params.x, b=params.y;
 float x=point.x*cos(a)+point.z*sin(a);
 float z=point.z*cos(a)-point.x*sin(a);
 float y=point.y-0.82;
 float depth=z*cos(b)+y*sin(b);
 gl_Position=vec4(x*params.z,(y*cos(b)-z*sin(b))*params.w,-depth*.068,1.-depth*.015);
 v=col*(.85+.17*smoothstep(-1.,1.,pt.y))+.025*depth*col;
 }`)
 shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 v; varying vec3 point;uniform mediump float shadow;void main(){if(shadow>.5){if(length(point.xz/vec2(5.42,4.03))>=1.)discard;gl_FragColor=vec4(.12,.065,.12,.36);}else gl_FragColor=vec4(v,1.);}')
 gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('WebGL link')
 gl.useProgram(p);gl.enable(gl.DEPTH_TEST)
 const data=root.tasherIslandX?.(key)||mesh(key),buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW)
 for(let [name,n] of [['pt',0],['col',12]]){
  const a=gl.getAttribLocation(p,name);gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,3,gl.FLOAT,false,24,n)
 }
 const u=gl.getUniformLocation(p,'params')
 let yaw=-.24,pitch=.37,drag=null
 function draw(){
  const w=c.width,h=c.height,s=Math.min(w/11.8,h/9.5)
  gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
  gl.uniform4f(u,yaw,pitch,2*s/w,2*s/h);const shadow=gl.getUniformLocation(p,'shadow')
  gl.uniform1f(shadow,0);gl.drawArrays(gl.TRIANGLES,0,data.length/6)
  gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  gl.uniform1f(shadow,1);gl.drawArrays(gl.TRIANGLES,54*3*7,data.length/6-54*3*7);gl.disable(gl.BLEND)
 }
 function resize(){const d=Math.min(2,devicePixelRatio);c.width=c.clientWidth*d;c.height=c.clientHeight*d;draw()}
 const ro=new ResizeObserver(resize);ro.observe(c);resize()
 const turn=(x,y)=>{yaw+=x;pitch=Math.max(.13,Math.min(1.28,pitch+y));draw()}
 let spin=requestAnimationFrame(function go(){spin=requestAnimationFrame(go);if(!document.hidden&&c.clientWidth)turn(.0035,0)})
 const still=()=>{cancelAnimationFrame(spin);spin=0}
 c.onpointerdown=e=>{still();c.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY]}
 c.onlostpointercapture=c.onpointercancel=c.onpointerup=()=>drag=null
 c.onpointermove=e=>{if(!drag)return;turn((e.clientX-drag[0])*5/c.clientWidth,(e.clientY-drag[1])*2/c.clientHeight);drag=[e.clientX,e.clientY]}
 c.onkeydown=e=>{const a=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].indexOf(e.key);if(a<0)return;e.preventDefault();still();turn([-.2,.2,0,0][a],[0,0,.1,-.1][a])}
 return ()=>{still();ro.disconnect();gl.deleteBuffer(buf);gl.deleteProgram(p);gl.getExtension('WEBGL_lose_context')?.loseContext()}
}
root.tasherIsland={mesh,view}
})(typeof window==='undefined'?module.exports:window);

;(function(){
'use strict'
const assets={mirage:'img/public-air/mirage.webp',dust2:'img/public-air/dust2.webp',inferno:'img/public-air/inferno.webp'}
// острова остальных карт — tools/islands (картинка + вращение из js/islands-x.js, файл грузится по кнопке)
const more=['dust2d','nuke','ancient','anubis','vertigo','overpass','train'];for(const k of more)assets[k]='img/public-air/'+k+'.webp?v=1'
let extra=null
const needExtra=k=>more.includes(k)&&!window.tasherIslandX
const loadExtra=()=>extra||(extra=new Promise((ok,no)=>{const j=document.createElement('script');j.src='js/islands-x.js?v=1';j.onload=ok;j.onerror=()=>{extra=null;j.remove();no()};document.head.append(j)}))
const d={back:'M20 12H4m7-7-7 7 7 7',left:'m15 5-7 7 7 7',right:'m9 5 7 7-7 7',play:'M6 4v16l13-8z',copy:'M9 9h12v12H9zM15 6V3H3v12h3',fav:'m12 2 3 6.4 7 1-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-1Z',cmd:'m4 6 6 6-6 6m9 0h7',ping:'M4 19v-2m5 2v-6m5 6V9m5 10V5',cube:'M12 2 2.5 7v10l9.5 5 9.5-5V7L12 2m0 20V12L2.5 7M12 12l9.5-5M7 5l9.5 5',people:'M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 21a8 7 0 0 1 16 0M18 5q6 4 0 7m1 3q3 2 3 6',list:'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',t:'M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M12 5l2.1 4.4 4.9.7-3.5 3.4.8 5-4.3-2.4-4.3 2.4.8-5L5 10l4.9-.7z',ct:'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM7 8l5 3 5-3m-10 4 5 3 5-3',bolt:'M13.5 2 4 14h7l-1 8 10-12h-8z',reset:'M4 10a8 8 0 1 1 1.5 7M4 4v6h6'}
const svg=k=>`<svg aria-hidden="true" viewBox="0 0 24 24" class="pa-${k}"><path d="${d[k]}"/></svg>`
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const button=(k,label,body,more='')=>`<button type="button" data-pa="${k}" aria-label="${esc(label)}" title="${esc(label)}" ${more}>${body}</button>`
const no=s=>String(s.id+1).padStart(2,'0'),ok=s=>s.online&&s.players<s.max&&/^[\w.-]+:\d{1,5}$/.test(s.addr),tag=s=>s.online?s.players>=s.max?'Заполнен':s.players+' / '+s.max:'Офлайн'
function atmosphere(el,key){
 const reduce=matchMedia('(prefers-reduced-motion: reduce)')
 if(reduce.matches)return ()=>{}
 const c=el.getContext('2d');if(!c)return ()=>{}
 let frame,last=0,visible=true
 const snow=key==='dust2',rgb=snow?'172,212,255':key==='inferno'?'255,133,71':'255,193,102'
 const specks=Array.from({length:snow?104:72},()=>[Math.random(),Math.random(),Math.random(),Math.random()*6])
 const puff=c.createRadialGradient(0,0,0,0,0,1);puff.addColorStop(0,'rgba('+rgb+',.09)');puff.addColorStop(1,'rgba('+rgb+',0)')
 function loop(t){
   frame=requestAnimationFrame(loop)
   if(!visible||document.hidden||reduce.matches||t-last<33)return
   last=t;const w=el.width,h=el.height;t/=1000;c.clearRect(0,0,w,h)
   c.fillStyle=puff
   for(let i=0;i<6;i++){c.save();c.translate((.52+.28*Math.sin(t*.15+i))*w,(.45+.16*Math.sin(t*.32+i*7))*h);c.scale(w*.31,h*.33);c.fillRect(-1,-1,2,2);c.restore()}
   c.fillStyle='rgb('+rgb+')'
   for(let [x,y,z,p] of specks){const a=(y+t*(.021+.039*z))%1;c.globalAlpha=(.52+.34*Math.sin(p+t))*Math.sin(Math.PI*a);c.beginPath();c.arc((x+.025*Math.sin(p+t*.43))*w,(snow?a:1-a)*h,.32+z*z*1.65,0,Math.PI*2);c.fill()}
   c.globalAlpha=1
 }
 const io=new IntersectionObserver(e=>visible=e[0].isIntersecting);io.observe(el)
 frame=requestAnimationFrame(loop)
 return ()=>{cancelAnimationFrame(frame);io.disconnect()}
}
function mount(root,api){
 const $=q=>root.querySelector(q)
 const signal=new AbortController(),listen=(o,k,f)=>o.addEventListener(k,f,{signal:signal.signal})
 let choice='',rows=[],all=[],hide=false,only=false,layout=api.layout||'grid',model=false,shown='',s,kill=()=>{},stop=()=>{}
 root.innerHTML=`<div class="pa-nav"><a href="#play">${svg('back')}Все режимы</a><span class="pa-sep">/</span><b>Public</b><i></i><span class="pa-live"></span>${api.demo?'<button aria-label="Команды режима" data-act="commands">':'<button aria-label="Команды режима" data-pa="commands">'}${svg('cmd')}<span>Команды режима</span></button></div>
 <section class="pa-stage" aria-label="Выбранный сервер"><div class="pa-picture"></div><div class="pa-info"></div><div class="pa-controls"></div></section>
 <div class="pa-tool"><h2>Серверы <small></small></h2><i></i>${button('hide','Скрыть заполненные','<u></u><span>Скрыть заполненные</span>')}${button('only','Только избранные',svg('fav'))}<em></em>${button('grid','Миниатюры',svg('grid'))}${button('list','Список',svg('list'))}</div>
 <div class="pa-cards"></div><div class="pa-foot">${button('quick','Быстрая игра',svg('bolt')+'Быстрая игра')}${api.demo?'<button data-act="sample"></button>':''}</div>`
 const id=x=>x.addr||x.name+'|'+x.id
 function replace(el,html){if(el.paHTML!==html){el.innerHTML=html;el.paHTML=html}}
 function update(){
  let f=document.activeElement,focus=root.contains(f)?f.dataset.pa:null
  all=api.rows()
  rows=all.filter(x=>(!only||x.saved)&&(!hide||x.players<x.max))
  s=rows.find(x=>id(x)===choice)||rows.find(ok)||rows[0]
  choice=s?id(s):''
  $('.pa-live').textContent=all.reduce((a,x)=>a+(x.online?x.players:0),0)+' в игре'
  $('.pa-stage').hidden=!s
  $('.pa-tool small').textContent=rows.length
  for(const [k,v] of Object.entries({only,hide,list:layout==='list',grid:layout==='grid'}))$('[data-pa='+k+']').setAttribute('aria-pressed',v)
  $('[data-pa=quick]').disabled=!rows.some(ok)
  if(api.demo)$('[data-act=sample]').textContent='Демо · '+(all.length===1?'Показать все серверы':'Один сервер')
  const cards=$('.pa-cards')
  cards.dataset.view=layout
  replace(cards,rows.map(x=>{
   const art=assets[x.key],filled=x.players>=x.max
   const dots=Math.min(16,x.max),num=Math.round(x.players/x.max*dots)
   return `<div class="pa-tile ${x.key}" data-active="${x===s}" data-full="${filled||!x.online}">
   ${button('pick'+x.id,'Выбрать '+x.name+' · '+x.title+' · '+tag(x),`<span class="pa-mini">${art?'<img src="'+art+'" alt="">':svg('cube')}</span><span class="pa-meta"><small>${esc(x.name)}</small><strong>${esc(x.title)}</strong><span class="pa-count">${svg('people')}${tag(x)}</span><span class="pa-meter" aria-hidden="true">${Array.from({length:dots},(_,i)=>i<num?'<b></b>':'<i></i>').join('')}</span></span>`,'aria-pressed="'+(s===x)+'"')}
   ${button('save'+x.id,(x.saved?'Удалить из избранного · ':'В избранное · ')+x.title,svg('fav'),'aria-pressed="'+!!x.saved+'"')}</div>`
  }).join('')||`<div class="pa-blank">${all.length?'Подходящих серверов нет. '+button('reset','Сбросить фильтры','Сбросить фильтры'):'Сейчас нет доступных серверов.'}</div>`)
  if(!s){kill();stop();stop=kill=()=>{};shown='';return}
  const k=s.key,art=assets[k],sc=s.score,m=rows.indexOf(s)
  const stage=$('.pa-stage')
  stage.dataset.scene=k
  if(!art)model=false
  if(model&&needExtra(k)){model=false;loadExtra().then(()=>{model=true;update()},()=>{})}
  const token=JSON.stringify([choice,k,model])
  if(token!==shown){
   kill();stop();stop=()=>{};shown=token
   const v=$('.pa-picture')
   v.innerHTML=`<div class="pa-haze"></div><canvas class="pa-sky" width="1024" height="600"></canvas><div class="pa-ring"></div><div class="pa-pop">${art?'<img alt="" draggable="false" src="'+art+'">':svg('cube')}</div>`
   kill=atmosphere($('.pa-sky'),k)
   if(model){
    const c=document.createElement('canvas');c.className='pa-model';c.setAttribute('aria-label','Вращение модели стрелками клавиатуры');c.tabIndex=0
    v.append(c)
    try{stop=window.tasherIsland.view(c,k);$('.pa-pop').hidden=true}
    catch{c.remove();model=false;api.noGL?.();$('.pa-stage').dataset.gl='off'}
   }
  }
  let name=esc(s.title)
  let title=String(s.name||'').replace(/^public\s*#?\d*$/i,'').slice(0,52)
  const faces=(s.list||[]).filter(p=>!p.bot).slice(0,4).map(api.face).join('')
  replace($('.pa-info'),`<div class="pa-tag"><i>///</i> PUBLIC <u></u> КЛАССИКА 5 × 5</div>
  <h1 style="--letters:${Math.min(10,54/Math.max(6,s.title.length))}cqw">${name}</h1>
  ${title?'<div class="pa-name">'+esc(title)+'</div>':''}
  <div class="pa-score">${!s.online?'Сервер недоступен':sc&&!sc.warm?`<span aria-label="Террористы ${sc.t}, спецназ ${sc.ct}">${svg('t')}${sc.t}<i>:</i><b>${sc.ct}</b>${svg('ct')}</span><u></u>Раунд ${sc.t+sc.ct+1}`:sc?.warm?'Разминка':'Матч на сервере'}${s.online&&Number.isFinite(s.ping)&&s.ping>=0?'<u></u><em>'+svg('ping')+Math.round(s.ping)+' мс</em>':''}</div>
  ${button('view','Открыть составы команд',`<span class="pa-faces">${faces||svg('people')}</span><strong>${s.players} <i>/ ${s.max}</i></strong><span>Составы</span>${svg('right')}`)}
  <div class="pa-actions">${button('join','Подключиться к '+s.name,ok(s)?svg('play')+'Играть':!s.online?'Офлайн':s.players>=s.max?'Мест нет':'Недоступен',ok(s)?'':'disabled')}${button('copy','Скопировать команду подключения',svg('copy'),/^[\w.-]+:\d{1,5}$/.test(s.addr)?'':'disabled')}${button('save'+s.id,s.saved?'Удалить из избранного':'В избранное',svg('fav'),'aria-pressed="'+!!s.saved+'"')}</div>`)
  replace($('.pa-controls'),(art&&stage.dataset.gl!=='off'?button('model',model?'К иллюстрации':'Повернуть 3D-модель',svg('cube')+(model?'К иллюстрации':'3D-модель'),'aria-pressed="'+model+'"'):'')+(rows.length>1?button('prev','Предыдущий сервер',svg('left'))+'<span>'+no({id:m})+' <i>/ '+String(rows.length).padStart(2,'0')+'</i></span>'+button('next','Следующий сервер',svg('right')):''))
  if(focus&&!f.isConnected)(root.querySelector('[data-pa="'+focus+'"]')||$('[data-pa=only]'))?.focus({preventScroll:true})
 }
 function choose(x){if(!x)return;choice=id(x);update()}
 function step(n){choose(rows[(rows.indexOf(s)+n+rows.length)%rows.length])}
 listen(root,'click',e=>{
  const a=e.target.closest('[data-pa]')?.dataset.pa;if(!a)return
  if(a==='commands')api.commands()
  if(a==='hide')hide=!hide
  if(a==='only')only=!only
  if(a==='reset')hide=only=false
  if(a==='model'){if(!model&&s&&needExtra(s.key)){loadExtra().then(()=>{model=true;update()},()=>api.noGL?.());return}model=!model}
  if(a==='grid'||a==='list'){layout=a;api.layoutSet?.(layout)}
  if(a.startsWith('save'))api.fav(all.find(x=>x.id===+a.slice(4)))
  if(a.startsWith('pick')){choose(all.find(x=>x.id===+a.slice(4)));if($('.pa-stage').getBoundingClientRect().top< -80)root.scrollIntoView({block:'start'});return}
  if(a==='prev'||a==='next')return step(a==='prev'?-1:1)
  if(a==='view')return api.view(s)
  if(a==='copy')return api.copy(s)
  if(a==='quick'||a==='join'){
   const x=a==='join'?s:rows.filter(ok).sort((a,b)=>b.players-a.players)[0]
   if(x&&ok(x)){
    api.play(x)
    const sheet=document.querySelector(api.demo?'#connect .info':'#modal:not([hidden]) .sheet')
    if(sheet&&assets[x.key]){
     sheet.querySelector('.pa-launch')?.remove()
     const launch=document.createElement('div');launch.className='pa-launch'
     launch.innerHTML=`<img src="${assets[x.key]}" alt=""><span>${esc(x.name)}<b>${esc(x.title)}</b></span>`
     sheet.prepend(launch)
    }
   }
   return
  }
  update()
 })
 let touch
 listen($('.pa-picture'),'touchstart',e=>{touch=e.touches[0]},{})
 listen($('.pa-picture'),'touchend',e=>{if(model||!touch||rows.length<2)return;const t=e.changedTouches[0],dx=t.clientX-touch.clientX;if(Math.abs(dx)>45&&Math.abs(dx)>1.2*Math.abs(t.clientY-touch.clientY))step(dx<0?1:-1)})
 listen(root,'keydown',e=>{if(!e.target.matches('button')||!['ArrowLeft','ArrowRight'].includes(e.key)||rows.length<2)return;e.preventDefault();step(e.key==='ArrowLeft'?-1:1);if(e.target.dataset.pa.startsWith('pick'))$('[data-pa=pick'+s.id+']')?.focus()})
 update()
 window.publicAirStop=()=>{document.querySelector('#modal .pa-launch')?.remove();signal.abort();kill();stop();root.replaceChildren();delete window.publicAirStop}
 return update
}
window.publicAirMount=mount
})();

;(function(){
 const host=document.getElementById('v-public')
 if(!host||!window.publicAirMount)return
 let refresh
 function start(){
  if(host.hidden){
   window.publicAirStop?.()
   host.querySelector('#publicAir')?.remove()
   refresh=null;return
  }
  if(refresh)return refresh()
  const root=document.createElement('section')
  root.id='publicAir'
  host.prepend(root)
  try{
   refresh=window.publicAirMount(root,{
    rows:()=>SERVERS.map((s,id)=>{
     // зимний Dust2 — в декабре и январе, потом обычный
     const key=({Dust2:[11,0].includes(new Date().getMonth())?'dust2':'dust2d',Mirage:'mirage',Inferno:'inferno',Nuke:'nuke',Ancient:'ancient',Anubis:'anubis',Vertigo:'vertigo',Overpass:'overpass',Train:'train'})[s.map]||'other'
     return {id,key,title:s.map==='Dust2'?'Dust II':s.map,name:srvTitle(s.name),realName:s.name,online:s.on!==false,addr:s.ip,
      players:s.cur,max:s.max,score:s.score||(!s.real?{t:s.t,ct:s.ct}:null),list:s.list||[],saved:PBFAV.has(s.name),ping:s.airPing}
    }),layout:pbV,face:srvAv,
    layoutSet:v=>{pbV=v;try{localStorage.setItem('pbView',v)}catch{}},
    fav:s=>{const n=s.realName;PBFAV.has(n)?PBFAV.delete(n):PBFAV.add(n);try{localStorage.setItem('pbFav',JSON.stringify([...PBFAV]))}catch{}},
    play:s=>{if(SERVERS[s.id]?.ip===s.addr)connect(s.id)},
    view:s=>openServer(s.id),
    copy:async s=>{const line='connect '+s.addr;try{await navigator.clipboard.writeText(line);toast('Команда скопирована')}catch{window.prompt('Скопируй команду для консоли CS2',line)}},
    commands:()=>document.getElementById('cmdsBtn').click(),noGL:()=>toast('Для вращения модели нужен WebGL')
   })
  }catch(e){root.remove();console.error(e)}
 }
 new MutationObserver(start).observe(host,{attributes:true,attributeFilter:['hidden']})
 window.addEventListener('tasher:public-refresh',()=>{if(!host.hidden)refresh?.()})
 start()
})();
