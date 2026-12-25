"""Extract the data literals embedded in the legacy single-file page (index.html)
into JSON, so content can be migrated to content/*.yaml without retyping and so
tools/checks/legacy_parity.py can diff the old page against the new registry.

Usage: python tools/extract_legacy.py [path/to/index.html]  -> tools/out/legacy.json
"""
import json
import pathlib
import subprocess
import sys

TOOLS = pathlib.Path(__file__).resolve().parent
ROOT = TOOLS.parent

NAMES = ["SITES", "TROWS", "SITE2ROW", "CLUSTER_MEMBERS", "SCEN", "CHIP_LABEL", "TRIGGERS", "WL_SEED", "JUDG",
         "RATES", "CITED", "PLAIN_ST", "TERMS", "DATES", "EXPLAIN", "PANE_VERIFIED", "DATA_AS_OF"]


def find_literal(src, name):
    """Return the JS literal assigned to `name` (first declaration), respecting strings and comments."""
    for kw in ("const ", "var ", "let "):
        for sep in ("=", " ="):
            key = kw + name + sep
            i = src.find(key)
            if i >= 0:
                break
        if i >= 0:
            break
    else:
        raise KeyError(name)
    j = src.index("=", i) + 1
    while src[j] in " \t\r\n":
        j += 1
    if src[j] in "'\"":
        q = src[j]
        k = j + 1
        while src[k] != q:
            k += 2 if src[k] == "\\" else 1
        return src[j:k + 1]
    open_ch = src[j]
    assert open_ch in "[{", (name, src[j:j + 20])
    depth, k, n = 0, j, len(src)
    while k < n:
        c = src[k]
        if c in "'\"`":
            q = c
            k += 1
            while k < n and src[k] != q:
                if src[k] == "\\":
                    k += 1
                k += 1
        elif c == "/" and src[k + 1] == "/":
            while k < n and src[k] != "\n":
                k += 1
        elif c == "/" and src[k + 1] == "*":
            k = src.index("*/", k) + 1
        elif c in "[{(":
            depth += 1
        elif c in "]})":
            depth -= 1
            if depth == 0:
                return src[j:k + 1]
        k += 1
    raise ValueError(name)


def main(path=None):
    src = pathlib.Path(path or ROOT / "index.html").read_text(encoding="utf-8")
    parts = []
    for n in NAMES:
        try:
            parts.append(f"out[{json.dumps(n)}]=({find_literal(src, n)});")
        except KeyError:
            print("  (not found)", n)
    js = "const out={};\n" + "\n".join(parts) + "\nprocess.stdout.write(JSON.stringify(out));"
    out = TOOLS / "out"
    out.mkdir(exist_ok=True)
    tmp = out / "_extract.js"
    tmp.write_text(js, encoding="utf-8")
    res = subprocess.run(["node", str(tmp)], capture_output=True, text=True, encoding="utf-8")
    tmp.unlink()
    if res.returncode:
        raise SystemExit(res.stderr[:2000])
    data = json.loads(res.stdout)
    out = TOOLS / "out"
    out.mkdir(exist_ok=True)
    (out / "legacy.json").write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    print("extracted:", ", ".join(f"{k}({len(v) if hasattr(v, '__len__') else v})" for k, v in data.items()))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else None)
