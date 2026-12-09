#!/usr/bin/env python3
"""
Headless Blender 5.x generator for SpatialView studio test assets:
  1. assets/demo-models/modern-lounge-chair.glb (+ poster PNG -> WebP)
  2. assets/demo-models/framed-gallery-art.glb (+ poster PNG -> WebP)

Physical units: 1 Blender unit = 1 meter.
Chair: ~0.76m W x 0.80m H x 0.78m D, feet resting on Z = 0 (glTF Y = 0).
Framed Art: 0.50m W x 0.70m H x 0.032m D, centered on X/Z with back flush at Y = 0 (glTF Z = 0).
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Euler

OUT_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "assets", "demo-models")
)
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def configure_studio_render(scene, width=800, height=800):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 36
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False

    # Color management: AgX or Filmic for clean product lighting
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        scene.view_settings.view_transform = "Filmic"
    scene.view_settings.exposure = 0.15

    # Clean studio world background
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.93, 0.92, 0.90, 1.0)
    bg.inputs["Strength"].default_value = 0.75
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def add_studio_lights(target_z=0.4):
    lights = []
    # Key softbox
    key_data = bpy.data.lights.new("KeyLight", type="AREA")
    key_data.energy = 110.0
    key_data.shape = "RECTANGLE"
    key_data.size = 1.8
    key_data.size_y = 1.4
    key_data.color = (1.0, 0.98, 0.95)
    key_obj = bpy.data.objects.new("KeyLight", key_data)
    bpy.context.collection.objects.link(key_obj)
    key_obj.location = (1.8, -1.7, 2.1)
    direction = Vector((0.0, 0.0, target_z)) - key_obj.location
    key_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    lights.append(key_obj)

    # Cool fill light
    fill_data = bpy.data.lights.new("FillLight", type="AREA")
    fill_data.energy = 45.0
    fill_data.shape = "RECTANGLE"
    fill_data.size = 2.2
    fill_data.size_y = 1.8
    fill_data.color = (0.93, 0.96, 1.0)
    fill_obj = bpy.data.objects.new("FillLight", fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_obj.location = (-2.0, -1.2, 1.4)
    direction = Vector((0.0, 0.0, target_z)) - fill_obj.location
    fill_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    lights.append(fill_obj)

    # Rim light
    rim_data = bpy.data.lights.new("RimLight", type="AREA")
    rim_data.energy = 60.0
    rim_data.shape = "RECTANGLE"
    rim_data.size = 1.6
    rim_data.size_y = 1.0
    rim_data.color = (1.0, 0.99, 0.97)
    rim_obj = bpy.data.objects.new("RimLight", rim_data)
    bpy.context.collection.objects.link(rim_obj)
    rim_obj.location = (-0.6, 2.0, 1.8)
    direction = Vector((0.0, 0.0, target_z)) - rim_obj.location
    rim_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    lights.append(rim_obj)
    return lights


def add_studio_backdrop(floor_z=0.0, is_wall=False):
    mesh = bpy.data.meshes.new("StudioBackdrop")
    bm = bmesh.new()
    if is_wall:
        # Soft gallery wall behind artwork
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=3.5)
        bmesh.ops.rotate(
            bm, verts=bm.verts, cent=(0, 0, 0), matrix=Euler((math.pi / 2, 0, 0)).to_matrix()
        )
        bmesh.ops.translate(bm, verts=bm.verts, vec=(0.0, 0.012, 0.35))
    else:
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=4.0)
        bmesh.ops.translate(bm, verts=bm.verts, vec=(0.0, 0.0, floor_z))
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("StudioBackdrop", mesh)
    bpy.context.collection.objects.link(obj)
    mat = bpy.data.materials.new("BackdropMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.91, 0.90, 0.87, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.95
    obj.data.materials.append(mat)
    return obj


def make_pbr_material(name, base_color, roughness=0.5, metallic=0.0, image=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    return mat


def make_wood_texture(name, c1, c2, size=256):
    img = bpy.data.images.new(name, width=size, height=size, alpha=False)
    pixels = [0.0] * (size * size * 4)
    for y in range(size):
        for x in range(size):
            u = x / size
            v = y / size
            grain = 0.5 + 0.5 * math.sin(
                (u * 18.0 + 0.35 * math.sin(v * 6.0 * math.pi)) * math.pi
            )
            fine = 0.5 + 0.5 * math.sin(u * 90.0 + v * 12.0)
            t = 0.72 * grain + 0.28 * fine
            r = c1[0] * (1.0 - t) + c2[0] * t
            g = c1[1] * (1.0 - t) + c2[1] * t
            b = c1[2] * (1.0 - t) + c2[2] * t
            idx = (y * size + x) * 4
            pixels[idx] = r
            pixels[idx + 1] = g
            pixels[idx + 2] = b
            pixels[idx + 3] = 1.0
    img.pixels.foreach_set(pixels)
    img.pack()
    return img


def make_woven_fabric_texture(name, base, accent, size=256):
    img = bpy.data.images.new(name, width=size, height=size, alpha=False)
    pixels = [0.0] * (size * size * 4)
    for y in range(size):
        for x in range(size):
            warp = 0.5 + 0.5 * math.sin(x * 0.85)
            weft = 0.5 + 0.5 * math.sin(y * 0.85)
            checker = ((x // 3 + y // 3) % 2) * 0.14
            t = max(0.0, min(1.0, 0.35 * warp + 0.35 * weft + checker))
            r = base[0] * (1.0 - t * 0.22) + accent[0] * (t * 0.22)
            g = base[1] * (1.0 - t * 0.22) + accent[1] * (t * 0.22)
            b = base[2] * (1.0 - t * 0.22) + accent[2] * (t * 0.22)
            idx = (y * size + x) * 4
            pixels[idx] = r
            pixels[idx + 1] = g
            pixels[idx + 2] = b
            pixels[idx + 3] = 1.0
    img.pixels.foreach_set(pixels)
    img.pack()
    return img


def make_gallery_art_texture(name, width=512, height=720):
    """Crisp minimalist geometric modernist composition on warm cotton rag paper."""
    img = bpy.data.images.new(name, width=width, height=height, alpha=False)
    pixels = [0.0] * (width * height * 4)

    paper = (0.945, 0.925, 0.885)
    terracotta = (0.72, 0.33, 0.22)
    deep_slate = (0.14, 0.19, 0.25)
    sand = (0.82, 0.72, 0.58)
    sage = (0.37, 0.48, 0.42)

    for y in range(height):
        v = y / height  # 0 bottom -> 1 top
        for x in range(width):
            u = x / width
            # Subtle cotton paper grain
            grain = (math.sin(x * 1.7) * math.cos(y * 1.3)) * 0.008
            col = list(paper)

            # Warm sand architectural block (lower left)
            if 0.12 <= u <= 0.58 and 0.12 <= v <= 0.44:
                col = list(sand)

            # Terracotta modernist arch (right center)
            arch_cx, arch_cy, arch_r = 0.54, 0.56, 0.27
            dx = (u - arch_cx)
            dy = (v - arch_cy) * (height / width)
            if (u >= 0.27 and u <= 0.81 and v >= 0.22 and v <= arch_cy) or (
                v >= arch_cy and (dx * dx + dy * dy) <= arch_r * arch_r
            ):
                if u >= 0.42:
                    col = list(terracotta)

            # Sage vertical accent bar
            if 0.16 <= u <= 0.34 and 0.48 <= v <= 0.86:
                col = list(sage)

            # Deep slate sun/circle focal point
            cx, cy, r = 0.38, 0.68, 0.15
            cdx = u - cx
            cdy = (v - cy) * (height / width)
            if cdx * cdx + cdy * cdy <= r * r:
                col = list(deep_slate)

            idx = (y * width + x) * 4
            pixels[idx] = max(0.0, min(1.0, col[0] + grain))
            pixels[idx + 1] = max(0.0, min(1.0, col[1] + grain))
            pixels[idx + 2] = max(0.0, min(1.0, col[2] + grain))
            pixels[idx + 3] = 1.0

    img.pixels.foreach_set(pixels)
    img.pack()
    return img


def add_box_uv(mesh):
    """Simple deterministic box projection UVs for clean PBR texture mapping."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * 1.6, co.y * 1.6)
            elif ax >= ay and ax >= az:
                loop[uv_layer].uv = (co.y * 1.6, co.z * 1.6)
            else:
                loop[uv_layer].uv = (co.x * 1.6, co.z * 1.6)
    bm.to_mesh(mesh)
    bm.free()


