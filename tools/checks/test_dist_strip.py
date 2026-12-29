"""Self-test for dist.py's comment stripping (it rewrites every first-party JS file that gets uploaded).

  python tools/checks/test_dist_strip.py      # prints OK or the failing case; exit 1 on failure

Also syntax-checks every stripped file in dist/js with Node, if Node is installed, and checks that the trimmed 3D library
has every name the site takes from it.
"""
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from dist import DIST, MARK, SITE, build_id, strip_line_comments  # noqa: E402

CASES = [
    ("plain comment lines go", "// a\nconst x = 1;\n  // b\n", "const x = 1;\n"),
    ("trailing comment kept (only whole-line comments go)", "f(); // why\n", "f(); // why\n"),
    ("URL in code kept", "const u = 'https://x.org/a';\n", "const u = 'https://x.org/a';\n"),
    ("// line inside a multi-line template kept", "const h = `\n// not a comment\n`;\n// gone\n",
     "const h = `\n// not a comment\n`;\n"),
    ("nested template on one line keeps state", "const a = `${b ? `x` : ''}\n// in template\n`;\n",
     "const a = `${b ? `x` : ''}\n// in template\n`;\n"),
    ("comment containing a backtick does not flip state", "// use `x` here\nconst y = 2;\n// gone\n", "const y = 2;\n"),
    ("CRLF endings preserved", "// a\r\nconst z = 3;\r\n", "const z = 3;\r\n"),
]


def stray_addresses():
    """Scripts and imports in dist/ that lack this build's name, or name a file that is not there."""
    out = []
    for f in [*(DIST / "js").rglob("*.js"), *(DIST / p for p in ("index.html", "grid/index.html", "mining/index.html"))]:
        text = f.read_text(encoding="utf-8")
        if MARK in text:
            out.append(f"{f.relative_to(DIST)}: {MARK} left in")
        for ref, q in re.findall(r"\bfrom '(\.{1,2}/[^'?]+)(\?v=\w+)?'", text) + re.findall(r'<script type="module" src="([^"?]+)(\?v=\w+)?"', text):
            if q != f"?v={build_id()}" or not (f.parent / ref).resolve().exists():
                out.append(f"{f.relative_to(DIST)}: {ref}{q}")
    return out


def missing_names():
    """THREE names used in src/js/ that src/vendor/site3d.min.js does not export (then: tools/site3d.entry.js + tools/vendor.py)."""
    used = {n for f in (SITE / "js").rglob("*.js") for n in re.findall(r"\bTHREE\.(\w+)", f.read_text(encoding="utf-8"))}
    tail = re.findall(r"export\{([^}]*)\}", (SITE / "vendor" / "site3d.min.js").read_text(encoding="utf-8"))[-1]
    return sorted(used - {part.split(" as ")[-1].strip() for part in tail.split(",")})


def main():
    bad = 0
    stray = stray_addresses() if (DIST / "js").exists() else []
    if stray:
        bad += 1
        print("FAIL: addresses without this build's name, or pointing nowhere:\n  " + "\n  ".join(stray))
    lost = missing_names()
    if lost:
        bad += 1
        print(f"FAIL: src/vendor/site3d.min.js does not have {', '.join(lost)}: add to tools/site3d.entry.js and run tools/vendor.py")
    for name, src, want in CASES:
        got = strip_line_comments(src)
        if got != want:
            bad += 1
            print(f"FAIL: {name}\n  want {want!r}\n  got  {got!r}")
    node = shutil.which("node")
    if node and (DIST / "js").exists():
        with tempfile.TemporaryDirectory() as tmp:
            for f in sorted((DIST / "js").rglob("*.js")):
                t = pathlib.Path(tmp) / "check.mjs"
                t.write_bytes(f.read_bytes())
                r = subprocess.run([node, "--check", str(t)], capture_output=True, text=True)
                if r.returncode:
                    bad += 1
                    print(f"FAIL: node --check {f.relative_to(DIST)}\n{r.stderr.strip()}")
    print("OK: comment stripping" + (" + node syntax check of dist/js" if node else " (node not found: syntax check skipped)")
          if not bad else f"{bad} failure(s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
