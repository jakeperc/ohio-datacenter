"""Visual smoke test: load site views in the installed Edge (Playwright channel 'msedge'),
wait for the atlas to report ready, fail on console errors or a blank canvas, save PNGs.

Usage: python tools/checks/shots.py [base_url] [out_dir]
Requires tools/serve.py running (default base http://127.0.0.1:8780/).
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8780/"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else pathlib.Path(__file__).resolve().parents[1] / "out" / "shots")
VIEWS = [
    ("map-desktop", "?view=analyst&layers=supply", (1440, 900)),
    ("sw-desktop", "?view=analyst&sel=mila&layers=supply,transmission", (1440, 900)),
    ("lineup-desktop", "?view=analyst&arr=lineup", (1440, 900)),
    ("map-phone", "?view=analyst", (390, 844)),
    ("map-tablet", "?view=analyst", (768, 1024)),
]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for name, q, (w, h) in VIEWS:
            page = browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(BASE + q)
            try:
                page.wait_for_function("window.__atlas && window.__atlas.ready === true", timeout=30000)
            except Exception as e:  # noqa: BLE001
                failures.append(f"{name}: not ready ({e})")
            page.wait_for_timeout(2600)
            stats = page.evaluate("""() => { const st = window.__atlas && window.__atlas.stage; if (!st) return null;
                const gl = st.renderer.getContext(); const px = new Uint8Array(4);
                st.renderer.render(st.scene, st.camera);
                const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight; const buf = new Uint8Array(w * h * 4);
                gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); let n = 0;
                for (let i = 0; i < buf.length; i += 16) if (buf[i] + buf[i + 1] + buf[i + 2] > 60) n++;
                const lit = Math.round(1000 * n / (buf.length / 16)) / 10;   // % of sampled pixels that are not background
                return { calls: st.renderer.info.render.calls, tris: st.renderer.info.render.triangles, lit }; }""")
            page.screenshot(path=str(OUT / f"{name}.png"))
            if errors:
                failures.append(f"{name}: console errors {errors[:3]}")
            if not stats or stats["lit"] < 0.3:
                failures.append(f"{name}: canvas looks blank {stats}")
            print(f"  {name:<16} {w}x{h}  {stats}")
            page.close()
        browser.close()
    if failures:
        print("FAIL:\n  " + "\n  ".join(failures))
        sys.exit(1)
    print("OK — screenshots in", OUT)


if __name__ == "__main__":
    main()
