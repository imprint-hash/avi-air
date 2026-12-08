# v2 art: CC0 Poly Haven rock scans + grass photo textures + hand-built trees/plane.
# Run: ~/opt/blender-5.2.5-linux-x64/blender -b -P build_v2.py -- <outdir>
import bpy, math, random, sys, os
from mathutils import Vector

out = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "out"
os.makedirs(out, exist_ok=True)
PH = os.path.expanduser("~/skyislands/dl/polyhaven")


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def hexc(h):
    h = h.lstrip("#"); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def mat(name, h, rough=0.7, metal=0.0, emit=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*hexc(h), 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*hexc(h), 1)
        b.inputs["Emission Strength"].default_value = emit
    return m


def texmat(name, path, tint=None, rough=0.9, size=512):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    img = bpy.data.images.load(path); img.scale(size, size)
    t = nt.nodes.new("ShaderNodeTexImage"); t.image = img
    if tint:
        mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        nt.links.new(t.outputs["Color"], mix.inputs[6]); mix.inputs[7].default_value = (*hexc(tint), 1)
        nt.links.new(mix.outputs[2], b.inputs["Base Color"])
    else:
        nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = rough
    return m


def put(o, m, smooth=True):
    o.data.materials.clear(); o.data.materials.append(m)
    for p in o.data.polygons: p.use_smooth = smooth
    return o


def jitter(o, amt, seed=0):
    r = random.Random(seed)
    for v in o.data.vertices: v.co += Vector((r.uniform(-amt, amt) for _ in range(3)))


def export(name):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name + ".glb"), export_format="GLB", use_selection=True,
                              export_apply=True, export_yup=True, export_image_format="JPEG", export_jpeg_quality=80)
    print("exported", name)


def import_scan(name, ratio, texsize=512):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f"{PH}/{name}/{name}_1k.gltf")
    objs = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    for o in objs:
        bpy.ops.object.select_all(action="DESELECT"); bpy.context.view_layer.objects.active = o; o.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.mesh.remove_doubles(threshold=0.0001); bpy.ops.object.mode_set(mode="OBJECT")
        try: bpy.ops.mesh.customdata_custom_splitnormals_clear()
        except Exception: pass
        d = o.modifiers.new("dec", "DECIMATE"); d.ratio = ratio
        bpy.ops.object.modifier_apply(modifier="dec")
        for p in o.data.polygons: p.use_smooth = True
        for m in o.data.materials:
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image:
                    if "arm" in n.image.name or "rough" in n.image.name:  # drop packed AO/rough/metal map, keep it light
                        m.node_tree.nodes.remove(n)
                    else:
                        n.image.scale(texsize, texsize)
            b = m.node_tree.nodes.get("Principled BSDF")
            if b: b.inputs["Roughness"].default_value = 0.92; b.inputs["Metallic"].default_value = 0.0
    return objs


def dup(o, loc, rot, scale):
    c = o.copy(); c.data = o.data; bpy.context.collection.objects.link(c)
    c.location = loc; c.rotation_euler = rot; c.scale = scale
    return c


# ---------- skies: HDR -> tonemapped JPG ----------
reset()
sc = bpy.context.scene
sc.render.image_settings.file_format = "JPEG"; sc.render.image_settings.quality = 82
sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Medium High Contrast"
for src, dst, expo in [("kloofendal_48d_partly_cloudy_puresky", "sky_clear", 0.0),
                       ("qwantani_late_afternoon_puresky", "sky_golden", 0.0),
                       ("kloofendal_overcast_puresky", "sky_storm", -0.3)]:
    img = bpy.data.images.load(f"{PH}/{src}.hdr"); img.scale(2048, 1024)
    sc.view_settings.exposure = expo
    img.save_render(os.path.join(out, dst + ".jpg"), scene=sc)
    print("sky", dst)


# ---------- plane (nose -Y in Blender) ----------
reset()
paint, cream, metal, dark, glass, tire = (mat("paint", "#d9381e", 0.28, 0.15), mat("cream", "#f3ead8", 0.45),
                                          mat("chrome", "#d8d8dc", 0.18, 1.0), mat("dark", "#23262e", 0.55),
                                          mat("glass", "#cfe9ff", 0.05, 0.0), mat("tire", "#1a1a1a", 0.9))
bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.55, depth=3.2, rotation=(math.pi / 2, 0, 0)); body = put(bpy.context.object, paint)
for v in body.data.vertices:
    if v.co.y > 0.5: v.co.x *= 0.5; v.co.z = v.co.z * 0.5 + 0.14
bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=0.56, location=(0, -1.6, 0)); n = put(bpy.context.object, paint); n.scale = (1, 0.55, 1)
bpy.ops.mesh.primitive_cone_add(vertices=20, radius1=0.24, depth=0.45, location=(0, -2.08, 0), rotation=(math.pi / 2, 0, 0)); put(bpy.context.object, metal)
for i in range(2):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -2.28, 0), rotation=(0, i * math.pi / 2 + 0.3, 0)); p = put(bpy.context.object, dark, False); p.scale = (0.14, 0.04, 1.55); p.name = f"prop{i}"
# wings with rounded tips
for z, sx in ((-0.15, 6.4), (1.08, 5.2)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.55, z)); w = put(bpy.context.object, cream); w.scale = (sx, 1.05, 0.1)
    bv = w.modifiers.new("bev", "BEVEL"); bv.width = 0.08; bv.segments = 3
    for x in (-sx / 2 + 0.2, sx / 2 - 0.2):  # red tip stripes
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, -0.55, z)); s = put(bpy.context.object, paint); s.scale = (0.4, 1.07, 0.11)
for x in (-2.0, 2.0):
    for dy in (-0.25, 0.25):
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.04, depth=1.25, location=(x, -0.55 + dy, 0.47)); put(bpy.context.object, dark)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 1.45, 0.22)); t = put(bpy.context.object, cream); t.scale = (2.1, 0.6, 0.07)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 1.5, 0.62)); f = put(bpy.context.object, paint); f.scale = (0.07, 0.62, 0.8)
# cockpit: dark well + chrome rim, windscreen in front
bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.4, depth=0.12, location=(0, 0.2, 0.53)); put(bpy.context.object, dark)
bpy.ops.mesh.primitive_torus_add(major_radius=0.42, minor_radius=0.06, location=(0, 0.2, 0.58)); put(bpy.context.object, metal)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.3, 0.78), rotation=(-0.55, 0, 0)); g = put(bpy.context.object, glass); g.scale = (0.62, 0.03, 0.36)
for x in (-0.6, 0.6):
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.26, depth=0.14, location=(x, -0.9, -0.88), rotation=(0, math.pi / 2, 0)); put(bpy.context.object, tire)
    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.04, depth=0.75, location=(x * 0.7, -0.9, -0.52)); put(bpy.context.object, dark)
export("plane")


# ---------- islands ----------
def tree(x, y, z, kind, r):
    s = r.uniform(0.8, 1.25)
    if kind == "pine":
        bpy.ops.mesh.primitive_cylinder_add(vertices=7, radius=0.22 * s, depth=1.6 * s, location=(x, y, z + 0.8 * s)); put(bpy.context.object, BARK)
        for k in range(3):
            bpy.ops.mesh.primitive_cone_add(vertices=9, radius1=(1.5 - k * 0.38) * s, depth=1.9 * s, location=(x, y, z + (1.8 + k * 1.05) * s))
            c = put(bpy.context.object, PINE); jitter(c, 0.08, r.randint(0, 999))
        return
    bpy.ops.mesh.primitive_cylinder_add(vertices=7, radius=0.2 * s, depth=2.4 * s, location=(x, y, z + 1.2 * s)); tr = put(bpy.context.object, BARK)
    for v in tr.data.vertices:
        if v.co.z > 0: v.co.x *= 0.6; v.co.y *= 0.6
    leaf = BLOSS if kind == "blossom" else LEAF
    for k in range(4):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r.uniform(0.8, 1.25) * s,
                                              location=(x + r.uniform(-0.7, 0.7) * s, y + r.uniform(-0.7, 0.7) * s, z + (2.6 + r.uniform(0, 0.9)) * s))
        c = put(bpy.context.object, leaf); jitter(c, 0.12, r.randint(0, 999))


