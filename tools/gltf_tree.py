#!/usr/bin/env python3
"""Print the node tree of a .gltf with world-space bounding boxes (for kit inspection)."""
import json
import sys

import numpy as np


def quat_to_mat(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def local_matrix(node):
    if "matrix" in node:
        return np.array(node["matrix"], dtype=float).reshape(4, 4).T
    m = np.eye(4)
    s = node.get("scale", [1, 1, 1])
    r = node.get("rotation", [0, 0, 0, 1])
    t = node.get("translation", [0, 0, 0])
    m[:3, :3] = quat_to_mat(r) @ np.diag(s)
    m[:3, 3] = t
    return m


def main(path, max_nodes=400):
    g = json.load(open(path))
    acc = g.get("accessors", [])
    mats = [m.get("name") for m in g.get("materials", [])]
    imgs = [i.get("uri") for i in g.get("images", [])]
    print("materials:", mats)
    print("images:", imgs)
    print("scenes:", len(g.get("scenes", [])), "nodes:", len(g.get("nodes", [])), "meshes:", len(g.get("meshes", [])))
    out = []

    def walk(i, parent, depth):
        if len(out) >= max_nodes:
            return
        n = g["nodes"][i]
        m = parent @ local_matrix(n)
        info = ""
        if "mesh" in n:
            mesh = g["meshes"][n["mesh"]]
            lo = np.full(3, np.inf)
            hi = np.full(3, -np.inf)
            tris = 0
            prim_mats = []
            for p in mesh["primitives"]:
                a = acc[p["attributes"]["POSITION"]]
                if "min" in a:
                    lo = np.minimum(lo, a["min"])
                    hi = np.maximum(hi, a["max"])
                tris += acc[p["indices"]]["count"] // 3 if "indices" in p else a["count"] // 3
                prim_mats.append(mats[p.get("material")] if "material" in p else None)
            c = None
            # world-aligned extent: transform the 8 corners
            cs = np.array([[x, y, z, 1.0] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
            wc = (m @ cs.T).T[:, :3]
            wlo, whi = wc.min(0), wc.max(0)
            info = ("  bbox x[%.2f..%.2f] y[%.2f..%.2f] z[%.2f..%.2f] size(%.2f %.2f %.2f) tris=%d mats=%s"
                    % (wlo[0], whi[0], wlo[1], whi[1], wlo[2], whi[2], *(whi - wlo), tris, ",".join(str(x) for x in prim_mats)))

        out.append("  " * depth + n.get("name", "?") + info)
        for c in n.get("children", []):
            walk(c, m, depth + 1)

    for s in g.get("scenes", []):
        for r in s.get("nodes", []):
            walk(r, np.eye(4), 0)
    print("\n".join(out))


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 400)
