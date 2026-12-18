import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toFeatureCollection, formatGeoJson } from '../scripts/build-geojson.js';

const inc = (date, extra = {}) => ({
  id: `ott-${date}-a`, date, mode: 'pedestrian', lat: 45.42, lng: -75.69,
  sources: [{ url: 'https://news.example/first' }, { url: 'https://news.example/second' }], ...extra,
});

test('only published incidents with coordinates become features', () => {
  const fc = toFeatureCollection([
    inc('2026-01-01'),
    inc('2026-01-02', { status: 'unverified' }),
    inc('2026-01-03', { status: 'retracted' }),
    inc('2026-01-04', { lat: undefined, lng: undefined }),
    inc('2026-02'),
  ]);
  assert.deepEqual(fc.features.map((f) => f.id), ['ott-2026-01-01-a', 'ott-2026-02-a']);
});

test('a feature has [lng, lat], the first source, a permalink and people counts', () => {
  const [f] = toFeatureCollection([inc('2026-03-01', { count: 3, severity: 'killed', killed: 1, location: 'Bank St' })]).features;
  assert.deepEqual(f.geometry, { type: 'Point', coordinates: [-75.69, 45.42] });
  assert.equal(f.properties.source, 'https://news.example/first');
  assert.equal(f.properties.permalink, 'https://struckbyvehicle.ca/ottawa/#ott-2026-03-01-a');
  assert.deepEqual([f.properties.people, f.properties.killed, f.properties.injured], [3, 1, 2]);
  assert.equal(f.properties.location, 'Bank St');
});

test('unknown fields are null, so every feature has the same properties', () => {
  const [a, b] = toFeatureCollection([inc('2026-01-01'), inc('2026-01-02', { severity: 'serious', notes: 'N', updated: '2026-02-01' })]).features;
  assert.deepEqual(Object.keys(a.properties), Object.keys(b.properties));
  assert.equal(a.properties.severity, null);
  assert.equal(a.properties.notes, null);
  assert.deepEqual([a.properties.killed, a.properties.injured], [0, 1]);
  const [killed] = toFeatureCollection([inc('2026-01-01', { severity: 'killed' })]).features;
  assert.deepEqual([killed.properties.killed, killed.properties.injured], [1, 0]);
});

test('the formatted file parses back to the same collection', () => {
  const fc = toFeatureCollection([inc('2026-01-01'), inc('2026-01-02')]);
  assert.deepEqual(JSON.parse(formatGeoJson(fc)), fc);
  assert.deepEqual(JSON.parse(formatGeoJson({ type: 'FeatureCollection', features: [] })), { type: 'FeatureCollection', features: [] });
});

// The rules RFC 7946 sets for a FeatureCollection of Points.
function assertRfc7946(fc) {
  assert.equal(fc.type, 'FeatureCollection');
  assert.ok(Array.isArray(fc.features));
  for (const f of fc.features) {
    assert.equal(f.type, 'Feature');
    assert.ok(typeof f.id === 'string' || typeof f.id === 'number');
    assert.equal(f.geometry.type, 'Point');
    const [lng, lat, ...rest] = f.geometry.coordinates;
    assert.equal(rest.length, 0);
    assert.ok(lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90, `${f.id} position out of range`);
    assert.ok(f.properties && typeof f.properties === 'object' && !Array.isArray(f.properties));
  }
}

test('real data converts to valid GeoJSON with Ottawa in [lng, lat] order', () => {
  const data = JSON.parse(readFileSync(new URL('../data/ottawa.json', import.meta.url), 'utf8'));
  const fc = toFeatureCollection(data);
  assertRfc7946(fc);
  for (const f of fc.features) {
    const [lng, lat] = f.geometry.coordinates;
    assert.ok(lng < -74 && lng > -77 && lat > 44 && lat < 46, `${f.id} is not in Ottawa`);
  }
});
