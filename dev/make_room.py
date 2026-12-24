"""開發用：建 3D 房間、把光影烘焙成貼圖，輸出 img/room-a.jpg、img/room-b.jpg 與 img/room.bin
全部是自己用程式建的模型，沒有使用外部素材。
用法：pip install bpy 之後 python3 dev/make_room.py 32 2048 <烘焙資料夾>（取樣數、貼圖邊長），再執行 dev/bake_post.py
桌子的大小與位置改動時，js/config.js 的 ROOM 也要一起改。
"""
import bpy, math, random, sys, json, struct
import numpy as np
from mathutils import Vector
SAMPLES, SIZE, OUT = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
random.seed(4)
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
GROUP = ['core']            # 目前建的東西屬於哪一組：core 一直看得到；back、left、right、front 是四面牆，鏡頭繞到牆外時整組隱藏
WEIGHT = [1.0]              # 貼圖解析度的比重
LOW = []                    # 要輸出的物件


def lin(h):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in c) + (1,)


MATS = {}
def mat(col, rough=0.8, emit=0.0):
    k = (col, emit)
    if k in MATS: return MATS[k]
    m = bpy.data.materials.new(col); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = lin(col); b.inputs['Roughness'].default_value = rough; b.inputs['Specular IOR Level'].default_value = 0.1
    if emit: b.inputs['Emission Color'].default_value = lin(col); b.inputs['Emission Strength'].default_value = emit
    MATS[k] = m; return m


def wood(c1, c2, scale=(1, 9, 9)):
    k = (c1, c2, scale)
    if k in MATS: return MATS[k]
    m = bpy.data.materials.new('wood'); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = 0.7; b.inputs['Specular IOR Level'].default_value = 0.1
    tc = nt.nodes.new('ShaderNodeNewGeometry'); mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = scale
    n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 3.2; n.inputs['Detail'].default_value = 6; n.inputs['Distortion'].default_value = 0.6
    r = nt.nodes.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position = 0.32; r.color_ramp.elements[1].position = 0.72
    r.color_ramp.elements[0].color = lin(c1); r.color_ramp.elements[1].color = lin(c2)
    L = nt.links.new; L(tc.outputs['Position'], mp.inputs[0]); L(mp.outputs[0], n.inputs['Vector']); L(n.outputs[0], r.inputs[0]); L(r.outputs[0], b.inputs['Base Color'])
    MATS[k] = m; return m


def keep(o, export=True, weight=None):
    o['g'] = GROUP[0]; o['w'] = WEIGHT[0] if weight is None else weight
    if export: LOW.append(o)
    return o


def mesh(v, f, m, smooth=False, **k):
    me = bpy.data.meshes.new('m'); me.from_pydata(v, [], f); o = bpy.data.objects.new('m', me); S.collection.objects.link(o); me.materials.append(m)
    for p in me.polygons: p.use_smooth = smooth
    return keep(o, **k)


# 省略看不到的面（skip：'b' 底、'x' -x、'X' +x、'y' -y、'Y' +y、'z' 底、'Z' 頂），貼圖留給看得到的地方
def box(x0, y0, z0, x1, y1, z1, m, bev=0.0, skip='z', **k):
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    F = {'z': (0, 3, 2, 1), 'Z': (4, 5, 6, 7), 'y': (0, 1, 5, 4), 'X': (1, 2, 6, 5), 'Y': (2, 3, 7, 6), 'x': (3, 0, 4, 7)}
    o = mesh(v, list(F.values()), m, bool(bev), **k)
    if bev:
        q = o.modifiers.new('b', 'BEVEL'); q.width = bev; q.segments = 2; o.modifiers.new('w', 'WEIGHTED_NORMAL')
        bpy.context.view_layer.objects.active = o; o.select_set(True)
        for q in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=q.name)
        o.select_set(False)
    if skip:
        import bmesh
        bm = bmesh.new(); bm.from_mesh(o.data); N = {'z': (0, 0, -1), 'Z': (0, 0, 1), 'y': (0, -1, 0), 'Y': (0, 1, 0), 'x': (-1, 0, 0), 'X': (1, 0, 0)}
        kill = [f for f in bm.faces if any(f.normal.dot(Vector(N[s])) > 0.99 for s in skip)]
        bmesh.ops.delete(bm, geom=kill, context='FACES'); bm.to_mesh(o.data); bm.free()
    return o


def cyl(x, y, z0, z1, r, m, r2=None, v=28, cap=True, axis='z', **k):
    r2 = r if r2 is None else r2; vs = []; fs = []
    for i in range(v):
        a = 2 * math.pi * i / v
        for q, rr in ((z0, r), (z1, r2)):
            p = (math.cos(a) * rr, math.sin(a) * rr, q); vs.append((x + p[0], y + p[1], p[2]) if axis == 'z' else p)
    for i in range(v): j = (i + 1) % v; fs.append((2 * i, 2 * j, 2 * j + 1, 2 * i + 1))
    if cap: fs.append(tuple(2 * i + 1 for i in range(v)))
    if cap == 2: fs.append(tuple(2 * i for i in reversed(range(v))))
    o = mesh(vs, fs, m, True, **k)
    for p in o.data.polygons: p.use_smooth = len(p.vertices) == 4
    return o


oak = wood('#d9b07a', '#e9c998', (1.2, 10, 10)); leg = wood('#caa06b', '#dcb987', (12, 12, 1.2))
wall = mat('#f6efe1', 0.95); wallL = mat('#f4ecdc', 0.95); white = mat('#fbf8f1'); trim = mat('#ffffff')
W0, W1, D0, D1, H = -2.15, 2.15, -2.2, 1.55, 2.6

