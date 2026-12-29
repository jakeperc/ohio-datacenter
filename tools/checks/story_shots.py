"""Screenshot every Plain-story chapter at desktop and phone sizes (installed Edge via Playwright).
Fails on console errors, a blank canvas, or a chapter that does not become active.

Usage: python tools/checks/story_shots.py [base_url] [--only id,id] [--sizes desktop,phone]
"""
import json
import pathlib
import sys

import yaml
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASE = next((a for a in sys.argv[1:] if a.startswith("http")), "http://127.0.0.1:8780/")
ONLY = next((a.split("=", 1)[1].split(",") for a in sys.argv[1:] if a.startswith("--only=")), None)
SIZES = {"desktop": (1440, 900), "tablet": (768, 1024), "phone": (390, 844)}
WANT = next((a.split("=", 1)[1].split(",") for a in sys.argv[1:] if a.startswith("--sizes=")), ["desktop", "phone"])
OUT = ROOT / "tools" / "out" / "story"


def main():
    story = yaml.safe_load((ROOT / "content" / "story.yaml").read_text(encoding="utf-8"))
    ids = [c["id"] for c in story["chapters"] if not ONLY or c["id"] in ONLY]
    named = {c["id"]: c.get("scene", {}).get("labels") for c in story["chapters"]}      # chapters that name places
    OUT.mkdir(parents=True, exist_ok=True)
    fails = []
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for size in WANT:
            w, h = SIZES[size]
            for cid in ids:
                page = br.new_page(viewport={"width": w, "height": h})
                errs = []
                page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda e: errs.append(str(e)))
                page.goto(f"{BASE}?view=plain#ch={cid}")
                try:
                    page.wait_for_function("window.__atlas && window.__atlas.ready === true", timeout=30000)
                except Exception as e:  # noqa: BLE001
                    fails.append(f"{size}/{cid}: not ready {e}")
                page.wait_for_timeout(2400)
                st = page.evaluate("""() => { const A = window.__atlas; const st = A.stage; const gl = st.renderer.getContext();
                  st.renderer.render(st.scene, st.camera);
                  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, buf = new Uint8Array(w * h * 4);
                  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); let n = 0;
                  for (let i = 0; i < buf.length; i += 16) if (buf[i] + buf[i + 1] + buf[i + 2] > 60) n++;
                  return { cur: A.story.current, lit: Math.round(1000 * n / (buf.length / 16)) / 10, calls: st.renderer.info.render.calls,
                           labels: [...document.querySelectorAll('.lbl')].filter(e => e.style.display === 'block').length }; }""")
                page.add_style_tag(content=".free-fab{display:none!important}")   # live-only button: keep it out of the lite-mode posters
                page.screenshot(path=str(OUT / f"{size}-{cid}.png"))
                if errs:
                    fails.append(f"{size}/{cid}: console {errs[:2]}")
                if st["cur"] != cid:
                    fails.append(f"{size}/{cid}: active chapter is {st['cur']}")
                if st["lit"] < 0.3:
                    fails.append(f"{size}/{cid}: canvas looks blank {st}")
                if named.get(cid) and not st["labels"]:
                    fails.append(f"{size}/{cid}: no names on the map")
                print(f"  {size:<7} {cid:<9} {json.dumps(st)}")
                page.close()
        if "phone" in WANT and not ONLY:       # the Analyst map as a phone first shows it, without buttons or labels: its still picture
            page = br.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=1.5)
            page.goto(f"{BASE}?view=analyst")
            page.wait_for_function("window.__atlas && window.__atlas.ready === true", timeout=30000)
            page.add_style_tag(content=".stage>*:not(canvas),.sheet-btn,.inspector{display:none!important}")
            page.wait_for_timeout(500)
            page.locator("#stage canvas").screenshot(path=str(OUT / "phone-analyst.png"))
            page.close()
        br.close()
    if fails:
        print("FAIL:\n  " + "\n  ".join(fails)); sys.exit(1)
    print("OK — story screenshots in", OUT)


if __name__ == "__main__":
    main()
