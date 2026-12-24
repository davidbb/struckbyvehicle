import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseFeed, extractLinks, normalizeUrl, compileKeywords, matchStory, titleTokens, similarity, streetNames,
  redactHeadline, splitAggregatorTitle, findGroup, issueBody, scan, emptyState, pruneState,
  isPoliceUrl, inFeedScope, isCopyOf,
} from '../scripts/scan-feeds.js';
import { parseIssueForm, formKind, readForm } from '../scripts/issue-entry.js';

const config = JSON.parse(readFileSync(new URL('../config/scanner.json', import.meta.url), 'utf8'));
const kw = compileKeywords(config.keywords);
const NOW = Date.parse('2026-12-11T18:00:00Z');

// Fake feeds in the shapes the real ones use. Stories and places are made up.
const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Example</title>${items.map((i) => `
  <item><title><![CDATA[${i.title}]]></title><link>${i.link}</link><pubDate>${i.date || 'Thu, 10 Dec 2026 13:05:47 -0400'}</pubDate>
  <description><![CDATA[<p>${i.summary || ''}</p>]]></description>${i.source ? `<source url="https://outlet.example">${i.source}</source>` : ''}</item>`).join('')}
</channel></rss>`;

test('config: every feed has an id, a name and a URL, and ids are unique', () => {
  const ids = config.feeds.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const f of config.feeds) {
    assert.ok(f.id && f.name && /^https:\/\//.test(f.url), f.id);
    assert.ok(['rss', 'links'].includes(f.type), f.id);
    if (f.type === 'links') assert.ok(f.linkPattern, f.id);
  }
});

test('parseFeed reads RSS items, CDATA, entities and dates', () => {
  const items = parseFeed(rss([
    { title: 'Driver strikes pedestrian on Example Road &amp; Sample St', link: 'https://news.example/a/', summary: 'A <b>driver</b> hit a man.' },
  ]));
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Driver strikes pedestrian on Example Road & Sample St');
  assert.equal(items[0].link, 'https://news.example/a/');
  assert.equal(items[0].published, '2026-12-10T17:05:47.000Z');
  assert.equal(items[0].summary, 'A driver hit a man.');
});

test('parseFeed reads Atom entries', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Cyclist hit by car</title>
    <link rel="alternate" href="https://news.example/b"/><updated>2026-12-10T10:00:00Z</updated><summary>x</summary></entry></feed>`;
  const [item] = parseFeed(xml);
  assert.equal(item.link, 'https://news.example/b');
  assert.equal(item.title, 'Cyclist hit by car');
});

test('extractLinks finds release links on a news page', () => {
  const html = `<ul><li><a href="/en/news/posts/fatal-collision-involving-pedestrian/">Fatal collision involving pedestrian</a></li>
    <li><a href="https://www.example.ca/en/news/posts/b/"><span>Arrest made</span></a></li><li><a href="/en/about/">About</a></li></ul>`;
  const links = extractLinks(html, 'https://www.example.ca/en/news/', '/en/news/posts/');
  assert.deepEqual(links, [
    { title: 'Fatal collision involving pedestrian', link: 'https://www.example.ca/en/news/posts/fatal-collision-involving-pedestrian/' },
    { title: 'Arrest made', link: 'https://www.example.ca/en/news/posts/b/' },
  ]);
});

test('normalizeUrl ignores www, query, fragment and trailing slash', () => {
  assert.equal(normalizeUrl('https://www.News.example/a/b/?utm=x#y'), 'news.example/a/b');
  assert.equal(normalizeUrl('http://news.example/a/b'), 'news.example/a/b');
});