# ---------- 地板：高模是一片一片的木板，輸出只用一個平面 ----------
HIGH = []
cols = [wood(a, b, (1, 8, 8)) for a, b in [('#d8b98d', '#e6cda6'), ('#d2b083', '#e1c59b'), ('#dcc098', '#ead4b1')]]
y = D0 - 0.05
while y < D1 + 0.05:
    x = W0 - 0.05 - random.random() * 1.2
    while x < W1 + 0.05:
        l = 1.0 + random.random() * 0.7; a, b = max(W0 - 0.05, x + 0.002), min(x + l, W1 + 0.05) - 0.002
        if b > a: HIGH.append(box(a, y + 0.002, -0.03, b, y + 0.158, 0, random.choice(cols), 0.003, export=False))
        x += l
    y += 0.16
HIGH.append(box(W0 - 0.05, D0 - 0.05, -0.06, W1 + 0.05, D1 + 0.2, -0.031, mat('#a98a5f'), export=False))
floor = mesh([(W0, D0, 0.0005), (W1, D0, 0.0005), (W1, D1, 0.0005), (W0, D1, 0.0005)], [(0, 1, 2, 3)], mat('#d9bd92'), weight=1.0)
edge = mat('#c79f66')
for q in ((W0, D0, W1, D0), (W1, D0, W1, D1), (W1, D1, W0, D1), (W0, D1, W0, D0)):
    mesh([(q[0], q[1], -0.09), (q[2], q[3], -0.09), (q[2], q[3], 0), (q[0], q[1], 0)], [(0, 1, 2, 3)], edge, weight=0.25)

# ---------- 地毯、桌子、桌上小物 ----------
rug = mat('#cfdcc6', 1.0); rug2 = mat('#f3efe2', 1.0)
def ring(r0, r1, z, m, v=72, **k):
    vs = []; fs = []
    for i in range(v):
        a = 2 * math.pi * i / v
        for r in (r0, r1): vs.append((math.cos(a) * r, math.sin(a) * r - 0.05, z))
    for i in range(v):
        j = (i + 1) % v; fs.append((2 * i, 2 * i + 1, 2 * j + 1, 2 * j))
    if r0 == 0: fs = [tuple(2 * i + 1 for i in range(v))]
    return mesh(vs, fs, m, **k)
ring(0, 1.14, 0.013, rug, weight=0.8); ring(1.14, 1.19, 0.013, rug2, weight=0.8); ring(1.19, 1.32, 0.013, rug, weight=0.8)
o = cyl(0, -0.05, 0, 0.013, 1.32, rug, v=72, cap=False, weight=0.3)
TZ = 0.74; tw, td = 1.70, 1.0
WEIGHT[0] = 1.7
box(-tw / 2, -td / 2, TZ - 0.045, tw / 2, td / 2, TZ, oak, 0.012, skip='')
WEIGHT[0] = 0.8
box(-tw / 2 + 0.09, -td / 2 + 0.07, TZ - 0.125, tw / 2 - 0.09, td / 2 - 0.07, TZ - 0.045, leg, 0.0, skip='zZ')
for a in (-1, 1):
    for c in (-1, 1): cyl(a * (tw / 2 - 0.11), c * (td / 2 - 0.1), 0, TZ - 0.045, 0.026, leg, 0.038, v=20, cap=False)
WEIGHT[0] = 1.6
# 放大鏡
steel = mat('#c9ced1'); vs = []; fs = []
for i in range(36):
    a = 2 * math.pi * i / 36
    for j in range(8):
        b = 2 * math.pi * j / 8; r = 0.05 + 0.006 * math.cos(b); vs.append((-0.70 + math.cos(a) * r, -0.37 + math.sin(a) * r, TZ + 0.008 + 0.006 * math.sin(b)))
for i in range(36):
    for j in range(8): fs.append((i * 8 + j, ((i + 1) % 36) * 8 + j, ((i + 1) % 36) * 8 + (j + 1) % 8, i * 8 + (j + 1) % 8))
mesh(vs, fs, steel, True); cyl(-0.70, -0.37, TZ + 0.002, TZ + 0.007, 0.047, mat('#dcebee'), v=36)
hx, hy = math.sin(0.7), -math.cos(0.7); q = cyl(0, 0, 0, 0.11, 0.008, mat('#8a5a34'), v=12, cap=2); q.rotation_euler = (math.pi / 2, 0, 0.7); q.location = (-0.70 + 0.052 * hx, -0.37 + 0.052 * hy, TZ + 0.009)
cyl(-0.62, 0.40, TZ, TZ + 0.085, 0.027, mat('#cf8f3f'), v=20); cyl(-0.62, 0.40, TZ + 0.085, TZ + 0.125, 0.013, mat('#4a5a4e'), 0.009, v=14)

leafm = [mat('#5f9a63'), mat('#79b06f'), mat('#4d8557')]
def leaf(p, ang, tilt, L, wd, m):
    n = 7; v = []; f = []
    for i in range(n + 1):
        t = i / n; w2 = wd * math.sin(math.pi * min(1, t * 0.93 + 0.07)) ** 0.8; r = L * t; up = L * (math.sin(tilt) * t - 0.55 * t * t * (1 - 0.4 * math.sin(tilt))); out = r * math.cos(tilt * 0.8)
        for s in (-1, 0, 1): v.append((p[0] + math.cos(ang) * out - math.sin(ang) * w2 * s, p[1] + math.sin(ang) * out + math.cos(ang) * w2 * s, p[2] + up + (0.18 * w2 if s else 0)))
    for i in range(n):
        for s in (0, 1): f.append((3 * i + s, 3 * i + s + 1, 3 * i + s + 4, 3 * i + s + 3))
    mesh(v, f, m, True)
