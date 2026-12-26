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