test('matchStory needs a road-user word and a vehicle word', () => {
  assert.ok(matchStory('Pedestrian struck by vehicle on Example Road', kw));
  assert.ok(matchStory('Driver hits woman in Orléans', kw));
  assert.ok(matchStory('E-scooter rider injured in crash with SUV', kw));
  assert.ok(matchStory('Police seek witnesses to serious collision involving pedestrian', kw));
  assert.ok(matchStory('Un piéton happé par une voiture à Vanier', kw));
  assert.ok(matchStory('Cyclists hit by cars', kw), 'plurals');
  assert.equal(matchStory('Two-vehicle collision closes Highway 417', kw), null, 'collision alone');
  assert.equal(matchStory('Pedestrian bridge opens downtown', kw), null);
  assert.equal(matchStory('Business card scam targets vendors', kw), null, 'no match inside other words');
});

test('headline tokens and similarity find syndicated copies', () => {
  const a = titleTokens('Pedestrian seriously injured after being struck by vehicle in Stittsville');
  const b = titleTokens("Pedestrian seriously injured after being struck by a vehicle in Stittsville: paramedics");
  const c = titleTokens('Cyclist struck by vehicle on Walkley Road');
  assert.ok(similarity(a, b) >= 0.6);
  assert.ok(similarity(a, c) < 0.6);
});

test('streetNames normalizes street names and highways', () => {
  assert.deepEqual(streetNames('Pedestrian Struck On Merivale Road near Meadowlands Drive').sort(), ['meadowlands dr', 'merivale rd']);
  assert.deepEqual(streetNames('Crash on Hwy 417 and Highway 417'), ['hwy 417']);
  assert.deepEqual(streetNames('a driver hit a cyclist on Bank St.'), ['bank st']);
});

test('redactHeadline drops ages', () => {
  assert.equal(redactHeadline('Woman, 74, killed after driver strikes her'), 'Woman, killed after driver strikes her');
  assert.equal(redactHeadline('Driver strikes man, 30'), 'Driver strikes man');
  assert.equal(redactHeadline('Highway 417 crash'), 'Highway 417 crash');
});

test('splitAggregatorTitle removes the outlet suffix', () => {
  assert.equal(splitAggregatorTitle('Cyclist struck on Bank Street - CTV News', 'CTV News'), 'Cyclist struck on Bank Street');
});

test('findGroup: same story, same place, or neither', () => {
  const story = (headline, streets, published = '2026-12-10T12:00:00Z') => ({ tokens: titleTokens(headline), streets, published });
  const recent = [{ issue: 5, ...story('Pedestrian struck by vehicle on Merivale Road', ['merivale rd']) }];
  assert.equal(findGroup(story('Pedestrian struck by a vehicle on Merivale Road', ['merivale rd']), recent, NOW).reason, 'same-story');
  assert.equal(findGroup(story('Woman seriously hurt when driver hits her', ['merivale rd']), recent, NOW).reason, 'same-place');
  assert.equal(findGroup(story('Woman seriously hurt when driver hits her', ['bank st']), recent, NOW), null);
  assert.equal(findGroup(story('Pedestrian struck by vehicle on Merivale Road', ['merivale rd'], '2026-12-01T00:00:00Z'), recent, NOW), null, 'too far apart');
});

test('issueBody is a Report an incident form the approval flow can read', () => {
  const body = issueBody({
    url: 'https://news.example/a', headline: 'Pedestrian struck', outlet: 'Example News', published: '2026-12-10T12:00:00Z',
    match: { roadUser: ['pedestrian'], vehicle: ['vehicle'] }, feedName: 'Example', feedType: 'rss', aggregator: false,
  });
  const fields = parseIssueForm(body);
  assert.equal(formKind(fields), 'report');
  const form = readForm(fields, 'report');
  assert.deepEqual(form.errors, []);
  assert.equal(form.sources.length, 1);
  assert.equal(form.sources[0].url, 'https://news.example/a');
  assert.ok(!form.sources[0].archive, 'Archive URL is left for approval to fill');
  assert.equal(form.status, null);
  assert.ok(!('date' in form.set));
  assert.ok(body.includes('What goes in each field'), 'has the field guide');
  assert.ok(!('What goes in each field' in fields), 'the guide is not read as a field');
});

