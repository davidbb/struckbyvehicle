import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { previewFacts, previewSvg, withPreviewTags, renderPng, CITY_PAGES } from '../scripts/preview-image.js';

const inc = (date, extra = {}) => ({ id: `ott-${date}-a`, date, mode: 'pedestrian', sources: [{ url: 'https://news.example/x' }], ...extra });

test('the preview counts this year\'s people, like the home page', () => {
  const data = [
    inc('2026-02-01', { severity: 'killed' }),
    inc('2026-03-01', { count: 3, severity: 'killed', killed: 1 }),
    inc('2026-04-01', { status: 'unverified' }),
    inc('2025-12-31'),
  ];
  const f = previewFacts(data, { today: '2026-12-15' });
  assert.deepEqual([f.year, f.killed, f.injured], ['2026', 2, 2]);
  assert.match(f.alt, /drivers have killed 2 people and injured 2/);
  assert.match(previewSvg(f), /Traffic violence in 2026, so far/);
  // Until someone is documented in the new year, the preview shows all of last year.
  const jan = previewFacts(data, { today: '2027-01-01' });
  assert.deepEqual([jan.year, jan.full, jan.killed, jan.injured], ['2026', true, 2, 2]);
  assert.match(jan.alt, /in 2026, drivers killed 2 people and injured 2/);
  assert.match(previewSvg(jan), /Traffic violence in 2026<\/text>/);
  const feb = previewFacts([...data, inc('2027-01-20')], { today: '2027-02-01' });
  assert.deepEqual([feb.year, feb.full, feb.killed, feb.injured], ['2027', false, 0, 1]);
  // A year in review page stays on its own year.
  const review = previewFacts([...data, inc('2027-01-20')], { today: '2027-02-01', only: 2026 });
  assert.deepEqual([review.year, review.full, review.killed, review.injured], ['2026', true, 2, 2]);
  // In the first tracked year there's no earlier year to fall back on.
  const first = previewFacts([], { today: '2026-01-01' });
  assert.deepEqual([first.year, first.killed, first.injured], ['2026', 0, 0]);
  assert.match(previewSvg(first), /0<\/text>[\s\S]*people killed by drivers/);
  assert.match(previewSvg(previewFacts([inc('2026-01-01', { severity: 'killed' })], { today: '2026-01-02' })), /person killed by drivers/);
});

test('preview tags are added once and replaced on later runs', () => {
  const html = '<html>\n<head>\n  <title>T</title>\n</head>\n<body></body>\n</html>\n';
  const opts = { title: 'T & co', description: 'D "q"', url: 'https://struckbyvehicle.ca/ottawa/', image: 'https://struckbyvehicle.ca/assets/og/ottawa.png?v=2026-1-2', alt: 'A' };
  const once = withPreviewTags(html, opts);
  assert.match(once, /<meta property="og:title" content="T &amp; co">/);
  assert.match(once, /content="D &quot;q&quot;"/);
  const twice = withPreviewTags(once, { ...opts, image: 'new.png' });
  assert.equal(twice.match(/og:image"/g).length, 1);
  assert.match(twice, /content="new.png"/);
  assert.match(twice, /<\/head>/);
});

test('every page carries the preview tags, pointing at the image', () => {
  for (const page of CITY_PAGES.ottawa.pages) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    assert.match(html, /<meta property="og:image" content="https:\/\/struckbyvehicle\.ca\/assets\/og\/ottawa\.png\?v=\d{4}-\d+-\d+(-full)?">/, page);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/, page);
  }
  for (const { year, image, page } of CITY_PAGES.ottawa.years) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    assert.ok(html.includes(`content="https://struckbyvehicle.ca/${image}?v=${year}-`), page);
  }
  const png = readFileSync(new URL('../assets/og/ottawa.png', import.meta.url));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('the image renders as a 1200x630 PNG with the bundled font', async () => {
  const png = await renderPng(previewSvg(previewFacts([], { today: '2026-12-15' })));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});
