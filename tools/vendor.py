"""Download pinned third-party modules into src/vendor/ (self-hosted, no runtime CDN).

three.module.min.js imports './three.core.js' (unminified); we fetch the minified core
and rewrite that import so the page loads ~200 KB gz instead of ~420 KB.
Usage: python tools/vendor.py
"""
import hashlib
import json
import pathlib

import requests

ROOT = pathlib.Path(__file__).resolve().parent.parent
V = ROOT / "src" / "vendor"
THREE = "0.186.1"
CC = "3.1.2"
BASE = f"https://cdn.jsdelivr.net/npm/three@{THREE}"
FILES = {
    f"three/three.module.min.js": f"{BASE}/build/three.module.min.js",
    f"three/three.core.min.js": f"{BASE}/build/three.core.min.js",
    f"three/addons/lines/LineSegments2.js": f"{BASE}/examples/jsm/lines/LineSegments2.js",
    f"three/addons/lines/LineSegmentsGeometry.js": f"{BASE}/examples/jsm/lines/LineSegmentsGeometry.js",
    f"three/addons/lines/LineMaterial.js": f"{BASE}/examples/jsm/lines/LineMaterial.js",
    f"three/LICENSE": f"{BASE}/LICENSE",
    f"camera-controls/camera-controls.module.min.js": f"https://cdn.jsdelivr.net/npm/camera-controls@{CC}/dist/camera-controls.module.min.js",
    f"camera-controls/LICENSE": f"https://cdn.jsdelivr.net/npm/camera-controls@{CC}/LICENSE",
}


def main():
    lock = {}
    for rel, url in FILES.items():
        r = requests.get(url, timeout=120)
        r.raise_for_status()
        body = r.content
        if rel.endswith("three.module.min.js"):
            txt = body.decode("utf-8")
            n = txt.count("./three.core.js")
            assert n >= 1, "expected import of ./three.core.js"
            txt = txt.replace("./three.core.js", "./three.core.min.js")
            body = txt.encode("utf-8")
        p = V / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(body)
        lock[rel] = {"url": url, "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()}
        print(f"  {rel:<50} {len(body)/1024:7.1f} KB")
    (ROOT / "tools" / "vendor-lock.json").write_text(json.dumps({"three": THREE, "camera-controls": CC, "files": lock}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
    import dist
    dist.sync()   # keep dist/ (the folder pasted into the web host) in step with src/
