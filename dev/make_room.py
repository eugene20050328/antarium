"""開發用：產生房間圖 img/room.jpg（全部是自己用程式建的模型，沒有使用外部素材）
用法：pip install bpy 之後執行 python3 dev/make_room.py 64 2112 960 room.png，再轉成品質 88 的 JPG。
鏡頭與桌子的數字改動時，js/config.js 的 ROOM 也要一起改，桌上的巢才會貼在桌面上。
"""
import bpy, math, random, sys
from mathutils import Vector
random.seed(4)
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene
def lin(h):
    h=h.lstrip('#'); c=[int(h[i:i+2],16)/255 for i in (0,2,4)]
    return tuple((x/12.92 if x<=0.04045 else ((x+0.055)/1.055)**2.4) for x in c)+(1,)
def mat(name,col,rough=0.6,**k):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=lin(col); b.inputs['Roughness'].default_value=rough
    for a,v in k.items(): b.inputs[a.replace('_',' ')].default_value=v
    return m
def wood(name,c1,c2,scale=(1,9,9),rough=0.5):
    m=mat(name,c1,rough); nt=m.node_tree; b=nt.nodes['Principled BSDF']
    tc=nt.nodes.new('ShaderNodeTexCoord'); mp=nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=scale
    n=nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value=3.2; n.inputs['Detail'].default_value=6; n.inputs['Distortion'].default_value=0.6
    r=nt.nodes.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position=0.32; r.color_ramp.elements[1].position=0.72
    r.color_ramp.elements[0].color=lin(c1); r.color_ramp.elements[1].color=lin(c2)
    L=nt.links.new; L(tc.outputs['Object'],mp.inputs[0]); L(mp.outputs[0],n.inputs['Vector']); L(n.outputs[0],r.inputs[0]); L(r.outputs[0],b.inputs['Base Color'])
    return m
def pic(name,file,rough=0.35):
    m=mat(name,'#ffffff',rough); nt=m.node_tree; t=nt.nodes.new('ShaderNodeTexImage'); t.image=bpy.data.images.load(file); nt.links.new(t.outputs[0],nt.nodes['Principled BSDF'].inputs['Base Color']); return m
def box(x0,y0,z0,x1,y1,z1,m,bev=0.0,seg=3):
    bpy.ops.mesh.primitive_cube_add(size=1,location=((x0+x1)/2,(y0+y1)/2,(z0+z1)/2)); o=bpy.context.object
    o.scale=(x1-x0,y1-y0,z1-z0); bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bev:
        q=o.modifiers.new('b','BEVEL'); q.width=bev; q.segments=seg
        for f in o.data.polygons: f.use_smooth=True
        w=o.modifiers.new('w','WEIGHTED_NORMAL')
    o.data.materials.append(m); return o
def cyl(x,y,z0,z1,r,m,r2=None,v=48):
    bpy.ops.mesh.primitive_cone_add(vertices=v,radius1=r,radius2=r if r2 is None else r2,depth=z1-z0,location=(x,y,(z0+z1)/2)); o=bpy.context.object
    for f in o.data.polygons: f.use_smooth=len(f.vertices)==4
    o.data.materials.append(m); return o
def plane(x0,y0,x1,y1,z,m):
    me=bpy.data.meshes.new('p'); me.from_pydata([(x0,y0,z),(x1,y0,z),(x1,y1,z),(x0,y1,z)],[],[(0,1,2,3)]); uv=me.uv_layers.new()
    for i,c in enumerate(((0,0),(1,0),(1,1),(0,1))): uv.data[i].uv=c
    o=bpy.data.objects.new('p',me); S.collection.objects.link(o); me.materials.append(m); return o

wall=mat('wall','#f6efe1',0.9); wallL=mat('wallL','#f3ead8',0.9); white=mat('white','#fbf8f1',0.45); trim=mat('trim','#ffffff',0.4)
oak=wood('oak','#d9b07a','#e9c998',(1.2,10,10),0.42); leg=wood('leg','#caa06b','#dcb987',(12,12,1.2),0.5)
W0,W1,D0,D1,H=-2.15,2.15,-2.6,1.55,2.7
# 地板：一片一片的木板
cols=[wood(f'fl{i}',a,b,(1,8,8),0.5) for i,(a,b) in enumerate([('#d8b98d','#e6cda6'),('#d2b083','#e1c59b'),('#dcc098','#ead4b1')])]
y=D0; row=0
while y<D1:
    x=W0-random.random()*1.2
    while x<W1:
        l=1.0+random.random()*0.7; box(x+0.002,y+0.002,-0.03,min(x+l,W1)-0.002,y+0.158,0,random.choice(cols),0.003,1); x+=l
    y+=0.16
