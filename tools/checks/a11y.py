"""Accessibility audit with axe-core (WCAG 2.1 A/AA rules) on the Plain story, the Analyst view and the separate pages.
Usage: python tools/checks/a11y.py [base_url]   (needs tools/serve.py running)
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8780/"
AXE = (ROOT / "tools" / "vendor" / "axe.min.js").read_text(encoding="utf-8")


def main():
    total = 0
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for view in ("plain", "analyst", "grid/", "mining/"):
            for vw, vh in ((1440, 900), (390, 844)):
                pg = br.new_page(viewport={"width": vw, "height": vh})
                pg.goto(BASE + view if view.endswith("/") else f"{BASE}?view={view}")
                pg.wait_for_function("(window.__atlas && window.__atlas.ready === true) || document.documentElement.dataset.ready === '1'", timeout=30000)
                pg.evaluate("document.body.classList.contains('page') && document.querySelectorAll('details').forEach(d => d.open = true)")
                pg.wait_for_timeout(1200)
                pg.add_script_tag(content=AXE)
                res = pg.evaluate("""async () => { const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
                  return r.violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, eg: v.nodes.slice(0, 2).map(n => n.target.join(' ')) })); }""")
                total += len(res)
                print(f"  {view:<8} {vw}x{vh}: {len(res)} violation types")
                for v in res:
                    print(f"     - [{v['impact']}] {v['id']} ×{v['n']}: {v['help']}  e.g. {v['eg']}")
                pg.close()
        br.close()
    sys.exit(1 if total else 0)


if __name__ == "__main__":
    main()
