"""Compare analyst text of the legacy page (index.html) with the new site's evidence library,
section by section. Reports similarity so nothing is silently lost in the port.
Usage: python tools/checks/legacy_parity.py   (needs tools/serve.py running)"""
import difflib, pathlib, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parents[2]
IDS = ["scenario", "layers", "zones", "institutions", "rate", "mining", "signals", "verify"]
JS = r"""(ids) => { const o = {}; document.querySelectorAll('details').forEach(d => d.open = true);
  document.querySelectorAll('.pane').forEach(p => p.style.display = 'block');
  for (const id of ids) { const e = document.getElementById(id); o[id] = e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; } return o; }"""
with sync_playwright() as pw:
    br = pw.chromium.launch(channel="msedge", headless=True)
    a = br.new_page(viewport={"width": 1440, "height": 900}); a.goto((ROOT / "index.html").as_uri() + "?view=analyst"); a.wait_for_timeout(3000)
    b = br.new_page(viewport={"width": 1440, "height": 900}); b.goto("http://127.0.0.1:8780/?view=analyst"); b.wait_for_function("window.__atlas && window.__atlas.ready===true", timeout=30000); b.wait_for_timeout(800)
    A, B = a.evaluate(JS, IDS), b.evaluate(JS, IDS)
    b.goto("http://127.0.0.1:8780/mining/"); b.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=30000)   # mining has its own page
    B.update(b.evaluate(JS, ["mining"]))
    bad = 0
    for i in IDS:
        r = difflib.SequenceMatcher(None, A[i], B[i], autojunk=False).ratio()
        wa, wb = len(A[i].split()), len(B[i].split())
        flag = "" if r > 0.9 else "  <-- review"
        bad += r <= 0.9
        print(f"  {i:<13} similarity {r:.3f}  words legacy {wa:>5}  new {wb:>5}{flag}")
    br.close()
sys.exit(1 if bad else 0)
