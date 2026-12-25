"""Fetch raw geodata listed in tools/sources.yaml into tools/raw/.

Every download is cached with a sidecar <id>.meta.json recording the exact URL,
the retrieval date, byte size, sha256 and feature count, so the rest of the
pipeline can run offline and every map layer can cite where it came from.

Usage:  python tools/fetch.py            # fetch anything not yet cached
        python tools/fetch.py --force    # re-fetch everything
        python tools/fetch.py rivers aquifer
"""
import datetime as dt
import hashlib
import json
import pathlib
import sys
import time
import urllib.parse

import requests
import yaml

ROOT = pathlib.Path(__file__).resolve().parent
RAW = ROOT / "raw"
UA = {"User-Agent": "ohio-power-atlas-build/1.0 (research dashboard; contact via site)"}


def load_sources():
    return yaml.safe_load((ROOT / "sources.yaml").read_text(encoding="utf-8"))


def _get(url, params=None, stream=False, tries=4):
    for i in range(tries):
        try:
            r = requests.get(url, params=params, headers=UA, timeout=120, stream=stream)
            if r.status_code == 200:
                return r
            err = f"HTTP {r.status_code}: {r.text[:200]}"
        except requests.RequestException as e:  # network hiccup
            err = str(e)
        time.sleep(2 * (i + 1))
    raise RuntimeError(f"GET failed for {url}: {err}")


def fetch_arcgis(src, cfg):
    bbox = cfg[src.get("bbox_key", "bbox")]
    base = dict(cfg["arcgis_defaults"])
    base.update({"where": src.get("where", "1=1"), "outFields": src.get("outFields", "*"),
                 "returnGeometry": "true"})
    if not src.get("nobbox"):
        base["geometry"] = ",".join(str(x) for x in bbox)
    else:
        for k in ("geometry", "geometryType", "spatialRel", "inSR"):
            base.pop(k, None)
    for k in ("maxAllowableOffset", "geometryPrecision"):
        if k in src:
            base[k] = src[k]
    feats, offset, page = [], 0, int(src.get("page", 1000))
    while True:
        params = dict(base, resultOffset=offset, resultRecordCount=page)
        r = _get(src["url"], params)
        data = r.json()
        if "error" in data:
            # some MapServer layers reject paging params; retry once without them
            if offset == 0 and "resultOffset" in params:
                params.pop("resultOffset"); params.pop("resultRecordCount")
                data = _get(src["url"], params).json()
                if "error" in data:
                    raise RuntimeError(f"{src['id']}: {data['error']}")
                feats.extend(data.get("features", []))
                break
            raise RuntimeError(f"{src['id']}: {data['error']}")
        got = data.get("features", [])
        feats.extend(got)
        exceeded = data.get("exceededTransferLimit") or data.get("properties", {}).get("exceededTransferLimit")
        if not got or (len(got) < page and not exceeded):
            break
        offset += len(got)
    fc = {"type": "FeatureCollection", "features": feats}
    body = json.dumps(fc, separators=(",", ":")).encode("utf-8")
    query_url = src["url"] + "?" + urllib.parse.urlencode(base)
    return body, "geojson", len(feats), query_url


def fetch_file(src, cfg):
    r = _get(src["url"], stream=True)
    body = r.content
    return body, src.get("ext", "bin"), None, src["url"]


def fetch_exportimage(src, cfg):
    bbox = cfg["bbox"]
    w, h = src["size"]
    params = {"bbox": ",".join(str(x) for x in bbox), "bboxSR": 4326, "imageSR": 4326,
              "size": f"{w},{h}", "format": "tiff", "pixelType": "F32",
              "interpolation": "RSP_BilinearInterpolation", "f": "json"}
    info = _get(src["url"], params).json()
    if "href" not in info:
        raise RuntimeError(f"terrain exportImage returned no href: {info}")
    body = _get(info["href"]).content
    meta_extent = info.get("extent")
    query_url = src["url"] + "?" + urllib.parse.urlencode(params)
    return body, "tif", {"width": info.get("width"), "height": info.get("height"), "extent": meta_extent}, query_url


KINDS = {"arcgis": fetch_arcgis, "file": fetch_file, "exportimage": fetch_exportimage}


def run(ids=None, force=False):
    cfg = load_sources()
    RAW.mkdir(exist_ok=True)
    for src in cfg["sources"]:
        if ids and src["id"] not in ids:
            continue
        existing = list(RAW.glob(src["id"] + ".*"))
        if existing and not force and (RAW / f"{src['id']}.meta.json").exists():
            print(f"  cached   {src['id']}")
            continue
        print(f"  fetching {src['id']} ...", flush=True)
        body, ext, extra, url = KINDS[src["kind"]](src, cfg)
        path = RAW / f"{src['id']}.{ext}"
        path.write_bytes(body)
        meta = {"id": src["id"], "url": url, "retrieved": dt.date.today().isoformat(),
                "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(), "file": path.name}
        if isinstance(extra, int):
            meta["features"] = extra
        elif isinstance(extra, dict):
            meta.update(extra)
        (RAW / f"{src['id']}.meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        print(f"           -> {path.name} {len(body)/1024:.0f} KB" + (f", {extra} features" if isinstance(extra, int) else ""))


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    run(ids=set(args) or None, force="--force" in sys.argv)
