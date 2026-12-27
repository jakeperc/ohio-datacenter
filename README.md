# Ohio Data Center Buildout

**Live: [ohio-datacenter.jakepercy.com](https://ohio-datacenter.jakepercy.com/)**

Where Ohio's data centers are going, where the power comes from, and what it means for southwest Ohio: a plain-language story and an interactive 3D map built from public EIA, HIFLD, Census, USGS and EPA data.

By [Jake Percy](https://jakepercy.com/).

## How to read it

- **Two reading modes.** Plain is a scroll story for a general reader. Analyst is a 3D map explorer above an evidence library.
- **Two separate pages.** [Grid & capacity](https://ohio-datacenter.jakepercy.com/grid/) tests a rule for spotting PJM's five summer peak hours a day ahead, tracks demand response in Ohio's four utility zones, and works through what cutting load is worth. [Bitcoin mining](https://ohio-datacenter.jakepercy.com/mining/) turns a hashprice into a breakeven power price.
- **A tower is a data center.** Its height is its electricity use in megawatts, and its fill shows how sure that figure is. A project with no known figure is drawn as a ring, never as an estimated tower.
- **Scenario percentages are analytic estimates**, not sourced figures. The page takes no position on any local vote.
- **Nothing is fetched live.** Every figure is dated at build time, and each evidence layer shows when it was last verified.

## Build

```
python -m venv .venv
.venv/Scripts/pip install -r tools/requirements.txt
python tools/build.py --prod --site-url https://ohio-datacenter.jakepercy.com/ --check
python tools/serve.py
```

The site is static: no server code, no tracking, no API keys. `tools/README.md` covers every command and check.

| Folder | What it holds |
|---|---|
| `content/` | The facts: project registry, story, dates, scenarios, evidence text. `content/market/` holds the load data and published PJM figures behind Grid & capacity |
| `src/` | The site: hand-written JS and CSS, plus the generated page and data |
| `tools/` | Build scripts, checks, and `sources.yaml` with every map layer's source, licence and caveats |
| `index.html` | The earlier single-file version, published at `/legacy/` as an archive |

## Publishing

A merge to `main` deploys to GitHub Pages through `.github/workflows/pages.yml`.

## License

Code is MIT. Text and compiled data are CC BY 4.0. Fonts, three.js and camera-controls keep their own licenses. See `LICENSE`.

## How it stays current

- Once a week a scheduled routine looks for changes: state law, utility and grid filings, auction results, votes, and project status. If something changed it drafts an update on a `refresh/<date>` branch; if nothing did, it pushes nothing.
- At least every three weeks it re-checks the facts in full, and only then moves the as-of date.
- A draft goes live only when the owner merges it. The routine may not change the scenario odds or the stance.
- `.github/workflows/freshness.yml` checks the live site every day and fails when its data is more than 30 days old.
