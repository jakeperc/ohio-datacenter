"""One-time migration: legacy index.html data (tools/out/legacy.json) -> content/*.yaml.

Kept in the repo for provenance. After migration, content/*.yaml is the single
place facts are edited; do not re-run this over edited YAML (it refuses unless
--force is given).
"""
import json
import pathlib
import sys

import yaml

TOOLS = pathlib.Path(__file__).resolve().parent
ROOT = TOOLS.parent
CONTENT = ROOT / "content"
L = json.loads((TOOLS / "out" / "legacy.json").read_text(encoding="utf-8"))

# Curated overlay: facts the legacy page states in prose, now made explicit fields.
# basis: disclosed | reported | requested | planned | floor | filing | none
# loc: exact | approximate | cluster | county | none   (none = listed but not mapped)
# kind: data_center | onsite_power | site | node | zone
OVERLAY = {
    # ---------- Central Ohio (New Albany cluster: individual coordinates not in the research base)
    "meta_prometheus": dict(site="newalbany", row='Meta "Prometheus" campus', kind="data_center", cluster="newalbany", loc="cluster",
                            county="39089", mw=(1000, "floor"), status="uc", dates={"online": "2026"}),
    "google_newalbany": dict(row="Google New Albany", kind="data_center", cluster="newalbany", loc="cluster", county="39089",
                             mw=(250, "reported"), status="op", dates={"online": "2019"}),
    "vantage_newalbany": dict(row="Vantage Data Centers", kind="data_center", cluster="newalbany", loc="cluster", county="39089",
                              mw=(192, "reported"), status="uc"),
    "edgeconnex_newalbany": dict(row="EdgeConneX + PowerConneX I & II", kind="data_center", cluster="newalbany", loc="cluster",
                                 county="39089", mw=(None, "none"), status="uc"),
    "edged_columbus": dict(row="Edged Columbus", kind="data_center", cluster="newalbany", loc="cluster", county="39089",
                           mw=(None, "none"), status="uc"),
    "socrates_south": dict(row="Socrates South (Will-Power OH / Meta)", kind="onsite_power", cluster="newalbany", loc="cluster",
                           county="39089", mw=(200, "planned"), status="ap", dates={"approved": "2025-06-09"}),
    "aws_central": dict(row="AWS (multiple)", kind="data_center", loc="none", mw=(None, "none"), status="op"),
    "cologix": dict(site="cologix", row="Cologix campus", kind="data_center", loc="approximate", county="39041",
                    mw=(800, "planned"), status="ap"),
    "edgeconnex_ashville": dict(site="ashville", row="EdgeConneX Ashville", kind="data_center", loc="approximate", county="39129",
                                mw=(None, "none"), status="pr"),
    "piketon": dict(site="piketon", row="SB Energy / SoftBank — DOE Portsmouth", kind="data_center", loc="exact", county="39131",
                    mw=(10000, "planned"), status="pr", dates={"announced": "2026-03"}),
    # ---------- Southwest Ohio
    "mila": dict(site="trenton", row='Prologis "Project Mila"', plain="trenton", kind="data_center", loc="exact", county="39017",
                 mw=(250, "disclosed"), acres=141, status="uc",
                 dates={"land_sale": "2025-10", "approved": "2026-03-30", "online": "2028"}),
    "aws_trenton_area": dict(row="AWS Trenton-area campus", plain="_trentonaws", kind="data_center", loc="none", county="39017",
                             mw=(None, "none"), acres=600, status="pa"),
    "aws_wilmington": dict(site="wilmington", row="AWS Wilmington campus", plain="wilmington", kind="data_center", loc="approximate",
                           county="39027", mw=(None, "none"), acres=471, status="pr", dates={"approved": "2025-08"}),
    "klondike": dict(site="piqua", row='"Project Klondike" (J5 LLC / Shaytura LLC)', plain="piqua", kind="data_center", loc="approximate",
                     county="39109", mw=(180, "reported"), acres=607, status="ap", dates={"approved": "2025-11"}),
    "logistix_hamilton": dict(site="hamilton", row="Logistix data center", plain="hamilton", kind="data_center", loc="approximate",
                              county="39017", mw=(240, "requested"), status="pa"),
    "cyrusone_cin4": dict(site="cyrusone", row="CyrusOne CIN4", plain="cyrusone", kind="data_center", loc="approximate",
                          county="39017", mw=(4.8, "reported"), status="op"),
    "flexential_westchester": dict(site="westchester", row="Flexential Cincinnati", plain="westchester", kind="data_center",
                                   loc="approximate", county="39017", mw=(3.8, "reported"), status="op"),
    "springfield": dict(site="springfield", row="Unnamed proposals", plain="springfield", kind="data_center", loc="approximate",
                        county="39023", mw=(None, "none"), status="pr"),
    "sidney": dict(site="sidney", row="Unnamed proposals", plain="sidney", kind="data_center", loc="approximate", county="39149",
                   mw=(None, "none"), status="pr"),
    "beckjord": dict(site="beckjord", plain="beckjord", kind="site", loc="exact", county="39025", mw=(None, "none"), acres=1400,
                     status="pa", plant_id=None),
    "zimmer": dict(site="zimmer", plain="zimmer", kind="site", loc="exact", county="39025", mw=(None, "none"), status="pr",
                   plant_id=None),
    "lebanon": dict(site="lebanon", plain="lebanon", kind="node", loc="exact", county="39165", mw=(None, "none"), status="op"),
    # ---------- Other
    "adams": dict(site="adams", row="Unnamed operator", plain="adams", kind="data_center", loc="approximate", county="39001",
                  mw=(1300, "filing"), status="pr"),
    "apollo": dict(row="Apollo (Will-Power OH)", kind="onsite_power", loc="county", county="39173", mw=(350, "planned"), status="pr",
                   dates={"filed": "2025-11-05"}),
    "lordstown": dict(row="Lordstown project", kind="data_center", loc="county", county="39155", mw=(None, "none"), status="pr"),
    "boone_nky": dict(site="boone", plain="boone", kind="zone", loc="none", county="21015", mw=(None, "none"), status="pr"),
    "maysville": dict(site="maysville", row="Maysville complex", plain="maysville", kind="data_center", loc="approximate",
                      county="21161", mw=(None, "none"), acres=2000, status="pr"),
}

