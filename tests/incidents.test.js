import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  todayInTimeZone, publishedIncidents, sortNewestFirst, daysSinceLast, formatDate, isSafeUrl,
} from '../assets/incidents.js';
import { validateIncidents } from '../scripts/validate.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ottawa.example.json', import.meta.url), 'utf8'));
const live = JSON.parse(readFileSync(new URL('../data/ottawa.json', import.meta.url), 'utf8'));

test('days since uses Ottawa time, not UTC', () => {
  // 02:00 UTC on Apr 1 is still Mar 31 in Ottawa (EDT, UTC-4).
  assert.equal(todayInTimeZone(new Date('2026-04-01T02:00:00Z')), '2026-03-31');
  assert.equal(todayInTimeZone(new Date('2026-04-01T05:00:00Z')), '2026-04-01');
  // Winter (EST, UTC-5).
  assert.equal(todayInTimeZone(new Date('2026-12-12T04:30:00Z')), '2026-12-11');
});

test('days since counts only published, full dates', () => {
  // Latest published full date is 2026-03-15; unverified 03-20 and retracted 03-25 are ignored.
  assert.equal(daysSinceLast(fixture, '2026-03-15'), 0);
  assert.equal(daysSinceLast(fixture, '2026-03-16'), 1);
  assert.equal(daysSinceLast(fixture, '2026-04-14'), 30);
});

test('days since ignores month-only dates', () => {
  const onlyMonth = [{ id: 'ott-2026-02-a', date: '2026-02', mode: 'unknown', sources: [] }];
  assert.equal(daysSinceLast(onlyMonth, '2026-03-01'), null);
});

test('days since crosses DST changes cleanly', () => {
  const data = [{ id: 'ott-2026-03-07-a', date: '2026-03-07', mode: 'pedestrian' }];
  assert.equal(daysSinceLast(data, '2026-03-09'), 2); // DST began Mar 8, 2026
});

test('empty and malformed data are handled', () => {
  assert.equal(daysSinceLast([], '2026-12-11'), null);
  assert.deepEqual(publishedIncidents(null), []);
});

test('the list hides unverified and retracted entries and sorts newest first', () => {
  const ids = sortNewestFirst(publishedIncidents(fixture)).map((i) => i.id);
  assert.deepEqual(ids, ['ott-2026-03-15-a', 'ott-2026-03-10-a', 'ott-2026-02-a', 'ott-2026-01-04-a']);
});

test('dates format for display', () => {
  assert.equal(formatDate('2026-03-05'), 'March 5, 2026');
  assert.equal(formatDate('2026-02'), 'February 2026');
});

test('only http(s) links are rendered', () => {
  assert.ok(isSafeUrl('https://example.com/a'));
  assert.ok(!isSafeUrl('javascript:alert(1)'));
  assert.ok(!isSafeUrl('not a url'));
});

test('the live data file and the example fixture are valid', () => {
  assert.deepEqual(validateIncidents(live, { city: 'ottawa' }), []);
  assert.deepEqual(validateIncidents(fixture, { city: 'ottawa', today: '2026-12-11' }), []);
});

test('the validator catches common mistakes', () => {
  const ok = fixture[0];
  const cases = {
    'missing sources': { ...ok, sources: undefined },
    'bad mode': { ...ok, mode: 'driver' },
    'house number': { ...ok, location: '123 Example St' },
    'precise coordinates': { ...ok, lat: 45.42137, lng: -75.69712 },
    'lat without lng': { ...ok, lng: undefined },
    'outside Ottawa': { ...ok, lat: 43.651, lng: -79.383 },
    'impossible date': { ...ok, date: '2026-02-30' },
    'future date': { ...ok, date: '2027-01-01' },
    'before tracking': { ...ok, date: '2025-12-31' },
    'wrong id prefix': { ...ok, id: 'tor-2026-01-04-a' },
    'old sequential id': { ...ok, id: 'ott-2026-0001' },
    'id without letter': { ...ok, id: 'ott-2026-01-04' },
    'impossible id date': { ...ok, id: 'ott-2026-02-30-a' },
    'count of one': { ...ok, count: 1 },
    'unknown field': { ...ok, name: 'Someone' },
    'non-archive link': { ...ok, sources: [{ url: ok.sources[0].url, archive: 'https://example.com' }] },
  };
  for (const [name, inc] of Object.entries(cases)) {
    const clean = JSON.parse(JSON.stringify(inc));
    const errors = validateIncidents([clean], { city: 'ottawa', today: '2026-12-11' });
    assert.ok(errors.length > 0, `expected an error for: ${name}`);
  }
  assert.ok(validateIncidents([ok, ok], { city: 'ottawa', today: '2026-12-11' }).some((e) => e.includes('duplicate')));
});

test('unverified entries may omit sources', () => {
  const inc = { id: 'ott-2026-05-01-a', date: '2026-05-01', mode: 'pedestrian', status: 'unverified' };
  assert.deepEqual(validateIncidents([inc], { city: 'ottawa', today: '2026-12-11' }), []);
});

test('an id may keep its original date after the date is corrected', () => {
  const inc = { ...fixture[0], id: 'ott-2026-01-03-a' };
  assert.deepEqual(validateIncidents([inc], { city: 'ottawa', today: '2026-12-11' }), []);
});
