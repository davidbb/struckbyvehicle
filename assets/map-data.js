// Pure functions for the map page, shared with the Node tests. No DOM access here.

import { publishedIncidents } from './incidents.js';

export const ALL = 'all';

/** Severity key used for filtering and marker colour. Blank severity is "unknown". */
export function severityKey(incident) {
  return ['killed', 'serious', 'injured'].includes(incident.severity) ? incident.severity : 'unknown';
}

export const MODES = ['pedestrian', 'cyclist', 'micromobility', 'mobility_device', 'unknown'];

export function modeKey(incident) {
  return MODES.includes(incident.mode) ? incident.mode : 'unknown';
}

/** Year of an incident's date. Month-only dates (YYYY-MM) count in their year. */
export function incidentYear(incident) {
  return Number(String(incident.date).slice(0, 4));
}

export function hasCoordinates(incident) {
  return Number.isFinite(incident.lat) && Number.isFinite(incident.lng);
}

/**
 * Years to offer in the year filter, newest first: every year from the start
 * of tracking to the current year, plus any year that has published data.
 */
export function yearOptions(incidents, currentYear, trackingYear) {
  const years = new Set([currentYear]);
  if (Number.isInteger(trackingYear)) {
    for (let y = trackingYear; y <= currentYear; y += 1) years.add(y);
  }
  for (const i of publishedIncidents(incidents)) {
    const y = incidentYear(i);
    if (Number.isInteger(y)) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

/**
 * Published incidents that match the filters. Each filter is a value or ALL.
 * `year` may be a number or a numeric string.
 */
export function filterIncidents(incidents, { year = ALL, mode = ALL, severity = ALL } = {}) {
  return publishedIncidents(incidents).filter((i) => (
    (year === ALL || incidentYear(i) === Number(year))
    && (mode === ALL || modeKey(i) === mode)
    && (severity === ALL || severityKey(i) === severity)
  ));
}

/** GeoJSON points for the incidents that have coordinates. */
export function toGeoJSON(incidents) {
  return {
    type: 'FeatureCollection',
    features: incidents.filter(hasCoordinates).map((i) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [i.lng, i.lat] },
      properties: {
        id: i.id,
        mode: modeKey(i),
        severity: severityKey(i),
        // Draw the most severe incidents on top.
        rank: { killed: 3, serious: 2, injured: 1, unknown: 0 }[severityKey(i)],
      },
    })),
  };
}

/** "12 of 30 incidents are on the map." and the like, for the status line. */
export function mappedSummary(incidents) {
  const total = incidents.length;
  const mapped = incidents.filter(hasCoordinates).length;
  const noun = total === 1 ? 'incident' : 'incidents';
  let text;
  if (total === 0) text = 'No documented incidents match these filters.';
  else if (mapped === total) text = total === 1 ? 'The 1 matching incident is on the map.' : `All ${total} matching incidents are on the map.`;
  else if (mapped === 0) text = `None of the ${total} matching ${noun} has a map location yet.`;
  else text = `${mapped} of ${total} matching ${noun} are on the map.`;
  return { total, mapped, text };
}

/** [[west, south], [east, north]] around the points, or null when there are none. */
export function boundsOf(incidents) {
  const pts = incidents.filter(hasCoordinates);
  if (pts.length === 0) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts) {
    w = Math.min(w, p.lng); e = Math.max(e, p.lng);
    s = Math.min(s, p.lat); n = Math.max(n, p.lat);
  }
  return [[w, s], [e, n]];
}

/** Read filters from a query string, ignoring anything unexpected. */
export function parseFilters(search, years) {
  const params = new URLSearchParams(search);
  const year = params.get('year');
  const mode = params.get('mode');
  const severity = params.get('severity');
  return {
    year: year === ALL || years.includes(Number(year)) ? (year === ALL ? ALL : Number(year)) : undefined,
    mode: mode && MODES.includes(mode) ? mode : undefined,
    severity: severity && ['killed', 'serious', 'injured', 'unknown'].includes(severity) ? severity : undefined,
  };
}
