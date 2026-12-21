#!/usr/bin/env node
// Writes <city>/feed.xml, an RSS 2.0 feed of the newest published incidents
// (not unverified or retracted), for feed readers. Each item links to the
// incident's permalink on the site. data/<city>.json stays the master copy;
// never edit the feed by hand.
//
// The file depends only on the data, never on the clock, so rebuilding it
// from the same data gives the same bytes and nothing is committed.
//
// Run by .github/workflows/geojson.yml when the data changes on main.
// Locally: node scripts/build-feed.js

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  publishedIncidents, sortNewestFirst, incidentPermalink, formatDate, sourceLabel, isSafeUrl, MODE_LABELS,
} from '../assets/incidents.js';
import { CITIES } from './build-geojson.js';
import { describe } from './post-bluesky.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://struckbyvehicle.ca';
const CITY_NAMES = { ottawa: 'Ottawa' };

// Feed readers only need recent items; older ones stay on the site and in the data files.
export const MAX_ITEMS = 50;

/** Escapes text for XML element content and attribute values. */
export function xml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** RFC 822 date for RSS. Noon UTC keeps the calendar day right in Ottawa; month-only dates use the 1st. */
export function rfc822(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d || 1, 12)).toUTCString();
}

/** "A driver struck a pedestrian (Bank St near Gladstone Ave)", with the driver as the actor. */
export function itemTitle(inc) {
  const sentence = describe(inc).replace(/\.$/, '');
  return inc.location ? `${sentence} (${inc.location})` : sentence;
}

/** The item body as HTML: our summary, when and where, and every source with its archived copy. */
export function itemHtml(inc, cityName) {
  const where = [formatDate(inc.date), inc.location, cityName].filter(Boolean).join(', ');
  const sources = (inc.sources || []).filter((s) => isSafeUrl(s.url)).map((s) => {
    const archived = s.archive && isSafeUrl(s.archive) ? ` (<a href="${xml(s.archive)}">archived</a>)` : '';
    return `<li><a href="${xml(s.url)}">${xml(sourceLabel(s.url))}</a>${archived}</li>`;
  });
  return [
    `<p>${xml(inc.notes || describe(inc))}</p>`,
    `<p>${xml(where)}</p>`,
    sources.length ? `<p>Sources:</p><ul>${sources.join('')}</ul>` : '',
    inc.updated ? `<p>Updated ${xml(formatDate(inc.updated))}.</p>` : '',
  ].join('');
}

/** The whole feed, newest first. */
export function toFeed(incidents, city = 'ottawa') {
  const { listPage } = CITIES[city];
  const cityName = CITY_NAMES[city] || city;
  const items = sortNewestFirst(publishedIncidents(incidents)).slice(0, MAX_ITEMS);
  // Newest incident date or correction: changes only when the data does.
  const latest = items.flatMap((i) => [i.date, i.updated].filter(Boolean)).sort().pop();
  const selfUrl = `${SITE}/${city}/feed.xml`;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    `  <title>Struck by Vehicle: ${xml(cityName)}</title>`,
    `  <link>${xml(listPage)}</link>`,
    `  <atom:link href="${xml(selfUrl)}" rel="self" type="application/rss+xml"/>`,
    `  <description>New incidents in the public record of traffic violence in ${xml(cityName)}: the people drivers have struck. Data: Struck by Vehicle (struckbyvehicle.ca), CC BY 4.0.</description>`,
    '  <language>en-ca</language>',
    ...(latest ? [`  <lastBuildDate>${rfc822(latest)}</lastBuildDate>`] : []),
    ...items.map((inc) => {
      const link = incidentPermalink(listPage, inc.id);
      return [
        '  <item>',
        `    <title>${xml(itemTitle(inc))}</title>`,
        `    <link>${xml(link)}</link>`,
        `    <guid isPermaLink="true">${xml(link)}</guid>`,
        `    <pubDate>${rfc822(inc.date)}</pubDate>`,
        `    <category>${xml(MODE_LABELS[inc.mode] || MODE_LABELS.unknown)}</category>`,
        `    <description>${xml(itemHtml(inc, cityName))}</description>`,
        '  </item>',
      ].join('\n');
    }),
    '</channel>',
    '</rss>',
  ];
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const city of Object.keys(CITIES)) {
    const incidents = JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8'));
    writeFileSync(join(root, city, 'feed.xml'), toFeed(incidents, city));
    const n = Math.min(publishedIncidents(incidents).length, MAX_ITEMS);
    console.log(`${city}/feed.xml: ${n} newest published incidents`);
  }
}
