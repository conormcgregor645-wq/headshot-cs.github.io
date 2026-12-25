"""Карточки эффектов убийства: python3 render.py <эффект,эффект|all> <папка> [сэмплы] -> <папка>/<эффект>.webp (960x760). Нужны bpy, opencv, Pillow."""
import sys, os, math, random
import bpy, numpy as np, cv2
from mathutils import Vector
from PIL import Image
pi, tau, sin, cos = math.pi, math.tau, math.sin, math.cos
W, H = 960, 760


def lin(h):
    v = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in v] + [1]


def mat(color, emit=0., metal=0., rough=.3, trans=0., base=None):
    m = bpy.data.materials.new("m"); m.use_nodes = True; I = m.node_tree.nodes["Principled BSDF"].inputs
    I["Base Color"].default_value = lin(base or color); I["Metallic"].default_value = metal; I["Roughness"].default_value = rough
    I["Transmission Weight"].default_value = trans; I["IOR"].default_value = 1.35
    I["Emission Color"].default_value = lin(color); I["Emission Strength"].default_value = emit
    return m


def put(o, m, smooth=False):
    o.data.materials.append(m)
    if smooth and hasattr(o.data, "polygons"):
        for p in o.data.polygons: p.use_smooth = True
    return o


def link(name, d):
    o = bpy.data.objects.new(name, d); bpy.context.collection.objects.link(o); return o


def last(): return bpy.context.object


def bevel(o, w):
    if w: b = o.modifiers.new("b", "BEVEL"); b.width = w; b.segments = 3
    return o


def mesh(vs, fs, m, bev=0., smooth=False):
    d = bpy.data.meshes.new("x"); d.from_pydata([tuple(v) for v in vs], [], fs); d.update()
    return bevel(put(link("x", d), m, smooth), bev)


def tube(pts, r, m, radii=None, cyc=False):
    c = bpy.data.curves.new("c", "CURVE"); c.dimensions = "3D"; c.bevel_depth = r; c.bevel_resolution = 5; c.use_fill_caps = True
    s = c.splines.new("POLY"); s.points.add(len(pts) - 1); s.use_cyclic_u = cyc
    for i, p in enumerate(pts): s.points[i].co = (*p, 1); s.points[i].radius = radii[i] if radii else 1
    c.materials.append(m); return link("c", c)


def extr(poly, d, m, loc=(0, 0, 0), bev=.05):  # плоская фигура (x,z) с толщиной d
    c = bpy.data.curves.new("e", "CURVE"); c.dimensions = "2D"; c.fill_mode = "BOTH"; c.extrude = d / 2; c.bevel_depth = bev; c.bevel_resolution = 4
    s = c.splines.new("POLY"); s.points.add(len(poly) - 1); s.use_cyclic_u = True
    for i, p in enumerate(poly): s.points[i].co = (p[0], p[1], 0, 1)
    c.materials.append(m); o = link("e", c); o.rotation_euler = (pi / 2, 0, 0); o.location = loc; return o


def smoothpoly(ctrl, k=14):  # замкнутый Catmull-Rom
    n = len(ctrl); out = []
    for i in range(n):
        a, b, c, d = [np.array(ctrl[(i + j) % n], float) for j in (-1, 0, 1, 2)]
        for t in np.linspace(0, 1, k, endpoint=False):
            out.append(tuple(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)))
    return out


def torus(R, r, m, loc=(0, 0, 0), rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=96, minor_segments=20, location=loc, rotation=rot); return put(last(), m, True)


def ball(r, m, loc):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=32, ring_count=16); return put(last(), m, True)


def box(s, m, loc, bev=0.):
    x, y, z = [v / 2 for v in s]
    vs = [(a * x, b * y, c * z) for c in (-1, 1) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    o = mesh(vs, [(3, 2, 1, 0), (4, 5, 6, 7)] + [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)], m, bev); o.location = loc; return o