test('issueBody uses exactly the Report an incident form\'s field labels', () => {
  const template = readFileSync(new URL('../.github/ISSUE_TEMPLATE/report-incident.yml', import.meta.url), 'utf8');
  const labels = [...template.matchAll(/^\s+label: (.+)$/gm)].map((m) => m[1].trim());
  const body = issueBody({
    url: 'https://news.example/a', headline: 'Pedestrian struck', outlet: 'Example News', published: null,
    match: { roadUser: ['pedestrian'], vehicle: ['vehicle'] }, feedName: 'Example', feedType: 'rss', aggregator: false,
  });
  assert.deepEqual(Object.keys(parseIssueForm(body)), labels);
});

test('readForm rejects Google News links as sources', () => {
  const fields = parseIssueForm('### Source URL\n\nhttps://news.google.com/rss/articles/CBMiabc\n\n### Date\n\n2026-12-10');
  assert.match(readForm(fields, 'report').errors.join(), /Google News link/);
});

function fakeApi() {
  const calls = [];
  let n = 100;
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'POST' && path === '/issues') return { number: ++n, html_url: `https://github.com/x/y/issues/${n}` };
    return {};
  };
  return { api, calls };
}

function feedsFrom(pages) {
  return async (url) => {
    if (!(url in pages)) throw new Error('HTTP 404');
    return pages[url];
  };
}

const testConfig = (feeds) => ({ ...config, feeds });
const CTV = { id: 'a', name: 'Outlet A', type: 'rss', url: 'https://a.example/rss' };
const SUN = { id: 'b', name: 'Outlet B', type: 'rss', url: 'https://b.example/rss' };
const GOOGLE = { id: 'g', name: 'Google News search', type: 'rss', url: 'https://g.example/rss', aggregator: true };
const POLICE = { id: 'p', name: 'Police', type: 'links', url: 'https://police.example/en/news/', linkPattern: '/en/news/posts/', police: true };

test('scan opens one issue per story and comments copies onto it', async () => {
  const { api, calls } = fakeApi();
  const state = emptyState();
  const get = feedsFrom({
    [CTV.url]: rss([
      { title: 'Pedestrian struck by vehicle on Example Road', link: 'https://a.example/1/' },
      { title: 'Farm stand opens in Example Village', link: 'https://a.example/2/' },
      { title: 'Cyclist hit by car on Sample Avenue', link: 'https://a.example/3/' },
    ]),
    [SUN.url]: rss([
      { title: 'Pedestrian struck by a vehicle on Example Road', link: 'https://b.example/1/' },
      { title: 'Woman hurt when driver hits her on Sample Avenue', link: 'https://b.example/2/' },
    ]),
    [GOOGLE.url]: rss([
      { title: 'Pedestrian struck by vehicle on Example Road - Outlet', link: 'https://news.google.com/rss/articles/x', source: 'Outlet' },
      { title: 'Pedestrian struck by vehicle on Example Road - Outlet C', link: 'https://news.google.com/rss/articles/y', source: 'Outlet C' },
    ]),
  });
  const report = await scan({ config: testConfig([CTV, SUN, GOOGLE]), state, api, repo: 'x/y', get, now: NOW, log: () => {} });

  assert.equal(report.opened.length, 2);
  const issues = calls.filter((c) => c.method === 'POST' && c.path === '/issues');
  assert.deepEqual(issues.map((c) => c.body.title), ['Candidate: Pedestrian struck by vehicle on Example Road', 'Candidate: Cyclist hit by car on Sample Avenue']);
  assert.deepEqual(issues[0].body.labels, ['incident', 'candidate']);
  assert.doesNotMatch(issues[0].body.body, /web\.archive\.org/, 'the scanner never archives');

  const comments = calls.filter((c) => c.path.endsWith('/comments'));
  assert.equal(comments.length, 3); // Outlet B copy, Outlet B same street, Outlet C via Google
  assert.match(comments.find((c) => c.path === '/issues/102/comments').body.body, /Possibly the same incident[\s\S]*report it separately/);
  assert.equal(report.grouped.filter((g) => g.quiet).length, 1, 'the Google copy of Outlet A adds nothing');

  // A second run with the same feeds does nothing.
  const again = await scan({ config: testConfig([CTV, SUN, GOOGLE]), state, api, repo: 'x/y', get, now: NOW + 3600_000, log: () => {} });
  assert.equal(again.opened.length + again.grouped.length, 0);
});

