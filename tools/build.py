"""One command to rebuild the Ohio Data Center Buildout site.

  python tools/build.py                 # content + src + dist (fast; uses cached geodata)
  python tools/build.py --geo           # also reprocess map layers from tools/raw
  python tools/build.py --fetch         # also re-download all public geodata first (slow)
  python tools/market_fetch.py          # re-download the load data behind /grid/ (once a year, after PJM posts its peaks)
  python tools/build.py --check         # then run the text checks (plain_checks)
  python tools/build.py --prod --site-url https://ohio-datacenter.jakepercy.com/   # production build (indexable; also writes robots.txt, sitemap.xml, llms.txt)

Every successful build ends by refreshing dist/ (exactly what gets deployed, built from src/).

Visual/perf/a11y checks need the preview server: python tools/serve.py, then
  python tools/checks/shots.py · story_shots.py · a11y.py · perf.py · legacy_parity.py
"""
import pathlib
import subprocess
import sys

TOOLS = pathlib.Path(__file__).resolve().parent
PY = sys.executable


def run(*args):
    print("\n$", " ".join(str(a) for a in args[1:]))
    r = subprocess.run(args, cwd=TOOLS.parent)
    if r.returncode:
        sys.exit(r.returncode)


def main():
    a = sys.argv[1:]
    if "--fetch" in a:
        run(PY, TOOLS / "fetch.py", "--force")
    if "--fetch" in a or "--geo" in a:
        run(PY, TOOLS / "geo.py")
    run(PY, TOOLS / "build_content.py")
    site_args = [x for x in a if x in ("--prod",)]
    if "--site-url" in a:
        site_args += ["--site-url", a[a.index("--site-url") + 1]]
    run(PY, TOOLS / "market_build.py")
    run(PY, TOOLS / "build_site.py", *site_args)
    if "--check" in a:
        run(PY, TOOLS / "checks" / "plain_checks.py")
        run(PY, TOOLS / "checks" / "freshness.py")   # notes only (stale stamps, just-passed dates); never fails the build
        if "--prod" not in site_args:
            # llms.txt is production-only, so this staging build wrote none. Prove the next --prod build can: a dry run that
            # writes nothing and only warns, so a prod-only problem never blocks the staging dist/.
            print("\n$ python tools/llms.py --check")
            if subprocess.run([PY, TOOLS / "llms.py", "--check"], cwd=TOOLS.parent).returncode:
                print("WARNING: the next production build will stop on llms.txt (reason above). Fix tools/templates/llms.txt.tpl or tools/llms.py.")
    run(PY, TOOLS / "dist.py")   # last, so a failed check leaves the previous dist/ untouched
    if "--check" in a:
        run(PY, TOOLS / "checks" / "test_dist_strip.py")   # dist.py rewrites our JS (drops // lines); prove it still parses
    print("\nBuild complete: dist/ is ready" + (" (production: robots.txt, sitemap.xml and llms.txt included)." if "--prod" in site_args else "."))


if __name__ == "__main__":
    main()