box(W0,D0,-0.06,W1,D1,-0.031,mat('gap','#a98a5f',0.9))
box(W0-0.1,D1,-0.05,W1+0.1,D1+0.1,H,wall)            # 後牆
box(W1,D0,-0.05,W1+0.1,D1,H,wall)                      # 右牆
# 左牆開窗
wy0,wy1,wz0,wz1=-0.75,1.05,0.95,2.25
for a in ((D0,wy0,-0.05,H),(wy1,D1,-0.05,H),(wy0,wy1,-0.05,wz0),(wy0,wy1,wz1,H)): box(W0-0.12,a[0],a[2],W0,a[1],a[3],wallL)
for z in (wz0,wz1,(wz0+wz1)/2): box(W0-0.09,wy0,z-0.02,W0-0.04,wy1,z+0.02,trim,0.004)
for q in (wy0,wy1,(2*wy0+wy1)/3,(wy0+2*wy1)/3): box(W0-0.09,q-0.02,wz0,W0-0.04,q+0.02,wz1,trim,0.004)
box(W0-0.1,wy0-0.08,wz0-0.05,W0+0.16,wy1+0.08,wz0-0.015,trim,0.008)
# 踢腳板
box(W0,D1-0.018,0,W1,D1,0.1,trim,0.004); box(W0,D0,0,W0+0.018,D1,0.1,trim,0.004); box(W1-0.018,D0,0,W1,D1,0.1,trim,0.004)
# 窗簾
cur=mat('cur','#e9efe6',0.95,Transmission_Weight=0.0)
def curtain(y0,y1):
    n=70; v=[];f=[]
    for i in range(n+1):
        t=i/n; yy=y0+(y1-y0)*t; xx=W0+0.07+0.03*math.sin(t*math.pi*2*6)
        v+= [(xx,yy,2.42),(xx+0.012*math.sin(i),yy,0.42)]
    for i in range(n): f.append((2*i,2*i+2,2*i+3,2*i+1))
    me=bpy.data.meshes.new('c'); me.from_pydata(v,[],f); o=bpy.data.objects.new('c',me); S.collection.objects.link(o); me.materials.append(cur)
    for p in me.polygons: p.use_smooth=True
curtain(wy1-0.02,wy1+0.36)
r=cyl(W0+0.07,0.25,-1.15,1.15,0.012,mat('rod','#b98f5a',0.4)); r.location=(W0+0.07,0.2,2.44); r.rotation_euler=(math.pi/2,0,0)
# 地毯
rug=mat('rug','#cfdcc6',1.0); rug2=mat('rug2','#f3efe2',1.0)
cyl(0.0,-0.12,0.0,0.012,1.32,rug,v=128); cyl(0.0,-0.12,0.0121,0.0135,1.2,rug2,v=128); cyl(0.0,-0.12,0.0136,0.015,1.15,rug,v=128)
# 桌子
TZ=0.74; tx,ty=0.0,0.0; tw,td=1.70,1.0
box(tx-tw/2,ty-td/2,TZ-0.045,tx+tw/2,ty+td/2,TZ,oak,0.012,4)
box(tx-tw/2+0.09,ty-td/2+0.07,TZ-0.125,tx+tw/2-0.09,ty+td/2-0.07,TZ-0.045,leg,0.004)
for a in (-1,1):
    for c in (-1,1):
        cyl(tx+a*(tw/2-0.11),ty+c*(td/2-0.1),0,TZ-0.045,0.026,leg,0.038)
