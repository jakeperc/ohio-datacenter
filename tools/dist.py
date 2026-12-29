"""Build dist/ from src/ - dist/ is exactly what gets deployed to GitHub Pages, and nothing else.

  python tools/dist.py            # rebuild dist/ from src/ (build.py, posters.py and vendor.py call this for you)
  python tools/dist.py --check    # exit 1 if dist/ differs from src/ (i.e. dist/ is stale)

dist/ is wiped and recreated each time, so it never holds leftovers. Never edit files in dist/ by hand.
Our own JS (src/js/) is copied without its whole-line // comments to save first-load bytes; everything else,
vendor/ included, is copied byte for byte. --check compares against that same output.

The host tells browsers to keep files for ten minutes. So that nobody gets a new page with the scripts or data of the one
before, the pages ask for those files with the build's name on the end (js/app.js?v=1a2b3c4d): see build_id().

robots.txt, sitemap.xml and llms.txt are copied only for a production build (build.py --prod --site-url ...).
A staging build's robots.txt says "Disallow: /", which would block search engines from the whole
site, so it is left out of dist/. llms.txt (tools/llms.py) is left out
too: a staging page is noindex, and index.html links llms.txt only in a production build.
"""
import functools
import hashlib
import pathlib
import re
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "src"
DIST = ROOT / "dist"


def is_prod():
    r = SITE / "robots.txt"
    return r.exists() and "Allow: /" in r.read_text(encoding="utf-8")


def wanted():
    """Relative paths of every file that belongs in dist/."""
    skip = set() if is_prod() else {"robots.txt", "sitemap.xml", "llms.txt"}
    return sorted(p.relative_to(SITE).as_posix() for p in SITE.rglob("*")
                  if p.is_file() and p.relative_to(SITE).as_posix() not in skip)


def strips_comments(rel):
    """Our own JS (not vendor/) ships without whole-line // comments: they count against perf.py's 260 KB gz budget."""
    return rel.startswith("js/") and rel.endswith(".js")


def strip_line_comments(text):
    """Drop lines that are only a // comment. Lines inside a multi-line `template literal` are kept as they are:
    backticks are counted on the kept lines, so the state is known at each line start."""
    out, in_tpl = [], False
    for line in text.splitlines(keepends=True):
        if not in_tpl and line.lstrip().startswith("//"):
            continue
        if line.count("`") % 2:
            in_tpl = not in_tpl
        out.append(line)
    return "".join(out)


@functools.lru_cache(maxsize=None)
def build_id():
    """Eight characters that change whenever a script, the 3D library or a data file does."""
    h = hashlib.sha256()
    for rel in wanted():
        if rel.split("/")[0] in ("js", "vendor", "data"):
            h.update(rel.encode() + b"\0" + (SITE / rel).read_bytes().replace(b"\r\n", b"\n"))
    return h.hexdigest()[:8]


IMPORT = re.compile(r"(\bfrom ')(\.{1,2}/[^'?]+\.js)(')")
MARK = "__BUILD__"      # stands for the build's name in the pages


def rewritten(rel):
    return strips_comments(rel) or rel in ("index.html", "grid/index.html", "mining/index.html")


def expected(rel):
    """The bytes dist/<rel> should hold."""
    data = (SITE / rel).read_bytes()
    if not rewritten(rel):
        return data
    text = data.decode("utf-8")
    if strips_comments(rel):
        text = IMPORT.sub(rf"\g<1>\g<2>?v={build_id()}\g<3>", strip_line_comments(text))
    return text.replace(MARK, build_id()).encode("utf-8")


def sync():
    if not (SITE / "index.html").exists():
        sys.exit("src/index.html is missing - run python tools/build.py first")
    if DIST.exists():
        shutil.rmtree(DIST)
    files = wanted()
    for rel in files:
        dst = DIST / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        if rewritten(rel):
            dst.write_bytes(expected(rel))
            shutil.copystat(SITE / rel, dst)
        else:
            shutil.copy2(SITE / rel, dst)
    kb = sum((DIST / rel).stat().st_size for rel in files) / 1024
    print(f"dist/ updated: {len(files)} files, {kb/1024:.1f} MB (staging build: no robots.txt, sitemap.xml or llms.txt)" if not is_prod()
          else f"dist/ updated: {len(files)} files, {kb/1024:.1f} MB (production build)")


def llms_problem():
    """The pointers to llms.txt and the file itself must come and go together, and only with a production build."""
    prod = is_prod()
    linked = 'href="llms.txt"' in (SITE / "index.html").read_text(encoding="utf-8")
    if prod and not (SITE / "llms.txt").exists():
        return "production build but src/llms.txt is missing (rebuild: python tools/build.py --prod --site-url <public URL>/)"
    if prod and not linked:
        return "production build but src/index.html does not point to llms.txt"
    if linked and not prod:
        return "src/index.html points to llms.txt, but a staging build must not ship it (rebuild: python tools/build.py)"
    return None


def check():
    want = wanted()
    have = sorted(p.relative_to(DIST).as_posix() for p in DIST.rglob("*") if p.is_file()) if DIST.exists() else []
    bad = [r for r in set(want) | set(have)
           if r not in want or r not in have or (DIST / r).read_bytes() != expected(r)]
    if bad:
        print(f"dist/ is STALE ({len(bad)} files differ, e.g. {sorted(bad)[:3]}). Run: python tools/dist.py")
        sys.exit(1)
    problem = llms_problem()
    if problem:
        print(f"dist/ is NOT consistent: {problem}")
        sys.exit(1)
    print(f"dist/ matches src/ ({len(want)} files)")


if __name__ == "__main__":
    check() if "--check" in sys.argv else sync()
