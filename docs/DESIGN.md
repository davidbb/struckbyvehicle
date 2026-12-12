# struckbyvehicle.ca — Design

Status: v1 design, agreed December 2026. Phase 1 (data file, schema, validation and the `/ottawa` home page) is built, and so are the issue forms and the approval workflow. The map page and the feed scanner are not built yet.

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
5. **Privacy first.** No names, ages, exact addresses or precise coordinates, ever. Git history is permanent, so this is enforced before anything is committed.
6. **No hidden state.** No database. The data is a file in the repository, and git history is the audit trail.
7. **Prefer false alarms over misses.** The scanner is tuned to over-report. Rejecting a candidate costs seconds; a missed incident undermines the count.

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
| `assets/incidents.js` | Pure functions (days since, filtering, sorting, formatting) shared by the page and the tests |
| `assets/app.js`, `assets/style.css` | Page rendering and styles |
| `data/ottawa.json` | Ottawa incidents (live, public) |
| `schema/incidents.schema.json` | JSON Schema for a city's incidents file |
| `scripts/validate.js` | Schema check plus rules a schema can't express |
| `tests/` | Node tests; `tests/fixtures/` holds clearly fake example data that is never published |
| `.github/workflows/validate.yml` | Runs `npm test` on every pull request and push to `main` |
| `.github/ISSUE_TEMPLATE/` | "Report an incident" and "Correct an incident" issue forms |
| `.github/workflows/approve-issue.yml` | Runs `scripts/approve-issue.js` when the owner adds the `approved` label |
| `scripts/issue-entry.js` | Pure functions that turn an issue form into an entry or a correction |
| `config/manual-archive.json` | Sites that block automatic Wayback snapshots; their archive links are made by hand |
| `.github/workflows/archive-sources.yml` | Runs `scripts/archive-sources.js`, which swaps placeholder archive links for real snapshots |

Relative links are used throughout, so the site also works from a `github.io` project URL before the custom domain is set.

### URLs

City paths use lowercase slugs, not subdomains.

| Path | Content |
|---|---|
| `/` | Redirects to `/ottawa` for now. Can become a city picker later. |
| `/ottawa` | Home page |
| `/ottawa/map` | Map page |

### Home page

- A large number: **days since the last documented person struck**.
- A list of recent incidents: date, mode, approximate location if known, severity if known, and links to sources.
- "Tracking since January 1, 2026" and a link to how the data works.

### Map page

Approximate incident locations. Incidents without coordinates appear in the list but not on the map.

The base map uses [Protomaps](https://protomaps.com/): a single map file covering only the Ottawa area, self-hosted on Pages, refreshed about once a year. No third-party tile service or API key.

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
| `notes` | string | Short public note in our own words, in the active voice with the driver as the actor (section 7). Used for corrections. |
| `updated` | string | `YYYY-MM-DD`. Set only when an entry is edited after publication. |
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

### Validation

`npm test` runs `scripts/validate.js` on every `data/*.json` file and then the unit tests. Besides the schema it checks: unique ids, the city's id prefix, a real date inside the id, real calendar dates, no dates in the future or before tracking started, `updated` not before `date`, coordinate precision and city bounds. The same check runs as a GitHub Action on every pull request.

### Verification

Verified public sources are news outlets, police, paramedics and the City.

Reports from eyewitnesses or ordinary social media posts are logged with `status: unverified`. They stay hidden from the site until a verified source is linked, at which point `status` is removed and the entry is published.

### Corrections and retractions

- Corrections edit the entry in place, set `updated`, and add a short public `notes` line saying what changed.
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

A scheduled GitHub Action reads RSS feeds:

- Ottawa Police news releases
- CBC Ottawa
- CTV Ottawa
- Ottawa Citizen
- CityNews Ottawa
- Ottawa Paramedic Service posts, if they can be read as a feed

Exact feed URLs are confirmed at build time.

**Keywords.** A story is a candidate when it contains a road-user word *and* a vehicle word:

- Road-user words: pedestrian, cyclist, scooter, struck, hit by (list to grow)
- Vehicle words: vehicle, car, truck, bus, train (list to grow)

"Collision" on its own is not a keyword, since it mostly matches crashes between vehicles.

**Dedupe.** Seen URLs are recorded in a file in the repository, so each story produces at most one issue.

**Misses.** When an incident is found some other way, it's logged along with why the scanner missed it, and the keyword list is adjusted.

### Review

Each candidate becomes an issue containing the headline, link and feed. David opens it, reads the source, and either closes it (not an incident, or a duplicate of an existing entry) or fills in the **Report an incident** issue form (`.github/ISSUE_TEMPLATE/report-incident.yml`). Issue forms work in the GitHub mobile app and a phone browser.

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

Repository settings this needs: the `approved`, `incident`, `correction` and `needs-manual-archive` labels, and "Allow GitHub Actions to create and approve pull requests" under Settings › Actions › General.

### Manual adds

The same issue form, opened by hand. Paste a URL, which works from a phone's share sheet. Same approval step.

### Corrections

The **Correct an incident** form references the incident `id`. Fill in only what changes; blank fields are kept. It can also add a source, change the status (published, unverified, retracted) and remove fields. "What changed" is required and is appended to `notes`. Approval edits the entry in place, sets `updated`, and opens a pull request from branch `fix/<id>-issue-<n>`. The `id` never changes, even when the date does.

### LLM assistance (later, optional)

Not part of launch. A later option is a small model, such as Claude Haiku, that reads the candidate article and **comments** suggested field values on the issue. It never edits data or applies labels. Its API key lives in Actions secrets with a spending cap.

## 7. Privacy, copyright and security

- **Never recorded:** names, ages, exact addresses, licence plates, precise coordinates, photos. This applies to issues too, since public issues are as permanent as commits.
- **Coordinates** are rounded to the intersection or block.
- **Sources:** link to the original and to a Wayback snapshot. Never copy article text or images. Notes are written in our own words.
- **Voice:** our notes and summaries use the active voice and name the driver as the actor: "a driver struck a pedestrian", "a cube van driver hit an e-bike rider". Never use the passive or shared-blame phrasing common in news coverage ("pedestrian struck by vehicle", "an e-bike and a van collided"). Vehicles don't act on their own; that is the point of the site's name.
- **Secrets:** any keys go in Actions secrets. Workflows triggered from forks never receive secrets.
- **Third-party Actions** are pinned to a full commit SHA.
- **Approval** is limited to the maintainer: only an `approved` label applied by a repository maintainer triggers a commit.

## 8. Backfill

Incidents from January 1, 2026 onward are entered through the same issue flow. Published 2026 counts from news coverage are used as a cross-check: if the dataset's count for a period is below the reported figure, there are missed incidents to find.

## 9. Future

- More cities, each with its own slug and events file, and `/` becomes a city picker.
- Optional LLM suggestions on issues (section 6).

## 10. Open items for build time

- Exact feed URLs and whether paramedic posts can be read as a feed.
- Scan schedule.
