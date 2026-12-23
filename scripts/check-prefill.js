#!/usr/bin/env node
// Measures how well the pre-fill reads stories: runs it on incidents already in
// data/ottawa.json, which David has checked, and compares the answers. Changes
// nothing. Run by .github/workflows/check-prefill.yml, by hand, after changing the
// model or the instructions.
//
// Env: the ids read by federationFromEnv(), and optionally MODEL, EFFORT (default: config/prefill.json),
// LIMIT (default 30, newest first), GITHUB_STEP_SUMMARY. COORDINATES_ONLY=true tests
// just the OpenStreetMap lookup, on the locations we logged, without calling Claude.

import { readFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchArticle, extractIncidents, claudeClient, federationFromEnv, isSetUp, PrefillError } from './read-article.js';
import { formAnswers, plain } from './prefill-issue.js';
import { findIntersection } from './find-intersection.js';
import { streetNames } from './scan-feeds.js';
import { CITIES } from './validate.js';
import { publishedIncidents, sortNewestFirst, todayInTimeZone } from '../assets/incidents.js';

const FIELDS = ['date', 'mode', 'location', 'severity', 'count', 'killed'];

/** Which fields agree: { date: true, ... }. Locations agree when every street we logged is named. */
export function compare(entry, inc) {
  const streets = streetNames(entry.location || '');
  const found = streetNames(inc.location || '');
  const count = entry.count ?? 1;
  return {
    date: (entry.date || null) === inc.date,
    mode: entry.mode === inc.mode,
    location: streets.length ? streets.every((s) => found.includes(s)) : !entry.location === !inc.location,
    severity: (entry.severity || null) === inc.severity,
    count: count === (inc.people_struck ?? 1),
    killed: count === 1 || (entry.killed ?? 0) === (inc.people_killed ?? 0),
  };
}

/** The model's incident that best matches the entry (a story can describe several). */
export function bestMatch(entry, incidents) {
  const score = (inc) => {
    const c = compare(entry, inc);
    return Number(c.location) * 3 + Object.values(c).filter(Boolean).length;
  };
  return [...incidents].sort((a, b) => score(b) - score(a))[0];
}

export async function check(entries, { config, today, readArticle = fetchArticle, extract = extractIncidents, locate = findIntersection, log = console.log }) {
  const rows = [];
  const usage = { input: 0, output: 0 };
  for (const entry of entries) {
    const row = { entry };
    rows.push(row);
    try {
      const articles = [];
      for (const s of entry.sources.slice(0, config.maxSources)) {
        if (articles.some((a) => a.url === s.url)) continue;
        await readArticle(s).then((a) => articles.push(a), (err) => { if (!(err instanceof PrefillError)) throw err; });
      }
      if (!articles.length) throw new PrefillError('no source could be read');
      const { result, usage: u } = await extract(articles, config);
      usage.input += u?.input_tokens || 0;
      usage.output += u?.output_tokens || 0;
      row.inc = result.relevant ? bestMatch(entry, result.incidents) : undefined;
      if (!row.inc) { row.missed = plain(result.reason) || 'no incident found'; continue; }
      row.same = compare(entry, row.inc);
      if (entry.lat !== undefined) {
        const point = await locate(row.inc.cross_streets, CITIES.ottawa.bounds).catch((err) => { log(err.message); return null; });
        row.metres = point && metresApart(point, entry);
      }
      Object.assign(row, formAnswers(row.inc, { today, trackingSince: CITIES.ottawa.trackingSince, articleText: articles.map((a) => a.text).join(' ') }));
    } catch (err) {
      if (!(err instanceof PrefillError)) throw err;
      row.error = plain(err.message);
    }
    log(`${entry.id}: ${row.error || row.missed || FIELDS.filter((f) => !row.same[f]).join(', ') || 'all fields agree'}`);
  }
  return { rows, usage };
}

