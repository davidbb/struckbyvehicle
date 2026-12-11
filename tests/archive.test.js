import { test } from 'node:test';
import assert from 'node:assert/strict';
import { archiveSources, isPlaceholder } from '../scripts/archive-sources.js';

const snap = (url) => `https://web.archive.org/web/20261211120000/${url}`;

test('placeholders are archive links without a snapshot timestamp', () => {
  assert.equal(isPlaceholder('https://web.archive.org/web/2026/https://a.example/x'), true);
  assert.equal(isPlaceholder(undefined), true);
  assert.equal(isPlaceholder(snap('https://a.example/x')), false);
});

test('placeholders get real snapshots; blocked sites and failures are listed', async () => {
  const data = [
    { id: 'ott-2026-01-01-a', sources: [
      { url: 'https://a.example/1', archive: 'https://web.archive.org/web/2026/https://a.example/1' },
      { url: 'https://b.example/kept', archive: snap('https://b.example/kept') },
      { url: 'https://www.cbc.ca/x', archive: 'https://web.archive.org/web/2026/https://www.cbc.ca/x' },
    ] },
    { id: 'ott-2026-01-02-a', sources: [
      { url: 'https://a.example/1', archive: 'https://web.archive.org/web/2026/https://a.example/1' },
      { url: 'https://down.example/2', archive: 'https://web.archive.org/web/2026/https://down.example/2' },
    ] },
  ];
  const tried = [];
  const report = await archiveSources(data, {
    manualSites: [{ domain: 'cbc.ca' }],
    archive: async (url) => { tried.push(url); return url.includes('down') ? null : snap(url); },
  });
  assert.deepEqual(tried, ['https://a.example/1', 'https://down.example/2']); // once per URL, never CBC
  assert.equal(data[0].sources[0].archive, snap('https://a.example/1'));
  assert.equal(data[1].sources[0].archive, snap('https://a.example/1'));
  assert.equal(data[0].sources[1].archive, snap('https://b.example/kept'));
  assert.equal(data[0].sources[2].archive, 'https://web.archive.org/web/2026/https://www.cbc.ca/x');
  assert.equal(report.archived.length, 2);
  assert.deepEqual(report.manual, [{ id: 'ott-2026-01-01-a', url: 'https://www.cbc.ca/x' }]);
  assert.deepEqual(report.failed, [{ id: 'ott-2026-01-02-a', url: 'https://down.example/2' }]);
});

test('links left when time runs out are skipped, not failed', async () => {
  const data = [{ id: 'ott-2026-01-01-a', sources: [
    { url: 'https://a.example/1', archive: 'https://web.archive.org/web/2026/https://a.example/1' },
    { url: 'https://a.example/2', archive: 'https://web.archive.org/web/2026/https://a.example/2' },
  ] }];
  let t = 0;
  const report = await archiveSources(data, { deadline: 1, now: () => t++, archive: async (url) => snap(url) });
  assert.equal(report.archived.length, 1);
  assert.deepEqual(report.skipped, [{ id: 'ott-2026-01-01-a', url: 'https://a.example/2' }]);
  assert.equal(data[0].sources[1].archive, 'https://web.archive.org/web/2026/https://a.example/2');
});
