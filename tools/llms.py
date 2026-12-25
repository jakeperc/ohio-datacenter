"""llms.txt for the Ohio Data Center Buildout: a short plain-text description of the page for AI readers.

PRODUCTION BUILDS ONLY. build_site.py calls build() when it runs with --prod and --site-url, and writes the
result to src/llms.txt; dist.py copies it to dist/ only for a production build. A staging build writes no
llms.txt and no pointer to it: the staging page is marked noindex and must never link a file that is not there.
The pointers are a <link rel="alternate"> in <head> and a <noscript> line at the top of the story text
(tools/templates/index.html.j2, both behind `llms`). Neither shows for a visitor who runs scripts.

The prose is hand-written in tools/templates/llms.txt.tpl. Everything that can change (counts, dates, labels,
section titles, layer ids, the legend, the example ids) is read here from the same files the page is built
from, so the template never carries a number that can go stale. The block between @@current@@ and
@@/current@@ is the stamped "Current state" paragraph; it is dropped, with a warning, if the data is odd.

The file is ASCII only (the host sends .txt with no charset), under 10 KB, and states no scenario figure,
no assessment stance and no ballot detail: those change with events and live in
content.json, which it links.

Every sentence of 30+ characters that the template quotes from the page must be on the page
(src/index.html text or src/js/*.js, ASCII-folded, whitespace collapsed). A reworded page sentence therefore
fails the production build instead of leaving a false quote on the host.

Usage:
  python tools/llms.py                 print the file a production build would write (writes nothing)
  python tools/llms.py --check         same checks, one-line verdict, exit 1 on any problem
  python tools/llms.py --site-url URL  use another public URL (default: the one the hub expects)

Run it after python tools/build.py (it reads src/). It is checked a second time, from the other side, by
node scripts/check-llms.mjs in the home site's repository.
"""
import argparse
import ast
import datetime as dt
import html
import json
import pathlib
import re
import sys
import unicodedata
from collections import Counter

TOOLS = pathlib.Path(__file__).resolve().parent
ROOT = TOOLS.parent
SITE = ROOT / "src"
TEMPLATE = TOOLS / "templates" / "llms.txt.tpl"

EXPECTED_SITE_URL = "https://ohio-datacenter.jakepercy.com/"   # where the hub (jakepercy.com/llms.txt) links this page
HUB_URL = "https://jakepercy.com/llms.txt"
# The page was refreshed on Sep 3 and Sep 28, 2026 (changelog in content/evidence/footer.html) and nothing polls,
# so a month is the longest a reader should lean on the stamped block.
STALE_AFTER_DAYS = 30
MAX_BYTES = 10 * 1024
QUOTE_MIN = 30
PRECISION_ORDER = ("exact", "approximate", "cluster", "county", "none")


class LlmsError(Exception):
    """Something that would make llms.txt wrong or invalid. A production build stops on it."""


class DataOdd(Exception):
    """The data is not as the stamped Current state block expects: that block is dropped, with a warning."""


def warn(msg):
    print(f"[llms] warning: {msg}", file=sys.stderr)


# ---------------------------------------------------------------- ASCII folding

def _cp(*points):
    """Characters built from code points. This file holds plain ASCII only: editors and tools can turn escapes
    into raw characters, and some of the characters below are invisible (zero-width, no-break space)."""
    return "".join(chr(p) for p in points)


SINGLE_QUOTES = _cp(0x2018, 0x2019, 0x201A, 0x2032)
DOUBLE_QUOTES = _cp(0x201C, 0x201D, 0x201E, 0x2033)
LONG_DASHES = _cp(0x2014, 0x2015)                      # em dash, horizontal bar
SHORT_DASHES = _cp(0x2010, 0x2011, 0x2012, 0x2013, 0x2212)   # hyphens, figure dash, en dash, minus sign
SPACES = _cp(0xA0, 0x2009, 0x200A, 0x202F)             # no-break, thin, hair, narrow no-break
INVISIBLE = _cp(0x200B, 0x200C, 0x200D, 0xFEFF, 0xFE0F)    # zero-width characters, byte order mark, emoji selector
DOTS = _cp(0xB7, 0x2022)                               # middle dot, bullet
COMBINING = "[" + _cp(0x300) + "-" + _cp(0x36F) + "]"  # accents left over after NFKD

