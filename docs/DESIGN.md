# struckbyvehicle.ca — Design

Status: v1 design agreed December 2026; data schema v2 from January 2027 (section 5). Live at struckbyvehicle.ca since December 11, 2026. Everything described here is built: the data file, schema and validation, the home, map and about pages, the issue forms and approval workflow, the feed scanner, Bluesky posting, link previews, the GeoJSON and CSV exports, and the RSS feed. Last checked against the site on December 18, 2026.

This document describes what the site does, the data it publishes, and how incidents get from a news story into the dataset. The [README](../README.md) is the short public version.

## 1. Purpose

struckbyvehicle.ca is a public record of people struck by vehicles in Ottawa. It exists because:

- News coverage has reported 2026 as Ottawa's deadliest year.
- The mayor has ordered a study of dangerous intersections, and that study is not finished. Until it is, there is no easy public place to see how often this happens and where.

The site answers two questions at a glance: how long has it been since someone was last struck, and what has happened recently. A map shows roughly where.

Ottawa is the first city. The structure leaves room for others later.

## 2. Principles

1. **A person decides.** Software finds candidate stories. A human confirms every entry, including any that Claude pre-filled (section 6). An earlier fully automated attempt (Python, an LLM and a database) failed because news reports vary too much in how they describe location, victims and multiple injuries, and every run needed manual fixes.
2. **Maintainable from a phone.** Adding, approving and correcting entries all happen in GitHub issues, which work from a phone browser or share sheet.
3. **Minimal data.** Most reports carry little detail. The schema has four required fields, and a missing field means unknown.
4. **Link, don't copy.** We link to the original source and an archived snapshot. We never copy article text or photos.
5. **Privacy first.** No names, exact ages, exact addresses or precise coordinates, ever. A rough age as the news reports it ("a man in his 50s", "a teen", "a senior") is fine. Git history is permanent, so this is enforced before anything is committed.
6. **No hidden state.** No database. The data is a file in the repository, and git history is the audit trail.
7. **Prefer false alarms over misses.** The scanner is tuned to over-report. Rejecting a candidate costs seconds; a missed incident undermines the count.
8. **Be a light guest.** This is a volunteer project that runs on the generosity of free, public infrastructure: GitHub Pages and Actions, the Internet Archive's Wayback Machine, news RSS feeds, OpenStreetMap and Protomaps. So we build things that are light, portable and kind to those services. The scanner checks feeds every 4 hours, not every few minutes. Only stories we approve are sent to the Wayback Machine, never every candidate. The map is one small Ottawa-only file we host ourselves, rebuilt once a year instead of pulling tiles from someone else's server. Everything is plain files in one repository, so the site can move to another host if it has to.

## 3. Scope: what counts

An incident is logged when a vehicle strikes a person who is **not inside a motor vehicle** in Ottawa.

| Included (`mode`) | Examples |
|---|---|
| `pedestrian` | Walking, running, standing, in a crosswalk or not |
| `cyclist` | Bicycle riders |
| `e_bike` | E-bikes of any style, including moped-style ones: used whenever the report says e-bike |
| `micromobility` | E-scooters, mopeds and Vespa-style scooters, skateboards, similar |
| `mobility_device` | Wheelchairs, mobility scooters |
| `unknown` | The report doesn't say |

Excluded: motorcyclists, and occupants of cars, trucks or buses. People inside a building when a driver crashes into it are included, as `pedestrian` with `place: building`.

News stories rarely say which kind of e-bike someone rode, and Ontario's rules treat moped-style e-bikes as e-bikes, so `e_bike` goes by the report's word rather than a guess at the style. Until schema v2, e-bikes were part of `micromobility`; the 2026 entries were converted. Near-misses with no contact are excluded.

Every documented incident counts, at any location (road, parking lot, driveway, transit platform), with or without a reported injury. "Vehicle" includes cars, trucks, buses and trains.

Each incident has exactly one `mode`. If an incident involves people in different modes, choose the most specific mode that applies to the person struck and explain in `notes`.

Coverage starts **January 1, 2026**. The site states "Tracking since January 1, 2026".

## 4. Site

Static site on GitHub Pages, custom domain `struckbyvehicle.ca`. Cost is the domain only.

### Stack

- Plain HTML, CSS and vanilla JavaScript (ES modules). No framework, no bundler, no build step: GitHub Pages serves the repository as-is (`.nojekyll` turns off Jekyll).
- The map page uses MapLibre GL JS with a PMTiles file. Browser libraries are copied into `assets/vendor/`, not loaded from a CDN.
- Scripts and automation are Node.js only (no Python, Node 22 or later), with as few dependencies as possible: `ajv` for the schema and `@resvg/resvg-js` for images, both dev dependencies. Each workflow checks out the repository and runs `node scripts/<name>.js`; scripts call the GitHub API with `fetch` and the workflow's token.
- Data is one JSON file per city, validated against a JSON Schema.

### Repository layout

| Path | Content |
|---|---|
| `index.html` | Redirects `/` to `/ottawa/` |
| `CNAME`, `.nojekyll` | Custom domain for Pages; turns off Jekyll |
| `robots.txt`, `sitemap.xml` | Crawler rules and the list of pages (see *Search engines and analytics*) |
| `ottawa/index.html` | Ottawa home page |
| `ottawa/map/index.html` | Ottawa map page (its files are listed under *Map page*) |
| `ottawa/about/index.html` | Ottawa about page (static, no JavaScript apart from the visitor counter) |
| `assets/incidents.js` | Pure functions (days since, filtering, sorting, formatting) shared by the page and the tests |
| `assets/light.js` | Daylight, twilight or dark from the sun's position, for the `lighting_conditions` field; used by approval and the validator |
| `assets/app.js`, `assets/style.css` | Page rendering and styles |
| `ottawa/2026/` | 2026 in review page, with its timelapse video |
| `assets/year.js`, `assets/year-data.js` | Year in review rendering, and its pure counting functions (tested in `tests/year.test.js`) |
| `data/ottawa.json` | Ottawa incidents (live, public) |
| `data/ottawa.geojson` | GeoJSON copy of the mapped Ottawa incidents, built from `data/ottawa.json`; never edited by hand |
| `data/ottawa.csv` | CSV copy of the published Ottawa incidents, built from `data/ottawa.json`; never edited by hand |
| `ottawa/feed.xml` | RSS feed of the 50 newest published Ottawa incidents, built from `data/ottawa.json`; never edited by hand |
| `schema/incidents.schema.json` | JSON Schema for a city's incidents file |
| `scripts/validate.js` | Schema check plus rules a schema can't express |
| `tests/` | Node tests; `tests/fixtures/` holds clearly fake example data that is never published |
| `.github/workflows/validate.yml` | Runs `npm test` on every pull request and push to `main` |
| `.github/ISSUE_TEMPLATE/` | "Report an incident" and "Correct an incident" issue forms |
| `.github/workflows/approve-issue.yml` | Runs `scripts/approve-issue.js` when the owner adds the `approved` label |
| `scripts/issue-entry.js` | Pure functions that turn an issue form into an entry or a correction |
| `config/manual-archive.json` | Sites that block automatic Wayback snapshots; their archive links are made by hand |
| `.github/workflows/archive-sources.yml` | Runs `scripts/archive-sources.js`, which swaps placeholder archive links for real snapshots |
| `config/scanner.json` | Feeds the scanner reads, and its keyword lists |
| `.github/workflows/label-police.yml` | Adds the `police report` label to issues that link to an Ottawa Police release |
| `.github/workflows/scan-feeds.yml` | Runs `scripts/scan-feeds.js` every 4 hours; it opens a candidate issue for each new matching story |
| `.github/workflows/post-bluesky.yml` | Runs `scripts/post-bluesky.js` when `data/ottawa.json` changes on `main`; it posts new incidents to Bluesky |
| `.github/workflows/preview-image.yml` | Runs `scripts/preview-image.js`, which redraws the link preview image `assets/og/ottawa.png` and the pages' `og:` tags, and commits them to `main`. The image's font is in `scripts/fonts/` |
| `.github/workflows/geojson.yml` | Runs `scripts/build-geojson.js`, `scripts/build-csv.js` and `scripts/build-feed.js`, which rebuild `data/ottawa.geojson`, `data/ottawa.csv` and `ottawa/feed.xml`, and commits them to `main` |
| `.github/workflows/build-basemap.yml`, `.github/workflows/build-wards.yml` | Rebuild the map's base map file and ward boundaries (see *Map page*) |
| `.github/workflows/build-roads.yml` | Rebuild the road classes file (see *Road classes*) |