test('scan skips stories already in the data, old stories, and caps issues per run', async () => {
  const { api } = fakeApi();
  const items = [
    { title: 'Pedestrian struck by vehicle on First Street', link: 'https://a.example/known/' },
    { title: 'Pedestrian struck by vehicle on Second Street', link: 'https://a.example/old/', date: 'Mon, 01 Dec 2026 10:00:00 -0500' },
    ...['Third', 'Fourth', 'Fifth'].map((n, i) => ({ title: `Driver hits cyclist on ${n} Avenue`, link: `https://a.example/${i}/` })),
  ];
  const state = emptyState();
  const report = await scan({
    config: { ...testConfig([CTV]), maxIssuesPerRun: 2 }, state, api, repo: 'x/y', get: feedsFrom({ [CTV.url]: rss(items) }),
    knownUrls: new Set(['https://www.a.example/known']), now: NOW, log: () => {},
  });
  assert.equal(report.skipped.length, 1);
  assert.equal(report.opened.length, 2);
  assert.equal(report.deferred.length, 1);
  assert.ok(!state.seen[normalizeUrl(report.deferred[0].url)], 'deferred stories are tried again next run');
});

const CP24 = config.feeds.find((f) => f.id === 'cp24');
const CP24_LINK = 'https://www.cp24.com/news/canada/2026/12/10';

test('CP24: only Ottawa stories in its Canada section are in scope', () => {
  const scope = (title, link, summary = '') => inFeedScope({ title, link, summary }, CP24);
  assert.ok(scope('Pedestrian struck in Ottawa', `${CP24_LINK}/a/`));
  assert.ok(scope('Vehicle strikes bakery', `${CP24_LINK}/a/`, 'A driver hit three people in Stittsville.'));
  assert.ok(!scope('Pedestrian struck in Hamilton', `${CP24_LINK}/a/`));
  assert.ok(!scope('Pedestrian struck on Ottawa Street', 'https://www.cp24.com/local/hamilton/2026/12/10/a/'));
  assert.ok(inFeedScope({ title: 'Anything', link: 'https://a.example/1', summary: '' }, CTV), 'other feeds are not limited');
});

test('isCopyOf compares the last part of the link on the given host', () => {
  const keys = ['ctvnews.ca/ottawa/article/driver-hits-cyclist'];
  assert.ok(isCopyOf(`${CP24_LINK}/driver-hits-cyclist/`, 'ctvnews.ca', keys));
  assert.ok(!isCopyOf(`${CP24_LINK}/hits-cyclist/`, 'ctvnews.ca', keys));
  assert.ok(!isCopyOf(`${CP24_LINK}/driver-hits-cyclist/`, 'other.example', keys));
});

