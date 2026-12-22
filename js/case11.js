window.TasherSharp=new Set(["034f0f5582eb5c2d","08ce96beee782d3e","09d640de53b6fa1e","0d01113c9b856a9c","1274798a4c064e62","127c82ed6c144561","1595845f7b054a9b","19d7a7a6a24f6262","1c65718ed7780b0a","207d09df1802e3bf","20b86d594420d5a9","250cdf370618d833","26c2f87a0c995432","278b88c144718df5","28a05b44a1992060","29794fc254e7d28e","2b76c3a0c5f060a8","34a6a7de67880d22","34f802b815596868","36ed8060df8b2fe0","3f88e03c226d1c40","44953e241b59c5dc","499a8680fcd847ec","4a55e0569a026f22","4c359c0d7dbd43e5","4d71523e2459e97a","50cc27366510afc2","534d48499cebf51d","54b2e8f4c5049190","5d69af561901da9a","5eee8673a5c50d77","5f655a6d9d14e3c9","5f98d351dbe6d9f5","6128a42bd297e25f","63f892eb063ac72b","679f5a279761566f","6820ca949c805bb8","68dc1805700561d5","6c80a005f20223dd","6f2de575269770f1","6fdd24c210b6afba","7298f7bdd71dbd45","74233f6c939cfa38","762ed27374bdccbb","7643f2aa5695f696","7dc22b99f45384c1","7ddf9ac73a7b5987","80c8329cb806ed1c","811a584c9b966dc4","84385a79da094c35","848480f29f5519be","859911da0f2f3fe2","889a6c79faf1b031","88c2669e379bbc4e","88da26e34f1705f3","88fafe16cd99ef0a","8b56e164ca71e5bc","8c0f992134a4b769","8ef92f3a75005a2e","943a72acc9a1bb80","963e76a1da4b606d","9740d645fa7a3cc1","9a07fb6f0cad745f","9b33fbb27b4ead1e","9bbb25c81ba9053c","9cff4739374e390d","a2b51543de2e6f8b","a73acb354495e8c9","aaaf9595f02a4071","af42a55a9a8848ba","b1e47f77f3ee13fb","b88ac4b98728a3c9","b8c7eca7acee56cb","ba0913d37b29d673","ba6da218ecbe6c8c","bc7ca21a23ce74f2","bd52cc4cb80b41cc","c104af799ac3054d","c68dd1556d64491d","c7ffb7d465a57d28","c9b51641425f118d","c9d1f69706a29c1f","cab025c131a11025","cb0e1400303333f4","cbb08e89e1cedc89","d60cba6e2cbb4bae","dae09dd05a992f18","e27f4b979a8b1e83","e4989fc112aebc8d","ea65f1d27f4f2eb6","ecb10fb93cf1cc1d","edea8fcc53769aac","f49898f4baeb1190","f4bea6d577a8db61","f64f07fed5570aea","f720ec9832daca18","f7eeb4ea633b2a16","fd83eb4672c27b32","fe6e7ff6effcd48a"]);
// Presentation module only. Never requests an opening or selects a reward.
(() => {
"use strict";
const assets=window.__TASHER_CASE3D_LOCAL__||null;
const folder=new URL('../img/case11/',document.currentScript?.src||new URL('js/case3d.js',document.baseURI)).href;
const url=k=>assets?.[k]||folder+k+'.webp';
const images=new Map(), views=new WeakMap();
const mobile=()=>matchMedia('(max-width:680px)').matches;
const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const limit=x=>Math.max(0,Math.min(1,x)), smooth=x=>(x=limit(x),x*x*(3-2*x));
function get(k){
 let p=images.get(k)
 if(p)return p
 const img=new Image();
 p=new Promise((res,rej)=>{
   img.onload=()=>{if(!img.naturalWidth)return rej(Error('Empty render'));res(img)};
   img.onerror=()=>rej(Error('Missing render'));
   img.src=url(k)
 });
 images.set(k,p);
 p.catch(()=>images.delete(k));
 if(k.endsWith('-open'))for(let name of [...images.keys()])if(name.endsWith('-open')&&name!==k)images.delete(name)
 return p
}
const profiles={
  supply:['daily','cblackandwhite','cgreen','cyellow'],
  ember:['fire','cred','xblaze','xhowl','xserpent','ctigertooth','ccrimsonweb'],
  vault:['xcoin','xknight','clore','desert','xlore'],
  edge:['knife','xknife','cvanilla','cdamascussteel','ccasehardened','cfade'],
  spectre:['cagents','sniper','gloves','cblue'],
  rank:['cpremium1','cpremium2','cpremium3','cpremium4','cpremium5'],
  jewel:['cruby','xruby','cemerald','csapphire','cblackpearl'],
  core:['tasher','pistol'],
  prism:['cultraviolet','forb','cdoppler','secret','xlotus'],
  royal:['king','croyal','cluxurygloves']
}
const palette={
 daily:['#b8f255',0,1.14],tasher:['#b5e853',0,1.07],pistol:['#b9cce8',129,.22,1.07],
 cgreen:['#35dd91',64,1.29],cblackandwhite:['#eff3f2',0,0,1.09],cyellow:['#ffd84c',-28,1.35],
 fire:['#ff682d',2,1.12],cred:['#ff434b',-18,1.28],xblaze:['#ff922f',19,1.43],xhowl:['#ff482a',-7,1.55,.92],
 xserpent:['#5dd96b',93,1.23],ctigertooth:['#ffac32',24,1.54,1.13],ccrimsonweb:['#ff3247',-29,1.26,.84],
 xcoin:['#ffbd46',0,1.22],xknight:['#e6d6a4',0,.43,.88],clore:['#ebb14b',4,1.36,1.11],
 desert:['#e9b978',-7,.79,1.18],xlore:['#df9038',-12,1.38],
 knife:['#ffc149',0,1.17],xknife:['#cbd4dd',0,.06,1.05],cvanilla:['#ced1d1',0,.24,1.12],cdamascussteel:['#99b9da',155,.45],
 ccasehardened:['#588dff',189,1.48],cfade:['#ff68b1',-76,1.24],
 cagents:['#39daff',0,1.16],sniper:['#7dcfff',20,.74,1.06],gloves:['#44e4a9',-32,1.09],cblue:['#598eff',51,1.29],
 cpremium1:['#d1d7df',7,.06,1.23],cpremium2:['#f5ad67',-14,1.06,.96],cpremium3:['#fac450',0,1.04],
 cpremium4:['#ca82ff',-110,1.09,1.07],cpremium5:['#ffcb45',10,1.32,1.15],
 cruby:['#ff3358',0,1.23],xruby:['#ff5573',-11,1.32,.87],cemerald:['#2ce289',139,1.20],
 csapphire:['#548dff',228,1.27],cblackpearl:['#ad94ff',270,.58,.79],
 cultraviolet:['#b77cff',9,1.1],forb:['#c195ff',18,.88,1.19],cdoppler:['#8175ff',-10,1.38],secret:['#ff82cd',53,1.21],xlotus:['#51e4a3',-105,1.2],
 king:['#ffda40',15,1.31],croyal:['#ffbd42',0,1.07],cluxurygloves:['#ffc761',4,.83,1.11]
}
const byKey=new Map(Object.entries(profiles).flatMap(([m,keys])=>keys.map(k=>[k,m])))
function theme(c){
 const model=byKey.get(c.k)||'core'
 const [tint,h,s,b=1]=palette[c.k]||['#b5e853',0,1]
 return {model,tint,filter:`hue-rotate(${h}deg) saturate(${s}) brightness(${b})`}
}


const node=(c,host,tag='div')=>{let n=document.createElement(tag);n.className=c;host.append(n);return n}
const reduced=()=>still()||navigator.connection?.saveData
let active
function burst(parent,n){
 const field=node('tc-flecks',parent)
 for(let i=0;i<n;i++){
  const a=(i*.618034%1-.5)*2.68,r=28+((i*19)%72),p=node('',field,'i')
  p.style.cssText=`--dx:${Math.sin(a)*r}cqw;--dy:${-Math.cos(a)*r}cqw;--a:${a}rad;--d:${i*117%260}ms;--life:${580+i*157%730}ms`
 }
}
function set(root,k,v){root.style.setProperty('--tc-'+k,v)}
function bind(root,c,state,fast){
 if(!root||!c)return
 const t=theme(c),idle=state==='idle',spin=state==='spin',res=state==='res'
 const prev=active
 active?.stop()
 const reuse=prev?.root===root&&prev.k===c.k
 if(!reuse)prev?.model?.dispose()
 const self={root,k:c.k,model:reuse?prev.model:null,cv:reuse?prev.cv:null}
 active=self
 let timer,raf,retired=false,scene,angle=0,aim=0
 const clean=new AbortController()
 const own=()=>!retired&&self===active&&root.isConnected&&!root.closest('[hidden]')
 const monitor=new MutationObserver(()=>{
   if(!own()){
    self.stop()
    if(active===self){self.model?.dispose();active=null}
   }
 })
 self.stop=()=>{retired=true;cancelAnimationFrame(raf);clearTimeout(timer);clean.abort();monitor.disconnect()}
 const view=root.closest('#v-case')
 if(view)monitor.observe(view,{attributes:true,attributeFilter:['hidden'],childList:true,subtree:true})
 root.querySelectorAll(':scope>.tc-air,:scope>.tc-atmos').forEach(e=>e.remove())
 root.classList.remove('tc3-idle','tc3-spin','tc3-result','tc-single','tc-many','tc-now','tc-lit')
 root.style.removeProperty('--tc-height')
 if(!idle&&!spin&&!res)return
 const single=spin?root.querySelectorAll('.st-row,.track').length===1:!!root.querySelector('.czr-items.n1')
 const value= root.querySelector('.czr')?.style.getPropertyValue('--c')||t.tint
 const isStill=reduced()
 root.classList.add('tc3-'+(res?'result':state))
 if(!idle)root.classList.add(single?'tc-single':'tc-many')
 root.classList.toggle('tc-quick',!!fast)
 set(root,'tint',t.tint);set(root,'rc',value);set(root,'filter',t.filter)
 set(root,'stage','url("'+url('stage')+'")');set(root,'still','url("'+url(t.model)+'")')
 set(root,'mix','0')
 if(!idle&&reuse&&prev.h&&root.clientWidth>660&&prev.w===root.clientWidth)set(root,'height',prev.h+'px')
 const air=node('tc-atmos',root)
 air.setAttribute('aria-hidden','true')
 air.innerHTML='<i></i><i></i>'
 if(idle){
  const host=root.querySelector('.cx-disp')
  if(!host)return
  root.querySelector('.cx-setup h2')?.classList.toggle('tc3-long',c.n.length>13)
  host.replaceChildren()
  if(window.TasherCaseInspect&&typeof HTMLDialogElement!=='undefined'){
   const btn=node('tc3-view',host,'button')
   btn.type='button';btn.setAttribute('aria-haspopup','dialog')
   btn.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 3 7v10l9 5 9-5V7zm0 20V12L3 7m9 5 9-5M8 9l9-4"/></svg>Осмотр 3D'
   btn.onclick=()=>window.TasherCaseInspect(c,t)
  }
 }else if(res){
  const pic=root.querySelector('.czr-items.n1 .czr-pic')
  if(pic){
   const tone=['#adbece','#5a8bff','#a56eff','#f060fa','#ff5757','#ffbd44','#b0c3d9','#4b69ff','#8847ff','#d32ce6','#eb4b4b','#e4ae39'].indexOf(value.trim().toLowerCase())
   if(tone>=0){
    const grade=node('tc-grade',pic.parentNode,'div')
    grade.textContent=['Ширпотреб','Армейское','Запрещённое','Засекреченное','Тайное','Золото'][tone%6]
    pic.parentNode.querySelector('b')?.after(grade)
   }
   const img=pic.querySelector('img'),id=img?.getAttribute('src')?.match(/img\/sk\/([a-f0-9]{16})\.webp/)?.[1]
   if(id&&window.TasherSharp?.has(id)&&!navigator.connection?.saveData){
    const high=new Image();high.src=url('hi/'+id)
    high.decode().then(()=>{if(own()&&img.isConnected)img.src=high.src}).catch(()=>{})
   }
   const slot=node('tc-reveal',root)
   slot.setAttribute('aria-hidden','true')
   slot.append(pic)
   if(!isStill)burst(slot,52)
  }
  if(!single)return
 }else if(isStill){root.classList.add('tc-now');return}
 self.h=root.getBoundingClientRect().height;self.w=root.clientWidth
 const layer=node('tc-air'+(spin?' tc3-film':''),root)
 layer.setAttribute('aria-hidden','true')
 const rig=node('tc-unit',layer)
 rig.innerHTML='<i class="tc-floor"></i><i class="tc-cast"></i><div class="tc-body"><i></i></div><i class="tc-beam"></i><i class="tc-flare"></i>'
 const body=rig.querySelector('.tc-body')
 
 let atlas=false,playing=false,armed=false,last=0,progress=idle?0:1,ready=false
 const start=performance.now(),duration=fast?680:1780
 const fallback=()=>{
  if(!own()||isStill||atlas)return
  const k=t.model+'-open'
  get(k).then(()=>{if(!own()||ready)return;atlas=true;set(rig,'sheet','url("'+url(k)+'")');rig.classList.add('tc-baked');frame(progress)}).catch(()=>{})
 }
 function frame(p){
  const n=Math.min(35,Math.round(p*35));set(rig,'x',(n%6)*20+'%');set(rig,'y',Math.floor(n/6)*20+'%')
 }
 function position(p,now){
  // Same hinge curves as the Blender scene. The server's reel keeps its own clock.
  const lift=spin?smooth((p-.025)/.81):idle?0:1
  const drift=spin?smooth(p/.48):idle?0:1
  const settle=spin?smooth((p-.57)/.43):idle?0:1
  const shine=spin?smooth((p-.26)/.24):idle?0:1
  const flash=spin?Math.pow(Math.max(0,1-Math.abs(p-.575)/.18),2):0
  if(spin){
    set(rig,'drift',drift);set(rig,'settle',settle)
    set(root,'mix',drift);set(rig,'pulse',flash)
    if(!armed&&p>=.4){armed=true;burst(rig,46);root.classList.add('tc-lit')}
    if(!single)layer.style.opacity=1-smooth((p-.61)/.38)
  }
  set(rig,'glow',shine)
  progress=lift
  if(atlas)frame(lift)
  if(!ready)return
  try{
    self.model.draw(lift,{yaw:.375*(1-drift)+angle+.085*Math.sin(drift*3.14159),pitch:.364-.135*drift+.088*Math.sin(drift*3.14159),gain:1.05+flash*2.3,time:(now-start)/1000})
  }catch{ready=false;rig.classList.remove('tc-rendered');fallback()}
 }
 function tick(now){
   playing=false
   if(!own())return
   let p=spin?limit((now-start)/duration):res?1:0
   if(idle)angle+=(aim-angle)*.18
   if(!spin||now-last>=15||p===1){position(p,now);last=now}
   if(spin&&p===1){
     if(!single)layer.remove()
     layer.classList.add('tc-ended')
   }
   if(spin&&p<1||idle&&Math.abs(aim-angle)>.001)queue()
 }
 function queue(){if(!playing){playing=true;raf=requestAnimationFrame(tick)}}
 function mount(buf){
   if(!own()||!layer.isConnected)return
   const cv=self.cv||node('',body,'canvas')
   self.cv=cv;body.append(cv)
   try{
     if(!self.model)self.model=window.TasherCinema.studio(cv,buf,t,true)
     ready=true
     cv.onpointermove=cv.onpointerdown=cv.onkeydown=null
     position(spin?limit((performance.now()-start)/duration):res?1:0,performance.now())
     if(ready)rig.classList.add('tc-rendered')
     cv.onwebglcontextlost=()=>{if(own()){ready=false;self.model=null;self.cv=null;rig.classList.remove('tc-rendered');fallback()}}
   }catch{cv.remove();self.cv=null;fallback()}
 }
 function request(){
  if(!own())return
  if(self.model)mount()
  else if(window.TasherCinema)window.TasherCinema.load(t.model).then(mount).catch(fallback)
  else fallback()
 }
 if(!isStill){
   if(idle){
     const host=root.querySelector('.cx-disp')
     host.addEventListener('pointermove',e=>{
       if(e.pointerType==='touch'||!ready)return
       const r=host.getBoundingClientRect()
       aim=.32*((e.clientX-r.left)/r.width-.5);queue()
     },{signal:clean.signal})
     host.addEventListener('pointerleave',()=>{aim=0;queue()},{signal:clean.signal})
   }
   if(idle&&!self.model)timer=setTimeout(request,190)
   else request()
 }else if(res){
   // Keep a still result without loading an animation atlas.
   layer.remove();root.classList.add('tc-now')
 }
 if(spin){position(0,start);queue()}
 if(res){set(rig,'glow','1');if(!isStill)burst(rig,24)}
}
window.TasherCaseMotion=Object.freeze({bind,theme,url})
})();