def crystal(p, d, h, r, m, n=6):  # гранёный кристалл вдоль d
    z = Vector(d).normalized(); x = z.orthogonal().normalized(); y = z.cross(x); p = Vector(p); vs = [p]
    for t, k in ((.12, .8), (.68, 1.)): vs += [p + z * h * t + (x * cos(i * tau / n) + y * sin(i * tau / n)) * r * k for i in range(n)]
    vs.append(p + z * h); f = []
    for i in range(n):
        j = (i + 1) % n; f += [(0, 1 + j, 1 + i), (1 + i, 1 + j, 1 + n + j, 1 + n + i), (1 + n + i, 1 + n + j, 2 * n + 1)]
    return mesh(vs, f, m, min(.012, r * .15))


def flake(R, m, m2, loc=(0, 0, 0), rot=(0, 0, 0), k=1.):
    root = link("r", None)
    for i in range(6):
        a = i * tau / 6 + pi / 6; d = Vector((cos(a), 0, sin(a)))
        L = [crystal((0, 0, 0), d, R, .085 * k, m), crystal(d * R * .1, d, R * .3, .13 * k, m2)]
        for t, l in ((.42, .36), (.66, .27)):
            for s in (-1, 1): b = a + s * pi / 3; L.append(crystal(d * R * t, (cos(b), 0, sin(b)), R * l, .055 * k, m))
        for o in L: o.parent = root
    root.location = loc; root.rotation_euler = rot


def dust(cols, n, spread=(2.6, 1.4, 2.6), c=(0, 0, 1.6), size=(.007, .022), kind="ball", emit=3):
    ms = [mat(x, emit) for x in cols]
    for i in range(n):
        p = [c[j] + (random.random() * 2 - 1) * spread[j] for j in range(3)]; p[1] = max(-.5, p[1]); p[2] = max(.05, p[2]); s = random.uniform(*size)
        if kind == "ball": bpy.ops.mesh.primitive_ico_sphere_add(radius=s, subdivisions=2, location=p)
        else: bpy.ops.mesh.primitive_cube_add(size=s * 2, location=p, rotation=[random.random() * 6 for _ in range(3)])
        put(last(), random.choice(ms))


def light(col, power, loc, size=2., tgt=(0, 0, 1.5)):
    l = bpy.data.lights.new("l", "AREA"); l.color = lin(col)[:3]; l.energy = power; l.size = size; o = link("l", l); o.location = loc; o.visible_camera = False; o.visible_glossy = col == "#ffffff"  # цветные лампы не должны отражаться в полу
    o.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


GOLD = dict(color="#ffb52e", base="#ffb63c", metal=1, rough=.18)


def spark():
    m, w = mat("#ffb12a", 3), mat("#fff2c4", 6)
    for i in range(90):
        z = random.uniform(-.9, 1); a = random.random() * tau; r = math.sqrt(1 - z * z); d = Vector((r * cos(a), r * sin(a) * .8, z)); L = random.uniform(.7, 1.75) * (1.1 if z > 0 else .75); q = random.uniform(.18, .45)
        pts = [Vector((0, 0, 1.6)) + d * L * (q + (1 - q) * t) + Vector((0, 0, -.28 * (t * L) ** 2)) for t in np.linspace(0, 1, 8)]
        tube(pts, .024, random.choice((m, m, w)), [.15 + .95 * t for t in np.linspace(0, 1, 8)]); ball(.035, w, pts[-1])
    ball(.24, w, (0, 0, 1.6)); dust(["#ffcf5a", "#ff8a1f"], 90)


def bolt():
    P = [(.25, 1.55), (-.62, .12), (-.08, .12), (-.42, -1.45), (.72, .42), (.12, .42), (.66, 1.55)]
    extr(P, .3, mat("#5fd4ff", 1.3, .2, .15, base="#bdf1ff"), (0, 0, 1.65), .06); extr([(x * 1.12, z * 1.07) for x, z in P], .1, mat("#1c7dff", 2.2), (0, .24, 1.65), .05)
    m = mat("#9fe6ff", 5)
    for s in range(9):
        a = random.random() * tau; p = Vector((cos(a) * .4, sin(a) * .3, random.uniform(.3, 2.7))); pts = [p]
        for _ in range(7): p = p + Vector((cos(a) * .2, sin(a) * .1, 0)) + Vector([random.uniform(-.16, .16) for _ in range(3)]); pts.append(p)
        tube(pts, .016, m, [1.4 - .17 * i for i in range(8)])
    torus(1.35, .022, m, (0, 0, .04)); torus(1.75, .012, m, (0, 0, .03)); dust(["#7fdcff", "#2f8dff"], 60)