def plant(x, y, z, s, n, pot, keepin=None):
    WEIGHT[0] = 0.8; cyl(x, y, z, z + 0.2 * s, 0.085 * s, mat(pot), 0.115 * s, v=28, cap=False); cyl(x, y, z + 0.18 * s, z + 0.19 * s, 0.108 * s, mat('#6b4a33'), v=28)
    for i in range(n):
        a = i * 2.399 + random.random() * 0.4; L = (0.34 + random.random() * 0.26) * s; tilt = 0.5 + random.random() * 0.95
        # 靠牆的葉子不穿牆
        for _ in range(12):
            ex, ey = x + math.cos(a) * L * math.cos(tilt * 0.8), y + math.sin(a) * L * math.cos(tilt * 0.8)
            if W0 + 0.05 < ex < W1 - 0.05 and D0 + 0.05 < ey < D1 - 0.05: break
            a += 0.55
        leaf((x, y, z + 0.19 * s), a, tilt, L, 0.042 * s, random.choice(leafm))
    WEIGHT[0] = 0.8

def books(x, ax, z, n, pal, lim=9, d=0.16, off=0.04):
    for i in range(n):
        ww = 0.026 + random.random() * 0.026; hh = 0.19 + random.random() * 0.07
        if x + ww > lim: break
        ax(x, x + ww, z, z + hh, mat(pal[i % len(pal)])); x += ww + 0.003
PAL = ['#7fa08a', '#e2b45e', '#c9705a', '#f3ead2', '#6f93ad', '#d9c7a4', '#a9bfa0']

# ---------- 後牆（y = D1） ----------
GROUP[0] = 'back'; WEIGHT[0] = 0.5
mesh([(W0, D1, 0), (W1, D1, 0), (W1, D1, H), (W0, D1, H)], [(0, 1, 2, 3)], wall)
mesh([(W0, D1, H), (W1, D1, H), (W1, D1 + 0.1, H), (W0 - 0.1, D1 + 0.1, H)], [(0, 1, 2, 3)], white, weight=0.3)
WEIGHT[0] = 0.8
box(W0, D1 - 0.018, 0, W1, D1, 0.1, trim, skip='zY')
box(0.55, D1 - 0.24, 1.49, 1.85, D1, 1.52, oak, 0.006, skip='Y')
books(0.62, lambda a, b, c, d, m: box(a, D1 - 0.2, c, b, D1 - 0.04, d, m, skip='z'), 1.52, 9, PAL)
for x, r, hh, m2 in ((1.28, 0.065, 0.17, '#dcbf91'), (1.45, 0.055, 0.13, '#cf9a6a'), (1.62, 0.06, 0.2, '#efe3c4')):
    cyl(x, D1 - 0.13, 1.52, 1.52 + hh, r, mat(m2), v=24, cap=False); cyl(x, D1 - 0.13, 1.52 + hh, 1.52 + hh + 0.022, r * 1.03, mat('#b98a56'), v=24)
plant(1.72, D1 - 0.26, 0.655, 0.75, 18, '#7fa08a')
box(1.12, D1 - 0.36, 0.655, 1.42, D1 - 0.12, 0.77, mat('#e2b45e'), 0.008)
fx, fz = -0.45, 1.72; WEIGHT[0] = 1.2
box(fx - 0.36, D1 - 0.03, fz - 0.29, fx + 0.36, D1, fz + 0.29, oak, 0.004, skip='Y'); box(fx - 0.325, D1 - 0.034, fz - 0.255, fx + 0.325, D1 - 0.0295, fz + 0.255, mat('#fffdf6'), skip='Yzx')
ink = mat('#2f3a35')
def disc(x, z, rx, rz, yy=D1 - 0.0355, m=ink, v=24): mesh([(x + math.cos(2 * math.pi * i / v) * rx, yy, z + math.sin(2 * math.pi * i / v) * rz) for i in range(v)], [tuple(range(v))], m)
def stroke(pts, r=0.0055):
    for (a, b), (c, d) in zip(pts, pts[1:]):
        l = math.hypot(c - a, d - b); nx, nz = -(d - b) / l * r, (c - a) / l * r
        mesh([(fx + a + nx, D1 - 0.0352, fz + b + nz), (fx + c + nx, D1 - 0.0352, fz + d + nz), (fx + c - nx, D1 - 0.0352, fz + d - nz), (fx + a - nx, D1 - 0.0352, fz + b - nz)], [(3, 2, 1, 0)], ink)
disc(fx - 0.13, fz, 0.085, 0.058); disc(fx - 0.02, fz + 0.005, 0.026, 0.024); disc(fx + 0.05, fz + 0.005, 0.058, 0.028); disc(fx + 0.145, fz + 0.01, 0.045, 0.038)
for s in (1, -1):
    stroke([(0.02, 0), (-0.02, 0.10 * s), (-0.09, 0.17 * s)]); stroke([(0.05, 0), (0.05, 0.11 * s), (0.03, 0.19 * s)]); stroke([(0.08, 0), (0.12, 0.10 * s), (0.18, 0.17 * s)]); stroke([(0.17, 0.02 * s), (0.21, 0.07 * s), (0.27, 0.06 * s)], 0.004)
