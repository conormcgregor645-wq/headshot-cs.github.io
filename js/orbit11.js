// Small GLB viewer for these ten exports. Positions are in world space at rest.
// One indexed batch per draw. All three pivot tracks are sampled from Blender.
(() => {
"use strict";
const path=new URL('../img/case11/',document.currentScript?.src||new URL('js/orbit-case.js',document.baseURI))
const vs=`#version 300 es
precision highp float;
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 col;
layout(location=3) in vec4 prm;
uniform vec3 axis[4];
uniform float angle[4];
uniform vec3 rightV,upV,eye;
uniform vec4 frame;
out vec3 P,N,C,M;
void main(){
 int j=int(prm.w+.5);
 float a=angle[j];
 mat2 r=mat2(cos(a),sin(a),-sin(a),cos(a));
 P=pos;P.yz=r*(pos.yz-axis[j].yz)+axis[j].yz;
 N=normal;N.yz=r*normal.yz;C=col;M=prm.xyz;
 gl_Position=vec4((vec2(dot(P,rightV),dot(P,upV))-frame.xy)*frame.zw,-dot(P,eye)*.082,1.);
}`
const fs=`#version 300 es
precision highp float;
in vec3 P,N,C,M;
uniform vec3 eye,tint;
uniform float opening;
out vec4 color;
vec3 light(vec3 n, vec3 l,vec3 albedo,vec3 power){
 l=normalize(l);
 float ndl=max(dot(n,l),0.);
 float spec=pow(max(0.,dot(n,normalize(eye+l))),mix(188.,14.,M.y));
 return power*(albedo*ndl*(1.-M.x*.53)+spec*mix(vec3(.095),albedo,M.x)*1.48);
}
vec3 curve(vec3 c){return clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);}
void main(){
 vec3 n=normalize(N);
 vec3 sky=reflect(-eye,n);
 float f=pow(1.-clamp(dot(n,eye),0.,1.),4.);
 float s=sin(dot(floor(P*180.),vec3(2.03,37.52,83.27)));
 float grain=fract(sin(dot(floor(P*121.),vec3(71.67,12.533,1.25)))*177.7);
 vec3 albedo=C*(.953+.06*s+.095*grain);
 float satin=.12*grain+.88;
 float panel=clamp(max(C.b,C.r)*4.5,0.,1.);
 vec3 v=albedo*(.32+.18*n.y);
 v+=light(n,vec3(-4,7,4),albedo,vec3(1.6,1.52,1.33));
 v+=light(n,vec3(6,3,4),albedo,vec3(.63,.72,.96));
 v+=light(n,vec3(0,5,-4),albedo,vec3(1.9,1.91,2.));
 v+=light(n,vec3(-6,1,-3),albedo,tint*1.3);
 float strip=(1.-smoothstep(.085,.36,abs(sky.y-.48)))*.8+(1.-smoothstep(.05,.12,abs(sky.x-.57)))*.68;
 v+=strip*mix(vec3(.02),albedo,M.x)*(1.24-M.y);
 v*=mix(.39,.78,panel)*(.57+.43*smoothstep(.12,1.98,P.y));
 vec3 bounce=sky+P*.16;
 float stripA=exp(-abs(bounce.x+.44*bounce.z+.86)*8.);
 float stripB=exp(-abs(bounce.x+.42*bounce.z-.22)*23.);
 float side=exp(-abs(bounce.z-.96+bounce.x*.27)*22.);
 float clearcoat=(.18+.82*M.x)*(.93-.64*M.y)*satin;
 v+=clearcoat*((stripA*.52+stripB*.26)*vec3(.86,.96,1.)+tint*(side*.21+stripB*.14));
 v+=f*(.19+sky.y*.095)*(vec3(.98,.99,1.)+tint*.85);
 v+=pow(1.-abs(dot(n,normalize(vec3(-.86,.3,.27)))),18.)*tint*.07;
 v+=tint*(.008+.068*smoothstep(1.8,3.4,P.y))*max(-n.x,0.);
 vec3 L=vec3(0.,1.97,0.)-P;
 v+=light(n,L,albedo,tint*opening*6.4/(1.+dot(L,L)));
 v+=C*M.z*vec3(.47,.8,.72);
 color=vec4(pow(curve(v*.84),vec3(1./2.2)),1.);
}`
// A stack of light slices inside the case, clipped by depth against the moving lid and locks.
function volume(gl){
 const pr=gl.createProgram()
 for(const [kind,source] of [[gl.VERTEX_SHADER,`#version 300 es
 precision highp float;
 uniform vec3 rightV,upV,eye;uniform vec4 frame;
 out vec3 world;
 void main(){
  float z=(float(gl_InstanceID)+.5)/14.-.5;
  vec3 q=vec3((gl_VertexID%2==0?-3.7:3.7),(gl_VertexID<2?1.73:8.9),z*3.4);
  world=q;
  gl_Position=vec4((vec2(dot(q,rightV),dot(q,upV))-frame.xy)*frame.zw,-dot(q,eye)*.082,1.);
 }`],[gl.FRAGMENT_SHADER,`#version 300 es
 precision highp float;
 uniform vec3 lightRGB;
 uniform float time,gain;
 in vec3 world;
 out vec4 frag;
 void main(){
   float h=max(0.,world.y-1.86);
   vec2 d=world.xz/vec2(2.72+.23*h,1.5+.15*h);
   float edge=pow(abs(d.x),4.)+pow(abs(d.y),4.);
   float cone=1.-smoothstep(.06,1.,edge);
   float beam=world.x/(.88+.31*h)+.1*world.z;
   float shafts=.12+.6*pow(.5+.5*sin(14.*beam+time*1.8),4.)+.68*pow(.5+.5*cos(32.*beam-time*1.4),10.);
   float mist=(.55+.35*sin(3.7*world.x+.7*world.z+time+1.7*h));
   vec3 aura=mix(lightRGB,vec3(1.),.6*exp(-h*4.));
   float density=cone*(exp(-h*2.2)*.23+exp(-h*.62)*(.032*mist+.095*shafts))*(1.-smoothstep(3.6,6.5,h));
   float a=clamp(density*gain,0.,.75);
   frag=vec4(aura*a,a);
 }`]]){
  const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s)
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
  gl.attachShader(pr,s);gl.deleteShader(s)
 }
 gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr))
 const loc=k=>gl.getUniformLocation(pr,k)
 const vao=gl.createVertexArray()
 return {draw(cam,frame,rgb,gain,time){
  gl.useProgram(pr);gl.bindVertexArray(vao)
  gl.uniform3fv(loc('rightV'),cam[0]);gl.uniform3fv(loc('upV'),cam[1]);gl.uniform3fv(loc('eye'),cam[2]);gl.uniform4fv(loc('frame'),frame)
  gl.uniform3fv(loc('lightRGB'),rgb);gl.uniform1f(loc('gain'),gain);gl.uniform1f(loc('time'),time)
  gl.enable(gl.BLEND);gl.depthMask(false);gl.blendFuncSeparate(gl.ONE,gl.ONE,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,14)
  gl.bindVertexArray(null);gl.disable(gl.BLEND);gl.depthMask(true)
 },dispose(){gl.deleteVertexArray(vao);gl.deleteProgram(pr)}}
}


