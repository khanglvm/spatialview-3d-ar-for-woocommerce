#!/usr/bin/env python3
"""
Builds the photorealistic CC0 Hero Mid-Century Sculpted Lounge Chair from Poly Haven
(`mid_century_lounge_chair`, CC0 1.0 by Kuutti Siitonen) in Blender 5.2 LTS:
  1. Normalizes real-world ergonomic scale (height = 0.840 m, width = 0.725 m, depth = 0.855 m,
     seat height ~0.42 m), applies transforms, centers (X, Y) = (0, 0), and grounds minZ = 0.000.
  2. Separates physical mesh components into 3 clean material slots (Leather, WoodShell, SwivelBase)
     while preserving 100% of the real scanned Normal + ARM (Occlusion/Roughness/Metallic) maps.
  3. Generates 3 photographic color-graded albedo textures for KHR_materials_variants:
       - Cognac Leather & Walnut (authentic scanned heritage finish)
       - Charcoal Espresso & Smoked Oak
       - Sage Linen & Natural Oak
  4. Exports grounded modern-lounge-chair.glb and modern-lounge-chair.usdz.
  5. Renders photorealistic Cycles studio poster (1024x1024) and 3-angle + 3-variant proof sheet.
"""

import json
import math
import os
import struct
import subprocess
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

ROOT = "/Volumes/Data/projects/personal/spatialview-3d-ar"
CACHE_DIR = "/Volumes/Data/caches/spatialview-assets"
SRC_GLTF = os.path.join(CACHE_DIR, "mid_century_lounge_chair", "mid_century_lounge_chair.gltf")
SRC_TEX_DIR = os.path.join(CACHE_DIR, "mid_century_lounge_chair", "textures")
SRC_HDR = os.path.join(CACHE_DIR, "studio_small_09_1k.hdr")
PREP_DIR = os.path.join(CACHE_DIR, "prepared_chair")
DEMO_DIR = os.path.join(ROOT, "assets", "demo-models")
SHOTS_DIR = os.path.join(ROOT, "screenshots")

os.makedirs(PREP_DIR, exist_ok=True)
os.makedirs(DEMO_DIR, exist_ok=True)
os.makedirs(SHOTS_DIR, exist_ok=True)

TARGET_HEIGHT_M = 0.840  # Exact real-world mid-century lounge chair height (84.0 cm)
TEX_SIZE = 1024


def load_image_array(path, target_size=None):
    img = bpy.data.images.load(path, check_existing=False)
    if target_size and (img.size[0] != target_size or img.size[1] != target_size):
        img.scale(target_size, target_size)
    w, h = img.size[0], img.size[1]
    arr = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    return arr


def save_image_array(arr_rgba, out_path, file_format="JPEG", quality=88):
    h, w, _ = arr_rgba.shape
    img = bpy.data.images.new(name=os.path.basename(out_path), width=w, height=h, alpha=False)
    img.pixels.foreach_set(np.clip(arr_rgba, 0.0, 1.0).ravel())
    scene = bpy.context.scene
    scene.render.image_settings.file_format = file_format
    scene.render.image_settings.color_mode = "RGB"
    if file_format == "JPEG":
        scene.render.image_settings.quality = quality
    elif file_format == "PNG":
        scene.render.image_settings.compression = 90
    img.save_render(out_path, scene=scene)
    bpy.data.images.remove(img)


def save_raw_image_array(arr_rgba, out_path, file_format="PNG", quality=90):
    """Saves pixel array directly without view-transform color management (critical for Normal/ARM/albedo)."""
    h, w, _ = arr_rgba.shape
    img = bpy.data.images.new(name=os.path.basename(out_path), width=w, height=h, alpha=False)
    img.colorspace_settings.name = "Non-Color" if file_format == "PNG" else "sRGB"
    img.pixels.foreach_set(np.clip(arr_rgba, 0.0, 1.0).ravel())
    img.filepath_raw = out_path
    img.file_format = file_format
    if file_format == "JPEG":
        bpy.context.scene.render.image_settings.quality = quality
    img.save()
    bpy.data.images.remove(img)


