"""Compute the Grid & Capacity page's numbers and write src/data/market.json plus the files readers can download.

  python tools/market_build.py          # build.py runs this
  python tools/market_build.py --show   # also print the results

Inputs: content/market/market.yaml (published figures) and the CSV files from tools/market_fetch.py.
The build stops if a published figure fails a cross-check, so a typing slip cannot reach the page.
"""
import csv
import json
import pathlib
import shutil
import sys
from collections import defaultdict
from datetime import date

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
C = ROOT / "content" / "market"
OUT = ROOT / "src" / "data"
MIN_HOURS = 22          # a day with fewer reported hours has no reliable peak


def pjm_holiday(d):
    """Holidays PJM leaves out of its peak list between June and September: Independence Day (observed) and Labor Day.
    In 2026 July 4 fell on a Saturday; Friday July 3 had the 4th-highest load and is not on PJM's list."""
    if d.month == 7:
        return d.day == {5: 3, 6: 5}.get(date(d.year, 7, 4).weekday(), 4)
    return d.month == 9 and d.weekday() == 0 and d.day <= 7


def load_days():
    """{year: [(date, forecast peak, actual peak, actual hour)]}, non-holiday weekdays only; plus the days skipped."""
    out, gaps = defaultdict(list), []
    with open(C / "pjm_daily_peaks.csv", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            d = date.fromisoformat(r["date"])
            if d.weekday() > 4 or pjm_holiday(d):
                continue
            if int(r["forecast_hours"]) < MIN_HOURS or int(r["actual_hours"]) < MIN_HOURS:
                gaps.append(r["date"])
                continue
            out[d.year].append((d, int(r["forecast_peak_mw"]), int(r["actual_peak_mw"]), int(r["actual_hour_ending"])))
    return out, gaps


class Rule:
    """Alert when the day-ahead forecast peak reaches the higher of
         factor x the fifth-highest actual peak so far this summer, and
         floor  x the fifth-highest actual peak of last summer.
    Used in the evening, both are known by the time the alert is needed. `lag=1` leaves out the current day's actual peak,
    for a decision made earlier in the day."""

    def __init__(self, days):
        self.days = days

    def top5(self, y):
        return {x[0] for x in sorted(self.days[y], key=lambda x: -x[2])[:5]}

    def fifth(self, y):
        return sorted((x[2] for x in self.days[y]), reverse=True)[4]

    def run(self, y, factor, floor, lag=0):
        base = floor * self.fifth(y - 1) if floor else 0
        seen, out = [], []
        for d, f, a, h in self.days[y]:
            known = seen[:len(seen) - lag] if lag else seen
            line = max(base, factor * sorted(known, reverse=True)[4] if len(known) >= 5 else 0)
            out.append((d, f, a, h, line, f >= line))
            seen.append(a)
        return out

    def score(self, y, factor, floor, lag=0):
        alerts = {r[0] for r in self.run(y, factor, floor, lag) if r[5]}
        return len(alerts), len(alerts & self.top5(y))

    def choose(self, years, factors, floors, lag=0):
        """Fewest missed peaks first, then fewest alerts."""
        return min((sum(5 - self.score(y, k, q, lag)[1] for y in years), sum(self.score(y, k, q, lag)[0] for y in years), k, q)
                   for k in factors for q in floors)[2:]


def need(ok, msg):
    if not ok:
        raise SystemExit("market_build: " + msg)


def main():
    m = yaml.safe_load((C / "market.yaml").read_text(encoding="utf-8"))
    days, gaps = load_days()
    rule, cfg = Rule(days), m["rule"]
    last = max(days)

    # ---- published figures: cross-checks
    for a in m["auctions"]:
        implied = a["dr"]["PJM"] / a["rating"]
        need(abs(implied / a["icap_offered"] - 1) < 0.005, f"{a['dy']}: cleared MW / rating = {implied:.0f}, but {a['icap_offered']} was offered")
        need(all(s in m["sources"] for s in a["src"]), f"{a['dy']}: unknown source")
    fpr = {a["dy"]: a["fpr"] for a in m["auctions"]}
    for dy, (req, peak) in m["requirement_check"].items():
        need(abs(req / peak - fpr[dy]) < 0.0002, f"{dy}: requirement / peak = {req/peak:.4f}, FPR says {fpr[dy]}")

    zf = {}                                # {delivery year: {zone: scaling factor}}, each checked against PJM's own obligation
    for a in m["auctions"]:
        t = m["zone_factors"][a["dy"]]
        zf[a["dy"]] = {z: v[2] for z, v in t.items() if z != "rto"}
        for z, (peak_mw, adj, f, obligation) in ((z, v) for z, v in t.items() if z != "rto"):
            got = (peak_mw * f + adj * t["rto"]) * a["fpr"]
            need(abs(got / obligation - 1) < 0.0003, f"{a['dy']} {z}: peak x factor x FPR = {got:.1f}, but PJM's obligation is {obligation}")

    pf = m["performance"]
    for pct, (act, exp) in ((pf["monitor"], pf["mwh"]), (pf["monitor_all"], pf["all_mwh"])):
        need(abs(100 * act / exp - pct) < 0.06, f"event performance: {act} / {exp} is not {pct}%")
    need(m["no_cap"]["dy"] == m["auctions"][-1]["dy"] and m["no_cap"]["price"] > m["auctions"][-1]["price"], "no_cap must describe the latest auction")

    # ---- EIA rebuild against PJM's official list
    recon, hours_ok = [], 0
    for y, rows in m["official_5cp"].items():
        need({date.fromisoformat(r[0]) for r in rows} == rule.top5(y), f"summer {y}: the rebuilt peak days do not match PJM's list")
        mine = {x[0]: x for x in days[y]}
        for ds, h, mw in rows:
            _, f, a, ah = mine[date.fromisoformat(ds)]
            hours_ok += ah == h
            recon.append({"date": ds, "pjm_hour": h, "eia_hour": ah, "pjm_mw": mw, "eia_mw": a, "forecast_mw": f, "diff_pct": round(100 * (a / mw - 1), 1)})

    # ---- the peak-day rule, each summer scored with settings chosen from earlier summers only
    tests, series, closest = [], {}, None
    for y in range(cfg["first_test_summer"], last + 1):
        k, q = rule.choose(range(cfg["first_training_summer"], y), cfg["factors"], cfg["floors"])
        rows, top = rule.run(y, k, q), rule.top5(y)
        n, hit = rule.score(y, k, q)
        n0, hit0 = rule.score(y, 1.0, 0)
        auto = [r[0] for r in rule.run(y, 1.0, 0) if not r[4]]      # fewer than five days so far, so no line yet: the simple rule alerts whatever the forecast
        margins = [(r[1] / r[4] - 1, r[0]) for r in rows if r[0] in top]
        closest = min([closest] * bool(closest) + [(mg, str(d)) for mg, d in margins])
        tests.append({"summer": y, "factor": k, "floor": q, "alerts": n, "hits": hit, "simple_alerts": n0, "simple_hits": hit0,
                      "simple_auto": len(auto), "simple_auto_false": sum(d not in top for d in auto),
                      "days": len(rows), "official": y in m["official_5cp"]})
        series[y] = [[d.strftime("%m-%d"), f, a, round(line), int(al), int(d in top)] for d, f, a, h, line, al in rows]
    k, q = rule.choose(range(cfg["first_training_summer"], last + 1), cfg["factors"], cfg["floors"])
    err = [abs(f - a) / a for y in range(cfg["first_test_summer"], last + 1) for _, f, a, _ in days[y]]
    years = range(cfg["first_test_summer"], last + 1)
    # best possible with the same forecasts: how many of the highest-forecast days hold all five peaks, summer by summer
    hindsight = [next(n for n in range(5, 80) if rule.top5(y) <= {x[0] for x in sorted(days[y], key=lambda x: -x[1])[:n]}) for y in years]
    early = [0, 0]
    for y in years:                        # the same test when today's peak is not known yet
        kk, qq = rule.choose(range(cfg["first_training_summer"], y), cfg["factors"], cfg["floors"], 1)
        n, hit = rule.score(y, kk, qq, 1)
        early = [early[0] + n, early[1] + hit]
    grid = [{"factor": kk, "floor": qq, "alerts": sum(rule.score(y, kk, qq)[0] for y in years), "hits": sum(rule.score(y, kk, qq)[1] for y in years)}
            for qq in cfg["floors"] for kk in cfg["factors"]]
    strict = [g for g in grid if g["factor"] < 1]       # every tested setting that alerts a little below the fifth-highest day
    hrs = [r[1] for rows in m["official_5cp"].values() for r in rows]
    peak = {"tests": tests, "series": series, "alerts": sum(t["alerts"] for t in tests), "hits": sum(t["hits"] for t in tests),
            "possible": 5 * len(tests), "simple_alerts": sum(t["simple_alerts"] for t in tests), "simple_hits": sum(t["simple_hits"] for t in tests),
            "simple_auto": sum(t["simple_auto"] for t in tests), "simple_false": sum(t["simple_alerts"] - t["simple_hits"] for t in tests),
            "simple_false_rest": sum(t["simple_alerts"] - t["simple_hits"] - t["simple_auto_false"] for t in tests),
            "false_alarms": sum(t["alerts"] - t["hits"] for t in tests), "official_hits": sum(t["hits"] for t in tests if t["official"]),
            "settings": {"tested": len(strict), "perfect": sum(g["hits"] == 5 * len(tests) for g in strict), "low": min(g["alerts"] for g in strict), "high": max(g["alerts"] for g in strict)},
            "days": sum(t["days"] for t in tests), "per_summer": round(sum(t["alerts"] for t in tests) / len(tests), 1),
            "closest_pct": round(100 * closest[0], 1), "closest_date": closest[1], "forecast_error_pct": round(100 * sum(err) / len(err), 1),
            "hindsight": {"total": sum(hindsight), "low": min(hindsight), "high": max(hindsight)}, "early": {"alerts": early[0], "hits": early[1]}, "grid": grid, "hours": {str(h): hrs.count(h) for h in sorted(set(hrs))},
            "next": {"summer": last + 1, "factor": k, "floor": q, "floor_mw": round(q * rule.fifth(last)), "low": min(t["alerts"] for t in tests), "high": max(t["alerts"] for t in tests)}}

    # ---- does a zone's own hottest day matter?
    zones = {}
    with open(C / "ohio_zone_peaks.csv", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["rank"] != "1":
                continue
            d = date.fromisoformat(r["date"])
            zones.setdefault(r["zone"], []).append({"summer": int(r["summer"]), "date": r["date"], "hour": int(r["hour_ending"]), "mw": int(r["zone_peak_mw"]),
                                                    "on_list": d in rule.top5(int(r["summer"]))})
    zone_hits = {z: sum(x["on_list"] for x in v) for z, v in zones.items()}

    # ---- demand response by zone, accredited and underlying
    names = ["DEOK", "DAY", "AEP", "ATSI", "PJM"]
    dr = {z: [{"dy": a["dy"], "ucap": a["dr"][z], "raw": round(a["dr"][z] / a["rating"], 1)} for a in m["auctions"]] for z in names}
    A = m["auctions"]
    chg = lambda z, key, i, j: round(100 * (dr[z][j][key] / dr[z][i][key] - 1))
    drf = {"ucap_first": chg("PJM", "ucap", 0, 1), "raw_first": chg("PJM", "raw", 0, 1), "raw_all": round(100 * (A[-1]["icap_offered"] / A[0]["icap_offered"] - 1)),
           "ucap_last": chg("PJM", "ucap", -2, -1), "aep_last": chg("AEP", "ucap", -2, -1), "ats_last": chg("ATSI", "ucap", -2, -1), "day_last": chg("DAY", "ucap", -2, -1), "deok_last": chg("DEOK", "ucap", -2, -1),
           "short_ratio": round(A[-1]["short_mw"] / A[-2]["short_mw"], 1),
           "gap_share": round(100 * (A[-2]["dr"]["PJM"] - A[-1]["dr"]["PJM"]) / (A[-1]["short_mw"] - A[-2]["short_mw"]))}

    # ---- worked customer
    ex = m["example"]
    a = next(x for x in A if x["dy"] == ex["dy"])
    per_mw = a["price"] * 365
    nom = ex["plc"] - ex["fsl"] * ex["loss"]
    example = {**ex, "price": a["price"], "fpr": a["fpr"], "rating": a["rating"], "nomination": nom,
               "zone_factor": zf[ex["dy"]][ex["zone"]], "charge": round(ex["plc"] * zf[ex["dy"]][ex["zone"]] * a["fpr"] * per_mw), "revenue": round(nom * a["rating"] * per_mw),
               "saved": round(ex["shave"] * zf[ex["dy"]][ex["zone"]] * a["fpr"] * per_mw)}
    worth = sorted(f * a["fpr"] * per_mw for f in zf[ex["dy"]].values())      # one megawatt off the tag, lowest and highest Ohio zone
    even = sorted(f * a["fpr"] / a["rating"] for f in zf[ex["dy"]].values())   # share of revenue at which selling and cutting pay the same
    example |= {"worth_low": round(worth[0]), "worth_high": round(worth[-1]), "even": example["saved"] / example["revenue"], "even_low": even[0], "even_high": even[-1]}
    need(nom == ex["shave"], "the page compares cutting and selling the same megawatts, so the nomination must equal the cut")
    nxt = next(x for x in A if x["dy"] == f"{last+1}/{(last+2) % 100}")
    one = zf[nxt["dy"]][ex["zone"]] * nxt["fpr"] * nxt["price"] * 365
    hour_value = {"dy": nxt["dy"], "per_mw": round(one), "per_hour": round(one / 5)}

    with open(C / "rejected_hours.csv", encoding="utf-8") as fh:
        rejected = list(csv.DictReader(fh))
    out = {"as_of": m["as_of"], "sources": m["sources"], "peak": peak, "recon": recon,
           "recon_summary": {"days": len(recon), "hours_ok": hours_ok, "mean_abs_diff_pct": round(sum(abs(r["diff_pct"]) for r in recon) / len(recon), 1),
                             "max_abs_diff_pct": max(abs(r["diff_pct"]) for r in recon)},
           "zones": zones, "zone_hits": zone_hits, "zone_names": m["zone_names"], "zone_short": m["zone_short"], "auctions": [{**a, "zf": zf[a["dy"]]} for a in A], "dr": dr, "dr_facts": drf,
           "registered": m["registered_dr_mw"], "performance": pf, "no_cap": m["no_cap"], "example": example, "hour_value": hour_value, "rejected": rejected, "gaps": gaps}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "market.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")

    # ---- downloads
    dl = OUT / "market"
    dl.mkdir(exist_ok=True)
    for fn in ("pjm_daily_peaks.csv", "ohio_zone_peaks.csv", "rejected_hours.csv"):
        shutil.copyfile(C / fn, dl / fn)

    def write(fn, head, rows):
        with open(dl / fn, "w", newline="\n", encoding="utf-8") as fh:
            w = csv.writer(fh, lineterminator="\n")
            w.writerow(head)
            w.writerows(rows)
    write("peak_alerts.csv", ["date", "forecast_peak_mw", "actual_peak_mw", "alert_line_mw", "alert", "one_of_the_five_peaks"],
          [[f"{y}-{r[0]}", *r[1:]] for y in series for r in series[y]])
    write("capacity_by_year.csv", ["delivery_year", "price_usd_per_mw_day", "forecast_pool_requirement", "dr_rating", "zone", "dr_cleared_ucap_mw", "dr_underlying_mw", "zonal_scaling_factor"],
          [[x["dy"], x["price"], x["fpr"], x["rating"], z, x["dr"][z], round(x["dr"][z] / x["rating"], 1), zf[x["dy"]].get(z, "")] for x in A for z in names])
    print(f"src/data/market.json: rule caught {peak['hits']} of {peak['possible']} peak days with {peak['alerts']} alerts; {len(recon)} of {len(recon)} official days matched")
    if "--show" in sys.argv:
        print(json.dumps({k: v for k, v in out.items() if k not in ("sources", "zones", "rejected")} | {"peak": {k: v for k, v in peak.items() if k not in ("series", "grid")}}, indent=1))


if __name__ == "__main__":
    main()