def conf():
    ms = [mat(c, .55, 0, .3) for c in ("#ff4f7b", "#ffd23f", "#3fd4ff", "#8d6bff", "#5fe08a", "#ff8b3d")]
    for i in range(150):
        a = random.random() * tau; t = random.random() ** .6; r = t * 2.1; w, l, k = random.uniform(.06, .11), random.uniform(.12, .22), random.uniform(2, 7); vs = []
        for u in np.linspace(-l, l, 7): vs += [(-w, u, .05 * cos(u * k * 2)), (w, u, .05 * cos(u * k * 2))]
        o = mesh(vs, [(2 * j, 2 * j + 1, 2 * j + 3, 2 * j + 2) for j in range(6)], random.choice(ms), 0, True)
        o.location = (r * cos(a), r * sin(a) * .6 - .1, .5 + 2.3 * t * random.uniform(.35, 1.1)); o.rotation_euler = [random.random() * 6 for _ in range(3)]
    for i in range(9):
        a = i * tau / 9 + .2
        pts = [Vector((cos(a) * t * 1.7, sin(a) * t * .9, .35 + 2.7 * t - 1.25 * t * t)) + Vector((cos(t * 26), sin(t * 26), 0)) * .085 * (t + .2) for t in np.linspace(0, 1, 46)]
        tube(pts, .026, ms[i % 6])
    ball(.17, mat("#fff3cf", 5), (0, 0, .45)); dust(["#fff0b8"], 45)


def ring():
    g, e = mat(**GOLD), mat("#ffc23d", 4)
    torus(1.18, .16, g, (0, 0, 1.6), (1.2, .18, 0)); torus(1.62, .03, e, (0, 0, 1.6), (1.36, -.32, 0)); torus(.72, .05, g, (0, 0, 1.6), (1.0, .5, 0)); ball(.2, mat("#fff0c0", 6), (0, 0, 1.6))
    torus(1.5, .018, e, (0, 0, .03)); dust(["#ffd667", "#ff9d1f"], 80)


def frost():
    flake(1.45, mat("#4cc4ff", .55, 0, .06, .35, "#c9f2ff"), mat("#c9f4ff", 2.2), (0, 0, 1.62), (.1, .0, .32))
    s = mat("#8fe0ff", 1.4), mat("#ffffff", 2)
    flake(.36, *s, (-1.7, .5, 2.5), (.4, .3, .5), .4); flake(.3, *s, (1.65, .3, .8), (.2, .6, .2), .4)
    torus(1.3, .014, mat("#9fe6ff", 4), (0, 0, .03)); dust(["#dff6ff", "#7fd8ff"], 110)


FLAME = [(-.05, -1.25), (-.72, -1.02), (-1.0, -.35), (-.82, .3), (-.52, .62), (-.5, .1), (-.2, .55), (-.22, 1.1), (.12, 1.75), (.3, 1.05), (.62, .6), (.72, .92), (.98, .2), (1.0, -.4), (.68, -1.02)]


def fire():
    for k, dy, dz, c, e, d in ((1., .22, 1.42, "#ff2f0a", 1.7, .24), (.76, .02, 1.2, "#ff7a14", 2.2, .22), (.5, -.2, .96, "#ffc02e", 2.8, .2), (.27, -.4, .72, "#fff0b0", 4.5, .16)):
        extr(smoothpoly([(x * k, z * k) for x, z in FLAME]), d, mat(c, e, 0, .3), (0, dy, dz), .07)
    for i in range(8):
        k = random.uniform(.05, .13); extr(smoothpoly([(a * k, b * k * 1.2) for a, b in FLAME]), .03, mat("#ff8a1f", 3), (random.uniform(-1.4, 1.4), random.uniform(-.4, .5), random.uniform(1.6, 3)), .01)
    dust(["#ff9a2a", "#ff4a12", "#ffd35a"], 120, (1.9, .9, 1.9), (0, 0, 1.7))