# 桌上小物：放大鏡、鑷子、滴瓶
metal=mat('metal','#d9dcdd',0.25,Metallic=1.0)
bpy.ops.mesh.primitive_torus_add(major_radius=0.05,minor_radius=0.006,location=(-0.70,-0.37,TZ+0.008),major_segments=64); bpy.context.object.data.materials.append(metal)
for f in bpy.context.object.data.polygons: f.use_smooth=True
cyl(-0.70,-0.37,TZ+0.004,TZ+0.010,0.047,mat('lens','#e4f1f5',0.05,Alpha=0.45))
h=cyl(0,0,-0.055,0.055,0.008,mat('hand','#8a5a34',0.4)); h.rotation_euler=(math.pi/2,0,0.7); h.location=(-0.70+0.105*math.sin(0.7),-0.37-0.105*math.cos(0.7),TZ+0.009)
cyl(-0.62,0.40,TZ,TZ+0.085,0.027,mat('drop','#c98b3f',0.1,Alpha=0.85)); cyl(-0.62,0.40,TZ+0.085,TZ+0.125,0.013,mat('cap','#4a5a4e',0.5),0.009)
# 後牆層板與書、玻璃罐
def shelf(x0,x1,z): box(x0,D1-0.24,z-0.03,x1,D1,z,oak,0.006)
shelf(0.55,1.85,1.52)
bx=0.62; pal=['#7fa08a','#e2b45e','#c9705a','#f3ead2','#6f93ad','#d9c7a4','#a9bfa0']
for i in range(9):
    ww=0.03+random.random()*0.028; hh=0.2+random.random()*0.08; box(bx,D1-0.2,1.52,bx+ww,D1-0.04,1.52+hh,mat(f'bk{i}',pal[i%7],0.7),0.004); bx+=ww+0.003
glass=mat('glass','#eef7f8',0.05,Alpha=0.35)
for x,r,hh,m2 in ((1.28,0.065,0.17,'#d9b98a'),(1.45,0.055,0.13,'#c98f5c'),(1.62,0.06,0.2,'#efe3c4')):
    cyl(x,D1-0.13,1.52,1.52+hh,r,glass); cyl(x,D1-0.13,1.523,1.52+hh*0.55,r*0.9,mat('f'+m2,m2,0.9)); cyl(x,D1-0.13,1.52+hh,1.52+hh+0.022,r*1.02,mat('lid'+m2,'#b98a56',0.5))
leafm=[mat('leaf1','#5f9a63',0.5),mat('leaf2','#79b06f',0.5),mat('leaf3','#4d8557',0.5)]
def leaf(p,ang,tilt,L,wd,m):
    n=10; v=[];f=[]
    for i in range(n+1):
        t=i/n; w2=wd*math.sin(math.pi*min(1,t*0.93+0.07))**0.8; r=L*t; up=L*(math.sin(tilt)*t-0.55*t*t*(1-0.4*math.sin(tilt))); out=r*math.cos(tilt*0.8)
        for s in (-1,0,1): v.append((p[0]+math.cos(ang)*out-math.sin(ang)*w2*s,p[1]+math.sin(ang)*out+math.cos(ang)*w2*s,p[2]+up+(0.18*w2 if s else 0)))
    for i in range(n):
        for s in (0,1): f.append((3*i+s,3*i+s+1,3*i+s+4,3*i+s+3))
    me=bpy.data.meshes.new('l'); me.from_pydata(v,[],f); o=bpy.data.objects.new('l',me); S.collection.objects.link(o); me.materials.append(m)
    for q in me.polygons: q.use_smooth=True
def plant(x,y,z,s,n,pot='#e9e2d3',big=1.0):
    cyl(x,y,z,z+0.2*s,0.085*s,mat('pot%f'%x,pot,0.6),0.115*s); cyl(x,y,z+0.19*s,z+0.195*s,0.1*s,mat('soil%f'%x,'#6b4a33',1))
    for i in range(n): leaf((x,y,z+0.19*s),i*2.399+random.random()*0.4,0.5+random.random()*0.95,(0.34+random.random()*0.26)*s*big,0.042*s*big,random.choice(leafm))
