"""Fail when the live site's data is too old. Standard library only.

  python tools/checks/live_age.py [--max-days 30]

Reads meta.data_as_of from the content.json the live site is serving, not from the repository, so it also
catches a refresh that was drafted but never merged. Run daily by .github/workflows/freshness.yml.
"""
import argparse
import datetime
import json
import urllib.request

URL = "https://ohio-datacenter.jakepercy.com/data/content.json"


def age_in_days(as_of, today):
    return (today - datetime.date.fromisoformat(as_of)).days


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-days", type=int, default=30)
    limit = ap.parse_args().max_days
    request = urllib.request.Request(URL, headers={"Cache-Control": "no-cache", "User-Agent": "freshness-check"})
    with urllib.request.urlopen(request, timeout=30) as response:
        as_of = json.load(response)["meta"]["data_as_of"]
    days = age_in_days(as_of, datetime.datetime.now(datetime.timezone.utc).date())
    print(f"Live data as of {as_of}: {days} days old (limit {limit}).")
    if days > limit:
        raise SystemExit(f"The live data is {days} days old, more than {limit}. Merge the open refresh, or run one.")
