# Oromia polio SIA round 2: interactive GIS (Regional EOC)

An interactive map system for Oromia, round 2 (nOPV2 + bOPV, from 25 Dec 2026).
It reads the data straight from the public campaign dashboard
(https://ephi-ps.github.io/epsdv/, repo `ephi-ps/epsdv`, file `index.zip`), so it uses the
same numbers the dashboard shows and needs no separate data entry.

There are two builds of the same map, one in **Python (folium)** and one in **R (leaflet)**.
They share the front end (`app/ogis.js`, `app/ogis.css`), so both give the same page.
Pick one and use it alone.

```
oromia_r2/
├─ config/
│  ├─ indicators.json              indicators, colour classes, thresholds, help text  (edit me)
│  └─ woreda_crosswalk_oromia.csv  276 dashboard woredas -> 190 map polygons          (edit me)
├─ app/ogis.js, ogis.css           the interactive front end (shared by R and Python)
├─ python/build_data.py            dashboard -> data/ogis_data.json
├─ python/build_map.py             data/ogis_data.json -> HTML page (folium)
├─ R/build_data.R                  same as above, in R
├─ R/build_map.R                   same as above, in R (leaflet + htmlwidgets)
├─ tools/crosswalk.py              re-creates the crosswalk CSV (only if the woreda list changes)
├─ .github/workflows/              deploy-python.yml  OR  deploy-r.yml (keep only one)
└─ requirements.txt                Python packages
```

## What the map shows

| Group | Indicator | Colours |
|---|---|---|
| Readiness | Vaccine delivered, % of allocation (bOPV + nOPV2 vials) | below 50% red, 50–90% amber, 90% and above green |
| Readiness | Vials allocated · teams planned | light to dark |
| Readiness | Supply hub catchment (Adama, Nekemte, Jimma, A.A-1, A.A-2, Negele Borena, Hawassa…) | one colour per hub |
| Coverage | Daily coverage: children vaccinated that day ÷ that day's target (total target ÷ 4) | below 80% red, 80–99% amber, 100% and above green |
| Coverage | Cumulative coverage: children vaccinated so far ÷ total target, compared with the expected curve for that day (25/50/75/95/100%) | more than 15 points behind red, behind amber, on track green |
| Children vaccinated | Number vaccinated that day · number vaccinated cumulative (graduated fill) | 5 classes, each holding a fifth of the woredas for the chosen day |
| Quality | Teams supervised, % of planned | below 25% red, 25–50% amber, 50% and above green |
| Quality | Independent monitoring, missed in-house and out-of-house % | below 5% green, 5–10% amber, 10% and above red |
| Quality | Wastage % · refusals · zero-dose children found · under-immunized children found | thresholds in `indicators.json` |
| Alerts | AFP cases and AEFI cases reported by teams (cumulative), plus alert markers on every map | any case = coloured; markers show the count per area |
| Action | Dashboard priority level (1–4) and its action text | level 1 dark red to level 4 green |

What you can do on the page:
- Choose the indicator and the day (Day 1–4, Mop-up 1–2).
- Filter to one zone: the map zooms in and the other zones are dimmed.
- Search for a woreda by name. Dashboard names work too, such as town and kebele units.
- Use the legend: each class shows its count, and hovering over a class highlights those woredas.
- Use the **Needs attention first** list: it shows the 12 worst areas for the chosen indicator and day. Click one to zoom to it.
- Click any area for its panel. It shows a small table: vaccinated against target for the day and cumulatively, zero-dose and under-immunized children found and how many were vaccinated, and AFP / AEFI alerts. Below that: zone, number of health facilities, the action for that day, a day-by-day trend line (coverage shows the expected curve as a dashed line), every indicator with its colour, and the dashboard woredas inside the area.
- Copy a link: the address keeps the indicator, day, zone and selected area. Paste it in a WhatsApp or Telegram message and the other person opens the same view.
- Switch the basemap (light grey, OpenStreetMap or satellite), show or hide labels, go fullscreen, or use your location.
- Phones: the control panel folds into a bar at the bottom.
- Oromia woredas not in round 2 show in grey.

**Days not reported yet stay empty.** The dashboard repeats the latest cumulative figures on future days. The build only shows days that have actually been reported, so Day 2 stays blank until Day 2 data arrives.

**Before 25 Dec** the dashboard has no daily results, so the coverage, quality and action layers show "No data" and a *Pre-campaign* badge. The readiness layers already work.
`demo.html` uses **simulated** numbers to show how the campaign layers will look. It carries a yellow "DEMO DATA" badge, and its numbers must not be used for decisions.

### How dashboard woredas become map areas
The dashboard lists 276 Oromia woredas. They become 190 OCHA (2025) polygons:
- Each town goes to its own town polygon.
- The 36 Shaggar City units go to the whole Shager City polygon.
- Values are combined per polygon:
  - Coverage, monitoring and wastage: averaged, weighted by planned teams.
  - Refusals and zero-dose: added up.
  - Supervision: supervised teams ÷ planned teams.
  - Priority: the most urgent level.

The full mapping is in `config/woreda_crosswalk_oromia.csv`. The `match` column says how each woreda was matched (exact, city polygon, override, fuzzy).

## Run it on your computer

**Python** (3.10 or newer)
```bash
pip install -r requirements.txt
python python/build_data.py                 # downloads the dashboard, writes data/ogis_data.json
python python/build_map.py                  # writes site/python/index.html (open it in a browser)
python python/build_data.py --demo --out data/ogis_data_demo.json
python python/build_map.py --data data/ogis_data_demo.json --out site/python/demo.html
```

**R** (4.2 or newer; RStudio is fine)
```r
install.packages(c("jsonlite", "sf", "leaflet", "htmlwidgets", "htmltools"))
```
```bash
Rscript R/build_data.R                      # writes data/ogis_data.json
Rscript R/build_map.R data/ogis_data.json site/r/index.html
```
You need pandoc for a single self-contained file. RStudio already includes it. Without pandoc, the page comes with a `_files` folder next to it.

If the download is blocked on your network, download `index.zip` from the epsdv repo yourself and run the build with `--zip path/to/index.zip`.

## Put it online (GitHub Pages, like the campaign dashboard)

1. Create a repo, for example `ephi-ps/oromia-r2-gis`, and push this folder to it.
2. In `.github/workflows/`, **delete one of the two files**:
   - keep `deploy-python.yml` for the Python build,
   - keep `deploy-r.yml` for the R build.
3. In the repo, open Settings → Pages → Source and choose **GitHub Actions**.
4. Push, or run the workflow by hand from the Actions tab ("Run workflow").

The site will be at `https://<org>.github.io/<repo>/`, with the demo at `/demo.html`.

The workflow rebuilds **every 2 hours** from the live dashboard, so the map follows the dashboard without anyone touching it.
- To change how often it runs, edit the `cron` line. It uses UTC time: `15 */2 * * *` means minute 15 of every second hour. During the campaign, `15 * * * *` runs it every hour.
- The repo must be public for free Pages, the same as epsdv.

## Changing things

- **Thresholds and colours**: edit `config/indicators.json`, for example the `breaks` of `imOut` or the `colors`, then rebuild. No code changes are needed.
- **A woreda on the wrong polygon**: correct `map_pcode` / `map_name` for that row in `config/woreda_crosswalk_oromia.csv` and rebuild.
- **New woredas in the dashboard**: the build prints a warning for names it can't find. Add them to the CSV by hand, or add them to the `OVERRIDE` list in `tools/crosswalk.py` and run it again.
- **Point layers**: supervision, social mobilisation and monitoring GPS points appear on their own when the dashboard starts sending them (`points`, `smPoints`, `imPoints`).

## R or Python?

Both give the same page from the same data. The difference is what your team will maintain.

| | Python (folium) | R (leaflet) |
|---|---|---|
| Page size | ~0.6 MB | ~1.1 MB (libraries embedded) |
| GitHub Actions build | ~1 minute, simple install | 4–6 minutes (installs sf / GDAL) |
| Choose it if | you want the lightest and most robust automatic refresh | your EOC data team works in R / RStudio and will change the scripts |

If nobody on the team has a preference, use **Python** for the deployed site and keep the R version for training and local analysis.