def tornado():
    ms = [mat("#d8ff4a", 2.4), mat("#8fe83a", 1.8), mat("#f8ffd0", 4)]
    for j in range(5):
        pts, rr = [], []
        for t in np.linspace(0, 1, 130):
            r = .1 + 1.45 * t ** 1.5; a = j * tau / 5 + t * 15; pts.append((r * cos(a) + .16 * sin(t * 5), r * sin(a) * .8, .1 + 2.8 * t)); rr.append((.35 + t) * (1 - .6 * t ** 8))
        tube(pts, .05 if j % 2 else .032, ms[j % 3], rr)
    for r in (.7, 1.15, 1.6): torus(r, .014, ms[1], (0, 0, .03))
    dust(["#e9ff8a", "#a3ea3f"], 90, (2, 1.2, 1.7)); dust(["#c9f06a"], 26, (1.8, 1, 1.5), size=(.02, .05), kind="cube", emit=1.2)


def star():
    P = [((1.5 if i % 2 == 0 else .66) * sin(i * pi / 5), (1.5 if i % 2 == 0 else .66) * cos(i * pi / 5)) for i in range(10)]
    vs = [(x, 0, z) for x, z in P] + [(0, -.5, 0), (0, .5, 0)]
    o = mesh(vs, [(i, (i + 1) % 10, 10) for i in range(10)] + [((i + 1) % 10, i, 11) for i in range(10)], mat(**GOLD, emit=.12), .03); o.location = (0, 0, 1.62); o.rotation_euler = (0, .1, .28)
    e = mat("#ffd23f", 4); t = tube([Vector((x * 1.17, .3, z * 1.17)) for x, z in P], .026, e, cyc=True); t.location = (0, 0, 1.62); t.rotation_euler = (0, .1, .28)
    for r in (1.2, 1.7): torus(r, .016, e, (0, 0, .03))
    dust(["#ffe07a", "#ffa726"], 90)


def rainbow():
    for i, c in enumerate(["#ff2f3f", "#ff8a1f", "#ffe02e", "#3fdc5a", "#2f9bff", "#9a4dff"]):
        r = 2.0 - i * .205; tube([(r * cos(a), 0, .05 + r * sin(a) * 1.18) for a in np.linspace(0, pi, 72)], .1, mat(c, 1.25, 0, .2))
    w = mat("#f4f8ff", .5, 0, .6)
    for s in (-1, 1):
        for i in range(8): ball(random.uniform(.2, .36), w, (s * 1.5 + random.uniform(-.55, .55), random.uniform(-.38, .1), random.uniform(.1, .34)))
    dust(["#ffffff", "#ffd0f0", "#bfe4ff"], 80)


def nova():
    c = Vector((0, 0, 1.6)); ball(.5, mat("#ffd9ff", 5), c); m, v = mat("#f04dff", 2.8), mat("#8a3dff", 2.2)
    torus(1.42, .06, m, c, (1.28, .22, 0)); torus(1.75, .022, v, c, (1.28, .22, 0)); torus(1.1, .018, v, c, (1.28, .22, 0))
    for i in range(46):
        z = random.uniform(-1, 1); a = random.random() * tau; r = math.sqrt(1 - z * z); d = Vector((r * cos(a), r * sin(a), z)); tube([c + d * .5, c + d * random.uniform(.85, 1.5)], .04, random.choice((m, v)), [1.3, .05])
    dust(["#ff9dff", "#a96bff"], 130, (2.4, 1.3, 1.6))