KINDS = {  # top texture tint, tree kind, tree count, rock count
    "jungle":  ("#cfe8a8", "round", 8, 3),
    "snow":    (None, "pine", 7, 2),
    "blossom": ("#d8ecb0", "blossom", 6, 3),
    "neon":    ("#c8d8a0", "rocks", 0, 9),   # rocky highland (name kept for the game's island list)
    "desert":  ("#f2d39a", "rocks", 0, 6),
}
for kind, (tint, tkind, ntrees, nrocks) in KINDS.items():
    reset(); r = random.Random(sum(map(ord, kind)))
    BARK, LEAF, BLOSS, PINE = mat("bark", "#5a4232", 0.9), mat("leaf", "#4f8f3a", 0.8), mat("bloss", "#f4a6c4", 0.75), mat("pine", "#2f5e3c", 0.85)
    cliff = import_scan("namaqualand_cliff_01", 0.04)[0]
    cliff.location = (0, 0, -60)  # parked source
    # hanging rock mass: several upside-down cliff scans around a core
    for i in range(5):
        a = i / 5 * 6.283 + r.uniform(-0.3, 0.3)
        dup(cliff, (math.cos(a) * 5.2, math.sin(a) * 5.2, -5.6 - r.uniform(0, 1.2)), (math.pi + r.uniform(-0.12, 0.12), r.uniform(-0.12, 0.12), a), (1.55, 2.0, 1.7))
    dup(cliff, (0, 0, -10.5), (math.pi, 0, r.uniform(0, 6)), (1.6, 2.4, 2.6))
    bpy.data.objects.remove(cliff)
    # top: bumpy grass/snow disc
    bpy.ops.mesh.primitive_circle_add(vertices=40, radius=10.5, fill_type="TRIFAN"); top = bpy.context.object
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.subdivide(number_cuts=3); bpy.ops.mesh.extrude_region_move(TRANSFORM_OT_translate={"value": (0, 0, -1.2)}); bpy.ops.object.mode_set(mode="OBJECT")
    for v in top.data.vertices:
        d = math.hypot(v.co.x, v.co.y)
        if v.co.z > -0.5: v.co.z += 0.35 * math.sin(v.co.x * 0.6) * math.cos(v.co.y * 0.5) - max(0, d - 8) * 0.35
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.cube_project(cube_size=8); bpy.ops.object.mode_set(mode="OBJECT")
    topm = mat("snow", "#f4f7fb", 0.6) if kind == "snow" else texmat("top", f"{PH}/leafy_grass_1k.jpg" if kind != "desert" else f"{PH}/grass_diff_1k.jpg", tint)
    put(top, topm)
    if ntrees:
        for i in range(ntrees):
            a, d = r.uniform(0, 6.28), r.uniform(1.5, 7.5)
            tree(math.cos(a) * d, math.sin(a) * d, 0.1, tkind, r)
    if nrocks:
        b = import_scan("boulder_01", 0.012)[0]; b.location = (0, 0, -80)
        for i in range(nrocks):
            a, d, s = r.uniform(0, 6.28), r.uniform(2, 8), r.uniform(1.2, 2.6) * (1.6 if tkind == "rocks" else 1)
            dup(b, (math.cos(a) * d, math.sin(a) * d, 0.2 + s * 0.3), (r.uniform(0, 3), r.uniform(0, 3), r.uniform(0, 6)), (s, s, s))
        bpy.data.objects.remove(b)
    if kind == "jungle":
        bpy.ops.mesh.primitive_plane_add(size=1, location=(10.4, 0, -4.5), rotation=(0, math.pi / 2, 0)); wf = put(bpy.context.object, mat("water", "#e8f6ff", 0.1, 0, 0.5)); wf.scale = (9, 2.2, 1)
    export("island_" + kind)


# ---------- obstacle boulder, ring, gem ----------
reset()
b = import_scan("boulder_01", 0.02)[0]; b.scale = (3, 3, 3)
export("boulder")
reset()
bpy.ops.mesh.primitive_torus_add(major_radius=5, minor_radius=0.42, major_segments=48, minor_segments=12, rotation=(math.pi / 2, 0, 0)); put(bpy.context.object, mat("ring", "#ffc24a", 0.22, 0.9, 0.35))
export("ring")
reset()
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.8); s = put(bpy.context.object, mat("star", "#ffd84a", 0.15, 0.8, 0.6), False); s.scale = (0.75, 0.75, 1.2)
export("star")
