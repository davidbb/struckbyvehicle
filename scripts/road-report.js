#!/usr/bin/env node
// Prints which classes of road a city's published incidents happened on,
// and lists the incidents whose roads couldn't be matched, so they can be
// checked by hand. Reads data/<city>.json and the roads file from
// config/roads.json; downloads nothing.
// Usage: node scripts/road-report.js [city] [year]   (defaults: ottawa, all years)

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishedIncidents } from '../assets/incidents.js';
import { roadClassOf, ROAD_CLASSES, ROAD_CLASS_LABELS } from '../assets/roads.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [cityName = 'ottawa', year] = process.argv.slice(2);
const city = JSON.parse(readFileSync(join(root, 'config/roads.json'), 'utf8'))[cityName];
if (!city) throw new Error(`No city "${cityName}" in config/roads.json`);
const roads = JSON.parse(readFileSync(join(root, city.output), 'utf8'));
const incidents = publishedIncidents(JSON.parse(readFileSync(join(root, `data/${cityName}.json`), 'utf8')))
  .filter((i) => !year || String(i.date).startsWith(year));

const people = (i) => (Number.isInteger(i.count) && i.count > 1 ? i.count : 1);
const rows = new Map([...ROAD_CLASSES, 'unknown'].map((c) => [c, { incidents: 0, people: 0, killed: 0 }]));
const unknown = [];
const speeds = new Map();

for (const i of incidents) {
  const r = roadClassOf(i, roads);
  const row = rows.get(r.class || 'unknown');
  row.incidents += 1;
  row.people += people(i);
  if (i.severity === 'killed') row.killed += 1;
  if (!r.class) {
    const why = !Number.isFinite(i.lat) ? 'no coordinates' : (!i.road ? 'no road name' : `not found: ${r.missing.join(', ')}`);
    unknown.push(`${i.id}  ${i.location || ''}  (${why})`);
    continue;
  }
  const matched = [r.road, r.cross].filter((x) => x && x.class === r.class);
  const speed = Math.max(0, ...matched.map((x) => x.speed || 0));
  const key = speed ? `${speed} km/h` : 'not listed';
  speeds.set(key, (speeds.get(key) || 0) + 1);
}

const known = incidents.length - rows.get('unknown').incidents;
console.log(`${cityName}${year ? ` ${year}` : ''}: ${incidents.length} published incidents, ${known} with a road class\n`);
console.log('Class                    Incidents  Share  People  Fatal incidents');
for (const [cls, row] of rows) {
  if (!row.incidents) continue;
  const share = cls === 'unknown' || !known ? '' : `${Math.round((100 * row.incidents) / known)}%`;
  console.log(`${(ROAD_CLASS_LABELS[cls] || 'Unknown').padEnd(25)}${String(row.incidents).padStart(9)}${share.padStart(7)}${String(row.people).padStart(8)}${String(row.killed).padStart(17)}`);
}
console.log('\nPosted speed of the road that set the class:');
for (const [k, n] of [...speeds].sort()) console.log(`  ${k.padEnd(12)}${n}`);
if (unknown.length) console.log(`\nNo road class (${unknown.length}):\n  ${unknown.join('\n  ')}`);
