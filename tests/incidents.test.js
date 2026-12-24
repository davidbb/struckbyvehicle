import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  todayInTimeZone, publishedIncidents, sortNewestFirst, daysSinceLast, formatDate, isSafeUrl,
  yearTotals, sameDateLastYear, linkedIncident, hiddenIncidentMessage, incidentPermalink, historyUrl, groupSources,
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

test('yearly totals count people, not incidents', () => {
  const data = [
    { id: 'ott-2026-01-05-a', date: '2026-01-05', mode: 'pedestrian', severity: 'killed' },
    { id: 'ott-2026-02-10-a', date: '2026-02-10', mode: 'pedestrian', severity: 'killed', count: 4, killed: 1 },
    { id: 'ott-2026-03-01-a', date: '2026-03-01', mode: 'cyclist', severity: 'serious' },
    { id: 'ott-2026-03-02-a', date: '2026-03-02', mode: 'cyclist' }, // severity unknown counts as injured
    { id: 'ott-2026-04-a', date: '2026-04', mode: 'unknown', severity: 'injured', count: 2 },
    { id: 'ott-2026-05-01-a', date: '2026-05-01', mode: 'pedestrian', severity: 'killed', status: 'unverified' },
    { id: 'ott-2026-05-02-a', date: '2026-05-02', mode: 'pedestrian', severity: 'killed', status: 'retracted' },
    { id: 'ott-2027-01-02-a', date: '2027-01-02', mode: 'pedestrian', severity: 'injured' },
  ];
  assert.deepEqual(yearTotals(data, 2026), { killed: 2, injured: 7 });
  assert.deepEqual(yearTotals(data, 2027), { killed: 0, injured: 1 });
  assert.deepEqual(yearTotals(data, 2025), { killed: 0, injured: 0 });
  // Up to a date: month-only entries count once their month has ended.
  assert.deepEqual(yearTotals(data, 2026, '2026-03-01'), { killed: 2, injured: 4 });
  assert.deepEqual(yearTotals(data, 2026, '2026-04-30'), { killed: 2, injured: 5 });
  assert.deepEqual(yearTotals(data, 2026, '2026-05-01'), { killed: 2, injured: 7 });
});

test('the same date last year handles leap days', () => {
  assert.equal(sameDateLastYear('2027-03-03'), '2026-03-03');
  assert.equal(sameDateLastYear('2028-02-29'), '2027-02-28');
});

test('validation requires killed on multi-victim deaths and keeps it consistent', () => {
  const base = { id: 'ott-2026-03-15-a', date: '2026-03-15', mode: 'pedestrian', sources: [{ url: 'https://a.example/x', archive: 'https://web.archive.org/web/2026/https://a.example/x' }] };
  const check = (extra) => validateIncidents([{ ...base, ...extra }], { city: 'ottawa', today: '2026-12-11' });
  assert.deepEqual(check({ severity: 'killed', count: 2, killed: 1 }), []);
  assert.equal(check({ severity: 'killed', count: 2 }).length, 1);
  assert.equal(check({ severity: 'killed', count: 2, killed: 3 }).length, 1);
  assert.equal(check({ severity: 'injured', count: 2, killed: 1 }).length, 1);
  assert.equal(check({ severity: 'killed', killed: 1 }).length, 1);
});

test('incident links resolve to published, hidden or missing incidents', () => {
  const data = [
    { id: 'ott-2026-11-10-a', date: '2026-11-10', mode: 'pedestrian', sources: [] },
    { id: 'ott-2026-11-11-a', date: '2026-11-11', mode: 'cyclist', status: 'unverified' },
    { id: 'ott-2026-11-12-a', date: '2026-11-12', mode: 'cyclist', status: 'retracted', sources: [] },
  ];
  assert.equal(linkedIncident(data, '#ott-2026-11-10-a').state, 'published');
  assert.equal(linkedIncident(data, '#OTT-2026-11-10-A').incident, data[0]);
  assert.equal(linkedIncident(data, '#ott-2026-11-11-a').state, 'unverified');
  assert.equal(linkedIncident(data, '#ott-2026-11-12-a').state, 'retracted');
  assert.deepEqual(linkedIncident(data, '#ott-2026-01-01-z'), { id: 'ott-2026-01-01-z', state: 'missing' });
  assert.equal(linkedIncident(data, '#recent'), null);
  assert.equal(linkedIncident(data, ''), null);
  assert.equal(linkedIncident(data, '#%E0%A4%A'), null);
  assert.match(hiddenIncidentMessage(linkedIncident(data, '#ott-2026-11-12-a')), /retracted/);
  assert.match(hiddenIncidentMessage({ id: 'ott-2026-01-01-z', state: 'missing' }), /no incident/);
});

test('permalinks point at the list page without query or old fragment', () => {
  assert.equal(
    incidentPermalink('https://struckbyvehicle.ca/ottawa/?x=1#recent', 'ott-2026-11-10-a'),
    'https://struckbyvehicle.ca/ottawa/#ott-2026-11-10-a',
  );
});

test('the change history link searches pull request titles for the exact id', () => {
  const url = new URL(historyUrl('ott-2026-12-13-a'));
  assert.equal(url.origin + url.pathname, 'https://github.com/davidbb/struckbyvehicle/pulls');
  assert.equal(url.searchParams.get('q'), 'is:pr in:title "ott-2026-12-13-a"');
});

test('snapshots of the same story are grouped under one source with a comparison', () => {
  const url = 'https://news.example/story';
  const snap = (time, u = url) => ({ url: u, archive: `https://web.archive.org/web/${time}/${u}` });
  const [a, b, c] = ['20261215115938', '20261215221834', '20261216090000'].map((t) => snap(t));
  const other = snap('20261215000000', 'https://news.example/other');
  const diff = (x, y) => `https://web.archive.org/web/diff/${x}/${y}/${url}`;
  const single = { url: other.url, archives: [other.archive], changes: null };

  assert.deepEqual(groupSources([a, other, b]), [
    { url, archives: [a.archive, b.archive], changes: diff('20261215115938', '20261215221834') }, single,
  ]);
  // Oldest first whatever the listed order, comparing the oldest with the newest.
  assert.deepEqual(groupSources([other, c, a, b]), [
    single, { url, archives: [a.archive, b.archive, c.archive], changes: diff('20261215115938', '20261216090000') },
  ]);
  // Nothing to compare: the same snapshot twice, a placeholder, or no archive.
  assert.deepEqual(groupSources([b, { ...b }]), [{ url, archives: [b.archive], changes: null }]);
  assert.equal(groupSources([snap('2026'), b])[0].changes, null);
  assert.deepEqual(groupSources([{ url }]), [{ url, archives: [], changes: null }]);
  // Unsafe links are never shown.
  assert.deepEqual(groupSources([{ url: 'javascript:alert(1)' }]), []);
  assert.deepEqual(groupSources([{ url, archive: 'javascript:alert(1)' }]), [{ url, archives: [], changes: null }]);
  assert.deepEqual(groupSources(undefined), []);
});