REGION_BY_COUNTY_PREFIX = {}


def site(sid):
    return next((s for s in L["SITES"] if s["id"] == sid), None) if sid else None


def row(name):
    return next((r for r in L["TROWS"] if r["p"] == name), None) if name else None


def build_projects():
    sites_plain = L["EXPLAIN"]["sites"]
    out = []
    used_sites, used_rows = set(), set()
    for pid, o in OVERLAY.items():
        s, r = site(o.get("site")), row(o.get("row"))
        if s:
            used_sites.add(s["id"])
        if r:
            used_rows.add(r["p"])
        pl = sites_plain.get(o.get("plain") or (s and s["id"]) or "", {})
        mwv, basis = o["mw"]
        rec = {
            "id": pid,
            "name": (r and r["p"]) or (s and s["name"]) or pid,
            "kind": o["kind"],
            "status": o["status"],
            "region": (s and s["region"]) or (r and r["region"]) or "",
            "county_fips": o.get("county"),
            "location": {"precision": o["loc"]},
            "cluster": o.get("cluster"),
            "mw": {"value": mwv, "basis": basis},
            "acres": {"value": o.get("acres")} if o.get("acres") else None,
            "dates": o.get("dates") or {},
            "ledger": ({"sub": r["sub"], "loc": r["loc"], "status_label": r["stl"], "load_label": r["load"], "notes": r["notes"]} if r else None),
            "map": ({"legacy_site": s["id"], "label": s["name"], "load_label": s["load"], "blurb": s["blurb"], "rows": s["rows"]} if s else None),
            "plain": ({k: v for k, v in pl.items() if k in ("name", "where", "who", "plain", "flag", "contested", "src")} or None),
            "sources": [],
            "legacy": True,
        }
        if s and o["loc"] in ("exact", "approximate", "cluster"):
            rec["location"].update({"lat": s["lat"], "lon": s["lon"]})
        elif o.get("cluster") == "newalbany":
            ns = site("newalbany")
            rec["location"].update({"lat": ns["lat"], "lon": ns["lon"]})
        if s and s["id"] == "adams":
            rec["location"]["note"] = "Marker position approximate; exact site not public."
        out.append({k: v for k, v in rec.items() if v not in (None, {}, [])} | {"sources": [], "legacy": True})
    missing_s = [s["id"] for s in L["SITES"] if s["id"] not in used_sites and s["id"] != "newalbany"]
    missing_r = [r["p"] for r in L["TROWS"] if r["p"] not in used_rows]
    if missing_s or missing_r:
        print("  NOTE unmapped legacy sites:", missing_s, "rows:", missing_r)
    return out


def dump(name, data, header):
    text = header.rstrip() + "\n" + yaml.safe_dump(data, allow_unicode=True, sort_keys=False, width=110)
    (CONTENT / name).write_text(text, encoding="utf-8")
    print("  wrote", name)


def main(force=False):
    CONTENT.mkdir(exist_ok=True)
    if (CONTENT / "projects.yaml").exists() and not force:
        raise SystemExit("content/projects.yaml exists; refusing to overwrite edited content (use --force).")
    dump("projects.yaml", {"projects": build_projects()},
         "# Project registry: the single source for map towers, ledger rows, plain cards and the handout.\n"
         "# mw.basis: disclosed | reported | requested | planned | floor | filing | none\n"
         "# location.precision: exact | approximate | cluster | county | none\n"
         "# legacy: true = carried over from the v6 research base; add concrete sources[] when re-verified.\n")
    dump("terms.yaml", {"terms": L["TERMS"]}, "# Glossary. [[key]] or [[key|shown text]] in any copy links to these.\n")
    dump("dates.yaml", {"dates": L["DATES"]},
         "# Key dates. d = sortable date (end of window), s = window start (optional). Past items grey out automatically.\n")
    dump("scenarios.yaml", {"scenarios": L["SCEN"], "chip_labels": L["CHIP_LABEL"]}, "# Scenario model (analytic estimates, not sourced figures).\n")
    dump("judgment.yaml", {"judgment": L["JUDG"]}, "# Key-judgment variants driven by the watchlist.\n")
    dump("triggers.yaml", {"triggers": L["TRIGGERS"], "seed_notes": L["WL_SEED"]}, "# Watchlist triggers and their dated evidence notes.\n")
    dump("rates.yaml", {"rates_cents_per_kwh": L["RATES"]}, "# Duke Energy Ohio supply rates used by the bill calculator.\n")
    dump("cited.yaml", {"cited": L["CITED"]}, "# Outside figures cited in plain copy (value + URL).\n")
    dump("plain_legacy.yaml", {"explain": {k: v for k, v in L["EXPLAIN"].items() if k != "sites"}},
         "# v6.1 plain-mode copy (EXPLAIN). Source material for story.yaml; kept for parity checks.\n")
    dump("meta.yaml", {"data_as_of": L["DATA_AS_OF"], "pane_verified": L["PANE_VERIFIED"],
                       "cluster_members_legacy": L["CLUSTER_MEMBERS"]}, "# Page-level metadata.\n")


if __name__ == "__main__":
    main(force="--force" in sys.argv)
