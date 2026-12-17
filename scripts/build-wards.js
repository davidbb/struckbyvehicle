#!/usr/bin/env node
// Downloads ward boundaries for each city in config/wards.json from the city's
// ArcGIS service and saves a small, simplified GeoJSON file for the map page.
// Usage: node scripts/build-wards.js [city ...]   (defaults to every city)
//
// Run by .github/workflows/build-wards.yml. The ArcGIS server does the
// simplifying (maxAllowableOffset), so this needs no extra packages.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(root, 'config/wards.json'), 'utf8'));

// Coordinates get 5 decimals (about 1 m), far finer than the incidents' 3.
const PRECISION = 5;
const round = (n) => Math.round(n * 10 ** PRECISION) / 10 ** PRECISION;

function roundCoords(c) {
  return typeof c[0] === 'number' ? [round(c[0]), round(c[1])] : c.map(roundCoords);
}

export function queryUrl(city) {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: [city.idField, city.nameField].join(','),
    returnGeometry: 'true',
    outSR: '4326',
    maxAllowableOffset: String(city.simplifyDegrees),
    geometryPrecision: String(PRECISION),
    f: 'geojson',
  });
  return `${city.source}/query?${params}`;
}

/** Keep only the ward number and name, sorted by number. */
export function tidy(geojson, city) {
  if (geojson?.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
    throw new Error('The service did not return a GeoJSON FeatureCollection');
  }
  const features = geojson.features.map((f) => {
    const id = String(f.properties?.[city.idField] ?? '').trim();
    const name = String(f.properties?.[city.nameField] ?? '').trim();
    const type = f.geometry?.type;
    if (!id || !name) throw new Error(`A ward is missing its ${city.idField} or ${city.nameField}`);
    if (type !== 'Polygon' && type !== 'MultiPolygon') throw new Error(`Ward ${id} has geometry ${type}`);
    return {
      type: 'Feature',
      properties: { id, name },
      geometry: { type, coordinates: roundCoords(f.geometry.coordinates) },
    };
  });
  const ids = new Set(features.map((f) => f.properties.id));
  if (ids.size !== features.length) throw new Error('Two wards share a number');
  if (city.expectedCount && features.length !== city.expectedCount) {
    throw new Error(`Expected ${city.expectedCount} wards, got ${features.length}. If the city changed its wards, update expectedCount in config/wards.json.`);
  }
  features.sort((a, b) => a.properties.id.localeCompare(b.properties.id, 'en', { numeric: true }));
  return { type: 'FeatureCollection', licence: city.licence, source: city.sourcePage, features };
}

async function build(name) {
  const city = config[name];
  if (!city || typeof city !== 'object') throw new Error(`No city "${name}" in config/wards.json`);
  const res = await fetch(queryUrl(city));
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${city.source}`);
  const out = tidy(await res.json(), city);
  // One ward per line keeps diffs readable.
  const text = `{"type":"FeatureCollection","licence":${JSON.stringify(out.licence)},"source":${JSON.stringify(out.source)},"features":[\n${
    out.features.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
  const path = join(root, city.output);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  console.log(`${name}: ${out.features.length} wards, ${Math.round(text.length / 1024)} KB -> ${city.output}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const names = process.argv.slice(2);
  for (const name of names.length ? names : Object.keys(config).filter((k) => k !== 'comment')) {
    await build(name);
  }
}
