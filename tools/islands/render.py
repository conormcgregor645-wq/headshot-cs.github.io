"""Рендер островов карт: python3 render.py <ключ|all> [ширина] [сэмплы] [папка]. Нужен пакет bpy (pip install bpy)."""
import bpy, bmesh, math, random, sys
from mathutils import Vector, Matrix, noise
import maps
keys = list(maps.M) if sys.argv[1] == "all" else sys.argv[1].split(",")
W, SMP, OUT = int((sys.argv + [0, 0, "1536"])[2] if len(sys.argv) > 2 else 1536), int(sys.argv[3] if len(sys.argv) > 3 else 96), sys.argv[4] if len(sys.argv) > 4 else "/tmp"
lin = lambda v: v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
rgb = lambda c: tuple(lin((c >> s & 255) / 255) for s in (16, 8, 0)) + (1,)
P = lambda x, y, z: Vector((x, -z, y))

def mat(c, kind, cache={}):
    k = (c, kind)
    if k in cache and cache[k].name in bpy.data.materials: return cache[k]
    m = bpy.data.materials.new(f"{kind}-{c:06x}"); cache[k] = m; m.use_nodes = True
    t = m.node_tree; N, L = t.nodes, t.links; bs = N["Principled BSDF"]
    col = rgb(c); bs.inputs["Base Color"].default_value = col
    rough = dict(plaster=.88, stone=.92, wood=.7, metal=.42, tile=.65, panel=.55, corr=.5, glass=.12, water=.06, concrete=.9, moss=1, brick=.9, leaf=.6, rock=.95, fire=1).get(kind, .8)
    bs.inputs["Roughness"].default_value = rough
    if kind == "metal": bs.inputs["Metallic"].default_value = .35
    co = N.new("ShaderNodeTexCoord")
    def nz(sc, det=6, rough_=.6):
        n = N.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = sc; n.inputs["Detail"].default_value = det; n.inputs["Roughness"].default_value = rough_; L.new(co.outputs["Object"], n.inputs["Vector"]); return n
    def ramp(src, a, b, p0=.35, p1=.7):
        r = N.new("ShaderNodeValToRGB"); r.color_ramp.elements[0].position = p0; r.color_ramp.elements[1].position = p1; r.color_ramp.elements[0].color = a; r.color_ramp.elements[1].color = b; L.new(src, r.inputs["Fac"]); return r
    dk = lambda f: tuple(v * f for v in col[:3]) + (1,)
    if kind in ("fire",) or (kind == "glass" and sum(col[:3]) > 1.2):
        bs.inputs["Emission Color"].default_value = col; bs.inputs["Emission Strength"].default_value = 9 if kind == "fire" else 2.2; return m
    if kind == "glass": return m
    if kind == "water":
        n = nz(5, 3); b = N.new("ShaderNodeBump"); b.inputs["Strength"].default_value = .25; L.new(n.outputs[0], b.inputs["Height"]); L.new(b.outputs[0], bs.inputs["Normal"])
        L.new(ramp(nz(1.4).outputs[0], dk(.55), dk(1.25)).outputs[0], bs.inputs["Base Color"]); return m
    big = nz(1.7, 8, .65); r = ramp(big.outputs[0], dk(.66), dk(1.14), .32, .68)
    out, h = r.outputs[0], nz(14, 8, .7).outputs[0]; strength, dist = .35, .03
    if kind in ("stone", "brick"):
        br = N.new("ShaderNodeTexBrick"); br.inputs["Scale"].default_value = 1; br.inputs["Mortar Size"].default_value = .012 if kind == "stone" else .008
        br.inputs["Brick Width"].default_value = .42 if kind == "stone" else .2; br.inputs["Row Height"].default_value = .2 if kind == "stone" else .075
        br.inputs["Color1"].default_value = (1, 1, 1, 1); br.inputs["Color2"].default_value = (.74, .74, .74, 1); br.inputs["Mortar"].default_value = (.36, .33, .3, 1)
        # раскладка по высоте и по длине стены
        sp = N.new("ShaderNodeSeparateXYZ"); L.new(co.outputs["Object"], sp.inputs[0]); ad = N.new("ShaderNodeMath"); L.new(sp.outputs[0], ad.inputs[0]); L.new(sp.outputs[1], ad.inputs[1]); cb = N.new("ShaderNodeCombineXYZ"); L.new(ad.outputs[0], cb.inputs[0]); L.new(sp.outputs[2], cb.inputs[1]); L.new(cb.outputs[0], br.inputs["Vector"])
        mx = N.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"; mx.inputs["Factor"].default_value = .8; L.new(out, mx.inputs["A"]); L.new(br.outputs["Color"], mx.inputs["B"]); out = mx.outputs["Result"]
        ma = N.new("ShaderNodeMath"); ma.operation = "MULTIPLY_ADD"; L.new(h, ma.inputs[0]); ma.inputs[1].default_value = .45
        iv = N.new("ShaderNodeMath"); iv.operation = "SUBTRACT"; iv.inputs[0].default_value = 1; L.new(br.outputs["Fac"], iv.inputs[1]); L.new(iv.outputs[0], ma.inputs[2]); h = ma.outputs[0]; strength = .6
    elif kind in ("wood", "corr", "tile", "panel"):
        w = N.new("ShaderNodeTexWave"); w.inputs["Scale"].default_value = dict(wood=2.6, corr=3.6, tile=3.4, panel=.75)[kind]; w.inputs["Distortion"].default_value = dict(wood=2.5, corr=0, tile=.4, panel=0)[kind]
        w.bands_direction = "X" if kind != "tile" else "DIAGONAL"; L.new(co.outputs["Object"], w.inputs["Vector"])
        if kind == "wood": out = ramp(w.outputs[0], dk(.8), dk(1.15), .15, .8).outputs[0]
        ma = N.new("ShaderNodeMath"); ma.operation = "MULTIPLY_ADD"; L.new(h, ma.inputs[0]); ma.inputs[1].default_value = .25; L.new(w.outputs[0], ma.inputs[2]); h = ma.outputs[0]; strength = dict(wood=.3, corr=.9, tile=.7, panel=.2)[kind]; dist = .05
    elif kind == "metal": strength = .12
    elif kind == "rock": strength, dist = 1, .12; h = nz(3.2, 12, .75).outputs[0]
    # потёртые рёбра и грязь в углах
    if kind not in ("leaf", "moss"):
        g = N.new("ShaderNodeNewGeometry"); ao = N.new("ShaderNodeAmbientOcclusion"); ao.inputs["Distance"].default_value = .35; ao.samples = 6
        rr = ramp(ao.outputs["AO"], (.42, .36, .31, 1), (1, 1, 1, 1), .25, .85); m2 = N.new("ShaderNodeMix"); m2.data_type = "RGBA"; m2.blend_type = "MULTIPLY"; m2.inputs["Factor"].default_value = .75; L.new(out, m2.inputs["A"]); L.new(rr.outputs[0], m2.inputs["B"]); out = m2.outputs["Result"]
        be = N.new("ShaderNodeBevel"); be.inputs["Radius"].default_value = .02; be.samples = 4
    b = N.new("ShaderNodeBump"); b.inputs["Strength"].default_value = strength; b.inputs["Distance"].default_value = dist; L.new(h, b.inputs["Height"]); L.new(b.outputs[0], bs.inputs["Normal"])
    L.new(out, bs.inputs["Base Color"])
    if kind == "leaf": 
        bs.inputs["Subsurface Weight"].default_value = .15; bs.inputs["Subsurface Radius"].default_value = (.05, .1, .03)
    return m