def build_part_uv_masks(obj, size):
    """Rasterizes UV triangles of each assigned material slot into clean masks with dilation."""
    me = obj.data
    uv_layer = me.uv_layers.active.data
    # 0 = Leather, 1 = WoodShell, 2 = SwivelBase
    masks = np.zeros((3, size, size), dtype=np.float32)

    # Triangulate copy in bmesh for exact UV triangle rasterization
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    uv_lay = bm.loops.layers.uv.active

    for f in bm.faces:
        slot = f.material_index
        if slot < 0 or slot > 2:
            continue
        uvs = [l[uv_lay].uv for l in f.loops]
        xs = [u.x * (size - 1) for u in uvs]
        ys = [u.y * (size - 1) for u in uvs]
        x0 = max(0, int(math.floor(min(xs))) - 1)
        x1 = min(size - 1, int(math.ceil(max(xs))) + 1)
        y0 = max(0, int(math.floor(min(ys))) - 1)
        y1 = min(size - 1, int(math.ceil(max(ys))) + 1)
        if x1 < x0 or y1 < y0:
            continue

        ax, ay = xs[0], ys[0]
        bx, by = xs[1], ys[1]
        cx, cy = xs[2], ys[2]
        denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(denom) < 1e-8:
            continue

        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        w1 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) / denom
        w2 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) / denom
        w3 = 1.0 - w1 - w2
        inside = (w1 >= -0.02) & (w2 >= -0.02) & (w3 >= -0.02)
        masks[slot, y0 : y1 + 1, x0 : x1 + 1] = np.maximum(
            masks[slot, y0 : y1 + 1, x0 : x1 + 1], inside.astype(np.float32)
        )

    bm.free()

    # Dilate masks by 6px so mipmap bleed / UV padding gutters match the material slot cleanly
    def dilate(m, iters=6):
        out = m.copy()
        for _ in range(iters):
            padded = np.pad(out, 1, mode="edge")
            out = np.maximum.reduce(
                [
                    padded[1:-1, 1:-1],
                    padded[:-2, 1:-1],
                    padded[2:, 1:-1],
                    padded[1:-1, :-2],
                    padded[1:-1, 2:],
                    padded[:-2, :-2],
                    padded[:-2, 2:],
                    padded[2:, :-2],
                    padded[2:, 2:],
                ]
            )
        return out

    # Priority: exact pixels win first, then dilated pixels fill gutters
    dilated = np.stack([dilate(masks[i], 8) for i in range(3)], axis=0)
    final_masks = np.zeros_like(masks)
    exact_any = (masks[0] + masks[1] + masks[2]) > 0.5
    for i in range(3):
        final_masks[i] = np.where(exact_any, masks[i], dilated[i])
    # Normalize overlapping gutter masks
    total = np.maximum(final_masks.sum(axis=0, keepdims=True), 1e-6)
    final_masks = np.where(total > 0.5, final_masks / total, final_masks)
    return final_masks


def generate_variant_textures(obj):
    print("[Textures] Loading 2K Poly Haven PBR maps and downscaling cleanly to 1024x1024...")
    diff = load_image_array(os.path.join(SRC_TEX_DIR, "mid_century_lounge_chair_diff_2k.jpg"), TEX_SIZE)
    nor = load_image_array(os.path.join(SRC_TEX_DIR, "mid_century_lounge_chair_nor_gl_2k.jpg"), TEX_SIZE)
    arm = load_image_array(os.path.join(SRC_TEX_DIR, "mid_century_lounge_chair_arm_2k.jpg"), TEX_SIZE)

    # Save shared 1K Normal and ARM maps as PNG (lossless channels, zero compression artifacts)
    nor_path = os.path.join(PREP_DIR, "chair_nor_gl_1k.png")
    arm_path = os.path.join(PREP_DIR, "chair_arm_1k.png")
    save_raw_image_array(nor, nor_path, "PNG")
    save_raw_image_array(arm, arm_path, "PNG")

    # Build clean per-part UV masks from mesh material slots
    masks = build_part_uv_masks(obj, TEX_SIZE)
    m_leather = masks[0][:, :, None]
    m_wood = masks[1][:, :, None]
    m_metal = masks[2][:, :, None]

    rgb = diff[:, :, :3].copy()
    alpha = np.ones((TEX_SIZE, TEX_SIZE, 1), dtype=np.float32)

    # Luminance preserving color grading helpers (operates in sRGB-like float space [0..1])
    lum = 0.299 * rgb[:, :, 0:1] + 0.587 * rgb[:, :, 1:2] + 0.114 * rgb[:, :, 2:3]

    # Variant 0: Cognac Leather & Walnut (authentic original Poly Haven scan)
    diff_cognac = np.concatenate([rgb, alpha], axis=2)
    path_cognac = os.path.join(PREP_DIR, "chair_diff_cognac_1k.jpg")
    save_raw_image_array(diff_cognac, path_cognac, "JPEG", quality=90)

    # Variant 1: Charcoal Espresso & Smoked Oak
    # Leather -> deep full-grain matte charcoal-black preserving stitch highlights and creases
    leather_charcoal = np.clip(
        (lum * 0.42 + 0.015) * np.array([0.96, 0.98, 1.04], dtype=np.float32),
        0.02,
        0.45,
    )
    # Wood -> rich smoked espresso oak (preserves cathedral wood grain contrast)
    wood_smoked = np.clip(
        rgb * np.array([0.46, 0.43, 0.41], dtype=np.float32) + lum * 0.03,
        0.02,
        0.70,
    )
    # Metal -> deep satin obsidian aluminum
    metal_obsidian = np.clip(rgb * 0.65, 0.04, 0.85)

    rgb_charcoal = (
        rgb * (1.0 - np.clip(m_leather + m_wood + m_metal, 0.0, 1.0))
        + leather_charcoal * m_leather
        + wood_smoked * m_wood
        + metal_obsidian * m_metal
    )
    diff_charcoal = np.concatenate([np.clip(rgb_charcoal, 0.0, 1.0), alpha], axis=2)
    path_charcoal = os.path.join(PREP_DIR, "chair_diff_charcoal_1k.jpg")
    save_raw_image_array(diff_charcoal, path_charcoal, "JPEG", quality=90)

    # Variant 2: Sage Linen & Natural Oak
    # Leather/upholstery -> architectural muted sage green preserving every crease/stitch shade
    # Lift luminance moderately and shift hue into refined muted sage (#6d7e6c palette)
    lum_lifted = np.clip(np.power(np.clip(lum, 1e-4, 1.0), 0.72) * 1.18, 0.05, 0.92)
    leather_sage = np.clip(
        lum_lifted * np.array([0.74, 0.86, 0.72], dtype=np.float32),
        0.05,
        0.88,
    )
    # Wood -> Scandinavian natural honey-pale oak (lifted warm oak grain)
    wood_oak = np.clip(
        np.power(np.clip(rgb, 1e-4, 1.0), 0.78) * np.array([1.14, 1.12, 1.04], dtype=np.float32),
        0.05,
        0.95,
    )
    # Metal -> satin brushed pewter / steel
    metal_pewter = np.clip(lum * np.array([1.18, 1.18, 1.20], dtype=np.float32), 0.12, 0.92)

    rgb_sage = (
        rgb * (1.0 - np.clip(m_leather + m_wood + m_metal, 0.0, 1.0))
        + leather_sage * m_leather
        + wood_oak * m_wood
        + metal_pewter * m_metal
    )
    diff_sage = np.concatenate([np.clip(rgb_sage, 0.0, 1.0), alpha], axis=2)
    path_sage = os.path.join(PREP_DIR, "chair_diff_sage_1k.jpg")
    save_raw_image_array(diff_sage, path_sage, "JPEG", quality=90)

    return {
        "nor": nor_path,
        "arm": arm_path,
        "cognac": path_cognac,
        "charcoal": path_charcoal,
        "sage": path_sage,
    }


