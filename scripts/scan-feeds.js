#!/usr/bin/env node
// Reads the news and police feeds in config/scanner.json and opens one
// "Report an incident" issue per candidate story, pre-filled with its link, for
// David to confirm or close. Nothing here edits data/: approval stays with the
// `approved` label flow in scripts/approve-issue.js. Nothing here archives
// either: Archive URL is left blank and approval saves the snapshot, so stories
// that turn out to be irrelevant are never sent to the Wayback Machine.
//
// A story is a candidate when its headline or summary pairs a road-user word
// (pedestrian, cyclist...) or a strike word (struck, hit...) with a vehicle word
// (car, driver, bus...), or a road-user word with a strike word.
// Copies of the same story from other outlets, and stories that name the same
// street within two days, are added as comments on the first issue instead of
// opening new ones.
//
// State (URLs already handled, recent candidates, feed health) is a JSON file on
// the `scanner-state` branch, so scans don't add commits to main or rebuild the
// site. Run by .github/workflows/scan-feeds.yml.
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, optionally GITHUB_API_URL, DRY_RUN=1
// (print candidates; no issues, no state change), GITHUB_STEP_SUMMARY.

import { readFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApi } from './approve-issue.js';
import { manualArchiveSite } from './issue-entry.js';
import { todayInTimeZone } from '../assets/incidents.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_BRANCH = 'scanner-state';
export const STATE_PATH = 'scanner/state.json';
export const CANDIDATE_LABEL = 'candidate';
export const FEED_PROBLEM_LABEL = 'scanner-problem';
// Red label on issues that link to a police release, so they stand out in the list.
// .github/workflows/label-police.yml adds it to issues people open.
export const POLICE_LABEL = 'police report';
const DAY = 86_400_000;
const SEEN_DAYS = 180; // longer than any feed keeps an item
const GROUP_DAYS = 3; // how far back a new story is compared with earlier candidates
const SAME_PLACE_DAYS = 2;
const USER_AGENT = 'Mozilla/5.0 (compatible; struckbyvehicle-scanner/1.0; +https://struckbyvehicle.ca)';

// ---------------------------------------------------------------------------
// Parsing

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç' };

export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const unCdata = (s) => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