WEIGHT[0] = 0.8
box(1.05, D1 - 0.5, 0, 1.95, D1 - 0.02, 0.62, white, 0.01, skip='zYZ'); box(1.02, D1 - 0.52, 0.62, 1.98, D1, 0.655, oak, 0.008, skip='Y')
for z in (0.06, 0.34):
    for x in (1.07, 1.51): box(x, D1 - 0.515, z, x + 0.42, D1 - 0.5, z + 0.25, trim, 0.004, skip='Y'); q = cyl(0, 0, 0, 0.02, 0.014, mat('#b98a56'), v=14); q.rotation_euler = (math.pi / 2, 0, 0); q.location = (x + 0.21, D1 - 0.515, z + 0.13)

# ---------- 左牆（x = W0）：窗戶 ----------
GROUP[0] = 'left'; WEIGHT[0] = 0.5
wy0, wy1, wz0, wz1 = -0.75, 1.05, 0.95, 2.25
for a in ((D0, wy0, 0, H), (wy1, D1, 0, H), (wy0, wy1, 0, wz0), (wy0, wy1, wz1, H)): mesh([(W0, a[1], a[2]), (W0, a[0], a[2]), (W0, a[0], a[3]), (W0, a[1], a[3])], [(3, 2, 1, 0)], wallL)
mesh([(W0, D0, H), (W0, D1, H), (W0 - 0.12, D1 + 0.1, H), (W0 - 0.12, D0 - 0.1, H)], [(0, 1, 2, 3)], white, weight=0.3)
for a, b in (((W0, wy0, wz0), (0, 0, 1)), ((W0, wy1, wz0), (0, 0, 1))):   # 窗洞兩側
    y = a[1] + (0.003 if a[1] == wy0 else -0.003); f = [(W0, y, wz0), (W0 - 0.162, y, wz0), (W0 - 0.162, y, wz1), (W0, y, wz1)]; mesh(f, [(3, 2, 1, 0) if a[1] == wy1 else (0, 1, 2, 3)], white)
mesh([(W0, wy0, wz1 - 0.003), (W0, wy1, wz1 - 0.003), (W0 - 0.162, wy1, wz1 - 0.003), (W0 - 0.162, wy0, wz1 - 0.003)], [(0, 1, 2, 3)], white)
WEIGHT[0] = 0.8
for z in (wz0, wz1, (wz0 + wz1) / 2): box(W0 - 0.09, wy0, z - 0.02, W0 - 0.04, wy1, z + 0.02, trim, skip='x')
for q in (wy0, wy1, (2 * wy0 + wy1) / 3, (wy0 + 2 * wy1) / 3): box(W0 - 0.09, q - 0.02, wz0, W0 - 0.04, q + 0.02, wz1, trim, skip='x')
box(W0 - 0.1, wy0 - 0.08, wz0 - 0.05, W0 + 0.16, wy1 + 0.08, wz0 - 0.015, trim, 0.006, skip='x')
box(W0, D0, 0, W0 + 0.018, D1, 0.1, trim, skip='zx')
cur = mat('#e3ebdf', 0.95)
def curtain(y0, y1):
    n = 48; v = []; f = []
    for i in range(n + 1):
        t = i / n; yy = y0 + (y1 - y0) * t; xx = W0 + 0.08 + 0.03 * math.sin(t * math.pi * 2 * 6); v += [(xx, yy, 2.42), (xx + 0.012 * math.sin(i), yy, 0.42)]
    for i in range(n): f.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
    mesh(v, f, cur, True)
curtain(wy1 - 0.02, wy1 + 0.36); curtain(wy0 - 0.36, wy0 + 0.02)
q = cyl(0, 0, -1.4, 1.4, 0.012, mat('#b98f5a'), v=12, cap=2); q.rotation_euler = (math.pi / 2, 0, 0); q.location = (W0 + 0.08, 0.15, 2.44)
plant(W0 + 0.06, -0.35, wz0 - 0.015, 0.55, 14, '#cfdcc6')
# 窗外：天空與遠處的樹（自己發光，不受室內光影響）
WEIGHT[0] = 0.5
# 就貼在窗框後面：轉到旁邊時才不會從牆外露出來
def out(y0, z0, y1, z1, x, m): mesh([(x, y1, z0), (x, y0, z0), (x, y0, z1), (x, y1, z1)], [(3, 2, 1, 0)], m)
RS = random.Random(11)
out(wy0 - 0.04, wz0 - 0.04, wy1 + 0.04, wz1 + 0.04, W0 - 0.16, mat('#bcdcf0', 1, 0.8)); out(wy0 - 0.04, wz0 - 0.04, wy1 + 0.04, wz0 + 0.62, W0 - 0.158, mat('#cfe6f3', 1, 0.8))
def blobs(y, z, r, x, m, sq=1.0, v=20):
    pts = [(x, y - math.cos(2 * math.pi * k / v) * r, z + math.sin(2 * math.pi * k / v) * r * sq) for k in range(v)]
    mesh([(a, max(wy0 - 0.05, min(wy1 + 0.05, b)), max(wz0 - 0.05, min(wz1 + 0.05, c))) for a, b, c in pts], [tuple(reversed(range(v)))], m)
