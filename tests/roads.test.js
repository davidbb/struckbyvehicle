import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roadKey, findRoad, roadClassOf, ROAD_CLASSES } from '../assets/roads.js';
import { filterIncidents, parseFilters } from '../assets/map-data.js';
import { queryUrl, tidy } from '../scripts/build-roads.js';

const config = JSON.parse(readFileSync(new URL('../config/roads.json', import.meta.url), 'utf8'));

// Two crossing roads near 45.423, -75.687 (Laurier Ave E and Nicholas St),
// plus a Laurier Ave W far away.
const roads = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'LAURIER AVE E', class: 'collector' },
      geometry: { type: 'MultiLineString', coordinates: [[[-75.690, 45.4232], [-75.684, 45.4228]]] } },
    { type: 'Feature', properties: { name: 'NICHOLAS ST', class: 'arterial' },
      geometry: { type: 'MultiLineString', coordinates: [[[-75.687, 45.419], [-75.687, 45.427]]] } },
    { type: 'Feature', properties: { name: 'LAURIER AVE W', class: 'arterial' },
      geometry: { type: 'MultiLineString', coordinates: [[[-75.72, 45.40], [-75.71, 45.40]]] } },
    { type: 'Feature', properties: { name: 'ST. LAURENT BLVD', class: 'arterial' },
      geometry: { type: 'MultiLineString', coordinates: [[[-75.686, 45.420], [-75.686, 45.426]]] } },
  ],
};

test('road names reduce to the same core however they are written', () => {
  assert.equal(roadKey('Laurier Avenue East').core, 'LAURIER');
  assert.equal(roadKey('LAURIER AVE E').core, 'LAURIER');
  assert.deepEqual(roadKey('Laurier Ave. E.'), { core: 'LAURIER', type: 'AVE', direction: 'E' });
  assert.equal(roadKey('Saint-Laurent Boulevard').core, 'ST LAURENT');
  assert.equal(roadKey('ST. LAURENT BLVD').core, 'ST LAURENT');
  assert.equal(roadKey('Promenade Sussex').core, 'SUSSEX');
  assert.equal(roadKey('Montréal Road').core, 'MONTREAL');
  assert.equal(roadKey('Eighth Line Road').core, 'EIGHTH LINE');
  assert.equal(roadKey('').core, '');
  assert.deepEqual(roadKey('MONTREAL, CH DE'), { core: 'MONTREAL', type: 'RD', direction: '' });
  assert.equal(roadKey('Highway 174').core, 'HWY 174');
  assert.equal(roadKey('REGIONAL ROAD 174').core, 'HWY 174');
  assert.equal(roadKey('Queensway').core, 'HWY 417');
  assert.equal(roadKey('Queen Elizabeth Driveway').core, roadKey('QUEEN ELIZABETH DRWY').core);
});

test('a road matches only nearby, and a far road with the same name does not', () => {
  const r = findRoad(roads, 'Laurier Avenue East', [-75.687, 45.423]);
  assert.equal(r.name, 'LAURIER AVE E');
  assert.equal(r.class, 'collector');
  assert.equal(findRoad(roads, 'Laurier Avenue West', [-75.687, 45.423]).name, 'LAURIER AVE E');
  assert.equal(findRoad(roads, 'Bank Street', [-75.687, 45.423]), null);
  assert.equal(findRoad(roads, 'Laurier Avenue West', [-75.60, 45.50]), null);
});

test('provincial freeways listed by name match anywhere', () => {
  const withFreeways = { ...roads, freeways: ['Highway 417'] };
  assert.equal(findRoad(withFreeways, 'Hwy 417', [-75.687, 45.423]).class, 'freeway');
  assert.equal(findRoad(roads, 'Hwy 417', [-75.687, 45.423]), null);
});

test('at an intersection the higher class of the two roads counts', () => {
  const at = { lat: 45.423, lng: -75.687, road: 'Laurier Avenue East', road_cross: 'Nicholas Street', at_intersection: true };
  assert.equal(roadClassOf(at, roads).class, 'arterial');
  const near = { ...at, at_intersection: undefined };
  assert.equal(roadClassOf(near, roads).class, 'collector');
  assert.equal(roadClassOf({ ...at, at_intersection: false }, roads).class, 'collector');
});

test('the class is unknown when a road that counts is not found, or there is nothing to go on', () => {
  const r = roadClassOf({ lat: 45.423, lng: -75.687, road: 'Laurier Avenue East', road_cross: 'Elgin Street', at_intersection: true }, roads);
  assert.equal(r.class, null);
  assert.deepEqual(r.missing, ['Elgin Street']);
  assert.equal(roadClassOf({ road: 'Nicholas Street' }, roads).class, null);
  assert.equal(roadClassOf({ lat: 45.423, lng: -75.687 }, roads).class, null);
  assert.equal(roadClassOf({ lat: 45.423, lng: -75.687, road: 'Nicholas Street' }, null).class, null);
});

test('every class in the config is a known class', () => {
  for (const cls of Object.values(config.ottawa.classes)) assert.ok(ROAD_CLASSES.includes(cls), cls);
});

test('the build pages through the service and merges segments', () => {
  const city = { ...config.ottawa, minimumFeatures: 1 };
  const url = new URL(queryUrl(city, 2000));
  assert.equal(url.searchParams.get('resultOffset'), '2000');
  assert.equal(url.searchParams.get('outSR'), '4326');
  assert.match(url.searchParams.get('outFields'), /ROAD_NAME_FULL/);
  const seg = (name, cls, coords) => ({
    type: 'Feature',
    properties: { ROAD_NAME_FULL: name, SUBCLASS: cls },
    geometry: { type: 'LineString', coordinates: coords },
  });
  const { kept, features } = tidy([
    seg('RIDEAU ST', 'ARTERIAL', [[-75.6912345, 45.4], [-75.69, 45.41]]),
    seg('RIDEAU  ST', 'ARTERIAL', [[-75.69, 45.41], [-75.68, 45.42]]),
    seg('RIDEAU ST', 'COLLECTOR', [[-75.68, 45.42], [-75.67, 45.43]]),
    seg('TRANSITWAY', 'TRANSIT', [[-75.6, 45.4], [-75.5, 45.4]]),
    seg('', 'LOCAL', [[-75.6, 45.4], [-75.5, 45.4]]),
  ], city);
  assert.equal(kept, 3);
  assert.equal(features.length, 2);
  assert.deepEqual(features[0].properties, { name: 'RIDEAU ST', class: 'arterial' });
  assert.equal(features[0].geometry.coordinates.length, 2);
  assert.equal(features[0].geometry.coordinates[0][0][0], -75.69123);
  assert.throws(() => tidy([], config.ottawa), /expected at least/);
});

test('the map filters by road class, with unmatched incidents under unknown', () => {
  const base = { date: '2026-01-01', mode: 'pedestrian', lat: 45.423, lng: -75.687 };
  const list = [
    { ...base, id: 'a', road: 'Nicholas Street' },
    { ...base, id: 'b', road: 'Laurier Avenue East' },
    { ...base, id: 'c' },
  ];
  const ids = (road) => filterIncidents(list, { road, roads }).map((i) => i.id);
  assert.deepEqual(ids('arterial'), ['a']);
  assert.deepEqual(ids('collector'), ['b']);
  assert.deepEqual(ids('unknown'), ['c']);
  assert.equal(filterIncidents(list).length, 3);
  assert.equal(parseFilters('?road=arterial', [2026]).road, 'arterial');
  assert.equal(parseFilters('?road=bogus', [2026]).road, undefined);
});
