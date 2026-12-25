"""Print check: renders both modes to PDF (as a reader's browser would print them) and reports page counts.
Plain should print the handout (<= 2 pages); Analyst prints the evidence library without the 3D stage.
Usage: python tools/checks/print_check.py [base_url] [out_dir]   (needs tools/serve.py running)
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8780/"
OUT = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "tools" / "out" / "print"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    fails = []
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for view in ("plain", "analyst"):
            pg = br.new_page(viewport={"width": 1280, "height": 900})
            pg.goto(f"{BASE}?view={view}")
            pg.wait_for_function("window.__atlas && window.__atlas.ready === true", timeout=30000)
            pg.emulate_media(media="print")
            vis = pg.evaluate("""() => { const v = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; };
              return { stage: v('#stage'), handout: v('#handout'), evidence: v('.evidence'), story: v('.story') }; }""")
            pdf = OUT / f"{view}.pdf"
            pg.pdf(path=str(pdf), format="Letter", print_background=False, margin={"top": "0.5in", "bottom": "0.5in", "left": "0.5in", "right": "0.5in"})
            pages = pdf.read_bytes().count(b"/Type /Page") - pdf.read_bytes().count(b"/Type /Pages")
            print(f"  {view:<8} {pages:>3} pages  visible in print: {', '.join(k for k, on in vis.items() if on) or 'nothing'}  -> {pdf.relative_to(ROOT)}")
            if vis["stage"]:
                fails.append(f"{view}: the 3D stage prints")
            if view == "plain" and (pages > 2 or not vis["handout"]):
                fails.append(f"plain: handout should print on <= 2 pages (got {pages}, handout visible={vis['handout']})")
            if view == "analyst" and not vis["evidence"]:
                fails.append("analyst: evidence library does not print")
            pg.close()
        br.close()
    if fails:
        print("PRINT PROBLEMS:\n  " + "\n  ".join(fails)); sys.exit(1)
    print("OK")


if __name__ == "__main__":
    main()
