#!/usr/bin/env node
// Validates incident files against the JSON Schema plus rules a schema can't express.
// Usage: node scripts/validate.js [file ...]   (defaults to every data/*.json)

import { readFileSync, readdirSync } from 'node:fs';
import { join, basename, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { todayInTimeZone } from '../assets/incidents.js';
import { lightFor } from '../assets/light.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const schema = JSON.parse(readFileSync(join(root, 'schema/incidents.schema.json'), 'utf8'));

// Per-city settings. Add a line here when a city is added.
export const CITIES = {
  ottawa: {
    idPrefix: 'ott',
    trackingSince: '2026-01-01',
    // Generous box around the City of Ottawa.
    bounds: { minLat: 44.9, maxLat: 45.6, minLng: -76.4, maxLng: -75.2 },
  },
};

const MAX_COORD_DECIMALS = 3; // about 100 m: block or intersection, never a house.

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
const validateSchema = ajv.compile(schema);

function decimals(n) {
  const s = String(n);
  if (s.includes('e')) return Infinity;
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

function isRealDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  if (!d) return true;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Returns a list of error strings for one file's parsed contents. */
export function validateIncidents(data, { city, today = todayInTimeZone() } = {}) {
  const errors = [];
  if (!validateSchema(data)) {
    for (const e of validateSchema.errors) {
      errors.push(`${e.instancePath || '(root)'} ${e.message}${e.params?.allowedValues ? `: ${e.params.allowedValues.join(', ')}` : ''}`);
    }
    return errors;
  }

  const cfg = CITIES[city];
  const seen = new Set();
  data.forEach((inc, i) => {
    const at = `/${i} (${inc.id})`;
    if (seen.has(inc.id)) errors.push(`${at} duplicate id`);
    seen.add(inc.id);

    if (cfg && !inc.id.startsWith(`${cfg.idPrefix}-`)) errors.push(`${at} id must start with "${cfg.idPrefix}-"`);
    // The id carries the date the entry was created with. It never changes, so it
    // may differ from a corrected date, but it must itself be a real date.
    const idDate = inc.id.slice(4).replace(/-[a-z]+$/, '');
    if (!isRealDate(idDate)) errors.push(`${at} id date ${idDate} is not a real date`);

    for (const field of ['date', 'updated']) {
      const v = inc[field];
      if (v === undefined) continue;
      if (!isRealDate(v)) errors.push(`${at} ${field} ${v} is not a real date`);
      if (v > today) errors.push(`${at} ${field} ${v} is in the future`);
    }
    if (cfg && inc.date < cfg.trackingSince.slice(0, inc.date.length)) {
      errors.push(`${at} date ${inc.date} is before tracking started (${cfg.trackingSince})`);
    }
    if (inc.killed !== undefined) {
      if (inc.severity !== 'killed' || !(inc.count > 1)) {
        errors.push(`${at} killed is only used when count is 2 or more and severity is killed`);
      } else if (inc.killed > inc.count) {
        errors.push(`${at} killed (${inc.killed}) is more than count (${inc.count})`);
      }
    } else if (inc.severity === 'killed' && inc.count > 1) {
      errors.push(`${at} says how many of the ${inc.count} people died: add killed`);
    }
    if (inc.updated && inc.updated < inc.date) errors.push(`${at} updated is before the incident date`);

    // Schema v2 fields.
    if (inc.serious !== undefined) {
      if (!['serious', 'killed'].includes(inc.severity)) {
        errors.push(`${at} serious is only used when severity is serious or killed`);
      } else if ((inc.killed ?? 0) + inc.serious > inc.count) {
        errors.push(`${at} killed plus serious (${(inc.killed ?? 0) + inc.serious}) is more than count (${inc.count})`);
      }
    }
    if (inc.age !== undefined && inc.count > 1) {
      errors.push(`${at} age is only for one person struck; give ages in notes when there are several`);
    }
    if (inc.charges !== undefined && inc.charged !== true) {
      errors.push(`${at} charges needs charged: true`);
    }
    if (inc.at_intersection === true && !inc.road_cross) errors.push(`${at} at_intersection needs road_cross (the crossing road)`);
    const light = lightFor(inc);
    if (inc.lighting_conditions !== light) {
      errors.push(light
        ? `${at} lighting_conditions must be "${light}" for ${inc.time} on ${inc.date}; it is worked out from the time`
        : `${at} lighting_conditions is worked out from a clock time (or "night"), so leave it out here`);
    }

    if (inc.lat !== undefined) {
      if (decimals(inc.lat) > MAX_COORD_DECIMALS || decimals(inc.lng) > MAX_COORD_DECIMALS) {
        errors.push(`${at} lat/lng must be rounded to at most ${MAX_COORD_DECIMALS} decimals`);
      }
      const b = cfg?.bounds;
      if (b && (inc.lat < b.minLat || inc.lat > b.maxLat || inc.lng < b.minLng || inc.lng > b.maxLng)) {
        errors.push(`${at} lat/lng ${inc.lat}, ${inc.lng} is outside ${city}`);
      }
    }
  });
  return errors;
}

function main(argv) {
  const files = argv.length
    ? argv
    : readdirSync(join(root, 'data')).filter((f) => f.endsWith('.json')).map((f) => join(root, 'data', f));
  let failed = false;
  for (const file of files) {
    const city = basename(file, '.json');
    let data;
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
      console.error(`✗ ${relative(root, file)}: not valid JSON (${err.message})`);
      failed = true;
      continue;
    }
    if (!CITIES[city]) {
      console.error(`✗ ${relative(root, file)}: unknown city "${city}". Add it to CITIES in scripts/validate.js.`);
      failed = true;
      continue;
    }
    const errors = validateIncidents(data, { city });
    if (errors.length) {
      failed = true;
      console.error(`✗ ${relative(root, file)}: ${errors.length} problem(s)`);
      for (const e of errors) console.error(`  ${e}`);
    } else {
      console.log(`✓ ${relative(root, file)}: ${data.length} incident(s)`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
