import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tally, incidentsInYear, byMonth, byMode, byWard, worstDay, longestGap, daysPerIncident, shareLinks,
} from '../assets/year-data.js';

const inc = (date, extra = {}) => ({ id: `ott-${date}-a`, date, mode: 'pedestrian', ...extra });
const square = (id, west, east) => ({
  type: 'Feature',
  properties: { id, name: `Ward ${id}` },
  geometry: { type: 'Polygon', coordinates: [[[west, 45], [east, 45], [east, 45.1], [west, 45.1], [west, 45]]] },
});

test('a year holds its published incidents only, month-only dates included', () => {
  const data = [inc('2026-01-01'), inc('2026-02'), inc('2025-12-31'), inc('2026-03-01', { status: 'unverified' })];
  assert.deepEqual(incidentsInYear(data, 2026).map((i) => i.date), ['2026-01-01', '2026-02']);
});

test('months and modes count people, not incidents', () => {
  const data = [
    inc('2026-01-05', { count: 4, severity: 'killed', killed: 1 }),
    inc('2026-02'),
    inc('2026-02-03', { mode: 'cyclist', severity: 'serious' }),
  ];
  assert.deepEqual(tally(data), { incidents: 3, people: 6, killed: 1, injured: 5 });
  const months = byMonth(data);
  assert.equal(months.length, 12);
  assert.deepEqual(months[0], { incidents: 1, people: 4, killed: 1, injured: 3 });
  assert.equal(months[1].people, 2);
  assert.equal(months[11].people, 0);
  assert.deepEqual(byMode(data).map((m) => [m.mode, m.people]), [['pedestrian', 5], ['cyclist', 1]]);
});

test('an incident on a border counts for both wards, as on the map', () => {
  const wards = { features: [square('1', -76, -75.9), square('2', -75.9, -75.8), square('3', -75.8, -75.7)] };
  const { rows, none, shared, unplaced } = byWard([
    inc('2026-01-01', { lat: 45.05, lng: -75.9 }),
    inc('2026-01-02', { lat: 45.05, lng: -75.85, severity: 'killed' }),
    inc('2026-01-03'),
  ], wards);
  assert.deepEqual(rows.map((r) => [r.id, r.killed, r.injured]), [['2', 1, 1], ['1', 0, 1]]);
  assert.deepEqual(none.map((w) => w.id), ['3']);
  assert.deepEqual([shared, unplaced], [1, 1]);
});

test('worst day and longest gap ignore month-only dates', () => {
  const data = [inc('2026-01-01'), inc('2026-01-11', { count: 2 }), inc('2026-02'), inc('2026-03-01')];
  assert.deepEqual([worstDay(data).date, worstDay(data).people], ['2026-01-11', 2]);
  assert.deepEqual(longestGap(data), { days: 49, from: '2026-01-11', to: '2026-03-01' });
  assert.equal(worstDay([inc('2026-01-01'), inc('2026-01-02')]), null);
  assert.equal(longestGap([inc('2026-01-01')]), null);
});

test('the average runs to today, or to the end of a finished year', () => {
  const data = Array.from({ length: 10 }, () => inc('2026-01-01'));
  assert.equal(daysPerIncident(data, 2026, '2026-01-25'), '2.5');
  assert.equal(daysPerIncident(data, 2026, '2026-01-20'), '2');
  assert.equal(daysPerIncident(data, 2026, '2027-03-01'), '36.5');
  assert.equal(daysPerIncident([], 2026, '2026-01-20'), null);
});

test('share links carry the text and address, escaped', () => {
  const links = shareLinks('5 & 6 people', 'https://struckbyvehicle.ca/ottawa/2026/');
  for (const { name, href } of links) {
    assert.ok(new URL(href).protocol === 'https:', name);
    assert.ok(decodeURIComponent(href).includes('https://struckbyvehicle.ca/ottawa/2026/'), name);
    assert.ok(!href.includes('5 & 6'), name);
  }
});
