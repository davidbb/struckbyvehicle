import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALL, filterIncidents, toGeoJSON, mappedSummary, yearOptions, defaultYear, boundsOf, parseFilters,
  incidentYear, severityKey, wardOf, wardsOf, wardOptions, wardBounds,
} from '../assets/map-data.js';
import { queryUrl, tidy } from '../scripts/build-wards.js';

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
  assert.deepEqual(f.properties, { id: 'x', mode: 'cyclist', severity: 'unknown', unverified: false, rank: 0 });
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

test('the map opens on last year until the new year has an incident on the map', () => {
  const at = (date, extra = {}) => ({ id: `ott-${date}-a`, date, mode: 'pedestrian', sources: [], ...extra });
  const old = [at('2026-12-14', { lat: 45.4, lng: -75.7 })];
  assert.equal(defaultYear(old, 2026, 2026), 2026);
  assert.equal(defaultYear(old, 2027, 2026), 2026);
  // Not yet: unmapped, unverified or retracted entries don't count.
  assert.equal(defaultYear([...old, at('2027-01-02')], 2027, 2026), 2026);
  assert.equal(defaultYear([...old, at('2027-01-02', { lat: 45.4, lng: -75.7, status: 'unverified' })], 2027, 2026), 2026);
  assert.equal(defaultYear([...old, at('2027-01-02', { lat: 45.4, lng: -75.7 })], 2027, 2026), 2027);
  // The first tracked year has nothing earlier to fall back on.
  assert.equal(defaultYear([], 2026, 2026), 2026);
});

test('filters from the URL are checked', () => {
  assert.deepEqual(parseFilters('?year=2026&mode=cyclist&severity=killed', [2026]), { unverified: undefined, year: 2026, mode: 'cyclist', severity: 'killed', ward: undefined, road: undefined });
  assert.deepEqual(parseFilters('?year=all', [2026]).year, ALL);
  assert.deepEqual(parseFilters('?year=1999&mode=car&severity=<b>', [2026]), { unverified: undefined, year: undefined, mode: undefined, severity: undefined, ward: undefined, road: undefined });
  assert.equal(parseFilters('?ward=2', [2026], ['1', '2']).ward, '2');
  assert.equal(parseFilters('?ward=99', [2026], ['1', '2']).ward, undefined);
  assert.equal(parseFilters('?ward=2', [2026]).ward, undefined);
});

// Two made-up wards: ward 1 is a square with a hole, ward 2 is two squares.
const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
const wards = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { id: '1', name: 'Alpha' }, geometry: { type: 'Polygon', coordinates: [square(-76, 45, 1), square(-75.6, 45.4, 0.2)] } },
    { type: 'Feature', properties: { id: '2', name: 'Beta' }, geometry: { type: 'MultiPolygon', coordinates: [[square(-75, 45, 1)], [square(-75.6, 45.4, 0.2)]] } },
  ],
};
const at = (id, lat, lng) => ({ id, date: '2026-05-01', mode: 'pedestrian', lat, lng, sources: [{ url: 'https://example.com' }] });

test('each incident gets the ward its coordinates fall in', () => {
  assert.equal(wardOf(at('a', 45.2, -75.8), wards).name, 'Alpha');
  assert.equal(wardOf(at('b', 45.5, -75.5), wards).name, 'Beta', 'inside the hole of ward 1 is ward 2');
  assert.equal(wardOf(at('c', 45.5, -74.5), wards).name, 'Beta');
  assert.equal(wardOf(at('d', 46.5, -75.5), wards), null, 'outside every ward');
  assert.equal(wardOf({ id: 'e', date: '2026-05-01', mode: 'cyclist' }, wards), null, 'no coordinates');
  assert.equal(wardOf(at('a', 45.2, -75.8), null), null, 'no ward file');
});

test('the ward filter keeps only incidents in that ward', () => {
  const list = [at('a', 45.2, -75.8), at('b', 45.5, -75.5), { id: 'x', date: '2026-05-01', mode: 'cyclist', sources: [{ url: 'https://example.com' }] }];
  assert.deepEqual(filterIncidents(list, { ward: '1', wards }).map((i) => i.id), ['a']);
  assert.deepEqual(filterIncidents(list, { ward: '2', wards }).map((i) => i.id), ['b']);
  assert.equal(filterIncidents(list, { ward: ALL, wards }).length, 3);
  assert.deepEqual(wardOptions(wards), [{ id: '1', name: 'Alpha' }, { id: '2', name: 'Beta' }]);
  assert.deepEqual(wardBounds(wards, '2'), [[-75.6, 45], [-74, 46]]);
  assert.equal(wardBounds(wards, '9'), null);
});