function studio(canvas,buf,t,stage=false){
 const gl=canvas.getContext("webgl2",{alpha:true,antialias:true,powerPreference:"low-power",preserveDrawingBuffer:true})
 if(!gl)throw Error('WebGL2')
 const program=gl.createProgram()
 for(let [kind,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
  const shader=gl.createShader(kind);gl.shaderSource(shader,src);gl.compileShader(shader)
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
  gl.attachShader(program,shader);gl.deleteShader(shader)
 }
 gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
 gl.useProgram(program);gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0)
 const view=new DataView(buf),len=view.getUint32(12,true),base=28+len
 if(view.getUint32(0,true)!==0x46546C67)throw Error("GLB")
 const j=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,20,len)))
 const read=i=>{
   const a=j.accessors[i],v=j.bufferViews[a.bufferView],T={5126:Float32Array,5121:Uint8Array,5123:Uint16Array,5125:Uint32Array}[a.componentType]
   if(v.byteStride)throw Error("Interleaved GLB")
   return new T(buf,base+(v.byteOffset||0)+(a.byteOffset||0),a.count*({VEC3:3,VEC4:4,SCALAR:1}[a.type]))
 }
 const axis=[0,0,0],tracks=[],nodes=new Map(),clip=j.animations[0]
 for(let channel of clip.channels){
   const pivot=j.nodes[channel.target.node],q=read(clip.samplers[channel.sampler].output)
   axis.push(...pivot.translation);tracks.push(q)
   for(let i of pivot.children)nodes.set(i,tracks.length)
 }
 const parts=j.nodes.flatMap((o,i)=>o.mesh==null?[]:j.meshes[o.mesh].primitives.map(p=>[p,nodes.get(i)||0]))
 const count=parts.reduce((s,[p])=>s+j.accessors[p.attributes.POSITION].count,0)
 const geo=new Float32Array(count*13),idx=new Uint32Array(parts.reduce((s,[p])=>s+j.accessors[p.indices].count,0))
 let ptr=0,at=0,offset=0
 for(const [p,part] of parts){
   const pos=read(p.attributes.POSITION),nm=read(p.attributes.NORMAL),ii=read(p.indices)
   const m=j.materials[p.material],mr=m.pbrMetallicRoughness,albedo=mr.baseColorFactor||[1,1,1]
   const strength=m.extensions?.KHR_materials_emissive_strength?.emissiveStrength||(m.emissiveFactor?1:0)
   for(let i=0;i<pos.length;i+=3){
     geo[ptr++]=pos[i];geo[ptr++]=pos[i+1];geo[ptr++]=pos[i+2]
     geo[ptr++]=nm[i];geo[ptr++]=nm[i+1];geo[ptr++]=nm[i+2]
     geo[ptr++]=albedo[0];geo[ptr++]=albedo[1];geo[ptr++]=albedo[2]
     geo[ptr++]=mr.metallicFactor??1;geo[ptr++]=mr.roughnessFactor??1;geo[ptr++]=strength;geo[ptr++]=part
   }
   for(let i of ii)idx[at++]=offset+i
   offset+=pos.length/3
 }
 const vbo=gl.createBuffer(),ibo=gl.createBuffer()
 gl.bindBuffer(gl.ARRAY_BUFFER,vbo);gl.bufferData(gl.ARRAY_BUFFER,geo,gl.STATIC_DRAW)
 gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ibo);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,idx,gl.STATIC_DRAW)
 for(let i=0;i<4;i++){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,i===3?4:3,gl.FLOAT,false,52,i*12)}
 const loc=s=>gl.getUniformLocation(program,s)
 gl.uniform3fv(loc("axis[0]"),axis)
 const rgb={core:[.49,1.,.02],prism:[.38,.11,1.],royal:[1.,.49,.05],supply:[.54,1.,.04],spectre:[.04,.66,1.],edge:[1.,.55,.16],rank:[1.,.59,.22],jewel:[1.,.02,.17],ember:[1.,.125,.03],vault:[1.,.5,.12]}[t.model]
 gl.uniform3fv(loc("tint"),rgb)
 const beam=stage?volume(gl):null
 let cue={}
 let pitch=.34,yaw=.42,g=0,drag
 function draw(progress=g,shot=cue){
   cue=shot;gl.useProgram(program)
   if(stage){pitch=cue.pitch??.34;yaw=cue.yaw??.4}
   g=progress
   const d=Math.min(1.65,devicePixelRatio||1),w=stage?Math.min(900,Math.ceil(canvas.clientWidth*d)):Math.ceil(canvas.clientWidth*d),h=stage?w:Math.ceil(canvas.clientHeight*d)
   if(!w||!h)return
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
   let x=Math.sin(yaw),z=Math.cos(yaw),s=Math.sin(pitch),c=Math.cos(pitch)
   gl.uniform3fv(loc("eye"),[x*c,s,z*c]);gl.uniform3fv(loc("upV"),[-x*s,c,-z*s]);gl.uniform3fv(loc("rightV"),[z,0,-x])
   const angles=tracks.map(q=>{
     const t=g*(q.length/4-1),i=Math.floor(t),f=t-i
     const a=k=>2*Math.atan2(q[4*k],q[4*k+3])
     return a(i)+(f?a(i+1)-a(i):0)*f
   })
   const lift=Math.min(1,Math.abs(angles[0])*.72)
   gl.uniform1fv(loc('angle[0]'),[0,...angles])
   gl.uniform1f(loc("opening"),lift)
   const span=Math.max(7.82+lift*1.25,(5.52+lift*2.85+Math.sin(pitch)*1.03)*w/h)
   const frame=stage?[0,2.76,.25,.25]:[-x*(-.57*lift),c*(1.56+1.03*lift)+.6*s*z*lift,2/span,2*w/h/span]
   gl.uniform4fv(loc('frame'),frame)
   gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_INT,0)
   if(stage&&lift>.03)beam.draw([[z,0,-x],[-x*s,c,-z*s],[x*c,s,z*c]],frame,rgb,lift*(shot.gain??1),shot.time||0)
 }
 function move(dx,dy){yaw-=dx;pitch=Math.min(1.09,Math.max(.10,pitch+dy));draw()}
 canvas.onpointerdown=e=>{if(e.isPrimary){drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId)}}
 canvas.onpointermove=e=>{if(!e.isPrimary||!drag)return;move((e.clientX-drag[0])*.011,(e.clientY-drag[1])*.008);drag=[e.clientX,e.clientY]}
 canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=()=>{drag=null}
 canvas.onkeydown=e=>{let m={ArrowLeft:[-.18,0],ArrowRight:[.18,0],ArrowUp:[0,.12],ArrowDown:[0,-.12]}[e.key];if(m){e.preventDefault();move(...m)}}
 const ro=new ResizeObserver(()=>draw());ro.observe(canvas)
 draw()
 return {draw,dispose(){
   ro.disconnect();beam?.dispose();gl.deleteBuffer(vbo);gl.deleteBuffer(ibo);gl.deleteProgram(program)
   gl.getExtension('WEBGL_lose_context')?.loseContext()
 }}
}
async function binary(model,signal){
 const local=window.__TASHER_GLB__?.[model]
 if(local){
   const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(local):Uint8Array.from(atob(local),c=>c.charCodeAt(0))
   return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
 }
 const r=await fetch(new URL(model+".glb",path),{signal})
 if(!r.ok)throw Error('Asset')
 return r.arrayBuffer()
}
let last='',pending=null
function load(model){
 if(last!==model||!pending){
  last=model;pending=binary(model).catch(error=>{if(last===model)pending=null;throw error})
 }
 return pending
}
window.TasherCinema={load,studio}
window.TasherCaseInspect=async function(c,t){
 const dlg=document.createElement('dialog')
 dlg.className="tc3-inspect"
 dlg.setAttribute('aria-label','Осмотр кейса')
 dlg.style.setProperty('--tc-tint',t.tint)
 dlg.innerHTML=`<div class="tc3-panel"><div class="tc3-caption"><b></b><button type="button" aria-label="Закрыть">×</button></div><div class="tc3-space"><canvas aria-label="Вращать кейс мышью или стрелками" tabindex="0"></canvas></div><div class="tc3-text">Загрузка модели…</div><div class="tc3-controls"><button type="button" disabled>Поднять крышку</button><input type="range" min="0" max="100" value="0" aria-label="Положение крышки" disabled></div></div>`
 document.body.append(dlg)
 const el=s=>dlg.querySelector(s),canvas=el("canvas"),btn=el(".tc3-controls button"),bar=el("input"),hint=el(".tc3-text"),space=el('.tc3-space')
 el("b").textContent=c.n;canvas.style.filter=t.filter
 const ctrl=new AbortController()
 let viewer,frame,progress=0
 function scrub(p){
   progress=p;bar.value=Math.round(p*100);viewer.draw(p);btn.textContent=p>.5?'Закрыть крышку':'Поднять крышку'
 }
 el(".tc3-caption button").onclick=()=>dlg.close()
 dlg.onclose=()=>{ctrl.abort();cancelAnimationFrame(frame);viewer?.dispose();dlg.remove()}
 dlg.onclick=e=>{if(e.target===dlg)dlg.close()}
 dlg.showModal()
 try{
   const buf=await load(t.model)
   if(!dlg.open)return
   viewer=studio(canvas,buf,t)
   hint.textContent='Вращай модель мышью, пальцем или стрелками'
 }catch(e){
   if(!dlg.open)return
   const url=window.TasherCaseMotion.url(t.model+"-open")
   const sprite=document.createElement('div')
   sprite.className='tc3-fallback';sprite.style.backgroundImage='url("'+url+'")';sprite.style.filter=t.filter
   canvas.replaceWith(sprite)
   const pic=new Image();pic.src=url
   try{await pic.decode()}catch{hint.textContent='Не удалось загрузить модель';return}
   viewer={draw:p=>{const f=Math.round(p*35);sprite.style.backgroundPosition=(f%6*20)+'% '+(Math.floor(f/6)*20)+'%'},dispose(){}}
   hint.textContent='Покадровый осмотр. Меняй положение крышки ползунком'
 }
 btn.disabled=bar.disabled=false
 bar.oninput=()=>{cancelAnimationFrame(frame);scrub(Number(bar.value)/100)}
 btn.onclick=()=>{
   cancelAnimationFrame(frame)
   const start=performance.now(),from=progress,to=from>.5?0:1
   if(matchMedia('(prefers-reduced-motion:reduce)').matches)return scrub(to)
   function play(now){
     const p=Math.max(0,Math.min(1,(now-start)/(1170*Math.abs(to-from))))
     scrub(from+(to-from)*p)
     if(p<1&&dlg.open)frame=requestAnimationFrame(play)
   }
   frame=requestAnimationFrame(play)
 }
}
})();
