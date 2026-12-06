"""Turn the VRoid base into Shiori. Run headless:
    blender -b -P build.py -- shiori-base.vrm shiori.vrm debug_dir

Blender axes: Z up, she faces -Y, her left is +X.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

SRC, OUT, DEBUG = sys.argv[sys.argv.index("--") + 1:][:3]
os.makedirs(DEBUG, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.preferences.addon_enable(module="bl_ext.user_default.vrm")
bpy.ops.import_scene.vrm(filepath=SRC)

arm = bpy.data.objects["Armature"]
body = bpy.data.objects["Body"]
hair = bpy.data.objects["Hair"]
face = bpy.data.objects["Face"]
ext = arm.data.vrm_addon_extension
sb = ext.spring_bone1
rng = np.random.default_rng(20)


def log(*a):
    print("[shiori]", *a, flush=True)


# ───────────────────────── Texture helpers ─────────────────────────
def read_img(name):
    im = bpy.data.images[name]
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    return a.reshape(h, w, 4)  # row 0 = bottom (v = 0)


def write_img(name, a, save_name=None):
    im = bpy.data.images[name]
    im.pixels.foreach_set(np.clip(a, 0, 1).astype(np.float32).ravel())
    im.update()
    path = os.path.join(DEBUG, (save_name or name.strip("_")) + ".png")
    im.filepath_raw = path
    im.file_format = "PNG"
    im.save()
    im.pack()


def new_img(name, a):
    h, w = a.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=True)
    write_img(name, a)
    return im


def THREE_SMOOTH(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def lum(a):
    return a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114


def sat(a):
    return a[..., :3].max(-1) - a[..., :3].min(-1)


def put(a, mask, rgb):
    for i in range(3):
        a[..., i] = np.where(mask, rgb[..., i] if np.ndim(rgb) > 1 else rgb[i], a[..., i])


def mat_index(ob, name_part):
    for i, m in enumerate(ob.data.materials):
        if name_part in m.name:
            return i
    raise KeyError(name_part)


def material_image(mat_name_part):
    m = next(m for m in bpy.data.materials if mat_name_part in m.name and not m.name.startswith("MToon Outline"))
    return m.vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source.name


def uv_mask(ob, mat_i, w, h, keep):
    """Texture pixels covered by the triangles of one material for which keep(world_corners, mesh, tri) is true."""
    me = ob.data
    uv = me.uv_layers.active.data
    mask = np.zeros((h, w), bool)
    me.calc_loop_triangles()
    for tri in me.loop_triangles:
        if tri.material_index != mat_i:
            continue
        if not keep([ob.matrix_world @ me.vertices[vi].co for vi in tri.vertices], me, tri):
            continue
        pts = np.array([uv[li].uv[:] for li in tri.loops]) * [w, h]
        x0, y0 = np.floor(pts.min(0)).astype(int)
        x1, y1 = np.ceil(pts.max(0)).astype(int)
        x0, y0 = max(x0, 0), max(y0, 0)
        x1, y1 = min(x1, w - 1), min(y1, h - 1)
        if x1 < x0 or y1 < y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = pts
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-9:
            continue
        l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / d
        l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / d
        inside = (l1 >= -0.02) & (l2 >= -0.02) & (1 - l1 - l2 >= -0.02)
        mask[y0:y1 + 1, x0:x1 + 1] |= inside
    return mask


def grow(mask, px=2):
    out = mask.copy()
    for d in range(1, px + 1):
        for dy, dx in ((d, 0), (-d, 0), (0, d), (0, -d)):
            out |= np.roll(np.roll(mask, dy, 0), dx, 1)
    return out


def group_weight(ob, me, tri, names):
    idx = {ob.vertex_groups[n].index for n in ob.vertex_groups.keys() if any(k in n for k in names)}
    return sum(g.weight for vi in tri.vertices for g in me.vertices[vi].groups if g.group in idx) / 3


# 1. Sleeves and shrug: light blue → white. The brown arm strap and the gold lotus trim go white too.
name = material_image("N00_007_01_Tops_01_CLOTH_01")
a = read_img(name)
L = lum(a)
opaque = a[..., 3] > 0.01
r, g, b = a[..., 0], a[..., 1], a[..., 2]
blue = opaque & (b - r > 0.05)
brown = opaque & (r - b > 0.06) & (r >= g) & (L < 0.62)
gold = opaque & (r - b > 0.12) & (g - b > 0.06) & (L >= 0.45)
t = np.clip(L / 0.80, 0, 1)
white = np.stack([0.60 + 0.385 * t, 0.60 + 0.38 * t, 0.605 + 0.375 * t], -1)
put(a, blue | brown, white)
put(a, gold, np.stack([0.86 + 0.12 * t] * 3, -1))
write_img(name, a)
log("sleeves recolored", int(blue.sum()), int(brown.sum()), int(gold.sum()))

# Inner bell cuffs (black, with gold edge) → white; the neck bow in the middle stays black.
name = material_image("N00_007_01_Tops_01_CLOTH_02")
a = read_img(name)
h, w = a.shape[:2]
cols = np.zeros((h, w), bool)
cols[:, : int(w * 0.30)] = True
cols[:, int(w * 0.70):] = True
opaque = a[..., 3] > 0.01
L = lum(a)
cuff = opaque & cols
t = np.clip(L / 0.5, 0, 1)
put(a, cuff, np.stack([0.80 + 0.15 * t, 0.80 + 0.15 * t, 0.81 + 0.15 * t], -1))
write_img(name, a)
log("inner cuffs", int(cuff.sum()))

# 2. Corset: brown → black, gold buttons stay.
name = material_image("N00_002_03_Tops_01_CLOTH_02")
a = read_img(name)
L = lum(a)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
opaque = a[..., 3] > 0.01
gold = (r - b > 0.15) & (g - b > 0.08) & (L > 0.38)
brownish = opaque & (r - b > 0.04) & ~gold & (L < 0.75)
put(a, brownish, np.stack([0.05 + 0.30 * L, 0.05 + 0.30 * L, 0.06 + 0.31 * L], -1))
bust_z = (arm.matrix_world @ arm.data.bones["J_Sec_L_Bust1"].head_local).z
Z_UB = bust_z - 0.045  # under-bust line: the high-waisted skirt rises to here
h, w = a.shape[:2]
corset_i = mat_index(body, "N00_002_03_Tops_01_CLOTH_02")
upper = grow(uv_mask(body, corset_i, w, h, lambda c, me, tri: sum(p.z for p in c) / 3 > Z_UB)) & opaque & ~gold
t = np.clip(L / 0.6, 0, 1)
put(a, upper, np.stack([0.90 + 0.07 * t, 0.90 + 0.07 * t, 0.91 + 0.07 * t], -1))
write_img(name, a)
log("corset", int(brownish.sum()), "blouse above z", round(Z_UB, 3), int(upper.sum()))

# High collar: skin between the corset top and the jaw becomes white blouse, with a grey stand collar.
skin_name = material_image("N00_000_00_Body_00_SKIN")
skin_i = mat_index(body, "Body_00_SKIN")
a = read_img(skin_name)
h, w = a.shape[:2]


def collar_band(lo, hi):
    return lambda c, me, tri: lo < sum(p.z for p in c) / 3 <= hi and group_weight(body, me, tri, ("Chest", "Neck", "Shoulder")) > 0.5


blouse = grow(uv_mask(body, skin_i, w, h, collar_band(Z_UB - 0.03, 1.372)))
collar = grow(uv_mask(body, skin_i, w, h, collar_band(1.372, 1.405)))
put(a, blouse, np.array([0.95, 0.95, 0.96]))
put(a, collar, np.array([0.80, 0.80, 0.83]))
write_img(skin_name, a)
log("collar px", int(blouse.sum()), int(collar.sum()))

# 3. Overskirt: black with a cool sheen, keeping its folds.
SKIRT_GREEN = np.array([44, 46, 49]) / 255
name = material_image("N00_002_03_Tops_01_CLOTH_01")
a = read_img(name)
opaque = a[..., 3] > 0.01
L = lum(a)
med = np.median(L[opaque])
k = np.clip(L / med, 0, 2.6)[..., None]
put(a, opaque, k * SKIRT_GREEN)
write_img(name, a)
log("skirt green, median L", round(float(med), 3))


# 4. Underskirt layers: frilled lace → white pleats with a straight hem.
def pleat(name, pleats=46, tone=0.95):
    a = read_img(name)
    h, w = a.shape[:2]
    opaque = a[..., 3] > 0.5
    rows = np.where(opaque.mean(1) > 0.02)[0]
    if len(rows) == 0:
        return
    full = np.where(opaque.mean(1) >= 0.97 * opaque.mean(1).max())[0]
    top, hem = rows.max(), full.min()  # v grows upward; the hem is the lowest full row
    cols = np.where(opaque[rows].any(0))[0]
    x0, x1 = cols.min(), cols.max() + 1
    u = (np.arange(w) - x0) / max(1, x1 - x0)
    tri = np.abs((u * pleats) % 1.0 - 0.5) * 2  # 0 at a fold, 1 between folds
    shade = 0.80 + 0.20 * tri ** 0.7
    region = np.zeros((h, w), bool)
    region[hem:top + 1, x0:x1] = True
    vv = (np.arange(h) - hem) / max(1, top - hem)
    depth = (0.94 + 0.06 * vv)[:, None]  # a touch darker toward the hem
    rgb = np.stack([tone * shade[None, :] * depth, tone * shade[None, :] * depth, (tone + 0.02) * shade[None, :] * depth], -1)
    put(a, region, rgb)
    a[..., 3] = np.where(region, 1.0, 0.0)
    write_img(name, a)
    log("pleated", name, "rows", hem, top, "cols", x0, x1)


pleat(material_image("N00_002_03_Tops_01_CLOTH_04"))
pleat(material_image("N00_002_03_Tops_01_CLOTH_05"), tone=0.90)

# 9a. Boots: black with a violet sheen.
name = material_image("N00_008_01_Shoes_01_CLOTH")
a = read_img(name)
L = lum(a)
sheen = np.clip((L - 0.25) / 0.5, 0, 1)
rgb = np.stack([L * 0.84 + 0.07 * sheen, L * 0.78 + 0.02 * sheen, L * 0.96 + 0.16 * sheen], -1) * 0.82
put(a, a[..., 3] > 0.01, rgb)
write_img(name, a)


# 9b. Tights: the black leg paint in the skin texture becomes sheer, by rasterizing the leg UVs.
def leg_mask(ob, mat_i, w, h):
    return uv_mask(ob, mat_i, w, h, lambda c, me, tri: group_weight(ob, me, tri, ("UpperLeg", "LowerLeg", "Foot", "ToeBase")) >= 0.5)


name = skin_name
a = read_img(name)
h, w = a.shape[:2]
legs = leg_mask(body, skin_i, w, h)
L = lum(a)
tights = legs & (L < 0.30)
# Grow the mask by 2 px so the anti-aliased edge of the paint is covered too.
tights = grow(tights) & legs & (L < 0.6)
SHEER = np.array([88, 70, 74]) / 255
put(a, tights, np.broadcast_to(SHEER, a.shape[:2] + (3,)))
write_img(name, a)
log("sheer tights px", int(tights.sum()), "leg px", int(legs.sum()))

# Eyebrows and eyelashes: silver like her hair.
for part, lo, hi in (("FaceBrow", 0.60, 0.86), ("FaceEyeline", 0.40, 0.74)):
    name = material_image(part)
    a = read_img(name)
    t = np.clip(lum(a) / 0.55, 0, 1)
    v = lo + (hi - lo) * t
    put(a, a[..., 3] > 0.01, np.stack([v, v, v * 1.04], -1))
    write_img(name, a)

# The scalp cap under the strands is shaded darker, so the layers read as depth.
name = material_image("HairBack_00_HAIR")
a = read_img(name)
a[..., :3] *= np.array([0.66, 0.66, 0.72])
write_img(name, a)

# 7. Dark feathered under-tips: a dark-tipped copy of the hair texture for the lower back and side strands.
hair_mat = next(m for m in bpy.data.materials if m.name.startswith("N00_000_Hair_00_HAIR"))
hair_img = hair_mat.vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
hme = hair.data
huv = hme.uv_layers.active.data
vz = np.zeros(len(hme.vertices))
vv = np.zeros(len(hme.vertices))
for lp in hme.loops:
    vv[lp.vertex_index] = huv[lp.index].uv[1]
for v in hme.vertices:
    vz[v.index] = (hair.matrix_world @ v.co).z
tip_low_v = np.corrcoef(vv, vz)[0, 1] > 0  # tips are at low v when v rises with height
log("hair v-z correlation", round(float(np.corrcoef(vv, vz)[0, 1]), 3), "tips at low v:", tip_low_v)
# Deeper toon shade, so the strands read as volume.
hm = hair_mat.vrm_addon_extension.mtoon1.extensions.vrmc_materials_mtoon
hm.shade_color_factor = (0.70, 0.70, 0.79)
hm.shading_toony_factor = 0.85
src = read_img(hair_img.name)
h, w = src.shape[:2]
v_from_root = (np.arange(h) / (h - 1)) if not tip_low_v else (1 - np.arange(h) / (h - 1))
cols = np.arange(w) / w
streak = np.clip(0.72 + 0.08 * np.sin(cols * math.tau * 11) + 0.05 * np.sin(cols * math.tau * 29 + 1.3), 0.6, 0.86)
DARK = np.array([0.19, 0.19, 0.225])


def tinted(name, strength, start):
    a = src.copy()
    blend = strength * np.clip((v_from_root[:, None] - (streak[None, :] - start)) / 0.12, 0, 1)
    dark = DARK * (0.75 + 0.5 * lum(a)[..., None])
    a[..., :3] = a[..., :3] * (1 - blend[..., None]) + dark * blend[..., None]
    img = new_img(name, a)
    m = hair_mat.copy()
    m.name = "Shiori_" + name
    mt = m.vrm_addon_extension.mtoon1
    mt.pbr_metallic_roughness.base_color_texture.index.source = img
    mt.extensions.vrmc_materials_mtoon.shade_multiply_texture.index.source = img
    hme.materials.append(m)
    return len(hme.materials) - 1


outer_i = tinted("HairOuterTips", 0.28, 0.0)  # outer strands: only a soft grey at the tips
under_i = tinted("HairUnderLayer", 1.0, 0.45)  # under-layer: dark from mid-length down

# Volume: back and side strands flare outward toward the ends; the bangs over her face stay.
braid_groups = {hair.vertex_groups[n].index for n in hair.vertex_groups.keys() if n.endswith("_14") or "_14_" in n}
AXIS = Vector((0.0, 0.012, 0.0))
for v in hme.vertices:
    if any(g.group in braid_groups and g.weight > 0.3 for g in v.groups):
        continue
    p = hair.matrix_world @ v.co
    wb = THREE_SMOOTH(-0.075, 0.0, p.y)
    wz = THREE_SMOOTH(1.64, 1.36, p.z)
    f = 1 + 0.10 * wb * wz
    q = Vector((AXIS.x + (p.x - AXIS.x) * f, AXIS.y + (p.y - AXIS.y) * f, p.z))
    v.co = hair.matrix_world.inverted() @ q
hme.update()

# Layers: back and side strands get a dark, feathered copy just under and below them.
bm = bmesh.new()
bm.from_mesh(hme)
bm.faces.ensure_lookup_table()
deform = bm.verts.layers.deform.active
seen = set()
picked = []
islands = 0
for f in bm.faces:
    if f.index in seen:
        continue
    stack, island = [f], []
    seen.add(f.index)
    while stack:
        cur = stack.pop()
        island.append(cur)
        for e in cur.edges:
            for nf in e.link_faces:
                if nf.index not in seen:
                    seen.add(nf.index)
                    stack.append(nf)
    islands += 1
    verts = {v for fc in island for v in fc.verts}
    cos = [hair.matrix_world @ v.co for v in verts]
    low = min(cos, key=lambda c: c.z)
    braid = sum(1 for v in verts if any(gi in braid_groups and wt > 0.3 for gi, wt in v[deform].items())) > len(verts) * 0.3
    if braid:
        continue
    side_or_back = low.y > -0.035 and (abs(low.x) > 0.045 or low.y > 0.03)
    if side_or_back and low.z < 1.43:
        picked.extend(island)
for fc in picked:
    fc.material_index = outer_i
dup = bmesh.ops.duplicate(bm, geom=picked)
mwi = hair.matrix_world.inverted()
for el in dup["geom"]:
    if isinstance(el, bmesh.types.BMFace):
        el.material_index = under_i
    elif isinstance(el, bmesh.types.BMVert):
        p = hair.matrix_world @ el.co
        k = THREE_SMOOTH(1.55, 1.38, p.z)  # roots stay hidden; the ends drop and tuck in
        # Always well inside the outer strands (no z-fighting at the roots); the ends drop below them.
        shrink = 1 - 0.075 + 0.035 * k
        q = Vector((AXIS.x + (p.x - AXIS.x) * shrink, AXIS.y + (p.y - AXIS.y) * shrink, p.z - 0.026 * k * (0.45 + 0.55 * min(1.0, abs(p.x) / 0.065))))  # less at the centre back
        el.co = mwi @ q
bm.to_mesh(hme)
bm.free()
log("hair islands", islands, "layered faces", len(picked))

# ───────────────────────── 3 + 4. Longer, asymmetric skirt ─────────────────────────
me = body.data
co = np.array([body.matrix_world @ v.co for v in me.vertices])
vert_mat = np.full(len(me.vertices), -1)
for p in me.polygons:
    for vi in p.vertices:
        vert_mat[vi] = p.material_index

OVER = mat_index(body, "N00_002_03_Tops_01_CLOTH_01")
BOW = mat_index(body, "N00_002_03_Tops_01_CLOTH_03")
UNDER = mat_index(body, "N00_002_03_Tops_01_CLOTH_04")
PETTI = mat_index(body, "N00_002_03_Tops_01_CLOTH_05")
LONG_DIR = math.atan2(0.25, -1.0)  # her right, a little to the back (Blender: -X right, +Y back)


def over_extra(theta):
    w = 0.5 + 0.5 * math.cos(theta - LONG_DIR)
    points = max(0.0, math.cos(5 * (theta - LONG_DIR))) ** 3
    return 0.07 + 0.19 * w + 0.035 * points


LAYERS = {
    OVER: dict(extra=over_extra, rigid_from=0.86, flare=0.22),
    UNDER: dict(extra=lambda th: 0.40, rigid_from=1.01, flare=0.20),
    PETTI: dict(extra=lambda th: 0.32, rigid_from=1.01, flare=0.18),
}
Z_TOP = 0.99
disp = np.zeros_like(co)
layer_pts = {}
for li, cfg in LAYERS.items():
    idx = np.where(vert_mat == li)[0]
    p = co[idx]
    theta = np.arctan2(p[:, 1], p[:, 0])
    # Hem height per vertex: the lowest vertex within ±12° around the body.
    dth = np.abs((theta[:, None] - theta[None, :] + math.pi) % math.tau - math.pi)
    zhem = np.where(dth < math.radians(12), p[None, :, 2], 9).min(1)
    s = np.clip((Z_TOP - p[:, 2]) / np.maximum(Z_TOP - zhem, 0.05), 0, 1.2)
    amount = np.clip((s - 0.04) / (cfg["rigid_from"] - 0.04), 0, 1)
    extra = np.array([cfg["extra"](t) for t in theta])
    d = amount * extra
    radial = np.stack([np.cos(theta), np.sin(theta)], -1)
    disp[idx, 0] = radial[:, 0] * d * cfg["flare"]
    disp[idx, 1] = radial[:, 1] * d * cfg["flare"]
    disp[idx, 2] = -d
    layer_pts[li] = idx
    log("layer", li, "verts", len(idx), "hem z", round(float(p[:, 2].min()), 3), "→", round(float((p[:, 2] - d).min()), 3))
# The skirt bow rides on the overskirt front.
bow_idx = np.where(vert_mat == BOW)[0]
over_idx = layer_pts[OVER]
for i in bow_idx:
    j = over_idx[np.argmin(np.linalg.norm(co[over_idx] - co[i], axis=1))]
    disp[i] = disp[j]
inv = body.matrix_world.inverted()
for i in np.where(np.abs(disp).sum(1) > 0)[0]:
    me.vertices[i].co = inv @ Vector(co[i] + disp[i])
# Flared sleeves: from mid forearm the sleeve and its bell cuff open out like a trumpet.
SLEEVE = mat_index(body, "N00_007_01_Tops_01_CLOTH_01")
CUFF = mat_index(body, "N00_007_01_Tops_01_CLOTH_02")
bone_pos = lambda n: arm.matrix_world @ arm.data.bones[n].head_local
flared = 0
for i in np.where((vert_mat == SLEEVE) | (vert_mat == CUFF))[0]:
    p = Vector(co[i])
    if abs(p.x) < 0.30:
        continue
    s_ = "L" if p.x > 0 else "R"
    a_, b_ = bone_pos(f"J_Bip_{s_}_LowerArm"), bone_pos(f"J_Bip_{s_}_Hand")
    axis = b_ - a_
    t = (p - a_).dot(axis) / axis.length_squared
    if t < 0.45:
        continue
    f = 1 + 0.32 * min(1.0, (t - 0.45) / 0.67) ** 1.6
    c = a_ + axis * t
    me.vertices[i].co = inv @ (c + (p - c) * f)
    flared += 1
log("sleeve verts flared", flared)
me.update()


def field(point, layer):
    idx = layer_pts[layer]
    dist = np.linalg.norm(co[idx] - point, axis=1)
    near = np.argsort(dist)[:6]
    wts = 1 / (dist[near] + 0.01)
    return (disp[idx][near] * wts[:, None]).sum(0) / wts.sum()


bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
eb = arm.data.edit_bones
suffix_layer = {"_01": OVER, "_04": UNDER, "_05": PETTI}
moved = 0
for bone in eb:
    if "Skirt" not in bone.name or "Coat" in bone.name:
        continue
    layer = next((li for sfx, li in suffix_layer.items() if sfx in bone.name), None)
    if layer is None:
        continue
    head = arm.matrix_world @ bone.head
    tail = arm.matrix_world @ bone.tail
    bone.head = arm.matrix_world.inverted() @ (head + Vector(field(np.array(head), layer)))
    bone.tail = arm.matrix_world.inverted() @ (tail + Vector(field(np.array(tail), layer)))
    moved += 1
log("skirt bones moved", moved)

# ───────────────────────── New bones: book, braid tassel ─────────────────────────
W = arm.matrix_world
Wi = W.inverted()


def gl_to_bl(v):
    return Vector((v[0], -v[2], v[1]))


hand = eb["J_Bip_L_Hand"]
hand_head = W @ hand.head
# Code-only book frame at rest: the arm-down hand frame turned by +90° about glTF Z (see src/vrm/vrmShiori.ts).
rz90 = Matrix.Rotation(math.radians(90), 3, "Z")  # glTF axes
book_off_gl = rz90 @ Vector((0.014, -0.062, 0.040))
hand_gl = Vector((hand_head.x, hand_head.z, -hand_head.y))
book_head_gl = hand_gl + book_off_gl
book_bone = eb.new("J_Adj_L_Book")
book_bone.parent = hand
book_bone.head = Wi @ gl_to_bl(book_head_gl)
book_bone.tail = Wi @ gl_to_bl(book_head_gl + rz90 @ Vector((0, 0.08, 0)))

# Braid end: lowest vertex of the braid strands.
hmw = hair.matrix_world
braid_vs = [v for v in hme.vertices if any(g.group in braid_groups and g.weight > 0.5 for g in v.groups)]
braid_cos = [hmw @ v.co for v in braid_vs]
zmin = min(c.z for c in braid_cos)
tip_ring = [c for c in braid_cos if c.z < zmin + 0.03]
braid_tip = sum(tip_ring, Vector()) / len(tip_ring)
braid_tip.z = zmin + 0.012
log("braid tip", tuple(round(x, 3) for x in braid_tip), "verts", len(braid_vs))
braid_parent = max((b for b in eb if b.name.startswith("J_Sec_Hair") and b.name.endswith("_14")), key=lambda b: int(b.name[10]))
SEG = 0.035
t1 = eb.new("J_Sec_BraidTassel1")
t1.parent = braid_parent
t1.head = Wi @ braid_tip
t1.tail = Wi @ (braid_tip + Vector((0, 0, -SEG)))
t2 = eb.new("J_Sec_BraidTassel2")
t2.parent = t1
t2.use_connect = True
t2.tail = Wi @ (braid_tip + Vector((0, 0, -2 * SEG)))
t3 = eb.new("J_Sec_BraidTassel2_end")
t3.parent = t2
t3.use_connect = True
t3.tail = Wi @ (braid_tip + Vector((0, 0, -2.6 * SEG)))
log("braid parent", braid_parent.name)
bpy.ops.object.mode_set(mode="OBJECT")

# ───────────────────────── Extras atlas and material ─────────────────────────
ATLAS = 256
atlas = np.zeros((ATLAS, ATLAS, 4), np.float32)
PATCH = {}


def patch(name, col, row, fill):
    x0, y0 = col * 64, row * 64
    yy, xx = np.mgrid[0:64, 0:64] / 63.0
    atlas[y0:y0 + 64, x0:x0 + 64] = fill(xx, yy)
    PATCH[name] = (x0 / ATLAS, y0 / ATLAS, 64 / ATLAS)


def solid(rgb):
    return lambda xx, yy: np.concatenate([np.broadcast_to(np.array(rgb) / 255, xx.shape + (3,)), np.ones(xx.shape + (1,))], -1)


def plaster_fill(xx, yy):
    edge = np.minimum(np.minimum(xx, 1 - xx), np.minimum(yy, 1 - yy))
    base = (0.90 + 0.08 * np.clip(edge / 0.12, 0, 1))[..., None] * np.array([1.0, 0.985, 0.96])
    return np.concatenate([base, np.ones(xx.shape + (1,))], -1)


def spine_fill(xx, yy):
    ridge = np.zeros_like(yy)
    for c in (0.18, 0.39, 0.61, 0.82):
        ridge += np.exp(-((yy - c) / 0.03) ** 2)
    rgb = np.array([0.30, 0.15, 0.11]) * (0.85 + 0.6 * ridge[..., None])
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)


def pages_fill(xx, yy):
    lines = 0.93 + 0.05 * np.sin(yy * 120) ** 2
    rgb = np.array([0.95, 0.91, 0.82]) * lines[..., None]
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)


def cover_fill(xx, yy):
    edge = np.minimum(np.minimum(xx, 1 - xx), np.minimum(yy, 1 - yy))
    frame = (edge > 0.07) & (edge < 0.10)
    rgb = np.where(frame[..., None], np.array([0.62, 0.50, 0.25]), np.array([0.17, 0.29, 0.24]))
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)


def feather_fill(xx, yy):
    vein = np.exp(-((xx - 0.5) / 0.05) ** 2)
    barbs = 0.5 + 0.5 * np.sin((yy * 22 + np.abs(xx - 0.5) * 14) * math.pi)
    v = 0.16 + 0.10 * barbs * (1 - vein) + 0.30 * vein + 0.12 * yy
    rgb = np.stack([v, v, v * 1.12], -1)
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)


def bead_fill(xx, yy):
    d = np.hypot(xx - 0.35, yy - 0.65)
    rgb = np.array([0.78, 0.07, 0.13]) * (0.85 + 0.15 * (1 - d))[..., None]
    rgb = np.where((d < 0.12)[..., None], np.array([1.0, 0.75, 0.75]), rgb)
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)


patch("bead", 0, 0, bead_fill)
patch("plaster", 1, 0, plaster_fill)
patch("cover", 2, 0, cover_fill)
patch("spine", 3, 0, spine_fill)
patch("pages", 0, 1, pages_fill)
patch("feather", 1, 1, feather_fill)
patch("gold", 2, 1, solid((176, 140, 70)))
patch("red", 3, 1, solid((170, 20, 36)))
atlas_img = new_img("ShioriExtras", atlas)

base_cloth = next(m for m in bpy.data.materials if m.name.startswith("N00_008_01_Shoes_01_CLOTH"))
extras_mat = base_cloth.copy()
extras_mat.name = "Shiori_Extras"
xm = extras_mat.vrm_addon_extension.mtoon1
xm.pbr_metallic_roughness.base_color_texture.index.source = atlas_img
xm.pbr_metallic_roughness.base_color_factor = (1, 1, 1, 1)
xm.extensions.vrmc_materials_mtoon.shade_multiply_texture.index.source = atlas_img
xm.extensions.vrmc_materials_mtoon.shade_color_factor = (0.72, 0.66, 0.70)
xm.extensions.vrmc_materials_mtoon.matcap_factor = (0, 0, 0)


# ───────────────────────── Mesh builder ─────────────────────────
class Part:
    def __init__(self, name, material=None):
        self.material = material
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.dl = self.bm.verts.layers.deform.new()
        self.name = name
        self.groups = []

    def group(self, bone):
        if bone not in self.groups:
            self.groups.append(bone)
        return self.groups.index(bone)

    def face(self, pts, uvs, patch_name, weights):
        """pts: Blender world coords; uvs: 0..1 inside the patch; weights: list of {bone: w} per vertex."""
        x0, y0, s = PATCH[patch_name]
        pad = s * 0.06
        vs = []
        for p, wmap in zip(pts, weights):
            v = self.bm.verts.new(p)
            for bone, wt in wmap.items():
                v[self.dl][self.group(bone)] = wt
            vs.append(v)
        f = self.bm.faces.new(vs)
        for lp, (u, v) in zip(f.loops, uvs):
            lp[self.uv].uv = (x0 + pad + u * (s - 2 * pad), y0 + pad + v * (s - 2 * pad))
        return f

    def object(self):
        mesh = bpy.data.meshes.new(self.name)
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-6)
        self.bm.normal_update()
        self.bm.to_mesh(mesh)
        self.bm.free()
        ob = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(ob)
        for bone in self.groups:
            ob.vertex_groups.new(name=bone)
        mesh.materials.append(self.material or extras_mat)
        ob.parent = arm
        mod = ob.modifiers.new("Armature", "ARMATURE")
        mod.object = arm
        return ob


def box(part, center, axes, half, patch_name, wmap, uv_axes=(0, 1)):
    """An oriented box. axes: three unit Vectors; half: half sizes along them."""
    c = Vector(center)
    corners = {}
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                corners[(sx, sy, sz)] = c + axes[0] * sx * half[0] + axes[1] * sy * half[1] + axes[2] * sz * half[2]
    quads = [
        [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)],
        [(-1, 1, -1), (1, 1, -1), (1, -1, -1), (-1, -1, -1)],
        [(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)],
        [(1, 1, -1), (-1, 1, -1), (-1, 1, 1), (1, 1, 1)],
        [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)],
        [(-1, 1, -1), (-1, -1, -1), (-1, -1, 1), (-1, 1, 1)],
    ]
    for q in quads:
        uvs = [((k[uv_axes[0]] + 1) / 2, (k[uv_axes[1]] + 1) / 2) for k in q]
        part.face([corners[k] for k in q], uvs, patch_name, [wmap] * 4)


def sphere(part, center, radius, patch_name, wmap, seg=10, rings=7):
    c = Vector(center)
    grid = []
    for i in range(rings + 1):
        ph = math.pi * i / rings
        grid.append([c + radius * Vector((math.sin(ph) * math.cos(math.tau * j / seg), math.sin(ph) * math.sin(math.tau * j / seg), math.cos(ph))) for j in range(seg)])
    for i in range(rings):
        for j in range(seg):
            j2 = (j + 1) % seg
            pts = [grid[i][j], grid[i + 1][j], grid[i + 1][j2], grid[i][j2]]
            uvs = [(j / seg, 1 - i / rings), (j / seg, 1 - (i + 1) / rings), ((j + 1) / seg, 1 - (i + 1) / rings), ((j + 1) / seg, 1 - i / rings)]
            if i == 0:
                pts, uvs = [pts[0], pts[1], pts[2]], [uvs[0], uvs[1], uvs[2]]
            elif i == rings - 1:
                pts, uvs = [pts[0], pts[1], pts[3]], [uvs[0], uvs[1], uvs[3]]
            part.face(pts, uvs, patch_name, [wmap] * len(pts))


def feather(part, root, direction, side, length, width, patch_name, weight_fn):
    """A double-sided leaf-shaped feather from root along direction; side is the width axis."""
    d = Vector(direction).normalized()
    s = Vector(side).normalized()
    n = d.cross(s).normalized()
    steps = 6
    left, right = [], []
    for i in range(steps + 1):
        t = i / steps
        half = width * 0.5 * math.sin(math.pi * min(1.0, t * 1.15 + 0.08)) ** 0.8
        curl = n * (0.15 * length * t * t)
        p = Vector(root) + d * (length * t) + curl
        left.append((p - s * half, t))
        right.append((p + s * half, t))
    for i in range(steps):
        (a, ta), (b, tb) = left[i], left[i + 1]
        (c, tc), (e, te) = right[i + 1], right[i]
        pts = [a, b, c, e]
        uvs = [(0, ta), (0, tb), (1, tc), (1, te)]
        part.face(pts, uvs, patch_name, [weight_fn(p) for p in pts])
        part.face(list(reversed(pts)), list(reversed(uvs)), patch_name, [weight_fn(p) for p in reversed(pts)])


extras = Part("ShioriExtras")

# 5. Red bead with a small feather tassel under it, on its own spring chain.
bead_c = braid_tip + Vector((0, 0, -0.006))
sphere(extras, bead_c, 0.0105, "bead", {"J_Sec_BraidTassel1": 1.0})
for k, (dx, dy) in enumerate(((0.0, 0.0), (0.006, 0.004), (-0.006, 0.003))):
    root = bead_c + Vector((dx * 0.5, dy * 0.5, -0.008))
    tip_dir = Vector((dx * 4, dy * 4 + 0.02, -1))
    feather(
        extras, root, tip_dir, Vector((1, -0.3 * k, 0)), 0.065 - 0.008 * k, 0.016, "feather",
        lambda p: {"J_Sec_BraidTassel1": max(0.0, 1 - (bead_c.z - p.z) / SEG), "J_Sec_BraidTassel2": min(1.0, (bead_c.z - p.z) / SEG)},
    )

# 6. Nose plaster on the bridge of the nose.
fme = face.data
fmw = face.matrix_world
nose = min((fmw @ v.co for v in fme.vertices if abs((fmw @ v.co).x) < 0.004 and 1.45 < (fmw @ v.co).z < 1.56), key=lambda c: c.y)
log("nose tip", tuple(round(x, 4) for x in nose))
from mathutils.bvhtree import BVHTree

plaster_mat = extras_mat.copy()
plaster_mat.name = "Shiori_Plaster"
pm = plaster_mat.vrm_addon_extension.mtoon1.extensions.vrmc_materials_mtoon
pm.outline_width_mode = "none"
pm.outline_width_factor = 0.0
pm.shade_color_factor = (0.88, 0.84, 0.84)
plaster = Part("ShioriPlaster", plaster_mat)
tree = BVHTree.FromObject(face, bpy.context.evaluated_depsgraph_get())
pc = nose + Vector((0, 0, 0.0075))
nrm = Vector((0, -1, 0.35)).normalized()
right = Vector((0, 0, 1)).cross(nrm).normalized()
upv = nrm.cross(right).normalized()
rot = Matrix.Rotation(math.radians(45), 3, nrm)  # a diamond, as in the comic
right, upv = rot @ right, rot @ upv
HALF, N = 0.006, 4
grid = {}
for i in range(N + 1):
    for j in range(N + 1):
        u, v = i / N * 2 - 1, j / N * 2 - 1
        p = pc + right * (u * HALF) + upv * (v * HALF)
        hit, hn, _, _ = tree.ray_cast(fmw.inverted() @ (p + nrm * 0.03), fmw.inverted().to_3x3() @ -nrm)
        grid[i, j] = (fmw @ hit + nrm * 0.0009) if hit else p
for i in range(N):
    for j in range(N):
        pts = [grid[i, j], grid[i + 1, j], grid[i + 1, j + 1], grid[i, j + 1]]
        uvs = [(i / N, j / N), ((i + 1) / N, j / N), ((i + 1) / N, (j + 1) / N), (i / N, (j + 1) / N)]
        plaster.face(pts, uvs, "plaster", [{"J_Bip_C_Head": 1.0}] * 4)

# 8. The book, built in the code-only model's book frame (glTF axes) and turned into place.
def book_pt(x, y, z):
    return gl_to_bl(book_head_gl + rz90 @ Vector((x, y, z)))


BW, BH, BY = 0.16, 0.23, 0.069
bw = {"J_Adj_L_Book": 1.0}


def book_box(x0, x1, y0, y1, z0, z1, patch_name, uv_axes=(0, 1)):
    c = book_pt((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    ax = [(book_pt(1, 0, 0) - book_pt(0, 0, 0)).normalized(), (book_pt(0, 1, 0) - book_pt(0, 0, 0)).normalized(), (book_pt(0, 0, 1) - book_pt(0, 0, 0)).normalized()]
    box(extras, c, ax, ((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2), patch_name, bw, uv_axes)


book_box(0.0, BW, BY - BH / 2, BY + BH / 2, 0.017, 0.023, "cover")
book_box(0.0, BW, BY - BH / 2, BY + BH / 2, -0.023, -0.017, "cover")
book_box(0.004, BW - 0.005, BY - BH / 2 + 0.006, BY + BH / 2 - 0.006, -0.017, 0.017, "pages", (2, 1))
# Rounded spine: half cylinder on the -x side.
seg = 8
for i in range(seg):
    a0 = math.pi / 2 + math.pi * i / seg
    a1 = math.pi / 2 + math.pi * (i + 1) / seg
    r = 0.0235
    pts = [book_pt(r * math.cos(a0) * 0.8, BY - BH / 2, r * math.sin(a0)), book_pt(r * math.cos(a1) * 0.8, BY - BH / 2, r * math.sin(a1)),
           book_pt(r * math.cos(a1) * 0.8, BY + BH / 2, r * math.sin(a1)), book_pt(r * math.cos(a0) * 0.8, BY + BH / 2, r * math.sin(a0))]
    extras.face(pts, [(i / seg, 0), ((i + 1) / seg, 0), ((i + 1) / seg, 1), (i / seg, 1)], "spine", [bw] * 4)

extras_ob = extras.object()
plaster_ob = plaster.object()
log("extras verts", len(extras_ob.data.vertices), "plaster verts", len(plaster_ob.data.vertices))

# Join into Body so the exporter treats it like the rest of the outfit.
bpy.ops.object.select_all(action="DESELECT")
extras_ob.select_set(True)
plaster_ob.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()

# ───────────────────────── Springs and colliders ─────────────────────────
uuid_of_group = {g.vrm_name: g.uuid for g in sb.collider_groups}
log("collider groups", list(uuid_of_group))
group_by_uuid = {g.uuid: g for g in sb.collider_groups}

# Lower-leg capsules, so the longer skirt does not pass through the shins.
for side in ("L", "R"):
    col = sb.add_collider(bpy.context, arm)
    col.node.bone_name = f"J_Bip_{side}_LowerLeg"
    col.shape_type = "Capsule"
    col.shape.capsule.radius = 0.058
    col.shape.capsule.offset = (0, 0.02, 0)
    col.shape.capsule.tail = (0, 0.33, 0)
    group = next((g for g in sb.collider_groups if g.vrm_name == f"J_Bip_{side}_UpperLeg"), None)
    if group is None:
        group = sb.add_collider_group()
        group.vrm_name = f"J_Bip_{side}_LowerLeg"
    ref = group.add_collider()
    ref.collider_uuid = col.uuid
    log("collider", col.node.bone_name, "→ group", group.vrm_name)

# Tassel spring, with the braid's collider groups.
braid_spring = next(s for s in sb.springs if s.joints and s.joints[0].node.bone_name.endswith("_14"))
# Read what we need first: adding a spring reallocates the collection and invalidates braid_spring.
braid_center = braid_spring.center.bone_name
braid_group_uuids = [ref.collider_group_uuid for ref in braid_spring.collider_groups]
tassel = sb.add_spring()
tassel.vrm_name = "BraidTassel"
tassel.center.bone_name = braid_center
for bone_name in ("J_Sec_BraidTassel1", "J_Sec_BraidTassel2", "J_Sec_BraidTassel2_end"):
    j = tassel.add_joint()
    j.node.bone_name = bone_name
    j.hit_radius = 0.008
    j.stiffness = 0.35
    j.gravity_power = 0.25
    j.gravity_dir = (0, 0, -1)
    j.drag_force = 0.35
for group_uuid in braid_group_uuids:
    tassel.add_collider_group().collider_group_uuid = group_uuid
log("tassel collider groups", len(tassel.collider_groups))

# ───────────────────────── Meta and export ─────────────────────────
meta = ext.vrm1.meta
meta.vrm_name = "Shirogane Shiori"
meta.version = "0.3"
# Strict model licence (see public/models/LICENSE.md): no alterations, no redistribution.
meta.modification = "prohibited"
meta.allow_redistribution = False
log("meta", meta.vrm_name, meta.version, [a.value for a in meta.authors], meta.modification, meta.allow_redistribution)
bpy.ops.object.select_all(action="DESELECT")
bpy.context.view_layer.objects.active = arm
res = bpy.ops.export_scene.vrm(filepath=OUT)
log("export", res, os.path.getsize(OUT))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(DEBUG, "shiori.blend"))