test('an incident near a ward boundary counts for both wards', () => {
  // Ward 1's east edge is at lng -75; 0.001 deg of lng is about 79 m here.
  const border = at('f', 45.5, -75.001);
  assert.deepEqual(wardsOf(border, wards).map((w) => w.id), ['1', '2'], 'its own ward first');
  assert.equal(wardOf(border, wards).id, '1');
  const across = at('g', 45.5, -74.999);
  assert.deepEqual(wardsOf(across, wards).map((w) => w.id), ['2', '1']);
  assert.deepEqual(wardsOf(at('h', 45.5, -75.003), wards).map((w) => w.id), ['1'], 'about 240 m away is not on the border');
  assert.deepEqual(wardsOf(at('i', 45.5, -73.999), wards).map((w) => w.id), ['2'], 'just outside every ward still gets the nearest');
  assert.deepEqual(wardsOf(at('a', 45.2, -75.8), wards).map((w) => w.id), ['1']);
  assert.deepEqual(wardsOf({ id: 'e', date: '2026-05-01', mode: 'cyclist' }, wards), []);
  const list = [border, across, at('h', 45.5, -75.003)];
  assert.deepEqual(filterIncidents(list, { ward: '1', wards }).map((i) => i.id), ['f', 'g', 'h']);
  assert.deepEqual(filterIncidents(list, { ward: '2', wards }).map((i) => i.id), ['f', 'g']);
});

test('ward boundaries from the city service are tidied and checked', () => {
  const city = { idField: 'WARD', nameField: 'NAME', expectedCount: 2, licence: 'L', sourcePage: 'S', source: 'https://example.com/FeatureServer/0', simplifyDegrees: 0.0002 };
  const raw = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { WARD: 10, NAME: 'Ten ', OTHER: 'x' }, geometry: { type: 'Polygon', coordinates: [[[-75.1234567, 45.1, 1]]] } },
      { type: 'Feature', properties: { WARD: '2', NAME: 'Two' }, geometry: { type: 'Polygon', coordinates: [[[-75, 45]]] } },
    ],
  };
  const out = tidy(raw, city);
  assert.deepEqual(out.features.map((f) => f.properties), [{ id: '2', name: 'Two' }, { id: '10', name: 'Ten' }]);
  assert.deepEqual(out.features[1].geometry.coordinates, [[[-75.12346, 45.1]]]);
  assert.throws(() => tidy({ ...raw, features: raw.features.slice(1) }, city), /Expected 2 wards/);
  assert.throws(() => tidy({ error: 'x' }, city), /FeatureCollection/);
  const url = new URL(queryUrl(city));
  assert.equal(url.searchParams.get('outSR'), '4326');
  assert.equal(url.searchParams.get('f'), 'geojson');
});

test('unverified reports show only when asked, and never with retracted entries', async () => {
  const { filterIncidents, toGeoJSON, parseFilters, isUnverified } = await import('../assets/map-data.js');
  const data = [
    { id: 'ott-2026-03-01-a', date: '2026-03-01', mode: 'pedestrian', lat: 45.4, lng: -75.7, sources: [{}] },
    { id: 'ott-2026-03-02-a', date: '2026-03-02', mode: 'cyclist', lat: 45.41, lng: -75.7, status: 'unverified' },
    { id: 'ott-2026-03-03-a', date: '2026-03-03', mode: 'cyclist', lat: 45.42, lng: -75.7, status: 'retracted' },
  ];
  assert.deepEqual(filterIncidents(data).map((i) => i.id), ['ott-2026-03-01-a']);
  assert.deepEqual(filterIncidents(data, { unverified: true }).map((i) => i.id), ['ott-2026-03-01-a', 'ott-2026-03-02-a']);
  assert.deepEqual(filterIncidents(data, { unverified: true, mode: 'cyclist' }).map((i) => i.id), ['ott-2026-03-02-a']);
  const features = toGeoJSON(filterIncidents(data, { unverified: true })).features;
  assert.deepEqual(features.map((f) => f.properties.unverified), [false, true]);
  assert.ok(features[1].properties.rank < features[0].properties.rank, 'unverified reports are drawn underneath');
  assert.equal(isUnverified(data[1]), true);
  assert.equal(parseFilters('?unverified=1', [2026]).unverified, true);
  assert.equal(parseFilters('?unverified=yes', [2026]).unverified, undefined);
});

test('the year in review counts unverified reports separately', async () => {
  const { unverifiedInYear, incidentsInYear } = await import('../assets/year-data.js');
  const data = [
    { id: 'ott-2026-03-01-a', date: '2026-03-01', mode: 'pedestrian' },
    { id: 'ott-2026-03-02-a', date: '2026-03-02', mode: 'cyclist', status: 'unverified' },
    { id: 'ott-2025-12-02-a', date: '2025-12-02', mode: 'cyclist', status: 'unverified' },
  ];
  assert.deepEqual(unverifiedInYear(data, 2026).map((i) => i.id), ['ott-2026-03-02-a']);
  assert.deepEqual(incidentsInYear(data, 2026).map((i) => i.id), ['ott-2026-03-01-a']);
});
