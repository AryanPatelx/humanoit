"""Convert trusted SOMA-X public world transforms to a local Humanoit body clip.

Run offline in the converter environment (NumPy and SciPy). Frame zero must
be the neutral T reference. No geometry, scale, weights or identity are copied.
"""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation


def convert(source, fps):
    with np.load(source, allow_pickle=False) as data:
        names = data["names"].tolist()
        parents = data["parents"]
        world = data["world"].astype(np.float64)
    if len(names) != 78 or names[0] != "Root" or len(set(names)) != 78:
        raise ValueError("Expected unique SOMA-X public joints including Root")
    if parents.shape != (78,) or world.shape[1:] != (78, 4, 4) or world.ndim != 4:
        raise ValueError("Expected public parent indices and world transforms")
    if not 1 <= fps <= 60 or not 2 <= len(world) <= 60 * fps + 1:
        raise ValueError("Expected 1–60 fps and up to one minute")
    rotations = world[:, :, :3, :3]
    if (not np.isfinite(world).all() or not np.allclose(world[:, 0], np.eye(4), atol=1e-5)
            or not np.allclose(rotations.swapaxes(-1, -2) @ rotations, np.eye(3), atol=1e-4)
            or not np.allclose(np.linalg.det(rotations), 1, atol=1e-4)):
        raise ValueError("Expected rigid transforms with a fixed virtual root")
    chains = [["Root", "Hips", "Spine1", "Spine2", "Chest", "Neck1", "Neck2", "Head"]]
    for side in ("Left", "Right"):
        chains.append(["Chest", side+"Shoulder", side+"Arm", side+"ForeArm", side+"Hand"])
        chains.append(["Hips", side+"Leg", side+"Shin", side+"Foot", side+"ToeBase"])
    joints, tracks = [], []
    for chain in chains:
        for parent, name in zip(chain, chain[1:]):
            p, i = names.index(parent), names.index(name)
            if parents[i] != p:
                raise ValueError("Unexpected parent for " + name)
            local = rotations[:, p].transpose(0, 2, 1) @ rotations[:, i]
            relative = rotations[0, p] @ local @ rotations[0, i].T
            joints.append(name)
            tracks.append(Rotation.from_matrix(relative).as_quat())
    hips = world[:, names.index("Hips"), :3, 3]
    delta = hips - hips[0]
    if np.max(np.abs(delta)) > 20:
        raise ValueError("Root displacement exceeds 20 metres")
    frames = [{"root": t.tolist(), "q": q.tolist()} for t, q in zip(delta, np.stack(tracks, axis=1))]
    return dict(format="humanoit-soma-motion/1", fps=fps, joints=joints, frames=frames)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--fps", type=int, required=True, help="Actual samples per second")
    args = parser.parse_args()
    text = json.dumps(convert(args.source, args.fps), separators=(",", ":"), allow_nan=False)
    if len(text) > 4 * 1024 * 1024:
        parser.error("Clip exceeds 4 MiB. Trim the sequence first.")
    with args.output.open("x", encoding="utf-8") as stream:
        stream.write(text)
