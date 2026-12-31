#!/usr/bin/env node
// Downloads each city's road centrelines (config/roads.json) with the city's
// own road classification, and saves one GeoJSON file per city that
// assets/roads.js uses to work out the class of road for each incident.
// Usage: node scripts/build-roads.js [city ...]   (defaults to every city)
//
// Run by .github/workflows/build-roads.yml: once when the config changes and
// every January, so the city's server is asked for the roads about once a
// year, never per incident. The ArcGIS server does the simplifying
// (maxAllowableOffset), so this needs no extra packages.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(root, 'config/roads.json'), 'utf8'));

// 5 decimals is about 1 m, far finer than the incidents' 3.
const PRECISION = 5;
const PAGE = 1000;
const round = (n) => Math.round(n * 10 ** PRECISION) / 10 ** PRECISION;

export function queryUrl(city, offset) {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: [city.nameField, city.classField, city.speedField, city.lanesField].join(','),
    returnGeometry: 'true',
    outSR: '4326',
    maxAllowableOffset: String(city.simplifyDegrees),
    geometryPrecision: String(PRECISION),
    orderByFields: 'OBJECTID',
    resultOffset: String(offset),
    resultRecordCount: String(PAGE),
    f: 'geojson',
  });
  return `${city.source}/query?${params}`;
}

const lines = (g) => {
  if (g?.type === 'LineString') return [g.coordinates];
  if (g?.type === 'MultiLineString') return g.coordinates;
  return [];
};

const positive = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);

/**
 * Keep the name, class, posted speed and lanes, and merge segments that
 * share all four into one MultiLineString, so the file stays small.
 * Classes not listed in the config (rapid transit, channels) are dropped.
 */
export function tidy(features, city) {
  const groups = new Map();
  let kept = 0;
  for (const f of features) {
    const p = f.properties || {};
    const name = String(p[city.nameField] ?? '').trim().replace(/\s+/g, ' ');
    const cls = city.classes[String(p[city.classField] ?? '').trim()];
    if (!name || !cls) continue;
    const speed = positive(p[city.speedField]);
    const lanes = positive(p[city.lanesField]);
    const parts = lines(f.geometry)
      .map((l) => l.map(([x, y]) => [round(x), round(y)]))
      .filter((l) => l.length > 1);
    if (!parts.length) continue;
    kept += 1;
    const key = JSON.stringify([name, cls, speed ?? null, lanes ?? null]);
    if (!groups.has(key)) groups.set(key, { name, class: cls, speed, lanes, parts: [] });
    groups.get(key).parts.push(...parts);
  }
  if (kept < city.minimumFeatures) {
    throw new Error(`Only ${kept} road segments kept, expected at least ${city.minimumFeatures}. Check the source and its field names in config/roads.json.`);
  }
  const out = [...groups.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.class.localeCompare(b.class)
      || (a.speed ?? 0) - (b.speed ?? 0) || (a.lanes ?? 0) - (b.lanes ?? 0))
    .map((g) => ({
      type: 'Feature',
      properties: Object.fromEntries(Object.entries({
        name: g.name, class: g.class, speed: g.speed, lanes: g.lanes,
      }).filter(([, v]) => v !== undefined)),
      geometry: { type: 'MultiLineString', coordinates: g.parts },
    }));
  return { kept, features: out };
}

async function fetchAll(city) {
  const all = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetch(queryUrl(city, offset));
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${city.source}`);
    const page = await res.json();
    if (page?.error) throw new Error(`${city.source}: ${JSON.stringify(page.error)}`);
    if (!Array.isArray(page?.features)) throw new Error('The service did not return a GeoJSON FeatureCollection');
    all.push(...page.features);
    if (page.features.length < PAGE && !page.properties?.exceededTransferLimit) break;
    if (!page.features.length) break;
  }
  return all;
}

async function build(name) {
  const city = config[name];
  if (!city || typeof city !== 'object') throw new Error(`No city "${name}" in config/roads.json`);
  const raw = await fetchAll(city);
  const { kept, features } = tidy(raw, city);
  // One road per line keeps diffs readable.
  const text = `{"type":"FeatureCollection","licence":${JSON.stringify(city.licence)},"source":${JSON.stringify(city.sourcePage)},"features":[\n${
    features.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
  const path = join(root, city.output);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  const counts = {};
  for (const f of features) counts[f.properties.class] = (counts[f.properties.class] || 0) + 1;
  console.log(`${name}: ${raw.length} segments downloaded, ${kept} kept as ${features.length} roads, ${Math.round(text.length / 1024)} KB -> ${city.output}`);
  console.log(`${name}: roads by class ${JSON.stringify(counts)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const names = process.argv.slice(2);
  for (const name of names.length ? names : Object.keys(config).filter((k) => k !== 'comment')) {
    await build(name);
  }
}
