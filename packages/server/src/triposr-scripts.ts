// The two Python files Rasgeth puts in TripoSR's engine folder (G41.14): `torchmcubes.py`, a stand-in
// for the package that needs a C++/CUDA build most Windows computers cannot make (it calls PyMCubes,
// which ships ready wheels), and `run_triposr.py`, our own runner (not TripoSR's `run.py`): one image
// in, one .glb out, JSON progress lines on stdout. The text of both is tested here (what they must
// contain); they run only with the engine installed, so a GPU test is the person's first generation.

/** Rotating a point by this turns TripoSR's Z-up into glTF's Y-up: -90 degrees about X (y' = z, z' = -y). */
export const Z_UP_TO_Y_UP: readonly (readonly number[])[] = [
  [1, 0, 0, 0],
  [0, 0, 1, 0],
  [0, -1, 0, 0],
  [0, 0, 0, 1],
];

/** Applies the matrix to one point (the runner's rotation, here so a test can check it). */
export function zUpToYUp(p: readonly [number, number, number]): [number, number, number] {
  const [x, y, z] = p;
  const m = Z_UP_TO_Y_UP;
  const dot = (r: readonly number[] | undefined) =>
    (r?.[0] ?? 0) * x + (r?.[1] ?? 0) * y + (r?.[2] ?? 0) * z + (r?.[3] ?? 0);
  return [dot(m[0]), dot(m[1]), dot(m[2])];
}

/** Verified on the person's Windows PC (RTX 4080 Super), 2026-12-05. */
export const TORCHMCUBES_PY = `import mcubes
import torch

def marching_cubes(vol, thresh):
    v, f = mcubes.marching_cubes(vol.detach().float().cpu().numpy(), float(thresh))
    v = torch.from_numpy(v[:, ::-1].copy().astype("float32")).to(vol.device)
    f = torch.from_numpy(f.astype("int64")).to(vol.device)
    return v, f
`;

/**
 * `run_triposr.py --image <in> --out <out.glb> --mc <resolution> --texture <0|1024|2048>` (or `--check`).
 * stdout carries only JSON lines: {"type":"progress","percent":n,"stage":"..."}, then one
 * {"type":"result","path":...,"texture":"baked"|"vertex-colours","note":...} or
 * {"type":"error","message":...}; the libraries' own talk goes to stderr.
 */
export const RUNNER_PY = `# Rasgeth: TripoSR runner (one image in, one .glb out). Progress is JSON lines on stdout.
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "TripoSR"))

# TripoSR is Z-up, glTF is Y-up: without this turn (-90 degrees about X: y' = z, z' = -y) the model lies on its side.
Z_UP_TO_Y_UP = [[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]]


def say(**o):
    sys.stdout.write(json.dumps(o) + "\\n")
    sys.stdout.flush()


def progress(percent, stage):
    say(type="progress", percent=percent, stage=stage)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--image")
    ap.add_argument("--out")
    ap.add_argument("--mc", type=int, default=256)
    ap.add_argument("--texture", type=int, default=0)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()

    import numpy as np
    import torch
    import trimesh

    if a.check:
        import mcubes  # noqa: F401
        import rembg  # noqa: F401
        import xatlas  # noqa: F401
        from tsr.system import TSR  # noqa: F401
        say(type="check", cuda=bool(torch.cuda.is_available()), torch=torch.__version__,
            gpu=torch.cuda.get_device_name(0) if torch.cuda.is_available() else "")
        return 0
    if not a.image or not a.out:
        say(type="error", message="--image and --out are needed")
        return 2

    from PIL import Image
    from tsr.system import TSR
    from tsr.utils import remove_background, resize_foreground

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    if device == "cpu":
        say(type="error", message="No CUDA GPU is available to PyTorch")
        return 3

    progress(2, "model")
    model = TSR.from_pretrained(os.path.join(HERE, "weights", "TripoSR"),
                                config_name="config.yaml", weight_name="model.ckpt")
    model.renderer.set_chunk_size(8192)
    model.to(device)

    progress(15, "image")
    img = Image.open(a.image)
    if img.mode == "RGBA" and img.getchannel("A").getextrema()[0] < 255:
        rgba = img.convert("RGBA")  # it already has a cut-out: no background removal
    else:
        import rembg
        rgba = remove_background(img.convert("RGB"), rembg.new_session())
    rgba = resize_foreground(rgba, 0.85)
    arr = np.array(rgba).astype(np.float32) / 255.0
    arr = arr[:, :, :3] * arr[:, :, 3:4] + (1 - arr[:, :, 3:4]) * 0.5
    image = Image.fromarray((arr * 255.0).astype(np.uint8))

    progress(30, "model-run")
    with torch.no_grad():
        codes = model([image], device=device)

    progress(50, "mesh")
    # A 512 grid took about 9.5 GB of VRAM on top of the rest (2026-12-05): below 12 GB it is 384.
    if a.mc > 384 and device.startswith("cuda") and torch.cuda.get_device_properties(0).total_memory < 12 * 1024 ** 3:
        a.mc = 384
    baked = a.texture > 0
    meshes = model.extract_mesh(codes, not baked, resolution=a.mc)
    mesh = meshes[0]
    texture = "vertex-colours"
    note = ""
    out_mesh = None
    if baked:
        try:
            progress(70, "texture")
            import tsr.bake_texture as tbt

            # TripoSR's positions_to_colors builds the positions on the CPU and asks a model that sits on the
            # GPU: "Expected all tensors to be on the same device" (seen on an RTX 4080 Super, 2026-12-05).
            # The same function with the positions on the scene code's device and the colours brought back.
            def positions_to_colors(model, scene_code, positions_texture, texture_resolution):
                positions = torch.tensor(positions_texture.reshape(-1, 4)[:, :-1], device=scene_code.device)
                with torch.no_grad():
                    queried = model.renderer.query_triplane(model.decoder, positions, scene_code)
                rgb_f = queried["color"].detach().float().cpu().numpy().reshape(-1, 3)
                rgba_f = np.insert(rgb_f, 3, positions_texture.reshape(-1, 4)[:, -1], axis=1)
                rgba_f[rgba_f[:, -1] == 0.0] = [0, 0, 0, 0]
                return rgba_f.reshape(texture_resolution, texture_resolution, 4)

            tbt.positions_to_colors = positions_to_colors
            bake_texture = tbt.bake_texture
            out = bake_texture(mesh, model, codes[0], a.texture)
            tex = Image.fromarray((out["colors"] * 255.0).astype(np.uint8)).transpose(Image.FLIP_TOP_BOTTOM)
            visual = trimesh.visual.TextureVisuals(uv=out["uvs"], image=tex)
            out_mesh = trimesh.Trimesh(vertices=mesh.vertices[out["vmapping"]], faces=out["indices"],
                                       visual=visual, process=False)
            texture = "baked"
        except Exception as e:  # moderngl needs an OpenGL context: not every machine has one
            note = "texture baking failed (" + str(e)[:160] + "): vertex colours instead"
            progress(72, "texture-fallback")
            meshes = model.extract_mesh(codes, True, resolution=a.mc)
            mesh = meshes[0]
    if out_mesh is None:
        out_mesh = mesh

    progress(90, "export")
    out_mesh.apply_transform(np.array(Z_UP_TO_Y_UP, dtype=np.float64))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    out_mesh.export(a.out, file_type="glb")
    progress(100, "done")
    say(type="result", path=a.out, texture=texture, note=note)
    return 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception as e:
        say(type="error", message=type(e).__name__ + ": " + str(e)[:400])
        code = 1
    sys.stdout.flush()
    os._exit(code)
`;