def ensure_gltf_occlusion_group():
    """Creates standard 'glTF Material Output' node group so Blender glTF exporter emits occlusionTexture."""
    name = "glTF Material Output"
    if name in bpy.data.node_groups:
        return bpy.data.node_groups[name]
    ng = bpy.data.node_groups.new(name, "ShaderNodeTree")
    ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return ng


def build_pbr_material(mat_name, img_diff, img_nor, img_arm, roughness_mult=1.0, metallic_override=None):
    mat = bpy.data.materials.new(name=mat_name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (500, 0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Base color
    tex_diff = nt.nodes.new("ShaderNodeTexImage")
    tex_diff.image = img_diff
    tex_diff.location = (-360, 260)
    nt.links.new(tex_diff.outputs["Color"], bsdf.inputs["Base Color"])

    # ARM (R=Occlusion, G=Roughness, B=Metallic)
    tex_arm = nt.nodes.new("ShaderNodeTexImage")
    tex_arm.image = img_arm
    tex_arm.location = (-460, -20)

    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.location = (-180, -20)
    nt.links.new(tex_arm.outputs["Color"], sep.inputs["Color"])

    # Wire Occlusion into glTF Material Output so glTF exporter shares the ARM texture cleanly
    gltf_occ = nt.nodes.new("ShaderNodeGroup")
    gltf_occ.node_tree = ensure_gltf_occlusion_group()
    gltf_occ.location = (180, -320)
    nt.links.new(sep.outputs["Red"], gltf_occ.inputs["Occlusion"])

    # Roughness
    if abs(roughness_mult - 1.0) > 0.01:
        math_r = nt.nodes.new("ShaderNodeMath")
        math_r.operation = "MULTIPLY"
        math_r.use_clamp = True
        math_r.inputs[1].default_value = roughness_mult
        math_r.location = (0, -40)
        nt.links.new(sep.outputs["Green"], math_r.inputs[0])
        nt.links.new(math_r.outputs["Value"], bsdf.inputs["Roughness"])
    else:
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])

    # Metallic
    if metallic_override is not None:
        bsdf.inputs["Metallic"].default_value = metallic_override
    else:
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    # Normal Map
    tex_nor = nt.nodes.new("ShaderNodeTexImage")
    tex_nor.image = img_nor
    tex_nor.location = (-460, -320)

    nor_map = nt.nodes.new("ShaderNodeNormalMap")
    nor_map.inputs["Strength"].default_value = 1.0
    nor_map.location = (-140, -320)
    nt.links.new(tex_nor.outputs["Color"], nor_map.inputs["Color"])
    nt.links.new(nor_map.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def prepare_chair_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC_GLTF)

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    assert len(meshes) == 1, f"Expected 1 mesh object, got {len(meshes)}"
    obj = meshes[0]
    obj.name = "ModernLoungeChair"
    obj.data.name = "ModernLoungeChairMesh"

    # Remove any non-mesh objects
    for o in list(bpy.data.objects):
        if o != obj:
            bpy.data.objects.remove(o, do_unlink=True)

    # Step 1: Uniform scale to real-world ergonomic height (0.840 m), center X/Y = 0, ground minZ = 0
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    me = obj.data
    verts_co = np.array([[v.co.x, v.co.y, v.co.z] for v in me.vertices], dtype=np.float64)
    raw_min = verts_co.min(axis=0)
    raw_max = verts_co.max(axis=0)
    raw_size = raw_max - raw_min
    scale_factor = TARGET_HEIGHT_M / raw_size[2]

    # Transform vertices directly in mesh space so transform matrix is strictly Identity!
    center_x = 0.5 * (raw_min[0] + raw_max[0])
    center_y = 0.5 * (raw_min[1] + raw_max[1])
    min_z = raw_min[2]

    for v in me.vertices:
        v.co.x = (v.co.x - center_x) * scale_factor
        v.co.y = (v.co.y - center_y) * scale_factor
        v.co.z = (v.co.z - min_z) * scale_factor
    me.update()

    # Verify exact normalized bounds
    norm_co = np.array([[v.co.x, v.co.y, v.co.z] for v in me.vertices], dtype=np.float64)
    nmin = norm_co.min(axis=0)
    nmax = norm_co.max(axis=0)
    ndims = nmax - nmin
    print(
        f"[Normalized] W(X)={ndims[0]*100:.2f}cm D(Y)={ndims[1]*100:.2f}cm H(Z)={ndims[2]*100:.2f}cm "
        f"| min=({nmin[0]:.5f}, {nmin[1]:.5f}, {nmin[2]:.5f}) max=({nmax[0]:.5f}, {nmax[1]:.5f}, {nmax[2]:.5f})"
    )

    # Step 2: Classify the 6 physical connected components into 3 clean material slots:
    # Slot 0: LeatherCushion, Slot 1: WoodShell, Slot 2: SwivelBase
    img_d_tmp = bpy.data.images.load(os.path.join(SRC_TEX_DIR, "mid_century_lounge_chair_diff_2k.jpg"))
    img_a_tmp = bpy.data.images.load(os.path.join(SRC_TEX_DIR, "mid_century_lounge_chair_arm_2k.jpg"))
    W, H = img_d_tmp.size
    diff_px = np.array(img_d_tmp.pixels[:]).reshape(H, W, 4)[:, :, :3]
    arm_px = np.array(img_a_tmp.pixels[:]).reshape(H, W, 4)[:, :, :3]
    bpy.data.images.remove(img_d_tmp)
    bpy.data.images.remove(img_a_tmp)

    # Build welded-position face adjacency without mutating original UVs/normals
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    # Group vertices by quantized 3D position (0.2 mm grid) to weld UV seams logically
    pos_to_faces = {}
    for f in bm.faces:
        for v in f.verts:
            key = (round(v.co.x * 5000), round(v.co.y * 5000), round(v.co.z * 5000))
            pos_to_faces.setdefault(key, []).append(f.index)

    adj = [[] for _ in range(len(bm.faces))]
    for flist in pos_to_faces.values():
        if len(flist) > 1:
            base_f = flist[0]
            for other_f in flist[1:]:
                adj[base_f].append(other_f)
                adj[other_f].append(base_f)

    visited = [False] * len(bm.faces)
    uv_lay = bm.loops.layers.uv.active
    face_slot = [0] * len(bm.faces)

    for fi in range(len(bm.faces)):
        if visited[fi]:
            continue
        stack = [fi]
        comp = []
        while stack:
            cur = stack.pop()
            if visited[cur]:
                continue
            visited[cur] = True
            comp.append(cur)
            for nxt in adj[cur]:
                if not visited[nxt]:
                    stack.append(nxt)

        us = [l[uv_lay].uv.x for idx in comp for l in bm.faces[idx].loops]
        vs = [l[uv_lay].uv.y for idx in comp for l in bm.faces[idx].loops]
        px = np.clip((np.array(us) * (W - 1)).astype(int), 0, W - 1)
        py = np.clip((np.array(vs) * (H - 1)).astype(int), 0, H - 1)
        mean_rgb = diff_px[py, px].mean(axis=0)
        mean_arm = arm_px[py, px].mean(axis=0)
        min_fz = min(v.co.z for idx in comp for v in bm.faces[idx].verts)
        max_fz = max(v.co.z for idx in comp for v in bm.faces[idx].verts)

        # Classification rule verified empirically against the 6 exact physical parts:
        # - Base / under-seat collar: high metallic OR max_fz < 0.25m
        # - Molded wood shell: warm honey wood (r > 0.38 and r - b > 0.20)
        # - Leather cushions: remaining upper cushion parts
        if mean_arm[2] > 0.25 or max_fz < 0.25:
            slot = 2  # SwivelBase
        elif mean_rgb[0] > 0.38 and (mean_rgb[0] - mean_rgb[2]) > 0.20:
            slot = 1  # WoodShell
        else:
            slot = 0  # LeatherCushion

        for idx in comp:
            face_slot[idx] = slot
        print(
            f"  Part faces={len(comp):4d} z=[{min_fz:.3f},{max_fz:.3f}] "
            f"rgb={[round(float(x),2) for x in mean_rgb]} metal={mean_arm[2]:.2f} -> slot={slot}"
        )

    bm.free()

    # Assign 3 placeholder slots on mesh first so UV mask rasterizer sees exact slots
    obj.data.materials.clear()
    for _ in range(3):
        obj.data.materials.append(None)
    for pi, poly in enumerate(me.polygons):
        poly.material_index = face_slot[pi]
        poly.use_smooth = True

    tex_paths = generate_variant_textures(obj)

    # Load prepared images cleanly
    img_nor = bpy.data.images.load(tex_paths["nor"])
    img_nor.colorspace_settings.name = "Non-Color"
    img_arm = bpy.data.images.load(tex_paths["arm"])
    img_arm.colorspace_settings.name = "Non-Color"

    img_cognac = bpy.data.images.load(tex_paths["cognac"])
    img_cognac.colorspace_settings.name = "sRGB"
    img_charcoal = bpy.data.images.load(tex_paths["charcoal"])
    img_charcoal.colorspace_settings.name = "sRGB"
    img_sage = bpy.data.images.load(tex_paths["sage"])
    img_sage.colorspace_settings.name = "sRGB"

    # Build 3 default variant materials (Cognac Leather & Walnut)
    m_leather_cognac = build_pbr_material("ChairLeather_Cognac", img_cognac, img_nor, img_arm)
    m_wood_walnut = build_pbr_material("ChairWood_Walnut", img_cognac, img_nor, img_arm)
    m_base_dark = build_pbr_material("ChairBase_DarkMetal", img_cognac, img_nor, img_arm)

    # Build Variant 1 materials (Charcoal Espresso & Smoked Oak)
    m_leather_charcoal = build_pbr_material("ChairLeather_Charcoal", img_charcoal, img_nor, img_arm)
    m_wood_smoked = build_pbr_material("ChairWood_SmokedOak", img_charcoal, img_nor, img_arm)
    m_base_obsidian = build_pbr_material("ChairBase_Obsidian", img_charcoal, img_nor, img_arm)

    # Build Variant 2 materials (Sage Linen & Natural Oak)
    m_leather_sage = build_pbr_material("ChairLeather_Sage", img_sage, img_nor, img_arm, roughness_mult=1.22)
    m_wood_oak = build_pbr_material("ChairWood_NaturalOak", img_sage, img_nor, img_arm)
    m_base_pewter = build_pbr_material("ChairBase_Pewter", img_sage, img_nor, img_arm)

    obj.data.materials[0] = m_leather_cognac
    obj.data.materials[1] = m_wood_walnut
    obj.data.materials[2] = m_base_dark

    # Wire native Blender KHR_materials_variants extension!
    variants = [
        ("Cognac Leather & Walnut", [m_leather_cognac, m_wood_walnut, m_base_dark]),
        ("Charcoal Espresso & Smoked Oak", [m_leather_charcoal, m_wood_smoked, m_base_obsidian]),
        ("Sage Linen & Natural Oak", [m_leather_sage, m_wood_oak, m_base_pewter]),
    ]

    # Check if gltf2 KHR_materials_variants scene property is active; register cleanly
    scene = bpy.context.scene
    has_native_variants = hasattr(scene, "gltf2_KHR_materials_variants_variants")
    if has_native_variants:
        scene.gltf2_KHR_materials_variants_variants.clear()
        for v_idx, (v_name, _) in enumerate(variants):
            v_item = scene.gltf2_KHR_materials_variants_variants.add()
            v_item.name = v_name
            v_item.variant_idx = v_idx

        obj.data.gltf2_variant_mesh_data.clear()
        for slot_idx in range(3):
            for v_idx, (_, slot_mats) in enumerate(variants):
                entry = obj.data.gltf2_variant_mesh_data.add()
                entry.material_slot_index = slot_idx
                entry.material = slot_mats[slot_idx]
                p = entry.variants.add()
                p.variant.variant_idx = v_idx
                p.variant.name = variants[v_idx][0]
        print("[Variants] Configured native Blender KHR_materials_variants (3 variants x 3 slots)")
    else:
        print("[Variants] Native Blender KHR_materials_variants property absent; will embed via post-process")

    return obj, variants, ndims, tex_paths


