# struckbyvehicle.ca — Design

Status: v1 design, agreed December 2026. Phase 1 (data file, schema, validation and the `/ottawa` home page) is built, and so are the issue forms, the approval workflow the feed scanner and the `/ottawa/map` page.

This document describes what the site does, the data it publishes, and how incidents get from a news story into the dataset. The [README](../README.md) is the short public version.

## 1. Purpose

struckbyvehicle.ca is a public record of people struck by vehicles in Ottawa. It exists because:

- News coverage has reported 2026 as Ottawa's deadliest year.
- The mayor has ordered a study of dangerous intersections, and that study is not finished. Until it is, there is no easy public place to see how often this happens and where.

The site answers two questions at a glance: how long has it been since someone was last struck, and what has happened recently. A map shows roughly where.

Ottawa is the first city. The structure leaves room for others later.

## 2. Principles

1. **A person decides.** Software finds candidate stories. A human confirms every entry. An earlier fully automated attempt (Python, an LLM and a database) failed because news reports vary too much in how they describe location, victims and multiple injuries, and every run needed manual fixes.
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
| `micromobility` | E-scooters, e-bikes, skateboards, similar |
| `mobility_device` | Wheelchairs, mobility scooters |
| `unknown` | The report doesn't say |

Excluded: motorcyclists, and occupants of cars, trucks or buses. Near-misses with no contact are excluded.

Every documented incident counts, at any location (road, parking lot, driveway, transit platform), with or without a reported injury. "Vehicle" includes cars, trucks, buses and trains.

Each incident has exactly one `mode`. If an incident involves people in different modes, choose the most specific mode that applies to the person struck and explain in `notes`.

Coverage starts **January 1, 2026**. The site states "Tracking since January 1, 2026".

## 4. Site

Static site on GitHub Pages, custom domain `struckbyvehicle.ca`. Cost is the domain only.

### Stack

- Plain HTML, CSS and vanilla JavaScript (ES modules). No framework, no bundler, no build step: GitHub Pages serves the repository as-is (`.nojekyll` turns off Jekyll).
- The map page will use MapLibre GL JS with a PMTiles file.
- Scripts and automation are Node.js only (no Python), with as few dependencies as possible. GitHub Actions use `actions/github-script` where a script is needed.
- Data is one JSON file per city, validated against a JSON Schema.

### Repository layout

| Path | Content |
|---|---|
| `index.html` | Redirects `/` to `/ottawa/` |
| `ottawa/index.html` | Ottawa home page |
| `ottawa/about/index.html` | Ottawa about page (static, no JavaScript) |
| `assets/incidents.js` | Pure functions (days since, filtering, sorting, formatting) shared by the page and the tests |
| `assets/app.js`, `assets/style.css` | Page rendering and styles |
| `data/ottawa.json` | Ottawa incidents (live, public) |
| `data/ottawa.geojson` | GeoJSON copy of the mapped Ottawa incidents, built from `data/ottawa.json`; never edited by hand |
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
| `.github/workflows/scan-feeds.yml` | Runs `scripts/scan-feeds.js` every 4 hours; it opens a candidate issue for each new matching story |
| `.github/workflows/post-bluesky.yml` | Runs `scripts/post-bluesky.js` when `data/ottawa.json` changes on `main`; it posts new incidents to Bluesky |
| `.github/workflows/preview-image.yml` | Runs `scripts/preview-image.js`, which redraws the link preview image `assets/og/ottawa.png` and the pages' `og:` tags, and commits them to `main` |
| `.github/workflows/geojson.yml` | Runs `scripts/build-geojson.js`, which rebuilds `data/ottawa.geojson`, and commits it to `main` |

Relative links are used throughout, so the site also works from a `github.io` project URL before the custom domain is set.

### URLs

City paths use lowercase slugs, not subdomains.

| Path | Content |
|---|---|
| `/` | Redirects to `/ottawa` for now. Can become a city picker later. |
| `/ottawa` | Home page |
| `/ottawa/map` | Map page |
| `/ottawa/about` | About: why the site exists, how we count, related projects |

### Home page

- A large number: **days since the last documented person struck**.
- A list of recent incidents: date, mode, approximate location if known, severity if known, and links to sources.
- "Tracking since January 1, 2026" and a link to how the data works.

### Map page

Approximate incident locations. Incidents without coordinates appear in the list but not on the map.

