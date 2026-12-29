"""Turn the story screenshots (tools/out/story, from checks/story_shots.py) into lite-mode posters:
the stage area of each chapter, cropped and saved as WebP in src/img/posters/.
Also writes src/img/og.png (social preview) from the ceiling chapter, and analyst-m.webp, which a phone shows while the
Analyst map loads.

Usage: python tools/checks/story_shots.py && python tools/posters.py
"""
import pathlib
import sys

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "out" / "story"
OUT = ROOT / "src" / "img" / "posters"
TOPBAR = 52


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    n = 0
    for f in sorted(SRC.glob("desktop-*.png")):
        cid = f.stem.split("-", 1)[1]
        im = Image.open(f).convert("RGB")
        w, h = im.size
        crop = im.crop((441, TOPBAR, w, h)).resize((960, round((h - TOPBAR) * 960 / (w - 441))))
        crop.save(OUT / f"{cid}-d.webp", "WEBP", quality=68, method=6)
        n += 1
        if cid == "ceiling":
            og = im.crop((441, TOPBAR, w, h)).resize((1200, 630))
            og.save(ROOT / "src" / "img" / "og.png", "PNG", optimize=True)
    for f in sorted(SRC.glob("phone-*.png")):
        cid = f.stem.split("-", 1)[1]
        if cid == "analyst":                   # the map only, centred as the page centres it (css/app.css, .stage-msg)
            im = Image.open(f).convert("RGB")
            w, h = im.size
            half = round(w * 0.44)
            im.crop((0, h // 2 - half, w, h // 2 + half)).save(OUT / "analyst-m.webp", "WEBP", quality=24, method=6)
            continue
        im = Image.open(f).convert("RGB")
        w, h = im.size
        stage_h = max(round(h * 0.52), 280)
        im.crop((0, TOPBAR, w, TOPBAR + stage_h)).save(OUT / f"{cid}-m.webp", "WEBP", quality=68, method=6)
        n += 1
    sys.path.insert(0, str(ROOT / "tools" / "checks"))
    from freshness import stills_key
    (ROOT / "tools" / "stills.sum").write_text(stills_key() + "\n", encoding="utf-8", newline="\n")      # freshness.py compares it
    size = sum(p.stat().st_size for p in OUT.glob("*.webp"))
    print(f"{n} posters, {size/1024:.0f} KB total (loaded only in lite mode)")


if __name__ == "__main__":
    main()
    import dist
    dist.sync()   # keep dist/ (the folder pasted into the web host) in step with src/
