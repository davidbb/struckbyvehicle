import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightAt, localToUtc } from '../assets/light.js';
import { validateIncidents } from '../scripts/validate.js';

const base = {
  id: 'ott-2026-03-15-a',
  date: '2026-03-15',
  mode: 'pedestrian',
  sources: [{ url: 'https://a.example/x', archive: 'https://web.archive.org/web/2026/https://a.example/x' }],
};
const check = (extra) => validateIncidents([{ ...base, ...extra }], { city: 'ottawa', today: '2026-12-11' });

test('local Ottawa times convert to UTC across clock changes', () => {
  assert.equal(new Date(localToUtc('2026-12-14', '17:42')).toISOString(), '2026-12-14T22:42:00.000Z'); // EST
  assert.equal(new Date(localToUtc('2026-06-21', '20:00')).toISOString(), '2026-06-22T00:00:00.000Z'); // EDT
  assert.equal(new Date(localToUtc('2026-03-08', '12:00')).toISOString(), '2026-03-08T16:00:00.000Z'); // DST began 2 a.m.
  assert.equal(new Date(localToUtc('2026-11-01', '12:00')).toISOString(), '2026-11-01T17:00:00.000Z'); // DST ended 2 a.m.
});

test('light follows Ottawa sunrise, sunset and civil twilight', () => {
  // Sunset in Ottawa on Dec 14 is about 4:21 p.m.; civil twilight ends about 4:55 p.m.
  assert.equal(lightAt({ date: '2026-12-14', time: '16:10' }), 'daylight');
  assert.equal(lightAt({ date: '2026-12-14', time: '16:35' }), 'twilight');
  assert.equal(lightAt({ date: '2026-12-14', time: '17:42' }), 'dark');
  // Sunset on Jun 21 is about 8:51 p.m. EDT.
  assert.equal(lightAt({ date: '2026-06-21', time: '20:40' }), 'daylight');
  assert.equal(lightAt({ date: '2026-06-21', time: '21:00' }), 'twilight');
  assert.equal(lightAt({ date: '2026-06-21', time: '22:00' }), 'dark');
  assert.equal(lightAt({ date: '2026-06-21', time: '03:00' }), 'dark');
  assert.equal(lightAt({ date: '2026-06-21', time: '12:00', lat: 45.3, lng: -75.9 }), 'daylight');
});

test('light is only worked out from a full date and a clock time', () => {
  assert.equal(lightAt({ date: '2026-06-21', time: 'evening' }), undefined);
  assert.equal(lightAt({ date: '2026-06', time: '12:00' }), undefined);
  assert.equal(lightAt({ date: '2026-06-21' }), undefined);
});

test('v2 fields validate', () => {
  assert.deepEqual(check({
    mode: 'e_bike', place: 'crossing', age: 'teen', time: '12:00', lighting_conditions: 'daylight',
    vehicle_type: 'suv', vehicle_movement: 'left_turn', driver_after: 'left_unaware', charged: true, charges: 'failing to yield to a pedestrian',
  }), []);
  assert.deepEqual(check({ time: 'evening' }), []);
  assert.deepEqual(check({ time: 'night', lighting_conditions: 'dark' }), []);
  assert.ok(check({ time: 'night' }).length > 0, 'night needs lighting_conditions: dark');
  assert.deepEqual(check({ charged: false }), []);
  assert.deepEqual(check({ vehicle_movement: 'unprotected_left_turn' }), []);
  assert.deepEqual(check({ road: 'Bank Street', road_cross: 'Gladstone Avenue', at_intersection: true }), []);
  assert.deepEqual(check({ road: 'Rideau Street', road_cross: 'Charlotte Street', at_intersection: false }), []);
  assert.deepEqual(check({ place: 'park', vehicle_movement: 'reversing', left_road: true, factors: ['speeding', 'ran_stop_or_light'] }), []);
  assert.deepEqual(check({ severity: 'killed', count: 3, killed: 1, serious: 2 }), []);
  assert.deepEqual(check({ severity: 'serious', count: 2, serious: 1 }), []);
});

test('the validator catches v2 mistakes', () => {
  const cases = {
    'bad time': { time: '25:00' },
    'am/pm time': { time: '5:40 pm' },
    'light missing for a clock time': { time: '12:00' },
    'light wrong for a clock time': { time: '12:00', lighting_conditions: 'dark' },
    'light without a clock time': { time: 'evening', lighting_conditions: 'dark' },
    'light without any time': { lighting_conditions: 'daylight' },
    'night that isn\'t dark': { time: 'night', lighting_conditions: 'twilight' },
    'bad place': { place: 'crosswalk' },
    'empty factors': { factors: [] },
    'repeated factor': { factors: ['speeding', 'speeding'] },
    'bad factor': { factors: ['distracted'] },
    'bad vehicle': { vehicle_type: 'sedan' },
    'cross road without road': { road_cross: 'Gladstone Avenue' },
    'at intersection without cross road': { road: 'Bank Street', at_intersection: true },
    'bad vehicle_movement': { vehicle_movement: 'u_turn' },
    'left_road as vehicle_movement': { vehicle_movement: 'left_road' },
    'left_road false': { left_road: false },
    'old fled field': { fled: true },
    'bad driver_after': { driver_after: 'ran' },
    'charged as text': { charged: 'yes' },
    'charges without charged': { charges: 'careless driving' },
    'charges with charged false': { charged: false, charges: 'careless driving' },
    'empty charges': { charged: true, charges: '' },
    'serious without count': { severity: 'serious', serious: 1 },
    'serious on an injured entry': { severity: 'injured', count: 2, serious: 1 },
    'killed plus serious over count': { severity: 'killed', count: 2, killed: 1, serious: 2 },
    'age with several people': { count: 2, age: 'adult' },
    'bad age': { age: '50s' },
  };
  for (const [name, extra] of Object.entries(cases)) {
    assert.ok(check(extra).length > 0, `expected an error for: ${name}`);
  }
});

