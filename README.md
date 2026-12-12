# Struck by Vehicle

**[struckbyvehicle.ca](https://struckbyvehicle.ca)** is a public record of people struck by vehicles in Ottawa.

News coverage has reported 2026 as Ottawa's deadliest year, and the City's study of dangerous intersections isn't finished yet. Until there's an official picture, this site keeps a running, sourced count so residents, journalists and councillors can see how often it happens and roughly where.

> The site is in planning. Nothing is live yet.

## What you'll see

- **Days since** the last documented person struck by a vehicle in Ottawa.
- **Recent incidents**, each linked to a news report or police release.
- **A map** of approximate locations at [struckbyvehicle.ca/ottawa/map](https://struckbyvehicle.ca/ottawa/map).

Tracking since January 1, 2026.

## What counts

Anyone struck by a vehicle who wasn't inside a motor vehicle: pedestrians, cyclists, e-scooter and e-bike riders, and people using wheelchairs or mobility scooters. Any location in Ottawa counts, whether or not an injury was reported.

Not included: motorcyclists, people inside cars, trucks or buses, and near-misses with no contact.

## How the data works

- New stories are found automatically in local news and police feeds, but **a person checks every one** before it's published.
- Every incident links to at least one verified public source (news, police, paramedics or the City) and to an archived copy of that source.
- Reports that only come from eyewitnesses or social media are held back until a verified source confirms them.
- Many reports are brief, so many incidents have blank fields. Blank means unknown.
- Mistakes are corrected in the open. Corrected entries show the date and what changed. Incidents found to be wrong are marked retracted, not deleted.
- The data lives in this repository. Its full history is public.

Details are in the [design document](docs/DESIGN.md).

## Privacy and sources

We never record names, ages, exact addresses or precise locations. Map points are rounded to the nearest intersection or block.

We link to original reporting and never copy articles or photos.

## Report an incident or a correction

[Open an issue](https://github.com/davidbb/struckbyvehicle/issues/new/choose) using the **Report an incident** form, with a link to a news story, police release or other public source. For a mistake, use **Correct an incident** with the incident ID shown on the site.

Please don't include anyone's name or personal details in an issue. Issues are public and permanent.

## Other cities

Ottawa is first. The site is built so other cities can be added later.

## Working on the site

The site is plain HTML, CSS and JavaScript with no build step. To preview it, serve the repository root with any static server (for example `npx serve .`) and open `/ottawa/`. The map at `/ottawa/map/` needs a server that answers range requests (`npx serve .` does; Python's `http.server` doesn't). To check the data and run the tests, use Node 22 or later: `npm ci && npm test`.