/** Plain text from HTML: no scripts, styles or tags, entities decoded, spaces collapsed. */
export function stripTags(html) {
  return decodeEntities(unCdata(html)
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block, names) {
  for (const name of names) {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
    if (m) return m[1];
  }
  return '';
}

/** Items of an RSS 2.0 or Atom feed: { title, link, published (ISO or null), summary, source }. */
export function parseFeed(xml) {
  const text = String(xml);
  const blocks = text.match(/<item[\s>][\s\S]*?<\/item>/gi) || text.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map((block) => {
    let link = stripTags(tag(block, ['link']));
    if (!link) {
      const alt = block.match(/<link\b[^>]*rel=["']alternate["'][^>]*>/i) || block.match(/<link\b[^>]*>/i);
      link = decodeEntities(alt?.[0].match(/href=["']([^"']+)["']/i)?.[1] || '');
    }
    if (!link) link = stripTags(tag(block, ['guid', 'id']));
    const date = stripTags(tag(block, ['pubDate', 'published', 'updated', 'dc:date']));
    const parsed = date ? new Date(date) : null;
    return {
      title: stripTags(tag(block, ['title'])),
      link: link.trim(),
      published: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
      summary: stripTags(tag(block, ['description', 'summary', 'content:encoded', 'content'])),
      source: stripTags(tag(block, ['source'])) || null,
    };
  }).filter((i) => /^https?:\/\//.test(i.link) && i.title);
}

/** Links on an HTML page whose URL contains `pattern`: { title, link }, first occurrence of each. */
export function extractLinks(html, baseUrl, pattern) {
  const out = new Map();
  for (const m of String(html).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url;
    try { url = new URL(decodeEntities(m[1]), baseUrl).href; } catch { continue; }
    if (!url.includes(pattern)) continue;
    const title = stripTags(m[2]);
    const key = normalizeUrl(url);
    if (!out.has(key) || (!out.get(key).title && title)) out.set(key, { title, link: url });
  }
  return [...out.values()].filter((l) => l.title);
}

/** Lowercase host without www, no query, fragment or trailing slash. Used for "seen" checks. */
export function normalizeUrl(u) {
  try {
    const url = new URL(u);
    return `${url.hostname.replace(/^www\./, '').toLowerCase()}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return String(u);
  }
}

// ---------------------------------------------------------------------------
// Matching

function phraseRegex(phrase) {
  const body = phrase.trim().split(/[\s-]+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\-]+');
  // Letters on either side mean another word ("card", "business"), so don't match.
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu');
}

export function compileKeywords({ roadUser, action = [], vehicle }) {
  const compile = (list) => list.map((p) => ({ word: p, re: phraseRegex(p) }));
  return { roadUser: compile(roadUser), action: compile(action), vehicle: compile(vehicle) };
}

/**
 * The words that matched, or null. A story matches when it has a road-user or
 * strike word together with a vehicle word ("cyclist" + "truck", "struck" +
 * "car"), or a road-user word together with a strike word ("pedestrian struck
 * and killed"), since headlines often leave the vehicle out.
 */
export function matchStory(text, kw) {
  const hits = (list) => list.filter((k) => k.re.test(text)).map((k) => k.word);
  const roadUser = hits(kw.roadUser);
  const action = hits(kw.action);
  const vehicle = hits(kw.vehicle);
  const ok = ((roadUser.length || action.length) && vehicle.length) || (roadUser.length && action.length);
  return ok ? { roadUser: [...roadUser, ...action], vehicle } : null;
}

const STOP = new Set(`a an the and or of in on at to for from by with after before near into over as is are was were be been
has have had says say said police ottawa ottawa's man woman person people new update updated one two three
le la les un une des de du d l et ou à au aux en dans sur pour par après avant près est sont a été`.split(/\s+/));

/** Distinct meaningful words of a headline, for comparing copies of the same story. */
export function titleTokens(title) {
  return [...new Set(String(title).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]s\b/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)))];
}

export function similarity(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}

const SUFFIX = {
  road: 'rd', rd: 'rd', street: 'st', st: 'st', avenue: 'ave', ave: 'ave', drive: 'dr', dr: 'dr', boulevard: 'blvd', blvd: 'blvd',
  parkway: 'pkwy', pkwy: 'pkwy', crescent: 'cres', cres: 'cres', way: 'way', lane: 'lane', place: 'pl', court: 'crt', crt: 'crt',
  terrace: 'terr', circle: 'circle', gate: 'gate', promenade: 'prom', trail: 'trail', line: 'line', sideroad: 'sideroad',
};
const NOT_A_STREET_NAME = new Set(['On', 'At', 'Near', 'In', 'Of', 'The', 'And', 'To', 'From', 'By', 'Off', 'Along', 'Crossing',
  'Pedestrian', 'Pedestrians', 'Cyclist', 'Struck', 'Hit', 'Killed', 'Injured', 'Dies', 'Died', 'Collision', 'Crash', 'Driver', 'Police']);

/** Street names in a text, normalized ("bank st", "hwy 417"), for spotting reports of the same incident. */
export function streetNames(text) {
  const out = new Set();
  const re = /\b((?:[A-Z][\p{L}'’.-]*\s+){1,3})(Road|Rd|Street|St|Avenue|Ave|Drive|Dr|Boulevard|Blvd|Parkway|Pkwy|Crescent|Cres|Way|Lane|Place|Court|Crt|Terrace|Circle|Gate|Promenade|Trail|Line|Sideroad)\b/gu;
  for (const m of String(text).matchAll(re)) {
    const words = m[1].trim().split(/\s+/);
    while (words.length && NOT_A_STREET_NAME.has(words[0])) words.shift();
    if (!words.length) continue;
    out.add(`${words.slice(-2).join(' ').toLowerCase()} ${SUFFIX[m[2].toLowerCase()]}`);
  }
  for (const m of String(text).matchAll(/\b(?:Highway|Hwy)\.?\s*(\d{2,3})\b/gi)) out.add(`hwy ${m[1]}`);
  return [...out];
}

/** Drops exact ages written as "Man, 74," from a headline; the site never records exact ages, even in issues. */
export function redactHeadline(title) {
  return String(title).replace(/,\s*\d{1,3}\s*,/g, ',').replace(/,\s*\d{1,3}\b(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
}

/** Google News titles end in " - Outlet". */
export function splitAggregatorTitle(title, source) {
  if (source && title.endsWith(` - ${source}`)) return title.slice(0, -(source.length + 3));
  const m = title.match(/^(.*\S)\s+-\s+([^-]{2,60})$/);
  return m && !source ? m[1] : title;
}

/**
 * Finds an earlier candidate this story belongs with: a copy of the same story
 * (similar headline, within GROUP_DAYS) or a report naming the same street
 * (within SAME_PLACE_DAYS). Returns { entry, reason } or null.
 */
export function findGroup(story, recent, now) {
  const time = (s) => (s.published || s.seenAt ? Date.parse(s.published || s.seenAt) : now) || now;
  let best = null;
  for (const entry of recent) {
    const gap = Math.abs(time(story) - time(entry)) / DAY;
    if (gap > GROUP_DAYS) continue;
    const sim = similarity(story.tokens, entry.tokens);
    const sharesStreet = story.streets.some((s) => entry.streets.includes(s));
    // Template headlines ("Pedestrian struck on X Road") look alike, so different streets mean different stories.
    const differentStreets = story.streets.length && entry.streets.length && !sharesStreet;
    if (sim >= 0.6 && !differentStreets && (!best || best.reason !== 'same-story' || sim > best.sim)) {
      best = { entry, reason: 'same-story', sim };
      continue;
    }
    if (!best && gap <= SAME_PLACE_DAYS && sharesStreet) {
      best = { entry, reason: 'same-place', sim };
    }
  }
  return best && { entry: best.entry, reason: best.reason };
}

// ---------------------------------------------------------------------------
// Issue text. Bodies use the "Report an incident" form's headings, so the
// approval workflow reads them exactly like a form filled in by hand.

export const FORM_FIELDS = ['Source URL', 'Archive URL', 'More sources', 'Date', 'Person struck was', 'Location', 'Road', 'Cross road', 'At the intersection', 'Coordinates',
  'Severity', 'People struck', 'People killed', 'People seriously injured', 'Time', 'Where they were', 'Age group',
  'Vehicle', 'Driver was', 'Left the road', 'What went wrong', 'After the crash', 'Driver charged', 'Charges', 'Notes', 'Source type'];

// Short help for editing the body by hand, which shows none of the form's
// descriptions. It sits above the first heading, so the approval parser skips it.
const FIELD_GUIDE = [
  '<details><summary>What goes in each field</summary>',
  '',
  '- **Source URL**: the main story, Ottawa Citizen if it has one. Never a news.google.com link.',
  '- **More sources**: other stories, one link per line.',
  '- **Date**: when it happened. `2026-12-09`, or `2026-12` if only the month is known.',
  '- **Person struck was**: pedestrian, cyclist, e-bike, micromobility (e-scooter, moped), mobility device (wheelchair, mobility scooter) or unknown. Inside a building is pedestrian.',
  '- **Location**: an intersection or landmark, never a house number.',
  '- **Road**: the road where it happened, full name. **Cross road**: the other road named. **At the intersection**: `yes` for "X and Y" or "on X at Y", `no` only when clearly not, blank for "near".',
  '- **Coordinates**: `45.383, -75.732`. 3 decimals, minus sign on the longitude.',
  '- **Severity**: killed; serious if the report says serious, critical or life-threatening; else injured (hospital alone isn\'t serious).',
  '- **People struck**: blank for one person, else a number.',
  '- **People killed**, **People seriously injured**: blank unless 2 or more were struck.',
  '- **Time**: `17:40` or `5:40 pm`, or morning, afternoon, evening, night.',
  '- **Where they were**: at a crossing, on the road, on the sidewalk, on a pathway, in a parking lot, in a driveway, in a park, inside a building.',
  '- **Age group**: child, teen, adult or senior, one person only.',
  '- **Vehicle**: car, SUV, pickup, van, truck, bus, school bus, train, motorcycle, other.',
  '- **Driver was**: turning left, unprotected left turn, turning right, turning, reversing. **Left the road**: `yes` if the vehicle ended up on a sidewalk or pathway, in a park or building.',
  '- **What went wrong**: any of speeding, ran a stop sign or red light, impaired, medical event, one per line.',
  '- **After the crash**: driver stayed, driver fled, or driver left, may not have known.',
  '- **Driver charged**: `yes`, or `no` if police said no charges as of the report. **Charges**: as police word them.',
  '- All of these are optional: leave blank what the source doesn\'t say.',
  '- **Notes**: optional, public. 1 or 2 sentences naming the driver: "A driver struck and killed..."',
  '',
  '</details>',
];

export function reportLink(repo, url) {
  return `https://github.com/${repo}/issues/new?template=report-incident.yml&source=${encodeURIComponent(url)}`;
}

function yahooSearchLink(headline) {
  return `https://ca.search.yahoo.com/search?p=${encodeURIComponent(`site:ca.news.yahoo.com "${headline}"`)}`;
}

export function issueBody(story, { manualSite = null } = {}) {
  const lines = [
    '**The feed scanner found this story.** Read the source. Close the issue if a driver didn\'t strike someone outside a vehicle in Ottawa, or if the incident is already logged. Otherwise edit the issue to fill in what the source says, then add the `approved` label.',
    '',
    `- Headline (the outlet's words): ${story.headline}`,
    `- Outlet: ${story.outlet}${story.aggregator ? ` (found through ${story.feedName})` : ''}`,
    `- Published: ${story.published ? story.published.slice(0, 10) : 'unknown'}. The incident may be earlier.`,
    `- Matched: ${[...story.match.roadUser, ...story.match.vehicle].join(', ')}`,
  ];
  if (story.aggregator) lines.push('- **This is a Google News link.** Open it and replace Source URL with the outlet\'s own link before approving.');
  if (story.aggregator && /^CBC\b/i.test(story.outlet)) {
    lines.push(`- cbc.ca can't be archived automatically, and Yahoo News Canada usually republishes CBC stories: [look for the Yahoo copy](${yahooSearchLink(story.headline)}).`);
  }
  if (manualSite) {
    lines.push(`- ${manualSite.domain} can't be archived automatically.`);
    if (manualSite.domain === 'cbc.ca') lines.push(`- Yahoo News Canada usually republishes CBC stories, and those archive fine: [look for the Yahoo copy](${yahooSearchLink(story.headline)}). If you find it, use it as Source URL and put the CBC link in More sources.`);
  }
  const values = {
    'Source URL': story.url,
    'Source type': 'Verified (news, police, paramedics, City)',
  };
  lines.push('', ...FIELD_GUIDE);
  lines.push('', ...FORM_FIELDS.flatMap((f) => [`### ${f}`, '', values[f] || '_No response_', '']));
  return lines.join('\n').trimEnd() + '\n';
}

export function groupComment(story, reason, repo) {
  const head = reason === 'same-story'
    ? `**Same story from another outlet:** ${story.outlet}`
    : `**Possibly the same incident** (names the same street): ${story.outlet}`;
  const lines = [
    head,
    '',
    `- Headline: ${story.headline}`,
    `- Published: ${story.published ? story.published.slice(0, 10) : 'unknown'}`,
    `- ${story.url}`,
    '',
  ];
  if (story.aggregator) lines.push('This is a Google News link; open it to get the outlet\'s own link.');
  lines.push('To keep it as a backup source, add its link to More sources.');
  if (reason === 'same-place') lines.push(`If it's a different incident, [report it separately](${reportLink(repo, story.url)}).`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Scan

export function emptyState() {
  return { version: 1, seen: {}, checked: {}, recent: [], feeds: {} };
}

/** Drops seen URLs and recent candidates too old to matter. */
export function pruneState(state, now) {
  const seenCutoff = new Date(now - SEEN_DAYS * DAY).toISOString().slice(0, 10);
  for (const map of [state.seen, state.checked]) {
    for (const [url, day] of Object.entries(map)) if (day < seenCutoff) delete map[url];
  }
  state.recent = state.recent.filter((r) => now - (Date.parse(r.published || r.seenAt) || now) <= (GROUP_DAYS + 1) * DAY);
  return state;
}

export async function fetchText(url, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5' },
    signal: AbortSignal.timeout(45_000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Reads one feed into stories (not yet filtered). Pages of `links` feeds are opened only when not seen before. */
async function readFeed(feed, { get, state, today }) {
  const text = await get(feed.url);
  if (feed.type === 'links') {
    const links = extractLinks(text, feed.url, feed.linkPattern);
    if (!links.length) throw new Error(`no links containing ${feed.linkPattern}`);
    const stories = [];
    for (const l of links) {
      const key = normalizeUrl(l.link);
      if (state.checked[key] || state.seen[key]) continue;
      let page = '';
      try { page = stripTags(await get(l.link)).slice(0, 20_000); } catch { continue; } // try again next run
      state.checked[key] = today; // each page is read once
      stories.push({ title: l.title, link: l.link, published: null, summary: page, source: null });
    }
    return { count: links.length, stories };
  }
  const items = parseFeed(text);
  if (!items.length) {
    const start = stripTags(text).slice(0, 80);
    throw new Error(`no items (not an RSS or Atom feed? It starts: "${start}")`);
  }
  return { count: items.length, stories: items };
}

/** Tries the feed's url, then each of its fallbackUrls, until one reads. */
async function readFeedWithFallbacks(feed, opts) {
  let firstError;
  for (const url of [feed.url, ...(feed.fallbackUrls || [])]) {
    try {
      const result = await readFeed({ ...feed, url }, opts);
      return { ...result, url };
    } catch (err) {
      firstError ||= err;
    }
  }
  throw firstError;
}

/** True when `outlet` (a Google News source name) is one of the names in `names`. */
export function outletIn(outlet, names) {
  const o = String(outlet).toLowerCase();
  return names.some((n) => o === n.toLowerCase());
}

/**
 * One scan. Returns a report; mutates `state`. `api` is the GitHub REST helper
 * from approve-issue.js; with dryRun nothing is written anywhere.
 */
export async function scan({
  config, state, api, repo, knownUrls = new Set(), manualSites = [], dryRun = false,
  get = (u) => fetchText(u), now = Date.now(), log = console.log,
}) {
  const today = todayInTimeZone(new Date(now));
  const kw = compileKeywords(config.keywords);
  const report = { feeds: [], opened: [], grouped: [], skipped: [], deferred: [], problems: [] };
  const lookback = now - (config.lookbackDays ?? 4) * DAY;
  const known = new Set([...knownUrls].map(normalizeUrl));
  const candidates = [];
  // Outlet names (as Google News gives them) whose own feed was read this run.
  // Google News copies from those outlets are skipped: their Ottawa stories come
  // from the outlet's feed, and the rest are from other cities.
  const readDirectly = [];

  // Direct feeds first, so readDirectly is complete before the Google News searches.
  const feeds = [...config.feeds].sort((a, b) => Number(!!a.aggregator) - Number(!!b.aggregator));
  for (const feed of feeds) {
    if (feed.enabled === false) continue;
    const health = state.feeds[feed.id] ||= { failures: 0 };
    try {
      const { count, stories, url } = await readFeedWithFallbacks(feed, { get, state: dryRun ? structuredClone(state) : state, today });
      report.feeds.push({ id: feed.id, name: feed.name, ok: true, items: count, url, fallback: url !== feed.url });
      readDirectly.push(...(feed.googleNames || []));
      if (health.issue) report.problems.push({ feed, recovered: true, issue: health.issue });
      Object.assign(health, { failures: 0, lastOk: new Date(now).toISOString() });
      for (const s of stories) {
        if (s.published && Date.parse(s.published) < lookback) continue;
        const outlet = feed.aggregator ? (s.source || 'unknown outlet') : feed.name;
        if (feed.aggregator && outletIn(outlet, readDirectly)) continue;
        const headline = redactHeadline(feed.aggregator ? splitAggregatorTitle(s.title, s.source) : s.title);
        const match = matchStory(`${s.title}\n${s.summary}`, kw);
        if (!match) continue;
        candidates.push({
          url: s.link, key: normalizeUrl(s.link), headline, outlet, published: s.published, match,
          feedId: feed.id, feedName: feed.name, feedType: feed.type, aggregator: !!feed.aggregator,
          police: !!feed.police || isPoliceUrl(s.link),
          tokens: titleTokens(headline), streets: streetNames(`${s.title}\n${s.summary.slice(0, 3000)}`),
        });
      }
    } catch (err) {
      health.failures = (health.failures || 0) + 1;
      health.lastError = `${today}: ${err.message}`;
      report.feeds.push({ id: feed.id, name: feed.name, ok: false, error: err.message, failures: health.failures });
      if (health.failures === (config.brokenFeedRuns ?? 12) && !health.issue) report.problems.push({ feed, error: err.message, failures: health.failures });
    }
  }

  // Direct outlet links first, so a Google News copy groups under the outlet's own story.
  const when = (c) => (c.published ? Date.parse(c.published) : now);
  candidates.sort((a, b) => Number(a.aggregator) - Number(b.aggregator) || when(a) - when(b));
  const recent = dryRun ? structuredClone(state.recent) : state.recent;
  const seen = dryRun ? { ...state.seen } : state.seen;

  for (const c of candidates) {
    if (seen[c.key] || recent.some((r) => r.key === c.key)) continue;
    if (known.has(c.key)) {
      seen[c.key] = today;
      report.skipped.push({ ...c, why: 'already in the data' });
      continue;
    }
    const group = findGroup(c, recent, now);
    if (group && (group.reason === 'same-story' || group.entry.open !== false)) {
      const { entry } = group;
      // "CTV News" (Google's name) and "CTV News Ottawa" (ours) are the same outlet.
      const sameOutlet = (o) => o.toLowerCase().startsWith(c.outlet.toLowerCase()) || c.outlet.toLowerCase().startsWith(o.toLowerCase());
      const quiet = group.reason === 'same-story' && (entry.outlets || []).some(sameOutlet);
      if (!quiet && !dryRun) await api('POST', `/issues/${entry.issue}/comments`, { body: groupComment(c, group.reason, repo) });
      if (c.police && !dryRun) await api('POST', `/issues/${entry.issue}/labels`, { labels: [POLICE_LABEL] }).catch(() => {});
      if (!quiet) (entry.outlets ||= []).push(c.outlet);
      if (!quiet) for (const s of c.streets) if (!entry.streets.includes(s)) entry.streets.push(s);
      seen[c.key] = today;
      report.grouped.push({ ...c, issue: entry.issue, reason: group.reason, quiet });
      continue;
    }
    if (report.opened.length >= (config.maxIssuesPerRun ?? 10)) {
      report.deferred.push(c); // left unseen: the next run opens it
      continue;
    }
    const manualSite = manualArchiveSite(c.url, manualSites);
    const title = `Candidate: ${c.headline}`.slice(0, 250);
    let issue = { number: 0, html_url: '(dry run)' };
    if (!dryRun) {
      issue = await api('POST', '/issues', {
        title, body: issueBody(c, { manualSite }), labels: ['incident', CANDIDATE_LABEL, ...(c.police ? [POLICE_LABEL] : [])],
      });
    }
    seen[c.key] = today;
    recent.push({
      issue: issue.number, key: c.key, url: c.url, headline: c.headline, published: c.published, seenAt: new Date(now).toISOString(),
      tokens: c.tokens, streets: c.streets, outlets: [c.outlet],
    });
    report.opened.push({ ...c, issue: issue.number });
    log(`Opened #${issue.number}: ${c.headline} (${c.outlet})`);
  }

  // Feeds that keep failing get one issue; it's closed when the feed works again.
  for (const p of report.problems) {
    const health = state.feeds[p.feed.id];
    if (dryRun) continue;
    if (p.recovered) {
      await api('POST', `/issues/${p.issue}/comments`, { body: `${p.feed.name} works again. Closing.` }).catch(() => {});
      await api('PATCH', `/issues/${p.issue}`, { state: 'closed' }).catch(() => {});
      delete health.issue;
    } else {
      const issue = await api('POST', '/issues', {
        title: `Scanner: the ${p.feed.name} feed isn't working`,
        labels: [FEED_PROBLEM_LABEL],
        body: [
          `The feed scanner couldn't read **${p.feed.name}** on its last ${p.failures} runs.`,
          '',
          `- URL: ${p.feed.url}`,
          `- Last error: ${p.error}`,
          '',
          'The site may have moved its feed. Find the new address and update `config/scanner.json`, or set `"enabled": false` on this feed. This issue closes itself when the feed works again.',
        ].join('\n'),
      });
      health.issue = issue.number;
    }
  }

  if (!dryRun) pruneState(state, now);
  return report;
}

/** True for a link to the Ottawa Police site (news releases live there). */
export function isPoliceUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'ottawapolice.ca' || host.endsWith('.ottawapolice.ca');
  } catch {
    return false;
  }
}

/** Marks recent candidates whose issue was closed, so "same place" stories open new issues instead of hiding in a closed one. */
export async function refreshOpenFlags(state, api) {
  for (const r of state.recent) {
    if (!r.issue) continue;
    try {
      const issue = await api('GET', `/issues/${r.issue}`);
      r.open = issue.state === 'open';
    } catch { /* keep the old flag */ }
  }
}

export function summaryMarkdown(report, { dryRun = false } = {}) {
  const lines = [`## Feed scan${dryRun ? ' (dry run: no issues opened)' : ''}`, '', '| Feed | Status | Items |', '|---|---|---|'];
  for (const f of report.feeds) {
    const status = f.ok ? `OK${f.fallback ? ` (from fallback ${f.url})` : ''}` : `Failed (${f.failures} in a row): ${f.error}`;
    lines.push(`| ${f.name} | ${status} | ${f.ok ? f.items : ''} |`);
  }
  const list = (items, fmt) => items.map(fmt).join('\n');
  lines.push('', `**New candidates:** ${report.opened.length}`);
  if (report.opened.length) lines.push(list(report.opened, (c) => `- ${c.issue ? `#${c.issue} ` : ''}${c.headline} (${c.outlet}) ${c.url}`));
  if (report.grouped.length) lines.push('', `**Added to an earlier candidate:** ${report.grouped.length}`, list(report.grouped, (c) => `- #${c.issue} ${c.reason}${c.quiet ? ' (same outlet, no comment)' : ''}: ${c.headline} (${c.outlet})`));
  if (report.skipped.length) lines.push('', `**Already in the data:** ${report.skipped.length}`, list(report.skipped, (c) => `- ${c.headline} (${c.outlet})`));
  if (report.deferred.length) lines.push('', `**Left for the next run** (issue limit reached): ${report.deferred.length}`);
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// State on the scanner-state branch

export async function loadState(api) {
  try {
    const file = await api('GET', `/contents/${STATE_PATH}?ref=${STATE_BRANCH}`);
    return { state: { ...emptyState(), ...JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) }, sha: file.sha };
  } catch (err) {
    if (err.status === 404) return { state: emptyState(), sha: null };
    throw err;
  }
}

export async function saveState(api, state, sha) {
  const content = `${JSON.stringify(state, null, 1)}\n`;
  const message = `Scanner state ${new Date().toISOString().slice(0, 16)}Z`;
  if (sha) {
    await api('PUT', `/contents/${STATE_PATH}`, { message, content: Buffer.from(content).toString('base64'), sha, branch: STATE_BRANCH });
    return;
  }
  // First run: the branch may not exist yet. Start it as an orphan with just the state file.
  try {
    await api('PUT', `/contents/${STATE_PATH}`, { message, content: Buffer.from(content).toString('base64'), branch: STATE_BRANCH });
  } catch (err) {
    if (err.status !== 404 && err.status !== 422) throw err;
    const tree = await api('POST', '/git/trees', { tree: [{ path: STATE_PATH, mode: '100644', type: 'blob', content }] });
    const commit = await api('POST', '/git/commits', { message, tree: tree.sha, parents: [] });
    await api('POST', '/git/refs', { ref: `refs/heads/${STATE_BRANCH}`, sha: commit.sha });
  }
}

async function ensureLabels(api) {
  const want = [
    { name: CANDIDATE_LABEL, color: 'fbca04', description: 'Found by the feed scanner; not yet confirmed' },
    { name: FEED_PROBLEM_LABEL, color: 'd93f0b', description: 'A feed the scanner reads has stopped working' },
    { name: POLICE_LABEL, color: 'b60205', description: 'Links to an Ottawa Police release' },
  ];
  for (const l of want) await api('POST', '/labels', l).catch(() => {}); // 422 when it exists
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const dryRun = env.DRY_RUN === '1' || env.DRY_RUN === 'true';
  const repo = env.GITHUB_REPOSITORY;
  const api = makeApi({ token: env.GITHUB_TOKEN, repo, apiUrl: env.GITHUB_API_URL });
  const config = JSON.parse(readFileSync(join(root, 'config', 'scanner.json'), 'utf8'));
  const manualSites = JSON.parse(readFileSync(join(root, 'config', 'manual-archive.json'), 'utf8'));
  const knownUrls = new Set();
  for (const city of ['ottawa']) {
    for (const inc of JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8'))) {
      for (const s of inc.sources || []) knownUrls.add(s.url);
    }
  }
  try {
    const { state, sha } = await loadState(api);
    if (!dryRun) {
      await ensureLabels(api);
      await refreshOpenFlags(state, api);
    }
    let report;
    try {
      report = await scan({ config, state, api, repo, knownUrls, manualSites, dryRun });
    } finally {
      // Save even after a failure part-way, so issues already opened aren't opened again.
      if (!dryRun) await saveState(api, state, sha);
    }
    const md = summaryMarkdown(report, { dryRun });
    console.log(md);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md);
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  }
}