FOLD = [
    ("[" + SINGLE_QUOTES + "]", "'"),
    ("[" + DOUBLE_QUOTES + "]", '"'),
    (r"\s*[" + LONG_DASHES + r"]\s*", " - "),
    ("[" + SHORT_DASHES + "]", "-"),
    (_cp(0x2026), "..."),
    (r"\s*[" + DOTS + r"]\s*", ", "),
    (_cp(0x2192), "->"),
    (_cp(0x2190), "<-"),
    (_cp(0x2248), "~"),
    (_cp(0x2265), ">="),
    (_cp(0x2264), "<="),
    (_cp(0xD7), "x"),
    (_cp(0x20AC), "EUR "),
    (_cp(0xA3), "GBP "),
    ("[" + SPACES + "]", " "),
    ("[" + INVISIBLE + "]", ""),
]


def fold(s, strict=True):
    """Plain-ASCII version of s. strict: raise on anything that has no plain equivalent; else drop it."""
    s = "" if s is None else str(s)
    for pat, rep in FOLD:
        s = re.sub(pat, rep, s)
    s = re.sub(COMBINING, "", unicodedata.normalize("NFKD", s))
    bad = re.search(r"[^\x00-\x7f]", s)
    if bad and strict:
        near = s[max(0, bad.start() - 40):bad.end() + 40]
        raise LlmsError(f"character {ascii(bad.group())} (code point {ord(bad.group())}) has no ASCII form, near {ascii(near)}; "
                        "add it to FOLD in tools/llms.py")
    return re.sub(r"[^\x00-\x7f]", "", s)


def plain(s):
    return re.sub(r"\s+", " ", fold(s)).strip()


# ---------------------------------------------------------------- the page's own text (for the quote check)

INLINE = r"(?:a|abbr|b|button|code|em|i|kbd|label|mark|small|span|strong|sub|sup|u)"


def html_text(src):
    """Visible text of an HTML string: inline tags vanish, block tags become spaces, entities are decoded."""
    src = re.sub(r"<!--.*?-->", "", src, flags=re.S)
    src = re.sub(r"<(script|style|template)\b.*?</\1>", " ", src, flags=re.S | re.I)
    src = re.sub(rf"</?{INLINE}\b[^>]*>", "", src, flags=re.I)
    src = re.sub(r"<[^>]+>", " ", src)
    return html.unescape(src)


def read_js():
    """{relative path: source} for the site's own scripts (not vendor/)."""
    return {p.relative_to(SITE).as_posix(): p.read_text(encoding="utf-8") for p in sorted((SITE / "js").rglob("*.js"))}


def page_corpus(page_html, js):
    text = "\n".join([html_text(page_html)] + list(js.values()))
    return re.sub(r"\s+", " ", fold(text, strict=False))


# ---------------------------------------------------------------- reading the page's code

def js_object(js, name):
    """{key: 'string'} for `const NAME = {...};` in one of the scripts."""
    for src in js.values():
        m = re.search(r"\bconst\s+" + name + r"\s*=\s*\{(.*?)\}\s*;", src, re.S)
        if m:
            pairs = re.findall(r"(\w+)\s*:\s*'((?:[^'\\]|\\.)*)'", m.group(1))
            if pairs:
                return {k: plain(v) for k, v in pairs}
    raise LlmsError(f"could not read {name} from src/js; tools/llms.py reads it with a regular expression")


def js_number(js, name):
    for src in js.values():
        m = re.search(r"\bconst\s+" + name + r"\s*=\s*([\d.]+)", src)
        if m:
            return float(m.group(1))
    raise LlmsError(f"could not read {name} from src/js")


def js_legend(js):
    """The five 'how sure is the MW figure' legend lines of the Analyst view, in the page's words."""
    src = js.get("js/explorer.js", "")
    found = re.findall(r"</span>((?:Solid|Striped|Outline|Open top|Ring): [^<`]+)</div>", src)
    if len(found) != 5:
        raise LlmsError(f"expected 5 MW-basis legend lines in src/js/explorer.js, found {len(found)}")
    return [plain(x).replace('"', "'") for x in found]


def js_layer_ids(js):
    ids = []
    for i in re.findall(r"\badd\('(\w+)',", js.get("js/world.js", "")):
        if i not in ids:
            ids.append(i)
    if len(ids) < 5:
        raise LlmsError("could not read the layer ids from src/js/world.js")
    return ids