plant(1.72,D1-0.26,0.655,0.75,20,'#7fa08a'); plant(W0+0.42,D1-0.42,0,1.75,30,'#d98f66'); plant(W0+0.02,-0.35,wz0-0.015,0.55,16,'#cfdcc6')
box(1.12,D1-0.36,0.655,1.42,D1-0.12,0.77,mat('cb','#e2b45e',0.8),0.008)
# 牆上掛畫：自己畫的螞蟻
fx,fz=-0.45,1.72
box(fx-0.36,D1-0.03,fz-0.29,fx+0.36,D1-0.001,fz+0.29,oak,0.006); fr=mat('paper','#fffdf6',0.8); box(fx-0.325,D1-0.034,fz-0.255,fx+0.325,D1-0.0301,fz+0.255,fr)
ink=mat('ink','#2f3a35',0.8)
def blob(x,z,rx,rz):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32,ring_count=16,location=(x,D1-0.036,z)); o=bpy.context.object; o.scale=(rx,0.002,rz); o.data.materials.append(ink)
def stroke(pts,r=0.0055):
    cu=bpy.data.curves.new('s','CURVE'); cu.dimensions='3D'; cu.bevel_depth=r; sp=cu.splines.new('POLY'); sp.points.add(len(pts)-1)
    for i,(x,z) in enumerate(pts): sp.points[i].co=(fx+x,D1-0.036,fz+z,1)
    o=bpy.data.objects.new('s',cu); S.collection.objects.link(o); cu.materials.append(ink)
blob(fx-0.13,fz,0.085,0.058); blob(fx-0.02,fz+0.005,0.026,0.024); blob(fx+0.05,fz+0.005,0.058,0.028); blob(fx+0.145,fz+0.01,0.045,0.038)
for s in (1,-1):
    stroke([(0.02,0),(-0.02,0.10*s),(-0.09,0.17*s)]); stroke([(0.05,0),(0.05,0.11*s),(0.03,0.19*s)]); stroke([(0.08,0),(0.12,0.10*s),(0.18,0.17*s)]); stroke([(0.17,0.02*s),(0.21,0.07*s),(0.27,0.06*s)],0.004)
# 矮櫃
box(1.05,D1-0.5,0,1.95,D1-0.02,0.62,white,0.01); box(1.02,D1-0.52,0.62,1.98,D1,0.655,oak,0.008)
for z in (0.06,0.34):
    for x in (1.07,1.51): box(x,D1-0.515,z,x+0.42,D1-0.5,z+0.25,trim,0.005); cyl(x+0.21,D1-0.53,z+0.12,z+0.14,0.014,mat('kn%f%f'%(x,z),'#b98a56',0.5))
# 太陽與天空
sun=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN')); S.collection.objects.link(sun); sun.data.energy=7.5; sun.data.angle=0.02; sun.data.color=(1,0.93,0.8); sun.rotation_euler=Vector((1.3,-0.2,-1.45)).to_track_quat('-Z','Y').to_euler()
S.world=bpy.data.worlds.new('w'); S.world.use_nodes=True; S.world.node_tree.nodes['Background'].inputs[0].default_value=(0.86,0.93,1,1); S.world.node_tree.nodes['Background'].inputs[1].default_value=0.9
def area(loc,to,e,sz,c):
    l=bpy.data.lights.new('a','AREA'); l.energy=e; l.size=sz; l.color=c; o=bpy.data.objects.new('a',l); S.collection.objects.link(o); o.location=loc; o.rotation_euler=(Vector(to)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); o.visible_camera=False; o.visible_glossy=False
ce=box(W0-0.12,D0,H,W1+0.1,D1+0.1,H+0.05,wall); ce.visible_camera=False
area((0.2,-2.4,2.6),(0,0.3,0.8),30,2.6,(1,0.97,0.92)); area((W0+0.25,0.15,1.7),(0.4,0,0.7),22,1.2,(1,0.96,0.9))
cam=bpy.data.objects.new('cam',bpy.data.cameras.new('cam')); S.collection.objects.link(cam); S.camera=cam
cam.location=(0.0,-2.75,2.62); cam.rotation_euler=(Vector((0.0,0.3,0.93))-cam.location).to_track_quat('-Z','Y').to_euler(); cam.data.lens=28.5; cam.data.sensor_width=36; cam.data.sensor_fit='VERTICAL'; cam.data.sensor_height=20.25
S.render.engine='CYCLES'; S.cycles.device='CPU'; S.cycles.samples=int(sys.argv[1]); S.cycles.use_denoising=True; S.cycles.max_bounces=7; S.cycles.use_adaptive_sampling=True
S.render.resolution_x,S.render.resolution_y=int(sys.argv[2]),int(sys.argv[3]); S.view_settings.view_transform='Khronos PBR Neutral'
try: S.view_settings.look='None'
except Exception as e: print(e)
S.view_settings.exposure=0.32
S.render.threads_mode='FIXED'; S.render.threads=2
S.render.filepath=sys.argv[4]; bpy.ops.render.render(write_still=True)