export function reportMarkdown({ rows, usage }, config) {
  const read = rows.filter((r) => r.same);
  const placed = read.filter((r) => typeof r.metres === 'number');
  const cell = (v) => String(v ?? 'blank').replace(/\|/g, '/');
  const lines = [
    `## Pre-fill check: ${config.model}, ${config.effort} effort`, '',
    `${rows.length} incidents tried, ${read.length} compared, ${rows.filter((r) => r.missed).length} wrongly turned away, ${rows.filter((r) => r.error).length} unreadable. ${usage.input} tokens in, ${usage.output} out.`, '',
    '| Field | Agrees |', '|---|---|',
    ...FIELDS.map((f) => `| ${f} | ${read.filter((r) => r.same[f]).length} of ${read.length} |`),
    `| every field | ${read.filter((r) => FIELDS.every((f) => r.same[f])).length} of ${read.length} |`,
    '', `Coordinates found for ${placed.length} of ${read.filter((r) => r.metres !== undefined).length}; ${placed.filter((r) => r.metres <= 300).length} within 300 m of ours.`,
    ...placed.filter((r) => r.metres > 300).map((r) => `- ${r.entry.id}: ${r.metres} m apart (${plain(r.inc.location)})`),
    '', '### Differences', '', '| Incident | Field | We logged | Claude said |', '|---|---|---|---|',
  ];
  const ours = (e) => ({ ...e, count: e.count ?? 1 });
  const theirs = (i) => ({ ...i, count: i.people_struck, killed: i.people_killed, location: plain(i.location) });
  for (const r of read) {
    for (const f of FIELDS) if (!r.same[f]) lines.push(`| ${r.entry.id} | ${f} | ${cell(ours(r.entry)[f])} | ${cell(plain(theirs(r.inc)[f] ?? 'blank'))} |`);
  }
  for (const r of rows) if (r.missed || r.error) lines.push(`| ${r.entry.id} | | | ${r.missed ? `turned away: ${cell(r.missed)}` : `error: ${cell(r.error)}`} |`);
  lines.push('', '### Notes', '');
  for (const r of read) {
    lines.push(`- **${r.entry.id}**`, `  - Ours: ${r.entry.notes || 'blank'}`, `  - Claude: ${r.answers.Notes || 'blank'}`);
    for (const w of r.warnings) lines.push(`  - Flagged: ${w}`);
  }
  return `${lines.join('\n')}\n`;
}

/** The first two street names in a location, as written there. */
export function streetsIn(location) {
  const re = /((?:[A-Z][\p{L}'’.-]*\s+){1,3}(?:Road|Rd|Street|St|Avenue|Ave|Drive|Dr|Boulevard|Blvd|Crescent|Cres|Lane|Court|Place)(?![\p{L}]))/gu;
  return [...String(location || '').matchAll(re)].map((m) => m[1]).slice(0, 2);
}

const metresApart = (p, q) => Math.round(Math.hypot(p.lat - q.lat, (p.lng - q.lng) * 0.7) * 111_200);

export async function checkCoordinates(entries, { locate = findIntersection, pause = 2000 } = {}) {
  const lines = ['## Coordinate lookup check', '', '| Incident | Location | Result |', '|---|---|---|'];
  for (const e of entries) {
    const result = await locate(streetsIn(e.location), CITIES.ottawa.bounds)
      .then((p) => (p ? `${metresApart(p, e)} m from ours` : 'left blank'), (err) => plain(err.message));
    lines.push(`| ${e.id} | ${e.location} | ${result} |`);
    await new Promise((done) => { setTimeout(done, pause); }); // go easy on a free public server
  }
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const env = process.env;
  const defaults = JSON.parse(readFileSync(join(root, 'config', 'prefill.json'), 'utf8'));
  const config = { ...defaults, model: env.MODEL || defaults.model, effort: env.EFFORT || defaults.effort, federation: federationFromEnv(env) };
  const data = JSON.parse(readFileSync(join(root, 'data', 'ottawa.json'), 'utf8'));
  const newest = sortNewestFirst(publishedIncidents(data));
  const limit = Number(env.LIMIT) || 30;
  let md;
  if (env.COORDINATES_ONLY === 'true') {
    md = await checkCoordinates(newest.filter((e) => e.lat !== undefined && streetsIn(e.location).length === 2).slice(0, limit));
  } else {
    if (!isSetUp(config)) throw new Error('The ANTHROPIC_ repository secrets for the Claude sign-in are missing.');
    config.client = claudeClient(config); // one sign-in for the whole run, renewed as needed
    md = reportMarkdown(await check(newest.slice(0, limit), { config, today: todayInTimeZone() }), config);
  }
  console.log(md);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md);
}