test('CP24 copies of CTV stories are skipped quietly; one CTV missed opens an issue', async () => {
  const { api, calls } = fakeApi();
  const ctv = config.feeds.find((f) => f.id === 'ctv-ottawa');
  const get = feedsFrom({
    // CP24's copy has the earlier time, but the CTV original still comes first.
    [CP24.url]: rss([
      { title: 'Ottawa pedestrian struck by vehicle on First Road', link: `${CP24_LINK}/first/`, date: 'Thu, 10 Dec 2026 08:00:00 -0400' },
      { title: 'Ottawa cyclist hit by car on Logged Avenue', link: `${CP24_LINK}/logged/` },
      { title: 'Ottawa senior struck by truck on Missed Drive', link: `${CP24_LINK}/missed/` },
    ]),
    [ctv.url]: rss([{ title: 'Pedestrian struck by vehicle on First Road', link: 'https://www.ctvnews.ca/ottawa/article/first/' }]),
  });
  const report = await scan({
    config: testConfig([CP24, ctv]), state: emptyState(), api, repo: 'x/y', get, now: NOW, log: () => {},
    knownUrls: new Set(['https://www.ctvnews.ca/ottawa/article/logged/']),
  });
  assert.deepEqual(report.opened.map((c) => c.outlet), ['CTV News Ottawa', 'CP24']);
  assert.match(report.opened[1].url, /missed/);
  assert.equal(report.skipped.length, 2);
  assert.ok(!calls.some((c) => c.path.endsWith('/comments')));
});

test('scan reads police release pages once and opens matching ones without archiving', async () => {
  const { api, calls } = fakeApi();
  const state = emptyState();
  const get = feedsFrom({
    [POLICE.url]: '<a href="/en/news/posts/serious-collision/">Police seek witnesses to serious collision</a><a href="/en/news/posts/arrest/">Arrest made</a>',
    'https://police.example/en/news/posts/serious-collision/': '<p>A driver struck a pedestrian on Example Road.</p>',
    'https://police.example/en/news/posts/arrest/': '<p>Police arrested a suspect.</p>',
  });
  const report = await scan({ config: testConfig([POLICE]), state, api, repo: 'x/y', get, now: NOW, log: () => {} });
  assert.equal(report.opened.length, 1);
  assert.doesNotMatch(calls.find((c) => c.path === '/issues').body.body, /web\.archive\.org/);
  assert.deepEqual(calls.find((c) => c.path === '/issues').body.labels, ['incident', 'candidate', 'police report']);
  assert.equal(Object.keys(state.checked).length, 2);
});

test('scan with dryRun writes nothing', async () => {
  const { api, calls } = fakeApi();
  const state = emptyState();
  const get = feedsFrom({ [CTV.url]: rss([{ title: 'Pedestrian struck by vehicle', link: 'https://a.example/1/' }]) });
  const report = await scan({ config: testConfig([CTV]), state, api, repo: 'x/y', get, now: NOW, dryRun: true, log: () => {} });
  assert.equal(report.opened.length, 1);
  assert.equal(calls.length, 0);
  assert.deepEqual(state.seen, {});
});