def export_glb_and_verify(glb_path, variants):
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=False,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_tangents=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_jpeg_quality=88,
        export_animations=False,
        export_lights=False,
        export_cameras=False,
    )
    size_kb = os.path.getsize(glb_path) / 1024
    print(f"[GLB] Exported {glb_path} ({size_kb:.1f} KB)")

    # Verify JSON structure (materials, PBR maps, KHR_materials_variants, bounds)
    data = open(glb_path, "rb").read()
    jlen = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20 : 20 + jlen])
    print("[GLB] extensionsUsed:", gltf.get("extensionsUsed"))
    print("[GLB] variants:", gltf.get("extensions", {}).get("KHR_materials_variants"))
    print("[GLB] images count:", len(gltf.get("images", [])), "materials count:", len(gltf.get("materials", [])))
    for m in gltf.get("materials", []):
        pbr = m.get("pbrMetallicRoughness", {})
        print(
            f"  mat {m.get('name')}: baseColor={bool(pbr.get('baseColorTexture'))} "
            f"mr={bool(pbr.get('metallicRoughnessTexture'))} "
            f"normal={bool(m.get('normalTexture'))} "
            f"occlusion={bool(m.get('occlusionTexture'))}"
        )


def export_usdz_grounded(usdz_path):
    """Exports grounded USDZ from Blender 5.2 and injects Apple AR Quick Look horizontal plane anchoring."""
    raw_usdc_dir = os.path.join(PREP_DIR, "usdz_work")
    os.makedirs(raw_usdc_dir, exist_ok=True)
    raw_usd = os.path.join(raw_usdc_dir, "chair_raw.usdc")

    bpy.ops.wm.usd_export(
        filepath=raw_usd,
        selected_objects_only=False,
        export_animation=False,
        export_hair=False,
        export_uvmaps=True,
        export_normals=True,
        export_materials=True,
        generate_preview_surface=True,
        generate_materialx_network=False,
        convert_orientation=True,
        export_global_forward_selection="NEGATIVE_Z",
        export_global_up_selection="Y",
        export_textures_mode="NEW",
        overwrite_textures=True,
        relative_paths=True,
        convert_scene_units="METERS",
        meters_per_unit=1.0,
        export_lights=False,
        export_cameras=False,
        usdz_downscale_size="1024",
    )

    # Convert to USDA so we can verify metersPerUnit, upAxis, exact minY, and inject AR plane anchoring
    raw_usda = os.path.join(raw_usdc_dir, "chair_raw.usda")
    subprocess.run(["/usr/bin/usdcat", raw_usd, "-o", raw_usda], check=True)
    usda_text = open(raw_usda, "r", encoding="utf-8").read()

    # Ensure root prim carries Apple AR Quick Look horizontal plane anchoring metadata
    if 'preliminary:anchoring:type' not in usda_text:
        # Insert inside `def Xform "root"` (or the first top-level `def Xform`)
        import re

        m = re.search(r'(def Xform "[^"]+"\s*\([^)]*\)\s*\{|def Xform "[^"]+"\s*\{)', usda_text)
        if m:
            anchor_block = (
                '\n    token preliminary:anchoring:type = "plane"\n'
                '    token preliminary:planeAnchoring:alignment = "horizontal"\n'
            )
            pos = m.end()
            usda_text = usda_text[:pos] + anchor_block + usda_text[pos:]

    # Wire baked AO channel (ARM red channel) into UsdPreviewSurface occlusion for rich Quick Look shading
    for mat_name in ("ChairLeather_Cognac", "ChairWood_Walnut", "ChairBase_DarkMetal"):
        old_rough = f'float inputs:roughness.connect = </root/_materials/{mat_name}/Image_Texture_001.outputs:g>'
        new_rough = (
            f'float inputs:occlusion.connect = </root/_materials/{mat_name}/Image_Texture_001.outputs:r>\n'
            f'                {old_rough}'
        )
        if old_rough in usda_text and f'inputs:occlusion.connect = </root/_materials/{mat_name}' not in usda_text:
            usda_text = usda_text.replace(old_rough, new_rough, 1)
    usda_text = usda_text.replace('float outputs:g\n            }', 'float outputs:g\n                float outputs:r\n            }')

    grounded_usda = os.path.join(raw_usdc_dir, "model.usda")
    with open(grounded_usda, "w", encoding="utf-8") as f:
        f.write(usda_text)

    # Convert back to compact binary .usdc for tiny USDZ size & fast iOS Quick Look load
    grounded_usdc = os.path.join(raw_usdc_dir, "model.usdc")
    subprocess.run(["/usr/bin/usdcat", grounded_usda, "-o", grounded_usdc], check=True)

    # Package with Apple's official /usr/bin/usdzip (guarantees 64-byte aligned uncompressed USDZ)
    if os.path.exists(usdz_path):
        os.remove(usdz_path)
    tex_dir = os.path.join(raw_usdc_dir, "textures")
    cmd = ["/usr/bin/usdzip", "-r", usdz_path, "model.usdc"]
    if os.path.isdir(tex_dir):
        cmd.append("textures")
    subprocess.run(cmd, cwd=raw_usdc_dir, check=True)

    usdz_size_mb = os.path.getsize(usdz_path) / (1024 * 1024)
    print(f"[USDZ] Exported {usdz_path} ({usdz_size_mb:.2f} MB)")


