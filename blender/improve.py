"""Refine Shiori VRM to better match the 2D reference art:
- Voluminous rounded silver-white crane-wing bob + clean non-clipping back hair
- Inward-curling feathered dark charcoal under-tips on both sides of the jaw
- Symmetric scalloped gothic-Victorian overskirt + soft flowing light-grey underskirt
- Refined left sleeve cuff (no book clipping) + detailed hardcover book with 3D spine ribs

Usage:
    blender -b -P blender/improve.py -- input.vrm output.vrm debug_dir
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


def log(*a):
    print("[shiori-improve]", *a, flush=True)


def smoothstep(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def read_img(im):
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def write_img(im, a, save_name=None):
    im.pixels.foreach_set(np.clip(a, 0.0, 1.0).astype(np.float32).ravel())
    im.update()
    if save_name:
        path = os.path.join(DEBUG, save_name + ".png")
        im.filepath_raw = path
        im.file_format = "PNG"
        im.save()
    im.pack()


def lum(a):
    return a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114


def mat_index(ob, name_part):
    for i, m in enumerate(ob.data.materials):
        if name_part in m.name:
            return i
    raise KeyError(name_part)


def material_image(mat_name_part):
    m = next(
        m for m in bpy.data.materials
        if mat_name_part in m.name and not m.name.startswith("MToon Outline")
    )
    return m.vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source


# ==============================================================================
# 1. HAIR: Clean back, voluminous crane-wing bob, inward-curling dark feathers
# ==============================================================================
hme = hair.data
hmw = hair.matrix_world
hmwi = hmw.inverted()

outer_mat_i = mat_index(hair, "Shiori_HairOuterTips")
under_mat_i = mat_index(hair, "Shiori_HairUnderLayer")
base_hair_i = mat_index(hair, "N00_000_Hair_00_HAIR")

# 1a. Delete the old clipping Shiori_HairUnderLayer faces completely.
bm = bmesh.new()
bm.from_mesh(hme)
old_under_faces = [f for f in bm.faces if f.material_index == under_mat_i]
log("removing old under-layer faces:", len(old_under_faces))
bmesh.ops.delete(bm, geom=old_under_faces, context="FACES")
# Clean up any loose verts left behind
loose_verts = [v for v in bm.verts if not v.link_faces]
if loose_verts:
    bmesh.ops.delete(bm, geom=loose_verts, context="VERTS")
bm.to_mesh(hme)
bm.free()
hme.update()

# 1b. Reshape outer bob (excluding the braid _14) to Shiori's fluffy rounded silhouette.
braid_groups = {
    hair.vertex_groups[n].index
    for n in hair.vertex_groups.keys()
    if n.endswith("_14") or "_14_" in n
}

HEAD_C = Vector((0.0, 0.016, 1.545))
for v in hme.vertices:
    if any(g.group in braid_groups and g.weight > 0.25 for g in v.groups):
        continue
    p = hmw @ v.co
    dx = p.x - HEAD_C.x
    dy = p.y - HEAD_C.y
    dz = p.z - HEAD_C.z

    # Determine if this is front bang (keep clear of eyes/nose, give soft sweep)
    is_front_bang = (p.y < -0.042) and (abs(p.x) < 0.068) and (p.z < 1.59)
    if is_front_bang:
        # Gently lift and curve front bangs slightly outward so they look thicker & airy
        w_bang = smoothstep(1.60, 1.48, p.z)
        q = Vector((p.x * (1.0 + 0.04 * w_bang), p.y - 0.005 * w_bang, p.z))
        v.co = hmwi @ q
        continue

    # Bell-shaped crane-wing bob volume:
    # Puff outward around cheek/temple height (z ~ 1.47-1.56), tuck inward at lower tips (z < 1.43)
    w_crown = smoothstep(1.66, 1.56, p.z)
    # Peak puff at z = 1.485
    bell = math.exp(-((p.z - 1.485) / 0.075) ** 2)
    # Inward curl below z = 1.445
    tuck = smoothstep(1.455, 1.385, p.z)

    # Stronger outward puff on the sides (|x|), gentler on the back (+y)
    side_w = smoothstep(0.025, 0.085, abs(dx))
    back_w = smoothstep(-0.01, 0.075, dy)

    fx = 1.0 + (0.18 * bell + 0.05 * w_crown) * (0.45 + 0.55 * side_w) - 0.11 * tuck
    fy = 1.0 + (0.12 * bell + 0.04 * w_crown) * (0.35 + 0.65 * back_w) - 0.08 * tuck

    # Soften/even out the back hem so there is no jagged inverted-V notch
    z_adj = 0.0
    if p.y > 0.035 and p.z < 1.45:
        # Slight upward curve at very low back tips + gentle rounding
        back_center = 1.0 - smoothstep(0.0, 0.09, abs(dx))
        z_adj = 0.008 * tuck * (1.0 - 0.5 * back_center)
    elif side_w > 0.3 and p.z < 1.43:
        # Subtle upward lift on the very outer bottom tips to accentuate the rounded curl
        z_adj = 0.006 * tuck

    q = Vector((HEAD_C.x + dx * fx, HEAD_C.y + dy * fy, p.z + z_adj))
    v.co = hmwi @ q

hme.update()
log("reshaped outer bob vertices")

# 1c. Repaint hair textures:
#     - Shiori_HairOuterTips: clean luminous silver-white with only subtle cool shadow at very tips
#     - Shiori_HairUnderLayer: crisp feathered charcoal-grey barb texture
huv = hme.uv_layers.active.data
vz = np.array([(hmw @ v.co).z for v in hme.vertices])
vv = np.zeros(len(hme.vertices))
for lp in hme.loops:
    vv[lp.vertex_index] = huv[lp.index].uv[1]
tip_low_v = np.corrcoef(vv, vz)[0, 1] > 0

base_hair_img = hme.materials[base_hair_i].vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
base_src = read_img(base_hair_img)
h, w = base_src.shape[:2]
v_from_root = (np.arange(h) / (h - 1)) if not tip_low_v else (1.0 - np.arange(h) / (h - 1))
cols = np.arange(w) / w

# Clean silver-white outer tips (soft subtle silver-grey at very bottom 10%, NO harsh black!)
outer_img = hme.materials[outer_mat_i].vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
outer_a = base_src.copy()
soft_tip = 0.14 * np.clip((v_from_root[:, None] - 0.86) / 0.14, 0.0, 1.0)
outer_a[..., :3] = outer_a[..., :3] * (1.0 - soft_tip[..., None]) + np.array([0.48, 0.49, 0.54]) * soft_tip[..., None]
write_img(outer_img, outer_a, "hair_outer_clean")

# Feathered charcoal under-layer texture (layered dark crane wing-tip barbs)
under_img = hme.materials[under_mat_i].vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
under_a = base_src.copy()
feather_wave = 0.5 + 0.5 * np.sin((v_from_root[:, None] * 26.0 + np.sin(cols[None, :] * math.tau * 18.0) * 1.4) * math.pi)
barb_shade = 0.11 + 0.13 * feather_wave * (0.35 + 0.65 * lum(base_src))
# Smooth gradient from mid-silver near root to rich charcoal-feathered at lower half
under_blend = np.clip((v_from_root[:, None] - 0.25) / 0.28, 0.0, 1.0)
charcoal = np.stack([barb_shade, barb_shade * 1.01, barb_shade * 1.08], -1)
under_a[..., :3] = under_a[..., :3] * (1.0 - under_blend[..., None]) + charcoal * under_blend[..., None]
write_img(under_img, under_a, "hair_under_feathers")

# Tune MToon shading on hair for crisp anime volume
for mi in (base_hair_i, outer_mat_i):
    mt = hme.materials[mi].vrm_addon_extension.mtoon1.extensions.vrmc_materials_mtoon
    mt.shade_color_factor = (0.72, 0.73, 0.81)
    mt.shading_toony_factor = 0.82
    mt.shading_shift_factor = -0.05

umt = hme.materials[under_mat_i].vrm_addon_extension.mtoon1.extensions.vrmc_materials_mtoon
umt.shade_color_factor = (0.55, 0.56, 0.64)
umt.shading_toony_factor = 0.85

# 1d. Build NEW non-clipping feathered dark under-layer on BOTH jaw/cheek sides ONLY!
#     Never duplicate center-back strands -> 0% clipping on the back of the head!
bm = bmesh.new()
bm.from_mesh(hme)
bm.faces.ensure_lookup_table()
deform = bm.verts.layers.deform.active

seen = set()
side_picked = []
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
    verts = {v for fc in island for v in fc.verts}
    if sum(1 for v in verts if any(gi in braid_groups and wt > 0.25 for gi, wt in v[deform].items())) > len(verts) * 0.25:
        continue
    cos = [hmw @ v.co for v in verts]
    low = min(cos, key=lambda c: c.z)
    avg_x = sum(c.x for c in cos) / len(cos)
    avg_y = sum(c.y for c in cos) / len(cos)
    # Pick ONLY cheek/jaw side strands (NOT front bangs, NOT center-back!)
    is_side_jaw = (abs(low.x) > 0.048) and (-0.045 < low.y < 0.068) and (low.z < 1.465) and (avg_y < 0.060)
    if is_side_jaw:
        side_picked.extend(island)

log("side feathered under-layer faces picked:", len(side_picked))
if side_picked:
    dup = bmesh.ops.duplicate(bm, geom=side_picked)
    for el in dup["geom"]:
        if isinstance(el, bmesh.types.BMFace):
            el.material_index = under_mat_i
        elif isinstance(el, bmesh.types.BMVert):
            p = hmw @ el.co
            dx = p.x - HEAD_C.x
            dy = p.y - HEAD_C.y
            # Upper part stays deeply hidden INSIDE the outer bob (zero clipping!)
            # Lower tips emerge below the white bob and curl INWARD toward the jaw like crane feathers
            k = smoothstep(1.53, 1.40, p.z)
            shrink_x = 0.85 - 0.07 * k  # curls smoothly inward toward jawline
            shrink_y = 0.82 - 0.04 * k
            dz_drop = -0.024 * k
            # Pull slightly forward toward the cheeks at the very tips so they frame the jaw in front view
            dy_fwd = -0.016 * k * smoothstep(0.035, 0.085, abs(dx))
            q = Vector((
                HEAD_C.x + dx * shrink_x,
                HEAD_C.y + dy * shrink_y + dy_fwd,
                p.z + dz_drop,
            ))
            el.co = hmwi @ q

bm.to_mesh(hme)
bm.free()
hme.update()


# ==============================================================================
# 2. SKIRT: Symmetric scalloped gothic-Victorian overskirt + soft flowing underskirt
# ==============================================================================
me = body.data
bmw = body.matrix_world
bmwi = bmw.inverted()

OVER = mat_index(body, "N00_002_03_Tops_01_CLOTH_01")
BOW = mat_index(body, "N00_002_03_Tops_01_CLOTH_03")
UNDER = mat_index(body, "N00_002_03_Tops_01_CLOTH_04")
PETTI = mat_index(body, "N00_002_03_Tops_01_CLOTH_05")

co = np.array([bmw @ v.co for v in me.vertices])
vert_mat = np.full(len(me.vertices), -1)
for poly in me.polygons:
    for vi in poly.vertices:
        vert_mat[vi] = poly.material_index

Z_WAIST = 0.99
CENTER_XY = np.array([0.0, 0.01])

# Target hem height functions (theta = atan2(y, x); front is -pi/2, back is +pi/2, sides are 0 and pi)
def target_over_hem(theta):
    # phi = 0 at front (-pi/2), pi at back (+pi/2), +-pi/2 at sides
    phi = (theta + math.pi / 2.0 + math.pi) % math.tau - math.pi
    aphi = abs(phi)
    # Front center arched up to ~0.58, cascading down to ~0.41 at sides and ~0.39 at back
    arch = 0.63 - 0.21 * smoothstep(0.0, 1.25, aphi) - 0.04 * smoothstep(1.25, math.pi, aphi)
    # Rich symmetric scalloped Gothic-Victorian waves
    scallop = 0.022 * math.cos(6.0 * phi)
    return arch + scallop


def target_under_hem(theta):
    phi = (theta + math.pi / 2.0 + math.pi) % math.tau - math.pi
    # Long, flowing ankle-grazing underskirt (~0.245) with gentle organic hem wave
    return 0.245 + 0.012 * math.cos(7.0 * phi)


def target_petti_hem(theta):
    phi = (theta + math.pi / 2.0 + math.pi) % math.tau - math.pi
    return 0.275 + 0.010 * math.cos(7.0 * phi)


SKIRT_CFG = {
    OVER: dict(hem_fn=target_over_hem, r_base=0.152, r_flare=0.260, wave_n=8, wave_amp=0.036),
    UNDER: dict(hem_fn=target_under_hem, r_base=0.126, r_flare=0.220, wave_n=7, wave_amp=0.028),
    PETTI: dict(hem_fn=target_petti_hem, r_base=0.114, r_flare=0.195, wave_n=7, wave_amp=0.022),
}

disp = np.zeros_like(co)
layer_pts = {}

for li, cfg in SKIRT_CFG.items():
    idx = np.where(vert_mat == li)[0]
    p = co[idx]
    rel = p[:, :2] - CENTER_XY
    theta = np.arctan2(rel[:, 1], rel[:, 0])
    r_cur = np.linalg.norm(rel, axis=1)

    # Current local hem z within +-14 degrees
    dth = np.abs((theta[:, None] - theta[None, :] + math.pi) % math.tau - math.pi)
    z_cur_hem = np.where(dth < math.radians(14), p[None, :, 2], 9.0).min(1)

    # Normalized vertical coordinate s in [0, 1] from waist to current hem
    s = np.clip((Z_WAIST - p[:, 2]) / np.maximum(Z_WAIST - z_cur_hem, 0.05), 0.0, 1.0)
    # Keep waist band vertices anchored smoothly
    w_move = np.array([smoothstep(0.05, 0.20, sv) for sv in s])

    z_tgt_hem = np.array([cfg["hem_fn"](t) for t in theta])
    z_new = Z_WAIST - s * (Z_WAIST - z_tgt_hem)
    z_final = p[:, 2] * (1.0 - w_move) + z_new * w_move

    # Symmetric flowing radial bell + soft 3D vertical drape waves
    phi = (theta + math.pi / 2.0 + math.pi) % math.tau - math.pi
    wave = 1.0 + cfg["wave_amp"] * (s ** 1.2) * np.cos(cfg["wave_n"] * phi)
    r_tgt = (cfg["r_base"] + cfg["r_flare"] * (s ** 1.04)) * wave
    r_final = r_cur * (1.0 - w_move) + r_tgt * w_move

    radial = rel / np.maximum(r_cur[:, None], 1e-6)
    new_xy = CENTER_XY + radial * r_final[:, None]

    disp[idx, 0] = new_xy[:, 0] - p[:, 0]
    disp[idx, 1] = new_xy[:, 1] - p[:, 1]
    disp[idx, 2] = z_final - p[:, 2]
    layer_pts[li] = idx
    log("resculpted skirt layer", li, "verts", len(idx), "new hem z min/max",
        round(float(z_final.min()), 3), round(float(z_final.max()), 3))

# Tuck the small skirt bow cleanly into the waist-front center so it does not float on the side
bow_idx = np.where(vert_mat == BOW)[0]
if len(bow_idx) > 0:
    bp = co[bow_idx]
    b_center = bp.mean(0)
    # Move bow to front-center waist (x=0, y=-0.145, z=0.93) and slightly scale down
    target_bow = np.array([0.0, 0.0, 0.96])
    new_bp = target_bow + (bp - b_center) * 0.05
    disp[bow_idx] = new_bp - bp

for i in np.where(np.abs(disp).sum(1) > 0)[0]:
    me.vertices[i].co = bmwi @ Vector(co[i] + disp[i])
me.update()

# 2b. Soften underskirt textures (replace harsh 46-pleat accordion with soft flowing drapes)
def soft_drape_texture(mat_part, drapes=14, tone=0.87):
    im = material_image(mat_part)
    a = read_img(im)
    h, w = a.shape[:2]
    opaque = a[..., 3] > 0.5
    rows = np.where(opaque.mean(1) > 0.02)[0]
    if len(rows) == 0:
        return
    full = np.where(opaque.mean(1) >= 0.95 * opaque.mean(1).max())[0]
    top, hem = rows.max(), full.min()
    cols = np.where(opaque[rows].any(0))[0]
    x0, x1 = cols.min(), cols.max() + 1
    u = (np.arange(w) - x0) / max(1, x1 - x0)
    # Broad, soft sinusoidal drape shading instead of sharp triangle accordion pleats
    fold = 0.5 + 0.5 * np.cos(u * math.tau * drapes)
    shade = 0.87 + 0.13 * (fold ** 0.85)
    vv = (np.arange(h) - hem) / max(1, top - hem)
    # Gentle ambient shadow near the top (tucked under overskirt) and soft light near hem
    ao = (0.96 - 0.10 * np.clip(vv, 0.0, 1.0) ** 1.4)[:, None]
    region = np.zeros((h, w), bool)
    region[hem:top + 1, x0:x1] = True
    rgb = np.stack([
        tone * shade[None, :] * ao,
        (tone + 0.005) * shade[None, :] * ao,
        (tone + 0.025) * shade[None, :] * ao,
    ], -1)
    for c in range(3):
        a[..., c] = np.where(region, rgb[..., c], a[..., c])
    a[..., 3] = np.where(region, 1.0, 0.0)
    write_img(im, a, f"skirt_soft_{mat_part[-2:]}")


soft_drape_texture("N00_002_03_Tops_01_CLOTH_04", drapes=14, tone=0.88)
soft_drape_texture("N00_002_03_Tops_01_CLOTH_05", drapes=14, tone=0.83)

# Rich dark charcoal-olive tint for overskirt matching fullbody.png
over_im = material_image("N00_002_03_Tops_01_CLOTH_01")
oa = read_img(over_im)
op = oa[..., 3] > 0.01
L = lum(oa)
med = max(float(np.median(L[op])), 0.05)
k = np.clip(L / med, 0.35, 2.0)[..., None]
over_rgb = k * (np.array([39, 43, 42]) / 255.0)
for c in range(3):
    oa[..., c] = np.where(op, over_rgb[..., c], oa[..., c])
write_img(over_im, oa, "skirt_over_refined")

# Update skirt spring bones to follow the new geometry smoothly
def field(point, layer):
    idx = layer_pts[layer]
    dist = np.linalg.norm(co[idx] - point, axis=1)
    near = np.argsort(dist)[:8]
    wts = 1.0 / (dist[near] + 0.015)
    return (disp[idx][near] * wts[:, None]).sum(0) / wts.sum()


bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
eb = arm.data.edit_bones
suffix_layer = {"_01": OVER, "_04": UNDER, "_05": PETTI}
moved_bones = 0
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
    moved_bones += 1
bpy.ops.object.mode_set(mode="OBJECT")
log("updated skirt bones:", moved_bones)


# ==============================================================================
# 3. SLEEVE CUFFS: Prevent left flared cuff from clipping through the book!
# ==============================================================================
SLEEVE = mat_index(body, "N00_007_01_Tops_01_CLOTH_01")
CUFF = mat_index(body, "N00_007_01_Tops_01_CLOTH_02")
bone_pos = lambda n: arm.matrix_world @ arm.data.bones[n].head_local

cuff_adjusted = 0
for i in np.where((vert_mat == SLEEVE) | (vert_mat == CUFF))[0]:
    p = bmw @ me.vertices[i].co
    if abs(p.x) < 0.30:
        continue
    side = "L" if p.x > 0 else "R"
    a_ = bone_pos(f"J_Bip_{side}_LowerArm")
    b_ = bone_pos(f"J_Bip_{side}_Hand")
    axis = b_ - a_
    t = (p - a_).dot(axis) / axis.length_squared
    if t < 0.55:
        continue
    # Pull back cuff verts extending past the wrist so BOTH hands & fingers are clearly visible!
    t_lim = 0.91 if side == "L" else 0.89
    t_clamped = min(t, t_lim + 0.03 * smoothstep(t_lim, 1.15, t))
    c = a_ + axis * t_clamped
    rad = p - (a_ + axis * t)
    if side == "L":
        shrink = 1.0 - 0.38 * smoothstep(0.60, 1.00, t)
        if rad.y < 0.0:
            shrink *= 0.86
    else:
        shrink = 1.0 - 0.18 * smoothstep(0.70, 1.02, t)
    me.vertices[i].co = bmwi @ (c + rad * shrink)
    cuff_adjusted += 1

# Strip any VRoid Thumb/Finger weights from sleeve cuffs so curling fingers/thumb NEVER stretches cuff fabric!
finger_vg_idx = {
    body.vertex_groups[n].index
    for n in body.vertex_groups.keys()
    if any(k in n for k in ("Thumb", "Index", "Middle", "Ring", "Little"))
}
vg_lower = {"L": body.vertex_groups["J_Bip_L_LowerArm"].index, "R": body.vertex_groups["J_Bip_R_LowerArm"].index}
vg_hand = {"L": body.vertex_groups["J_Bip_L_Hand"].index, "R": body.vertex_groups["J_Bip_R_Hand"].index}
cleaned_weights = 0
for i in np.where((vert_mat == SLEEVE) | (vert_mat == CUFF))[0]:
    p = bmw @ me.vertices[i].co
    if abs(p.x) < 0.28:
        continue
    side = "L" if p.x > 0 else "R"
    v = me.vertices[i]
    bad_w = sum(g.weight for g in v.groups if g.group in finger_vg_idx)
    if bad_w > 0.0:
        for gi in finger_vg_idx:
            body.vertex_groups[gi].remove([int(i)])
        # Reassign removed finger weight onto LowerArm (70%) + Hand (30%) so wrist bends cleanly
        body.vertex_groups[vg_lower[side]].add([int(i)], bad_w * 0.70, "ADD")
        body.vertex_groups[vg_hand[side]].add([int(i)], bad_w * 0.30, "ADD")
        cleaned_weights += 1
    # Also tighten any loose radial outliers on the left cuff near the wrist so no white flap pokes past the book
    if side == "L":
        a_ = bone_pos("J_Bip_L_LowerArm")
        b_ = bone_pos("J_Bip_L_Hand")
        axis = b_ - a_
        t = (p - a_).dot(axis) / axis.length_squared
        if t > 0.72:
            c_pt = a_ + axis * min(t, 0.88)
            rad = p - (a_ + axis * t)
            max_r = 0.056 if t < 0.85 else 0.052
            if rad.length > max_r:
                rad = rad.normalized() * max_r
            me.vertices[i].co = bmwi @ (c_pt + rad)

me.update()
log("adjusted sleeve cuff verts:", cuff_adjusted, "cleaned finger weights:", cleaned_weights)


# ==============================================================================
# 4. BOOK: Rebuild refined vintage hardcover book with 3D spine ribs & bookmark
# ==============================================================================
extras_i = mat_index(body, "Shiori_Extras")
book_vg = body.vertex_groups["J_Adj_L_Book"].index

# 4a. Delete old book geometry (only verts weighted to J_Adj_L_Book)
bm = bmesh.new()
bm.from_mesh(me)
deform = bm.verts.layers.deform.active
old_book_verts = [v for v in bm.verts if v[deform].get(book_vg, 0.0) > 0.5]
log("removing old book verts:", len(old_book_verts))
bmesh.ops.delete(bm, geom=old_book_verts, context="VERTS")
bm.to_mesh(me)
bm.free()
me.update()

# 4b. Upgrade the Shiori_Extras atlas patches for sharper book cover, leather spine, and bookmark
extras_im = me.materials[extras_i].vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
atlas = read_img(extras_im)
ATLAS = atlas.shape[0]
CELL = ATLAS // 4

def write_patch(col, row, fill):
    x0, y0 = col * CELL, row * CELL
    yy, xx = np.mgrid[0:CELL, 0:CELL] / float(CELL - 1)
    atlas[y0:y0 + CELL, x0:x0 + CELL] = fill(xx, yy)
    return (x0 / ATLAS, y0 / ATLAS, CELL / ATLAS)

def refined_cover(xx, yy):
    edge = np.minimum(np.minimum(xx, 1 - xx), np.minimum(yy, 1 - yy))
    outer_frame = (edge > 0.055) & (edge < 0.082)
    inner_frame = (edge > 0.105) & (edge < 0.122)
    corner = ((xx < 0.15) | (xx > 0.85)) & ((yy < 0.15) | (yy > 0.85)) & (edge > 0.055)
    # Deep vintage teal-green cloth texture
    grain = 0.96 + 0.04 * np.sin(xx * 90) * np.sin(yy * 90)
    base = np.array([0.13, 0.25, 0.21]) * grain[..., None]
    gold = np.array([0.74, 0.59, 0.28])
    rgb = np.where((outer_frame | inner_frame | corner)[..., None], gold, base)
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)

def refined_spine(xx, yy):
    # Rich dark brown leather with 4 warm tan/gold ribbed bands
    ridge = np.zeros_like(yy)
    gold_band = np.zeros_like(yy)
    for c in (0.17, 0.39, 0.61, 0.83):
        ridge += np.exp(-((yy - c) / 0.028) ** 2)
        gold_band += np.exp(-((yy - (c + 0.032)) / 0.010) ** 2) + np.exp(-((yy - (c - 0.032)) / 0.010) ** 2)
    leather = np.array([0.26, 0.13, 0.09]) * (0.82 + 0.45 * ridge[..., None])
    gold = np.array([0.68, 0.52, 0.24])
    g = np.clip(gold_band * 0.75, 0.0, 1.0)[..., None]
    rgb = leather * (1.0 - g) + gold * g
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)

def refined_pages(xx, yy):
    lines = 0.91 + 0.07 * np.sin(xx * 140) ** 2
    # Subtle darker edge shadow near covers
    edge_ao = 0.88 + 0.12 * np.sin(np.clip(xx, 0, 1) * math.pi)
    rgb = np.array([0.94, 0.90, 0.80]) * (lines * edge_ao)[..., None]
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)

PATCH = {
    "cover": write_patch(2, 0, refined_cover),
    "spine": write_patch(3, 0, refined_spine),
    "pages": write_patch(0, 1, refined_pages),
    "gold": (2 * CELL / ATLAS, 1 * CELL / ATLAS, CELL / ATLAS),
    "red": (3 * CELL / ATLAS, 1 * CELL / ATLAS, CELL / ATLAS),
}
write_img(extras_im, atlas, "extras_atlas_refined")

# 4c. Build refined book geometry in J_Adj_L_Book frame
W = arm.matrix_world
hand_head = W @ arm.data.bones["J_Bip_L_Hand"].head_local
rz90 = Matrix.Rotation(math.radians(90), 3, "Z")
book_off_gl = rz90 @ Vector((0.014, -0.062, 0.040))
hand_gl = Vector((hand_head.x, hand_head.z, -hand_head.y))
book_head_gl = hand_gl + book_off_gl

def gl_to_bl(v):
    return Vector((v[0], -v[2], v[1]))

def book_pt(x, y, z):
    # Clean book local frame: x in [0, BW] (0=spine), y in [0, BH] (0=bottom), z in [-HT, +HT] (+HT=front cover)
    return gl_to_bl(book_head_gl + rz90 @ Vector((x, y, z)))

bm = bmesh.new()
uv_layer = bm.loops.layers.uv.new("UVMap")
deform_layer = bm.verts.layers.deform.new()

def add_face(pts, uvs, patch_name):
    x0, y0, s = PATCH[patch_name]
    pad = s * 0.05
    vs = []
    for p in pts:
        v = bm.verts.new(bmwi @ p)
        v[deform_layer][0] = 1.0
        vs.append(v)
    f = bm.faces.new(vs)
    for lp, (u, v) in zip(f.loops, uvs):
        lp[uv_layer].uv = (x0 + pad + u * (s - 2 * pad), y0 + pad + v * (s - 2 * pad))
    return f

def add_box(x0, x1, y0, y1, z0, z1, patch_name, uv_axes=(0, 1)):
    corners = {}
    for sx, x in ((-1, x0), (1, x1)):
        for sy, y in ((-1, y0), (1, y1)):
            for sz, z in ((-1, z0), (1, z1)):
                corners[(sx, sy, sz)] = book_pt(x, y, z)
    quads = [
        [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)],
        [(-1, 1, -1), (1, 1, -1), (1, -1, -1), (-1, -1, -1)],
        [(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)],
        [(1, 1, -1), (-1, 1, -1), (-1, 1, 1), (1, 1, 1)],
        [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)],
        [(-1, 1, -1), (-1, -1, -1), (-1, -1, 1), (-1, 1, 1)],
    ]
    for q in quads:
        uvs = [((k[uv_axes[0]] + 1) * 0.5, (k[uv_axes[1]] + 1) * 0.5) for k in q]
        add_face([corners[k] for k in q], uvs, patch_name)

# Sleeker, better-proportioned vintage tome matching fullbody.png inset
# Bottom edge sits right in the cupped palm (y_bot ~ -0.025)
BW, BH = 0.138, 0.205
Y0 = 0.0
Y1 = Y0 + BH
HT = 0.0180  # half thickness (total thickness = 3.6 cm)
COV = 0.0042

# Front and back covers
add_box(0.0, BW, Y0, Y1, HT - COV, HT, "cover")
add_box(0.0, BW, Y0, Y1, -HT, -HT + COV, "cover")
# Recessed cream page block
add_box(0.004, BW - 0.005, Y0 + 0.005, Y1 - 0.005, -HT + COV, HT - COV, "pages", (2, 1))

# Rounded leather spine with 12 segments and 4 raised 3D horizontal ribs!
seg = 12
r_spine = HT + 0.001
for i in range(seg):
    a0 = math.pi / 2 + math.pi * i / seg
    a1 = math.pi / 2 + math.pi * (i + 1) / seg
    pts = [
        book_pt(r_spine * math.cos(a0) * 0.78, Y0, r_spine * math.sin(a0)),
        book_pt(r_spine * math.cos(a1) * 0.78, Y0, r_spine * math.sin(a1)),
        book_pt(r_spine * math.cos(a1) * 0.78, Y1, r_spine * math.sin(a1)),
        book_pt(r_spine * math.cos(a0) * 0.78, Y1, r_spine * math.sin(a0)),
    ]
    add_face(pts, [(i / seg, 0), ((i + 1) / seg, 0), ((i + 1) / seg, 1), (i / seg, 1)], "spine")

# 4 raised 3D ribs across the leather spine
for frac in (0.17, 0.39, 0.61, 0.83):
    yc = Y0 + BH * frac
    ry0, ry1 = yc - 0.0032, yc + 0.0032
    r_rib = r_spine + 0.0022
    for i in range(seg):
        a0 = math.pi / 2 + math.pi * i / seg
        a1 = math.pi / 2 + math.pi * (i + 1) / seg
        pts = [
            book_pt(r_rib * math.cos(a0) * 0.78, ry0, r_rib * math.sin(a0)),
            book_pt(r_rib * math.cos(a1) * 0.78, ry0, r_rib * math.sin(a1)),
            book_pt(r_rib * math.cos(a1) * 0.78, ry1, r_rib * math.sin(a1)),
            book_pt(r_rib * math.cos(a0) * 0.78, ry1, r_rib * math.sin(a0)),
        ]
        add_face(pts, [(0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8)], "gold")

# Tiny crimson bookmark ribbon peeking from the bottom edge
add_box(BW * 0.58, BW * 0.65, Y0 - 0.014, Y0 + 0.006, -0.0015, 0.0015, "red")

bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
bm.normal_update()
book_mesh = bpy.data.meshes.new("RefinedBook")
bm.to_mesh(book_mesh)
bm.free()

book_ob = bpy.data.objects.new("RefinedBook", book_mesh)
bpy.context.scene.collection.objects.link(book_ob)
book_ob.vertex_groups.new(name="J_Adj_L_Book")
book_mesh.materials.append(me.materials[extras_i])
book_ob.parent = arm
mod = book_ob.modifiers.new("Armature", "ARMATURE")
mod.object = arm

# Join RefinedBook into Body
bpy.ops.object.select_all(action="DESELECT")
book_ob.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
log("rebuilt and joined refined book")


# ==============================================================================
# 4.5. BLOUSE, HIGH-WAISTED BAND + GOLD BUTTONS, AND BIG LAYERED BLACK NECK BOW
# ==============================================================================
def uv_mask_z(ob, mat_i, w, h, pred):
    m = ob.data
    uv = m.uv_layers.active.data
    mask = np.zeros((h, w), bool)
    m.calc_loop_triangles()
    for tri in m.loop_triangles:
        if tri.material_index != mat_i:
            continue
        pts_w = [ob.matrix_world @ m.vertices[vi].co for vi in tri.vertices]
        if not pred(pts_w):
            continue
        pts = np.array([uv[li].uv[:] for li in tri.loops]) * [w, h]
        x0, y0 = max(int(math.floor(pts[:, 0].min())), 0), max(int(math.floor(pts[:, 1].min())), 0)
        x1, y1 = min(int(math.ceil(pts[:, 0].max())), w - 1), min(int(math.ceil(pts[:, 1].max())), h - 1)
        if x1 < x0 or y1 < y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = pts
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-9:
            continue
        l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / d
        l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / d
        mask[y0:y1 + 1, x0:x1 + 1] |= (l1 >= -0.02) & (l2 >= -0.02) & (1.0 - l1 - l2 >= -0.02)
    return mask

def grow_mask(mask, px=2):
    out = mask.copy()
    for d in range(1, px + 1):
        for dy, dx in ((d, 0), (-d, 0), (0, d), (0, -d)):
            out |= np.roll(np.roll(mask, dy, 0), dx, 1)
    return out

# 4.5a. Repaint N00_002_03_Tops_01_CLOTH_02 (corset/bodice):
#       - Above z=1.132: pure clean white blouse (removes ALL VRoid gold corset chest trim!)
#       - Below z=1.132: clean solid dark charcoal-black waistband matching outer skirt (removes gold frogs & white hip frill!)
corset_i = mat_index(body, "N00_002_03_Tops_01_CLOTH_02")
corset_im = me.materials[corset_i].vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
ca = read_img(corset_im)
ch, cw = ca.shape[:2]
c_op = ca[..., 3] > 0.01
Z_WAIST_TOP = 1.132

upper_chest_mask = grow_mask(uv_mask_z(body, corset_i, cw, ch, lambda pts: sum(p.z for p in pts) / 3.0 > Z_WAIST_TOP), 3) & c_op
waist_band_mask = grow_mask(uv_mask_z(body, corset_i, cw, ch, lambda pts: sum(p.z for p in pts) / 3.0 <= Z_WAIST_TOP), 3) & c_op & ~upper_chest_mask

# Clean white blouse over chest (with very gentle cloth shading)
cL = lum(ca)
blouse_shade = np.clip(0.93 + 0.05 * cL, 0.93, 0.98)[..., None]
blouse_rgb = blouse_shade * np.array([0.99, 0.99, 1.0])
# Clean dark charcoal waistband matching overskirt [39, 43, 42]/255 (no gold frogs, no white frill!)
waist_shade = np.clip(0.85 + 0.30 * cL, 0.78, 1.15)[..., None]
waist_rgb = waist_shade * (np.array([39, 43, 42]) / 255.0)

for c in range(3):
    ca[..., c] = np.where(upper_chest_mask, blouse_rgb[..., c], ca[..., c])
    ca[..., c] = np.where(waist_band_mask, waist_rgb[..., c], ca[..., c])
# Subtle center vertical placket shadow on the white chest
placket_mask = uv_mask_z(body, corset_i, cw, ch, lambda pts: sum(p.z for p in pts) / 3.0 > Z_WAIST_TOP and abs(sum(p.x for p in pts) / 3.0) < 0.014 and sum(p.y for p in pts) / 3.0 < -0.05) & c_op
for c in range(3):
    ca[..., c] = np.where(placket_mask, ca[..., c] * 0.95, ca[..., c])
write_img(corset_im, ca, "corset_clean_blouse_waist")
log("repainted corset -> clean white blouse + seamless dark waistband")

# Also ensure top of overskirt / underskirt at waist (z > 0.98) has no white lace peeking between waistband and skirt
for li_hide in (UNDER, PETTI):
    for i in np.where(vert_mat == li_hide)[0]:
        p = bmw @ me.vertices[i].co
        if p.z > 0.94:
            # Tuck upper underskirt slightly inward so it never peeks out at the waistband seam
            rel_xy = Vector((p.x, p.y - 0.01, 0.0)) * 0.88
            me.vertices[i].co = bmwi @ Vector((rel_xy.x, rel_xy.y + 0.01, p.z))

# Smoothly flare bottom of waistband (CLOTH_02, z < 1.03) slightly to connect seamlessly into overskirt
for i in np.where(vert_mat == corset_i)[0]:
    p = bmw @ me.vertices[i].co
    if p.z < 1.035:
        k = smoothstep(1.035, 0.985, p.z)
        rel_x, rel_y = p.x, p.y - 0.01
        f = 1.0 + 0.08 * k
        me.vertices[i].co = bmwi @ Vector((rel_x * f, 0.01 + rel_y * f, p.z - 0.012 * k))
me.update()

# 4.5b. Hide the tiny VRoid neck bow + gold clasps in N00_007_01_Tops_01_CLOTH_02 (center chest/neck)
#       so we can replace it with Shiori's iconic BIG layered black neck bow!
cuff_bow_i = mat_index(body, "N00_007_01_Tops_01_CLOTH_02")
hidden_bow = 0
for i in np.where(vert_mat == cuff_bow_i)[0]:
    p = bmw @ me.vertices[i].co
    if abs(p.x) < 0.11 and p.z > 1.24:
        # Tuck tiny old bow cleanly inside upper chest
        me.vertices[i].co = bmwi @ Vector((0.0, 0.01, 1.32))
        hidden_bow += 1
# Also clean any remaining gold/lace trim on N00_007_01_Tops_01_CLOTH_01 chest border -> pure white
shrug_i = mat_index(body, "N00_007_01_Tops_01_CLOTH_01")
shrug_im = me.materials[shrug_i].vrm_addon_extension.mtoon1.pbr_metallic_roughness.base_color_texture.index.source
sa = read_img(shrug_im)
s_op = sa[..., 3] > 0.01
sr, sg, sb_c = sa[..., 0], sa[..., 1], sa[..., 2]
s_gold = s_op & ((sr - sb_c > 0.06) | (lum(sa) < 0.80))
for c in range(3):
    sa[..., c] = np.where(s_gold, 0.95 if c < 2 else 0.96, sa[..., c])
write_img(shrug_im, sa, "shrug_pure_white")
me.update()
log("hidden old tiny bow verts:", hidden_bow)

# 4.5c. Add dark-cloth patch to Shiori_Extras atlas for the big layered black bow
#       (reuse patch (0, 2) or (1, 2) — wait, atlas is 4x4 of 64px cells!)
# Let's put dark_bow at col=0, row=2 and dark_btn at col=1, row=2 in the 256x256 atlas!
atlas = read_img(extras_im)
def bow_cloth_fill(xx, yy):
    # Rich dark charcoal-black ribbon with soft silk sheen & subtle edge highlight
    fold = 0.5 + 0.5 * np.sin((xx * 3.0 + yy * 2.0) * math.pi)
    edge = np.minimum(np.minimum(xx, 1 - xx), np.minimum(yy, 1 - yy))
    rim = np.clip((0.12 - edge) / 0.12, 0.0, 1.0) * 0.08
    v = 0.14 + 0.08 * fold + rim
    rgb = np.stack([v, v * 1.01, v * 1.06], -1)
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)

def blouse_btn_fill(xx, yy):
    d = np.hypot(xx - 0.5, yy - 0.5)
    v = 0.28 + 0.20 * np.clip(1.0 - d * 2.2, 0.0, 1.0)
    rgb = np.stack([v, v, v * 1.05], -1)
    return np.concatenate([rgb, np.ones(xx.shape + (1,))], -1)

PATCH["bow"] = write_patch(0, 2, bow_cloth_fill)
PATCH["btn"] = write_patch(1, 2, blouse_btn_fill)
write_img(extras_im, atlas, "extras_atlas_with_bow")

# 4.5d. Build 3D BIG LAYERED BLACK NECK BOW + 2 GOLD WAISTBAND BUTTONS + 3 BLOUSE BUTTONS
from mathutils.bvhtree import BVHTree
body_tree = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())

def surface_front(x, z, offset=0.004):
    # Raycast from front (-Y) onto the body mesh to sit cleanly on the torso surface
    orig = bmwi @ Vector((x, -0.35, z))
    dire = bmwi.to_3x3() @ Vector((0.0, 1.0, 0.0))
    hit, nrm, _, _ = body_tree.ray_cast(orig, dire)
    if hit:
        p = bmw @ hit
        return Vector((p.x, p.y - offset, p.z))
    return Vector((x, -0.105, z))

bm_acc = bmesh.new()
uv_acc = bm_acc.loops.layers.uv.new("UVMap")
dl_acc = bm_acc.verts.layers.deform.new()
acc_groups = ["J_Bip_C_UpperChest", "J_Bip_C_Chest", "J_Bip_C_Spine"]

def acc_face(pts, uvs, patch_name, bone_idx):
    x0, y0, sc = PATCH[patch_name]
    pad = sc * 0.06
    vs = []
    for p in pts:
        v = bm_acc.verts.new(bmwi @ p)
        v[dl_acc][bone_idx] = 1.0
        vs.append(v)
    f = bm_acc.faces.new(vs)
    for lp, (u, v) in zip(f.loops, uvs):
        lp[uv_acc].uv = (x0 + pad + u * (sc - 2 * pad), y0 + pad + v * (sc - 2 * pad))
    return f

def acc_sphere(center, rx, ry, rz, patch_name, bone_idx, seg=12, rings=7):
    c = Vector(center)
    grid = []
    for i in range(rings + 1):
        ph = math.pi * i / rings
        row = []
        for j in range(seg):
            th = math.tau * j / seg
            row.append(c + Vector((rx * math.sin(ph) * math.cos(th), ry * math.sin(ph) * math.sin(th), rz * math.cos(ph))))
        grid.append(row)
    for i in range(rings):
        for j in range(seg):
            j2 = (j + 1) % seg
            pts = [grid[i][j], grid[i + 1][j], grid[i + 1][j2], grid[i][j2]]
            uvs = [(j / seg, i / rings), (j / seg, (i + 1) / rings), ((j + 1) / seg, (i + 1) / rings), ((j + 1) / seg, i / rings)]
            if i == 0:
                acc_face([pts[0], pts[1], pts[2]], [uvs[0], uvs[1], uvs[2]], patch_name, bone_idx)
            elif i == rings - 1:
                acc_face([pts[0], pts[1], pts[3]], [uvs[0], uvs[1], uvs[3]], patch_name, bone_idx)
            else:
                acc_face(pts, uvs, patch_name, bone_idx)

def acc_ribbon(p0, p1, w0, w1, thick, patch_name, bone_idx, arch_y=0.0):
    # A curved 3D ribbon strip from p0 to p1 with width w0->w1 and thickness
    segs = 6
    rows_f, rows_b = [], []
    d = p1 - p0
    # lateral vector roughly along X
    up = d.normalized()
    lat = up.cross(Vector((0, -1, 0)))
    if lat.length < 1e-4:
        lat = Vector((1, 0, 0))
    lat.normalize()
    nrm = lat.cross(up).normalized()  # roughly -Y (front)
    if nrm.y > 0:
        nrm = -nrm
    for i in range(segs + 1):
        t = i / segs
        c = p0.lerp(p1, t) + nrm * (arch_y * math.sin(t * math.pi))
        hw = (w0 + (w1 - w0) * t) * 0.5
        rows_f.append((c - lat * hw + nrm * (thick * 0.5), c + lat * hw + nrm * (thick * 0.5)))
        rows_b.append((c - lat * hw - nrm * (thick * 0.5), c + lat * hw - nrm * (thick * 0.5)))
    for i in range(segs):
        t0, t1 = i / segs, (i + 1) / segs
        # Front face
        acc_face([rows_f[i][0], rows_f[i][1], rows_f[i + 1][1], rows_f[i + 1][0]], [(0, t0), (1, t0), (1, t1), (0, t1)], patch_name, bone_idx)
        # Back face
        acc_face([rows_b[i][1], rows_b[i][0], rows_b[i + 1][0], rows_b[i + 1][1]], [(1, t0), (0, t0), (0, t1), (1, t1)], patch_name, bone_idx)
        # Left/Right edges
        acc_face([rows_b[i][0], rows_f[i][0], rows_f[i + 1][0], rows_b[i + 1][0]], [(0, t0), (0.2, t0), (0.2, t1), (0, t1)], patch_name, bone_idx)
        acc_face([rows_f[i][1], rows_b[i][1], rows_b[i + 1][1], rows_f[i + 1][1]], [(0.8, t0), (1, t0), (1, t1), (0.8, t1)], patch_name, bone_idx)
    # Bottom cap
    acc_face([rows_f[-1][0], rows_f[-1][1], rows_b[-1][1], rows_b[-1][0]], [(0, 1), (1, 1), (1, 0.9), (0, 0.9)], patch_name, bone_idx)

# Anchor big neck bow right below the high stand collar (z ~ 1.352)
bow_c = surface_front(0.0, 1.352, offset=0.012)
# 1) Center knot
acc_sphere(bow_c, 0.014, 0.010, 0.012, "bow", 0)
# 2) Wide puffy left & right upper bow loops (matching uploaded image 2!)
for side in (-1, 1):
    # Outer main loop
    lp_end = Vector((bow_c.x + side * 0.056, bow_c.y + 0.014, bow_c.z + 0.008))
    acc_ribbon(bow_c, lp_end, 0.016, 0.044, 0.012, "bow", 0, arch_y=0.012)
    # Lower secondary loop layer behind/below
    lp2_end = Vector((bow_c.x + side * 0.064, bow_c.y + 0.020, bow_c.z - 0.018))
    acc_ribbon(bow_c + Vector((0, 0.004, -0.006)), lp2_end, 0.016, 0.042, 0.008, "bow", 0, arch_y=0.008)
    # Wide cascading ribbon tails down the upper chest with gold bead at tip!
    tail_end = surface_front(side * 0.044, 1.258, offset=0.010)
    acc_ribbon(bow_c + Vector((side * 0.008, 0.002, -0.010)), tail_end, 0.024, 0.036, 0.005, "bow", 0, arch_y=0.006)
    # Tiny gold bead at bottom tip of each ribbon tail (just like uploaded image 2!)
    acc_sphere(tail_end + Vector((0, -0.002, -0.005)), 0.0038, 0.0038, 0.0038, "gold", 0, seg=8, rings=5)

# 3) Center pleated jabot drape under the knot
jabot_end = surface_front(0.0, 1.305, offset=0.015)
acc_ribbon(bow_c + Vector((0, -0.003, -0.006)), jabot_end, 0.020, 0.034, 0.008, "bow", 0, arch_y=0.007)

# 4) 3 small dark blouse buttons down the white center placket (z = 1.245, 1.205, 1.165)
for bz in (1.245, 1.205, 1.165):
    bp = surface_front(0.0, bz, offset=0.003)
    acc_sphere(bp, 0.0035, 0.0025, 0.0035, "btn", 1, seg=8, rings=5)

# 5) 2 prominent round GOLD buttons on the dark high-waisted band (+ tiny lower gold stud)
for gz, gr in ((1.102, 0.0078), (1.058, 0.0078), (1.026, 0.0032)):
    gp = surface_front(0.0, gz, offset=0.004)
    acc_sphere(gp, gr, gr * 0.55, gr, "gold", 2, seg=12, rings=7)

bmesh.ops.remove_doubles(bm_acc, verts=bm_acc.verts, dist=1e-6)
bm_acc.normal_update()
acc_mesh = bpy.data.meshes.new("ShioriBlouseBowButtons")
bm_acc.to_mesh(acc_mesh)
bm_acc.free()

acc_ob = bpy.data.objects.new("ShioriBlouseBowButtons", acc_mesh)
bpy.context.scene.collection.objects.link(acc_ob)
for gn in acc_groups:
    acc_ob.vertex_groups.new(name=gn)
acc_mesh.materials.append(me.materials[extras_i])
acc_ob.parent = arm
mod = acc_ob.modifiers.new("Armature", "ARMATURE")
mod.object = arm

bpy.ops.object.select_all(action="DESELECT")
acc_ob.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
log("built and joined big layered black neck bow + gold waistband buttons + blouse buttons")

# ==============================================================================
# 5. Export upgraded VRM
# ==============================================================================
ext.vrm1.meta.version = "0.4"
bpy.ops.object.select_all(action="DESELECT")
bpy.context.view_layer.objects.active = arm
res = bpy.ops.export_scene.vrm(filepath=OUT)
log("export", res, os.path.getsize(OUT))
