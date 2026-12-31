#!/usr/bin/env node
// Writes data/<city>.csv, a spreadsheet copy of data/<city>.json for Excel,
// Google Sheets, LibreOffice, R or pandas. It holds the incidents the site
// lists: published (not unverified or retracted), with or without coordinates.
// data/<city>.json stays the main copy; never edit the CSV by hand.
//
// Run by .github/workflows/geojson.yml when the data changes on main.
// Locally: node scripts/build-csv.js

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishedIncidents, peopleStruck, incidentPermalink, sortNewestFirst } from '../assets/incidents.js';
import { CITIES } from './build-geojson.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const COLUMNS = [
  'id', 'date', 'time', 'lighting_conditions', 'mode', 'place', 'age', 'severity', 'people', 'killed', 'injured', 'serious',
  'location', 'road', 'road_cross', 'at_intersection', 'lat', 'lng', 'vehicle_type', 'vehicle_movement', 'left_road', 'factors', 'driver_after', 'charged', 'charges',
  'notes', 'updated', 'sources', 'archives', 'permalink',
];

/** One row per incident; unknown is an empty cell. Several sources are separated by spaces. */
export function toRow(incident, { listPage }) {
  const { people, killed, injured } = peopleStruck(incident);
  const sources = incident.sources || [];
  return {
    id: incident.id,
    date: incident.date,
    time: incident.time,
    lighting_conditions: incident.lighting_conditions,
    mode: incident.mode,
    place: incident.place,
    age: incident.age,
    severity: incident.severity,
    people,
    killed,
    injured,
    serious: incident.serious,
    location: incident.location,
    road: incident.road,
    road_cross: incident.road_cross,
    at_intersection: incident.at_intersection,
    lat: incident.lat,
    lng: incident.lng,
    vehicle_type: incident.vehicle_type,
    vehicle_movement: incident.vehicle_movement,
    left_road: incident.left_road,
    factors: incident.factors?.join(' '),
    driver_after: incident.driver_after,
    charged: incident.charged,
    charges: incident.charges,
    notes: incident.notes,
    updated: incident.updated,
    sources: sources.map((s) => s.url).join(' '),
    archives: sources.map((s) => s.archive).filter(Boolean).join(' '),
    permalink: incidentPermalink(listPage, incident.id),
  };
}

/** RFC 4180: quote a cell when it holds a comma, quote or line break. */
export function csvCell(value) {
  if (value === undefined || value === null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * The whole file: a UTF-8 byte order mark (so Excel reads accents such as
 * "Montréal Rd" correctly), a header row, then one row per published
 * incident, oldest first, with CRLF line ends as RFC 4180 asks.
 */
export function toCsv(incidents, city = 'ottawa') {
  const rows = sortNewestFirst(publishedIncidents(incidents)).reverse()
    .map((i) => toRow(i, CITIES[city]));
  const lines = [COLUMNS.join(','), ...rows.map((r) => COLUMNS.map((c) => csvCell(r[c])).join(','))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const city of Object.keys(CITIES)) {
    const incidents = JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8'));
    const csv = toCsv(incidents, city);
    writeFileSync(join(root, 'data', `${city}.csv`), csv);
    console.log(`data/${city}.csv: ${publishedIncidents(incidents).length} published incidents of ${incidents.length}`);
  }
}