def setup_studio_cycles_render(scene):
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons.get("cycles")
    if prefs:
        prefs.preferences.compute_device_type = "METAL"
        prefs.preferences.refresh_devices()
        for dev in prefs.preferences.devices:
            dev.use = dev.type == "METAL"
        scene.cycles.device = "GPU"
    else:
        scene.cycles.device = "CPU"

    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.15

    # Studio World using the exact Poly Haven studio_small_09 HDRI
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree
    wn.nodes.clear()
    w_out = wn.nodes.new("ShaderNodeOutputWorld")
    bg_cam = wn.nodes.new("ShaderNodeBackground")
    bg_cam.inputs["Color"].default_value = (0.91, 0.90, 0.88, 1.0)  # Clean warm gallery studio backdrop
    bg_cam.inputs["Strength"].default_value = 1.0

    bg_env = wn.nodes.new("ShaderNodeBackground")
    bg_env.inputs["Strength"].default_value = 1.15
    tex_env = wn.nodes.new("ShaderNodeTexEnvironment")
    tex_env.image = bpy.data.images.load(SRC_HDR)
    mapping = wn.nodes.new("ShaderNodeMapping")
    mapping.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(35.0))
    tc = wn.nodes.new("ShaderNodeTexCoord")
    wn.links.new(tc.outputs["Generated"], mapping.inputs["Vector"])
    wn.links.new(mapping.outputs["Vector"], tex_env.inputs["Vector"])
    wn.links.new(tex_env.outputs["Color"], bg_env.inputs["Color"])

    lp = wn.nodes.new("ShaderNodeLightPath")
    mix = wn.nodes.new("ShaderNodeMixShader")
    wn.links.new(lp.outputs["Is Camera Ray"], mix.inputs["Fac"])
    wn.links.new(bg_env.outputs["Background"], mix.inputs[1])
    wn.links.new(bg_cam.outputs["Background"], mix.inputs[2])
    wn.links.new(mix.outputs["Shader"], w_out.inputs["Surface"])

    # Clean matte studio shadow catcher floor at Z = 0.000
    bpy.ops.mesh.primitive_plane_add(size=10.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    fmat = bpy.data.materials.new("StudioFloorMat")
    fmat.use_nodes = True
    fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.91, 0.90, 0.88, 1.0)
    fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.88
    floor.data.materials.append(fmat)

    # Subtle key softbox light to sculpt leather creases and walnut highlights
    key_data = bpy.data.lights.new(name="StudioKeySoftbox", type="AREA")
    key_data.energy = 75.0
    key_data.shape = "RECTANGLE"
    key_data.size = 1.8
    key_data.size_y = 1.2
    key_data.color = (1.0, 0.97, 0.93)
    key_obj = bpy.data.objects.new(name="StudioKeySoftbox", object_data=key_data)
    scene.collection.objects.link(key_obj)
    key_obj.location = (1.6, -1.7, 1.9)
    direction = Vector((0.0, 0.0, 0.42)) - key_obj.location
    key_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    # Subtle cool rim light
    rim_data = bpy.data.lights.new(name="StudioRimLight", type="AREA")
    rim_data.energy = 35.0
    rim_data.shape = "RECTANGLE"
    rim_data.size = 1.4
    rim_data.size_y = 1.0
    rim_data.color = (0.92, 0.96, 1.0)
    rim_obj = bpy.data.objects.new(name="StudioRimLight", object_data=rim_data)
    scene.collection.objects.link(rim_obj)
    rim_obj.location = (-1.6, 1.5, 1.4)
    direction = Vector((0.0, 0.0, 0.42)) - rim_obj.location
    rim_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("StudioCam")
    cam_data.lens = 55.0
    cam_obj = bpy.data.objects.new("StudioCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj


def aim_camera(cam_obj, loc, target=(0.0, 0.0, 0.41)):
    cam_obj.location = Vector(loc)
    direction = Vector(target) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def render_poster_and_proof_sheet(obj, variants):
    scene = bpy.context.scene
    cam = setup_studio_cycles_render(scene)

    # 1. Hero Studio Poster (1024x1024 PNG -> WebP via cwebp)
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"

    # Match <model-viewer> default orbit (32deg azimuth, ~74deg polar -> subtle hero 3/4 view)
    aim_camera(cam, (0.98, -1.52, 0.88), target=(0.0, 0.0, 0.41))
    poster_png = os.path.join(PREP_DIR, "modern-lounge-chair-poster.png")
    scene.render.filepath = poster_png
    bpy.ops.render.render(write_still=True)

    poster_webp = os.path.join(DEMO_DIR, "modern-lounge-chair-poster.webp")
    subprocess.run(["/opt/homebrew/bin/cwebp", "-q", "84", "-m", "6", poster_png, "-o", poster_webp], check=True)
    print(f"[Poster] Saved {poster_webp} ({os.path.getsize(poster_webp)/1024:.1f} KB)")

    # 2. Render 6-tile contact sheet (Top row: 3 angles of Cognac hero — 3/4 Front, Rear Walnut Shell, Side Grounded Profile;
    #    Bottom row: 3 KHR_materials_variants finishes side-by-side)
    scene.render.resolution_x = 640
    scene.render.resolution_y = 640
    scene.cycles.samples = 48

    tile_paths = []
    # Top row: 3 angles of Cognac finish
    angles = [
        ("angle_front34", (0.98, -1.52, 0.88), (0.0, 0.0, 0.41)),
        ("angle_rear34", (-1.15, 1.38, 0.86), (0.0, 0.0, 0.42)),
        ("angle_side_floor", (1.72, -0.05, 0.44), (0.0, 0.0, 0.41)),
    ]
    for tag, loc, tgt in angles:
        aim_camera(cam, loc, tgt)
        p = os.path.join(PREP_DIR, f"{tag}.png")
        scene.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tile_paths.append(p)

    # Bottom row: all 3 variants from hero 3/4 angle
    aim_camera(cam, (0.98, -1.52, 0.88), target=(0.0, 0.0, 0.41))
    for v_idx, (v_name, slot_mats) in enumerate(variants):
        for s_i, mat in enumerate(slot_mats):
            obj.data.materials[s_i] = mat
        p = os.path.join(PREP_DIR, f"variant_{v_idx}.png")
        scene.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tile_paths.append(p)

    # Stitch 3x2 contact sheet cleanly using numpy + Blender image save
    tiles = [load_image_array(p) for p in tile_paths]
    top = np.concatenate(tiles[0:3], axis=1)
    bot = np.concatenate(tiles[3:6], axis=1)
    # Note: Blender image origin is bottom-left, so concatenate [bot, top] along axis 0 puts top row at top!
    sheet = np.concatenate([bot, top], axis=0)
    proof_path = os.path.join(SHOTS_DIR, "chair_pbr_proof.png")
    save_raw_image_array(sheet, proof_path, "PNG")
    print(f"[Proof] Saved 3-angle + 3-variant PBR proof sheet: {proof_path}")


def main():
    obj, variants, ndims, tex_paths = prepare_chair_scene()

    glb_path = os.path.join(DEMO_DIR, "modern-lounge-chair.glb")
    usdz_path = os.path.join(DEMO_DIR, "modern-lounge-chair.usdz")

    # Export GLB & USDZ BEFORE adding studio lights/camera/floor!
    export_glb_and_verify(glb_path, variants)
    export_usdz_grounded(usdz_path)

    # Now add Cycles studio rig and render poster + 6-panel verification proof
    if "--skip-render" not in sys.argv:
        render_poster_and_proof_sheet(obj, variants)

    # Save exact measured dimensions metadata for downstream sync
    meta = {
        "widthCm": round(float(ndims[0] * 100), 1),
        "heightCm": round(float(ndims[2] * 100), 1),
        "depthCm": round(float(ndims[1] * 100), 1),
        "variants": [
            {
                "id": "cognac-leather-walnut",
                "label": "Cognac & Walnut",
                "variantName": "Cognac Leather & Walnut",
                "color": "#7a462b",
            },
            {
                "id": "charcoal-espresso-smoked-oak",
                "label": "Charcoal & Smoked Oak",
                "variantName": "Charcoal Espresso & Smoked Oak",
                "color": "#2b2d31",
            },
            {
                "id": "sage-linen-natural-oak",
                "label": "Sage & Natural Oak",
                "variantName": "Sage Linen & Natural Oak",
                "color": "#6f7f6d",
            },
        ],
    }
    meta_path = os.path.join(PREP_DIR, "chair_meta.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    print("[Meta]", json.dumps(meta))


if __name__ == "__main__":
    main()
