# Ohio Data Center Buildout: instructions for Claude

Static site at `https://ohio-datacenter.jakepercy.com/`, one of Jake Percy's dashboards. A merge to `main` deploys it.

## Building
- After any change to `content/`, `tools/templates/`, `src/js|css|img|fonts`, the archived `index.html` or map data, run
  `python tools/build.py --prod --site-url https://ohio-datacenter.jakepercy.com/ --check` and commit the regenerated `src/`.
- Always build with `--prod --site-url`. Without them the page is marked `noindex` and has no `llms.txt`; the deploy workflow refuses that build.
- `dist/` is generated and ignored by git. The deploy workflow rebuilds it from `src/` with `python tools/dist.py`. Never edit it by hand.
- Before saying you are done: `python tools/dist.py --check` must print "dist/ matches src/".
- The preview server (`python tools/serve.py`) and the browser checks use `dist/`, so rebuild before running them.

## Facts
- Edit facts only in `content/*.yaml` (Analyst prose in `content/evidence/*.html`).
- Grid & capacity page (`/grid/`): published PJM figures go in `content/market/market.yaml` with a source; everything else is computed by `tools/market_build.py`, which stops the build if a figure fails a cross-check. Never type a computed number into the template.
- The peak-day rule is locked for summer 2027 (99% and 92%, season start 140,343 MW, set Dec 27, 2026). Do not retune it before that summer is scored, and publish the result either way.
- An edit to evidence prose is also made in the archived `index.html`, so `tools/checks/legacy_parity.py` keeps passing.
- Never give a project a megawatt value without a basis. An unknown figure stays `value: null, basis: none`.
- `data_as_of` and the `pane_verified` stamps move only when that layer was really re-checked.
- Never publish a vote result or a decision before it is official, and stay neutral on every ballot measure.
- The scenario odds and the stance change only when the owner has reviewed them.

## Repo rules
- Issue first: a problem gets a GitHub issue, then a fix on a short branch and a pull request that says `Fixes #N`. The owner merges.
- Issue, pull request and commit text is public: no private notes, local paths or personal details.
- No `Co-Authored-By` trailer in commits.