def storm():
    i1, i2, w = mat("#7fdcff", 2), mat("#58f0d0", 1.8), mat("#f3fcff", 3.4)
    for j in range(8):
        a0 = random.random() * tau; R = random.uniform(.9, 1.85); z = random.uniform(.35, 2.3)
        pts = [((R + .25 * t) * cos(a0 + t * 3.4), (R + .25 * t) * sin(a0 + t * 3.4) * .75, z + .5 * t) for t in np.linspace(0, 1, 50)]
        tube(pts, .045, (i1, i2, w)[j % 3], [max(.04, sin(pi * t)) for t in np.linspace(0, 1, 50)])
    flake(.85, mat("#8fe0ff", .9, 0, .06, .3, "#d9f7ff"), w, (0, 0, 1.6), (.15, .1, .35), .8)
    for i in range(7): flake(random.uniform(.12, .22), w, w, (random.uniform(-1.9, 1.9), random.uniform(-.6, .9), random.uniform(.5, 2.9)), [random.random() * 2 for _ in range(3)], .3)
    dust(["#ffffff", "#bfeeff"], 170, (2.4, 1.4, 1.7), size=(.009, .028))


def signal():
    P = [(-1.95, 0), (-1.2, 0), (-1.0, .2), (-.78, 0), (-.5, 0), (-.32, -.36), (0, 1.2), (.36, -.95), (.58, 0), (.95, 0), (1.15, .28), (1.36, 0), (1.95, 0)]
    m = mat("#3affc0", 3); tube([(x, 0, z + 1.55) for x, z in P], .07, m); tube([(x, .35, z * .8 + 1.55) for x, z in P], .022, mat("#1fae86", 1.6))
    for r, q in ((1.5, .03), (1.1, .016), (1.85, .012)): torus(r, q, m, (0, 0, .04))
    ball(.11, mat("#eafff7", 7), (1.95, 0, 1.55)); dust(["#8fffe0", "#2fdca6"], 70)


def torii():
    r, k, e = mat("#ff2a16", .4, 0, .3, base="#e0200f"), mat("#1a0d0b", 0, 0, .35), mat("#ffb347", 4)
    bpy.ops.mesh.primitive_cylinder_add(radius=1.22, depth=.05, location=(0, .9, 1.65), rotation=(pi / 2, 0, 0), vertices=96); put(last(), mat("#ff5a1f", 1.7)); torus(1.36, .024, e, (0, .9, 1.65), (pi / 2, 0, 0))
    for s in (-1, 1):
        tube([(s * 1.02, 0, 0), (s * .9, 0, 2.4)], .12, r); bpy.ops.mesh.primitive_cylinder_add(radius=.19, depth=.26, location=(s * 1.02, 0, .13)); put(last(), k)
    box((2.5, .15, .17), r, (0, 0, 1.92), .02); box((.24, .13, .36), k, (0, 0, 2.17), .02); box((.15, .02, .24), e, (0, -.075, 2.17))
    for dz, w, h, d, m in ((2.42, 1.42, .17, .26, r), (2.6, 1.66, .12, .38, k)):
        vs, f = [], []
        for x in np.linspace(-1, 1, 25):
            z = dz + .24 * abs(x) ** 2.6; vs += [(x * w, -d / 2, z), (x * w, d / 2, z), (x * w, d / 2, z + h), (x * w, -d / 2, z + h)]
        for i in range(24): a = 4 * i; f += [(a + q, a + (q + 1) % 4, a + 4 + (q + 1) % 4, a + 4 + q) for q in range(4)]
        mesh(vs, f + [(0, 3, 2, 1), (96, 97, 98, 99)], m, .015)
    dust(["#ff9a5a", "#ff4a2a"], 80)


