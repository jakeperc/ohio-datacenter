# Ohio Data Center Buildout — build tools

The site is built from `content/*.yaml` (facts), `content/evidence/*.html` (Analyst long-form) and `tools/raw/` (cached public geodata). The root `index.html` is the earlier single-file version (v6), kept as the archive at `/legacy/`.

## One-time setup
```
python -m venv .venv
.venv\Scripts\pip install -r tools\requirements.txt
```
The browser checks drive the installed Microsoft Edge through
Playwright (`channel="msedge"`), so no browser download is needed.

## Everyday commands
| Task | Command |
|---|---|
| **Rebuild everything after a content edit** (also refreshes `dist/`) | `python tools/build.py --check` |
| Refresh `dist/` from `src/` only / confirm it is current | `python tools/dist.py` / `python tools/dist.py --check` |
| Also reprocess map layers from `tools/raw/` | `python tools/build.py --geo` |
| Re-download all public geodata first (slow) | `python tools/build.py --fetch` |
| Production build (indexable, canonical URL, sitemap, `llms.txt`) | `python tools/build.py --prod --site-url https://ohio-datacenter.jakepercy.com/` |
| Preview the production-only `llms.txt` (writes nothing) / dry-run check | `python tools/llms.py` / `python tools/llms.py --check` |
| Fetch one source | `python tools/fetch.py transmission_hv` |
| Re-render the 22 lite-mode posters + OG image (after a scene/camera change) | `python tools/posters.py` |
| Update pinned three.js / camera-controls | `python tools/vendor.py` |
| Re-download the load data behind `/grid/` (once a year, after PJM posts its peaks; then add the new list to `content/market/market.yaml`) | `python tools/market_fetch.py` |
| Show the numbers `/grid/` is built from | `python tools/market_build.py --show` |
| Preview locally (no caching) | `python tools/serve.py` → http://127.0.0.1:8780/ |

## Checks
`build.py --check` runs the text checks. The rest need `python tools/serve.py` running in another window.

| Check | Command | Passes when |
|---|---|---|
| Plain words, acronyms, claim tracing | `python tools/checks/plain_checks.py` | ≤2,500 words; every acronym explained; every number traces to a source key |
| Shipped JS still parses | `python tools/checks/test_dist_strip.py` | `dist.py` drops whole-line `//` comments from `src/js/`; this unit-tests that and runs `node --check` on every `dist/js` file (skipped without Node) |
| Freshness (notes only, never fails) | `python tools/checks/freshness.py` (`--strict` to fail) | Notes `data_as_of` > 30 days, a `pane_verified` stamp > 120 days, and key dates that passed in the last 45 days (reread their wording; then add `rechecked: 'YYYY-MM-DD'` to that `dates.yaml` entry to clear the note, it is not shipped) |
| Analyst views render | `python tools/checks/shots.py` | canvas not blank at 1440×900, 768×1024, 390×844 → `tools/out/shots/` |
| Every story chapter renders | `python tools/checks/story_shots.py` (`--only=ceiling`) | 11 chapters × desktop + phone → `tools/out/story/` |
| Accessibility | `python tools/checks/a11y.py` | axe-core WCAG 2.1 A/AA: 0 violations in both modes, both sizes |
| Evidence text matches the live page | `python tools/checks/legacy_parity.py` | every section similarity ≥ 0.97 (catches drift if the live page was edited) |
| Performance budgets | `python tools/checks/perf.py` | phone profile (4× CPU, ~4G): LCP ≤ 2.5 s, CLS < 0.05, JS ≤ 260 KB gz, fonts ≤ 120 KB, data ≤ 250 KB gz, 0 frames while idle. Also prints exact JS bytes and the bytes left before the JS budget fails (about 3.7 KB on Nov 9, 2026, after `dist.py` began dropping whole-line `//` comments from `src/js/`) |
| Print | `python tools/checks/print_check.py` | Plain prints the handout on ≤ 2 pages; Analyst prints the evidence library; the 3D stage never prints → PDFs in `tools/out/print/` |
| llms.txt would build (production-only file) | `python tools/llms.py --check` (`build.py --check` also runs it, warn-only) | every sentence the template quotes is on the page; ASCII; under 10 KB; links and anchors resolve; writes nothing |

Last full run (Nov 19, 2026): all green. Plain 1,781 words, grade 7.1. Phone profile: LCP 2.4 s, CLS 0.002, 3D ready 6.1 s; JS 257 KB (3,682 bytes headroom), data 236 KB, fonts 117 KB. a11y 0 violations; legacy parity >= 0.978 in every section. Plain print 2 pages, Analyst 34 pages. `serve.py` gzips like a real host, so timings match production transfer sizes.

## Where things live
- `dist/` — **generated, not in git**: the exact files that get deployed. Nothing in here is needed to rebuild.
- `src/` — the site's own files: hand-written `js/`, `css/`, `fonts/`, plus generated `index.html`, `data/`, `img/`, `vendor/`. `dist/` is built from it.
- `tools/serve.py` and the browser checks serve/measure `dist/`, so they test what actually gets deployed.
- `content/projects.yaml` — **the** project registry (map towers, ledger, inspector, story labels and the handout all read it).
  `mw.basis` and `location.precision` drive how honestly each project is drawn.
