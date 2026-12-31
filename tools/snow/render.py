"""Картинка режима «Снежный бой» для меню: python3 render.py <сэмплы> <размер> <файл.png>. Нужен bpy; потом контраст 1.18, цвет 1.15 и размер 400x400 (Pillow)."""
import bpy, math, random, sys
from mathutils import Vector, noise
random.seed(7)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
def lin(h):
    v=[int(h[i:i+2],16)/255 for i in (1,3,5)]; return [x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in v]+[1]
def snow(col="#eef6ff",emit=0):
    m=bpy.data.materials.new("s"); m.use_nodes=True; nt=m.node_tree; I=nt.nodes["Principled BSDF"].inputs
    I["Base Color"].default_value=lin(col); I["Roughness"].default_value=.75; I["Subsurface Weight"].default_value=.35; I["Subsurface Radius"].default_value=(.3,.5,.9); I["Subsurface Scale"].default_value=.12
    if emit: I["Emission Color"].default_value=lin(col); I["Emission Strength"].default_value=emit
    n=nt.nodes.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value=14; n.inputs["Detail"].default_value=8
    b=nt.nodes.new("ShaderNodeBump"); b.inputs["Strength"].default_value=.8; b.inputs["Distance"].default_value=.035
    nt.links.new(n.outputs["Fac"],b.inputs["Height"]); nt.links.new(b.outputs["Normal"],I["Normal"]); return m
def lump(loc,r,m,sub=5,amp=.12,f=1.6,sc3=(1,1,1),rot=None):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub,radius=1,location=loc); o=bpy.context.object; off=Vector([random.uniform(-50,50) for _ in range(3)])
    for v in o.data.vertices:
        p=v.co.normalized(); k=1+amp*noise.fractal(p*f+off,1.,2.,5)+amp*.35*noise.noise(p*6+off); v.co=p*r*k
    o.scale=sc3
    if rot: o.rotation_euler=rot
    for p in o.data.polygons: p.use_smooth=True
    o.data.materials.append(m); return o
M=snow(); M2=snow("#dcecff",.15)
lump((.25,0,-.2),1.0,M,6,.055,1.5)
# комья, отлетающие назад по ходу полёта (летит на зрителя вправо-вниз)
D=Vector((-.72,.45,.55)).normalized()
def side():
    v=Vector([random.gauss(0,1) for _ in range(3)]); v-=v.dot(D)*D; return v.normalized()
C=Vector((.25,0,-.2))
for i in range(900):
    a=random.uniform(0,2*math.pi); tail=max(0,math.cos(a-2.45)); L=1.0+random.random()**1.6*(1.0+2.6*tail)
    d=Vector((math.cos(a),random.uniform(-.25,.7),math.sin(a))).normalized(); p=C+d*L
    r=random.choice([.008,.01,.014,.018,.024,.034,.05,.075 if tail>.4 else .03])*(1.25-.22*L)
    st=random.uniform(1.6,5) if r<.03 else random.uniform(1,1.5)
    q=d.to_track_quat("Z","Y").to_euler(); lump(p,max(.006,r),M2 if i%2 else M,2 if r>.03 else 1,.3 if r>.02 else .1,2,(1,1,st),q)
for i in range(150): # мелкий снег по кадру
    p=Vector((random.uniform(-3.2,3.2),random.uniform(-2.6,3.5),random.uniform(-3,3)))
    if p.length<1.45: continue
    lump(p,random.uniform(.008,.024),M2,1,.1)
# ледяное сияние за снежком
def glow(loc,size,col,st):
    bpy.ops.mesh.primitive_plane_add(size=size,location=loc,rotation=(math.pi/2,0,0)); o=bpy.context.object
    m=bpy.data.materials.new("g"); m.use_nodes=True; nt=m.node_tree; nt.nodes.clear()
    tc=nt.nodes.new("ShaderNodeTexCoord"); mp=nt.nodes.new("ShaderNodeMapping"); mp.inputs["Location"].default_value=(-1,-1,0); mp.inputs["Scale"].default_value=(2,2,1)
    g=nt.nodes.new("ShaderNodeTexGradient"); g.gradient_type="SPHERICAL"; r=nt.nodes.new("ShaderNodeMath"); r.operation="POWER"; r.inputs[1].default_value=2.2
    e=nt.nodes.new("ShaderNodeEmission"); e.inputs["Color"].default_value=lin(col); mul=nt.nodes.new("ShaderNodeMath"); mul.operation="MULTIPLY"; mul.inputs[1].default_value=st
    tr=nt.nodes.new("ShaderNodeBsdfTransparent"); ad=nt.nodes.new("ShaderNodeAddShader"); out=nt.nodes.new("ShaderNodeOutputMaterial")
    L=nt.links.new; L(tc.outputs["UV"],mp.inputs["Vector"]); L(mp.outputs["Vector"],g.inputs["Vector"]); L(g.outputs["Fac"],r.inputs[0]); L(r.outputs[0],mul.inputs[0]); L(mul.outputs[0],e.inputs["Strength"]); L(e.outputs[0],ad.inputs[0]); L(tr.outputs[0],ad.inputs[1]); L(ad.outputs[0],out.inputs["Surface"]); o.data.materials.append(m)
    o.visible_diffuse=False; o.visible_glossy=False
glow((-.3,4.2,.2),10,"#1f8dff",3.2); glow((0,3.0,0),6,"#7fd6ff",4.5); glow((.15,1.6,-.1),4.4,"#d9f4ff",3.2)
w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True; w.node_tree.nodes["Background"].inputs[0].default_value=lin("#04101f"); w.node_tree.nodes["Background"].inputs[1].default_value=.6
def area(loc,size,col,en):
    d=bpy.data.lights.new("a","AREA"); d.size=size; d.color=lin(col)[:3]; d.energy=en; o=bpy.data.objects.new("a",d); o.location=loc; o.rotation_euler=(-Vector(loc)).to_track_quat("-Z","Y").to_euler(); sc.collection.objects.link(o)
area((3.2,-3.6,3.4),2.2,"#ffffff",1150); area((-3.4,1.8,2.6),2,"#2fa2ff",900); area((2.6,2.6,-2.4),2,"#5fe0ff",420); area((-2.5,-3,-2.5),3,"#6fa8ff",260)
c=bpy.data.cameras.new("c"); co=bpy.data.objects.new("c",c); co.location=(0.25,-7.2,.35); co.rotation_euler=(Vector((-.1,0,.12))-co.location).to_track_quat("-Z","Y").to_euler(); c.lens=62; c.dof.use_dof=True; c.dof.focus_distance=6.2; c.dof.aperture_fstop=.9; sc.collection.objects.link(co); sc.camera=co
sc.render.engine="CYCLES"; sc.cycles.samples=int(sys.argv[1]); sc.cycles.use_denoising=True; sc.render.resolution_x=sc.render.resolution_y=int(sys.argv[2]); sc.view_settings.view_transform="AgX"; sc.view_settings.look="AgX - Punchy"
sc.render.image_settings.file_format="PNG"; sc.render.filepath=sys.argv[3]; bpy.ops.render.render(write_still=True)
