// Pointer effects are decoration only. The site handles every action.
;(()=>{
 const hot=':is(#hmBan,.hv-s,.hx-m[data-hgo])'
 const hover=matchMedia('(any-hover:hover)')
 let active=null,frame=0,point
 const clear=()=>{
   cancelAnimationFrame(frame);frame=0
   if(!active)return
   for(const k of ['--dx','--dy','--flare','--ax','--ay'])active.style.removeProperty(k)
   active=null
 }
 function paint(){
   frame=0
   if(!active?.isConnected)return clear()
   const rect=active.getBoundingClientRect()
   const x=(point[0]-rect.left)/rect.width,y=(point[1]-rect.top)/rect.height
   const set=(key,val,unit)=>active.style.setProperty('--'+key,val.toFixed(2)+unit)
   set('dx',(x-.5)*(active.id==='hmBan'?11:9),'px');set('dy',(y-.5)*6,'px')
   set('ax',(x-.5)*14,'deg');set('ay',(.5-y)*11,'deg');set('flare',x*100,'%')
 }
 document.addEventListener('pointermove',e=>{
   if(document.documentElement.classList.contains('demo-still')||!hover.matches||e.pointerType==='touch')return
   let node=e.target.closest?.('#v-play.th8 '+hot)
   if(node!==active){clear();active=node}
   if(!active)return
   point=[e.clientX,e.clientY]
   if(!frame)frame=requestAnimationFrame(paint)
 },{passive:true})
 document.addEventListener('pointerout',e=>{if(active&&!active.contains(e.relatedTarget))clear()},{passive:true})
 window.addEventListener('blur',clear)
})()
