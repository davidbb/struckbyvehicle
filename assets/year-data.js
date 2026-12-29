// Pure functions for the year in review page, shared with the Node tests. No DOM access here.

import { publishedIncidents, peopleStruck } from './incidents.js';
import { MODES, modeKey, incidentYear, wardsOf, wardOptions } from './map-data.js';

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Incidents and people struck, killed and injured among the given incidents. */
export function tally(incidents) {
  const t = { incidents: 0, people: 0, killed: 0, injured: 0 };
  for (const i of incidents) {
    const p = peopleStruck(i);
    t.incidents += 1;
    t.people += p.people;
    t.killed += p.killed;
    t.injured += p.injured;
  }
  return t;
}

/** Unverified reports of one year: first-hand accounts with no public source, never counted. */
export function unverifiedInYear(incidents, year) {
  return (Array.isArray(incidents) ? incidents : [])
    .filter((i) => i?.status === 'unverified' && typeof i.date === 'string' && incidentYear(i) === year);
}

/** Published incidents of one year, month-only dates included. */
export function incidentsInYear(incidents, year) {
  return publishedIncidents(incidents).filter((i) => incidentYear(i) === year);
}

/** Twelve tallies, January first. */
export function byMonth(incidents) {
  return Array.from({ length: 12 }, (_, m) => (
    tally(incidents.filter((i) => Number(i.date.slice(5, 7)) === m + 1))
  ));
}

/** A tally for each mode that has anyone, most people first. */
export function byMode(incidents) {
  return MODES
    .map((mode) => ({ mode, ...tally(incidents.filter((i) => modeKey(i) === mode)) }))
    .filter((m) => m.people > 0)
    .sort((a, b) => b.people - a.people);
}

/**
 * A tally for each ward, most people first, then most killed. As on the map,
 * an incident on a border counts for every ward it touches, so the rows can
 * add up to more than the year's totals. `shared` is how many incidents
 * count for more than one ward; `unplaced` is how many have no ward.
 */
export function byWard(incidents, wards) {
  const rows = wardOptions(wards).map((w) => ({
    ...w,
    ...tally(incidents.filter((i) => wardsOf(i, wards).some((x) => x.id === w.id))),
  }));
  return {
    rows: rows.filter((r) => r.people > 0)
      .sort((a, b) => b.people - a.people || b.killed - a.killed || Number(a.id) - Number(b.id)),
    none: rows.filter((r) => r.people === 0),
    shared: incidents.filter((i) => wardsOf(i, wards).length > 1).length,
    unplaced: incidents.filter((i) => wardsOf(i, wards).length === 0).length,
  };
}

/** Days from January 1 through `today`, or the whole year once it is over. */
function daysElapsed(year, today) {
  const start = Date.UTC(year, 0, 1);
  const end = Math.min(Date.parse(today), Date.UTC(year, 11, 31));
  return Math.round((end - start) / 86400000) + 1;
}

/**
 * Average days per incident so far in the year, to one decimal ("5.6"), or
 * null without incidents. A trailing ".0" is dropped.
 */
export function daysPerIncident(incidents, year, today) {
  if (incidents.length === 0) return null;
  return String(Math.round((daysElapsed(year, today) / incidents.length) * 10) / 10);
}

/**
 * Links that open a site's own "write a post" page with the text and link
 * filled in. Plain links: nothing loads from those sites until one is chosen.
 */
export function shareLinks(text, url) {
  const t = encodeURIComponent(text);
  const u = encodeURIComponent(url);
  const both = encodeURIComponent(`${text} ${url}`);
  return [
    { name: 'Bluesky', href: `https://bsky.app/intent/compose?text=${both}` },
    { name: 'Mastodon', href: `https://share.joinmastodon.org/#text=${both}` },
    { name: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { name: 'Reddit', href: `https://www.reddit.com/submit?url=${u}&title=${t}` },
    { name: 'X', href: `https://x.com/intent/tweet?text=${t}&url=${u}` },
  ];
}

/** The date with the most people struck, or null when there is none or a tie. */
export function worstDay(incidents) {
  const dates = [...new Set(incidents.map((i) => i.date).filter((d) => FULL_DATE.test(d)))];
  const days = dates.map((date) => ({ date, ...tally(incidents.filter((i) => i.date === date)) }))
    .sort((a, b) => b.people - a.people);
  if (days.length === 0 || days[0].people === days[1]?.people) return null;
  return days[0];
}

/**
 * The longest run of days between two consecutive incidents, or null. The
 * first of equally long runs wins. Month-only dates are ignored, as in
 * "days since".
 */
export function longestGap(incidents) {
  const dates = [...new Set(incidents.map((i) => i.date).filter((d) => FULL_DATE.test(d)))].sort();
  let best = null;
  for (let i = 1; i < dates.length; i += 1) {
    const days = Math.round((Date.parse(dates[i]) - Date.parse(dates[i - 1])) / 86400000);
    if (!best || days > best.days) best = { days, from: dates[i - 1], to: dates[i] };
  }
  return best;
}
