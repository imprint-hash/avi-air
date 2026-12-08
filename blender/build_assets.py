# Builds the game's low-poly models in Blender and exports one .glb per asset.
# Run: ~/opt/blender-5.2.5-linux-x64/blender -b -P build_assets.py -- <outdir>
import bpy, bmesh, math, random, sys, os
from mathutils import Vector

out = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "out"
os.makedirs(out, exist_ok=True)
random.seed(7)

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def mat(name, rgb, emit=0.0, rough=0.8):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = (*rgb, 1)
        b.inputs["Emission Strength"].default_value = emit
    return m

def hexc(h):
    h = h.lstrip("#"); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)

def put(obj, m):
    obj.data.materials.clear(); obj.data.materials.append(m)
    for p in obj.data.polygons: p.use_smooth = False
    return obj

def jitter(obj, amt):
    for v in obj.data.vertices: v.co += Vector((random.uniform(-amt, amt) for _ in range(3)))

def export(name):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name + ".glb"), export_format="GLB", use_selection=True, export_apply=True, export_yup=True)
    print("exported", name)

# ---------- plane (nose points -Y in Blender -> -Z in glTF) ----------
reset()
red, cream, dark, glass = mat("body", hexc("#ff5a1f")), mat("wing", hexc("#fff1dc")), mat("trim", hexc("#2b2f4a")), mat("glass", hexc("#bfe8ff"), 0.2, 0.2)
bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.55, depth=3.2, rotation=(math.pi / 2, 0, 0)); body = put(bpy.context.object, red)
# taper the tail
for v in body.data.vertices:
    if v.co.y > 0.5: v.co.x *= 0.55; v.co.z = v.co.z * 0.55 + 0.12
bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.56, location=(0, -1.6, 0)); put(bpy.context.object, red)
bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.2, depth=0.25, location=(0, -2.15, 0), rotation=(math.pi / 2, 0, 0)); put(bpy.context.object, dark)
for i in range(2):  # propeller
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -2.3, 0), rotation=(0, i * math.pi / 2 + 0.3, 0)); p = put(bpy.context.object, dark); p.scale = (0.12, 0.05, 1.5); p.name = f"prop{i}"
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.55, -0.15)); w = put(bpy.context.object, cream); w.scale = (6.2, 1.05, 0.12)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.55, 1.05)); w2 = put(bpy.context.object, cream); w2.scale = (5.0, 0.95, 0.1)
for x in (-1.9, 1.9):  # biplane struts
    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.05, depth=1.2, location=(x, -0.55, 0.45)); put(bpy.context.object, dark)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 1.45, 0.2)); t = put(bpy.context.object, cream); t.scale = (2.0, 0.6, 0.08)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 1.5, 0.6)); f = put(bpy.context.object, red); f.scale = (0.08, 0.6, 0.8)
bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.42, depth=0.3, location=(0, 0.15, 0.5)); put(bpy.context.object, dark)  # cockpit rim (avatar sits here)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.45, 0.62), rotation=(-0.5, 0, 0)); g = put(bpy.context.object, glass); g.scale = (0.6, 0.05, 0.35)
for x in (-0.55, 0.55):  # wheels
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.25, depth=0.15, location=(x, -0.9, -0.85), rotation=(0, math.pi / 2, 0)); put(bpy.context.object, dark)
    bpy.ops.mesh.primitive_cylinder_add(vertices=5, radius=0.04, depth=0.7, location=(x * 0.7, -0.9, -0.5)); put(bpy.context.object, dark)
export("plane")

# ---------- islands ----------
KINDS = {
    "snow":    ("#f4f8ff", "#8a7f99", "#2f6e5a"),
    "jungle":  ("#6fd06a", "#8a6a5a", "#2f9a4a"),
    "neon":    ("#2b2f4a", "#3a2f55", "#ff4fa3"),
    "blossom": ("#a6e07a", "#9a6f6a", "#ffa6c9"),
    "desert":  ("#f0c27a", "#b07a5a", "#e8a85a"),
}
for kind, (topc, rockc, propc) in KINDS.items():
    reset(); random.seed(hash(kind) % 1000)
    top, rock, prop = mat("top_" + kind, hexc(topc)), mat("rock_" + kind, hexc(rockc)), mat("prop_" + kind, hexc(propc), 1.5 if kind == "neon" else 0)
    bpy.ops.mesh.primitive_cone_add(vertices=9, radius1=10, depth=14, location=(0, 0, -7.2), rotation=(math.pi, 0, 0)); r = put(bpy.context.object, rock); jitter(r, 0.9)
    bpy.ops.mesh.primitive_cylinder_add(vertices=9, radius=10.3, depth=1.6, location=(0, 0, 0)); tp = put(bpy.context.object, top); jitter(tp, 0.25)
    for i in range(9 if kind != "neon" else 7):
        a, d = random.uniform(0, 6.28), random.uniform(1.5, 7.5)
        x, y = math.cos(a) * d, math.sin(a) * d
        if kind == "snow":
            bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=1.3, depth=4.2, location=(x, y, 2.9)); put(bpy.context.object, prop)
            bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.7, depth=1.4, location=(x, y, 4.4)); put(bpy.context.object, top)
        elif kind == "jungle":
            bpy.ops.mesh.primitive_cylinder_add(vertices=5, radius=0.25, depth=3, location=(x, y, 2.2)); put(bpy.context.object, rock)
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.7, location=(x, y, 4.2)); put(bpy.context.object, prop)
        elif kind == "neon":
            h = random.uniform(3, 9)
            bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, 0.8 + h / 2)); b = put(bpy.context.object, mat("n%d" % i, hexc(["#ff4fa3", "#4fd8ff", "#b98bff"][i % 3]), 2.0)); b.scale = (1.4, 1.4, h)
        elif kind == "blossom":
            bpy.ops.mesh.primitive_cylinder_add(vertices=5, radius=0.22, depth=2.4, location=(x, y, 1.9)); put(bpy.context.object, rock)
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.5, location=(x, y, 3.6)); put(bpy.context.object, prop)
        else:
            bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=1.8, depth=2.8, location=(x, y, 2.2)); put(bpy.context.object, prop)
    if kind == "jungle":  # waterfall off the edge
        bpy.ops.mesh.primitive_cube_add(size=1, location=(9.6, 0, -4)); wf = put(bpy.context.object, mat("water", hexc("#d8f3ff"), 0.6, 0.1)); wf.scale = (0.4, 2.2, 9)
    export("island_" + kind)

# ---------- ring, star, cloud ----------
reset()
bpy.ops.mesh.primitive_torus_add(major_radius=5, minor_radius=0.5, major_segments=32, minor_segments=8, rotation=(math.pi / 2, 0, 0)); put(bpy.context.object, mat("ring", hexc("#ffb347"), 1.2, 0.3))
export("ring")
reset()
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=0, radius=0.8); s = put(bpy.context.object, mat("star", hexc("#fff07a"), 2.0, 0.3)); s.scale = (1, 1, 1.5)
export("star")
reset()
for i in range(6):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=random.uniform(2.2, 4), location=(random.uniform(-5, 5), random.uniform(-2, 2), random.uniform(-1, 1.5))); put(bpy.context.object, mat("cloud", hexc("#ffffff"), 0.15, 1.0))
export("cloud")
