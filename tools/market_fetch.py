"""Download the raw load data behind the Grid & Capacity page and reduce it to small CSV files.

  python tools/market_fetch.py            # every summer from 2016, about a minute
  python tools/market_fetch.py --from 2026

Source: U.S. EIA, Hourly Electric Grid Monitor (Form EIA-930) six-month files. Public, no key.
Writes content/market/pjm_daily_peaks.csv   one row per summer day: day-ahead forecast peak and actual peak
       content/market/ohio_zone_peaks.csv   each Ohio zone's own ten highest days per summer, plus its load at PJM's daily peak hour
       content/market/rejected_hours.csv    hours thrown out by the spike rule, with the values, so the choice can be checked

Spike rule: an hour is rejected when it differs from the average of the hours on either side of it by more than 15%.
Regional load does not move like that; the hours it catches are reporting errors (EIA shows 262,651 MW for noon on
July 24, 2020). It is applied to every year alike.
"""
import argparse
import csv
import io
import pathlib
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "content" / "market"
BASE = "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_{kind}_{y}_{h}.csv"
ZONES = ("AEP", "ATSI", "DAY", "DEOK")
SPIKE = 0.15
ZONES_FROM = 2022          # official zone loads at the peaks are compared from this summer on


def num(s):
    try:
        v = float(s.replace(",", ""))
    except ValueError:
        return None
    return v if v > 0 else None


def read(kind, y, h):
    """{(date, hour): {column: MW}} for PJM, June to September."""
    out = defaultdict(dict)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(BASE.format(kind=kind, y=y, h=h), timeout=120) as r:
                t = io.TextIOWrapper(r, "utf-8-sig")
                head = next(csv.reader([t.readline()]))
                for row in csv.reader(line for line in t if line.startswith("PJM,")):
                    d = datetime.strptime(row[1], "%m/%d/%Y").date()
                    if not 6 <= d.month <= 9:
                        continue
                    k = (d, int(row[2]))
                    if kind == "BALANCE":
                        for name, col in (("act", "Demand (MW)"), ("fc", "Demand Forecast (MW)")):
                            v = num(row[head.index(col)])
                            if v:
                                out[k][name] = v
                    elif row[3] in ZONES:
                        v = num(row[4])
                        if v:
                            out[k][row[3]] = v
            return out
        except OSError:
            if attempt == 2:
                raise
            out.clear()
    return out


def despike(hours, name, rejected):
    """Remove impossible single-hour jumps from one series, in place."""
    keys = sorted(k for k in hours if name in hours[k])
    bad = []
    for a, b, c in zip(keys, keys[1:], keys[2:]):
        if a[0] != b[0] or b[0] != c[0] or c[1] - a[1] != 2:
            continue
        mid = (hours[a][name] + hours[c][name]) / 2
        if abs(hours[b][name] - mid) / mid > SPIKE:
            bad.append((abs(hours[b][name] - mid) / mid, b, mid))
    # a spike also distorts its neighbours' averages, so take the worst first and re-test the rest
    gone = set()
    for _, k, mid in sorted(bad, reverse=True):
        near = [(k[0], k[1] - 1), (k[0], k[1] + 1)]
        if any(n in gone for n in near):
            continue
        rejected.append([k[0], k[1], name, round(hours[k][name]), round(mid)])
        del hours[k][name]
        gone.add(k)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from", dest="first", type=int, default=2016)
    ap.add_argument("--to", dest="last", type=int, default=date.today().year if date.today().month > 9 else date.today().year - 1)
    a = ap.parse_args()
    if a.first != 2016:
        print("note: only these summers are written; the committed files start in 2016")
    jobs = [("BALANCE", y, h) for y in range(a.first, a.last + 1) for h in ("Jan_Jun", "Jul_Dec")]
    jobs += [("SUBREGION", y, h) for y in range(max(a.first, ZONES_FROM), a.last + 1) for h in ("Jan_Jun", "Jul_Dec")]
    with ThreadPoolExecutor(6) as ex:
        got = dict(zip(jobs, ex.map(lambda j: read(*j), jobs)))
    OUT.mkdir(parents=True, exist_ok=True)
    rejected, daily, zone_rows = [], [], []
    for y in range(a.first, a.last + 1):
        hrs = {**got[("BALANCE", y, "Jan_Jun")], **got[("BALANCE", y, "Jul_Dec")]}
        despike(hrs, "act", rejected)
        days = defaultdict(lambda: {"act": {}, "fc": {}})
        for (d, h), v in hrs.items():
            for n in v:
                days[d][n][h] = v[n]
        for d in sorted(days):
            f, x = days[d]["fc"], days[d]["act"]
            fh, xh = max(f, key=f.get) if f else "", max(x, key=x.get) if x else ""
            daily.append([d, round(f[fh]) if f else "", fh, round(x[xh]) if x else "", xh, len(f), len(x)])
        if y < ZONES_FROM:
            continue
        z = {**got[("SUBREGION", y, "Jan_Jun")], **got[("SUBREGION", y, "Jul_Dec")]}
        peak_hour = {r[0]: r[4] for r in daily if r[0].year == y and r[4]}
        for name in ZONES:
            despike(z, name, rejected)
            best = defaultdict(lambda: (0, 0))
            for (d, h), v in z.items():
                if v.get(name, 0) > best[d][0]:
                    best[d] = (v[name], h)
            for rank, d in enumerate(sorted(best, key=lambda q: -best[q][0])[:10], 1):
                at = z.get((d, peak_hour.get(d)), {}).get(name)
                zone_rows.append([y, name, rank, d, best[d][1], round(best[d][0]), peak_hour.get(d, ""), round(at) if at else ""])
    for fn, head, rows in (
        ("pjm_daily_peaks.csv", ["date", "forecast_peak_mw", "forecast_hour_ending", "actual_peak_mw", "actual_hour_ending", "forecast_hours", "actual_hours"], daily),
        ("ohio_zone_peaks.csv", ["summer", "zone", "rank", "date", "hour_ending", "zone_peak_mw", "pjm_peak_hour_ending", "zone_mw_at_pjm_peak"], zone_rows),
        ("rejected_hours.csv", ["date", "hour_ending", "series", "reported_mw", "neighbour_average_mw"], sorted(rejected)),
    ):
        with open(OUT / fn, "w", newline="\n", encoding="utf-8") as fh:
            w = csv.writer(fh, lineterminator="\n")
            w.writerow(head)
            w.writerows(rows)
        print(f"{fn}: {len(rows)} rows")


if __name__ == "__main__":
    main()
