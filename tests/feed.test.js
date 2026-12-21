import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { toFeed, itemTitle, itemHtml, rfc822, xml, MAX_ITEMS } from '../scripts/build-feed.js';

const inc = (date, extra = {}) => ({
  id: `ott-${date}-a`, date, mode: 'pedestrian',
  sources: [{ url: 'https://news.example/first', archive: 'https://web.archive.org/web/1/https://news.example/first' }], ...extra,
});

const links = (feed) => [...feed.matchAll(/<item>\s*<title>[^<]*<\/title>\s*<link>([^<]+)<\/link>/g)].map((m) => m[1]);

test('only published incidents, newest first, each linking to its permalink', () => {
  const feed = toFeed([
    inc('2026-01-01'),
    inc('2026-03-01', { status: 'unverified' }),
    inc('2026-03-02', { status: 'retracted' }),
    inc('2026-02'),
    inc('2026-02-10'),
  ]);
  assert.deepEqual(links(feed), [
    'https://struckbyvehicle.ca/ottawa/#ott-2026-02-10-a',
    'https://struckbyvehicle.ca/ottawa/#ott-2026-02-a',
    'https://struckbyvehicle.ca/ottawa/#ott-2026-01-01-a',
  ]);
  assert.match(feed, /<guid isPermaLink="true">https:\/\/struckbyvehicle.ca\/ottawa\/#ott-2026-02-10-a<\/guid>/);
});

test('keeps only the newest MAX_ITEMS', () => {
  const many = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => inc(`2026-01-01`, { id: `ott-2026-01-01-${String(i).padStart(3, '0')}` }));
  assert.equal(links(toFeed(many)).length, MAX_ITEMS);
});

test('the same data always gives the same file, dated by the data, not the clock', () => {
  const data = [inc('2026-01-01'), inc('2026-02-10', { updated: '2026-03-05' })];
  assert.equal(toFeed(data), toFeed(structuredClone(data)));
  assert.match(toFeed(data), /<lastBuildDate>Thu, 05 Mar 2026 12:00:00 GMT<\/lastBuildDate>/);
  assert.equal(rfc822('2026-02'), 'Sun, 01 Feb 2026 12:00:00 GMT');
});

test('titles name the driver as the actor, with the location', () => {
  assert.equal(itemTitle(inc('2026-01-01', { severity: 'killed', location: 'Bank St near Gladstone Ave' })),
    'A driver struck and killed a pedestrian (Bank St near Gladstone Ave)');
  assert.equal(itemTitle(inc('2026-01-01', { mode: 'cyclist' })), 'A driver struck a cyclist');
});

test('the body escapes text and lists every safe source with its archive', () => {
  const html = itemHtml(inc('2026-01-01', {
    notes: 'A driver struck a man at <Bank & Gladstone>.',
    sources: [{ url: 'https://a.example/1', archive: 'https://web.archive.org/web/1/https://a.example/1' }, { url: 'javascript:alert(1)' }],
  }), 'Ottawa');
  assert.match(html, /A driver struck a man at &lt;Bank &amp; Gladstone&gt;\./);
  assert.match(html, /<a href="https:\/\/a.example\/1">a.example<\/a> \(<a href="https:\/\/web.archive.org[^"]+">archived<\/a>\)/);
  assert.doesNotMatch(html, /javascript/);
  assert.equal(xml(`"'`), '&quot;&apos;');
});

test('every page points feed readers to the feed', () => {
  const pages = ['../index.html', ...readdirSync(new URL('../ottawa/', import.meta.url), { withFileTypes: true })
    .filter((d) => d.isDirectory()).map((d) => `../ottawa/${d.name}/index.html`), '../ottawa/index.html'];
  for (const page of pages) {
    const html = readFileSync(new URL(page, import.meta.url), 'utf8');
    assert.match(html, /<link rel="alternate" type="application\/rss\+xml" title="[^"]+" href="https:\/\/struckbyvehicle.ca\/ottawa\/feed.xml">/, page);
  }
});
