// A minimal valid GLB for the 3D tests.
import { packGlb } from "../src/editor/model/gltf.js";

/** A GLB with one triangle mesh (min/max as given) under one node with an optional matrix/scale. */
export function miniGlb(
  min = [0, 0, 0],
  max = [2, 4, 1],
  node: Record<string, unknown> = {},
): Buffer {
  const bin = Buffer.alloc(36);
  const pts = [min[0], min[1], min[2], max[0], min[1], min[2], min[0], max[1], max[2]];
  for (const [i, v] of pts.entries()) bin.writeFloatLE(v ?? 0, i * 4);
  const root = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min, max }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
  };
  return Buffer.from(packGlb(JSON.stringify(root), bin));
}