for y, z, r in ((-0.42, 2.02, 0.10), (-0.29, 2.06, 0.13), (-0.14, 2.03, 0.09), (0.62, 1.86, 0.07), (0.72, 1.885, 0.10), (0.84, 1.86, 0.07)): blobs(y, z, r, W0 - 0.156, mat('#f4f9fb', 1, 0.85), 0.6)
for y, r, c in ((-0.6, 0.5, '#c3d5bd'), (0.15, 0.62, '#bbd0b6'), (0.95, 0.55, '#c3d5bd')): blobs(y, 1.0, r, W0 - 0.154, mat(c, 1, 0.62), 0.62, 36)
for i in range(8):
    y = wy0 - 0.02 + i * 0.26 + RS.random() * 0.07; h = 1.03 + RS.random() * 0.17; c = mat(RS.choice(['#8fae7f', '#9dba8b', '#84a577']), 1, 0.5)
    for k in range(6): a = k * 1.05 + RS.random(); blobs(y + math.cos(a) * 0.075, h + math.sin(a) * 0.06, 0.08 + RS.random() * 0.03, W0 - 0.152 + 0.0006 * k + 0.004 * (i % 2), c)
    blobs(y, h, 0.11, W0 - 0.148 + 0.004 * (i % 2), c); blobs(y, h - 0.12, 0.10, W0 - 0.1475 + 0.004 * (i % 2), c)

# ---------- 右牆（x = W1）：軟木板、掛畫、立燈 ----------
GROUP[0] = 'right'; WEIGHT[0] = 0.5
mesh([(W1, D0, 0), (W1, D0, H), (W1, D1, H), (W1, D1, 0)], [(0, 1, 2, 3)], wall)
mesh([(W1, D0, H), (W1 + 0.1, D0 - 0.1, H), (W1 + 0.1, D1 + 0.1, H), (W1, D1, H)], [(0, 1, 2, 3)], white, weight=0.3)
WEIGHT[0] = 0.8
box(W1 - 0.018, D0, 0, W1, D1, 0.1, trim, skip='zX')
def onwall(y0, z0, y1, z1, d, m, bev=0.0, w=1.0): return box(W1 - d, y0, z0, W1, y1, z1, m, bev, skip='X', weight=w)
onwall(-1.45, 1.12, -0.35, 1.86, 0.028, oak, 0.004); onwall(-1.41, 1.16, -0.39, 1.82, 0.030, mat('#d3a878', 1.0), w=1.1)
note = ['#fff3b8', '#ffffff', '#cfe6d2', '#fbd9c5', '#ffffff', '#d5e4f3']
for i, (yy, zz, a, b) in enumerate([(-1.33, 1.5, 0.2, 0.25), (-1.05, 1.56, 0.16, 0.16), (-0.82, 1.45, 0.34, 0.28), (-1.3, 1.22, 0.17, 0.17), (-1.06, 1.23, 0.2, 0.24), (-0.72, 1.21, 0.18, 0.18)]):
    onwall(yy, zz, yy + a, zz + b, 0.034, mat(note[i]), w=1.2); onwall(yy + a / 2 - 0.008, zz + b - 0.03, yy + a / 2 + 0.008, zz + b - 0.014, 0.042, mat(['#dd6f4a', '#58a0d0', '#eaa935'][i % 3]), w=1.2)
    if a > 0.18:
        for k in range(3): onwall(yy + 0.03, zz + 0.05 + k * 0.045, yy + a - 0.03 - 0.03 * k, zz + 0.056 + k * 0.045, 0.0355, mat('#a99a7e'), w=1.0)
for yy in (0.12, 0.72):       # 兩幅葉子的標本畫
    onwall(yy, 1.28, yy + 0.42, 1.84, 0.024, oak, 0.004); onwall(yy + 0.03, 1.31, yy + 0.39, 1.81, 0.026, mat('#fffdf6'), w=1.1)
    cy2 = yy + 0.21; g = leafm[0] if yy < 0.5 else leafm[2]; WEIGHT[0] = 1.1
    for k in range(5):
        zc = 1.42 + k * 0.07; r = 0.085 - 0.009 * k
        for s in (-1, 1): mesh([(W1 - 0.0275, cy2, zc), (W1 - 0.0275, cy2 + s * r * 0.55, zc + 0.012), (W1 - 0.0275, cy2 + s * r * 1.2, zc + 0.065), (W1 - 0.0275, cy2 + s * r * 0.4, zc + 0.06)], [(0, 1, 2, 3) if s < 0 else (3, 2, 1, 0)], g)
    onwall(cy2 - 0.003, 1.36, cy2 + 0.003, 1.76, 0.027, mat('#7a6a45'), w=1.0); WEIGHT[0] = 0.8
# 立燈與小凳子
cyl(1.78, -1.82, 0, 0.025, 0.14, mat('#f0ebe0'), v=28); cyl(1.78, -1.82, 0.02, 1.42, 0.012, mat('#c9a063'), v=12, cap=False); cyl(1.78, -1.82, 1.38, 1.68, 0.19, mat('#fff1cf', 1, 0.35), 0.12, v=32, cap=False)
cyl(1.72, -0.75, 0.40, 0.44, 0.17, oak, v=32, cap=2)
for a in (0.6, 2.7, 4.8): cyl(1.72 + math.cos(a) * 0.12, -0.75 + math.sin(a) * 0.12, 0, 0.4, 0.014, leg, v=10, cap=False)

