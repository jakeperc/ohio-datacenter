# Ohio Data Center Buildout

> Where Ohio's data centers are going, where the power comes from, and what it means for southwest Ohio: a plain-language story and an interactive 3D map built from public EIA, HIFLD, Census, USGS and EPA data. Scenario percentages are analytic estimates, not sourced figures, and its author, Jake Percy, takes no position on any local vote.

**What it shows.** One page, two reading modes. Plain, the default for a first visit, is a scroll story titled "Ohio's data-center boom, and where southwest Ohio stands", then questions and answers and a calculator for the supply part of a Duke Energy Ohio bill. Analyst is a 3D map explorer (layers, filters, search, an inspector) above an evidence library. The story, the Q&A and the evidence text are in the page's HTML; the map, charts, ledger rows, scenario assumptions, watchlist and calculators are drawn by JavaScript from the data files.

**How to read it.** Each tower is a data center; its height is its electricity use in megawatts (MW) on one scale for all of them ({{scale}}); the chapter "ceiling" uses its own scale and says so on screen. The fill shows how sure the MW figure is ({{legend}}); a ring has no height. Tower color is status ({{statusMap}}). Each registry entry has a location precision ({{precisionCodes}}), and the Analyst inspector shows "Location: <precision>" unless it is exact. Where the page shades sub-areas by odds, its glossary says: "{{oddsText}}" The page labels this estimative language "ICD-203".

**Do not conclude.** The page calls its scenario percentages "analytic estimates, not sourced figures" and its cases "estimates, not official forecasts". The percentages estimate southwest Ohio's share of Ohio's data-center electricity use in the early 2030s; the figures are under scenarios in content.json, and this file does not repeat them. A tower's height is the MW figure the registry holds for that project, with its basis shown; of the ledger the page says "No MW figures are estimated for undisclosed projects below." For an entry with no source list of its own, the Analyst inspector says "carried over from the v6 research base (see the Analyst evidence); primary links to be attached on re-verification." Operator names traced through news reporting are "reported, not confirmed" on the page. Of a power plant the inspector says "Plants feed the whole regional grid, not the building next to them", and of a power line "Shows where the wires are, not how much power flows". Of the bill figures the page says "Every projected figure is illustrative arithmetic, not a forecast".

**Data and freshness.** Everything is baked in at build time: nothing is fetched live and there is no API. The data the page loads comes only from its own folder: the JSON files below, binary .lyr map layers and a relief image. The as-of date is meta.data_as_of in content.json; its built field is only the build date. Each Five Layers pane shows its own "Layer last verified" date (meta.pane_verified); the manifest gives each map layer's retrieval date and data period.

@@current@@
**Current state (data as of {{asOf}}; treat as stale after {{staleDays}} days).** The registry (projects in content.json) has {{entryCount}} entries by kind: {{kindCounts}}. Of the {{dcCount}} data_center entries, {{dcMapped}} have a map location: towers (an MW figure) {{dcTowers}}, rings (no MW figure) {{dcRings}}; {{dcUnmapped}} have none and are not drawn. By mw.basis, all {{dcCount}}: {{basisCounts}}. Entries with no source list of their own: {{noSourceCount}} of {{entryCount}}. Southwest Ohio is {{swCount}} counties (regions.sw_ohio). The Plain story has {{chapterCount}} chapters ("#ch=<id>"): {{chapterList}}; then {{qaCount}} questions and answers ("#appendix"). Five Layers panes last verified: {{paneDates}}. Map layers retrieved {{retrieved}}; each has its own data period (data_period in the manifest), and some are older.
@@/current@@

**Author.** The page credits "Jake Percy, whose research focuses on Bitcoin. This page tracks data centers because they compete for the same electricity Bitcoin miners need. It takes no position on any local vote." jakepercy.com is the author's own site and lists this page among his dashboards (see the file linked under Related).

## Views

- [Plain story]({{site}}?view=plain): the default first view; "#ch=<id>" opens a chapter; "lite=1" shows still images instead of the 3D map
- [Analyst view]({{site}}?view=analyst): the map explorer; its state is written to the URL hash (#sel=, l=, z=, sc=, arr=, f=, b=, cam=) and the Copy link button returns it
- [One project on the map]({{site}}?view=analyst&sel={{exampleProject}}&layers=supply,transmission): "sel=" takes a project id from content.json, "layers=" takes layer ids ({{layerIds}}), "arr=lineup" lines the towers up by size

## Separate pages

- [Grid & capacity]({{site}}grid/): a tested rule for PJM's five summer peak hours, demand response by Ohio utility zone, a worked customer; results in [market.json]({{site}}data/market.json)
- [Bitcoin mining]({{site}}mining/): hashprice to breakeven power price

## Evidence library

- [{{title_scenario}}]({{site}}#scenario): three scenarios (Bypass, Base, Capture) for southwest Ohio's share of state data-center load in the early 2030s
- [{{title_layers}}]({{site}}#layers): Power, Gas, Fiber, Land & Water, Policy; one tab each, with a last-verified date
- [{{title_projects}}]({{site}}#projects): location, status and MW with its basis for each entry; "Load figures shown only where sourced"
- [{{title_zones}}]({{site}}#zones): five sub-areas, each with a likelihood chip and a watch note
- [{{title_institutions}}]({{site}}#institutions): an actor map grouped by the lever each pulls
- [{{title_rate}}]({{site}}#rate): a supply-cost illustrator for a Duke Energy Ohio household, and how data centers can reach a bill
- [{{title_signals}}]({{site}}#signals): triggers a visitor can mark Pending, Confirmed or Refuted (session-only: "no data is stored"), and a dated decision calendar
- [{{title_verify}}]({{site}}#verify): the primary source and search path for each kind of claim; "TO VERIFY" marks what could not be verified
- [Method and changelog]({{site}}?view=analyst#ev-notes): estimative-language legend, change log, known gaps

## Data

- [content.json]({{site}}data/content.json): all page content in one file (about {{contentKb}} KB). Keys: built, meta (data_as_of, pane_verified), regions, projects (the registry), terms, dates, scenarios, judgment (three Key Judgment texts; the watchlist marks a visitor sets choose which one shows), triggers, rates, cited, plain_legacy (the Q&A and bill copy, plus older copy not shown now), story (the Plain chapters), charts. A project has id, name, kind ({{kindMap}}), status (codes under How to read it), region, county_fips, location (precision, lat, lon), mw (value, basis), ledger, sources. mw.value is null exactly when mw.basis is none; mw.basis values are {{basisMap}}.
- [geo/manifest.json]({{site}}data/geo/manifest.json): provenance of the {{layerCount}} map layers: publisher, title, data period, query endpoint, retrieval date, licence, processing, caveats, sha256 of the shipped file.

## Related

- [Ohio Data Center Buildout]({{site}}): the dashboard
- [Jake Percy]({{hub}}): the author's own site and his other dashboards

## Optional

- [geo/plants.json]({{site}}data/geo/plants.json): the power plants drawn on the map, from {{plantsVintage}} ({{plantsCounts}}). Selection: {{plantsProcessing}}. x and y are km on the map projection, not latitude and longitude.
