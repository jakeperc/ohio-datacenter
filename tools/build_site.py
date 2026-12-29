"""Render src/index.html from tools/templates/index.html.j2 and src/data/content.json.

All reading content (story captions, appendix, glossary, project list) is pre-rendered
into the HTML so the page works without JavaScript, prints, and is indexable. JavaScript
then adds the 3D stage and interactions on top.

Usage: python tools/build_site.py   (run build_content.py first)

A production build (--prod with --site-url) also writes src/llms.txt (tools/llms.py) and adds the two pointers
to it in index.html. A staging build writes neither, and deletes any llms.txt a production build left behind.
"""
import argparse
import html
import json
import pathlib
import re
import shutil

from jinja2 import Environment, FileSystemLoader, select_autoescape

import llms

TOOLS = pathlib.Path(__file__).resolve().parent
ROOT = TOOLS.parent
SITE = ROOT / "src"
TERM_RE = re.compile(r"\[\[([a-z0-9_]+)(?:\|([^\]]+))?\]\]")


PAGE_JS = {"grid.js", "mining.js"}      # loaded by their own pages only, so the map page never downloads them
LATER_JS = {"explorer.js", "nav.js", "evidence.js"}      # js/app.js fetches these itself; only the Analyst view needs the first two at once
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
PAGES = {
    "grid/": ("grid.html.j2", "Grid & capacity: PJM peak hours and demand response in Ohio",
              "A tested way to see PJM's five peak hours coming, demand response by Ohio utility zone, and what cutting load is worth. Built from public EIA and PJM data."),
    "mining/": ("mining.html.j2", "Bitcoin mining and Ohio power",
                "Hashprice turned into a breakeven power price, and what a mining site could and could not mean for Ohio."),
}


def usd(v):
    return f"${round(v):,}"


def usdm(v):
    return f"${v / 1e6:.2f}M" if abs(v) >= 1e6 else usd(v)


def inline_css(up, *names):
    """The styles, written into the page: text shows with the first part of the HTML instead of after three more downloads.
    `up` is the way from the page to src/ ("" or "../"). The .css files stay the place to edit."""
    css = "".join((SITE / "css" / n).read_text(encoding="utf-8") for n in names)
    css = re.sub(r"\s*\n\s*", " ", re.sub(r"/\*.*?\*/", "", css, flags=re.S)).strip()
    assert "</" not in css
    return css.replace("url(../", f"url({up}")


