"""Performance check against the plan's budgets.

Measures (installed Edge, Playwright + Chrome DevTools Protocol):
  * LCP, first 3D picture and "every layer in" on a throttled phone profile (4x CPU slowdown, ~4G network)
  * gzipped bytes of JS / CSS / fonts / data requested before that first picture (styles are inside the HTML)
  * draw calls + triangles, and frames rendered while idle (should be 0)

Usage: python tools/checks/perf.py [base_url]   (needs tools/serve.py running)
"""
import gzip
import pathlib
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
SITE = ROOT / "dist"   # measure exactly what gets uploaded
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8780/"
BUDGET = {"js_gz_kb": 200, "font_kb": 95, "data_first_kb": 85, "lcp_ms": 2000, "shown_ms": 3600, "cls": 0.05, "calls": 60}


def gz_size(url):
    p = SITE / urlparse(url).path.lstrip("/")
    if p.is_dir() or not p.exists():
        p = SITE / "index.html"
    b = p.read_bytes()
    if p.suffix in (".woff2", ".webp", ".png"):
        return len(b)
    return len(gzip.compress(b, 6))


def main():
    fails = []
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = br.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        cdp = ctx.new_cdp_session(page)
        cdp.send("Network.enable")
        cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 150, "downloadThroughput": 1.6 * 1024 * 1024 / 8, "uploadThroughput": 750 * 1024 / 8})
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        page.add_init_script("""window.__lcp = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
          window.__cls = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });""")
        page.goto(BASE + "?view=plain")
        page.wait_for_function("window.__atlas && window.__atlas.ready === true", timeout=90000)
        page.wait_for_timeout(1500)
        m = page.evaluate("""() => { const st = window.__atlas.stage, nav = performance.getEntriesByType('navigation')[0];
          st.renderer.render(st.scene, st.camera);
          const shown = window.__atlas.shown;
          return { lcp: Math.round(window.__lcp), shown: Math.round(shown), names: [...document.querySelectorAll('.lbl')].filter(e => e.style.display === 'block').length, cls: Math.round(window.__cls * 1000) / 1000, ready: Math.round(performance.now()), dcl: Math.round(nav.domContentLoadedEventEnd),
                   calls: st.renderer.info.render.calls, tris: st.renderer.info.render.triangles,
                   res: performance.getEntriesByType('resource').filter(r => r.startTime < shown && r.responseEnd <= shown + 50).map(r => r.name) }; }""")
        f0 = page.evaluate("window.__atlas.stage.frames")
        page.wait_for_timeout(2000)
        idle = page.evaluate("window.__atlas.stage.frames") - f0
        by = {"html": 0, "js": 0, "css": 0, "font": 0, "data": 0, "img": 0}
        for u in m["res"] + [BASE]:
            path = urlparse(u).path
            kind = "js" if path.endswith(".js") else "css" if path.endswith(".css") else "font" if path.endswith(".woff2") else \
                "data" if (path.endswith(".json") or path.endswith(".lyr") or "/data/" in path) else "img" if path.endswith((".webp", ".png")) else "html"
            if urlparse(u).netloc != urlparse(BASE).netloc:
                continue
            by[kind] += gz_size(u)
        kb = {k: round(v / 1024) for k, v in by.items()}
        print(f"  phone (4x CPU, ~4G): LCP {m['lcp']} ms · CLS {m['cls']} · DOMContentLoaded {m['dcl']} ms · 3D map up {m['shown']} ms · every layer in {m['ready']} ms")
        print(f"  gzipped KB — html {kb['html']} · js {kb['js']} · css {kb['css']} · fonts {kb['font']} · data {kb['data']} · images {kb['img']}")
        print(f"  draw calls {m['calls']} · triangles {m['tris']} · frames rendered while idle (2 s): {idle}")
        # The KB figures are rounded, which hides how close JS is to failing. Show exact bytes left.
        js_fail = int((BUDGET["js_gz_kb"] + 0.5) * 1024)
        while round(js_fail / 1024) <= BUDGET["js_gz_kb"]:
            js_fail += 1
        print(f"  JS exact: {by['js']:,} bytes gz · headroom before the {BUDGET['js_gz_kb']} KB budget fails: {js_fail - 1 - by['js']:,} bytes")
        if m["lcp"] > BUDGET["lcp_ms"]: fails.append(f"LCP {m['lcp']} ms > {BUDGET['lcp_ms']}")
        if m["shown"] > BUDGET["shown_ms"]: fails.append(f"3D map up {m['shown']} ms > {BUDGET['shown_ms']}")
        if not m["names"]: fails.append("no names left on the map once every layer is in")
        if m["cls"] >= BUDGET["cls"]: fails.append(f"CLS {m['cls']} >= {BUDGET['cls']}")
        if kb["js"] > BUDGET["js_gz_kb"]: fails.append(f"JS {kb['js']} KB gz > {BUDGET['js_gz_kb']}")
        if kb["font"] > BUDGET["font_kb"]: fails.append(f"fonts {kb['font']} KB > {BUDGET['font_kb']}")
        if kb["data"] > BUDGET["data_first_kb"]: fails.append(f"data {kb['data']} KB gz > {BUDGET['data_first_kb']}")
        if m["calls"] > BUDGET["calls"]: fails.append(f"draw calls {m['calls']} > {BUDGET['calls']}")
        if idle > 0: fails.append(f"{idle} frames rendered while idle")
        br.close()
    if fails:
        print("OVER BUDGET:\n  " + "\n  ".join(fails)); sys.exit(1)
    print("OK — within budgets")


if __name__ == "__main__":
    main()
