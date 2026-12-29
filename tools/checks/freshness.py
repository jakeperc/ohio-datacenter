"""Freshness report: how old the page's "as of" stamps are, and which key dates have just passed.

  python tools/checks/freshness.py            # report only (build.py --check runs this)
  python tools/checks/freshness.py --strict   # exit 1 if anything is flagged

Warnings only by default, so an aging stamp never blocks an upload. Why it exists: once a date in content/dates.yaml
passes, the page greys it out by itself, but the words around it ("Trenton votes Nov 3") do not change. A date that
passed recently is a reminder to reread that wording (past tense, results pending).
"""
import datetime as dt
import hashlib
import json
import pathlib
import sys

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[2]
CONTENT = ROOT / "content"
AS_OF_DAYS = 30        # page-level data_as_of older than this: time for a refresh pass
PANE_DAYS = 120        # a layer's "verified" stamp older than this
RECENT_PAST_DAYS = 45  # key dates that passed within this window: check the wording around them


def stills_key():
    """What the still pictures show, as a fingerprint: every project's place, size, status and name, and each chapter's scene.
    tools/posters.py saves it next to the pictures it makes."""
    c = json.loads((ROOT / "src" / "data" / "content.json").read_text(encoding="utf-8"))
    shown = [[[p["id"], p["name"], p.get("x"), p.get("y"), p["status"], p["mw"]["value"], p["mw"]["basis"], (p.get("acres") or {}).get("value")] for p in c["projects"]],
             [[ch["id"], ch["scene"]] for ch in c["story"]["chapters"]], c["scenarios"]["scenarios"]["base"]["zone"]]
    return hashlib.sha256(json.dumps(shown, sort_keys=True).encode()).hexdigest()[:16]


def day(s):
    return dt.date.fromisoformat(str(s)[:10])


def main(today=None):
    today = today or dt.date.today()
    meta = yaml.safe_load((CONTENT / "meta.yaml").read_text(encoding="utf-8"))
    dates = yaml.safe_load((CONTENT / "dates.yaml").read_text(encoding="utf-8"))["dates"]
    flags = []

    age = (today - day(meta["data_as_of"])).days
    print(f"  data_as_of {meta['data_as_of']} ({age} days old)")
    if age > AS_OF_DAYS:
        flags.append(f"data_as_of is {age} days old (> {AS_OF_DAYS}); a refresh pass is due (content/meta.yaml)")
    for pane, stamp in sorted((meta.get("pane_verified") or {}).items(), key=lambda kv: str(kv[1])):
        a = (today - day(stamp)).days
        print(f"  {pane:<9} verified {stamp} ({a} days)")
        if a > PANE_DAYS:
            flags.append(f"{pane} last verified {stamp}, {a} days ago (> {PANE_DAYS})")

    for d in dates:
        ago = (today - day(d["d"])).days
        # Add  rechecked: 'YYYY-MM-DD'  to a dates.yaml entry once its wording reads right after the date; that clears the note.
        if d.get("rechecked") and day(d["rechecked"]) >= day(d["d"]):
            continue
        if 0 < ago <= RECENT_PAST_DAYS:
            flags.append(f"key date {d['show']} ({d['chip']}) passed {ago} days ago: reread its text in dates.yaml and "
                         "any story/project wording that mentions it")
    upcoming = [d for d in dates if day(d["d"]) >= today]
    if not upcoming:
        flags.append("no upcoming key dates left: 'What happens next' shows only past items")

    if (ROOT / "tools" / "stills.sum").read_text(encoding="utf-8").strip() != stills_key():
        flags.append("the still pictures show older project data: run tools/checks/story_shots.py, then tools/posters.py")

    for f in flags:
        print("  NOTE:", f)
    print(f"Freshness: {len(flags)} note(s)." if flags else "Freshness: OK.")
    return 1 if flags and "--strict" in sys.argv else 0


if __name__ == "__main__":
    sys.exit(main())
