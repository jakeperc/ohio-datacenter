"""Self-test for dist.py's comment stripping (it rewrites every first-party JS file that gets uploaded).

  python tools/checks/test_dist_strip.py      # prints OK or the failing case; exit 1 on failure

Also syntax-checks every stripped file in dist/js with Node, if Node is installed.
"""
import pathlib
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from dist import DIST, strip_line_comments  # noqa: E402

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


def main():
    bad = 0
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