def shard():
    ms = [mat("#35c8ff", .5, 0, .05, .3, "#bdf0ff"), mat("#66e4ff", 1.1, 0, .08, 0, "#e6fbff"), mat("#1d8bff", .8, 0, .08, .2, "#7fd0ff")]
    crystal((0, 0, .05), (.05, 0, 1), 2.85, .46, ms[0])
    for i in range(9): a = i * tau / 9 + .3; h = random.uniform(1.1, 2.1); crystal((cos(a) * .22, sin(a) * .22, .02), (cos(a) * .62, sin(a) * .5, 1), h, h * .14, ms[i % 3])
    for i in range(14): crystal((random.uniform(-1.9, 1.9), random.uniform(-.6, .8), random.uniform(.5, 2.9)), [random.uniform(-1, 1) for _ in range(3)], random.uniform(.16, .34), .05, ms[1], 5)
    torus(1.5, .016, mat("#8fe9ff", 4), (0, 0, .03)); dust(["#c9f6ff", "#5fd8ff"], 80)


def claw():
    m, w = mat("#a8ff2a", 2.3), mat("#f4ffd8", 5); T = np.linspace(0, 1, 40)
    for j in (-1, 0, 1):
        pts = [(-1.15 + 2.3 * t + j * .62 - .5 * sin(t * pi), -.3 * sin(t * pi), 2.75 - 2.4 * t + j * .2) for t in T]; q = [max(.03, max(0, sin(pi * min(1, t * 1.02))) ** .75) * (1.15 if j == 0 else .9) for t in T]
        tube(pts, .15, m, q); tube([(x, y - .13, z) for x, y, z in pts], .045, w, q)
    dust(["#d6ff7a", "#8be02a"], 90); dust(["#b9ff4a"], 30, (1.7, .8, 1.4), size=(.02, .05), kind="cube", emit=2)


def helix():
    a, b, r = mat("#b56bff", 2.2), mat("#4fdcff", 2.2), mat("#efe2ff", 1.6); T = np.linspace(0, 1, 110)
    f = lambda t, s: Vector((.78 * cos(t * 9.2 + s), .78 * sin(t * 9.2 + s), .12 + 2.8 * t))
    tube([f(t, 0) for t in T], .095, a); tube([f(t, pi) for t in T], .095, b)
    for t in np.linspace(.04, .96, 17): tube([f(t, 0), f(t, pi)], .026, r); ball(.12, a, f(t, 0)); ball(.12, b, f(t, pi))
    torus(1.25, .016, a, (0, 0, .03)); torus(1.6, .012, b, (0, 0, .03)); dust(["#d0a6ff", "#8fe6ff"], 90)


def regal():
    g = mat(**GOLD, emit=.06); n, R, K, vs, f = 8, 1.12, 128, [], []
    for i in range(K + 1):
        a = i * tau / K; u = (i / K * n) % 1; top = .5 + .95 * (1 - abs(2 * u - 1)) ** 1.25; k = 1 + .26 * top
        for rr in (1, .93): vs += [(R * rr * cos(a), R * rr * sin(a), 0), (R * rr * k * cos(a), R * rr * k * sin(a), top)]
    for i in range(K): a, b = 4 * i, 4 * i + 4; f += [(a, b, b + 1, a + 1), (a + 3, b + 3, b + 2, a + 2), (a + 1, b + 1, b + 3, a + 3), (a + 2, b + 2, b, a)]
    z0 = .8; o = mesh(vs, f, g, 0, True); o.location = (0, 0, z0)
    for z, q in ((.03, .09), (.37, .045)): torus(R * (1 + z * .26), q, g, (0, 0, z0 + z))
    gems = [mat("#ff2f55", 1.2, 0, .05), mat("#39c6ff", 1.2, 0, .05)]
    for i in range(n):
        a = (i + .5) * tau / n; k = R * (1 + .26 * 1.45); ball(.1, g, (k * cos(a), k * sin(a), z0 + 1.5)); ball(.085, gems[i % 2], (1.17 * cos(a), 1.17 * sin(a), z0 + .2))
    e = mat("#ffc23d", 4); torus(1.5, .02, e, (0, 0, .03)); torus(1.15, .012, e, (0, 0, .03)); dust(["#ffe08a", "#ffa726"], 80)


