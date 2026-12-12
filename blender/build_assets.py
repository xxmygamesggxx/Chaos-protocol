"""
CHAOS PROTOCOL - Blender asset pipeline.

Generates every hand-built 3D asset used by the game (weapon, vehicles,
aircraft, street furniture, vegetation, pedestrian body parts) procedurally
with Blender's Python API and exports each one as a binary glTF (.glb).

Run with a Blender build (or the `bpy` wheel):
    blender -b -P blender/build_assets.py -- public/models
    python blender/build_assets.py public/models          # with pip bpy

Conventions
  * Blender +Y is "forward"  ->  glTF / three.js -Z.
  * Units are metres. Vehicle origins sit on the ground between the axles.
  * Material names are a contract with the game code (src/assets.js):
    Paint, PaintSecondary, Glass, Tire, Rim, Chrome, HeadLight, TailLight,
    Dark, SirenRed, SirenBlue, Lamp, Core, Screen ... are re-tinted or
    animated at runtime.
"""
import bpy
import bmesh
import math
import os
import random
import sys
from mathutils import Vector, Matrix, Euler

random.seed(1337)

argv = sys.argv
OUT = argv[argv.index("--") + 1] if "--" in argv else (argv[1] if len(argv) > 1 and not argv[1].endswith(".py") else "public/models")
OUT = os.path.abspath(OUT)
os.makedirs(OUT, exist_ok=True)

# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------
MATS = {}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MATS.clear()


def mat(name, color=(0.5, 0.5, 0.5), metal=0.0, rough=0.5, emit=None, strength=1.0, alpha=1.0, transmission=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1.0)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    if emit is not None:
        b.inputs["Emission Color"].default_value = (*emit, 1.0)
        b.inputs["Emission Strength"].default_value = strength
    if alpha < 1.0:
        b.inputs["Alpha"].default_value = alpha
        try:
            m.surface_render_method = "BLENDED"
        except Exception:
            m.blend_method = "BLEND"
    if transmission > 0:
        b.inputs["Transmission Weight"].default_value = transmission
    MATS[name] = m
    return m