def run(key):
    bpy.ops.wm.read_factory_settings(use_empty=True); mat.__defaults__[0].clear()
    I = maps.M[key]; sc = bpy.context.scene; R = random.Random(key)
    groups = {}
    def add(verts, faces, m, smooth=False):
        g = groups.setdefault((m, smooth), ([], [])); o = len(g[0]); g[0].extend(verts); g[1].extend([tuple(i + o for i in f) for f in faces])
    def box(x, y, z, w, h, d, c, kind, ry=0, bev=.022):
        bev = min(bev, w * .2, h * .2, d * .2); bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
        if bev > .004: bmesh.ops.bevel(bm, geom=bm.edges, offset=bev, segments=2, affect="EDGES", profile=.6)
        M = Matrix.Translation(P(x, y + h / 2, z)) @ Matrix.Rotation(ry, 4, "Z"); bm.verts.index_update()
        add([M @ v.co for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], mat(c, kind)); bm.free()
    def cyl(x, y, z, r, h, c, r2, n, kind, M=None):
        a = [(math.sin(2 * math.pi * k / n + (math.pi / 4 if n == 4 else 0)), math.cos(2 * math.pi * k / n + (math.pi / 4 if n == 4 else 0))) for k in range(n)]
        v = [Vector((p * r, q * r, 0)) for p, q in a] + [Vector((p * r2, q * r2, h)) for p, q in a] + [Vector((0, 0, h)), Vector((0, 0, 0))]
        T = M or Matrix.Translation(P(x, y, z)); v = [T @ p for p in v]
        add(v[:2 * n], [(k, k + n, (k + 1) % n + n, (k + 1) % n) for k in range(n)], mat(c, kind), n > 8)
        add(v[n:2 * n] + [v[2 * n]], [((k + 1) % n, k, n)[::-1] for k in range(n)], mat(c, kind)); add(v[:n] + [v[2 * n + 1]], [((k + 1) % n, k, n) for k in range(n)], mat(c, kind))
    def leaf(p, dr, up, l, w, m):
        s = dr.cross(up); s = s.normalized() * w if s.length > 1e-4 else Vector((w, 0, 0))
        add([p, p + dr * l * .5 + s, p + dr * l, p + dr * l * .5 - s], [(0, 1, 2, 3)], m)
    def bush(x, y, z, r, c, n, f=0, sq=.8):
        cols = [mat(c, "leaf"), mat(min(0xffffff, ((c >> 16 & 255) * 5 // 4 if (c >> 16 & 255) < 200 else 255) << 16 | min(255, (c >> 8 & 255) * 6 // 5) << 8 | (c & 255)), "leaf"), mat(((c >> 16 & 255) * 3 // 5) << 16 | ((c >> 8 & 255) * 3 // 4) << 8 | (c & 255) * 3 // 5, "leaf")]
        for _ in range(n):
            u = Vector((R.gauss(0, 1), R.gauss(0, 1), R.gauss(0, 1))).normalized(); q = r * R.uniform(.55, 1) * (1 + .28 * noise.noise(u * 1.7 + Vector((x, z, y))))
            p = P(x, y + r * sq * .8, z) + Vector((u.x * q, u.y * q, u.z * q * sq))
            if p.z < y: continue
            leaf(p, (u + Vector((R.gauss(0, .6), R.gauss(0, .6), R.gauss(0, .6)))).normalized(), Vector((R.gauss(0, 1), R.gauss(0, 1), R.gauss(0, 1))).normalized(), r * .0 + .15, .045, cols[0 if _ % 5 < 2 else 1 if _ % 5 < 4 else 2])
    # остров: верх и скала
    n, rows = 200, 26; vs, fs = [], []
    for j in range(rows + 1):
        t = j / rows; dep = -2.25 * t ** .9; rad = 1.03 * (1 - t ** 1.9) ** .72 if t < 1 else 0
        for k in range(n):
            a = 2 * math.pi * k / n; q = Vector((math.sin(a) * 5.4, math.cos(a) * 4.0, 0)); f = 1
            pt = Vector((q.x * rad, q.y * rad, dep))
            if j: 
                ns = noise.fractal(pt * .85 + Vector((R.random() * 0, 3, len(key))), .9, 2.1, 6) ; rg = abs(noise.noise(pt * 1.7)) ; f = 1 + .13 * ns * min(1, j / 3) - .1 * rg * min(1, j / 3); pt.z += -.38 * ns * min(1, j / 4) - (.35 * abs(noise.noise(Vector((q.x * .9, q.y * .9, 1)))) if j > 4 else 0)
            vs.append(Vector((pt.x * f, pt.y * f, pt.z - (.0 if j else 0))))
    for j in range(rows):
        for k in range(n): fs.append((j * n + k, (j + 1) * n + k, (j + 1) * n + (k + 1) % n, j * n + (k + 1) % n))
    add(vs, fs, mat(I.rock, "rock"), False)
    top = [Vector((math.sin(2 * math.pi * k / n) * 5.4 * 1.03, math.cos(2 * math.pi * k / n) * 4 * 1.03, 0)) for k in range(n)]
    add(top + [Vector((0, 0, 0))], [(k, (k + 1) % n, n)[::-1] for k in range(n)], mat(I.ground, "ground" if 0 else "stone" if key not in ("overpass", "ancient") else "moss"))
    for k in range(0, n, 3):  # бортик из камней
        a = 2 * math.pi * (k + R.random()) / n; box(math.sin(a) * 5.42, -.12, math.cos(a) * 4.02, R.uniform(.2, .36), R.uniform(.12, .24), R.uniform(.18, .3), I.ground if k % 2 else I.rock, "stone", R.uniform(0, 3), .04)
    for _ in range(110):  # мелкие камешки
        a, q = R.uniform(0, 6.28), R.uniform(.2, .97) ** .5; box(math.sin(a) * 5.2 * q, -.01, math.cos(a) * 3.8 * q, R.uniform(.03, .09), R.uniform(.02, .05), R.uniform(.03, .09), I.rock if _ % 3 else I.ground, "stone", R.uniform(0, 3), .01)
    for _ in range(9):  # обломки под островом
        a = R.uniform(0, 6.28); q = R.uniform(.35, .85); box(math.sin(a) * 5 * q, R.uniform(-3.1, -2.2), math.cos(a) * 3 * q, R.uniform(.05, .16), R.uniform(.05, .16), R.uniform(.05, .16), I.rock, "rock", R.uniform(0, 3), .02)
    lights = []
    for o in I.o:
        k = o[0]
        if k == "b": _, x, y, z, w, h, d, c, m, r = o; box(x, y, z, w, h, d, c, m, r)
        elif k == "d":
            _, x, y, z, r, h, c, r2, nn, m = o; cyl(x, y, z, r, h, c, r2, max(nn, 5) if nn < 9 else nn * 2, m)
            if m == "fire": lights.append((x, y + .15, z, c))
        elif k == "w":
            _, x, y, z, r, l, c = o[:7]; ax = len(o) > 7
            M = Matrix.Translation(P(x, y, z)) @ Matrix.Rotation(math.pi / 2, 4, "Y" if ax else "X") @ Matrix.Translation((0, 0, -l / 2)); cyl(0, 0, 0, r, l, c, r, 28, "metal", M)
        elif k == "g":
            _, x, y, z, w, h, d, c, m, r = o; T = Matrix.Translation(P(x, y, z)) @ Matrix.Rotation(r, 4, "Z"); a, b = w / 2, d / 2
            v = [T @ Vector(p) for p in ((-a, -b, 0), (a, -b, 0), (a, b, 0), (-a, b, 0), (-a, 0, h), (a, 0, h))]; add(v, [(0, 1, 5, 4), (2, 3, 4, 5), (0, 4, 3), (1, 2, 5), (0, 3, 2, 1)], mat(c, m))
            nr = int(w / .16)
            for q in range(nr):
                for s in (-1, 1):
                    M = T @ Matrix.Translation((-a + (q + .5) * w / nr, 0, h)) @ Matrix.Rotation(s * math.atan2(h, b), 4, "X"); l = math.hypot(h, b)
                    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.scale(bm, vec=(.06, l, .035), verts=bm.verts); bm.verts.index_update(); M2 = T @ Matrix.Translation((-a + (q + .5) * w / nr, s * b / 2, h / 2)) @ Matrix.Rotation(-s * math.atan2(h, b), 4, "X"); add([M2 @ e.co for e in bm.verts], [[e.index for e in f.verts] for f in bm.faces], mat(c, m)); bm.free()
        elif k == "a":
            _, x, y, z, r, h, c, rim = o; box(x, y, z - .02, 2 * r, h, .05, c, "plaster"); nn = 28
            add([P(x + math.cos(math.pi * q / nn) * r, y + h + math.sin(math.pi * q / nn) * r, z + .006) for q in range(nn + 1)], [tuple(range(nn + 1))], mat(c, "plaster"))
            for s in (-1, 1): 
                for q in range(5): box(x + s * (r + .1), y + q * h / 5, z + .03, .22, h / 5 - .015, .2, rim, "stone")
            for q in range(13):
                a = math.pi * (q + .5) / 13; T = Matrix.Translation(P(x + math.cos(a) * (r + .1), y + h + math.sin(a) * (r + .1), z + .03)) @ Matrix.Rotation(-a, 4, "Y")
                bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.scale(bm, vec=(.24, .2, (r + .1) * math.pi / 13 - .02), verts=bm.verts); bmesh.ops.bevel(bm, geom=bm.edges, offset=.015, segments=1, affect="EDGES"); bm.verts.index_update(); add([T @ e.co for e in bm.verts], [[e.index for e in f.verts] for f in bm.faces], mat(rim, "stone")); bm.free()
        elif k == "c":
            _, x, y, z, s, c, r = o; box(x, y, z, s * .94, s * .97, s * .94, c, "wood", r); ca, sa = math.cos(r), math.sin(r); dkc = int((c >> 16 & 255) * .72) << 16 | int((c >> 8 & 255) * .72) << 8 | int((c & 255) * .72)
            for dx in (-1, 1):
                for dz in (-1, 1): box(x + (dx * ca + dz * -sa * -1 * 0 + 0) * s * .47 + dz * sa * s * .47, y, z - dx * sa * s * .47 + dz * ca * s * .47, s * .13, s, s * .13, dkc, "wood", r, .012)
            for yy in (0, s * .87):
                for dz in (-1, 1): box(x + dz * sa * s * .475, y + yy, z + dz * ca * s * .475, s, s * .13, s * .1, dkc, "wood", r, .012); box(x + dz * ca * s * .475, y + yy, z - dz * sa * s * .475, s * .1, s * .13, s, dkc, "wood", r, .012)
        elif k == "p":
            _, x, z, h = o; bend = R.uniform(-.18, .18); pr = P(x, 0, z)
            for q in range(18):
                t = q / 18; cyl(x + bend * t * t * h * .5, t * h, z, .115 - .035 * t, h / 18 + .015, 0x8a6238 if q % 2 else 0x76522d, .13 - .035 * t, 14, "wood")
            tp = P(x + bend * h * .5, h, z); lm = [mat(0x5c8a2e, "leaf"), mat(0x7ea53c, "leaf"), mat(0x456f26, "leaf")]
            for q in range(26):
                a = q * 2.4; el = .85 - (q / 26) * 1.25; ln = R.uniform(1.0, 1.35) * (h / 3.2) ** .4; prev = tp; v = Vector((math.cos(a) * math.cos(el), math.sin(a) * math.cos(el), math.sin(el)))
                for w in range(14):
                    v = (v + Vector((0, 0, -.115))).normalized(); nx = prev + v * ln / 14; side = v.cross(Vector((0, 0, 1))).normalized(); l = .30 * math.sin(math.pi * (w + 1.5) / 16) + .05
                    for s in (-1, 1):
                        for sub in (0, .5): leaf(prev.lerp(nx, sub), (side * s + v * .75 + Vector((0, 0, -.28))).normalized(), Vector((0, 0, 1)), l, .017, lm[(q + w) % 3])
                    leaf(prev, v, Vector((0, 0, 1)), ln / 14 * 1.1, .012, lm[2]); prev = nx
            for q in range(7): cyl(x + bend * h * .5 + math.cos(q) * .1, h - .16, z + math.sin(q) * .1, .045, .09, 0xb5651f, .03, 10, "plaster")
        elif k == "t":
            _, x, z, h, r, c, kind = o; cyl(x, 0, z, .1, h * .55, 0x5d4028, .06, 10, "wood")
            if kind:
                for q in range(9): t = q / 9; bush(x, h * (.16 + t * .8), z, r * (1 - t) * 1.02 + .06, c, int(420 * (1 - t) + 60), 0, .32)
            else:
                for q in range(9): a = q * 2.4; e = r * (.0 if q == 0 else .55); bush(x + math.cos(a) * e, h * .5 + R.uniform(0, h * .28), z + math.sin(a) * e * .8, r * R.uniform(.5, .68), c, 520)
        elif k == "v": _, x, y, z, r, c, f = o; bush(x, y, z, r, c, int(900 * r + 60), 0, .75)
    for q, ((m, sm), (v, f)) in enumerate(groups.items()):
        me = bpy.data.meshes.new(f"m{q}"); me.from_pydata(v, [], f); me.materials.append(m)
        if sm: me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        sc.collection.objects.link(bpy.data.objects.new(f"m{q}", me))
    def lamp(kind, loc, e, c, size=1, tgt=(0, 0, .8)):
        l = bpy.data.lights.new(kind, kind); l.energy = e; l.color = c
        if kind == "AREA": l.size = size
        if kind == "SUN": l.angle = math.radians(1.6)
        if kind == "POINT": l.shadow_soft_size = .08
        ob = bpy.data.objects.new(kind, l); ob.location = loc; ob.rotation_euler = (Vector(tgt) - ob.location).to_track_quat("-Z", "Y").to_euler(); sc.collection.objects.link(ob)
    gl = tuple(lin(int(I.glow[p:p + 2], 16) / 255) for p in (1, 3, 5)); cool = key in ("nuke", "vertigo")
    lamp("SUN", (-7, -6, 7.5), 4.6, (1, .8, .56) if not cool else (1, .9, .78)); lamp("AREA", (6, 6, 5), 480, gl, 5); lamp("AREA", (7, -7, 2), 160, (.55, .7, 1), 6); lamp("AREA", (0, -4, -6), 90, gl, 6)
    for x, y, z, c in lights[:8]: lamp("POINT", P(x, y, z + .1), 14, rgb(c)[:3])
    w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (.32, .38, .5, 1) if cool else (.42, .36, .34, 1); w.node_tree.nodes["Background"].inputs[1].default_value = .42
    cd = bpy.data.cameras.new("c"); cam = bpy.data.objects.new("c", cd); ty = {"vertigo": 1.35, "overpass": 1.25, "anubis": 1.05}.get(key, 1.0); cam.location = (1.6, -22, 9.6); cam.rotation_euler = (Vector((0, 0, ty)) - cam.location).to_track_quat("-Z", "Y").to_euler(); cd.lens = {"vertigo": 61, "overpass": 62}.get(key, 66); sc.collection.objects.link(cam); sc.camera = cam
    sc.render.engine = "CYCLES"; sc.cycles.samples = SMP; sc.cycles.use_denoising = True; sc.cycles.denoiser = "OPENIMAGEDENOISE"; sc.cycles.max_bounces = 5; sc.cycles.use_adaptive_sampling = True; sc.cycles.adaptive_threshold = .03
    sc.render.resolution_x = W; sc.render.resolution_y = W * 2 // 3; sc.render.film_transparent = True; sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Punchy"; sc.view_settings.exposure = 1.0
    sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"; sc.render.filepath = f"{OUT}/{key}.png"; bpy.ops.render.render(write_still=True)
    print("OK", key, sum(len(g[1]) for g in groups.values()))
for k in keys: run(k)