FX = {"spark": "#ff9a1f", "bolt": "#2f9bff", "conf": "#ff4f9a", "ring": "#ffa51f", "frost": "#3fbcff", "fire": "#ff4a12", "tornado": "#9be03a", "star": "#ffb21f", "rainbow": "#8a5cff",
      "nova": "#c23dff", "storm": "#4fd0e8", "signal": "#1fe0a0", "torii": "#ff3a1c", "shard": "#2fc0ff", "claw": "#9dff2a", "helix": "#9a5cff", "regal": "#ffa51f"}


def scene(k, out, spp):
    bpy.ops.wm.read_factory_settings(use_empty=True); random.seed(k); S = bpy.context.scene; c = FX[k]; d = lin(c)
    w = bpy.data.worlds.new("w"); S.world = w; w.use_nodes = True; b = w.node_tree.nodes.get("Background") or w.node_tree.nodes.new("ShaderNodeBackground")
    b.inputs[0].default_value = d; b.inputs[1].default_value = .035
    # пол тёмный и мокрый, отражает фигуру; сзади цветное сияние
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -.02)); put(last(), mat("#000000", 0, 0, .16, base="#0b0c10"))
    m = bpy.data.materials.new("bg"); m.use_nodes = True; N = m.node_tree; N.nodes.clear(); L = N.links.new
    tc, mp, gr, rp, em, ou = [N.nodes.new("ShaderNode" + x) for x in ("TexCoord", "Mapping", "TexGradient", "ValToRGB", "Emission", "OutputMaterial")]
    gr.gradient_type = "SPHERICAL"; mp.inputs["Scale"].default_value = (.17, .23, 1)
    for a, z in ((tc.outputs["Object"], mp.inputs[0]), (mp.outputs[0], gr.inputs[0]), (gr.outputs[0], rp.inputs[0]), (rp.outputs[0], em.inputs[0]), (em.outputs[0], ou.inputs[0])): L(a, z)
    rp.color_ramp.elements[0].color = [x * .02 + .001 for x in d[:3]] + [1]; rp.color_ramp.elements[1].color = [x * .2 for x in d[:3]] + [1]; rp.color_ramp.interpolation = "EASE"
    bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 5.5, 2.1), rotation=(pi / 2, 0, 0)); put(last(), m)
    light("#ffffff", 190, (-3.2, -4, 5), 2.5); light(c, 420, (3.6, 1.6, 3.4), 2); light(c, 300, (-3.6, 2, 1.6), 2)
    globals()[k]()
    cam = bpy.data.cameras.new("c"); cam.lens = 50; o = link("c", cam); o.location = (0, -8.6, 2.5); o.rotation_euler = (Vector((0, 0, 1.2)) - o.location).to_track_quat("-Z", "Y").to_euler(); S.camera = o
    S.render.engine = "CYCLES"; S.cycles.device = "CPU"; S.cycles.samples = spp; S.cycles.use_denoising = True; S.cycles.max_bounces = 6; S.cycles.sample_clamp_indirect = 4
    S.render.resolution_x, S.render.resolution_y = W, H; S.view_settings.view_transform = "Standard"; S.render.image_settings.file_format = "PNG"
    p = os.path.join(out, k + "_raw.png"); S.render.filepath = p; bpy.ops.render.render(write_still=True)
    im = cv2.imread(p); q = cv2.resize(cv2.subtract(im, (70, 70, 70, 0)), (W // 4, H // 4), interpolation=cv2.INTER_AREA)
    for s, g in ((3, .34), (10, .32), (28, .28)): im = cv2.add(im, cv2.resize(cv2.convertScaleAbs(cv2.GaussianBlur(q, (0, 0), s), alpha=g), (W, H), interpolation=cv2.INTER_CUBIC))
    Image.fromarray(im[:, :, ::-1]).save(os.path.join(out, k + ".webp"), quality=84, method=6); os.remove(p); print("OK", k, flush=True)


if __name__ == "__main__":
    ks = list(FX) if sys.argv[1] == "all" else sys.argv[1].split(","); os.makedirs(sys.argv[2], exist_ok=True)
    for k in ks: scene(k, sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 64)