- `content/story.yaml` — the 11 Plain chapters: caption, alt text, sources, and the camera/layers each chapter shows.
- `content/regions.yaml` — which counties count as "southwest Ohio"; utility territory groupings; sub-area zones.
- `content/evidence/*.html` — Analyst evidence library sections (ported from the v6 page). `mining.html` is rendered on its own page, `/mining/`.
- `content/market/` — the Grid & capacity page: EIA load reduced to CSV by `tools/market_fetch.py`, and PJM figures in `market.yaml`. `tools/market_build.py` computes `src/data/market.json` and the download files.
- `tools/templates/grid.html.j2`, `mining.html.j2` — the two separate pages; `_head` and `_top` are their shared parts. They do not load the 3D map.
- `tools/sources.yaml` — every map layer's source URL, licence, period and caveats.
- `tools/templates/llms.txt.tpl` + `tools/llms.py` — the plain-text description for AI readers (`llms.txt`). **Production builds only**; see "llms.txt" below.
- `src/data/geo/manifest.json` — generated: per-layer source, retrieval date, sha256, processing, caveats.
- `tools/out/` — scratch outputs (legacy extraction, processed GeoJSON in km, screenshots, print PDFs). Safe to delete, except `counties.km.geojson`: the build checks project locations against it.

## Rules
- Edit facts only in `content/*.yaml` (and `content/evidence/*.html` for Analyst prose); the build validates them and fails loudly on a bad edit.
- Never give a project a megawatt value without a basis (`disclosed`, `reported`, `requested`, `planned`, `floor`, `filing`).
- Unknown MW stays `value: null, basis: none` — the map draws a ring, not a tower.
- An edit to evidence prose is also made in the archived `index.html`, so the parity check keeps passing.

## llms.txt (production builds only)
`llms.txt` is a short plain-text description of the page for AI readers, most of which run no JavaScript: what it is, how to read the map, what not to conclude, where the data is, how to link to a view. The hub file (`jakepercy.com/llms.txt`) links to it.
- **Production only.** `python tools/build.py --prod --site-url https://ohio-datacenter.jakepercy.com/` writes `src/llms.txt` and adds its two pointers to `index.html`: a `<link rel="alternate">` in `<head>` and a `<noscript>` line at the top of the story text (neither shows for a visitor who runs scripts). A staging build writes none of them and deletes a stale `src/llms.txt`, because the staging page is `noindex` and must never link a file that is not there. `dist.py` skips `llms.txt` for staging, and `dist.py --check` fails if `index.html` points at an `llms.txt` that is not shipping, or the reverse.
- **Where the words live.** Prose: `tools/templates/llms.txt.tpl`. Everything that can change (counts, dates, labels, section titles, layer ids, the legend, the chapter list) is read by `tools/llms.py` from `src/data/content.json`, the geodata manifest, the built page and `src/js`, so the template carries no number that can go stale. The "Current state" block is stamped with `meta.data_as_of`; it is dropped, with a warning, if that data is odd. Hook: `tools/build_site.py`, beside the production `robots.txt`/`sitemap.xml` writes.
- **Quote check.** Every quoted sentence of 30 or more characters in the template must be on the built page (`index.html` text or `src/js`). Reword a page sentence and the production build stops and names the quote to update. `build.py --check` runs the same checks as a dry run in staging; there it only warns, and writes nothing. Preview: `python tools/llms.py`.
- **Changing the page.** A label, scale, legend line or section title that the generator reads needs no template edit. Changing what the page says about a caveat, or what a view is, means updating the template.
- **Limits.** ASCII only and under 10 KB (the build checks both). No scenario figure, assessment stance or ballot detail: those change with events, so the file links `data/content.json` instead of repeating them. `plain_checks.py` does not read `llms.txt`.
- **The other side.** The author's home site links to this file and checks its opening summary against its own list.

## Deploy
A merge to `main` deploys. `.github/workflows/pages.yml` runs `dist.py` on `src/`, confirms it is the production build for `ohio-datacenter.jakepercy.com`, and publishes `dist/` to GitHub Pages.

1. Edit, then `python tools/build.py --prod --site-url https://ohio-datacenter.jakepercy.com/ --check`.
2. Run the browser checks above.
3. Commit the change together with the regenerated `src/`, on a branch, and open a pull request.

- The build archives the root `index.html` at `/legacy/` (noindex, with a banner). Old anchors such as `#signals`, and `?view=analyst` and `?view=plain`, are handled by the current page.
- The browser checks take a base URL as their first argument, so they can run against the live site: `python tools/checks/perf.py https://ohio-datacenter.jakepercy.com/`.
- Not automated: iPhone Safari, Android Chrome and desktop Firefox. Scroll the story, switch to Analyst, tap a tower, search "Hamilton", open a copied deep link, and print.
- **Rollback:** revert the commit on `main`; the revert deploys.
