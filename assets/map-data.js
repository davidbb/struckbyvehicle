// Pure functions for the map page, shared with the Node tests. No DOM access here.

import { publishedIncidents } from './incidents.js';
import { roadClassOf, ROAD_CLASSES } from './roads.js';

export const ALL = 'all';

/** Severity key used for filtering and marker colour. Blank severity is "unknown". */
export function severityKey(incident) {
  return ['killed', 'serious', 'injured'].includes(incident.severity) ? incident.severity : 'unknown';
}

export const MODES = ['pedestrian', 'cyclist', 'e_bike', 'micromobility', 'mobility_device', 'unknown'];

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
 * The year the map opens on: the current year once it has an incident on the
 * map. Until then (every January 1, for a start) it opens on last year, if
 * last year was tracked, so the map isn't empty.
 */
export function defaultYear(incidents, currentYear, trackingYear) {
  const mappedThisYear = publishedIncidents(incidents)
    .some((i) => incidentYear(i) === currentYear && hasCoordinates(i));
  if (mappedThisYear) return currentYear;
  const last = currentYear - 1;
  return Number.isInteger(trackingYear) && last >= trackingYear ? last : currentYear;
}

/** Unverified reports: first-hand accounts with no public source yet. Never counted anywhere. */
export function isUnverified(incident) {
  return incident?.status === 'unverified';
}

/**
 * Published incidents that match the filters, plus unverified reports when
 * `unverified` is true. Each other filter is a value or ALL. `year` may be a
 * number or a numeric string. Retracted entries are never included.
 */
export function filterIncidents(incidents, {
  year = ALL, mode = ALL, severity = ALL, ward = ALL, wards = null, road = ALL, roads = null, unverified = false,
} = {}) {
  const pool = publishedIncidents(incidents);
  if (unverified) pool.push(...(Array.isArray(incidents) ? incidents : []).filter((i) => isUnverified(i) && typeof i.date === 'string'));
  return pool.filter((i) => (
    (year === ALL || incidentYear(i) === Number(year))
    && (mode === ALL || modeKey(i) === mode)
    && (severity === ALL || severityKey(i) === severity)
    && (ward === ALL || wardsOf(i, wards).some((w) => w.id === ward))
    && (road === ALL || (roadClassOf(i, roads).class || 'unknown') === road)
  ));
}

// ---- Wards ----------------------------------------------------------------
// A city may have a ward boundaries file (see config/wards.json). Each
// incident's ward is worked out here from its lat/lng, so the data files
// never store it. Incidents without coordinates have no ward.

/** Is [x, y] inside the ring? Ray casting; points on an edge may go either way. */
function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Polygon rings: the first is the outline, the rest are holes. */
function inPolygon(point, rings) {
  return inRing(point, rings[0]) && !rings.slice(1).some((hole) => inRing(point, hole));
}

export function featureContains(feature, point) {
  const g = feature.geometry;
  if (g?.type === 'Polygon') return inPolygon(point, g.coordinates);
  if (g?.type === 'MultiPolygon') return g.coordinates.some((rings) => inPolygon(point, rings));
  return false;
}

/**
 * How close, in metres, an incident can be to a neighbouring ward and still
 * count for it. Many incidents are mapped at an intersection whose streets
 * are the boundary, coordinates are rounded to 3 decimals (up to ~70 m off)
 * and the boundaries are simplified to ~20 m, so a strict test can put an
 * incident on either side. Within this distance it counts for both wards.
 * In the 2026 data, the incidents at boundary streets are all within 50 m
 * of the next ward and the rest are more than 130 m away.
 */
export const WARD_BUFFER_METRES = 100;

/** Distance in metres from point p to segment a-b, all [lng, lat]. */
function segmentMetres(p, a, b) {
  const ky = 111320;
  const kx = ky * Math.cos((p[1] * Math.PI) / 180);
  const ax = (a[0] - p[0]) * kx;
  const ay = (a[1] - p[1]) * ky;
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * ky;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Distance in metres from a point to the nearest edge of a ward. */
function edgeMetres(feature, point) {
  const g = feature.geometry;
  const polygons = g?.type === 'Polygon' ? [g.coordinates] : (g?.type === 'MultiPolygon' ? g.coordinates : []);
  let best = Infinity;
  for (const ring of polygons.flat()) {
    for (let i = 1; i < ring.length; i += 1) best = Math.min(best, segmentMetres(point, ring[i - 1], ring[i]));
  }
  return best;
}

/**
 * The wards an incident counts for, as feature properties ({ id, name }):
 * the ward its coordinates fall in first, then any other ward within
 * WARD_BUFFER_METRES, nearest first. Empty without coordinates.
 */
export function wardsOf(incident, wards) {
  if (!hasCoordinates(incident) || !wards?.features) return [];
  if (!wardCache.has(wards)) wardCache.set(wards, new Map());
  const cache = wardCache.get(wards);
  const key = `${incident.lng},${incident.lat}`;
  if (!cache.has(key)) {
    const point = [incident.lng, incident.lat];
    const inside = wards.features.find((f) => featureContains(f, point));
    const near = wards.features
      .filter((f) => f !== inside)
      .map((f) => [edgeMetres(f, point), f])
      .filter(([m]) => m <= WARD_BUFFER_METRES)
      .sort((a, b) => a[0] - b[0])
      .map(([, f]) => f);
    cache.set(key, (inside ? [inside, ...near] : near).map((f) => f.properties));
  }
  return cache.get(key);
}
const wardCache = new WeakMap();

/** The ward an incident falls in (else the nearest one within the buffer), or null. */
export function wardOf(incident, wards) {
  return wardsOf(incident, wards)[0] || null;
}

/** Wards for the filter, in file order: [{ id, name }]. */
export function wardOptions(wards) {
  return (wards?.features || [])
    .map((f) => f.properties)
    .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string');
}

/** [[west, south], [east, north]] around one ward, or null. */
export function wardBounds(wards, id) {
  const f = wards?.features?.find((w) => w.properties?.id === id);
  if (!f) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => {
    if (typeof c[0] === 'number') {
      w = Math.min(w, c[0]); e = Math.max(e, c[0]);
      s = Math.min(s, c[1]); n = Math.max(n, c[1]);
    } else c.forEach(walk);
  };
  walk(f.geometry.coordinates);
  return Number.isFinite(w) ? [[w, s], [e, n]] : null;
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
        unverified: isUnverified(i),
        // Draw the most severe incidents on top, and unverified reports under everything.
        rank: isUnverified(i) ? -1 : { killed: 3, serious: 2, injured: 1, unknown: 0 }[severityKey(i)],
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
export function parseFilters(search, years, wardIds = []) {
  const params = new URLSearchParams(search);
  const ward = params.get('ward');
  const year = params.get('year');
  const mode = params.get('mode');
  const severity = params.get('severity');
  const road = params.get('road');
  return {
    unverified: params.get('unverified') === '1' || undefined,
    year: year === ALL || years.includes(Number(year)) ? (year === ALL ? ALL : Number(year)) : undefined,
    mode: mode && MODES.includes(mode) ? mode : undefined,
    severity: severity && ['killed', 'serious', 'injured', 'unknown'].includes(severity) ? severity : undefined,
    ward: ward && wardIds.includes(ward) ? ward : undefined,
    road: road && [...ROAD_CLASSES, 'unknown'].includes(road) ? road : undefined,
  };
}
