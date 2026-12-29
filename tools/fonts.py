"""Make the small `-core` font files the pages load first, from the `-latin` files next to them in src/fonts/.

A core file has plain letters, digits and the punctuation this site uses, with the same outlines, hinting and kerning.
Any other character (an accented name, say) still comes from the full `-latin` file, which the browser then fetches by
itself: see unicode-range in src/css/fonts.css. Run this only if a font file changes, or to add a character to EXTRA.

Barlow and Barlow Condensed only. IBM Plex Mono has a Reserved Font Name, so it is shipped as it came.
Needs fontTools and brotli for this step alone (the site build and the deploy do not): pip install "fonttools[woff]"
"""
import pathlib

from fontTools import subset
from fontTools.ttLib import TTFont

FONTS = pathlib.Path(__file__).resolve().parent.parent / "src" / "fonts"
EXTRA = [0xA0, 0xA2, 0xA7, 0xB0, 0xB2, 0xB7, 0xD7, 0xF7, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026, 0x203A, 0x2212]
CORE = [*range(0x20, 0x7F), *EXTRA]      # keep in step with the core unicode-range in src/css/fonts.css


def main():
    for f in sorted(FONTS.glob("Barlow*-latin.woff2")):
        font = TTFont(f)
        o = subset.Options()
        o.flavor, o.hinting, o.notdef_outline = "woff2", True, True
        o.layout_features = ["ccmp", "liga", "locl", "kern", "mark", "mkmk", "tnum", "pnum"]
        s = subset.Subsetter(o)
        s.populate(unicodes=CORE)
        s.subset(font)
        out = f.with_name(f.name.replace("-latin", "-core"))
        subset.save_font(font, str(out), o)
        print(f"{out.name}: {f.stat().st_size/1024:.1f} KB -> {out.stat().st_size/1024:.1f} KB")


if __name__ == "__main__":
    main()
