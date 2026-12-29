"""Process cached raw geodata (tools/raw) into compact map layers for the site.

Steps per layer: clip to the bbox -> filter/merge -> project to a local
Lambert azimuthal equal-area plane (1 unit = 1 km, centred on Ohio) ->
simplify -> triangulate polygons -> quantise to Int16 (10 m) -> write a
binary .lyr file to src/data/geo/. Processed GeoJSON (in km) is also written
to tools/out/ for QA and for the SVG fallback map. A manifest.json records
source, retrieval date, licence, processing and caveats for every layer.

Usage: python tools/geo.py
"""
import datetime as dt
import gzip
import hashlib
import json
import math
import pathlib
import struct

import mapbox_earcut as earcut
import numpy as np
import openpyxl
import tifffile
import yaml
from PIL import Image
from pyproj import Transformer
from shapely import simplify as _simplify
from shapely.geometry import (LineString, MultiLineString, MultiPolygon, Point, Polygon, box, mapping, shape)
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, transform, unary_union

TOOLS = pathlib.Path(__file__).resolve().parent
ROOT = TOOLS.parent
RAW = TOOLS / "raw"
OUT = TOOLS / "out"
SITE_GEO = ROOT / "src" / "data" / "geo"
SRC = yaml.safe_load((TOOLS / "sources.yaml").read_text(encoding="utf-8"))
REGIONS = yaml.safe_load((ROOT / "content" / "regions.yaml").read_text(encoding="utf-8"))
BBOX = SRC["bbox"]
CLIP = box(*BBOX)
PROJ_STR = "+proj=laea +lat_0=40.2 +lon_0=-82.8 +x_0=0 +y_0=0 +ellps=WGS84 +units=km +no_defs"
_T = Transformer.from_crs("EPSG:4326", PROJ_STR, always_xy=True)
Q = 0.01  # quantum in km (10 m)
LAYERS = {}  # id -> manifest processing info


def proj(g):
    return transform(lambda x, y, z=None: _T.transform(x, y), g)


def pxy(lon, lat):
    x, y = _T.transform(lon, lat)
    return round(x, 3), round(y, 3)


def load(name):
    return json.loads((RAW / f"{name}.geojson").read_text(encoding="utf-8"))["features"]


def meta(name):
    p = RAW / f"{name}.meta.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def lines_of(g):
    if g.is_empty:
        return []
    if isinstance(g, LineString):
        return [g]
    if isinstance(g, MultiLineString):
        return list(g.geoms)
    if hasattr(g, "geoms"):
        out = []
        for h in g.geoms:
            out += lines_of(h)
        return out
    if isinstance(g, (Polygon, MultiPolygon)):
        return lines_of(g.boundary)
    return []


def polys_of(g):
    if g.is_empty:
        return []
    if isinstance(g, Polygon):
        return [g]
    if hasattr(g, "geoms"):
        out = []
        for h in g.geoms:
            out += polys_of(h)
        return out
    return []


# ---------------------------------------------------------------- encoder
def encode(name, arr):
    """(bytes, meta) for one array, in whichever lossless form gzips smallest. src/js/stage/lyr.js undoes it exactly.
      delta: each value is stored as the step from the one `delta` places before (integer wrap-around is exact)
      split: the low and the high bytes are stored apart, for each of `split` interleaved components (x and y)"""
    arr = np.ascontiguousarray(arr)
    whole = arr.dtype.kind in "iu" and arr.size > 4
    parts = 2 if name.endswith("_pos") else 1
    best = None
    for delta in ((0, 2) if name.endswith("_pos") else (0, 1)) if whole else (0,):
        v = arr
        if delta:
            d = arr.astype(np.int64)
            d[delta:] -= arr.astype(np.int64)[:-delta]
            v = d.astype(arr.dtype)
        for split in (0, parts) if whole else (0,):
            data = v.tobytes()
            if split:
                data = np.frombuffer(data, np.uint8).reshape(-1, split, arr.itemsize).transpose(1, 2, 0).tobytes()
            size = len(gzip.compress(data, 6))
            if best is None or size < best[0]:
                best = (size, data, {"dtype": arr.dtype.name, "count": int(arr.size), **({"delta": delta} if delta else {}), **({"split": split} if split else {})})
    return best[1], best[2]