# ---------- 前牆（y = D0）：門、書櫃、時鐘 ----------
GROUP[0] = 'front'; WEIGHT[0] = 0.5
mesh([(W1, D0, 0), (W0, D0, 0), (W0, D0, H), (W1, D0, H)], [(0, 1, 2, 3)], wall)
mesh([(W0, D0, H), (W0 - 0.1, D0 - 0.1, H), (W1 + 0.1, D0 - 0.1, H), (W1, D0, H)], [(0, 1, 2, 3)], white, weight=0.3)
WEIGHT[0] = 0.8
def onfront(x0, z0, x1, z1, d, m, bev=0.0, w=0.8): return box(x0, D0, z0, x1, D0 + d, z1, m, bev, skip='yz' if z0 < 0.01 else 'y', weight=w)
onfront(W0, 0, 0.42, 0.1, 0.018, trim); onfront(1.48, 0, W1, 0.1, 0.018, trim)
for a in ((0.42, 0, 0.5, 2.1), (1.4, 0, 1.48, 2.1), (0.42, 2.02, 1.48, 2.1)): onfront(*a, 0.035, trim, 0.004)
onfront(0.5, 0, 1.4, 2.02, 0.02, mat('#a9bfa0'))
for a in ((0.6, 1.15, 1.3, 1.9), (0.6, 0.18, 1.3, 0.98)): onfront(*a, 0.027, mat('#b6caae'), 0.004); onfront(a[0] + 0.06, a[1] + 0.06, a[2] - 0.06, a[3] - 0.06, 0.031, mat('#a9bfa0'), 0.003)
q = cyl(0, 0, 0, 0.05, 0.022, mat('#d9b45e'), v=18); q.rotation_euler = (-math.pi / 2, 0, 0); q.location = (0.57, D0 + 0.02, 1.02)
# 書櫃
bx0, bx1, bd, bh = -1.75, -0.65, 0.3, 1.72
box(bx0, D0, 0, bx0 + 0.03, D0 + bd, bh, oak, 0.003, skip='zy'); box(bx1 - 0.03, D0, 0, bx1, D0 + bd, bh, oak, 0.003, skip='zy'); mesh([(bx1, D0 + 0.01, 0.05), (bx0, D0 + 0.01, 0.05), (bx0, D0 + 0.01, bh), (bx1, D0 + 0.01, bh)], [(0, 1, 2, 3)], mat('#ead3a9'))
for z in (0.08, 0.5, 0.92, 1.32, bh - 0.03): box(bx0 + 0.03, D0, z, bx1 - 0.03, D0 + bd, z + 0.03, oak, 0.003, skip='yxX')
shelfbook = lambda a, b, c, d, m: box(a, D0 + 0.05, c, b, D0 + 0.23, d, m, skip='zy')
books(bx0 + 0.05, shelfbook, 1.35, 11, PAL[2:] + PAL[:2], bx1 - 0.4); books(bx0 + 0.45, shelfbook, 0.95, 14, PAL[4:] + PAL[:4], bx1 - 0.05); books(bx0 + 0.05, shelfbook, 0.53, 9, PAL, bx1 - 0.5)
box(bx0 + 0.07, D0 + 0.04, 0.95, bx0 + 0.36, D0 + 0.26, 1.13, mat('#e2b45e'), 0.008); box(bx1 - 0.42, D0 + 0.04, 0.53, bx1 - 0.08, D0 + 0.27, 0.74, mat('#c9705a'), 0.008)
box(bx0 + 0.07, D0 + 0.04, 0.11, bx0 + 0.5, D0 + 0.27, 0.36, mat('#d9c7a4'), 0.008); box(bx0 + 0.57, D0 + 0.04, 0.11, bx1 - 0.08, D0 + 0.27, 0.36, mat('#d9c7a4'), 0.008)
for i, xx in enumerate((bx1 - 0.3, bx1 - 0.15)): cyl(xx, D0 + 0.15, 1.35, 1.50 + 0.04 * i, 0.055, mat(['#dcbf91', '#efe3c4'][i]), v=22, cap=False); cyl(xx, D0 + 0.15, 1.50 + 0.04 * i, 1.52 + 0.04 * i, 0.057, mat('#b98a56'), v=22)
plant(bx0 + 0.3, D0 + 0.16, bh, 0.6, 14, '#e9e2d3')
# 時鐘 10:10
q = cyl(0, 0, 0, 0.03, 0.17, oak, v=40); q.rotation_euler = (-math.pi / 2, 0, 0); q.location = (-0.12, D0, 1.82)
def dface(x, z, r, d, m, v=36): mesh([(x - math.cos(2 * math.pi * i / v) * r, D0 + d, z + math.sin(2 * math.pi * i / v) * r) for i in range(v)], [tuple(range(v))], m, weight=1.2)
dface(-0.12, 1.82, 0.15, 0.0315, mat('#fffdf6'))
def hand(a, l, r):
    dx, dz = -math.sin(a) * l, math.cos(a) * l; nx, nz = math.cos(a) * r, math.sin(a) * r; x, z = -0.12, 1.82
    mesh([(x + nx, D0 + 0.0335, z + nz), (x - nx, D0 + 0.0335, z - nz), (x - nx + dx, D0 + 0.0335, z - nz + dz), (x + nx + dx, D0 + 0.0335, z + nz + dz)], [(0, 1, 2, 3)], ink, weight=1.2)
hand(-math.radians(305), 0.08, 0.006); hand(-math.radians(60), 0.12, 0.004)
for k in range(12): a = k * math.pi / 6; dface(-0.12 - math.sin(a) * 0.128, 1.82 + math.cos(a) * 0.128, 0.006 if k % 3 else 0.01, 0.033, ink, 8)

# ---------- 牆角的大盆栽 ----------
GROUP[0] = 'corner'; plant(W0 + 0.42, D1 - 0.42, 0, 1.75, 28, '#d98f66')

