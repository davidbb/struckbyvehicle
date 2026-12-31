#!/usr/bin/env node
// Writes data/<city>.geojson, a GeoJSON (RFC 7946) copy of data/<city>.json
// for map tools such as QGIS, uMap, Felt or geojson.io. It holds the incidents
// the map shows: published (not unverified or retracted) and with coordinates.
// data/<city>.json stays the main copy; never edit the GeoJSON by hand.
//
// Run by .github/workflows/geojson.yml when the data changes on main.
// Locally: node scripts/build-geojson.js

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishedIncidents, peopleStruck, incidentPermalink } from '../assets/incidents.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const CITIES = {
  ottawa: { listPage: 'https://struckbyvehicle.ca/ottawa/' },
};

const orNull = (v) => (v === undefined || v === '' ? null : v);

/**
 * One GeoJSON Feature per mapped incident. Every feature has the same
 * properties, with null for unknown, so spreadsheet-style tools get the same
 * columns throughout. people/killed/injured are counted as on the home page.
 */
export function toFeature(incident, { listPage }) {
  const { people, killed, injured } = peopleStruck(incident);
  return {
    type: 'Feature',
    id: incident.id,
    geometry: { type: 'Point', coordinates: [incident.lng, incident.lat] },
    properties: {
      id: incident.id,
      date: incident.date,
      time: orNull(incident.time),
      lighting_conditions: orNull(incident.lighting_conditions),
      mode: orNull(incident.mode),
      place: orNull(incident.place),
      age: orNull(incident.age),
      severity: orNull(incident.severity),
      people,
      killed,
      injured,
      serious: orNull(incident.serious),
      location: orNull(incident.location),
      road: orNull(incident.road),
      road_cross: orNull(incident.road_cross),
      at_intersection: orNull(incident.at_intersection),
      vehicle_type: orNull(incident.vehicle_type),
      vehicle_movement: orNull(incident.vehicle_movement),
      left_road: orNull(incident.left_road),
      factors: incident.factors?.join(' ') ?? null,
      driver_after: orNull(incident.driver_after),
      charged: orNull(incident.charged),
      charges: orNull(incident.charges),
      notes: orNull(incident.notes),
      updated: orNull(incident.updated),
      source: orNull(incident.sources?.[0]?.url),
      permalink: incidentPermalink(listPage, incident.id),
    },
  };
}

export function toFeatureCollection(incidents, city = 'ottawa') {
  const mapped = publishedIncidents(incidents)
    .filter((i) => Number.isFinite(i.lat) && Number.isFinite(i.lng));
  return {
    type: 'FeatureCollection',
    features: mapped.map((i) => toFeature(i, CITIES[city])),
  };
}

/** One feature per line: small diffs in git, still easy to read. */
export function formatGeoJson(fc) {
  if (fc.features.length === 0) return '{"type":"FeatureCollection","features":[]}\n';
  const lines = fc.features.map((f) => JSON.stringify(f)).join(',\n');
  return `{"type":"FeatureCollection","features":[\n${lines}\n]}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const city of Object.keys(CITIES)) {
    const incidents = JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8'));
    const fc = toFeatureCollection(incidents, city);
    writeFileSync(join(root, 'data', `${city}.geojson`), formatGeoJson(fc));
    console.log(`data/${city}.geojson: ${fc.features.length} mapped incidents of ${incidents.length}`);
  }
}