import { parseTime, readForm, addIncident, correctIncident } from '../scripts/issue-entry.js';

test('times are read the way reports and people write them', () => {
  assert.equal(parseTime('17:40'), '17:40');
  assert.equal(parseTime('5:40 pm'), '17:40');
  assert.equal(parseTime('about 5:40 p.m.'), '17:40');
  assert.equal(parseTime('7 a.m.'), '07:00');
  assert.equal(parseTime('12:15 am'), '00:15');
  assert.equal(parseTime('12:30 pm'), '12:30');
  assert.equal(parseTime('noon'), '12:00');
  assert.equal(parseTime('9:05'), '09:05');
  assert.equal(parseTime('17h40'), '17:40');
  assert.equal(parseTime('Evening'), 'evening');
  assert.equal(parseTime('13:00 pm'), null);
  assert.equal(parseTime('soon'), null);
});

const SOURCE = { url: 'https://a.example/x', archive: 'https://web.archive.org/web/2026/https://a.example/x' };

test('a report with v2 fields becomes a valid entry, with light worked out', () => {
  const form = readForm({
    'Source URL': SOURCE.url, 'Archive URL': SOURCE.archive, Date: '2026-12-14', Time: '5:42 pm',
    'Person struck was': 'pedestrian', Road: 'Bank  Street', 'Cross road': 'Gladstone Avenue', 'At the intersection': 'yes', 'Where they were': 'at a crossing', 'Age group': 'adult', Vehicle: 'SUV',
    'Driver was': 'turning left', 'After the crash': 'driver fled', 'Driver charged': '',
    Charges: 'failing to yield to a pedestrian', Severity: 'injured',
  }, 'report');
  assert.deepEqual(form.errors, []);
  const { incident, data } = addIncident([], form, { prefix: 'ott' });
  assert.deepEqual(Object.keys(incident), [
    'id', 'date', 'time', 'lighting_conditions', 'mode', 'place', 'age', 'road', 'road_cross', 'at_intersection', 'vehicle_type', 'vehicle_movement', 'driver_after', 'charged', 'charges', 'severity', 'sources',
  ]);
  assert.equal(incident.lighting_conditions, 'dark');
  assert.deepEqual([incident.road, incident.road_cross, incident.at_intersection], ['Bank Street', 'Gladstone Avenue', true]);
  assert.equal(incident.charged, true); // typing the charges is enough
  assert.deepEqual(validateIncidents(data, { city: 'ottawa', today: '2026-12-15' }), []);
});

test('unknown dropdown answers are reported, not guessed', () => {
  const form = readForm({ 'Source URL': SOURCE.url, Vehicle: 'tank', 'Where they were': 'roof', Time: 'later' }, 'report');
  assert.equal(form.errors.length, 3);
});

test('corrections change, clear and keep v2 fields consistent', () => {
  const start = [{
    id: 'ott-2026-12-14-a', date: '2026-12-14', time: '17:42', lighting_conditions: 'dark', mode: 'pedestrian', vehicle_type: 'suv',
    charged: true, charges: 'careless driving', severity: 'injured', sources: [SOURCE],
  }];
  const fix = (fields) => correctIncident(start, readForm({ 'Incident ID': 'ott-2026-12-14-a', 'What changed': 'x', ...fields }, 'correction'), { today: '2026-12-20' });

  // A new time moves light with it.
  assert.equal(fix({ Time: '12:00' }).incident.lighting_conditions, 'daylight');
  // A part of day leaves light unknown, except night.
  assert.equal(fix({ Time: 'evening' }).incident.lighting_conditions, undefined);
  assert.equal(fix({ Time: 'night' }).incident.lighting_conditions, 'dark');
  // Clearing the time clears light.
  const cleared = fix({ 'Remove fields': '- [x] Time\n- [x] Vehicle' }).incident;
  assert.equal(cleared.time, undefined);
  assert.equal(cleared.lighting_conditions, undefined);
  assert.equal(cleared.vehicle_type, undefined);
  // "No" drops the old charges.
  const notCharged = fix({ 'Driver charged': 'no: police said no charges as of the report' }).incident;
  assert.equal(notCharged.charged, false);
  assert.equal(notCharged.charges, undefined);
  for (const f of [{ Time: '12:00' }, { Time: 'night' }, { 'Driver charged': 'no: police said no charges as of the report' }]) {
    assert.deepEqual(validateIncidents(fix(f).data, { city: 'ottawa', today: '2026-12-20' }), []);
  }
});

import { parseFactors } from '../scripts/issue-entry.js';

test('what went wrong reads ticked boxes or typed lines', () => {
  const form = '- [X] speeding\n- [ ] ran a stop sign or red light\n- [x] impaired (alcohol or drugs)\n- [ ] medical event (at the wheel)';
  assert.deepEqual(parseFactors(form), { factors: ['speeding', 'impaired'], unknown: [] });
  assert.deepEqual(parseFactors('impaired, speeding'), { factors: ['speeding', 'impaired'], unknown: [] });
  assert.deepEqual(parseFactors('- ran a stop sign or red light\n- medical event'), { factors: ['ran_stop_or_light', 'medical'], unknown: [] });
  assert.deepEqual(parseFactors('- [ ] speeding').factors, []);
  assert.deepEqual(parseFactors('texting').unknown, ['texting']);
});
