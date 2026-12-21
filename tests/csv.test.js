import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, csvCell, COLUMNS } from '../scripts/build-csv.js';

const inc = (date, extra = {}) => ({
  id: `ott-${date}-a`, date, mode: 'pedestrian', lat: 45.42, lng: -75.69,
  sources: [{ url: 'https://news.example/first', archive: 'https://web.archive.org/web/1/https://news.example/first' }], ...extra,
});

const parse = (csv) => csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');

test('the file starts with a BOM and the header row, with CRLF line ends', () => {
  const csv = toCsv([inc('2026-01-01')]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(parse(csv)[0], COLUMNS.join(','));
  assert.ok(csv.endsWith('\r\n'));
});

test('only published incidents, oldest first, including those without coordinates', () => {
  const lines = parse(toCsv([
    inc('2026-03-01'),
    inc('2026-01-02', { status: 'unverified' }),
    inc('2026-01-03', { status: 'retracted' }),
    inc('2026-01-04', { lat: undefined, lng: undefined }),
    inc('2026-02'),
  ]));
  assert.deepEqual(lines.slice(1).map((l) => l.split(',')[0]), ['ott-2026-01-04-a', 'ott-2026-02-a', 'ott-2026-03-01-a']);
});

test('unknown is an empty cell; people counts and every source are filled in', () => {
  const [, row] = parse(toCsv([inc('2026-03-01', {
    count: 3, severity: 'killed', killed: 1,
    sources: [{ url: 'https://a.example/1', archive: 'https://web.archive.org/web/1/https://a.example/1' }, { url: 'https://b.example/2', archive: 'https://web.archive.org/web/2/https://b.example/2' }],
  })]));
  const cells = Object.fromEntries(COLUMNS.map((c, i) => [c, row.split(',')[i]]));
  assert.equal(cells.location, '');
  assert.equal(cells.notes, '');
  assert.deepEqual([cells.people, cells.killed, cells.injured], ['3', '1', '2']);
  assert.equal(cells.sources, 'https://a.example/1 https://b.example/2');
  assert.equal(cells.archives, 'https://web.archive.org/web/1/https://a.example/1 https://web.archive.org/web/2/https://b.example/2');
  assert.equal(cells.permalink, 'https://struckbyvehicle.ca/ottawa/#ott-2026-03-01-a');
});

test('cells with commas, quotes or line breaks are quoted', () => {
  assert.equal(csvCell('Bank St, near Gladstone'), '"Bank St, near Gladstone"');
  assert.equal(csvCell('a "quote"'), '"a ""quote"""');
  assert.equal(csvCell('two\nlines'), '"two\nlines"');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell(0), '0');
});