def new_obj(name, bm, material=None, smooth=False, bevel=0.0, segs=2, parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if material is not None:
        me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = smooth
    if bevel > 0:
        md = ob.modifiers.new("Bevel", "BEVEL")
        md.width = bevel
        md.segments = segs
        md.limit_method = "ANGLE"
        md.angle_limit = math.radians(35)
        md.harden_normals = True
        for p in me.polygons:
            p.use_smooth = True
    if parent is not None:
        ob.parent = parent
    return ob


def box(name, size, loc=(0, 0, 0), material=None, bevel=0.0, segs=2, rot=(0, 0, 0), parent=None, taper=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        if taper is not None and v.co.z > 0:
            v.co.x *= taper[0]
            v.co.y *= taper[1]
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    m = Matrix.Translation(loc) @ Euler(rot).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return new_obj(name, bm, material, bevel=bevel, segs=segs, parent=parent)


def cyl(name, r, depth, loc=(0, 0, 0), rot=(0, 0, 0), material=None, verts=24, r2=None, smooth=True, bevel=0.0, parent=None, caps=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=verts,
                          radius1=r, radius2=r if r2 is None else r2, depth=depth)
    m = Matrix.Translation(loc) @ Euler(rot).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    ob = new_obj(name, bm, material, smooth=smooth, bevel=bevel, parent=parent)
    if smooth and bevel == 0:
        _flat_caps(ob)
    return ob


def _flat_caps(ob):
    # keep cylinder caps flat-shaded while sides stay smooth
    for p in ob.data.polygons:
        if abs(p.normal.z) > 0.9 or len(p.vertices) > 4:
            p.use_smooth = False


def sphere(name, r, loc=(0, 0, 0), material=None, scale=(1, 1, 1), subdiv=3, ico=False, parent=None, noise=0.0):
    bm = bmesh.new()
    if ico:
        bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
    else:
        bmesh.ops.create_uvsphere(bm, u_segments=8 * subdiv, v_segments=4 * subdiv + 2, radius=r)
    for v in bm.verts:
        if noise:
            v.co *= 1.0 + random.uniform(-noise, noise)
        v.co.x *= scale[0]
        v.co.y *= scale[1]
        v.co.z *= scale[2]
        v.co += Vector(loc)
    return new_obj(name, bm, material, smooth=True, parent=parent)


def torus(name, R, r, loc=(0, 0, 0), rot=(0, 0, 0), material=None, seg=32, ring=10, parent=None):
    bm = bmesh.new()
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        ring_v = []
        for j in range(ring):
            b = 2 * math.pi * j / ring
            x = (R + r * math.cos(b)) * math.cos(a)
            y = (R + r * math.cos(b)) * math.sin(a)
            z = r * math.sin(b)
            ring_v.append(bm.verts.new((x, y, z)))
        rings.append(ring_v)
    for i in range(seg):
        for j in range(ring):
            a = rings[i][j]
            b2 = rings[(i + 1) % seg][j]
            c = rings[(i + 1) % seg][(j + 1) % ring]
            d = rings[i][(j + 1) % ring]
            bm.faces.new((a, b2, c, d))
    m = Matrix.Translation(loc) @ Euler(rot).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_obj(name, bm, material, smooth=True, parent=parent)


def profile(name, pts, width, material=None, x0=None, bevel=0.0, segs=2, parent=None):
    """Extrude a side profile given in (y, z) along X, centred on x=0."""
    bm = bmesh.new()
    x0 = -width / 2 if x0 is None else x0
    vs = [bm.verts.new((x0, y, z)) for (y, z) in pts]
    f = bm.faces.new(vs)
    res = bmesh.ops.extrude_face_region(bm, geom=[f])
    nv = [e for e in res["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(width, 0, 0), verts=nv)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_obj(name, bm, material, bevel=bevel, segs=segs, parent=parent)


def empty(name, parent=None, loc=(0, 0, 0)):
    ob = bpy.data.objects.new(name, None)
    ob.location = loc
    bpy.context.scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
    return ob


def export(filename):
    path = os.path.join(OUT, filename)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in bpy.context.scene.objects:
        ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True,
        export_apply=True, export_yup=True, export_cameras=False, export_lights=False,
    )
    print("exported", path, os.path.getsize(path), "bytes")


# --------------------------------------------------------------------------
# shared material library
# --------------------------------------------------------------------------
def vehicle_mats():
    return dict(
        paint=mat("Paint", (0.6, 0.6, 0.62), 0.6, 0.28),
        paint2=mat("PaintSecondary", (0.92, 0.92, 0.92), 0.4, 0.3),
        glass=mat("Glass", (0.03, 0.04, 0.05), 0.9, 0.05),
        tire=mat("Tire", (0.025, 0.025, 0.025), 0.0, 0.85),
        rim=mat("Rim", (0.7, 0.7, 0.72), 1.0, 0.25),
        chrome=mat("Chrome", (0.9, 0.9, 0.9), 1.0, 0.1),
        head=mat("HeadLight", (1, 1, 0.95), 0.0, 0.1, emit=(1.0, 0.95, 0.85), strength=2.0),
        tail=mat("TailLight", (0.6, 0.02, 0.02), 0.0, 0.2, emit=(1.0, 0.05, 0.03), strength=1.5),
        dark=mat("Dark", (0.04, 0.04, 0.045), 0.2, 0.6),
        trim=mat("Trim", (0.12, 0.12, 0.13), 0.5, 0.45),
        red=mat("SirenRed", (0.8, 0.02, 0.02), 0, 0.2, emit=(1, 0.05, 0.05), strength=3),
        blue=mat("SirenBlue", (0.02, 0.1, 0.9), 0, 0.2, emit=(0.1, 0.3, 1.0), strength=3),
        stripe=mat("Stripe", (0.85, 0.05, 0.05), 0.2, 0.4),
    )


def wheel(name, x, y, r, w, M, parent):
    root = empty(name, parent, (x, y, r))
    side = 1 if x > 0 else -1
    cyl(name + "_tire", r, w, (0, 0, 0), (0, math.pi / 2, 0), M["tire"], verts=28, parent=root)
    cyl(name + "_rim", r * 0.62, w + 0.02, (0, 0, 0), (0, math.pi / 2, 0), M["rim"], verts=20, parent=root)
    cyl(name + "_hub", r * 0.18, w + 0.05, (0, 0, 0), (0, math.pi / 2, 0), M["chrome"], verts=12, parent=root)
    for i in range(5):
        a = i * 2 * math.pi / 5
        box(name + f"_spoke{i}", (0.02, r * 0.5, 0.05), (side * (w / 2 + 0.006), math.cos(a) * r * 0.32, math.sin(a) * r * 0.32),
            M["chrome"], rot=(a, 0, 0), parent=root)
    return root


# --------------------------------------------------------------------------
# CHAOS GUN
# --------------------------------------------------------------------------
def build_gun():
    reset()
    body = mat("GunBody", (0.05, 0.055, 0.06), 0.85, 0.32)
    trim = mat("GunTrim", (0.45, 0.47, 0.5), 1.0, 0.22)
    accent = mat("GunAccent", (0.95, 0.35, 0.05), 0.3, 0.35)
    grip = mat("Grip", (0.03, 0.03, 0.03), 0.0, 0.8)
    core = mat("Core", (0.2, 0.8, 1.0), 0.0, 0.1, emit=(0.2, 0.8, 1.0), strength=6.0)
    glass = mat("CoreGlass", (0.6, 0.85, 1.0), 0.0, 0.02, alpha=0.25)
    screen = mat("Screen", (0.02, 0.02, 0.02), 0.0, 0.3, emit=(0.2, 0.9, 1.0), strength=2.0)

    root = empty("ChaosGun")
    # receiver side profile (y forward, z up)
    rec = [(-0.16, -0.02), (-0.17, 0.05), (-0.13, 0.085), (0.06, 0.09), (0.12, 0.07), (0.16, 0.06),
           (0.16, -0.025), (0.10, -0.045), (0.02, -0.05), (-0.06, -0.045)]
    profile("Receiver", rec, 0.075, body, bevel=0.006, segs=3, parent=root)
    # upper armoured shell
    shell = [(-0.12, 0.085), (-0.10, 0.115), (0.08, 0.118), (0.13, 0.095), (0.13, 0.07), (-0.12, 0.07)]
    profile("Shell", shell, 0.065, body, bevel=0.008, segs=3, parent=root)
    # accent stripes on shell sides
    for s in (-1, 1):
        box(f"Stripe{s}", (0.004, 0.17, 0.008), (s * 0.0335, -0.01, 0.1), accent, parent=root)
        box(f"Stripe2{s}", (0.004, 0.09, 0.006), (s * 0.039, 0.04, 0.02), accent, parent=root)
    # top rail with notches
    box("Rail", (0.026, 0.2, 0.012), (0, -0.02, 0.125), trim, bevel=0.002, parent=root)
    for i in range(9):
        box(f"RailNotch{i}", (0.03, 0.008, 0.006), (0, -0.11 + i * 0.022, 0.133), trim, parent=root)
    # rear holo sight
    box("SightBase", (0.03, 0.04, 0.02), (0, -0.07, 0.14), body, bevel=0.003, parent=root)
    box("SightFrameL", (0.004, 0.012, 0.04), (-0.014, -0.07, 0.165), trim, parent=root)
    box("SightFrameR", (0.004, 0.012, 0.04), (0.014, -0.07, 0.165), trim, parent=root)
    box("SightTop", (0.032, 0.012, 0.004), (0, -0.07, 0.185), trim, parent=root)
    box("SightLens", (0.024, 0.002, 0.03), (0, -0.07, 0.163), glass, parent=root)
    # mode display screen, angled back toward the shooter
    box("ScreenHousing", (0.05, 0.012, 0.035), (-0.0, -0.155, 0.1), body, bevel=0.003, rot=(math.radians(-25), 0, 0), parent=root)
    box("ScreenPanel", (0.042, 0.002, 0.027), (0, -0.162, 0.1035), screen, rot=(math.radians(-25), 0, 0), parent=root)
    # barrel assembly
    cyl("BarrelShroud", 0.03, 0.2, (0, 0.25, 0.03), (math.pi / 2, 0, 0), body, verts=32, bevel=0.0, parent=root)
    cyl("BarrelInner", 0.018, 0.26, (0, 0.28, 0.03), (math.pi / 2, 0, 0), trim, verts=24, parent=root)
    for i in range(4):
        cyl(f"BarrelRing{i}", 0.034, 0.012, (0, 0.18 + i * 0.045, 0.03), (math.pi / 2, 0, 0), trim, verts=32, parent=root)
        cyl(f"BarrelGlow{i}", 0.0305, 0.02, (0, 0.2 + i * 0.045, 0.03), (math.pi / 2, 0, 0), core, verts=24, parent=root)
    # muzzle emitter with three prongs
    torus("MuzzleRing", 0.03, 0.007, (0, 0.41, 0.03), (math.pi / 2, 0, 0), trim, parent=root)
    cyl("MuzzleCore", 0.012, 0.02, (0, 0.41, 0.03), (math.pi / 2, 0, 0), core, verts=16, parent=root)
    for i in range(3):
        a = i * 2 * math.pi / 3 + math.pi / 2
        x, z = math.cos(a) * 0.04, 0.03 + math.sin(a) * 0.04
        box(f"Prong{i}", (0.008, 0.08, 0.008), (x, 0.43, z), trim, bevel=0.002, rot=(0, -a + math.pi / 2, 0), parent=root)
        sphere(f"ProngTip{i}", 0.006, (x * 0.85, 0.47, 0.03 + (z - 0.03) * 0.85), core, subdiv=2, parent=root)
    # energy core in a glass housing on the right side
    cyl("CoreTube", 0.022, 0.11, (0.0, 0.03, 0.04), (math.pi / 2, 0, 0), core, verts=24, parent=root)
    cyl("CoreHousing", 0.03, 0.12, (0.0, 0.03, 0.04), (math.pi / 2, 0, 0), glass, verts=32, parent=root)
    for i in range(3):
        torus(f"CoreCoil{i}", 0.031, 0.004, (0, -0.01 + i * 0.04, 0.04), (math.pi / 2, 0, 0), trim, seg=28, ring=8, parent=root)
    # side vents
    for s in (-1, 1):
        for i in range(5):
            box(f"Vent{s}_{i}", (0.006, 0.006, 0.03), (s * 0.04, -0.12 + i * 0.014, 0.03), trim, parent=root)
    # grip, guard, trigger
    gp = [(-0.115, -0.04), (-0.07, -0.04), (-0.085, -0.17), (-0.105, -0.185), (-0.145, -0.18), (-0.15, -0.16)]
    profile("Grip", gp, 0.05, grip, bevel=0.008, segs=3, parent=root)
    for i in range(5):
        box(f"GripRidge{i}", (0.054, 0.004, 0.012), (0, -0.085 - i * 0.0035, -0.07 - i * 0.022), body, rot=(math.radians(-16), 0, 0), parent=root)
    box("GuardBottom", (0.012, 0.09, 0.008), (0, -0.03, -0.1), body, parent=root)
    box("GuardFront", (0.012, 0.008, 0.06), (0.0, 0.012, -0.07), body, parent=root)
    box("Trigger", (0.008, 0.012, 0.035), (0, -0.035, -0.068), trim, rot=(math.radians(15), 0, 0), parent=root)
    # energy cell (magazine) in front of guard
    box("Cell", (0.045, 0.05, 0.09), (0, 0.075, -0.075), body, bevel=0.005, parent=root)
    for i in range(3):
        box(f"CellGlow{i}", (0.047, 0.04, 0.006), (0, 0.075, -0.05 - i * 0.022), core, parent=root)
    # foregrip rail + under-barrel coil
    box("UnderRail", (0.03, 0.12, 0.012), (0, 0.24, -0.005), trim, bevel=0.002, parent=root)
    # stock stub
    st = [(-0.17, 0.05), (-0.26, 0.06), (-0.29, 0.03), (-0.29, -0.06), (-0.25, -0.07), (-0.17, -0.02)]
    profile("Stock", st, 0.04, body, bevel=0.006, segs=3, parent=root)
    box("StockPad", (0.045, 0.012, 0.13), (0, -0.295, 0.0), grip, bevel=0.004, parent=root)
    export("chaos_gun.glb")


# --------------------------------------------------------------------------
# VEHICLES
# --------------------------------------------------------------------------
def build_sedan(filename, kind="sedan"):
    reset()
    M = vehicle_mats()
    root = empty("Vehicle")
    L = 2.3
    body = [(-L, 0.32), (-L - 0.05, 0.62), (-L + 0.05, 0.9), (-1.55, 0.97), (1.25, 0.97),
            (2.05, 0.86), (L + 0.05, 0.7), (L + 0.02, 0.38), (1.85, 0.3), (-1.9, 0.3)]
    profile("Body", body, 1.82, M["paint"], bevel=0.06, segs=3, parent=root)
    cabin = [(-1.6, 0.95), (-1.0, 1.4), (0.35, 1.43), (1.25, 0.95)]
    profile("Cabin", cabin, 1.6, M["glass"], bevel=0.03, segs=2, parent=root)
    roof = [(-0.95, 1.4), (-0.85, 1.46), (0.3, 1.48), (0.38, 1.42)]
    profile("Roof", roof, 1.52, M["paint"], bevel=0.02, parent=root)
    for s in (-1, 1):
        box(f"BPillar{s}", (0.04, 0.12, 0.46), (s * 0.79, -0.2, 1.19), M["paint"], parent=root)
        box(f"Mirror{s}", (0.18, 0.08, 0.1), (s * 0.98, 0.95, 1.05), M["paint"], bevel=0.02, parent=root)
        box(f"Skirt{s}", (0.03, 2.6, 0.12), (s * 0.915, -0.05, 0.38), M["trim"], parent=root)
        box(f"Handle{s}a", (0.03, 0.14, 0.03), (s * 0.915, 0.35, 0.86), M["chrome"], parent=root)
        box(f"Handle{s}b", (0.03, 0.14, 0.03), (s * 0.915, -0.65, 0.86), M["chrome"], parent=root)
        box(f"Head{s}", (0.42, 0.06, 0.12), (s * 0.6, L + 0.04, 0.72), M["head"], bevel=0.02, parent=root)
        box(f"Tail{s}", (0.42, 0.05, 0.12), (s * 0.6, -L - 0.02, 0.8), M["tail"], bevel=0.02, parent=root)
    box("Grille", (0.8, 0.05, 0.16), (0, L + 0.06, 0.55), M["dark"], bevel=0.01, parent=root)
    box("BumperF", (1.75, 0.12, 0.14), (0, L + 0.04, 0.4), M["trim"], bevel=0.03, parent=root)
    box("BumperR", (1.75, 0.12, 0.14), (0, -L - 0.03, 0.42), M["trim"], bevel=0.03, parent=root)
    box("PlateR", (0.5, 0.02, 0.12), (0, -L - 0.1, 0.55), M["paint2"], parent=root)
    box("Under", (1.7, 4.2, 0.12), (0, 0, 0.3), M["dark"], parent=root)
    if kind == "taxi":
        box("TaxiSign", (0.5, 0.2, 0.14), (0, -0.25, 1.55), M["head"], bevel=0.02, parent=root)
    if kind == "police":
        box("LightBarBase", (1.2, 0.3, 0.06), (0, -0.25, 1.51), M["dark"], parent=root)
        box("SirenL", (0.55, 0.26, 0.12), (-0.3, -0.25, 1.6), M["red"], bevel=0.02, parent=root)
        box("SirenR", (0.55, 0.26, 0.12), (0.3, -0.25, 1.6), M["blue"], bevel=0.02, parent=root)
        for s in (-1, 1):
            box(f"Door{s}", (0.02, 1.7, 0.42), (s * 0.915, -0.15, 0.66), M["paint2"], parent=root)
        box("PushBar", (1.2, 0.08, 0.35), (0, L + 0.18, 0.55), M["dark"], parent=root)
    for (x, y, n) in ((0.83, 1.42, "Wheel_FL"), (-0.83, 1.42, "Wheel_FR"), (0.83, -1.42, "Wheel_RL"), (-0.83, -1.42, "Wheel_RR")):
        wheel(n, x, y, 0.34, 0.24, M, root)
    export(filename)


def build_bus():
    reset()
    M = vehicle_mats()
    root = empty("Vehicle")
    L = 6.0
    prof = [(-L, 0.45), (-L, 3.0), (-L + 0.2, 3.15), (L - 0.4, 3.15), (L, 2.9), (L + 0.05, 0.5), (L - 0.2, 0.4), (-L + 0.2, 0.4)]
    profile("Body", prof, 2.5, M["paint"], bevel=0.08, segs=3, parent=root)
    for s in (-1, 1):
        box(f"WindowBand{s}", (0.02, 10.4, 1.0), (s * 1.255, -0.3, 2.2), M["glass"], parent=root)
        box(f"StripeB{s}", (0.02, 11.8, 0.18), (s * 1.255, 0, 1.45), M["stripe"], parent=root)
        box(f"Head{s}", (0.4, 0.06, 0.18), (s * 0.85, L + 0.06, 0.95), M["head"], parent=root)
        box(f"Tail{s}", (0.3, 0.06, 0.4), (s * 1.0, -L - 0.02, 1.2), M["tail"], parent=root)
    box("Windshield", (2.3, 0.04, 1.5), (0, L + 0.03, 2.05), M["glass"], parent=root)
    box("RearWin", (2.0, 0.04, 0.9), (0, -L - 0.02, 2.3), M["glass"], parent=root)
    box("Sign", (1.6, 0.05, 0.3), (0, L + 0.04, 2.95), M["head"], parent=root)
    box("RoofAC", (1.6, 2.6, 0.3), (0, -1.5, 3.3), M["paint2"], bevel=0.05, parent=root)
    box("BumperF", (2.45, 0.2, 0.35), (0, L + 0.08, 0.55), M["dark"], parent=root)
    box("Door", (0.03, 1.1, 2.2), (1.255, 4.3, 1.5), M["glass"], parent=root)
    for (x, y, n) in ((1.05, 4.0, "Wheel_FL"), (-1.05, 4.0, "Wheel_FR"), (1.05, -3.6, "Wheel_RL"), (-1.05, -3.6, "Wheel_RR")):
        wheel(n, x, y, 0.5, 0.32, M, root)
    export("bus.glb")


def build_truck(filename, kind="truck"):
    reset()
    M = vehicle_mats()
    root = empty("Vehicle")
    cab = [(1.4, 0.5), (1.4, 2.7), (2.9, 2.7), (3.3, 2.0), (3.35, 0.5)]
    profile("Cab", cab, 2.4, M["paint"], bevel=0.07, segs=3, parent=root)
    box("Windshield", (2.2, 0.04, 0.8), (0, 3.08, 2.15), M["glass"], rot=(math.radians(-30), 0, 0), parent=root)
    for s in (-1, 1):
        box(f"SideWin{s}", (0.02, 0.8, 0.6), (s * 1.205, 2.4, 2.1), M["glass"], parent=root)
        box(f"Head{s}", (0.35, 0.06, 0.2), (s * 0.85, 3.37, 0.95), M["head"], parent=root)
        box(f"Tail{s}", (0.2, 0.06, 0.3), (s * 1.1, -3.85, 0.9), M["tail"], parent=root)
        box(f"Mirror{s}", (0.08, 0.1, 0.4), (s * 1.35, 2.9, 2.0), M["dark"], parent=root)
    box("Grille", (1.6, 0.05, 0.7), (0, 3.37, 1.3), M["chrome"], parent=root)
    box("Chassis", (1.8, 7.4, 0.35), (0, -0.3, 0.6), M["dark"], parent=root)
    if kind == "truck":
        box("Cargo", (2.5, 5.2, 2.8), (0, -1.25, 2.2), M["paint2"], bevel=0.04, parent=root)
        box("CargoDoor", (2.3, 0.04, 2.5), (0, -3.86, 2.2), M["trim"], parent=root)
    elif kind == "fire":
        box("Body", (2.45, 5.2, 2.0), (0, -1.25, 1.8), M["paint"], bevel=0.05, parent=root)
        for s in (-1, 1):
            for i in range(4):
                box(f"Locker{s}_{i}", (0.02, 1.15, 1.3), (s * 1.23, -3.2 + i * 1.3, 1.6), M["chrome"], parent=root)
            box(f"Stripe{s}", (0.02, 7.0, 0.15), (s * 1.235, -0.3, 0.95), M["paint2"], parent=root)
        box("LadderL", (0.08, 6.5, 0.1), (-0.45, -0.8, 3.0), M["chrome"], parent=root)
        box("LadderR", (0.08, 6.5, 0.1), (0.45, -0.8, 3.0), M["chrome"], parent=root)
        for i in range(16):
            box(f"Rung{i}", (0.9, 0.05, 0.05), (0, -3.9 + i * 0.4, 3.0), M["chrome"], parent=root)
        box("SirenL", (0.6, 0.3, 0.15), (-0.5, 2.6, 2.8), M["red"], parent=root)
        box("SirenR", (0.6, 0.3, 0.15), (0.5, 2.6, 2.8), M["red"], parent=root)
        box("SirenC", (0.3, 0.3, 0.15), (0, 2.6, 2.8), M["head"], parent=root)
    elif kind == "ambulance":
        box("Body", (2.45, 4.6, 2.6), (0, -1.5, 2.0), M["paint"], bevel=0.06, parent=root)
        for s in (-1, 1):
            box(f"Stripe{s}", (0.02, 6.6, 0.3), (s * 1.235, -0.6, 1.3), M["stripe"], parent=root)
            box(f"Cross{s}a", (0.02, 0.8, 0.25), (s * 1.236, -1.6, 2.4), M["stripe"], parent=root)
            box(f"Cross{s}b", (0.02, 0.25, 0.8), (s * 1.236, -1.6, 2.4), M["stripe"], parent=root)
        box("SirenL", (0.4, 0.25, 0.15), (-0.8, 0.7, 3.38), M["red"], parent=root)
        box("SirenR", (0.4, 0.25, 0.15), (0.8, 0.7, 3.38), M["blue"], parent=root)
    for (x, y, n) in ((1.05, 2.3, "Wheel_FL"), (-1.05, 2.3, "Wheel_FR"), (1.05, -2.6, "Wheel_RL"), (-1.05, -2.6, "Wheel_RR")):
        wheel(n, x, y, 0.5, 0.36, M, root)
    export(filename)


def build_airplane():
    reset()
    paint = mat("Paint", (0.92, 0.93, 0.95), 0.3, 0.3)
    dark = mat("Dark", (0.08, 0.1, 0.14), 0.4, 0.4)
    glass = mat("Glass", (0.02, 0.03, 0.05), 0.9, 0.05)
    trim = mat("Trim", (0.6, 0.62, 0.65), 1.0, 0.3)
    accent = mat("Stripe", (0.05, 0.25, 0.65), 0.3, 0.35)
    root = empty("Airplane")
    cyl("Fuselage", 2.0, 30, (0, 0, 3.2), (math.pi / 2, 0, 0), paint, verts=32, parent=root)
    cyl("Nose", 2.0, 4.0, (0, 17, 3.2), (-math.pi / 2, 0, 0), paint, r2=0.3, verts=32, parent=root)
    sphere("NoseTip", 0.35, (0, 19.0, 3.2), paint, parent=root)
    cyl("Tail", 2.0, 8.0, (0, -19, 3.7), (math.pi / 2, 0, 0), paint, r2=0.4, verts=32, parent=root)
    box("Cockpit", (2.4, 1.2, 0.5), (0, 16.6, 4.1), glass, rot=(math.radians(-18), 0, 0), parent=root)
    for s in (-1, 1):
        box(f"WinBand{s}", (0.02, 24, 0.35), (s * 1.99, 0, 3.8), dark, parent=root)
        box(f"Cheat{s}", (0.02, 30, 0.25), (s * 1.995, 0, 2.9), accent, parent=root)
        wing = [(0, 0), (-2.0, 0.0), (-6.0, 0), (-3.0, 0.0)]
        # wing as tapered box
        w = box(f"Wing{s}", (16, 5.5, 0.35), (s * 9.0, 0.5, 2.3), paint, taper=(1.0, 1.0), parent=root)
        for v in w.data.vertices:
            t = abs(v.co.x - s * 1.0) / 16.0
            v.co.y = 0.5 + (v.co.y - 0.5) * (1.0 - 0.65 * t) - 3.5 * t
            v.co.z += 0.8 * t
        cyl(f"Engine{s}", 1.0, 3.6, (s * 6.0, 2.5, 1.4), (math.pi / 2, 0, 0), trim, verts=24, parent=root)
        cyl(f"EngineIntake{s}", 0.85, 0.1, (s * 6.0, 4.32, 1.4), (math.pi / 2, 0, 0), dark, verts=24, parent=root)
        st = box(f"Stab{s}", (6, 2.6, 0.2), (s * 3.5, -20.5, 4.2), paint, parent=root)
        for v in st.data.vertices:
            t = abs(v.co.x) / 6.5
            v.co.y += -1.6 * t
    fin = box("Fin", (0.3, 5.0, 6.0), (0, -20.0, 7.5), accent, parent=root)
    for v in fin.data.vertices:
        t = (v.co.z - 4.5) / 6.0
        v.co.y -= 2.8 * t
    for (y, n) in ((14, "GearN"), (0, "GearL")):
        cyl(n, 0.12, 1.4, (0, y, 0.9), (0, 0, 0), trim, parent=root)
    for s in (-1, 1):
        cyl(f"GearM{s}", 0.15, 1.6, (s * 3.0, -1, 0.9), (0, 0, 0), trim, parent=root)
        cyl(f"GearWheel{s}", 0.55, 0.5, (s * 3.0, -1, 0.55), (0, math.pi / 2, 0), dark, parent=root)
    cyl("GearWheelN", 0.4, 0.4, (0, 14, 0.4), (0, math.pi / 2, 0), dark, parent=root)
    export("airplane.glb")


# --------------------------------------------------------------------------
# STREET FURNITURE & VEGETATION
# --------------------------------------------------------------------------
def build_streetlight():
    reset()
    metal = mat("PoleMetal", (0.18, 0.19, 0.2), 0.8, 0.45)
    lamp = mat("Lamp", (1, 0.9, 0.7), 0, 0.2, emit=(1.0, 0.82, 0.55), strength=4)
    root = empty("StreetLight")
    cyl("Base", 0.22, 0.6, (0, 0, 0.3), (0, 0, 0), metal, verts=12, parent=root)
    cyl("Pole", 0.12, 8.0, (0, 0, 4.2), (0, 0, 0), metal, r2=0.07, verts=12, parent=root)
    cyl("Arm", 0.05, 2.4, (0, 1.1, 8.0), (math.radians(-80), 0, 0), metal, verts=8, parent=root)
    box("Head", (0.42, 0.9, 0.16), (0, 2.3, 8.22), metal, bevel=0.03, parent=root)
    box("Bulb", (0.34, 0.76, 0.03), (0, 2.3, 8.13), lamp, parent=root)
    export("streetlight.glb")


def build_trafficlight():
    reset()
    metal = mat("PoleMetal", (0.18, 0.19, 0.2), 0.8, 0.45)
    house = mat("Dark", (0.03, 0.03, 0.03), 0.2, 0.5)
    r = mat("SignalRed", (0.5, 0, 0), 0, 0.2, emit=(1, 0.05, 0.02), strength=3)
    y = mat("SignalYellow", (0.4, 0.3, 0), 0, 0.2, emit=(1, 0.6, 0.0), strength=0.2)
    g = mat("SignalGreen", (0, 0.4, 0.1), 0, 0.2, emit=(0.1, 1, 0.4), strength=0.2)
    root = empty("TrafficLight")
    cyl("Pole", 0.11, 6.5, (0, 0, 3.25), (0, 0, 0), metal, verts=12, parent=root)
    cyl("Arm", 0.07, 5.5, (0, 2.7, 6.2), (math.pi / 2, 0, 0), metal, verts=10, parent=root)
    for i, yy in enumerate((2.5, 5.0)):
        box(f"Housing{i}", (0.36, 0.3, 1.0), (0, yy, 5.6), house, bevel=0.03, parent=root)
        for j, (mm, z) in enumerate(((r, 5.92), (y, 5.6), (g, 5.28))):
            cyl(f"L{i}{j}", 0.11, 0.05, (0, yy, z), (0, math.pi / 2, 0), mm, verts=16, parent=root)
            ob = bpy.data.objects[f"L{i}{j}"]
            ob.location.x = -0.17
    export("trafficlight.glb")


def build_tree(filename, conifer=False):
    reset()
    bark = mat("Bark", (0.13, 0.09, 0.06), 0, 0.9)
    leaves = mat("Leaves", (0.09, 0.17, 0.06), 0, 0.85)
    root = empty("Tree")
    if conifer:
        cyl("Trunk", 0.25, 3, (0, 0, 1.5), (0, 0, 0), bark, r2=0.18, verts=10, parent=root)
        for i in range(5):
            r = 2.6 - i * 0.45
            c = cyl(f"Cone{i}", r, 2.8, (0, 0, 2.6 + i * 1.6), (0, 0, 0), leaves, r2=0.1, verts=14, parent=root)
            for v in c.data.vertices:
                v.co.x += random.uniform(-0.15, 0.15)
                v.co.y += random.uniform(-0.15, 0.15)
    else:
        cyl("Trunk", 0.28, 4.5, (0, 0, 2.25), (0, 0, 0), bark, r2=0.18, verts=10, parent=root)
        for i in range(3):
            a = i * 2.1
            cyl(f"Branch{i}", 0.1, 2.2, (math.cos(a) * 0.6, math.sin(a) * 0.6, 4.2), (math.cos(a) * 0.7, math.sin(a) * -0.7, 0), bark, r2=0.05, verts=6, parent=root)
        for i in range(7):
            a = random.uniform(0, 2 * math.pi)
            d = random.uniform(0.4, 1.6)
            sphere(f"Crown{i}", random.uniform(1.4, 2.1), (math.cos(a) * d, math.sin(a) * d, random.uniform(5.0, 7.0)),
                   leaves, ico=True, subdiv=2, noise=0.18, parent=root)
    export(filename)


def build_props():
    # individual small props
    reset()
    red = mat("Hydrant", (0.7, 0.06, 0.04), 0.3, 0.4)
    root = empty("Hydrant")
    cyl("Body", 0.16, 0.7, (0, 0, 0.35), (0, 0, 0), red, verts=16, parent=root)
    sphere("Top", 0.17, (0, 0, 0.72), red, parent=root)
    cyl("Nozzle", 0.06, 0.45, (0, 0, 0.45), (0, math.pi / 2, 0), red, verts=10, parent=root)
    export("hydrant.glb")

    reset()
    orange = mat("ConeOrange", (0.95, 0.3, 0.02), 0, 0.5)
    white = mat("ConeWhite", (0.9, 0.9, 0.9), 0, 0.4)
    root = empty("Cone")
    box("Base", (0.45, 0.45, 0.04), (0, 0, 0.02), orange, parent=root)
    cyl("Body", 0.17, 0.7, (0, 0, 0.39), (0, 0, 0), orange, r2=0.03, verts=16, parent=root)
    cyl("Band", 0.125, 0.12, (0, 0, 0.42), (0, 0, 0), white, r2=0.105, verts=16, parent=root)
    export("cone.glb")

    reset()
    conc = mat("Concrete", (0.6, 0.6, 0.58), 0, 0.9)
    stripe = mat("Stripe", (0.9, 0.5, 0.05), 0, 0.5)
    root = empty("Barrier")
    b = box("Barrier", (0.6, 2.0, 0.85), (0, 0, 0.425), conc, taper=(0.4, 1.0), bevel=0.02, parent=root)
    box("BarrierStripe", (0.3, 2.01, 0.1), (0, 0, 0.7), stripe, parent=root)
    export("barrier.glb")

    reset()
    barrel = mat("BarrelRed", (0.65, 0.05, 0.03), 0.4, 0.45)
    hz = mat("Hazard", (0.95, 0.75, 0.05), 0.2, 0.4)
    root = empty("Barrel")
    cyl("Barrel", 0.3, 0.9, (0, 0, 0.45), (0, 0, 0), barrel, verts=20, parent=root)
    for z in (0.2, 0.7):
        cyl(f"Rib{z}", 0.31, 0.04, (0, 0, z), (0, 0, 0), hz, verts=20, parent=root)
    export("barrel.glb")

    reset()
    cont = mat("Paint", (0.6, 0.15, 0.08), 0.5, 0.5)
    trim = mat("Trim", (0.2, 0.2, 0.2), 0.6, 0.5)
    root = empty("Container")
    box("Box", (2.44, 6.06, 2.59), (0, 0, 1.295), cont, parent=root)
    for i in range(28):
        y = -2.9 + i * 0.215
        for s in (-1, 1):
            box(f"Rib{s}_{i}", (0.06, 0.09, 2.4), (s * 1.24, y, 1.295), cont, parent=root)
    box("Door", (2.3, 0.05, 2.45), (0, -3.04, 1.295), trim, parent=root)
    export("container.glb")

    reset()
    wood = mat("Wood", (0.42, 0.28, 0.15), 0, 0.8)
    metal = mat("PoleMetal", (0.15, 0.15, 0.16), 0.8, 0.4)
    root = empty("Bench")
    for i in range(3):
        box(f"Seat{i}", (1.8, 0.12, 0.04), (0, -0.15 + i * 0.15, 0.45), wood, bevel=0.01, parent=root)
    for i in range(2):
        box(f"Back{i}", (1.8, 0.04, 0.12), (0, 0.22, 0.65 + i * 0.16), wood, bevel=0.01, parent=root)
    for s in (-1, 1):
        box(f"Leg{s}", (0.06, 0.5, 0.45), (s * 0.8, 0.0, 0.22), metal, parent=root)
        box(f"BackLeg{s}", (0.06, 0.05, 0.5), (s * 0.8, 0.24, 0.65), metal, parent=root)
    export("bench.glb")

    reset()
    wood = mat("Crate", (0.5, 0.36, 0.2), 0, 0.85)
    dark = mat("CrateEdge", (0.32, 0.22, 0.12), 0, 0.85)
    root = empty("Crate")
    box("Crate", (1.2, 1.2, 1.2), (0, 0, 0.6), wood, bevel=0.01, parent=root)
    for s in (-1, 1):
        box(f"Brace{s}", (1.24, 0.1, 1.24), (0, s * 0.56, 0.6), dark, parent=root)
        box(f"BraceX{s}", (0.1, 1.24, 1.24), (s * 0.56, 0, 0.6), dark, parent=root)
    export("crate.glb")

    reset()
    body = mat("PumpBody", (0.85, 0.85, 0.85), 0.3, 0.35)
    red = mat("Stripe", (0.8, 0.05, 0.05), 0.2, 0.4)
    screen = mat("Lamp", (0.2, 0.8, 0.3), 0, 0.3, emit=(0.2, 1, 0.4), strength=1.5)
    dark = mat("Dark", (0.05, 0.05, 0.05), 0.2, 0.6)
    root = empty("Pump")
    box("Island", (1.2, 3.0, 0.2), (0, 0, 0.1), mat("Concrete", (0.6, 0.6, 0.58), 0, 0.9), parent=root)
    box("Pump", (0.6, 0.9, 1.8), (0, 0, 1.1), body, bevel=0.03, parent=root)
    box("PumpStripe", (0.62, 0.92, 0.25), (0, 0, 1.75), red, parent=root)
    box("PumpScreen", (0.62, 0.4, 0.25), (0, 0, 1.35), screen, parent=root)
    for s in (-1, 1):
        box(f"Hose{s}", (0.08, 0.08, 0.8), (s * 0.34, 0, 0.9), dark, parent=root)
    export("gaspump.glb")

    reset()
    green = mat("Paint", (0.12, 0.3, 0.16), 0.3, 0.5)
    root = empty("Dumpster")
    box("Body", (1.9, 1.2, 1.2), (0, 0, 0.7), green, taper=(1.0, 1.15), bevel=0.02, parent=root)
    box("Lid", (1.95, 1.4, 0.06), (0, 0, 1.33), mat("Dark", (0.05, 0.05, 0.05), 0.2, 0.6), parent=root)
    export("dumpster.glb")


def build_pedestrian():
    reset()
    skin = mat("Skin", (0.75, 0.55, 0.42), 0, 0.6)
    shirt = mat("Shirt", (0.6, 0.6, 0.6), 0, 0.8)
    pants = mat("Pants", (0.15, 0.17, 0.22), 0, 0.85)
    # each part exported with its pivot at the joint (origin)
    head = sphere("PedHead", 0.12, (0, 0, 0.13), skin, scale=(0.9, 1.0, 1.1))
    hair = sphere("PedHair", 0.125, (0, -0.012, 0.165), mat("Hair", (0.06, 0.04, 0.03), 0, 0.9), scale=(0.95, 1.0, 0.85))
    hair.parent = head
    torso = box("PedTorso", (0.42, 0.24, 0.62), (0, 0, 0.31), shirt, bevel=0.08, segs=3, taper=(1.0, 1.0))
    for v in torso.data.vertices:
        if v.co.z < 0.1:
            v.co.x *= 0.85
    arm = cyl("PedArm", 0.055, 0.66, (0, 0, -0.33), (0, 0, 0), shirt, r2=0.05, verts=10)
    hand = sphere("PedHand", 0.055, (0, 0, -0.68), skin)
    hand.parent = arm
    leg = cyl("PedLeg", 0.085, 0.88, (0, 0, -0.44), (0, 0, 0), pants, r2=0.065, verts=10)
    shoe = box("PedShoe", (0.11, 0.24, 0.08), (0, 0.04, -0.9), mat("Dark", (0.04, 0.04, 0.04), 0.1, 0.7), bevel=0.03)
    shoe.parent = leg
    export("pedestrian.glb")


if __name__ == "__main__":
    build_gun()
    build_sedan("sedan.glb", "sedan")
    build_sedan("taxi.glb", "taxi")
    build_sedan("police.glb", "police")
    build_bus()
    build_truck("truck.glb", "truck")
    build_truck("firetruck.glb", "fire")
    build_truck("ambulance.glb", "ambulance")
    build_airplane()
    build_streetlight()
    build_trafficlight()
    build_tree("tree.glb", False)
    build_tree("pine.glb", True)
    build_props()
    build_pedestrian()
    print("ALL ASSETS BUILT")