test('a feed that keeps failing gets one issue, closed when it recovers', async () => {
  const { api, calls } = fakeApi();
  const state = emptyState();
  const cfg = { ...testConfig([CTV]), brokenFeedRuns: 2 };
  for (let i = 0; i < 3; i++) await scan({ config: cfg, state, api, repo: 'x/y', get: feedsFrom({}), now: NOW, log: () => {} });
  const opened = calls.filter((c) => c.path === '/issues');
  assert.equal(opened.length, 1);
  assert.match(opened[0].body.title, /Outlet A feed isn't working/);
  await scan({ config: cfg, state, api, repo: 'x/y', get: feedsFrom({ [CTV.url]: rss([]) .replace('</channel>', '<item><title>x</title><link>https://a.example/z</link></item></channel>') }), now: NOW, log: () => {} });
  assert.ok(calls.some((c) => c.method === 'PATCH' && c.body.state === 'closed'));
  assert.equal(state.feeds.a.issue, undefined);
});

test('isPoliceUrl matches only the Ottawa Police site', () => {
  assert.ok(isPoliceUrl('https://www.ottawapolice.ca/en/news/posts/x/'));
  assert.ok(isPoliceUrl('https://ottawapolice.ca/en/news/'));
  assert.ok(!isPoliceUrl('https://notottawapolice.ca/x'));
  assert.ok(!isPoliceUrl('https://ottawacitizen.com/news/ottawapolice.ca'));
  assert.ok(!isPoliceUrl('not a url'));
});

test('config: Google News searches are off, except ones limited to one outlet\'s own site', () => {
  const on = config.feeds.filter((f) => /news\.google\.com/.test(f.url) && f.enabled !== false);
  assert.deepEqual(on.map((f) => f.id), ['ottawa-citizen', 'cbc-ottawa']);
  for (const f of on) assert.match(f.url, /\?q=site:[a-z.]+\+/, f.id);
});

test('pruneState forgets old URLs and old candidates', () => {
  const state = { ...emptyState(), seen: { old: '2026-01-01', fresh: '2026-12-10' }, recent: [{ published: '2026-11-01T00:00:00Z' }, { published: '2026-12-10T00:00:00Z' }] };
  pruneState(state, NOW);
  assert.deepEqual(Object.keys(state.seen), ['fresh']);
  assert.equal(state.recent.length, 1);
});

test('findGroup keeps look-alike headlines on different streets apart', () => {
  const recent = [{ issue: 5, tokens: titleTokens('Pedestrian struck by vehicle on Merivale Road'), streets: ['merivale rd'], published: '2026-12-10T12:00:00Z' }];
  const other = { tokens: titleTokens('Pedestrian struck by vehicle on Walkley Road'), streets: ['walkley rd'], published: '2026-12-10T15:00:00Z' };
  assert.equal(findGroup(other, recent, NOW), null);
});

test('matchStory catches headlines that leave the vehicle out', () => {
  assert.ok(matchStory('Pedestrian struck and killed in Barrhaven', kw));
  assert.ok(matchStory('Crossing guard hit in Kanata', kw));
  assert.ok(matchStory('Woman trapped under OC Transpo bus', kw));
  assert.equal(matchStory('Man hit with bat in ByWard Market', kw), null);
});

test('a feed falls back to its other URLs', async () => {
  const { api } = fakeApi();
  const feed = { ...CTV, fallbackUrls: ['https://a.example/feed2'] };
  const get = feedsFrom({ [CTV.url]: '<html>Just a moment...</html>', 'https://a.example/feed2': rss([{ title: 'Driver hits cyclist', link: 'https://a.example/9/' }]) });
  const report = await scan({ config: testConfig([feed]), state: emptyState(), api, repo: 'x/y', get, now: NOW, log: () => {} });
  assert.equal(report.feeds[0].ok, true);
  assert.equal(report.feeds[0].fallback, true);
  assert.equal(report.opened.length, 1);
});

test('Google News copies from outlets read directly are skipped, but not when that feed failed', async () => {
  const google = rss([
    { title: 'Pedestrian hit by car in Lethbridge - Outlet A', link: 'https://news.google.com/rss/articles/l', source: 'Outlet A' },
    { title: 'Cyclist struck by truck in Kanata - Outlet C', link: 'https://news.google.com/rss/articles/k', source: 'Outlet C' },
  ]);
  const feed = { ...CTV, googleNames: ['Outlet A'] };
  const run = async (pages) => scan({
    config: testConfig([GOOGLE, feed]), state: emptyState(), api: fakeApi().api, repo: 'x/y', get: feedsFrom(pages), now: NOW, dryRun: true, log: () => {},
  });
  const ok = await run({ [CTV.url]: rss([]).replace('</channel>', '<item><title>x</title><link>https://a.example/z</link></item></channel>'), [GOOGLE.url]: google });
  assert.deepEqual(ok.opened.map((c) => c.outlet), ['Outlet C']);
  const failed = await run({ [GOOGLE.url]: google });
  assert.deepEqual(failed.opened.map((c) => c.outlet).sort(), ['Outlet A', 'Outlet C']);
});