def set_smooth_shading(obj):
    for poly in obj.data.polygons:
        poly.use_smooth = True


def create_beveled_box(name, size, location, rotation=(0, 0, 0), bevel_width=0.015, segments=3):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, verts=bm.verts, vec=size)
    if bevel_width > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.to_mesh(mesh)
    bm.free()
    add_box_uv(mesh)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    set_smooth_shading(obj)
    return obj


def create_tapered_cylinder(name, p1, p2, r1, r2, segments=16):
    v1 = Vector(p1)
    v2 = Vector(p2)
    vec = v2 - v1
    length = vec.length
    mid = (v1 + v2) * 0.5

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=r1,
        radius2=r2,
        depth=length,
    )
    bm.to_mesh(mesh)
    bm.free()
    add_box_uv(mesh)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = mid
    obj.rotation_euler = vec.to_track_quat("Z", "Y").to_euler()
    set_smooth_shading(obj)
    return obj


def build_lounge_chair():
    """
    Mid-Century Sculpted Lounge Chair.
    Overall bounds: ~0.76m W (X) x 0.78m D (Y) x 0.80m H (Z), feet touching Z = 0.
    """
    reset_scene()
    scene = bpy.context.scene

    # Create base textures & default material pair (Warm Walnut + Warm Cream Boucle)
    walnut_tex = make_wood_texture(
        "WalnutWoodTex", (0.20, 0.11, 0.06), (0.34, 0.20, 0.11), size=256
    )
    cream_tex = make_woven_fabric_texture(
        "CreamBoucleTex", (0.86, 0.82, 0.76), (0.72, 0.67, 0.60), size=256
    )

    mat_frame = make_pbr_material(
        "ChairFrameWood", (0.28, 0.16, 0.09), roughness=0.42, metallic=0.0, image=walnut_tex
    )
    mat_fabric = make_pbr_material(
        "ChairUpholstery", (0.85, 0.81, 0.75), roughness=0.88, metallic=0.0, image=cream_tex
    )
    mat_brass = make_pbr_material(
        "ChairBrassFerrule", (0.76, 0.62, 0.34), roughness=0.28, metallic=0.88
    )

    export_objs = []

    # --- 1. Sculpted timber legs (4 tapered legs with subtle brass feet ferrules) ---
    # Front-left, Front-right, Back-left, Back-right
    leg_specs = [
        ("Leg_FL", (-0.33, -0.32, 0.03), (-0.31, -0.26, 0.57), 0.017, 0.024),
        ("Leg_FR", (0.33, -0.32, 0.03), (0.31, -0.26, 0.57), 0.017, 0.024),
        ("Leg_BL", (-0.32, 0.35, 0.03), (-0.31, 0.24, 0.56), 0.017, 0.024),
        ("Leg_BR", (0.32, 0.35, 0.03), (0.31, 0.24, 0.56), 0.017, 0.024),
    ]
    for name, p1, p2, r1, r2 in leg_specs:
        leg = create_tapered_cylinder(name, p1, p2, r1, r2, segments=18)
        leg.data.materials.append(mat_frame)
        export_objs.append(leg)

        # Brass ferrule resting exactly on Z = 0
        foot_top = Vector(p1)
        foot_bot = Vector((p1[0], p1[1], 0.0))
        ferrule = create_tapered_cylinder(
            name + "_Foot", foot_bot, foot_top, r1 * 0.92, r1, segments=18
        )
        ferrule.data.materials.append(mat_brass)
        export_objs.append(ferrule)

    # --- 2. Sculpted armrests & side rails ---
    for side, sx in (("L", -0.31), ("R", 0.31)):
        arm = create_beveled_box(
            f"Armrest_{side}",
            (0.056, 0.58, 0.038),
            (sx, -0.01, 0.585),
            rotation=(-0.03, 0.0, 0.0),
            bevel_width=0.014,
            segments=3,
        )
        arm.data.materials.append(mat_frame)
        export_objs.append(arm)

        side_rail = create_beveled_box(
            f"SideRail_{side}",
            (0.036, 0.52, 0.048),
            (sx, 0.0, 0.31),
            rotation=(-0.08, 0.0, 0.0),
            bevel_width=0.008,
            segments=2,
        )
        side_rail.data.materials.append(mat_frame)
        export_objs.append(side_rail)

    # Cross stretchers under seat
    front_rail = create_beveled_box(
        "FrontRail", (0.62, 0.042, 0.046), (0.0, -0.24, 0.33), bevel_width=0.008, segments=2
    )
    front_rail.data.materials.append(mat_frame)
    export_objs.append(front_rail)

    back_rail = create_beveled_box(
        "BackRail", (0.62, 0.042, 0.046), (0.0, 0.22, 0.29), bevel_width=0.008, segments=2
    )
    back_rail.data.materials.append(mat_frame)
    export_objs.append(back_rail)

    # Backrest timber support posts
    for side, sx in (("L", -0.22), ("R", 0.22)):
        post = create_tapered_cylinder(
            f"BackPost_{side}", (sx, 0.23, 0.29), (sx, 0.34, 0.72), 0.018, 0.015, segments=14
        )
        post.data.materials.append(mat_frame)
        export_objs.append(post)

    # --- 3. Plush seat cushion (gentle lounge recline) ---
    seat = create_beveled_box(
        "SeatCushion",
        (0.59, 0.58, 0.135),
        (0.0, -0.02, 0.405),
        rotation=(-0.09, 0.0, 0.0),
        bevel_width=0.045,
        segments=4,
    )
    seat.data.materials.append(mat_fabric)
    export_objs.append(seat)

    # --- 4. Ergonomic reclined backrest cushion ---
    back = create_beveled_box(
        "BackCushion",
        (0.58, 0.125, 0.42),
        (0.0, 0.255, 0.615),
        rotation=(-0.24, 0.0, 0.0),
        bevel_width=0.042,
        segments=4,
    )
    back.data.materials.append(mat_fabric)
    export_objs.append(back)

    # --- 5. Lumbar throw bolster for realistic silhouette ---
    bolster = create_beveled_box(
        "LumbarPillow",
        (0.46, 0.095, 0.19),
        (0.0, 0.155, 0.51),
        rotation=(-0.22, 0.0, 0.0),
        bevel_width=0.038,
        segments=4,
    )
    bolster.data.materials.append(mat_fabric)
    export_objs.append(bolster)

    # Export ONLY the chair objects to GLB
    bpy.ops.object.select_all(action="DESELECT")
    for obj in export_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = export_objs[0]

    glb_path = os.path.join(OUT_DIR, "modern-lounge-chair.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_image_format="JPEG",
        export_jpeg_quality=82,
    )
    print(f"[Blender] Exported {glb_path} ({os.path.getsize(glb_path)} bytes)")

    # Render crisp studio poster PNG
    configure_studio_render(scene, width=800, height=800)
    add_studio_lights(target_z=0.42)
    add_studio_backdrop(floor_z=0.0, is_wall=False)

    cam_data = bpy.data.cameras.new("StudioCam")
    cam_data.lens = 58.0
    cam_obj = bpy.data.objects.new("StudioCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_obj.location = (1.32, -1.62, 0.92)
    look_vec = Vector((0.0, 0.02, 0.41)) - cam_obj.location
    cam_obj.rotation_euler = look_vec.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    poster_png = os.path.join(OUT_DIR, "modern-lounge-chair-poster.png")
    scene.render.filepath = poster_png
    bpy.ops.render.render(write_still=True)
    print(f"[Blender] Rendered {poster_png} ({os.path.getsize(poster_png)} bytes)")


def build_framed_gallery_art():
    """
    Framed Gallery Art for vertical wall AR placement.
    Exact physical size: 0.50m W x 0.70m H x 0.032m D.
    Back of frame sits flush at Y = 0 (glTF Z = 0), centered in X, bottom at Z = 0.
    """
    reset_scene()
    scene = bpy.context.scene

    oak_tex = make_wood_texture(
        "NaturalOakTex", (0.64, 0.50, 0.34), (0.76, 0.62, 0.45), size=256
    )
    art_tex = make_gallery_art_texture("GalleryArtTex", width=512, height=720)

    mat_oak = make_pbr_material(
        "OakFrameWood", (0.70, 0.56, 0.39), roughness=0.46, metallic=0.0, image=oak_tex
    )
    mat_matboard = make_pbr_material(
        "MuseumMatBoard", (0.95, 0.94, 0.91), roughness=0.92, metallic=0.0
    )
    mat_art = make_pbr_material(
        "GalleryPrintArt", (1.0, 1.0, 1.0), roughness=0.72, metallic=0.0, image=art_tex
    )
    mat_back = make_pbr_material(
        "FrameBacking", (0.18, 0.17, 0.16), roughness=0.88, metallic=0.0
    )

    export_objs = []

    w, h, d = 0.50, 0.70, 0.032
    bar = 0.024
    cz = h / 2.0  # 0.35m center height

    # Frame molding: back flush at Y = 0, front at Y = -d (faces -Y camera -> glTF +Z)
    fy = -d / 2.0

    top_bar = create_beveled_box(
        "FrameTop", (w, d, bar), (0.0, fy, h - bar / 2.0), bevel_width=0.003, segments=2
    )
    bot_bar = create_beveled_box(
        "FrameBottom", (w, d, bar), (0.0, fy, bar / 2.0), bevel_width=0.003, segments=2
    )
    left_bar = create_beveled_box(
        "FrameLeft",
        (bar, d, h - 2 * bar),
        (-w / 2.0 + bar / 2.0, fy, cz),
        bevel_width=0.003,
        segments=2,
    )
    right_bar = create_beveled_box(
        "FrameRight",
        (bar, d, h - 2 * bar),
        (w / 2.0 - bar / 2.0, fy, cz),
        bevel_width=0.003,
        segments=2,
    )
    for b in (top_bar, bot_bar, left_bar, right_bar):
        b.data.materials.append(mat_oak)
        export_objs.append(b)

    # Solid backing board flush at Y = 0
    backing = create_beveled_box(
        "BackingBoard",
        (w - bar, 0.008, h - bar),
        (0.0, -0.004, cz),
        bevel_width=0.0,
        segments=1,
    )
    backing.data.materials.append(mat_back)
    export_objs.append(backing)

    # Museum mat board recessed inside frame
    mat_w = w - 2 * bar + 0.004
    mat_h = h - 2 * bar + 0.004
    matboard = create_beveled_box(
        "MatBoard", (mat_w, 0.006, mat_h), (0.0, -0.015, cz), bevel_width=0.001, segments=1
    )
    matboard.data.materials.append(mat_matboard)
    export_objs.append(matboard)

    # Artwork print plane facing -Y with exact [0,1] UVs
    art_w = 0.36
    art_h = 0.54
    mesh = bpy.data.meshes.new("ArtworkPrint")
    bm = bmesh.new()
    v0 = bm.verts.new((-art_w / 2, -0.0185, cz - art_h / 2))
    v1 = bm.verts.new((art_w / 2, -0.0185, cz - art_h / 2))
    v2 = bm.verts.new((art_w / 2, -0.0185, cz + art_h / 2))
    v3 = bm.verts.new((-art_w / 2, -0.0185, cz + art_h / 2))
    face = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.verify()
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    art_obj = bpy.data.objects.new("ArtworkPrint", mesh)
    bpy.context.collection.objects.link(art_obj)
    art_obj.data.materials.append(mat_art)
    export_objs.append(art_obj)

    bpy.ops.object.select_all(action="DESELECT")
    for obj in export_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = export_objs[0]

    glb_path = os.path.join(OUT_DIR, "framed-gallery-art.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_image_format="JPEG",
        export_jpeg_quality=86,
    )
    print(f"[Blender] Exported {glb_path} ({os.path.getsize(glb_path)} bytes)")

    # Render crisp gallery wall poster PNG
    configure_studio_render(scene, width=800, height=800)
    add_studio_lights(target_z=cz)
    add_studio_backdrop(floor_z=0.0, is_wall=True)

    cam_data = bpy.data.cameras.new("GalleryCam")
    cam_data.lens = 62.0
    cam_obj = bpy.data.objects.new("GalleryCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_obj.location = (0.34, -1.35, cz + 0.04)
    look_vec = Vector((0.0, -0.015, cz)) - cam_obj.location
    cam_obj.rotation_euler = look_vec.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    poster_png = os.path.join(OUT_DIR, "framed-gallery-art-poster.png")
    scene.render.filepath = poster_png
    bpy.ops.render.render(write_still=True)
    print(f"[Blender] Rendered {poster_png} ({os.path.getsize(poster_png)} bytes)")


if __name__ == "__main__":
    build_lounge_chair()
    build_framed_gallery_art()
    print("[Blender] All studio demo assets generated successfully.")