class Lyr:
    """Binary layer: 'LYR2' | u32 header length | header JSON | 8-byte aligned typed arrays."""

    def __init__(self, lid, kind):
        self.header = {"id": lid, "kind": kind, "quantum_km": Q, "arrays": {}, "features": []}
        self.blobs = []

    def add(self, name, arr):
        data, meta = encode(name, arr)
        self.header["arrays"][name] = meta
        self.blobs.append((name, data))

    def lines(self, polylines, prefix="l"):
        """polylines: list of (np.array Nx2 km, feature index)."""
        pos, starts, feat = [], [0], []
        for coords, fi in polylines:
            if len(coords) < 2:
                continue
            q = np.round(np.asarray(coords) / Q).astype(np.int32)
            # drop consecutive duplicates after quantisation
            keep = np.ones(len(q), bool)
            keep[1:] = np.any(q[1:] != q[:-1], axis=1)
            q = q[keep]
            if len(q) < 2:
                continue
            pos.append(q)
            starts.append(starts[-1] + len(q))
            feat.append(fi)
        allq = np.concatenate(pos) if pos else np.zeros((0, 2), np.int32)
        assert np.abs(allq).max(initial=0) < 32767, "coordinate overflow"
        self.add(prefix + "_pos", allq.astype(np.int16).ravel())
        self.add(prefix + "_start", np.array(starts, np.uint32))
        self.add(prefix + "_feat", np.array(feat, np.uint16))
        return len(feat), int(allq.shape[0])

    def polys(self, polygons, prefix="p"):
        """polygons: list of (shapely Polygon in km, feature index). Triangulated here."""
        pos, idx, vfeat, base = [], [], [], 0
        for poly, fi in polygons:
            poly = orient(poly, 1.0)
            rings = [np.asarray(poly.exterior.coords)[:-1]] + [np.asarray(r.coords)[:-1] for r in poly.interiors]
            rings = [r for r in rings if len(r) >= 3]
            if not rings:
                continue
            verts = np.concatenate(rings)
            ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
            tri = earcut.triangulate_float64(verts.astype(np.float64), ends)
            if len(tri) == 0:
                continue
            pos.append(np.round(verts / Q).astype(np.int32))
            idx.append(tri.astype(np.uint32) + base)
            vfeat.append(np.full(len(verts), fi, np.uint16))
            base += len(verts)
        allq = np.concatenate(pos) if pos else np.zeros((0, 2), np.int32)
        assert np.abs(allq).max(initial=0) < 32767, "coordinate overflow"
        self.add(prefix + "_pos", allq.astype(np.int16).ravel())
        allidx = np.concatenate(idx) if idx else np.zeros(0, np.uint32)
        self.add(prefix + "_idx", allidx.astype(np.uint16 if base < 65535 else np.uint32))
        self.add(prefix + "_vfeat", np.concatenate(vfeat) if vfeat else np.zeros(0, np.uint16))
        return int(len(allidx) // 3), int(base)

    def write(self, path):
        body = b""
        offsets = {}
        for name, b in self.blobs:
            pad = (-len(body)) % 8
            body += b"\0" * pad
            offsets[name] = len(body)
            body += b
        for name, off in offsets.items():
            self.header["arrays"][name]["offset"] = off
        hj = json.dumps(self.header, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        hj += b" " * ((-(len(hj) + 8)) % 8)
        data = b"LYR2" + struct.pack("<I", len(hj)) + hj + body
        path.write_bytes(data)
        return len(data)


def save_geojson(name, feats):
    OUT.mkdir(exist_ok=True)
    fc = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": p, "geometry": mapping(g)} for g, p in feats]}
    (OUT / f"{name}.km.geojson").write_text(json.dumps(fc, separators=(",", ":")), encoding="utf-8")


def record(lid, sources, processing, lyr_path, counts, extra_caveats=()):
    b = lyr_path.read_bytes()
    srcs = []
    cav = list(extra_caveats)
    for sid in sources:
        s = next(x for x in SRC["sources"] if x["id"] == sid)
        m = meta(sid)
        srcs.append({"id": sid, "title": s["title"], "publisher": s["publisher"], "license": s["license"],
                     "data_period": s.get("data_period"), "endpoint": m.get("url", s["url"]),
                     "retrieved": m.get("retrieved"), "raw_sha256": m.get("sha256")})
        cav += s.get("caveats", [])
    LAYERS[lid] = {"file": lyr_path.name, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest(),
                   "processing": processing, "counts": counts, "sources": srcs, "caveats": cav}
    print(f"  {lid:<12} {len(b)/1024:7.1f} KB  {counts}")


# ---------------------------------------------------------------- layers
def build_states():
    feats = load("states")
    L = Lyr("states", "polys+lines")
    polys, borders, table = [], [], []
    geoms = []
    for f in feats:
        g = shape(f["geometry"]).intersection(CLIP)
        if g.is_empty:
            continue
        p = f["properties"]
        fi = len(table)
        table.append({"state": p["STATE"], "name": p["NAME"], "abbr": p.get("STUSAB")})
        gp = _simplify(proj(g), 0.25, preserve_topology=True)
        geoms.append((gp, table[-1]))
        for poly in polys_of(gp):
            polys.append((poly, fi))
    # shared state borders once: union of boundaries, clipped, merged
    bnd = unary_union([shape(f["geometry"]).boundary for f in feats]).intersection(CLIP.buffer(-1e-6))
    bnd = linemerge(lines_of(bnd)) if not bnd.is_empty else bnd
    bl = [(np.asarray(ls.coords), 0) for ls in lines_of(_simplify(proj(bnd), 0.25))]
    L.header["features"] = table
    tri = L.polys(polys)
    n = L.lines(bl)
    save_geojson("states", geoms)
    path = SITE_GEO / "states.lyr"
    L.write(path)
    record("states", ["states"], "clip to bbox; LAEA km; simplify 0.25 km; earcut", path,
           {"states": len(table), "triangles": tri[0], "border_lines": n[0]})


def build_counties():
    feats = load("counties")
    sw = set(REGIONS["sw_ohio"]["county_fips"])
    nky = set(REGIONS["n_kentucky"]["county_fips"])
    L = Lyr("counties", "polys+lines")
    table, polys, geoms = [], [], []
    for f in feats:
        g = shape(f["geometry"])
        if not g.intersects(CLIP):
            continue
        g = g.intersection(CLIP)
        p = f["properties"]
        fi = len(table)
        rp = g.representative_point()
        table.append({"geoid": p["GEOID"], "name": p["NAME"], "state": p["STATE"],
                      "region": "sw" if p["GEOID"] in sw else ("nky" if p["GEOID"] in nky else ""),
                      "label": list(pxy(rp.x, rp.y))})
        gp = _simplify(proj(g), 0.3, preserve_topology=True)
        geoms.append((gp, table[-1]))
        for poly in polys_of(gp):
            polys.append((poly, fi))
    bnd = unary_union([shape(f["geometry"]).boundary for f in feats]).intersection(CLIP)
    bl = [(np.asarray(ls.coords), 0) for ls in lines_of(_simplify(proj(linemerge(lines_of(bnd))), 0.3))]
    L.header["features"] = table
    tri = L.polys(polys)
    n = L.lines(bl)
    save_geojson("counties", geoms)
    path = SITE_GEO / "counties.lyr"
    L.write(path)
    record("counties", ["counties"], "clip; shared borders drawn once; LAEA km; simplify 0.3 km; earcut", path,
           {"counties": len(table), "triangles": tri[0], "border_lines": n[0]})


def build_lines(lid, sources, key_fn, props_fn, tol, filt=None, merge=True, caveats=()):
    groups, table, index = {}, [], {}
    for sid in sources:
        for f in load(sid):
            if f.get("geometry") is None:
                continue
            p = f["properties"]
            if filt and not filt(p):
                continue
            g = shape(f["geometry"]).intersection(CLIP)
            if g.is_empty:
                continue
            k = key_fn(p)
            if k not in index:
                index[k] = len(table)
                table.append(props_fn(p))
                groups[k] = []
            groups[k] += lines_of(g)
    L = Lyr(lid, "lines")
    pl, geoms = [], []
    for k, ls in groups.items():
        g = linemerge(ls) if merge else MultiLineString(ls)
        g = _simplify(proj(g), tol)
        geoms.append((g, table[index[k]]))
        for part in lines_of(g):
            pl.append((np.asarray(part.coords), index[k]))
    L.header["features"] = table
    n = L.lines(pl)
    save_geojson(lid, geoms)
    path = SITE_GEO / f"{lid}.lyr"
    L.write(path)
    record(lid, sources, f"clip; merge by feature key; LAEA km; simplify {tol} km", path,
           {"features": len(table), "polylines": n[0], "vertices": n[1]}, caveats)


def build_transmission():
    def key(p):  # one feature per HIFLD line keeps owner/voltage for the inspector
        return (p.get("VOLTAGE"), p.get("OWNER"), p.get("SUB_1"), p.get("SUB_2"))

    def props(p):
        v = p.get("VOLTAGE")
        return {"kv": v, "class": "765" if v and v >= 700 else "500" if v and v >= 480 else "345" if v and v >= 300 else "138",
                "owner": (p.get("OWNER") or "").title() or "Not available",
                "from": (p.get("SUB_1") or "").title(), "to": (p.get("SUB_2") or "").title()}
    build_lines("transmission", ["transmission_hv", "transmission_mv"], key, props, 0.12,
                filt=lambda p: p.get("VOLTAGE") and p["VOLTAGE"] > 0)


def build_gas():
    def props(p):
        return {"operator": p.get("Operator"), "type": p.get("TYPEPIPE"), "status": p.get("Status")}
    build_lines("gas", ["gas_pipelines"], lambda p: (p.get("Operator"), p.get("TYPEPIPE")), props, 0.3)


def build_rivers():
    build_lines("rivers", ["rivers"], lambda p: p.get("GNIS_NAME"), lambda p: {"name": p.get("GNIS_NAME")}, 0.12)


def build_roads():
    def props(p):
        b = p.get("BASENAME")
        return {"route": f"I-{b}"}
    build_lines("roads", ["interstates"], lambda p: p.get("BASENAME"), props, 0.25)


def build_territories():
    feats = load("territories")
    groups = REGIONS["utility_zones"]
    name_to_group = {}
    for gid, g in groups.items():
        for n in g["retail_names"]:
            name_to_group[n] = gid
    acc = {gid: [] for gid in groups}
    for f in feats:
        n = f["properties"].get("NAME")
        gid = name_to_group.get(n)
        if not gid or f.get("geometry") is None:
            continue
        acc[gid].append(shape(f["geometry"]).buffer(0))
    L = Lyr("territories", "polys+lines")
    table, polys, lines, geoms = [], [], [], []
    for gid, parts in acc.items():
        if not parts:
            print("   ! no polygons for", gid)
            continue
        g = unary_union(parts).intersection(CLIP)
        gp = _simplify(proj(g).buffer(0), 0.5, preserve_topology=True)
        fi = len(table)
        rp = g.representative_point()
        table.append({"id": gid, "name": groups[gid]["label"], "pjm_zone": groups[gid].get("pjm_zone"),
                      "retail_names": groups[gid]["retail_names"], "label": list(pxy(rp.x, rp.y))})
        geoms.append((gp, table[-1]))
        for poly in polys_of(gp):
            polys.append((poly, fi))
            lines.append((np.asarray(poly.exterior.coords), fi))
    L.header["features"] = table
    tri = L.polys(polys)
    n = L.lines(lines)
    save_geojson("territories", geoms)
    path = SITE_GEO / "territories.lyr"
    L.write(path)
    record("territories", ["territories"], "select investor-owned utilities; union by utility; LAEA km; simplify 0.5 km", path,
           {"zones": len(table), "triangles": tri[0]},
           ["Co-op and municipal territories are not drawn; they overlap the investor-owned territories in this dataset."])


def build_aquifer():
    f = load("aquifer")[0]
    g = shape(f["geometry"]).buffer(0)
    gp = _simplify(proj(g), 0.2, preserve_topology=True).buffer(0)
    L = Lyr("aquifer", "polys+lines")
    L.header["features"] = [{"name": "Great Miami Buried Valley Aquifer (EPA sole-source aquifer)"}]
    polys = [(p, 0) for p in polys_of(gp)]
    tri = L.polys(polys)
    n = L.lines([(np.asarray(p.exterior.coords), 0) for p in polys_of(gp)])
    save_geojson("aquifer", [(gp, L.header["features"][0])])
    path = SITE_GEO / "aquifer.lyr"
    L.write(path)
    record("aquifer", ["aquifer"], "rings re-oriented; LAEA km; simplify 0.2 km; earcut", path,
           {"polygons": len(polys), "triangles": tri[0]})


def build_places():
    feats = load("places")
    SHAPED = set(REGIONS.get("shaped_places", []))
    L = Lyr("places", "polys+lines")
    table, pl, geoms, polys = [], [], [], []
    for f in feats:
        p = f["properties"]
        g = _simplify(proj(shape(f["geometry"]).buffer(0)), 0.12, preserve_topology=True)
        fi = len(table)
        lat, lon = float(p["INTPTLAT"]), float(p["INTPTLON"])
        table.append({"geoid": p["GEOID"], "name": p["BASENAME"], "full": p["NAME"], "state": p["STATE"],
                      "label": list(pxy(lon, lat))})
        geoms.append((g, table[-1]))
        if p["GEOID"] not in SHAPED:
            continue  # label point only
        for poly in polys_of(g):
            pl.append((np.asarray(poly.exterior.coords), fi))
            polys.append((poly, fi))
    L.header["features"] = table
    L.polys(polys)
    n = L.lines(pl)
    save_geojson("places", geoms)
    path = SITE_GEO / "places.lyr"
    L.write(path)
    record("places", ["places"], "city limits as outlines + fills; LAEA km; simplify 0.12 km; earcut", path,
           {"places": len(table), "polylines": n[0]})


FUEL_GROUPS = {
    "gas": {"NG", "OG", "BFG", "PG", "SGC", "SG"},
    "coal": {"BIT", "SUB", "LIG", "RC", "WC", "SGC", "ANT", "PC"},
    "nuclear": {"NUC"},
    "solar": {"SUN"},
    "wind": {"WND"},
    "hydro": {"WAT"},
    "storage": {"MWH"},
}


def fuel_group(code):
    for g, codes in FUEL_GROUPS.items():
        if code in codes:
            return g
    return "other"


def build_plants():
    wb = openpyxl.load_workbook(RAW / "plants_860m.xlsx", read_only=True, data_only=True)
    lon0, lat0, lon1, lat1 = BBOX

    def rows(sheet):
        ws = wb[sheet]
        it = ws.iter_rows(values_only=True)
        hdr = None
        for r in it:
            if r and r[0] == "Entity ID":
                hdr = list(r)
                break
        for r in it:
            if not r or r[0] in (None, "") or not isinstance(r[2], (int, float)):
                continue
            yield dict(zip(hdr, r))

    plants = {}

    def num(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return 0.0

    for sheet, status in (("Operating", "op"), ("Retired", "retired"), ("Planned", "planned")):
        for r in rows(sheet):
            lat, lon = num(r.get("Latitude")), num(r.get("Longitude"))
            if not (lon0 <= lon <= lon1 and lat0 <= lat <= lat1):
                continue
            pid = int(r["Plant ID"])
            p = plants.setdefault(pid, {"id": pid, "name": r["Plant Name"], "entity": r["Entity Name"], "state": r["Plant State"],
                                        "county": r["County"], "lat": lat, "lon": lon,
                                        "mw": {"op": 0.0, "retired": 0.0, "planned": 0.0}, "fuel_mw": {},
                                        "retired_year": None, "planned_year": None, "tech": set()})
            mw = num(r.get("Nameplate Capacity (MW)"))
            p["mw"][status] += mw
            fg = fuel_group(str(r.get("Energy Source Code") or ""))
            if status == "op":
                p["fuel_mw"][fg] = p["fuel_mw"].get(fg, 0) + mw
            if status == "retired":
                y = r.get("Retirement Year")
                if isinstance(y, (int, float)):
                    p["retired_year"] = max(p["retired_year"] or 0, int(y))
                p.setdefault("retired_fuel", {})
                p["retired_fuel"][fg] = p["retired_fuel"].get(fg, 0) + mw
            if status == "planned":
                y = r.get("Planned Operation Year")
                if isinstance(y, (int, float)):
                    p["planned_year"] = min(p["planned_year"] or 9999, int(y))
                p.setdefault("planned_fuel", {})
                p["planned_fuel"][fg] = p["planned_fuel"].get(fg, 0) + mw
            p["tech"].add(r.get("Technology") or "")
    out = []
    for p in plants.values():
        op, ret, pl = p["mw"]["op"], p["mw"]["retired"], p["mw"]["planned"]
        if op >= 20:
            st, mw = "op", op
            fuel = max(p["fuel_mw"], key=p["fuel_mw"].get)
        elif ret >= 150 and op < 20:
            st, mw = "retired", ret
            fuel = max(p["retired_fuel"], key=p["retired_fuel"].get)
        elif pl >= 50 and op < 20:
            st, mw = "planned", pl
            fuel = max(p["planned_fuel"], key=p["planned_fuel"].get)
        else:
            continue
        x, y = pxy(p["lon"], p["lat"])
        out.append({"id": p["id"], "name": p["name"], "owner": p["entity"], "state": p["state"], "county": p["county"],
                    "x": x, "y": y, "status": st, "mw": round(mw, 1), "fuel": fuel,
                    "mw_op": round(op, 1), "mw_retired": round(ret, 1), "mw_planned": round(pl, 1),
                    "retired_year": p["retired_year"], "planned_year": p["planned_year"] if p["planned_year"] != 9999 else None})
    out.sort(key=lambda d: -d["mw"])
    path = SITE_GEO / "plants.json"
    path.write_text(json.dumps({"plants": out}, separators=(",", ":")), encoding="utf-8")
    counts = {s: sum(1 for d in out if d["status"] == s) for s in ("op", "retired", "planned")}
    record("plants", ["plants_860m"], "EIA-860M generators aggregated to plants; operating >=20 MW, retired >=150 MW (no operating units), planned >=50 MW", path, counts)
    return out


def build_terrain():
    m = meta("terrain")
    dem = tifffile.imread(RAW / "terrain.tif").astype(np.float64)
    dem[~np.isfinite(dem)] = np.nan
    dem[dem < -100] = np.nan
    h, w = dem.shape
    ext = m.get("extent") or {"xmin": BBOX[0], "ymin": BBOX[1], "xmax": BBOX[2], "ymax": BBOX[3]}
    lat_mid = (ext["ymin"] + ext["ymax"]) / 2
    dx = (ext["xmax"] - ext["xmin"]) / w * 111.32 * math.cos(math.radians(lat_mid)) * 1000
    dy = (ext["ymax"] - ext["ymin"]) / h * 110.57 * 1000
    fill = np.nanmedian(dem)
    z = np.where(np.isnan(dem), fill, dem) * 6.0  # vertical exaggeration for readability
    gy, gx = np.gradient(z, dy, dx)
    slope = np.pi / 2 - np.arctan(np.hypot(gx, gy))
    aspect = np.arctan2(-gx, gy)
    az, alt = math.radians(315), math.radians(40)
    shade = np.sin(alt) * np.sin(slope) + np.cos(alt) * np.cos(slope) * np.cos(az - aspect)
    shade = np.clip(shade, 0, 1)
    img = Image.fromarray((shade * 255).astype(np.uint8), "L")
    path = SITE_GEO / "relief.webp"
    img.save(path, "WEBP", quality=72, method=6)
    # ground grid mesh in projected km with UVs into the lat/lon texture
    gw, gh = 97, 77
    lons = np.linspace(ext["xmin"], ext["xmax"], gw)
    lats = np.linspace(ext["ymax"], ext["ymin"], gh)
    pos, uv = [], []
    for j, la in enumerate(lats):
        for i, lo in enumerate(lons):
            x, y = _T.transform(lo, la)
            pos.append((x, y))
            uv.append((i / (gw - 1), j / (gh - 1)))
    L = Lyr("ground", "grid")
    L.header["grid"] = {"w": gw, "h": gh, "texture": "relief.webp", "extent": ext}
    L.add("g_pos", np.round(np.array(pos) / Q).astype(np.int16).ravel())  # row-major; UVs and indices are rebuilt in JS
    gpath = SITE_GEO / "ground.lyr"
    L.write(gpath)
    record("relief", ["terrain"], "3DEP DEM 512x405 -> hillshade (az 315, alt 40, 6x vertical exaggeration) -> WebP q72", path,
           {"pixels": f"{w}x{h}"})
    record("ground", ["terrain"], f"lat/lon grid {gw}x{gh} projected to LAEA km", gpath, {"vertices": gw * gh})


def build_points():
    hub = load("gas_hubs")[0]["properties"]
    x, y = pxy(hub["Longitude"], hub["Latitude"])
    pts = {"lebanon_interconnect": {"x": x, "y": y, "name": "Lebanon interconnect area",
                                    "note": "Seven interstate pipelines interconnect here; Lebanon remains a published NGI price point. HIFLD lists the formal market-hub service as closed in 1998."}}
    path = SITE_GEO / "points.json"
    path.write_text(json.dumps(pts, separators=(",", ":")), encoding="utf-8")
    record("points", ["gas_hubs"], "point features projected to LAEA km", path, {"points": len(pts)})


def main():
    SITE_GEO.mkdir(parents=True, exist_ok=True)
    print("Building geodata layers:")
    build_terrain()
    build_states()
    build_counties()
    build_territories()
    build_rivers()
    build_roads()
    build_transmission()
    build_gas()
    build_aquifer()
    build_places()
    build_plants()
    build_points()
    manifest = {"built": dt.date.today().isoformat(), "projection": PROJ_STR, "units": "km", "quantum_km": Q,
                "bbox_lonlat": BBOX, "layers": LAYERS}
    (SITE_GEO / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
    total = sum(v["bytes"] for v in LAYERS.values())
    print(f"Total geodata: {total/1024:.0f} KB (uncompressed)")


if __name__ == "__main__":
    main()