The base map uses [Protomaps](https://protomaps.com/): a single map file covering only the Ottawa area, self-hosted on Pages, refreshed about once a year. No third-party tile service or API key.

- **Markers:** colour shows the outcome (killed, serious injuries, injured, not reported) and the symbol shows who was struck (pedestrian, cyclist, e-scooter or e-bike rider, mobility device user, not reported).
- **Filters:** year (this year by default, or all years), who was struck, and outcome. Filters are kept in the address (`?year=all&mode=cyclist`) so a filtered map can be shared. Month-only dates show under their year.
- **Clusters:** nearby markers group into a numbered circle when zoomed out and split apart as you zoom in. Incidents at the same spot never split, so tapping them lists them all.
- **Popup:** tapping a marker shows the date, outcome, who was struck, location, notes, source links and the incident ID, which links to the entry on the list.
- **Status line:** "N of M matching incidents are on the map", so incidents without coordinates aren't silently missing.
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

**Refreshing the base map.** The *Build base map* workflow cuts the area in `config/basemap.json` out of the latest Protomaps daily build of OpenStreetMap and saves `assets/map/ottawa.pmtiles`. It runs every January 15, whenever `config/basemap.json` changes, or by hand from the Actions tab (*Run workflow*). On `main` it opens a pull request with the new file; on any other branch it commits to that branch. The file is about 30 MB at zoom 14 (the map stretches it for closer zooms). The workflow fails if it grows past `maxMegabytes` (90), well under GitHub's 100 MB file limit and Pages' 1 GB site limit. Each refresh adds a new copy to the repository history, which is fine at once a year.

**Wards.** The map has a ward filter when the city has a ward boundaries file. Wards are not stored in the data: the page works out each incident's ward from its `lat`/`lng`, so incidents without coordinates have no ward, and one right on a boundary may land in the ward next door (coordinates are rounded to about 100 m). A city without an entry in `config/wards.json` simply has no ward filter. The *Build ward boundaries* workflow downloads the boundaries named in `config/wards.json` from the city's ArcGIS service, simplified by the server to about 20 m, and saves them under `assets/map/`. It runs when that file or `scripts/build-wards.js` changes, or by hand; on `main` it opens a pull request. Ottawa's current wards (24, in force since the 2022 election) are the City's *Wards 2022-2026* layer. If the City redraws its wards, point `source` at the new layer and update `expectedCount`.

### Client-side computation

The page loads one events file and computes everything in the browser:

- **Days since** = days between today and the most recent `date`, both in Ottawa's time zone (`America/Toronto`). Only entries with a full `YYYY-MM-DD` date count. Month-only dates (`YYYY-MM`) are listed but excluded from days-since.
- Entries with `status: unverified` or `status: retracted` are excluded from the list, the map and days-since.
- Counts (for example, incidents this year) are computed from the same filtered set.
- **Yearly counters** count people, not incidents: people killed and people injured this year so far. Killed is `killed` (or 1 when `severity` is `killed` and one person was struck); injured is everyone else struck, whatever the reported severity, including none. Month-only dates count toward their year. From the second tracked year on, each number also shows the total up to the same date last year (Feb 29 compares with Feb 28; month-only dates count once their month has ended), plus last year's full totals.

## 5. Data

One file per city holds all incidents: `data/<city>.json`, for example `data/ottawa.json`. The file is a JSON array of incidents. The live file contains only real, sourced incidents; example data lives in `tests/fixtures/`.

### Schema v1

Required:

| Field | Type | Notes |
|---|---|---|
| `id` | string | `<city prefix>-<date>-<letter>`, e.g. `ott-2026-12-09-a`, then `-b`, `-c` for more incidents that day (after `-z` comes `-aa`). A month-only date gives `ott-2026-02-a`. Ottawa's prefix is `ott`. Set from the date when the entry is created and never changed, even if the date is later corrected; never reused, including for retracted entries. |
| `date` | string | `YYYY-MM-DD`, or `YYYY-MM` when only the month is known. Date of the incident, not of the report. |
| `mode` | string | One of `pedestrian`, `cyclist`, `micromobility`, `mobility_device`, `unknown`. |
| `sources` | array | At least one `{ "url", "archive" }` pair. `archive` is a Wayback Machine snapshot. Not required for `unverified` entries. |

Optional (omit when unknown):

| Field | Type | Notes |
|---|---|---|
| `location` | string | Plain text, such as an intersection or "Bank St near Gladstone Ave". Never a house number, so it can't start with a digit (write "Hwy 417"). |
| `lat`, `lng` | number | Rounded to the intersection or block: at most 3 decimals (about 100 m). Both or neither. Must fall inside the city. |
| `severity` | string | `injured`, `serious` or `killed`. Omit if the report doesn't say. |
| `count` | integer | People struck, when more than one (2 or more). Missing means one. |
| `killed` | integer | How many of the people struck died. Only with `count` and `severity: killed`, where it is required. |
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

### Multiple people struck

One incident with several people struck is one entry with `count: N`. `severity` is the most severe outcome, `killed` says how many died when `severity` is `killed`, and `notes` gives the breakdown (for example, "One killed, one injured."). Revisit with a per-person list only if this becomes common.

A story that describes several separate incidents (a roundup) becomes one entry per incident, each citing the same source. Approval refuses a source that another entry already cites unless both entries have a location and the locations differ, so a reposted story is still caught as a duplicate.

### Validation

`npm test` runs `scripts/validate.js` on every `data/*.json` file and then the unit tests. Besides the schema it checks: unique ids, the city's id prefix, a real date inside the id, real calendar dates, no dates in the future or before tracking started, `updated` not before `date`, coordinate precision and city bounds. The same check runs as a GitHub Action on every pull request.

### Verification

Verified public sources are news outlets, police, paramedics and the City.

Reports from eyewitnesses or ordinary social media posts are logged with `status: unverified`. They stay hidden from the site until a verified source is linked, at which point `status` is removed and the entry is published.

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

`.github/workflows/scan-feeds.yml` runs `scripts/scan-feeds.js` every 4 hours (and by hand from the Actions tab, with a dry-run option that only lists what it would open). The feeds and keywords are in `config/scanner.json`, so changing them doesn't need code.

| Feed | How it's read | Notes |
|---|---|---|
| CTV News Ottawa | RSS: `ctvnews.ca/arc/outboundfeeds/rss/category/ottawa/` | Source of most backfilled entries. Bell Media: CP24 and CFRA republish some of the same stories. |
| Ottawa Citizen | Google News search limited to `ottawacitizen.com` | Postmedia. The site no longer serves RSS: every feed URL redirects to the home page. Kept on (December 2026) when the other Google searches were switched off: it returns only the Citizen's own stories. |
| Ottawa Sun | RSS: `ottawasun.com/category/news/local-news/feed` | Postmedia; often the same story as the Citizen. |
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
| Coordinates | `lat`, `lng` | "45.4153, -75.6881" or a map link containing the pair. Rounded to 3 decimals. |
| People struck | `count` | Only stored when 2 or more. |
| Source type | `status` | "Unverified" sets `status: unverified`. |

### Approval

Adding the `approved` label runs `.github/workflows/approve-issue.yml`. It does nothing unless the label was added by the repository owner. The workflow:

1. Reads the issue form (as data; nothing in the issue is executed).
2. Requests Wayback snapshots for sources without one, except for sites listed in `config/manual-archive.json` (currently `cbc.ca` and `facebook.com`). Those are never sent to Wayback: the issue gets a "Manual archive needed" comment and the `needs-manual-archive` label, the `approved` label comes off, and David pastes a snapshot he made himself into Archive URL before approving again. A site that keeps failing gets added to that list, with the reason and the date.
3. Assigns the `id`: the first free letter for that date, counting entries on `main` and ids reserved by other pending approvals.
4. Inserts the entry in date order, runs the full validator on the resulting file, and opens a pull request from branch `add/<id>` that says `Closes #<issue>`. The branch name reserves the id, so two approvals at once can't take the same one.
5. Comments on the issue with the pull request link. Merging the pull request publishes the entry and closes the issue.

If anything is wrong (bad date, a house number in the location, a source already used by another entry, Wayback failing), the workflow comments on the issue saying what to fix and removes the label. Archive problems also add the `needs-manual-archive` label, so issues waiting on a hand-made snapshot can be filtered; a successful approval removes it. Edit the issue and add the label again. Approving the same issue again rebuilds its pull request from the latest `main`, which is also how to fix a pull request that conflicts after another one merged.

Pull requests opened by the workflow's token don't trigger other workflows, so `validate.yml` doesn't run on them; the approval workflow runs the same validator before opening them.

### Archiving sources in bulk

Entries added outside the issue flow, such as the 2026 backfill, may use a placeholder archive link: `https://web.archive.org/web/2026/<url>`, which only looks up the nearest capture. Pushing a branch (not `main`) that changes `data/` runs `.github/workflows/archive-sources.yml`, which can also be started by hand from the Actions tab. It asks the Wayback Machine for a snapshot of every source whose archive link has no 14-digit timestamp, runs `npm test`, and commits the real links back to the branch. Sites in `config/manual-archive.json` are skipped. The run summary lists those, and any that Wayback couldn't save, for David to archive by hand.

Repository settings this needs: the `approved`, `incident`, `correction` and `needs-manual-archive` labels (the scanner creates `candidate`, `scanner-problem` and `police report` itself), and "Allow GitHub Actions to create and approve pull requests" under Settings › Actions › General.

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

1. The entry's `notes`, or, without notes, a sentence built from the fields with the driver as the actor. For an update, `Update: ` and the "What changed" text.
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

When someone shares a link to the site, Bluesky, Mastodon, Signal and others show a card with `assets/og/ottawa.png`: this year's people killed and injured, counted by the same `yearTotals()` as the home page, rather than the "days since" number. `scripts/preview-image.js` draws it as SVG and turns it into a 1200×630 PNG with `@resvg/resvg-js`, using the Inter font in `scripts/fonts/` (SIL Open Font License) so it looks the same on any machine. It also writes the `og:` and `twitter:card` tags in every page's `<head>`, between `<!-- link preview -->` comments. The image URL ends in `?v=<year>-<killed>-<injured>`, so sites that cache previews fetch the new one when the numbers change.

`.github/workflows/preview-image.yml` runs it whenever `data/ottawa.json` changes on `main`, on January 1 to start the new year at zero, and by hand. If anything changed, it commits the image and pages straight to `main`. Approval pull requests don't touch the image, so they never conflict over it.

### GeoJSON export

`data/ottawa.geojson` offers the data in GeoJSON (RFC 7946), the format map tools such as QGIS, uMap, Felt and geojson.io open directly. `data/ottawa.json` stays the master copy; the GeoJSON is rebuilt from it by `scripts/build-geojson.js` and never edited by hand.

- It holds the same incidents as the map: published (not unverified or retracted) and with coordinates. Each is a `Point` feature, with coordinates in GeoJSON's `[lng, lat]` order and the incident `id` as the feature id.
- Every feature has the same properties, `null` when unknown: `id`, `date`, `mode`, `severity`, `people`, `killed`, `injured`, `location`, `notes`, `updated`, `source` (the first source's link) and `permalink` (the incident on the site, which lists every source and archived copy). `people`, `killed` and `injured` are counted per person as on the home page, so they always hold a number.
- One feature per line, so changes show up as small diffs.

`.github/workflows/geojson.yml` runs it whenever `data/ottawa.json` changes on `main`, and by hand, and commits the file straight to `main` if it changed. Like the link preview, approval pull requests don't touch it. The about page links both files.

### LLM assistance (later, optional)

Not part of launch. A later option is a small model, such as Claude Haiku, that reads the candidate article and **comments** suggested field values on the issue. It never edits data or applies labels. Its API key lives in Actions secrets with a spending cap.

## 7. Privacy, copyright and security

- **Never recorded:** names, exact ages, exact addresses, licence plates, precise coordinates, photos. This applies to issues too, since public issues are as permanent as commits.
- **Age:** notes may give a decade range as the source reports it ("in his 50s", "in her 20s") or a broad word such as child, teen or senior. Never an exact age, even when the article prints one: "a 74-year-old woman" becomes "a woman in her 70s".
- **Coordinates** are rounded to the intersection or block.
- **Sources:** link to the original and to a Wayback snapshot. Never copy article text or images. Notes are written in our own words.
- **Voice:** our notes and summaries use the active voice and name the driver as the actor: "a driver struck a pedestrian", "a cube van driver hit an e-bike rider". Never use the passive or shared-blame phrasing common in news coverage ("pedestrian struck by vehicle", "an e-bike and a van collided"). Vehicles don't act on their own; that is the point of the site's name. We describe the problem as **traffic violence**, never "accidents"; the about page explains the term.
- **Secrets:** any keys go in Actions secrets. Workflows triggered from forks never receive secrets.
- **Third-party Actions** are pinned to a full commit SHA.
- **Approval** is limited to the maintainer: only an `approved` label applied by a repository maintainer triggers a commit.

## 8. Backfill

Incidents from January 1, 2026 onward are entered through the same issue flow. Published 2026 counts from news coverage are used as a cross-check: if the dataset's count for a period is below the reported figure, there are missed incidents to find.

## 9. Future

- More cities, each with its own slug and events file, and `/` becomes a city picker.
- Optional LLM suggestions on issues (section 6).

## 10. Open items for build time

- Confirm on the first run that each feed URL in `config/scanner.json` works from GitHub Actions.
- Optional: a feed for OPP highway releases.