Relative links are used throughout, so the site also works from a `github.io` project URL before the custom domain is set.

### URLs

City paths use lowercase slugs, not subdomains.

| Path | Content |
|---|---|
| `/` | Redirects to `/ottawa` for now. Can become a city picker later. |
| `/ottawa` | Home page |
| `/ottawa/map` | Map page |
| `/ottawa/about` | About: why the name, why "traffic violence", how we count, how to report, related projects |
| `/ottawa/2026/` | Year in review |
| `/ottawa/#<id>` | One incident on the list, e.g. `/ottawa/#ott-2026-12-09-a` |
| `/ottawa/map/#<id>` | One incident on the map, with its popup open |
| `/ottawa/data/` | Data page: downloads and an explanation of every field |
| `/data/ottawa.json`, `/data/ottawa.geojson`, `/data/ottawa.csv` | The data, for download (linked from the Data page) |
| `/ottawa/feed.xml` | RSS feed of new incidents (linked from the Data page, and from every page's `<head>` for feed readers to find) |

Incident links are the permalinks used everywhere: on the site, in Bluesky posts and in the GeoJSON. Because they use `#`, they work on a static host with no server-side routing.

### Home page

- A large number: **days since the last documented person struck**, and the date of the most recent one. No tagline (a deliberate choice).
- **This year's totals:** people killed and people injured so far this year, counted as described under *Client-side computation*, with a short note on who is counted.
- **Recent incidents**, newest first: date, who was struck (with "N people" when more than one), severity if known, location (or "Location not reported"), a line of the schema v2 details the entry has (for example "5:42 p.m., dark · At a crossing · SUV driver, turning left · Driver charged: failing to yield to a pedestrian", from `incidentFacts()` in `assets/incidents.js`; map popups show the same line), notes, "Updated <date>" when corrected, and each source with its archived copy. The 25 most recent are shown, with a "Show all" button.
- Each incident shows its ID as a permalink and a **Copy link** button. Opening `/ottawa/#<id>` scrolls to and highlights that incident (showing the full list if needed). A link to an unverified, retracted or unknown ID shows a short notice instead.
- Footer: "Tracking since January 1, 2026", who is counted, and links to the about page, to reporting an incident or a correction (the README section), and to download the data.
- Without JavaScript, the page says so and links the raw data.

### Map page

Approximate incident locations. Incidents without coordinates appear in the list but not on the map.

The base map uses [Protomaps](https://protomaps.com/): a single map file covering only the Ottawa area, self-hosted on Pages, refreshed about once a year. No third-party tile service or API key.

- **Markers:** colour shows the outcome (killed, serious injuries, injured, not reported) and the symbol shows who was struck (pedestrian, cyclist, e-bike rider, e-scooter or moped rider, mobility device user, not reported).
- **Filters:** year (this year by default, or last year until this year has an incident on the map, so the map isn't empty in early January; or all years), who was struck, outcome, ward (see *Wards*) and type of road (see *Road classes*). Filters are kept in the address (`?year=all&mode=cyclist&severity=killed&ward=12&road=arterial`) so a filtered map can be shared. Choosing a ward outlines it and zooms to it. Month-only dates show under their year.
- **Clusters:** nearby markers group into a numbered circle when zoomed out and split apart as you zoom in. Incidents at the same spot never split, so tapping them lists them all.
- **Popup:** tapping a marker shows the date, outcome, who was struck, location, ward, notes, source links and the incident ID, which links to the entry on the list. A popup for one incident puts its ID in the address (`/ottawa/map/#<id>`), so it can be shared. Opening such a link widens the filters if they hide the incident, zooms to it and opens its popup; an incident without coordinates gets a notice linking to the list instead.
- **Light and dark:** the base map follows the device's light or dark setting.
- **Status line:** "N of M matching incidents are on the map", so incidents without coordinates aren't silently missing.
- **Unverified reports:** a "Show unverified reports (N)" checkbox under the filters, off by default and kept in the address as `?unverified=1`. When it's on, unverified entries with coordinates are drawn as hollow markers with a dashed ring in the outcome colour, under the documented ones, and follow the other filters. Their popups say they're unverified and not counted, the status line names them separately ("Also shown: 3 unverified reports, drawn hollow."), and the legend explains them. A link to an unverified report (`/ottawa/map/#<id>`) ticks the box by itself. They're never counted in any total; numbered cluster circles are the only place they mix in, when the box is ticked. Decided by David on 2026-12-29.
- **Credits:** OpenStreetMap and Protomaps, and the Open Government Licence – City of Ottawa line for the ward boundaries and road types.
- No heatmap for now.

How the pieces fit:

| File | What it is |
|---|---|
| `ottawa/map/index.html` | The page |
| `assets/map.js` | Map setup, layers, popups, filters |
| `assets/map-data.js` | Pure filtering and GeoJSON functions (tested in `tests/map.test.js`) |
| `assets/map-icons.js` | Marker colours and symbols (Material Icons, Apache 2.0) |
| `assets/vendor/` | MapLibre GL JS, PMTiles and Protomaps basemaps, copied from npm (see its README) |
| `assets/map/ottawa.pmtiles` | The base map file |
| `assets/map/fonts/`, `assets/map/sprites/` | Label fonts (Latin ranges only) and map icons from [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) |
| `config/basemap.json` | Area, zoom and size limit of the base map file |
| `assets/map/ottawa-wards.geojson` | Ottawa's ward boundaries, simplified (City of Ottawa open data) |
| `config/wards.json` | Where each city's ward boundaries come from |
| `assets/map/ottawa-roads.geojson`, `assets/roads.js` | Ottawa's road centrelines with the City's road classes, and the lookup that uses them |
| `config/roads.json` | Where each city's road classes come from |

**Refreshing the base map.** The *Build base map* workflow cuts the area in `config/basemap.json` out of the latest Protomaps daily build of OpenStreetMap and saves `assets/map/ottawa.pmtiles`. It runs every January 15, whenever `config/basemap.json` changes, or by hand from the Actions tab (*Run workflow*). On `main` it opens a pull request with the new file; on any other branch it commits to that branch. The file is about 30 MB at zoom 14 (the map stretches it for closer zooms). The workflow fails if it grows past `maxMegabytes` (90), well under GitHub's 100 MB file limit and Pages' 1 GB site limit. Each refresh adds a new copy to the repository history, which is fine at once a year.

**Wards.** The map has a ward filter when the city has a ward boundaries file. Wards are not stored in the data: the page works out each incident's ward from its `lat`/`lng`, so incidents without coordinates have no ward. Many incidents are mapped at intersections whose streets are the boundary, and coordinates are rounded to about 100 m, so an incident within 100 m of a neighbouring ward counts for both: it shows under either ward in the filter, and its popup names its own ward and says it is on the border with the other. A city without an entry in `config/wards.json` simply has no ward filter. The *Build ward boundaries* workflow downloads the boundaries named in `config/wards.json` from the city's ArcGIS service, simplified by the server to about 20 m, and saves them under `assets/map/`. It runs when that file or `scripts/build-wards.js` changes, or by hand; on `main` it opens a pull request. Ottawa's current wards (24, in force since the 2022 election) are the City's *Wards 2022-2026* layer. If the City redraws its wards, point `source` at the new layer and update `expectedCount`.

**Road classes.** Like wards, the class of road (freeway, arterial, major collector, collector, local) is never stored in the data. `assets/roads.js` works it out from the incident's `road` and `road_cross` names, matched within 250 m of its `lat`/`lng` against the City's *Road Centrelines* layer, which carries the official Transportation Master Plan / Official Plan classification. At an intersection (`at_intersection: true`) both roads are looked up and the higher class counts; otherwise only `road` counts. If a road that counts isn't found, the class is unknown rather than guessed. Provincial freeways (417, 416) are not in the City's layer, so `config/roads.json` lists them by name. NCC roads such as Queen Elizabeth Driveway are classed as the City classes them. The *Build road classes* workflow downloads the layer once (simplified by the server, about 2.7 MB) and saves it under `assets/map/`; it runs when `config/roads.json` or `scripts/build-roads.js` changes, each January, or by hand. The map's *Type of road* filter uses this; because the file is large (about 0.5 MB compressed), the page downloads it only when someone picks a road type or opens a link with `?road=`, and popups name the road type only after that. `node scripts/road-report.js [city] [year]` prints incidents by road class and lists the ones that didn't match. The posted speed and lanes fields in the City's layer are blank for nearly every road, so they aren't kept.

### Year in review page

One page per year at `/ottawa/<year>/`, linked from the home page under the yearly totals. It counts everything in the browser from `data/ottawa.json`, so corrections show up by themselves, and "so far" goes away once the year is over.

- **Totals** of people killed and injured, with a note that these are only the documented incidents. When the year has unverified reports, one more line gives their number, says they aren't counted, and links to the map with them shown.
- **Share buttons:** plain links to Bluesky, Mastodon, Facebook, Reddit and X with the text filled in, a Copy link button, and the phone's own share sheet where there is one. No scripts or trackers from those sites.
- **Month by month:** one square per person struck, with a table version. Below it, the average number of days per incident (days so far, or the whole year once it is over, divided by incidents), the day with the most people struck, and the longest stretch between incidents.
- **Who drivers struck**, by mode, and **ward by ward**, each ward linking to its filtered map. Border incidents count for each ward they touch, as on the map.
- **Timelapse video**, a file next to the page. It is rendered by hand, so it does not follow later corrections.
- Its link preview image (`assets/og/ottawa-<year>.png`) stays on its own year.

For a new year: copy the page folder, change the year in it, add it to `years` in `scripts/preview-image.js` and to `sitemap.xml`, and link it from the home page.

### Client-side computation

The page loads one events file and computes everything in the browser:

- **Days since** = days between today and the most recent `date`, both in Ottawa's time zone (`America/Toronto`). Only entries with a full `YYYY-MM-DD` date count. Month-only dates (`YYYY-MM`) are listed but excluded from days-since.
- Entries with `status: unverified` or `status: retracted` are excluded from the list, the totals and days-since. The map can show unverified reports, apart from the documented ones, when asked (see *Map page*).
- Totals (for example, incidents this year) are computed from the same filtered set.
- **Yearly counters** count people, not incidents: people killed and people injured this year so far. Killed is `killed` (or 1 when `severity` is `killed` and one person was struck); injured is everyone else struck, whatever the reported severity, including none. Month-only dates count toward their year. From the second tracked year on, each number also shows the total up to the same date last year (Feb 29 compares with Feb 28; month-only dates count once their month has ended), plus last year's full totals.

### Search engines and analytics

- `robots.txt` welcomes all crawlers, AI crawlers included: the site is a public record and should be easy to find and cite. It points to `sitemap.xml`, which lists the Ottawa pages. Add a city's pages to the sitemap when the city is added.
- Each page has a `<link rel="canonical">` to its `struckbyvehicle.ca` address and a meta description that uses the term "traffic violence".
- Page views are counted with [GoatCounter](https://www.goatcounter.com/), a free, open-source service with no cookies, so there's no cookie banner. Every content page loads its script just before `</body>`; a new page needs the same tag. The root `index.html` only redirects, so it has none. The about page's privacy note mentions it.

## 5. Data

One file per city holds all incidents: `data/<city>.json`, for example `data/ottawa.json`. The file is a JSON array of incidents. The live file contains only real, sourced incidents; example data lives in `tests/fixtures/`.

### Schema v2

Version 2 took effect for 2027 and the 2026 entries were converted to it. It kept every v1 field with the same meaning and added `e_bike` to `mode` and the optional fields `time`, `lighting_conditions`, `place`, `age`, `vehicle_type`, `vehicle_movement`, `left_road`, `factors`, `driver_after`, `charged`, `charges` and `serious`. All of them are optional, and missing still means unknown.

Required:

| Field | Type | Notes |
|---|---|---|
| `id` | string | `<city prefix>-<date>-<letter>`, e.g. `ott-2026-12-09-a`, then `-b`, `-c` for more incidents that day (after `-z` comes `-aa`). A month-only date gives `ott-2026-02-a`. Ottawa's prefix is `ott`. Set from the date when the entry is created and never changed, even if the date is later corrected; never reused, including for retracted entries. |
| `date` | string | `YYYY-MM-DD`, or `YYYY-MM` when only the month is known. Date of the incident, not of the report. |
| `mode` | string | One of `pedestrian`, `cyclist`, `e_bike`, `micromobility`, `mobility_device`, `unknown`. |
| `sources` | array | At least one `{ "url", "archive" }` pair. `archive` is a Wayback Machine snapshot. Not required for `unverified` entries. When a story is updated at the same URL, list it again with the new snapshot and keep the old one: the site groups the snapshots under one link, with a "See what changed" link to the Wayback Machine's comparison of the oldest and newest. |

Optional (omit when unknown):

| Field | Type | Notes |
|---|---|---|
| `location` | string | Plain text, such as an intersection or "Bank St near Gladstone Ave". Never a house number, so it can't start with a digit (write "Hwy 417"). |
| `lat`, `lng` | number | Rounded to the intersection or block: at most 3 decimals (about 100 m). Both or neither. Must fall inside the city. |
| `severity` | string | `injured`, `serious` or `killed`, picked by the table under *Severity*. Omit if the report doesn't say. |
| `count` | integer | People struck, when more than one (2 or more). Missing means one. |
| `killed` | integer | How many of the people struck died. Only with `count` and `severity: killed`, where it is required. |
| `serious` | integer | How many of the people struck had serious injuries, when the reports say. Only with `count`, and `severity` `serious` or `killed`; `killed` plus `serious` can't exceed `count`. |
| `time` | string | Ottawa time as reported: `HH:MM` (24-hour), or `morning`, `afternoon`, `evening` or `night` when that's all the report says. Leave it out when a clock time has no a.m. or p.m. and nothing else settles it. |
| `lighting_conditions` | string | `daylight`, `twilight` (civil twilight: the sun less than 6° below the horizon) or `dark`. Never typed: `assets/light.js` works it out from `date`, a `HH:MM` `time` and the coordinates (downtown Ottawa without them), and a `time` of `night` gives `dark`. The validator and approval hold every entry to it, so it's present exactly when it can be worked out. |
| `place` | string | Where the person was: `crossing` (a crosswalk or crossing at an intersection), `road` (anywhere else on the road, highways included), `sidewalk`, `pathway`, `parking_lot`, `driveway`, `park` (a park or other green space), `building`. |
| `age` | string | Rough age group as reported: `child` (under 13), `teen`, `adult`, `senior` (65 and over, or called a senior or elderly). Only when one person was struck; ages in multi-person incidents stay in `notes`. |
| `road` | string | The road where it happened, full name as on the map ("Bank Street", "Highway 417"): X in "on X near Y", or either road at an intersection (the order in reports means nothing). Missing when it happened off the road, such as in a parking lot. |
| `road_cross` | string | The other road named: the crossing road, or the reference road Y in "on X near Y". Only with `road`. |
| `at_intersection` | boolean | `true` when the report puts it at the intersection ("X and Y", "corner of X and Y", "on X at Y"); `false` when clearly not ("on X between Y and Z"); missing for "near" or not reported. With `true`, `road_cross` is required. Added by David (2026-12-31) so road class can be looked up from the map: at an intersection, look up both roads and use the higher class. In 2026, 58 of the 63 entries checked against their articles name two roads. |
| `vehicle_type` | string | What the driver was driving, only when the report names it: `car` (sedan, hatchback, or "car"), `suv`, `pickup`, `van`, `truck` (transport, dump, cube van and other large trucks), `bus` (transit or coach), `school_bus`, `train`, `motorcycle`, `other`. "Vehicle" alone stays blank. |
| `vehicle_movement` | string | What the driver was doing, when reported: `left_turn`, `unprotected_left_turn` (on a green with no left-turn arrow, only when the report says so; added by David 2026-12-31), `right_turn`, `turning` (direction not given), `reversing`. Missing covers both going straight and not reported. |
| `left_road` | `true` | The vehicle ended up somewhere cars shouldn't be: on a sidewalk, pathway or lawn, in a park, or in a building. Separate from `vehicle_movement`, so a driver reversing into a building has both (David, 2026-12-31). Missing otherwise. |
| `factors` | array | What police or the reports say the driver did wrong or what went wrong, any of `speeding`, `ran_stop_or_light` (a stop sign or red light), `impaired` (alcohol or drugs), `medical` (a medical event at the wheel). A witness's guess counts only once police confirm it. Unlike `charges`, it can be filled in when nobody is charged, for example when the driver died. |
| `driver_after` | string | What the driver did after the crash, when reported: `stayed`, `fled` (a hit and run) or `left_unaware` (left, and police say they may not have known they hit someone, as with some highway crashes). Replaced a yes-only `fled` while v2 was being drafted (David, 2026-12-31). |
| `charged` | boolean | `true` when police charged the driver; `false` when police said no charges had been laid as of the report, "no charges at this time" included (charges can come months later, and a correction then changes it). The site shows it as "No charges when reported". |
| `charges` | string | The charges against the driver as police word them, separated by `; `, e.g. `failing to yield to a pedestrian` or `careless driving causing death`. Only with `charged: true`. Charges against the person struck, and court outcomes, go in `notes`. |
| `notes` | string | Short public note in our own words, in the active voice with the driver as the actor (section 7). A correction may replace it; it never collects a running log of changes. |
| `updated` | string | `YYYY-MM-DD`. Set only when an entry is edited after publication. The site then shows "Updated <date>" linking to the entry's pull requests on GitHub. |
| `status` | string | `unverified` or `retracted`. Missing means published. |

### Example

```json
[
  {
    "id": "ott-2026-01-04-a",
    "date": "2026-01-04",
    "mode": "pedestrian",
    "location": "Example St at Sample Ave",
    "lat": 45.42,
    "lng": -75.69,
    "severity": "serious",
    "sources": [
      {
        "url": "https://news.example/article",
        "archive": "https://web.archive.org/web/2026/https://news.example/article"
      }
    ]
  },
  {
    "id": "ott-2026-02-a",
    "date": "2026-02",
    "mode": "unknown",
    "sources": [
      {
        "url": "https://news.example/another",
        "archive": "https://web.archive.org/web/2026/https://news.example/another"
      }
    ]
  }
]
```

The example is illustrative.

### Severity

`severity` is the worst outcome the sources report, judged by their wording, not by where the person was taken. A hospital trip alone doesn't make an injury serious: most people struck are taken to hospital, and reports still call many of those injuries minor or non-life-threatening. When a report mixes words ("stable but serious condition"), any of serious, critical or life-threatening wins. "Trauma centre" counts as serious.

| Tag | Use when the report says | Example wording from sources |
|---|---|---|
| `killed` | Someone died, at the scene or later | "Pedestrian dies after being struck by a vehicle in Sandy Hill"; "1 dead, 1 injured after vehicle strikes Vanier barber shop" |
| `serious` | Serious, critical or life-threatening injuries, or taken to a trauma centre | "transported to hospital with serious but non-life-threatening injuries"; "life-threatening injuries"; "critical condition"; "in stable but serious condition"; "taken to trauma centre" |
| `injured` | Hurt, with minor, non-life-threatening or stable injuries, or no detail at all | "transported to hospital with non-life-threatening injuries"; "taken to hospital in stable condition"; "being treated for non-life-threatening injuries"; "suffered minor injuries and did not require being transported to hospital"; "two people, including a child, were injured" |
| (blank) | Nothing about whether anyone was hurt | A report that only says someone was struck, with no word on injuries |

Decided by David on 2026-12-19, after trying and dropping a rule that tagged every hospital trip as serious.

### Multiple people struck

One incident with several people struck is one entry with `count: N`. `severity` is the most severe outcome, `killed` says how many died when `severity` is `killed`, `serious` says how many had serious injuries when the reports say, and everyone else was injured or not described. `notes` can add detail. A list with one entry per person (each with its own mode and outcome) was considered for v2 and left out: no 2026 incident needed it, and it's much harder to fill in on a phone.

A story that describes several separate incidents (a roundup) becomes one entry per incident, each citing the same source. Approval refuses a source that another entry already cites unless both entries have a location and the locations differ, so a reposted story is still caught as a duplicate.

### Validation

`npm test` runs `scripts/validate.js` on every `data/*.json` file and then the unit tests. Besides the schema it checks: unique ids, the city's id prefix, a real date inside the id, real calendar dates, no dates in the future or before tracking started, `updated` not before `date`, coordinate precision and city bounds. The same check runs as a GitHub Action on every pull request.

### Verification

Verified public sources are news outlets, police, paramedics and the City.

Reports from eyewitnesses or ordinary social media posts are logged with `status: unverified`. They stay out of the list, every total, days-since, Bluesky and the RSS feed until a verified source is linked, at which point `status` is removed and the entry is published. The only places they appear are the map, when "Show unverified reports" is ticked, and a one-line count on the year in review page.

### Corrections and retractions

- Corrections edit the entry in place and set `updated`. The public `notes` show only the current note: a correction may replace it, but never appends to it. What changed and why is recorded in the correction's pull request and commit. Entries with `updated` show "Updated <date>", linking to a GitHub search of pull requests with the id in the title (`is:pr in:title "<id>"`), which lists the original "Add <id>" and every "Correct <id>". Entries without `updated` show no link.
- An entry that turns out to be wrong (not in Ottawa, not a person struck, a duplicate) gets `status: retracted` and a note. It is never deleted, and its `id` is never reused.
- Git history keeps every previous version.

## 6. Pipeline

Human in the loop, entirely on GitHub.

```
RSS feeds ──► scheduled Action ──► one issue per candidate ──► David reviews
                 (keywords,                                       │
                  dedupe)                              fills form, adds "approved"
                                                                  │
                                                                  ▼
                                               Action validates and commits the entry
                                                                  │
                                                                  ▼
                                                   GitHub Pages rebuilds the site
```

### Discovery

`.github/workflows/scan-feeds.yml` runs `scripts/scan-feeds.js` every 4 hours, at 17 minutes past (and by hand from the Actions tab, with a dry-run option that only lists what it would open). GitHub starts scheduled runs late or skips them when it's busy, and in practice it skips many of these. If that becomes a problem, a cron job on another machine can start the workflow through the API with a token limited to this repository (issue #18, closed for now). The feeds and keywords are in `config/scanner.json`, so changing them doesn't need code.

| Feed | How it's read | Notes |
|---|---|---|
| CTV News Ottawa | RSS: `ctvnews.ca/arc/outboundfeeds/rss/category/ottawa/` | Source of most backfilled entries. Bell Media: CP24 and CFRA republish some of the same stories. |
| Ottawa Citizen | Google News search limited to `ottawacitizen.com` | Postmedia. The site no longer serves RSS: every feed URL redirects to the home page. Kept on (December 2026) when the other Google searches were switched off: it returns only the Citizen's own stories. |
| Ottawa Sun | RSS: `ottawasun.com/category/news/local-news/feed` | **Switched off** (December 2026): the address now returns a web page instead of RSS. Postmedia owns both the Sun and the Citizen, so the Sun is unlikely to have different incidents. |
| CBC Ottawa | Google News search limited to `cbc.ca` | CBC's RSS feed times out from GitHub Actions. Yahoo News Canada republishes CBC stories, and cbc.ca can't be archived automatically, so the issue links a search for the Yahoo copy. Yahoo News Canada's own RSS stopped updating in September 2026. Kept on (December 2026) with the Citizen search: it returns only CBC's own stories. |
| CityNews Ottawa | RSS: `ottawa.citynews.ca/feed/` | Rogers. Also runs Canadian Press copy. |
| Radio-Canada Ottawa-Gatineau | RSS: `ici.radio-canada.ca/rss/4159` | French. Also covers Gatineau, so some candidates will be outside Ottawa. |
| Ottawa Police news | The news page `ottawapolice.ca/en/news/` (no RSS) | Each new release is opened once and checked. Approve real ones promptly: approval archives them, and releases disappear within months. Issues for police releases get the red `police report` label. |
| Google News searches | RSS search for "Ottawa" (quoted, excluding Ottawa County in Michigan and US towns named Ottawa), English and French, last 3 days | Catch-all for outlets not listed (Global, CP24, Yahoo, Le Droit, community papers). Copies from an outlet whose own feed worked that run are skipped (each feed's `googleNames`), which drops other cities' stories from the same chains. Links are Google redirects, so the issue asks for the outlet's own link, and approval rejects Google links. **Switched off** (December 2026): too many issues, mostly unreliable sites copying police releases. Only the Citizen and CBC searches above, which are limited to one site each, stay on. Each of these feeds has `"enabled": false` in `config/scanner.json`; delete that line to turn it back on. |

Not read, and why:

- **Ottawa Paramedic Service** posts on X, which has no feed. Its Bluesky handle has no posts. Paramedic details usually reach CTV and CityNews within hours.
- **Ottawa Police on Bluesky and Facebook**: the Bluesky account posts safety campaigns, not collision releases, and Facebook can't be read without a login.
- **City of Ottawa and OC Transpo** news pages don't report collisions; incidents involving a bus show up in the news feeds.
- **OPP** (highways 417 and 416 inside Ottawa): not read (Google News, which covered it, is switched off).

**Keywords.** A story is a candidate when its headline or summary has:

- a road-user word (pedestrian, cyclist, scooter, wheelchair, crossing guard...) or a strike word (struck, hit, run over, trapped under...), *and* a vehicle word (vehicle, car, truck, bus, train, driver, OC Transpo, collision, crash...); or
- a road-user word *and* a strike word, because headlines like "Pedestrian struck and killed in Barrhaven" leave the vehicle out.

French equivalents are included (piéton, cycliste, trottinette, happé, heurté, voiture...). "Collision" or "crash" never matches on its own or with another vehicle word, so crashes between vehicles stay out. Words match whole (with plurals), so "car" doesn't match "card".

**Candidate issues.** Each candidate becomes an issue labelled `incident` and `candidate`, titled "Candidate: <headline>". Exact ages in headlines ("Woman, 74,") are removed. The body is the **Report an incident** form with Source URL already filled in and Archive URL left blank (the scanner never archives: approval saves the snapshot, so irrelevant stories aren't sent to the Wayback Machine), so editing the issue and adding `approved` goes through the normal approval flow. The rest is left blank for David: the article's publication date is shown as a hint, but the incident date is often earlier. Article text is never copied into the issue. An issue that links to an Ottawa Police release (`ottawapolice.ca`) gets the red `police report` label: the scanner adds it to its own issues, and `.github/workflows/label-police.yml` adds it when someone opens or edits an issue with such a link.

**Duplicates and syndication.** The same incident usually reaches us several times: CTV and CP24, the Citizen and the Sun, CBC and Yahoo, the police release and every outlet's story about it, and Google News copies of all of them.

1. **Seen URLs.** Every story that opened or joined an issue is recorded, and stories whose link is already a source in `data/ottawa.json` are skipped.
2. **Same story.** A story whose headline closely matches an earlier candidate from the last 3 days (same words, ignoring small ones) is added as a comment on that issue ("Same story from another outlet"), not a new issue. Look-alike template headlines that name different streets are kept apart. A Google News copy of a story already on the issue from the same outlet adds nothing.
3. **Same place.** A different headline that names the same street within 2 days is also added as a comment ("Possibly the same incident"), with a one-tap link to report it separately if it's a different incident. If that earlier issue has been closed, a new issue is opened instead.

**State.** Seen URLs, recent candidates and feed health are kept in `scanner/state.json` on the `scanner-state` branch. Keeping them off `main` means scans don't add commits there or rebuild the site. Seen URLs are forgotten after 180 days.

**Limits.** Stories published more than 4 days before a scan are ignored, and at most 10 issues are opened per run (the rest wait for the next run).

**Broken feeds.** A feed can list `fallbackUrls`, tried in order when its main URL fails. The run summary shows every feed's status, and the start of the page when a URL returns something that isn't a feed. A feed that fails 3 runs in a row (about half a day) gets one issue labelled `scanner-problem`, which closes itself when the feed works again. A feed can be switched off with `"enabled": false`.

**Misses.** When an incident is found some other way, it's logged along with why the scanner missed it, and the keyword list or the feed list is adjusted.

### Review

David opens a candidate issue, reads the source, and either closes it (not an incident, or a duplicate of an existing entry) or edits it to fill in the rest of the **Report an incident** form (`.github/ISSUE_TEMPLATE/report-incident.yml`); candidate issues already have its headings and the source link. Copies from other outlets that the scanner added as comments can go into More sources. Issues and their edits work in the GitHub mobile app and a phone browser.

| Form field | Becomes | Notes |
|---|---|---|
| Source URL (required) | `sources[0].url` | |
| Archive URL | `sources[0].archive` | Blank: the workflow asks the Wayback Machine for a snapshot, falling back to the latest existing one. |
| More sources | more `sources` | One link per line, optionally followed by its archive link. |
| Date | `date` | Required before approval, but can be filled in after the issue is opened. |
| Person struck was | `mode` | Blank means `unknown`. |
| Location, Severity, Notes | same | |
| Road, Cross road, At the intersection | `road`, `road_cross`, `at_intersection` | Text, text, yes/no. Clearing Road clears all three. |
| Coordinates | `lat`, `lng` | "45.4153, -75.6881" or a map link containing the pair. Rounded to 3 decimals. |
| People struck | `count` | Only stored when 2 or more. |
| People killed | `killed` | Only with 2 or more people struck and severity "killed". |
| Source type | `status` | "Unverified" sets `status: unverified`. |
| People seriously injured | `serious` | Only with 2 or more people struck. |
| Time | `time` | "17:40", "5:40 pm", "about 5:40 p.m.", "noon", or morning, afternoon, evening, night. Approval then fills in `lighting_conditions`. |
| Where they were, Age group, Vehicle, Driver was | `place`, `age`, `vehicle_type`, `vehicle_movement` | Dropdowns. |
| Left the road | `left_road` | "yes" sets `left_road: true`. |
| What went wrong | `factors` | Checkboxes. Typed into an issue by hand, one per line or separated by commas also works. |
| After the crash | `driver_after` | Driver stayed, driver fled, or driver left, may not have known. |
| Driver charged, Charges | `charged`, `charges` | Typing charges is enough to set `charged: true`. "No" sets `charged: false` (and a correction drops old charges). |

### Approval

Adding the `approved` label runs `.github/workflows/approve-issue.yml`. It does nothing unless the label was added by the repository owner. The workflow:

1. Reads the issue form (as data; nothing in the issue is executed).
2. Requests Wayback snapshots for sources without one, except for sites listed in `config/manual-archive.json` (currently `cbc.ca` and `facebook.com`). Those are never sent to Wayback: the issue gets a "Manual archive needed" comment and the `needs-manual-archive` label, the `approved` label comes off, and David pastes a snapshot he made himself into Archive URL before approving again. A site that keeps failing gets added to that list, with the reason and the date.
3. Assigns the `id`: the first free letter for that date, counting entries on `main` and ids reserved by other pending approvals.
4. Inserts the entry in date order, runs the full validator on the resulting file, and opens a pull request from branch `add/<id>` that says `Closes #<issue>`. The branch name reserves the id, so two approvals at once can't take the same one.
5. Comments on the issue with the pull request link. Merging the pull request publishes the entry and closes the issue.

If anything is wrong (bad date, a house number in the location, a source already used by another entry, Wayback failing), the workflow comments on the issue saying what to fix and removes the label. Archive problems also add the `needs-manual-archive` label, so issues waiting on a hand-made snapshot can be filtered; a successful approval removes it. Edit the issue and add the label again. Approving the same issue again rebuilds its pull request from the latest `main`, which is also how to fix a pull request that conflicts after another one merged.

The approval workflow runs the same validator before opening its pull request. Because the pull request is opened by the workflow's bot account, GitHub holds `validate.yml` on it until the owner clicks "Approve workflows to run" on the pull request. That is GitHub's rule for bot-opened pull requests, not a misconfiguration; opening them with a GitHub App token would avoid it.

### Archiving sources in bulk

Entries added outside the issue flow, such as the 2026 backfill, may use a placeholder archive link: `https://web.archive.org/web/2026/<url>`, which only looks up the nearest capture. Pushing a branch (not `main`) that changes `data/` runs `.github/workflows/archive-sources.yml`, which can also be started by hand from the Actions tab. It asks the Wayback Machine for a snapshot of every source whose archive link has no 14-digit timestamp, runs `npm test`, and commits the real links back to the branch. Sites in `config/manual-archive.json` are skipped. The run summary lists those, and any that Wayback couldn't save, for David to archive by hand.

Repository settings this needs: the `approved`, `incident`, `correction` and `needs-manual-archive` labels (plus `llm` for pre-filling; the scanner creates `candidate`, `scanner-problem` and `police report` itself, and approval adds `post-to-bluesky` to correction pull requests), and "Allow GitHub Actions to create and approve pull requests" under Settings › Actions › General.

### Manual adds

The same issue form, opened by hand. Paste a URL, which works from a phone's share sheet. Same approval step.

### Corrections

The **Correct an incident** form references the incident `id`. Fill in only what changes; blank fields are kept. It can also add a source, change the status (published, unverified, retracted) and remove fields. "What changed" is required and goes into the pull request body and commit message, not into `notes`; "Replace notes" replaces the public note. Approval edits the entry in place, sets `updated`, and opens a pull request from branch `fix/<id>-issue-<n>`. The `id` never changes, even when the date does.

### Automated posting to Bluesky

`.github/workflows/post-bluesky.yml` runs `scripts/post-bluesky.js` whenever a change to `data/ottawa.json` lands on `main`. It compares the file with the version before the push and talks to Bluesky's plain HTTP (XRPC) API with `fetch`. Only the card image needs a package (`@resvg/resvg-js`, shared with the link preview).

**What gets posted**

- **New incidents** are always posted: any entry that newly appears on the site, either added or verified after being unverified.
- **Updates** are posted only on request. The **Correct an incident** form has a "Post this update to Bluesky" checkbox; when it's ticked, the approval pull request gets the `post-to-bluesky` label, and its "What changed" text is posted as `Update: …`, as a reply in the incident's thread (found by the link in the account's recent posts), or on its own if the incident was never posted. The label can also be added to or removed from any pull request by hand before merging.
- **Never posted:** unverified and retracted entries, and new incidents dated more than 30 days before the day they land on `main` (late finds, such as one spotted in someone else's dataset months later). A month-only date counts as the last day of its month. The run's log names each one skipped; post any of them by hand if wanted.

**What a post looks like**

1. The entry's `notes`, or, without notes, a sentence built from the fields with the driver as the actor ("An SUV driver struck an e-bike rider." when `vehicle_type` is known). For an update, `Update: ` and the "What changed" text.
2. A blank line, then the date, location and city, e.g. "December 14, 2026, Donald Street near St. Laurent Boulevard, Ottawa".
3. The incident's permalink, `struckbyvehicle.ca/ottawa/#<id>`, as a clickable link.
4. A link card to the permalink with the site's preview image (see *Link previews*), drawn from the data being posted and uploaded with the post. If drawing or uploading fails, the post goes out without the card.

**Trimming.** Bluesky allows 300 characters per post (counted as graphemes, so an emoji or accented letter counts as one). Lines 2 and 3 are always kept whole, and they usually take 100 to 120 characters, so the note gets what's left, often around 180 to 200. A note that fits is posted as is. A longer note keeps as many whole sentences as fit, with no "…", so later sentences (often the charges) are dropped. Only if not even the first sentence fits is it cut at a word boundary and ended with "…". The full note is always on the incident page the post links to. For example, the 216-character note on `ott-2026-12-14-c` had 186 characters of room, so its last sentence ("Police charged the 27-year-old driver with an unsafe turn.") was left out. To control what's posted, put the most important facts in the note's first sentences.

**Safeguards**

- **Bulk guard:** a push that would make more than 5 posts makes none and leaves a warning in the run, so backfills and bulk imports are never posted. Post any of them by hand if wanted.
- **No double posts:** an incident whose permalink already appears in the account's recent posts is skipped, so a rerun is safe.
- **Live site first:** before posting, it waits (up to about 10 minutes) until the live site serves the new data, so a link followed right away works.

**By hand:** Actions › Post to Bluesky › Run workflow. Enter incident IDs or links copied from the list or map page (`struckbyvehicle.ca/ottawa/#<id>` or `/ottawa/map/#<id>`), separated by commas or spaces. Tick "dry run" to see the posts in the run's log without posting. A manual run posts the incidents as new and skips the bulk guard and the 30-day rule, but not the published-only rule or the double-post check.

**Setup.** The login lives in a GitHub Actions environment named `bluesky`, limited to the `main` branch: the app password as the secret `BLUESKY_APP_PASSWORD` and the handle as the variable `BLUESKY_HANDLE`. Without them the workflow only prints what it would post.

### Link previews

When someone shares a link to the site, Bluesky, Mastodon, Signal and others show a card with `assets/og/ottawa.png`: this year's people killed and injured, counted by the same `yearTotals()` as the home page, rather than the "days since" number. Until the new year has anyone documented, it shows all of last year ("Traffic violence in 2026") instead of two zeros, so nothing has to run on January 1. `scripts/preview-image.js` draws it as SVG and turns it into a 1200×630 PNG with `@resvg/resvg-js`, using the Inter font in `scripts/fonts/` (SIL Open Font License) so it looks the same on any machine. It also writes the `og:` and `twitter:card` tags in every page's `<head>`, between `<!-- link preview -->` comments. The image URL ends in `?v=<year>-<killed>-<injured>`, so sites that cache previews fetch the new one when the numbers change.

`.github/workflows/preview-image.yml` runs it whenever `data/ottawa.json` changes on `main`, on January 1 to start the new year at zero, and by hand. Year in review pages have their own image, fixed to their year. If anything changed, it commits the image and pages straight to `main`. Approval pull requests don't touch the image, so they never conflict over it.

### GeoJSON export

`data/ottawa.geojson` offers the data in GeoJSON (RFC 7946), the format map tools such as QGIS, uMap, Felt and geojson.io open directly. `data/ottawa.json` stays the main copy; the GeoJSON is rebuilt from it by `scripts/build-geojson.js` and never edited by hand.

- It holds the same incidents as the map: published (not unverified or retracted) and with coordinates. Each is a `Point` feature, with coordinates in GeoJSON's `[lng, lat]` order and the incident `id` as the feature id.
- Every feature has the same properties, `null` when unknown: `id`, `date`, `time`, `lighting_conditions`, `mode`, `place`, `age`, `severity`, `people`, `killed`, `injured`, `serious`, `location`, `road`, `road_cross`, `at_intersection`, `vehicle_type`, `vehicle_movement`, `factors` (space-separated, as in the CSV), `driver_after`, `charged`, `charges`, `notes`, `updated`, `source` (the first source's link) and `permalink` (the incident on the site, which lists every source and archived copy). `people`, `killed` and `injured` are counted per person as on the home page, so they always hold a number.
- One feature per line, so changes show up as small diffs.

`.github/workflows/geojson.yml` runs it whenever `data/ottawa.json` changes on `main`, and by hand, and commits the file straight to `main` if it changed. Like the link preview, approval pull requests don't touch it.

### CSV export and Data page

`data/ottawa.csv` holds the published incidents (with or without coordinates), one row each, oldest first, for spreadsheets. `scripts/build-csv.js` writes it in the same workflow as the GeoJSON. Columns match the GeoJSON properties plus `lat`, `lng`, and all `sources` and `archives` (space-separated). It is UTF-8 with a byte order mark, so Excel shows accents correctly, and CRLF line ends (RFC 4180).

The Data page at `/ottawa/data/`, linked as "Data" in the top navigation, offers all three files and the RSS feed, and explains every field. Update it whenever the schema or an export changes.

### RSS feed

`ottawa/feed.xml` is an RSS 2.0 feed of the 50 newest published incidents, newest first, for people who follow the site in a feed reader. `scripts/build-feed.js` writes it in the same workflow as the GeoJSON and CSV.

- Each item is one incident. Its title is the same driver-as-actor sentence the Bluesky posts use when there are no notes ("A driver struck and killed a pedestrian"), with the location in brackets. Its body has our notes, the date and place, and every source with its archived copy. Its link and `guid` are the incident's permalink, so a correction changes the item without making it new.
- `pubDate` is the incident date (noon UTC, the 1st for month-only dates), and `lastBuildDate` is the newest incident or correction date. Nothing depends on the clock, so the same data always gives the same file and the workflow commits only real changes.
- Every page's `<head>` has a `<link rel="alternate" type="application/rss+xml">`, so readers find the feed from any page's address.

The data is licensed CC BY 4.0 (David, December 21, 2026), credited as "Data: Struck by Vehicle (struckbyvehicle.ca), CC BY 4.0". The licence covers the compiled record only, not the linked sources. `data/LICENSE.md` states it, and the Data page and README repeat it.

### Pre-filling an issue with Claude

Typing an entry on a phone is slow, so David can add the `llm` label to an incident report and have its blank fields filled in. It works on scanner candidates and on reports opened by hand with only a link. `.github/workflows/prefill-issue.yml` runs `scripts/prefill-issue.js`, which:

1. Fetches the stories in Source URL and More sources (up to 4), and tries an Archive URL if the site refuses.
2. Sends their text to Claude with the instructions in `scripts/read-article.js`. The instructions repeat the rules in this document for what counts, severity, ages, wording and privacy.
3. Stops with a comment, filling in nothing, if the story isn't about a driver striking someone in Ottawa, or the incident is already logged (about the same day, and either both streets or one street and a source match). A weaker match is only a warning.
4. Looks up the coordinates when the location is an intersection, with a request to OpenStreetMap's free Overpass API (up to three tries on two servers when they're busy). The model never supplies coordinates. If the streets don't meet at exactly one place, or the servers don't answer, the field says "Lookup failed" and why. Approval reads that as blank, so the entry just has no coordinates.
5. Fills in the **blank** fields of the issue. What David typed is never replaced, and anything the story doesn't say stays blank.
6. Comments with what it filled in, a map link, and what to check. If the story describes several incidents, it opens one pre-filled issue for each of the others. If Location was already typed, it fills in only the matching incident and opens nothing.

David then checks the issue against the story and adds `approved`, as for any other report.

**What it can't do.** It never edits `data/`, adds `approved` or merges. The workflow has read-only access to the repository's contents.

**Untrusted text.** Anyone can write a web page, so the article is treated as data. The model has no tools, and its answer must fit a fixed schema. A script then checks each value: it drops impossible dates, house numbers and exact ages, removes links, mentions and markup, and flags notes that copy the article or don't name the driver. Article text is never posted, logged or saved.

**Who can run it.** Only a label added by the repository owner counts, so nobody else can spend the credit.

**Signing in.** No API key is stored. GitHub vouches for each run and the Claude API swaps that for a token that lasts minutes (workload identity federation). The federation rule in the Claude Console accepts only this repository's `main` branch, with the subject `repo:davidbb@202203/struckbyvehicle@1491994377:ref:refs/heads/main`. The rule, service account and organization ids can't be used on their own, but David prefers them private, so they are repository secrets: `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID` and `ANTHROPIC_ORGANIZATION_ID`.

**Model and cost.** The model and effort are in `config/prefill.json`, currently Claude Haiku 5.5, at an estimated tenth of a US cent per story. API use is prepaid; with auto-reload off in the Console, the credit bought is the spending cap.

**Accuracy.** Before launch, a temporary workflow ran it on 30 incidents already logged and compared the answers with ours. In the final run (Claude Haiku 5.5, December 23, 2026), date, mode and number of people agreed on all 30, severity on 28 and location on 26. That workflow has been removed; to repeat the check after changing the model or the instructions, restore `check-prefill.yml` and `check-prefill.js` from the git history. The schema v2 fields (time, place, age, vehicle, driver movement, hit and run, charges, people seriously injured) were added to the instructions afterwards and haven't been through that check yet.

**Limits.** Google News links (Citizen and CBC candidates) have to be replaced with the outlet's own link first. Some sites may block the fetch, and the comment then says so. To retry, add the label again; it comes off by itself when nothing was filled in.

## 7. Privacy, copyright and security

- **Never recorded:** names, exact ages, exact addresses, licence plates, precise coordinates, photos. This applies to issues too, since public issues are as permanent as commits.
- **Age:** notes may give a decade range as the source reports it ("in his 50s", "in her 20s") or a broad word such as child, teen or senior. Never an exact age, even when the article prints one: "a 74-year-old woman" becomes "a woman in her 70s".
- **Coordinates** are rounded to the intersection or block.
- **Sources:** link to the original and to a Wayback snapshot. Never copy article text or images. Notes are written in our own words.
- **Voice:** our notes and summaries name the driver as the actor: "a driver struck a pedestrian", "a cube van driver hit an e-bike rider". The passive is fine when it names the driver ("a woman was hit by a driver"). Never make the vehicle the actor or use the shared-blame phrasing common in news coverage ("pedestrian struck by vehicle", "an e-bike and a van collided"). Vehicles don't act on their own; that is the point of the site's name. We describe the problem as **traffic violence**, never "accidents"; the about page explains the term.
- **Secrets:** any keys go in Actions secrets. Workflows triggered from forks never receive secrets.
- **Third-party Actions** are pinned to a full commit SHA.
- **Approval** is limited to the owner: only an `approved` label added by the repository owner opens a pull request, and nothing reaches `main` until the owner merges it.
- **Visitors:** page views are counted with GoatCounter (see *Search engines and analytics*), which uses no cookies and doesn't follow people across sites. The about page says so.

## 8. Backfill

The 2026 backfill (47 incidents from January 1 to the launch) was researched in batches, reviewed by David and added in one pull request (#5) at launch, with placeholder archive links that *Archiving sources in bulk* then replaced. Coordinates were added afterwards in separate pull requests. Incidents found later, including ones spotted in other people's datasets, go through the normal issue flow; new incidents dated more than 30 days back aren't posted to Bluesky.

Published 2026 totals from news coverage and the police are used as a cross-check: if the dataset's total for a period is below the reported figure, there are missed incidents to find. The about page lists related projects that track the same thing.

## 9. Future

- More cities, each with its own slug and events file, and `/` becomes a city picker.

## 10. Open items for build time

- Feed URLs were checked with dry runs in December 2026; the Citizen and CBC feeds were replaced by single-site Google News searches as a result (see *Discovery*).
- Optional: a feed for OPP highway releases.
- Optional: an external trigger for the scanner if GitHub keeps skipping scheduled runs (issue #18).