def render_pages(env, prod, site_url):
    """The separate pages. Their numbers come from src/data/market.json (tools/market_build.py)."""
    env.filters.update(
        commas=lambda v: f"{v:,}", commas1=lambda v: f"{v:,.1f}".removesuffix(".0"), usd=usd, usdm=usdm,
        signed=lambda v: f"+{v:g}" if v > 0 else f"{v:g}".replace("-", "\u2212"),
        md=lambda s: f"{MONTHS[int(s[:2]) - 1]} {int(s[3:5])}",
        longdate=lambda s: f"{MONTHS[int(s[5:7]) - 1]} {int(s[8:10])}, {s[:4]}")
    market = json.loads((SITE / "data" / "market.json").read_text(encoding="utf-8"))
    css = inline_css("../", "fonts.css", "app.css", "evidence.css", "market.css")
    return {path: env.get_template(tpl).render(css=css, m=market, prod=prod, site_url=site_url, here=path.strip("/"), p={"path": path, "title": title, "desc": desc})
            for path, (tpl, title, desc) in PAGES.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prod", action="store_true", help="production build: indexable, canonical URL, sitemap")
    ap.add_argument("--site-url", default="", help="public URL of the deployed site, ending in /")
    args = ap.parse_args()
    content = json.loads((SITE / "data" / "content.json").read_text(encoding="utf-8"))
    manifest = json.loads((SITE / "data" / "geo" / "manifest.json").read_text(encoding="utf-8"))
    terms = content["terms"]

    def terms_filter(s):
        def rep(m):
            k, shown = m.group(1), m.group(2)
            t = terms.get(k)
            if not t:
                raise SystemExit(f"unknown glossary term [[{k}]]")
            label = shown or t.get("s") or t["t"]
            return (f'<button type="button" class="term" data-term="{k}" aria-expanded="false" '
                    f'aria-controls="term-pop">{html.escape(label)}</button>')
        out = TERM_RE.sub(rep, s or "")
        # "(PUCO)": keep the brackets on the term's line, or ")" can wrap alone onto the next line
        return re.sub(r'\((<button type="button" class="term"[^>]*>[^<]*</button>)\)', r'<span class="nw">(\1)</span>', out)

    def plain_filter(s):
        return TERM_RE.sub(lambda m: m.group(2) or (terms.get(m.group(1), {}).get("s") or terms.get(m.group(1), {}).get("t", "")), s or "")

    env = Environment(loader=FileSystemLoader(str(TOOLS / "templates")), autoescape=select_autoescape(["html"]),
                      trim_blocks=True, lstrip_blocks=True)
    env.filters["terms"] = terms_filter
    env.filters["plainterms"] = plain_filter
    story = content.get("story") or {}
    legacy = content.get("plain_legacy") or {}
    ev_dir = ROOT / "content" / "evidence"

    def evidence(name):
        f = ev_dir / f"{name}.html"
        return f.read_text(encoding="utf-8") if f.exists() else f"<!-- missing evidence/{name}.html -->"

    env.globals["evidence"] = evidence
    tpl = env.get_template("index.html.j2")
    desc = ("Where Ohio's data centers are going, where the power comes from, and what it means for southwest Ohio. "
            "A plain-language story and an interactive 3D map built from public EIA, HIFLD, Census, USGS and EPA data.")
    site_url = args.site_url.rstrip("/") + "/" if args.site_url else ""
    ld = {"@context": "https://schema.org", "@type": "Report", "name": "Ohio Data Center Buildout — Power, the Grid and Southwest Ohio",
          "description": desc, "author": {"@type": "Person", "name": "Jake Percy", "url": "https://jakepercy.com/"},
          "dateModified": content["meta"].get("data_as_of"), "inLanguage": "en-US", "isAccessibleForFree": True}
    if site_url:
        ld["url"] = site_url
    NL, BS = chr(10), chr(92)   # newline / backslash, spelled out to keep this file free of escape sequences
    # preload the whole module graph so the browser fetches it in parallel instead of one import level at a time
    first = ["vendor/site3d.min.js", "js/app.js"]
    mods = sorted(p.relative_to(SITE).as_posix() for d in ("js", "vendor") for p in (SITE / d).rglob("*.js") if p.name not in PAGE_JS | LATER_JS)
    preloads = first + [m for m in mods if m not in first]
    page = dict(css=inline_css("", "fonts.css", "app.css", "evidence.css"), preloads=preloads, prod=args.prod, site_url=site_url, desc=desc, ld_json=json.dumps(ld).replace("</", "<" + BS + "/"), c=content, story=story, chapters=story.get("chapters", []), meta=story.get("meta", {}),
                qa=legacy.get("qa", []), rate=legacy.get("rate", {}), follow=legacy.get("follow", {}),
                terms=dict(sorted(terms.items(), key=lambda kv: kv[1]["t"].lower())), manifest=manifest,
                projects=content["projects"], dates=content["dates"])
    out = tpl.render(llms=False, **page)
    pages = render_pages(env, args.prod, site_url)
    # llms.txt and every pointer to it (the <link> in <head>, the <noscript> line at the top of the story) exist ONLY in a
    # production build: the staging page is noindex and must never link a file that is not there. The file is built from
    # the page just rendered (its quotes are checked against it); a problem stops the build, per tools/llms.py.
    llms_text = None
    if args.prod and site_url:
        try:
            llms_text = llms.build(content, manifest, out, site_url)
        except llms.LlmsError as e:
            raise SystemExit(f"llms.txt: {e}")
        out = tpl.render(llms=True, **page)
    (SITE / "index.html").write_text(out, encoding="utf-8")
    for path, text in pages.items():
        (SITE / path).mkdir(exist_ok=True)
        (SITE / path / "index.html").write_text(text, encoding="utf-8")
    # 404 page, robots/sitemap/llms.txt (production), archived legacy page
    (SITE / "404.html").write_text(NOT_FOUND, encoding="utf-8")
    if args.prod and site_url:
        (SITE / "robots.txt").write_text(NL.join(["User-agent: *", "Allow: /", "Disallow: /legacy/", f"Sitemap: {site_url}sitemap.xml", ""]), encoding="utf-8")
        (SITE / "sitemap.xml").write_text(NL.join(['<?xml version="1.0" encoding="UTF-8"?>',
            f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>{site_url}</loc><lastmod>{content["meta"].get("data_as_of")}</lastmod></url>'
            + "".join(f"<url><loc>{site_url}{p}</loc></url>" for p in pages) + "</urlset>", ""]), encoding="utf-8")
        (SITE / "llms.txt").write_bytes(llms_text.encode("ascii"))     # bytes: LF endings, nothing re-encoded
    else:
        (SITE / "robots.txt").write_text(NL.join(["User-agent: *", "Disallow: /", ""]), encoding="utf-8")
        (SITE / "llms.txt").unlink(missing_ok=True)                     # never let a production llms.txt ride into a staging dist/
    legacy = ROOT / "index.html"
    if legacy.exists():
        (SITE / "legacy").mkdir(exist_ok=True)
        lg = legacy.read_text(encoding="utf-8")
        banner = ('<div style="position:sticky;top:0;z-index:999;background:#FFB640;color:#04070C;font:600 14px Arial,sans-serif;padding:8px 12px;text-align:center">'
                  'Archived version (v6). The current Ohio Data Center Buildout is at <a href="../" style="color:#04070C">the main page</a>.</div>')
        lg = lg.replace("<head>", '<head>' + NL + '<meta name="robots" content="noindex">', 1).replace("<body>", "<body>" + NL + banner, 1)
        (SITE / "legacy" / "index.html").write_text(lg, encoding="utf-8")
    print(f"src/index.html: {len(out)/1024:.0f} KB, {len(story.get('chapters', []))} chapters")


NOT_FOUND = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Page not found — Ohio Data Center Buildout</title>
<style>body{background:#04070C;color:#E7EDF3;font:16px/1.5 Arial,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
a{color:#3CE8D0}main{max-width:480px;padding:20px}</style></head><body><main><h1>Page not found</h1>
<p>That page isn't here. <a href="/">Go to the Ohio Data Center Buildout</a>.</p></main></body></html>
"""


if __name__ == "__main__":
    main()
