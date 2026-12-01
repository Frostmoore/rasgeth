// What a 3D model from the cloud goes through before the person sees it (G41.8): the .glb is
// recentred (its base on the floor, its centre on the origin) and brought to metres (its largest
// side is one metre, the person scales it in the editor). With Blender present that is Blender's
// job (apply transforms, origin to the base, optional decimation, GLB export, a thumbnail); without
// it the same is done here, on the glTF itself, without a new dependency (editor/model/gltf.ts
// reads and writes the container).
import { PRODUCT_NAME } from "@redgiant/protocol";
import { isGlb, packGlb, readGltf } from "./editor/model/gltf.js";

type Mat = number[]; // 4x4, column-major (glTF's own)

const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: Mat, b: Mat): Mat {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++)
        o[c * 4 + r] = (o[c * 4 + r] ?? 0) + (a[k * 4 + r] ?? 0) * (b[c * 4 + k] ?? 0);
  return o;
}

interface Node {
  children?: number[];
  mesh?: number;
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  name?: string;
}

function local(n: Node): Mat {
  if (n.matrix?.length === 16) return n.matrix;
  const [x = 0, y = 0, z = 0, w = 1] = n.rotation ?? [];
  const [sx = 1, sy = 1, sz = 1] = n.scale ?? [];
  const [tx = 0, ty = 0, tz = 0] = n.translation ?? [];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

export interface Tidied {
  data: Buffer;
  /** The box before: [minX, minY, minZ, maxX, maxY, maxZ], in the file's own units. */
  box: [number, number, number, number, number, number];
}

/** Recentres on the base and scales to one metre, in place of Blender. Throws on a bad file. */
export function tidyGlb(bytes: Uint8Array): Tidied {
  if (!isGlb(bytes)) throw new Error("it is not a GLB");
  const g = readGltf(bytes);
  const root = g.json.root as {
    scene?: number;
    scenes?: { nodes?: number[] }[];
    nodes?: Node[];
    meshes?: { primitives?: { attributes?: { POSITION?: number } }[] }[];
    accessors?: { min?: number[]; max?: number[] }[];
  };
  const nodes = root.nodes ?? [];
  const scene = root.scenes?.[root.scene ?? 0];
  if (!scene?.nodes?.length) throw new Error("the model has no scene");
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const seen = new Set<number>();
  const visit = (i: number, parent: Mat) => {
    const n = nodes[i];
    if (!n || seen.has(i)) return;
    seen.add(i);
    const m = mul(parent, local(n));
    if (n.mesh !== undefined)
      for (const p of root.meshes?.[n.mesh]?.primitives ?? []) {
        const a = root.accessors?.[p.attributes?.POSITION ?? -1];
        if (a?.min?.length !== 3 || a.max?.length !== 3) continue;
        for (let c = 0; c < 8; c++) {
          const v = [
            c & 1 ? a.max[0] : a.min[0],
            c & 2 ? a.max[1] : a.min[1],
            c & 4 ? a.max[2] : a.min[2],
          ] as number[];
          for (let k = 0; k < 3; k++) {
            const w =
              (m[k] ?? 0) * (v[0] ?? 0) +
              (m[4 + k] ?? 0) * (v[1] ?? 0) +
              (m[8 + k] ?? 0) * (v[2] ?? 0) +
              (m[12 + k] ?? 0);
            lo[k] = Math.min(lo[k] as number, w);
            hi[k] = Math.max(hi[k] as number, w);
          }
        }
      }
    for (const c of n.children ?? []) visit(c, m);
  };
  for (const i of scene.nodes) visit(i, IDENTITY);
  if (!lo.every(Number.isFinite) || !hi.every(Number.isFinite))
    throw new Error("the model has no readable bounds");
  const [x0 = 0, y0 = 0, z0 = 0] = lo;
  const [x1 = 0, y1 = 0, z1 = 0] = hi;
  const size = Math.max(x1 - x0, y1 - y0, z1 - z0);
  const box: Tidied["box"] = [x0, y0, z0, x1, y1, z1];
  if (!(size > 0)) return { data: Buffer.from(bytes), box };
  const s = 1 / size;
  const wrapper: Node = {
    name: `${PRODUCT_NAME} base`,
    children: [...scene.nodes],
    scale: [s, s, s],
    translation: [-((x0 + x1) / 2) * s, -y0 * s, -((z0 + z1) / 2) * s],
  };
  root.nodes = [...nodes, wrapper];
  scene.nodes = [nodes.length];
  const out = packGlb(JSON.stringify(root), g.bin, g.extra);
  return { data: Buffer.from(out), box };
}

/**
 * Blender's side: `-- <in.glb> <out.glb> <thumb.png> <decimate ratio, 1 for none>`. Applies the
 * transforms, brings the largest side to one metre, the origin to the base's centre, optionally
 * decimates, exports the GLB (Blender's glTF exporter turns Z-up into Y-up) and renders a small
 * thumbnail (best effort: the GLB comes first).
 */
export const BLENDER_MODEL_SCRIPT = `# ${PRODUCT_NAME}: tidy a generated 3D model (transforms, metres, origin at the base, decimation).
import math
import os
import sys
import traceback
import bpy
from mathutils import Vector

code = 0
try:
    src, dst, thumb, ratio = sys.argv[sys.argv.index("--") + 1:][:4]
    ratio = float(ratio)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.import_scene.gltf(filepath=src)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError("the model has no mesh")
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if ratio < 1:
        for o in meshes:
            m = o.modifiers.new("${PRODUCT_NAME} decimate", "DECIMATE")
            m.ratio = ratio
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=m.name)
    pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    size = max((hi - lo).x, (hi - lo).y, (hi - lo).z)
    k = 1.0 / size if size > 0 else 1.0
    base = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    for o in meshes:
        o.location = (o.location - base) * k
        o.scale = (o.scale.x * k, o.scale.y * k, o.scale.z * k)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB")
    try:
        scene = bpy.context.scene
        scene.render.engine = "BLENDER_WORKBENCH"
        scene.render.resolution_x = scene.render.resolution_y = 256
        cam_data = bpy.data.cameras.new("t")
        cam = bpy.data.objects.new("t", cam_data)
        scene.collection.objects.link(cam)
        cam.location = Vector((1.6, -1.6, 1.3))
        cam.rotation_euler = (Vector((0, 0, 0.5)) - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.camera = cam
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = thumb
        bpy.ops.render.render(write_still=True)
    except Exception:
        traceback.print_exc()
    print("REDGIANT done", flush=True)
except Exception:
    traceback.print_exc()
    code = 1
sys.stdout.flush()
sys.stderr.flush()
os._exit(code)
`;
