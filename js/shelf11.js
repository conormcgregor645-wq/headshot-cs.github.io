// Case display. The site's own handlers still own all actions, favorites and prices.
(()=> {
"use strict";
const motion=window.TasherCaseMotion
if(!motion)return
const ico={
 cube:'M12 2 3 7v10l9 5 9-5V7zm0 20V12L3 7m9 5 9-5m-13 2 9-4',
 arrow:'M5 12h14m-6-6 6 6-6 6',
 rotate:'M3 7a10 6 0 0 1 17 3v2m-3-3 3 3 3-3M21 17a10 6 0 0 1-17-3v-2m3 3-3-3-3 3'
}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+ico[k]+'"/></svg>'
const order=['tasher','fire','cagents','knife','cruby','cpremium5','daily','xcoin','cultraviolet','croyal','cblue','gloves','xhowl','cfade','cgreen']
const priority=new Map(order.map((k,i)=>[k,i]))
const ready=new Map()
function pic(k){
 if(!ready.has(k))ready.set(k,new Promise((resolve,reject)=>{
    const im=new Image();im.onload=resolve;im.onerror=reject;im.src=motion.url(k)
 }).catch(e=>{ready.delete(k);throw e}))
 return ready.get(k)
}
function inspect(c,t){
 const btn=document.createElement('button')
 btn.type='button';btn.className='tc7-see';btn.setAttribute('aria-label','Осмотр 3D · '+c.n);btn.setAttribute('aria-haspopup','dialog')
 btn.title='Осмотреть в 3D';btn.innerHTML=icon('cube')+'3D'
 btn.onclick=ev=>{ev.preventDefault();ev.stopPropagation();window.TasherCaseInspect?.(c,t)}
 return btn
}
function paint(el,t){
 el.style.setProperty('--tc-hue',t.tint)
 el.style.setProperty('--tc-coat',t.filter)
 el.style.setProperty('--tc-picture','url("'+motion.url(t.model)+'")')
}
function stage(t,large=false){
 let b=document.createElement("span")
 b.setAttribute('aria-hidden','true');b.className=large?'tc7-big':'tc7-small'
 b.innerHTML='<i class="tc7-shade"></i><i class="tc7-reflect"></i><i class="tc7-chest"></i>'
 return b
}
function draw(db,root=document.getElementById('v-skins')){
 if(!root)return
 const grid=root.querySelector('#csGrid'),banner=root.querySelector('#cxHero')
 if(!grid)return
 root.classList.add('tc7-store')
 root.style.setProperty('--tc-bay','url("'+motion.url('bay')+'")')
 let current=Array.from(grid.querySelectorAll('.cx-card'))
 if(root.querySelector('#cxSort')?.value===''&&current.length){
  const idx=card=>priority.get(db[Number(card.querySelector('[data-cprev]')?.dataset.cprev)]?.k)??100
  const sorted=current.slice().sort((a,b)=>idx(a)-idx(b))
  if(sorted.some((a,i)=>current[i]!==a))grid.append(...sorted)
 }
 const hidden=Boolean(root.querySelector('#cxQ')?.value.trim())||!!root.querySelector('#cxF [data-f]:not([data-f=all])[aria-pressed=true]')
 if(banner){
  const c=db.find(c=>c.k==='daily')
  if(c&&banner.querySelector('.cx-hero-in')){
    const t=motion.theme(c)
    banner.hidden=hidden
    banner.classList.add('tc7-hero');paint(banner,t)
    if(!banner.querySelector('.tc7-big')){
      const bg=document.createElement('div');bg.className='tc7-photo';bg.setAttribute('aria-hidden','true')
      const wrap=document.createElement('div');wrap.className='tc7-floor'
      wrap.append(stage(t,true));banner.append(bg,wrap)
      if(window.TasherCaseInspect)banner.append(inspect(c,t))
    }
    if(!hidden)Promise.all([pic(t.model),pic('bay')]).then(()=>banner.classList.add('tc7-lit')).catch(()=>banner.classList.remove('tc7-lit'))
    const note=root.querySelector('.cx-rules')
    if(note&&banner.nextElementSibling!==note)banner.after(note)
  }
 }
 for(let card of current){
   if(card.classList.contains('tc7-card'))continue
   const open=card.querySelector('.cx-open')
   const c=db[Number(open?.dataset.cprev)]
   if(!c||!open)continue
   const t=motion.theme(c),img=open.querySelector('img.cx-pic')
   const heading=open.querySelector('h3')
   if(!heading)continue
   paint(card,t)
   if(c.n.length>=17)card.classList.add('tc7-long')
   card.setAttribute('data-model',t.model)
   card.classList.add('tc7-card')
   const art=stage(t)
   if(img)img.replaceWith(art);else heading.before(art)
   const symbol=document.createElement('i')
   symbol.className='tc7-enter';symbol.setAttribute('aria-hidden','true');symbol.innerHTML=icon('arrow')
   open.append(symbol)
   if(window.TasherCaseInspect)card.append(inspect(c,t))
   if(matchMedia('(hover:hover)').matches){
     card.addEventListener('pointermove',e=>{
       const r=card.getBoundingClientRect()
       card.style.setProperty('--tc-hit',((e.clientX-r.left)/r.width*100).toFixed(1)+'%')
     })
   }
   if(img)pic(t.model).catch(()=>{
      if(card.isConnected){art.replaceWith(img);img.classList.add('tc7-revert')}
   })
 }
}
window.TasherShelf=Object.freeze({draw})
if(!window.__TASHER_CASE3D_LOCAL__){
  try{
    const section=document.getElementById("v-skins")
    if(section?.querySelector("#csGrid .cx-card")&&typeof CASES!=="undefined")draw(CASES,section)
  }catch(_){}
}
})();