def py_const(path, name):
    tree = ast.parse(pathlib.Path(path).read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return ast.literal_eval(node.value)
    raise LlmsError(f"could not read {name} from {path}")


def same_codes(label, js_side, py_side):
    if set(js_side) != set(py_side):
        raise LlmsError(f"{label}: src/js says {sorted(js_side)} but tools/build_content.py says {sorted(py_side)}")


# ---------------------------------------------------------------- facts from the data

SECTION_RE = re.compile(r'<section id="([a-z][a-z-]*)"><div class="wrap[^"]*">\s*<div class="sec-head"><span class="no">[^<]*</span><h2>(.*?)</h2>', re.S)
PANE_RE = re.compile(r'<button class="tab[^"]*" data-pane="(p-[a-z]+)">([^<]*)<')


def codes(labels, short=False, sep=", "):
    """'code = label' for each code the page labels; just the code when the label is the same word."""
    out = []
    for k, v in labels.items():
        if short:
            v = re.sub(r"\s*\([^)]*\)", "", v).lower()
        out.append(k if v == k else f"{k} = {v}")
    return sep.join(out)


def counted(counter, order):
    """'a 3, b 2' in the given order, then anything else, skipping zeros."""
    keys = [k for k in order if counter.get(k)] + sorted(k for k in counter if k not in order and counter[k])
    return ", ".join(f"{k} {counter[k]}" for k in keys)


def main_fills(content, manifest, page_html, js, site_url):
    kinds, basis, status = js_object(js, "KIND_LABEL"), js_object(js, "BASIS_LABEL"), js_object(js, "STATUS_LABEL")
    same_codes("kind", kinds, py_const(TOOLS / "build_content.py", "KINDS"))
    same_codes("mw.basis", basis, py_const(TOOLS / "build_content.py", "BASIS"))
    same_codes("status", status, py_const(TOOLS / "build_content.py", "STATUS"))
    same_codes("location.precision", PRECISION_ORDER, py_const(TOOLS / "build_content.py", "PRECISION"))
    km_per_gw = 1000 * js_number(js, "KM_PER_MW")
    cap_gw = js_number(js, "CAP_MW") / 1000
    terms = content.get("terms") or {}
    if "odds" not in terms:
        raise LlmsError("content.json has no 'odds' glossary term")
    sections = {i: plain(re.sub(r"<[^>]+>", "", html.unescape(t))) for i, t in SECTION_RE.findall(page_html)}
    chapters = [c["id"] for c in (content.get("story") or {}).get("chapters", [])]
    projects = content["projects"]
    layers = manifest["layers"]
    plants = layers["plants"]
    names = {"op": "operating"}
    size = (SITE / "data" / "content.json").stat().st_size if (SITE / "data" / "content.json").exists() else len(json.dumps(content))
    fills = {
        "site": site_url,
        "hub": HUB_URL,
        "scale": f"1 GW is {km_per_gw:g} km tall, and anything over {cap_gw:g} GW is cut with a break mark and labeled",
        "legend": "; ".join(js_legend(js)),
        "statusMap": codes(status),
        "precisionCodes": ", ".join(PRECISION_ORDER),
        "oddsText": plain(terms["odds"]["d"]),
        "exampleChapter": "southwest" if "southwest" in chapters else (chapters[0] if chapters else ""),
        "exampleProject": "mila" if any(p["id"] == "mila" for p in projects) else projects[0]["id"],
        "layerIds": ", ".join(js_layer_ids(js)),
        "contentKb": round(size / 1024),
        "kindMap": codes(kinds, short=True),
        "basisMap": codes(basis, sep="; "),
        "layerCount": len(layers),
        "plantsVintage": plain(plants["sources"][0]["data_period"]),
        "plantsCounts": ", ".join(f"{v} {names.get(k, k)}" for k, v in plants["counts"].items()),
        "plantsProcessing": plain(plants["processing"]).split(";", 1)[-1].strip(),   # drop "EIA-860M generators aggregated to plants;"
    }
    for sid, title in sections.items():
        fills[f"title_{sid}"] = title
    return fills, sections, kinds, basis


def current_fills(content, manifest, page_html, kinds, basis):
    """Values for the stamped block, or None (with a warning) if the data is not as expected."""
    try:
        meta = content["meta"]
        as_of = dt.date.fromisoformat(str(meta["data_as_of"]))
        age = (dt.date.today() - as_of).days
        if age > STALE_AFTER_DAYS:
            warn(f"meta.data_as_of is {age} days old; the stamped block will read as stale on the day it is uploaded")
        projects = content["projects"]
        dcs = [p for p in projects if p["kind"] == "data_center"]
        drawn = [p for p in dcs if p.get("x") is not None]      # same rule as buildDemand() in src/js/stage/towers.js
        rings = [p for p in drawn if (p.get("mw") or {}).get("value") is None]
        panes = {i: plain(re.sub(r"^[^\w]+", "", html.unescape(t))) for i, t in PANE_RE.findall(page_html)}
        verified = meta.get("pane_verified") or {}
        retrieved = sorted({s["retrieved"] for m in manifest["layers"].values() for s in m["sources"] if s.get("retrieved")})
        chapters = content["story"]["chapters"]
        out = {
            "asOf": as_of.isoformat(),
            "staleDays": STALE_AFTER_DAYS,
            "entryCount": len(projects),
            "kindCounts": counted(Counter(p["kind"] for p in projects), list(kinds)),
            "dcCount": len(dcs),
            "dcMapped": len(drawn),
            "dcTowers": len(drawn) - len(rings),
            "dcRings": len(rings),
            "dcUnmapped": len(dcs) - len(drawn),
            "basisCounts": counted(Counter(p["mw"]["basis"] for p in dcs), list(basis)),
            "noSourceCount": sum(1 for p in projects if not p.get("sources")),
            "precisionCounts": counted(Counter(p["location"]["precision"] for p in projects), PRECISION_ORDER),
            "swCount": len(content["regions"]["sw_ohio"]["county_fips"]),
            "chapterCount": len(chapters),
            "chapterList": "; ".join(c["id"] if plain(c["title"]).lower() == c["id"] else f"{c['id']} ({plain(c['title'])})" for c in chapters),
            "qaCount": len(content["plain_legacy"]["qa"]),
            "paneDates": "; ".join(f"{panes.get(i, i)} {plain(d)}" for i, d in verified.items()),
            "retrieved": retrieved[0] if len(retrieved) == 1 else f"between {retrieved[0]} and {retrieved[-1]}",
        }
        if not verified or not retrieved or not chapters:
            raise DataOdd("meta.pane_verified, the manifest retrieval dates or the story chapters are empty")
        return {k: plain(v) if isinstance(v, str) else v for k, v in out.items()}
    except (DataOdd, KeyError, IndexError, TypeError, ValueError, AttributeError) as e:
        # odd data drops the block; a LlmsError (a character with no ASCII form) is a tooling problem and still stops the build
        warn(f"the stamped Current state block is left out: {type(e).__name__}: {e}")
        return None


# ---------------------------------------------------------------- template

CURRENT_RE = re.compile(r"^@@current@@\n(.*?)^@@/current@@\n", re.S | re.M)
PLACEHOLDER = re.compile(r"\{\{(\w+)\}\}")


def fill(text, values):
    return PLACEHOLDER.sub(lambda m: str(values[m.group(1)]) if m.group(1) in values else m.group(0), text)


def lint_template(tpl):
    bad = fold(tpl)  # also proves the template itself is plain ASCII
    for n, line in enumerate(bad.split("\n"), 1):
        if line.count('"') % 2:
            raise LlmsError(f"tools/templates/llms.txt.tpl line {n} has an odd number of double quotes, "
                            "so its quotes cannot be matched against the page")


def quote_check(tpl, corpus):
    """Quotes in the hand-written template must be sentences the page really contains."""
    missing = []
    for m in re.finditer(r'"([^"\n]+)"', tpl):
        q = m.group(1)
        if len(q) >= QUOTE_MIN and "{{" not in q and re.sub(r"\s+", " ", fold(q)) not in corpus:
            missing.append(q)
    if missing:
        raise LlmsError("tools/templates/llms.txt.tpl quotes text that is no longer on the page "
                        "(src/index.html or src/js). Update the quote:\n  " + "\n  ".join(f'"{q}"' for q in missing))


def validate(text, site_url, page_html, content):
    """The same contract scripts/check-llms.mjs enforces from the home site's side, so a bad file stops here."""
    problems = []
    n = len(text.encode("ascii"))
    if n > MAX_BYTES:
        problems.append(f"{n} bytes; the cap is {MAX_BYTES}")
    if re.search(r"\{\{[^}]*\}\}", text):
        problems.append("unresolved {{placeholder}}")
    if "_next/" in text:
        problems.append('contains "_next/"')
    lines = text.split("\n")
    if not re.match(r"# \S", lines[0]) or sum(1 for ln in lines if ln.startswith("# ")) != 1:
        problems.append("the first line must be the only H1")
    if sum(1 for ln in lines if ln.startswith("> ")) != 1:
        problems.append("need exactly one blockquote line")
    if any(re.match(r"#{3,} ", ln) for ln in lines):
        problems.append("headings deeper than H2")
    section = None
    for ln in lines:
        if ln.startswith("## "):
            section = ln[3:]
        elif section and ln.strip() and not re.match(r"- \[[^\]]+\]\([^)]+\)(: .+)?$", ln):
            problems.append(f'"## {section}" has a line that is not "- [title](url): note": {ln[:70]}')
    links = re.findall(r"\]\(([^)\s]+)\)", text)
    for url in links:
        if not re.match(r"(https://|mailto:)", url):
            problems.append(f"link is not absolute https: {url}")
    for need in (HUB_URL, site_url):
        if need not in links:
            problems.append(f"missing required link {need}")
    ids = set(re.findall(r'\bid="([^"]+)"', page_html))
    chapters = {c["id"] for c in (content.get("story") or {}).get("chapters", [])}
    for url in links:
        if url.startswith(site_url) and "#" in url:
            frag = url.split("#", 1)[1]
            if frag.startswith("ch="):
                if frag[3:] not in chapters:
                    problems.append(f"chapter link {url} names no chapter in content.json")
            elif "=" not in frag and frag not in ids:
                problems.append(f"anchor link {url} points at an id that is not on the page")
    if problems:
        raise LlmsError("llms.txt is not valid:\n  " + "\n  ".join(problems))


def tidy(text):
    text = "\n".join(ln.rstrip() for ln in text.split("\n"))
    return re.sub(r"\n{3,}", "\n\n", text).strip("\n") + "\n"


def build(content, manifest, page_html, site_url):
    """The text of llms.txt for a production build. Raises LlmsError; never writes anything."""
    site_url = site_url.rstrip("/") + "/"
    if site_url != EXPECTED_SITE_URL:
        warn(f"site URL is {site_url}, but the hub links this page at {EXPECTED_SITE_URL} "
             "and scripts/check-llms.mjs expects that address")
    tpl = TEMPLATE.read_text(encoding="utf-8").replace("\r\n", "\n")
    lint_template(tpl)
    js = read_js()
    quote_check(tpl, page_corpus(page_html, js))
    try:
        fills, sections, kinds, basis = main_fills(content, manifest, page_html, js, site_url)
    except (KeyError, IndexError, TypeError, AttributeError) as e:
        raise LlmsError(f"content.json or the manifest is not as tools/llms.py expects ({type(e).__name__}: {e})")
    cur = current_fills(content, manifest, page_html, kinds, basis)
    text = CURRENT_RE.sub(lambda m: fill(m.group(1), cur) if cur else "", tpl)
    text = tidy(fold(fill(text, fills)))
    left = PLACEHOLDER.search(text)
    if left:
        raise LlmsError(f"unresolved placeholder {left.group()} in tools/templates/llms.txt.tpl "
                        "(a section title missing from the page, or a name the generator does not fill)")
    validate(text, site_url, page_html, content)
    linked = set(re.findall(r"#([a-z][a-z-]*)\)", text))
    for sid in sections:
        if sid not in linked:
            warn(f"the page has a section #{sid} ({sections[sid]}) that llms.txt does not link; add it to the template")
    line = next((ln for ln in text.split("\n") if ln.startswith("- [content.json]")), "")
    for key in content:
        if not re.search(rf"\b{re.escape(key)}\b", line):
            warn(f"content.json has a key '{key}' that the content.json line of the template does not mention")
    return text


def main(argv=None):
    ap = argparse.ArgumentParser(description="Preview or check the production-only llms.txt (writes nothing).")
    ap.add_argument("--site-url", default=EXPECTED_SITE_URL)
    ap.add_argument("--check", action="store_true", help="one-line verdict instead of the file")
    args = ap.parse_args(argv)
    try:
        content = json.loads((SITE / "data" / "content.json").read_text(encoding="utf-8"))
        manifest = json.loads((SITE / "data" / "geo" / "manifest.json").read_text(encoding="utf-8"))
        page = (SITE / "index.html").read_text(encoding="utf-8")
        text = build(content, manifest, page, args.site_url)
    except FileNotFoundError as e:
        print(f"llms.txt cannot be built: {e.filename} is missing. Run: python tools/build.py", file=sys.stderr)
        return 1
    except LlmsError as e:
        print(f"llms.txt would NOT build: {e}", file=sys.stderr)
        return 1
    if args.check:
        print(f"llms.txt dry run OK: {len(text.encode('ascii')):,} of {MAX_BYTES:,} bytes. Nothing was written: "
              "only production builds (--prod --site-url) produce it.")
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
