#!/usr/bin/env python3
"""Download CC0 assets from Poly Haven (https://polyhaven.com, all assets CC0).

Usage:
  python3 tools/fetch_polyhaven.py model  <asset_id> <res> [--textures-only]
  python3 tools/fetch_polyhaven.py texture <asset_id> <res> [maps...]
  python3 tools/fetch_polyhaven.py hdri   <asset_id> <res> [hdr|exr]

Models go to   public/assets/models/<asset_id>/
Textures go to public/assets/textures/<asset_id>/
HDRIs go to    public/assets/hdri/
"""
import json
import os
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "trolleybus-sim-asset-fetch/1.0"}


def get_json(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def download(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return False
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    tmp = dest + ".part"
    with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as f:
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            f.write(chunk)
    os.replace(tmp, dest)
    return True


def safe_join(base, rel):
    p = os.path.normpath(os.path.join(base, rel))
    if not p.startswith(os.path.abspath(base) + os.sep):
        raise SystemExit("unsafe path in include list: " + rel)
    return p


def fetch_model(aid, res, textures_only=False):
    files = get_json("https://api.polyhaven.com/files/" + aid)
    gl = files["gltf"][res]["gltf"]
    out = os.path.join(ROOT, "public", "assets", "models", aid)
    if not textures_only:
        download(gl["url"], os.path.join(out, aid + ".gltf"))
    for rel, inc in gl.get("include", {}).items():
        if textures_only and rel.lower().endswith(".bin"):
            continue
        download(inc["url"], safe_join(out, rel))
    print("model", aid, res, "->", out)


def fetch_texture(aid, res, maps):
    files = get_json("https://api.polyhaven.com/files/" + aid)
    out = os.path.join(ROOT, "public", "assets", "textures", aid)
    for key, val in files.items():
        if key in ("blend", "gltf", "mtlx", "usd", "fbx"):
            continue
        if maps and key not in maps:
            continue
        if not isinstance(val, dict) or res not in val:
            continue
        fmt = "jpg" if "jpg" in val[res] else ("png" if "png" in val[res] else None)
        if not fmt:
            continue
        url = val[res][fmt]["url"]
        download(url, os.path.join(out, os.path.basename(url)))
    print("texture", aid, res, "->", out, sorted(os.listdir(out)))


def fetch_hdri(aid, res, fmt):
    files = get_json("https://api.polyhaven.com/files/" + aid)
    url = files["hdri"][res][fmt]["url"]
    out = os.path.join(ROOT, "public", "assets", "hdri")
    download(url, os.path.join(out, os.path.basename(url)))
    print("hdri", aid, res, "->", out, sorted(os.listdir(out)))


if __name__ == "__main__":
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    kind, aid, res = sys.argv[1:4]
    rest = sys.argv[4:]
    if kind == "model":
        fetch_model(aid, res, "--textures-only" in rest)
    elif kind == "texture":
        fetch_texture(aid, res, rest)
    elif kind == "hdri":
        fetch_hdri(aid, res, rest[0] if rest else "hdr")
    else:
        raise SystemExit(__doc__)
