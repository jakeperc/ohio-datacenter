"""Validate content/*.yaml and compile it to src/data/content.json.

Fails loudly (non-zero exit, list of problems) on a bad edit, so a typo in the
YAML can never silently blank the page. Projects get projected map coordinates
(same LAEA km plane as the geodata) and a point-in-county check.

Usage: python tools/build_content.py
"""
import datetime as dt
import json
import pathlib
import sys

import yaml
from pyproj import Transformer
from shapely.geometry import Point, shape

TOOLS = pathlib.Path(__file__).resolve().parent
ROOT = TOOLS.parent
CONTENT = ROOT / "content"
SITE_DATA = ROOT / "src" / "data"
PROJ_STR = "+proj=laea +lat_0=40.2 +lon_0=-82.8 +x_0=0 +y_0=0 +ellps=WGS84 +units=km +no_defs"
T = Transformer.from_crs("EPSG:4326", PROJ_STR, always_xy=True)

KINDS = {"data_center", "onsite_power", "site", "node", "zone"}
STATUS = {"op", "uc", "ap", "pr", "pa"}
BASIS = {"disclosed", "reported", "requested", "planned", "floor", "filing", "none"}
PRECISION = {"exact", "approximate", "cluster", "county", "none"}


def y(name):
    p = CONTENT / name
    return yaml.safe_load(p.read_text(encoding="utf-8")) if p.exists() else {}


def validate_projects(projects, errors):
    seen = set()
    counties = {}
    cpath = TOOLS / "out" / "counties.km.geojson"
    if cpath.exists():
        for f in json.loads(cpath.read_text(encoding="utf-8"))["features"]:
            counties[f["properties"]["geoid"]] = shape(f["geometry"])
    for p in projects:
        pid = p.get("id")
        where = f"projects[{pid}]"
        if not pid or pid in seen:
            errors.append(f"{where}: missing or duplicate id")
        seen.add(pid)
        for k in ("name", "kind", "status", "location", "mw"):
            if k not in p:
                errors.append(f"{where}: missing '{k}'")
        if p.get("kind") not in KINDS:
            errors.append(f"{where}: kind '{p.get('kind')}' not in {sorted(KINDS)}")
        if p.get("status") not in STATUS:
            errors.append(f"{where}: status '{p.get('status')}' not in {sorted(STATUS)}")
        mw = p.get("mw") or {}
        if mw.get("basis") not in BASIS:
            errors.append(f"{where}: mw.basis '{mw.get('basis')}' not in {sorted(BASIS)}")
        if (mw.get("value") is None) != (mw.get("basis") == "none"):
            errors.append(f"{where}: mw.value and mw.basis disagree (value={mw.get('value')}, basis={mw.get('basis')})")
        if not p.get("legacy") and mw.get("value") is not None and not p.get("sources"):
            errors.append(f"{where}: an MW value needs at least one source (or legacy: true)")
        loc = p.get("location") or {}
        prec = loc.get("precision")
        if prec not in PRECISION:
            errors.append(f"{where}: location.precision '{prec}' invalid")
        if prec in ("exact", "approximate", "cluster"):
            if "lat" not in loc or "lon" not in loc:
                errors.append(f"{where}: precision '{prec}' needs lat/lon")
                continue
            x, yy = T.transform(loc["lon"], loc["lat"])
            p["x"], p["y"] = round(x, 3), round(yy, 3)
            c = counties.get(p.get("county_fips"))
            if c is not None:
                tol = {"exact": 0.5, "approximate": 5, "cluster": 5}[prec]
                if not c.buffer(tol).contains(Point(x, yy)):
                    errors.append(f"{where}: point is not inside county {p.get('county_fips')} (±{tol} km)")
        elif prec == "county":
            c = counties.get(p.get("county_fips"))
            if c is None:
                errors.append(f"{where}: county precision needs a known county_fips")
            else:
                rp = c.representative_point()
                p["x"], p["y"] = round(rp.x, 3), round(rp.y, 3)


def main():
    errors = []
    projects = (y("projects.yaml") or {}).get("projects", [])
    validate_projects(projects, errors)
    terms = (y("terms.yaml") or {}).get("terms", {})
    for k, t in terms.items():
        if not t.get("t") or not t.get("d"):
            errors.append(f"terms[{k}]: needs t and d")
    dates = (y("dates.yaml") or {}).get("dates", [])
    for d in dates:
        if not isinstance(d.get("d"), str) or len(d["d"]) != 10:
            errors.append(f"dates[{d.get('show')}]: d must be YYYY-MM-DD")
    if errors:
        print("CONTENT ERRORS:")
        for e in errors:
            print("  -", e)
        sys.exit(1)
    out = {
        "built": dt.date.today().isoformat(),
        "meta": y("meta.yaml"),
        "regions": y("regions.yaml"),
        "projects": projects,
        "terms": terms,
        # "rechecked" is a build-time note for tools/checks/freshness.py, not page data
        "dates": sorted(({k: v for k, v in d.items() if k != "rechecked"} for d in dates), key=lambda d: d.get("s") or d["d"]),
        "scenarios": y("scenarios.yaml"),
        "judgment": (y("judgment.yaml") or {}).get("judgment"),
        "triggers": y("triggers.yaml"),
        "rates": (y("rates.yaml") or {}).get("rates_cents_per_kwh"),
        "cited": (y("cited.yaml") or {}).get("cited"),
        "plain_legacy": (y("plain_legacy.yaml") or {}).get("explain"),
        "story": y("story.yaml") or None,
        "charts": (y("charts.yaml") or {}).get("charts"),
    }
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    (SITE_DATA / "content.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    mapped = sum(1 for p in projects if "x" in p)
    print(f"content.json: {len(projects)} projects ({mapped} mapped), {len(terms)} terms, {len(dates)} dates")


if __name__ == "__main__":
    main()