# ---------- 光 ----------
GROUP[0] = 'none'
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); S.collection.objects.link(sun); sun.data.energy = 7.5; sun.data.angle = 0.02; sun.data.color = (1, 0.93, 0.8); sun.rotation_euler = Vector((1.3, -0.2, -1.45)).to_track_quat('-Z', 'Y').to_euler()
S.world = bpy.data.worlds.new('w'); S.world.use_nodes = True; bg = S.world.node_tree.nodes['Background']; bg.inputs[0].default_value = (0.86, 0.93, 1, 1); bg.inputs[1].default_value = 0.9
for o in LOW:                       # 窗外的布景不擋太陽
    if o['g'] == 'left' and max((o.matrix_world @ Vector(c)).x for c in o.bound_box) < W0 - 0.13: o.visible_shadow = False; o.visible_diffuse = False
def area(loc, to, e, sz, c):
    l = bpy.data.lights.new('a', 'AREA'); l.energy = e; l.size = sz; l.color = c; o = bpy.data.objects.new('a', l); S.collection.objects.link(o); o.location = loc; o.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
box(W0 - 0.12, D0 - 0.1, H + 0.001, W1 + 0.1, D1 + 0.1, H + 0.05, wall, export=False, skip='')
for a in ((W0 - 0.12, D0 - 0.1, W1 + 0.1, D0 - 0.002), (W0 - 0.12, D1 + 0.002, W1 + 0.1, D1 + 0.1), (W1 + 0.002, D0 - 0.1, W1 + 0.1, D1 + 0.1)): box(a[0], a[1], 0.002, a[2], a[3], H, wall, export=False, skip='')   # 擋住牆外的光
for a in ((D0 - 0.1, wy0, 0, H), (wy1, D1 + 0.1, 0, H), (wy0, wy1, 0, wz0), (wy0, wy1, wz1, H)): box(W0 - 0.12, a[0], a[2], W0 - 0.002, a[1], a[3], wall, export=False, skip='')
area((0.1, -0.3, H - 0.02), (0.1, -0.3, 0), 44, 2.8, (1, 0.97, 0.92)); area((W0 + 0.2, 0.15, 1.7), (0.4, 0, 0.7), 20, 1.2, (1, 0.96, 0.9))
S.render.engine = 'CYCLES'; S.cycles.device = 'CPU'; S.cycles.samples = SAMPLES; S.cycles.max_bounces = 7; S.cycles.use_adaptive_sampling = False
S.view_settings.view_transform = 'Khronos PBR Neutral'; S.view_settings.exposure = 0.2; S.render.threads_mode = 'FIXED'; S.render.threads = 2

if '--shot' in sys.argv:            # 只看構圖：python3 make_room.py 16 0 資料夾 --shot 方位 仰角 距離
    k = sys.argv.index('--shot'); az, el, ds = (float(v) for v in sys.argv[k + 1:k + 4]); T = Vector((0, 0, 0.85))
    p = T + ds * Vector((math.sin(math.radians(az)) * math.cos(math.radians(el)), -math.cos(math.radians(az)) * math.cos(math.radians(el)), math.sin(math.radians(el))))
    hide = [g for g, c in (('back', p.y > D1), ('front', p.y < D0), ('left', p.x < W0), ('right', p.x > W1)) if c]
    for o in LOW:
        if o['g'] in hide or (o['g'] == 'corner' and ('back' in hide or 'left' in hide)): o.visible_camera = False
    for o in S.objects:
        if 'g' in o and o not in LOW and o not in HIGH: o.visible_camera = False
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); S.collection.objects.link(cam); S.camera = cam; cam.location = p; cam.rotation_euler = (T - p).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = 28.5; cam.data.sensor_fit = 'VERTICAL'; cam.data.sensor_height = 20.25
    floor.hide_render = True; S.cycles.use_denoising = True; S.render.resolution_x, S.render.resolution_y = 736, 414; S.render.filepath = f'{OUT}/shot_{int(az)}.png'; bpy.ops.render.render(write_still=True); sys.exit()

# ---------- 併成兩個物件：A 地板、地毯、桌子；B 四面牆與家具 ----------
# 每一組分開烘焙：右牆和地板另外用「旁邊的家具不遮光」烘一次，家具跟著牆收起來時才不會留下黑影
def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        at = o.data.attributes.new('grp', 'INT', 'FACE'); at.data.foreach_set('value', [NAMES.index(o['g'])] * len(o.data.polygons))
        at = o.data.attributes.new('wgt', 'FLOAT', 'FACE'); at.data.foreach_set('value', [o['w']] * len(o.data.polygons)); o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.ops.object.join(); o = bpy.context.object; o.name = name; return o
NAMES = ['core', 'back', 'left', 'right', 'front', 'corner']

