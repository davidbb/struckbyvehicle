import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALL, filterIncidents, toGeoJSON, mappedSummary, yearOptions, boundsOf, parseFilters,
  incidentYear, severityKey,
} from '../assets/map-data.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ottawa.map-example.json', import.meta.url), 'utf8'));

test('unverified and retracted entries never reach the map', () => {
  const ids = filterIncidents(fixture).map((i) => i.id);
  assert.ok(!ids.some((id) => fixture.find((i) => i.id === id).status));
  const features = toGeoJSON(filterIncidents(fixture)).features;
  assert.equal(features.length, filterIncidents(fixture).filter((i) => 'lat' in i).length);
});

test('month-only dates count in their year', () => {
  const monthOnly = fixture.find((i) => i.date === '2026-04');
  assert.equal(incidentYear(monthOnly), 2026);
  assert.ok(filterIncidents(fixture, { year: 2026 }).includes(monthOnly));
  assert.ok(!filterIncidents(fixture, { year: 2025 }).includes(monthOnly));
});

test('filters combine', () => {
  const killedCyclists = filterIncidents(fixture, { year: ALL, mode: 'cyclist', severity: 'killed' });
  assert.ok(killedCyclists.every((i) => i.mode === 'cyclist' && i.severity === 'killed'));
  const unreported = filterIncidents(fixture, { severity: 'unknown' });
  assert.ok(unreported.length > 0);
  assert.ok(unreported.every((i) => !i.severity));
  assert.equal(filterIncidents(fixture, { year: '2026' }).length, filterIncidents(fixture, { year: 2026 }).length);
});

test('GeoJSON points use lng, lat order and carry the marker keys', () => {
  const [f] = toGeoJSON([{ id: 'x', date: '2026-01-01', mode: 'cyclist', lat: 45.4, lng: -75.7 }]).features;
  assert.deepEqual(f.geometry.coordinates, [-75.7, 45.4]);
  assert.deepEqual(f.properties, { id: 'x', mode: 'cyclist', severity: 'unknown', rank: 0 });
  assert.equal(severityKey({ severity: 'bogus' }), 'unknown');
});

test('summary says how many incidents are mapped', () => {
  const a = { id: 'a', date: '2026-01-01', mode: 'pedestrian', lat: 45.4, lng: -75.7 };
  const b = { id: 'b', date: '2026-01-02', mode: 'pedestrian' };
  assert.equal(mappedSummary([]).text, 'No documented incidents match these filters.');
  assert.equal(mappedSummary([b, b]).text, 'None of the 2 matching incidents has a map location yet.');
  assert.equal(mappedSummary([a, b, b]).text, '1 of 3 matching incidents are on the map.');
  assert.equal(mappedSummary([a]).text, 'The 1 matching incident is on the map.');
  assert.deepEqual(boundsOf([a, b]), [[-75.7, 45.4], [-75.7, 45.4]]);
  assert.equal(boundsOf([b]), null);
});

test('year options run from the tracking year to now, newest first', () => {
  assert.deepEqual(yearOptions([], 2028, 2026), [2028, 2027, 2026]);
  assert.deepEqual(yearOptions(fixture, 2026, 2026), [2026]);
});

test('filters from the URL are checked', () => {
  assert.deepEqual(parseFilters('?year=2026&mode=cyclist&severity=killed', [2026]), { year: 2026, mode: 'cyclist', severity: 'killed' });
  assert.deepEqual(parseFilters('?year=all', [2026]).year, ALL);
  assert.deepEqual(parseFilters('?year=1999&mode=car&severity=<b>', [2026]), { year: undefined, mode: undefined, severity: undefined });
});
