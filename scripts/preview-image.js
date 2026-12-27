#!/usr/bin/env node
// Draws the link preview image (what Bluesky, Mastodon, Signal and others show
// when someone shares a link to the site): this year's people killed and
// injured, from the same yearTotals() the home page uses. Until the new year
// has anyone documented (every January 1, for a start), it shows all of last
// year instead of two zeros. It also stamps the
// image's version and alt text into the pages' og: meta tags, so sites that
// cache previews by URL fetch the new image.
//
// Run by .github/workflows/preview-image.yml when the data changes on main.
// Locally: node scripts/preview-image.js [--today YYYY-MM-DD]

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { yearTotals, todayInTimeZone } from '../assets/incidents.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const WIDTH = 1200;
export const HEIGHT = 630;
const FONTS = ['Inter-Bold.otf', 'Inter-Regular.otf'].map((f) => join(root, 'scripts', 'fonts', f));

// Pages that carry the preview tags, per city.
export const CITY_PAGES = {
  ottawa: { name: 'Ottawa', trackingYear: 2026, image: 'assets/og/ottawa.png', pages: ['index.html', 'ottawa/index.html', 'ottawa/map/index.html', 'ottawa/about/index.html', 'ottawa/data/index.html'],
    // Year in review pages, each with an image that stays on its own year.
    years: [{ year: 2026, image: 'assets/og/ottawa-2026.png', page: 'ottawa/2026/index.html' }] },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plural = (n, one, many) => (n === 1 ? one : many);

/** The numbers and wording on the image: `only` fixes the year, for a year in review page. */
export function previewFacts(incidents, { city = 'ottawa', today, only }) {
  const { name, trackingYear } = CITY_PAGES[city];
  const thisYear = Number(today.slice(0, 4));
  let year = only ?? thisYear;
  let { killed, injured } = yearTotals(incidents, year, year < thisYear ? undefined : today);
  let full = year < thisYear;
  // Nobody documented yet this year: show last year in full, if it was tracked.
  if (!only && killed + injured === 0 && thisYear - 1 >= trackingYear) {
    year = thisYear - 1;
    ({ killed, injured } = yearTotals(incidents, year));
    full = true;
  }
  const alt = full
    ? `Struck by Vehicle, ${name}: in ${year}, drivers killed ${killed} ${plural(killed, 'person', 'people')} and injured ${injured} outside a vehicle. struckbyvehicle.ca`
    : `Struck by Vehicle, ${name}: in ${year} so far, drivers have killed ${killed} ${plural(killed, 'person', 'people')} and injured ${injured} outside a vehicle. struckbyvehicle.ca`;
  return { year: String(year), full, killed, injured, name, alt };
}

/** The image as SVG text. Colours match the site's light theme. */
export function previewSvg(f) {
  const accent = '#b3261e';
  const fg = '#1a1a1a';
  const muted = '#555555';
  const stat = (x, n, label, colour) => `
    <text x="${x}" y="370" font-family="Inter" font-weight="700" font-size="190" fill="${colour}" text-anchor="middle">${n}</text>
    <text x="${x}" y="430" font-family="Inter" font-weight="700" font-size="40" fill="${fg}" text-anchor="middle">${esc(label)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <rect width="100%" height="14" fill="${accent}"/>
  <text x="80" y="110" font-family="Inter" font-weight="700" font-size="44" fill="${fg}">Struck by Vehicle · ${esc(f.name)}</text>
  <text x="80" y="165" font-family="Inter" font-weight="400" font-size="34" fill="${muted}">Traffic violence in ${esc(f.year)}${f.full ? '' : ', so far'}</text>
  ${stat(330, f.killed, `${plural(f.killed, 'person', 'people')} killed by drivers`, accent)}
  ${stat(870, f.injured, `${plural(f.injured, 'person', 'people')} injured by drivers`, fg)}
  <line x1="600" y1="230" x2="600" y2="440" stroke="#dddddd" stroke-width="3"/>
  <text x="80" y="545" font-family="Inter" font-weight="400" font-size="28" fill="${muted}">Pedestrians, cyclists and others outside a vehicle, each with a public source.</text>
  <text x="80" y="585" font-family="Inter" font-weight="700" font-size="28" fill="${fg}">struckbyvehicle.ca</text>
</svg>`;
}

export async function renderPng(svg) {
  const { Resvg } = await import('@resvg/resvg-js');
  return new Resvg(svg, {
    fitTo: { mode: 'width', value: WIDTH },
    font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Inter' },
  }).render().asPng();
}

/**
 * Puts the preview tags into a page's <head>, replacing earlier ones. The
 * image URL carries ?v=<year>-<killed>-<injured> so caches pick up new counts.
 */
export function withPreviewTags(html, { title, description, url, image, alt }) {
  const tags = [
    '<!-- link preview: written by scripts/preview-image.js -->',
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Struck by Vehicle">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:image" content="${esc(image)}">`,
    `<meta property="og:image:width" content="${WIDTH}">`,
    `<meta property="og:image:height" content="${HEIGHT}">`,
    `<meta property="og:image:alt" content="${esc(alt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    '<!-- end link preview -->',
  ].map((t) => `  ${t}`).join('\n');
  const block = /\n  <!-- link preview:[\s\S]*?<!-- end link preview -->/;
  if (block.test(html)) return html.replace(block, `\n${tags}`);
  return html.replace(/\n<\/head>/, `\n${tags}\n</head>`);
}

const attr = (html, re) => {
  const m = html.match(re);
  return m ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"') : '';
};

export async function run({ city = 'ottawa', today = todayInTimeZone(), log = console.log } = {}) {
  const cfg = CITY_PAGES[city];
  const incidents = JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8'));
  const facts = previewFacts(incidents, { city, today });
  await writePreview(cfg, facts, cfg.image, cfg.pages);
  for (const { year, image, page } of cfg.years) {
    await writePreview(cfg, previewFacts(incidents, { city, today, only: year }), image, [page]);
  }
  log(`${cfg.image}: ${facts.killed} killed, ${facts.injured} injured in ${facts.year}.`);
  return facts;
}

/** Draws one image and stamps it into the pages that use it. */
async function writePreview(cfg, facts, file, pages) {
  const png = await renderPng(previewSvg(facts));
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), png);
  const image = `https://struckbyvehicle.ca/${file}?v=${facts.year}-${facts.killed}-${facts.injured}${facts.full ? '-full' : ''}`;
  for (const page of pages) {
    const path = join(root, page);
    const html = readFileSync(path, 'utf8');
    const title = attr(html, /<title>([^<]*)<\/title>/);
    const description = attr(html, /<meta name="description" content="([^"]*)">/)
      || `A sourced public record of traffic violence in ${cfg.name}.`;
    const url = attr(html, /<link rel="canonical" href="([^"]*)">/)
      || `https://struckbyvehicle.ca/${page.replace(/index\.html$/, '')}`;
    writeFileSync(path, withPreviewTags(html, { title, description, url, image, alt: facts.alt }));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--today');
  run({ today: i > 0 ? process.argv[i + 1] : undefined }).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