def unwrap(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    while o.data.uv_layers: o.data.uv_layers.remove(o.data.uv_layers[0])
    o.data.uv_layers.new(name='uv')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    uv = o.data.uv_layers[0].data; w = [0.0] * len(o.data.polygons); o.data.attributes['wgt'].data.foreach_get('value', w)
    for p in o.data.polygons:
        for li in p.loop_indices: uv[li].uv = uv[li].uv * w[p.index]
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', margin_method='FRACTION', margin=3.5 / 2048, shape_method='AABB', scale=True); bpy.ops.object.mode_set(mode='OBJECT')

def bake(o, name, high=None):
    img = bpy.data.images.get(name) or bpy.data.images.new(name, SIZE, SIZE, float_buffer=True, alpha=False)
    for m in {s.material for s in o.material_slots if s.material}:
        nt = m.node_tree; t = nt.nodes.get('BAKE') or nt.nodes.new('ShaderNodeTexImage'); t.name = 'BAKE'; t.image = img; nt.nodes.active = t
    bpy.ops.object.select_all(action='DESELECT')
    for q in high or []: q.select_set(True)
    o.select_set(True); bpy.context.view_layer.objects.active = o
    k = dict(type='COMBINED', pass_filter={'DIRECT', 'INDIRECT', 'DIFFUSE', 'EMIT'}, margin=max(1, round(3 * SIZE / 2048)), margin_type='EXTEND', use_clear=False)
    if high: k.update(use_selected_to_active=True, cage_extrusion=0.01, max_ray_distance=0.05)
    bpy.ops.object.bake(**k); return img

core = [o for o in LOW if o['g'] == 'core']; rest = [o for o in LOW if o['g'] != 'core']
# 地板要另外從高模烘焙，但和桌子共用同一張貼圖：先併在一起攤平，再拆開
objA = join(core, 'A'); unwrap(objA); objB = join(rest, 'B'); unwrap(objB)
def split(o, want):             # 把符合條件的面拆成另一個物件，貼圖位置不變
    flags = [want(p) for p in o.data.polygons]; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT'); bpy.ops.object.mode_set(mode='OBJECT')
    for p, f in zip(o.data.polygons, flags): p.select = f
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.separate(type='SELECTED'); bpy.ops.object.mode_set(mode='OBJECT')
    return [q for q in bpy.context.selected_objects if q is not o][0]
fl = split(objA, lambda p: abs(p.center.z - 0.0005) < 1e-5 and p.area > 5); rw = split(objB, lambda p: abs(p.center.x - W1) < 1e-4 and p.area > 5)
SETS = {}
for k, g in enumerate(NAMES[1:], 1):
    if g != NAMES[-1]: at = objB.data.attributes['grp'].data; SETS[g] = split(objB, lambda p, at=at, k=k: at[p.index].value == k)
SETS[NAMES[-1]] = objB
import time; t0 = time.time()
def see(objs, on):
    for o in objs: o.visible_diffuse = o.visible_shadow = on
bpy.ops.object.select_all(action='DESELECT')          # 木板併成一個物件，否則烘焙會一片一片重來
for o in HIGH: o.select_set(True)
bpy.context.view_layer.objects.active = HIGH[0]; bpy.ops.object.join(); HIGH = [bpy.context.object]
bake(fl, 'A', HIGH); print('floor', round(time.time() - t0), flush=True)
see(SETS.values(), False); bake(fl, 'F', HIGH); print('floor2', round(time.time() - t0), flush=True); see(SETS.values(), True); fl.hide_render = True
bake(objA, 'A'); print('A', round(time.time() - t0), flush=True)
see([SETS['back'], SETS['corner']], False); bake(rw, 'B'); see([SETS['back'], SETS['corner']], True)
for g, o in SETS.items(): bake(o, 'B'); print(g, round(time.time() - t0), flush=True)
np.save(f'{OUT}/F.npy', np.array(bpy.data.images['F'].pixels[:], dtype=np.float32).reshape(SIZE, SIZE, 4)[:, :, :3])
m = fl.data; uv = m.uv_layers[0].data; json.dump([[list(m.vertices[v].co)[:2], list(uv[l].uv)] for p in m.polygons for l, v in zip(p.loop_indices, p.vertices)], open(f'{OUT}/F.json', 'w'))
np.save(f'{OUT}/A.npy', np.array(bpy.data.images['A'].pixels[:], dtype=np.float32).reshape(SIZE, SIZE, 4)[:, :, :3]); np.save(f'{OUT}/B.npy', np.array(bpy.data.images['B'].pixels[:], dtype=np.float32).reshape(SIZE, SIZE, 4)[:, :, :3])

# ---------- 輸出模型：座標用 int16（公釐的十分之一），貼圖座標用 uint16 ----------
verts = {}; order = []; tri = {}
for atlas, o in ((0, objA), (0, fl), (1, rw), *((1, o) for o in SETS.values())):
    m = o.data; m.calc_loop_triangles(); uv = m.uv_layers[0].data; g = [0] * len(m.polygons); m.attributes['grp'].data.foreach_get('value', g)
    for t in m.loop_triangles:
        ids = []
        for li, vi in zip(t.loops, t.vertices):
            c = m.vertices[vi].co; k = (atlas, round(c.x * 10000 / 2), round(c.y * 10000 / 2), round(c.z * 10000 / 2), round(uv[li].uv.x * 65535), round(uv[li].uv.y * 65535))
            if k not in verts: verts[k] = len(order); order.append(k)
            ids.append(verts[k])
        tri.setdefault((atlas, g[t.polygon_index]), []).extend(ids)
vb = b''.join(struct.pack('<hhhhHH', k[1], k[2], k[3], 0, max(0, min(65535, k[4])), max(0, min(65535, k[5]))) for k in order)
parts = []; ib = []
for (a, g), ids in sorted(tri.items()): parts.append({'atlas': a, 'group': NAMES[g], 'start': len(ib), 'count': len(ids)}); ib += ids
head = json.dumps({'verts': len(order), 'index': len(ib), 'unit': 0.0002, 'parts': parts, 'room': [W0, W1, D0, D1, H], 'table': [tw, td, TZ]}).encode(); head += b' ' * (-len(head) % 4)
open(f'{OUT}/room.bin', 'wb').write(struct.pack('<I', len(head)) + head + vb + struct.pack(f'<{len(ib)}I', *ib))
print('verts', len(order), 'tris', len(ib) // 3, parts)
