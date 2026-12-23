# Struck by Vehicle

**[struckbyvehicle.ca/ottawa](https://struckbyvehicle.ca/ottawa)** is a public record of traffic violence in Ottawa: the people drivers have struck.

News coverage has reported 2026 as Ottawa's deadliest year, and the City's study of dangerous intersections isn't finished yet. Until there's an official picture, this site keeps a running, sourced count so residents, journalists and councillors can see how often it happens and roughly where.

## Status

The site is live. It lists every incident we've documented in Ottawa since January 1, 2026, each with a source.

A map of approximate locations is at [struckbyvehicle.ca/ottawa/map](https://struckbyvehicle.ca/ottawa/map/). Nearly every incident is on it. The few without a known location are still listed on the main page.

The [about page](https://struckbyvehicle.ca/ottawa/about/) explains why the site exists, why we call it traffic violence, our methodology, and links to related projects.

The [Data page](https://struckbyvehicle.ca/ottawa/data/) has the data as JSON, GeoJSON and CSV, with every field explained. To follow new incidents in a feed reader, use the RSS feed at [struckbyvehicle.ca/ottawa/feed.xml](https://struckbyvehicle.ca/ottawa/feed.xml). The data is licensed [CC BY 4.0](data/LICENSE.md): credit it as "Data: Struck by Vehicle (struckbyvehicle.ca), CC BY 4.0".

## What you'll see

- **Days since** a driver last struck someone in Ottawa, as far as we've documented.
- **This year's totals:** how many people drivers have killed and injured in 2026.
- **Recent incidents**, each linked to a news report or police release.
- **A link for each incident** (for example `struckbyvehicle.ca/ottawa/#ott-2026-12-09-a`) that you can share, and that opens it on the list or the map.
- **A map** of approximate locations, filtered by year, who was struck and outcome.

Tracking since January 1, 2026.

## What counts

Anyone a driver struck who wasn't inside a motor vehicle: pedestrians, cyclists, e-scooter and e-bike riders, and people using wheelchairs or mobility scooters. Any location in Ottawa counts, whether or not an injury was reported.

Not included: motorcyclists, people inside cars, trucks or buses, and near-misses with no contact.

## How the data works

- Every 4 hours, a scanner reads local news and police feeds and opens an issue for each story that might be a new incident. **A person checks every one** before anything is published.
- To save typing, Claude (an AI model) can read a story and pre-fill the issue's blank fields. It can't publish anything, and a person checks its answers against the source.
- Approving an issue opens a pull request that adds the incident and saves an archived copy of each source on the Wayback Machine.
- Every incident links to at least one verified public source (news, police, paramedics or the City) and to an archived copy of that source.
- Reports that only come from eyewitnesses or social media are held back until a verified source confirms them.
- Many reports are brief, so many incidents have blank fields. Blank means unknown.
- Mistakes are corrected in the open. Corrected entries show the date they were updated, linked to their change history on GitHub. Incidents found to be wrong are marked retracted, not deleted.
- The data lives in this repository. Its full history is public.

Details are in the [design document](docs/DESIGN.md).

## Privacy and sources

We never record names, exact ages, exact addresses or precise locations. A rough age as reported, like "a man in his 50s", is fine. Map points are rounded to the nearest intersection or block.

We link to original reporting and never copy articles or photos.

## Report an incident or a correction

[Open an issue](https://github.com/davidbb/struckbyvehicle/issues/new/choose) using the **Report an incident** form, with a link to a news story, police release or other public source. For a mistake, use **Correct an incident** with the incident ID shown on the site.

Please don't include anyone's name or personal details in an issue. Issues are public and permanent.

New incidents are also posted to Bluesky automatically when they're published (see [docs/DESIGN.md](docs/DESIGN.md#automated-posting-to-bluesky)).

## Related projects

Other people are documenting the same problem. The list lives on the [about page](https://struckbyvehicle.ca/ottawa/about/#related), so there's one place to update it.

## Other cities

Ottawa is first. The site is built so other cities can be added later.

## Working on the site

The site is plain HTML, CSS and JavaScript with no build step. To preview it, serve the repository root with any static server (for example `npx serve .`) and open `/ottawa/`. The map at `/ottawa/map/` needs a server that answers range requests (`npx serve .` does; Python's `http.server` doesn't). To check the data and run the tests, use Node 22 or later: `npm ci && npm test`.
