"""Build src/vendor/site3d.min.js: the parts of three.js and camera-controls this site uses, in one self-hosted file.

The pinned sources are downloaded once into tools/raw/vendor/ (not in git) and checked against tools/vendor-lock.json.
tools/site3d.entry.js lists what is kept. Run this only to update a version or to use a new THREE name.

Needs esbuild for this step alone (the site build and the deploy do not): set ESBUILD to its path, or have it on PATH.
Usage: python tools/vendor.py [--update]     (--update accepts changed downloads and rewrites the lock)
"""
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
V = ROOT / "src" / "vendor"
RAW = ROOT / "tools" / "raw" / "vendor"
LOCK = ROOT / "tools" / "vendor-lock.json"
OUT = V / "site3d.min.js"
THREE = "0.186.1"
CC = "3.1.2"
ESBUILD = "0.21.5"
T = f"https://cdn.jsdelivr.net/npm/three@{THREE}"
C = f"https://cdn.jsdelivr.net/npm/camera-controls@{CC}"
SOURCES = {
    "three/build/three.module.js": f"{T}/build/three.module.js",
    "three/build/three.core.js": f"{T}/build/three.core.js",
    "three/lines/LineSegments2.js": f"{T}/examples/jsm/lines/LineSegments2.js",
    "three/lines/LineSegmentsGeometry.js": f"{T}/examples/jsm/lines/LineSegmentsGeometry.js",
    "three/lines/LineMaterial.js": f"{T}/examples/jsm/lines/LineMaterial.js",
    "camera-controls/camera-controls.module.min.js": f"{C}/dist/camera-controls.module.min.js",
}
sha = lambda b: hashlib.sha256(b).hexdigest()


def sources(update):
    """The pinned files, from tools/raw/vendor/ when they match the lock, else downloaded."""
    known = json.loads(LOCK.read_text(encoding="utf-8")).get("sources", {}) if LOCK.exists() else {}
    got = {}
    for rel, url in SOURCES.items():
        p, want = RAW / rel, known.get(rel, {}).get("sha256")
        body = p.read_bytes() if p.exists() else None
        if body is None or (want and sha(body) != want):
            import requests
            r = requests.get(url, timeout=120)
            r.raise_for_status()
            body = r.content
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(body)
        if want and sha(body) != want and not update:
            sys.exit(f"{rel} does not match tools/vendor-lock.json (use --update if the version was changed on purpose)")
        got[rel] = {"url": url, "bytes": len(body), "sha256": sha(body)}
    return got


def main():
    tool = os.environ.get("ESBUILD") or shutil.which("esbuild")
    if not tool:
        sys.exit(f"esbuild {ESBUILD} is needed for this step: set ESBUILD to its path")
    version = subprocess.run([tool, "--version"], capture_output=True, text=True, check=True).stdout.strip()
    if version != ESBUILD:
        sys.exit(f"esbuild {ESBUILD} expected, found {version} (the file would differ from the committed one)")
    got = sources("--update" in sys.argv)
    raw = RAW.as_posix()
    banner = f"/*! three.js {THREE} and camera-controls {CC} (MIT): see three/LICENSE and camera-controls/LICENSE */"
    subprocess.run([tool, str(ROOT / "tools" / "site3d.entry.js"), "--bundle", "--format=esm", "--minify", "--target=esnext", "--legal-comments=none",
                    f"--banner:js={banner}", f"--alias:three={raw}/three/build/three.module.js", f"--alias:three/addons={raw}/three",
                    f"--alias:camera-controls={raw}/camera-controls/camera-controls.module.min.js", f"--outfile={OUT}", "--log-level=warning"], check=True)
    body = OUT.read_bytes()
    LOCK.write_text(json.dumps({"three": THREE, "camera-controls": CC, "esbuild": ESBUILD, "sources": got,
                                "bundle": {"file": OUT.relative_to(ROOT).as_posix(), "bytes": len(body), "sha256": sha(body)}}, indent=1) + "\n", encoding="utf-8")
    print(f"src/vendor/site3d.min.js: {len(body)/1024:.0f} KB")


if __name__ == "__main__":
    main()
    import dist
    dist.sync()   # keep dist/ in step with src/
