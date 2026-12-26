"""Trusted local posed GLB only. All paths are relative to a fresh job directory."""
import json
import math
import os
from pathlib import Path

import bpy
from mathutils import Vector


def vector(v):
    x, y, z = v
    return Vector((x, -z, y))


def linear(rgb):
    def channel(i):
        x = int(rgb[i:i+2], 16) / 255
        return x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4

    return tuple(channel(i) for i in (1, 3, 5))


def add(data):
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    return obj


job = json.loads(Path("view.json").read_text(encoding="utf8"))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"
prefs.refresh_devices()
name = os.getenv("HUMANOIT_PHOTO_GPU")
devices = [d for d in prefs.devices if d.type == "OPTIX" and (not name or d.name == name)]
if not devices:
    raise RuntimeError("No matching OptiX device")
for device in prefs.devices:
    device.use = device.id == devices[0].id
scene.cycles.device = "GPU"
scene.cycles.samples = 64
scene.cycles.use_denoising = False
scene.cycles.use_adaptive_sampling = False
scene.cycles.max_bounces = 4
scene.render.resolution_x = scene.render.resolution_y = job["size"]
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "Standard"
scene.world = bpy.data.worlds.new("Black")
scene.world.color = (0, 0, 0)
if "FINISHED" not in bpy.ops.import_scene.gltf(filepath=str(Path("snapshot.glb").resolve()), merge_vertices=False):
    raise RuntimeError("Import failed")
for rgb, power, direction in job["lamps"]:
    sun = add(bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = power
    sun.data.color = linear(rgb)
    sun.data.angle = 0
    sun.rotation_euler = (-vector(direction)).to_track_quat("-Z", "Y").to_euler()
camera = scene.camera = add(bpy.data.cameras.new("Camera"))
camera.data.angle = math.radians(31)
camera.data.clip_start = .01
camera.data.clip_end = 20
camera.location = vector(job["position"])
camera.rotation_euler = (vector(job["target"]) - camera.location).to_track_quat("-Z", "Y").to_euler()
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = str(Path("result.png").resolve())
bpy.ops.render.render(write_still=True)
