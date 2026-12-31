import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { articleFromHtml, articlePrompt, extractIncidents, fetchArticle, claudeClient, PrefillError } from '../scripts/read-article.js';
import { findIntersection, intersectionQuery, streetVariants } from '../scripts/find-intersection.js';
import { run, plain, formAnswers, fillBlankFields, alreadyLogged, copiesArticle, reportBody } from '../scripts/prefill-issue.js';
import { addIncident, parseIssueForm, readForm } from '../scripts/issue-entry.js';
import { validateIncidents } from '../scripts/validate.js';
import { issueBody } from '../scripts/scan-feeds.js';

const TODAY = '2026-12-23';
const CONFIG = { model: 'test-model', effort: 'medium', maxSources: 4, maxExtraIssues: 8, federation: { rule: 'fdrl_x', organization: 'org', serviceAccount: 'svac_x' } };
const URL1 = 'https://news.example/story';
const LONG = 'Example sentence about an incident on a road. '.repeat(10);

const incident = (over = {}) => ({
  date: '2026-12-20', mode: 'pedestrian', location: 'Example St at Sample Ave', cross_streets: ['Example Street', 'Sample Avenue'],
  severity: 'injured', people_struck: 1, people_killed: 0, notes: 'A driver struck a person at about 6 pm.', uncertain: [],
  road: null, road_cross: null, at_intersection: null, time: null, place: null, age: null, people_serious: null, vehicle_type: null, vehicle_movement: null, left_road: null, factors: [], driver_after: null, charged: null, charges: null, ...over,
});

const candidate = (over = {}) => issueBody({
  headline: 'Pedestrian struck', outlet: 'Example News', published: '2026-12-21T01:00:00Z', match: { roadUser: ['pedestrian'], vehicle: [] }, url: URL1, ...over,
});

function fakeGitHub({ body = candidate(), title = 'Candidate: Pedestrian struck', comments = [] } = {}) {
  const calls = [];
  let created = 100;
  const issue = { number: 7, state: 'open', title, body };
  const api = async (method, path, payload) => {
    calls.push({ method, path, payload });
    if (method === 'GET' && path === '/issues/7') return { ...issue };
    if (method === 'GET' && path.startsWith('/issues/7/comments')) return comments;
    if (method === 'PATCH' && path === '/issues/7') return Object.assign(issue, payload);
    if (method === 'POST' && path === '/issues') return { number: ++created };
    return {};
  };
  return { api, calls, issue, comments: () => calls.filter((c) => c.method === 'POST' && c.path === '/issues/7/comments').map((c) => c.payload.body) };
}

const opts = (gh, incidents, over = {}) => ({
  api: gh.api, issueNumber: 7, labeler: 'owner', owner: 'owner', config: CONFIG, today: TODAY, log: () => {},
  readData: () => [], readArticle: async ({ url }) => ({ url, title: 'T', published: '2026-12-20', text: LONG }),
  extract: async () => ({ result: { relevant: incidents.length > 0, reason: incidents.length ? '' : 'It happened in Vancouver.', incidents }, usage: {} }),
  locate: async () => ({ lat: 45.421, lng: -75.697 }), ...over,
});

test('a candidate issue gets its blank fields filled in, ready for approval', async () => {
  const gh = fakeGitHub();
  const result = await run(opts(gh, [incident()]));
  assert.equal(result.ok, true);
  const form = readForm(parseIssueForm(gh.issue.body), 'report');
  assert.deepEqual(form.errors, []);
  assert.deepEqual(form.set, {
    date: '2026-12-20', mode: 'pedestrian', location: 'Example St at Sample Ave', lat: 45.421, lng: -75.697, severity: 'injured',
    notes: 'A driver struck a person at about 6 pm.',
  });
  assert.equal(form.sources[0].url, URL1);
  assert.match(gh.issue.body, /What goes in each field/); // the part above the form is kept
  assert.match(gh.comments()[0], /check on a map/);
  assert.ok(!gh.calls.some((c) => /approved/.test(JSON.stringify(c.payload?.labels || ''))));
});

test('a failed coordinate lookup is written in the field, and approval treats it as blank', async () => {
  const cases = [
    [{ locate: async () => { throw new Error('HTTP 504'); } }, incident(), /Lookup failed: the OpenStreetMap servers were busy/],
    [{ locate: async () => null }, incident(), /Lookup failed: OpenStreetMap has no single place/],
    [{ locate: () => assert.fail('nothing to look up') }, incident({ cross_streets: [] }), /Lookup failed: the location isn't given/],
  ];
  for (const [over, inc, message] of cases) {
    const gh = fakeGitHub();
    const result = await run(opts(gh, [inc], over));
    assert.ok(!result.filled.includes('Coordinates'));
    assert.match(gh.issue.body, message);
    assert.match(gh.comments()[0], message);
    assert.match(gh.comments()[0], /Still blank:\*\* Coordinates/);
    const form = readForm(parseIssueForm(gh.issue.body), 'report');
    assert.deepEqual(form.errors, []);
    assert.equal(form.set.lat, undefined);

    // The rest of the approval: a valid entry, without coordinates.
    form.sources[0].archive = `https://web.archive.org/web/20261221000000/${URL1}`;
    const { data, incident: entry } = addIncident([], form, { prefix: 'ott' });
    assert.deepEqual(validateIncidents(data, { city: 'ottawa', today: TODAY }), []);
    assert.ok(!('lat' in entry) && !JSON.stringify(entry).includes('Lookup failed'));

    // Coordinates typed beside the message are used, and another run replaces the message.
    const typed = gh.issue.body.replace(/(Lookup failed.*)/, '$1\n45.4, -75.7');
    assert.equal(readForm(parseIssueForm(typed), 'report').set.lat, 45.4);
    await run(opts(gh, [incident()]));
    assert.equal(parseIssueForm(gh.issue.body).Coordinates, '45.421, -75.697');
    assert.ok(!gh.issue.body.includes('Lookup failed'));
  }
});

test('typed answers are never replaced', () => {
  const body = reportBody({ 'Source URL': URL1, Date: '2026-12-19', Severity: 'None' }, 'Intro');
  const out = fillBlankFields(body, { Date: '2026-12-20', Severity: 'serious', Location: 'Bank St at $& Ave' });
  const fields = parseIssueForm(out.body);
  assert.equal(fields.Date, '2026-12-19');
  assert.equal(fields.Severity, 'serious');
  assert.equal(fields.Location, 'Bank St at $& Ave');
  assert.deepEqual(out.filled, ['Location', 'Severity']);
});

test('only the owner\'s label does anything', async () => {
  const gh = fakeGitHub();
  assert.equal((await run(opts(gh, [incident()], { labeler: 'someone' }))).ignored, true);
  assert.equal(gh.calls.length, 0);
});

test('an irrelevant story, missing setup and an unreadable page fill in nothing and drop the label', async () => {
  const cases = [
    [[], {}, /Vancouver/],
    [[incident()], { config: { ...CONFIG, federation: { rule: null } } }, /isn't set up/],
    [[incident()], { readArticle: async () => { throw new PrefillError('HTTP 403'); } }, /HTTP 403/],
  ];
  for (const [incidents, over, message] of cases) {
    const gh = fakeGitHub();
    assert.equal((await run(opts(gh, incidents, over))).ok, false);
    assert.match(gh.comments()[0], message);
    assert.ok(!gh.calls.some((c) => c.method === 'PATCH'));
    assert.ok(gh.calls.some((c) => c.method === 'DELETE' && c.path === '/issues/7/labels/llm'));
  }
});

test('a Google News link is sent back without reading anything', async () => {
  const gh = fakeGitHub({ body: candidate({ url: 'https://news.google.com/rss/articles/abc' }) });
  await run(opts(gh, [], { readArticle: () => assert.fail('should not fetch') }));
  assert.match(gh.comments()[0], /Google News link/);
});

test('further incidents in a story open their own issues, once', async () => {
  const two = [incident(), incident({ location: 'Other Rd at Third Dr', severity: 'serious' })];
  const gh = fakeGitHub();
  assert.equal((await run(opts(gh, two))).opened, 1);
  const extra = gh.calls.find((c) => c.method === 'POST' && c.path === '/issues').payload;
  const form = readForm(parseIssueForm(extra.body), 'report');
  assert.deepEqual(form.errors, []);
  assert.equal(form.set.location, 'Other Rd at Third Dr');
  assert.equal(form.sources[0].url, URL1);
  assert.deepEqual(extra.labels, ['incident']);

  const again = fakeGitHub({ comments: [{ user: { type: 'Bot' }, body: gh.comments()[0] }] });
  assert.equal((await run(opts(again, two))).opened, 0);

  // A typed location picks the matching incident and opens nothing.
  const typed = fakeGitHub({ body: reportBody({ 'Source URL': URL1, Location: 'Third Drive near Other Road' }, '') });
  assert.equal((await run(opts(typed, two))).opened, 0);
  assert.equal(parseIssueForm(typed.issue.body).Severity, 'serious');
});

test('incidents already in the data are recognised', async () => {
  const data = [{ id: 'ott-2026-12-20-a', date: '2026-12-20', location: 'Sample Avenue and Example Street', sources: [{ url: 'https://other.example/a' }] }];
  const q = (over) => alreadyLogged(data, { date: '2026-12-20', location: 'Example St at Sample Ave', urls: [URL1], ...over });
  assert.equal(q().sure, true);
  assert.equal(q({ location: 'Example St at Bank St' }).sure, false);
  assert.equal(q({ location: 'Example St', urls: ['https://www.other.example/a/'] }).sure, true);
  assert.equal(q({ date: '2026-11-20' }), null);
  const gh = fakeGitHub();
  assert.equal((await run(opts(gh, [incident()], { readData: () => data }))).ok, false);
  assert.match(gh.comments()[0], /already logged[\s\S]*ott-2026-12-20-a/);
});

test('answers are checked before they reach the issue', () => {
  const at = (over, more) => formAnswers(incident(over), { today: TODAY, trackingSince: '2026-01-01', ...more });
  assert.equal(at({ date: '2027-01-02' }).answers.Date, undefined);
  assert.equal(at({ date: '2026-02-30' }).answers.Date, undefined);
  assert.equal(at({ date: '2026-02' }).answers.Date, '2026-02');
  assert.equal(at({ location: '123 Bank St' }).answers.Location, undefined);
  assert.equal(at({ notes: 'A driver struck a 74-year-old woman. The 27-year-old driver was charged.' }).answers.Notes, 'A driver struck a woman in her 70s. The driver in their 20s was charged.');
  assert.equal(at({ notes: 'A driver struck an 8-year-old girl.' }).answers.Notes, 'A driver struck a child.');
  assert.equal(at({ notes: 'A driver struck a woman, 74, at night.' }).answers.Notes, undefined);
  assert.equal(at({ notes: 'A driver struck a woman in her 70s.' }).warnings.length, 0);
  assert.match(at({ notes: 'A person was struck by a vehicle.' }).warnings[0], /driver/);
  assert.equal(at({ mode: 'unknown' }).answers['Person struck was'], undefined);
  const many = at({ severity: 'killed', people_struck: 3, people_killed: 1 }).answers;
  assert.deepEqual([many['People struck'], many['People killed']], ['3', '1']);
  assert.equal(at({ severity: 'killed', people_killed: 1 }).answers['People killed'], undefined);
});

test('schema v2 answers fill the matching form fields', () => {
  const at = (over) => formAnswers(incident(over), { today: TODAY, trackingSince: '2026-01-01' }).answers;
  const a = at({
    mode: 'e_bike', time: '17:40', place: 'crossing', age: 'senior', vehicle_type: 'suv', vehicle_movement: 'left_turn',
    driver_after: 'left_unaware', charged: true, charges: 'failing to yield to a pedestrian', factors: ['impaired', 'speeding'],
  });
  assert.equal(a['What went wrong'].split('\n').filter((l) => l.startsWith('- [X]')).length, 2);
  assert.equal(at({ place: 'park', left_road: true })['Where they were'], 'in a park');
  assert.equal(at({ left_road: true })['Left the road'], 'yes: onto a sidewalk or pathway, into a park or building');
  assert.equal(at({})['Left the road'], undefined);
  const r = at({ road: 'Bank Street', road_cross: 'Gladstone Avenue', at_intersection: true });
  assert.deepEqual([r.Road, r['Cross road'], r['At the intersection']], ['Bank Street', 'Gladstone Avenue', 'yes']);
  assert.equal(at({ road_cross: 'Gladstone Avenue', at_intersection: true }).Road, undefined);
  assert.equal(at({ road: 'Bank Street', at_intersection: true })['At the intersection'], undefined);
  assert.equal(a['Person struck was'], 'e-bike (any style, including moped-style)');
  assert.equal(a.Time, '17:40');
  assert.equal(a['Where they were'], 'at a crossing');
  assert.equal(a['Age group'], 'senior (65 and over)');
  assert.equal(a.Vehicle, 'SUV');
  assert.equal(a['Driver was'], 'turning left');
  assert.equal(at({ vehicle_movement: 'unprotected_left_turn' })['Driver was'], 'unprotected left turn (on a green, with no left arrow)');
  assert.equal(a['After the crash'], 'driver left, may not have known');
  assert.equal(a['Driver charged'], 'yes');
  assert.equal(a.Charges, 'failing to yield to a pedestrian');
  assert.equal(at({ time: '5:40 p.m.' }).Time, '17:40');
  assert.equal(at({ time: 'evening' }).Time, 'evening');
  assert.equal(at({ time: '10:35' }).Time, '10:35');
  assert.equal(at({ time: 'sometime' }).Time, undefined);
  assert.equal(at({ charged: false, charges: 'x' }).Charges, undefined);
  assert.equal(at({ charged: false })['Driver charged'], 'no: police said no charges as of the report');
  assert.equal(at({ driver_after: 'stayed' })['After the crash'], 'driver stayed');
  assert.equal(at({})['After the crash'], undefined);
  assert.equal(at({ age: 'adult', people_struck: 2 })['Age group'], undefined);
  const many = at({ severity: 'killed', people_struck: 2, people_killed: 1, people_serious: 1 });
  assert.equal(many['People seriously injured'], '1');
  assert.equal(at({ severity: 'serious', people_struck: 2, people_serious: 3 })['People seriously injured'], undefined);

  // Every answer reads back through the approval parser as the right value.
  const { set, errors } = readForm({ 'Source URL': URL1, Date: '2026-12-20', ...a }, 'report');
  assert.deepEqual(errors, []);
  assert.deepEqual(
    [set.mode, set.time, set.place, set.age, set.vehicle_type, set.vehicle_movement, set.driver_after, set.charged, set.charges, set.factors],
    ['e_bike', '17:40', 'crossing', 'senior', 'suv', 'left_turn', 'left_unaware', true, 'failing to yield to a pedestrian', ['speeding', 'impaired']],
  );
});

test('text from the model can\'t add headings, links, mentions or HTML', () => {
  assert.equal(plain('### Date\n\n@someone see [this](https://evil.example) <img src=x> #12'), 'Date someone see this( img src=x 12');
  const body = fillBlankFields(candidate(), { Notes: plain('Hello\n### Severity\n\nkilled') }).body;
  assert.equal(parseIssueForm(body).Severity, '');
});

test('copied wording is spotted', () => {
  const article = 'The man was taken to hospital in stable condition after the crash on Monday evening near the park, police said.';
  assert.equal(copiesArticle('A man was taken to hospital in stable condition after the crash on Monday evening near the park.', article), true);
  assert.equal(copiesArticle('A driver struck a man, who went to hospital.', article), false);
});

test('story text, title and Ottawa publication day are read from a page', () => {
  const html = `<head><title>x</title><meta property="og:title" content="A &amp; B">
    <script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","datePublished":"2026-12-15T02:29:00Z"}]}</script></head>
    <body><nav>Menu</nav><article><p>${LONG}</p></article></body>`;
  const a = articleFromHtml(html);
  assert.equal(a.title, 'A & B');
  assert.equal(a.published, '2026-12-14');
  assert.equal(a.text, LONG.trim());
  assert.match(articlePrompt([{ url: URL1, ...a }]), /published="Monday 2026-12-14"/);
  assert.equal(articleFromHtml('<body>Please enable cookies</body>').text, '');
});

test('the archived copy is read when the site refuses', async () => {
  const get = async (u) => { if (u === URL1) throw new Error('HTTP 403'); return `<article>${LONG}</article>`; };
  assert.equal((await fetchArticle({ url: URL1, archive: 'https://web.archive.org/web/1/x' }, get)).url, URL1);
  await assert.rejects(fetchArticle({ url: URL1 }, get), PrefillError);
});

test('model answers must be complete and fit the form', async () => {
  const client = (response) => ({ messages: { create: async () => response } });
  const reply = (result, stop = 'end_turn') => client({ stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(result) }], usage: {} });
  const good = { relevant: true, reason: '', incidents: [incident()] };
  const ask = (c) => extractIncidents([{ url: URL1, title: '', text: LONG }], { ...CONFIG, client: c });
  assert.deepEqual((await ask(reply(good))).result, good);
  await assert.rejects(ask(reply(good, 'max_tokens')), PrefillError);
  await assert.rejects(ask(reply({ ...good, incidents: [{ date: 'x' }] })), PrefillError);

  // The real client, against a fake server: checks the sign-in, the request and error handling.
  const calls = [];
  const real = (status, body, tokenStatus = 200) => claudeClient(CONFIG, {
    identity: async () => 'github-jwt',
    fetchImpl: async (url, init) => {
      const token = String(url).endsWith('/v1/oauth/token');
      calls.push({ token, headers: new Headers(init.headers), body: String(init.body) });
      const [s, b] = token ? [tokenStatus, tokenStatus === 200 ? { access_token: 'short-lived', expires_in: 600, token_type: 'Bearer' } : { error: 'invalid_grant' }] : [status, body];
      return new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
    },
  });
  const message = { id: 'm', type: 'message', role: 'assistant', model: 'test-model', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(good) }], usage: { input_tokens: 1, output_tokens: 1 } };
  assert.deepEqual((await ask(real(200, message))).result, good);
  assert.match(calls[0].body, /github-jwt/);
  assert.match(calls[0].body, /fdrl_x/);
  assert.equal(calls[1].headers.get('authorization'), 'Bearer short-lived');
  const sent = JSON.parse(calls[1].body);
  assert.equal(sent.model, 'test-model');
  assert.equal(sent.output_config.format.type, 'json_schema');
  assert.equal(sent.tools, undefined);
  await assert.rejects(ask(real(200, message, 400)), /refused the sign-in/);
  await assert.rejects(ask(real(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } })), /out of credit/);
});

test('intersections come from OpenStreetMap, or not at all', async () => {
  assert.deepEqual(streetVariants('Laurier Ave. E').slice(0, 2), ['Laurier Avenue', 'Laurier Avenue North']);
  assert.ok(streetVariants('St. Laurent Blvd').includes('Saint Laurent Boulevard'));
  assert.deepEqual(streetVariants('Bank"](1);out;// Street'), []);
  assert.deepEqual(streetVariants('Downtown'), []);

  const bounds = { minLat: 44.9, maxLat: 45.6, minLng: -76.4, maxLng: -75.2 };
  const answer = (elements) => async () => new Response(JSON.stringify({ elements }));
  const ask = (elements) => findIntersection(['Bank Street', 'Gladstone Avenue'], bounds, answer(elements));
  assert.deepEqual(await ask([{ lat: 45.4101, lon: -75.6951 }, { lat: 45.4103, lon: -75.6953 }]), { lat: 45.41, lng: -75.695 });
  assert.equal(await ask([{ lat: 45.41, lon: -75.69 }, { lat: 45.42, lon: -75.69 }]), null);
  assert.equal(await ask([]), null);
  // Shared points win over nearby ones; nearby ones are used when nothing is shared.
  const near = { lat: 45.42, lon: -75.7 };
  assert.deepEqual(await ask([{ lat: 45.41, lon: -75.69 }, { type: 'count' }, near]), { lat: 45.41, lng: -75.69 });
  assert.deepEqual(await ask([{ type: 'count' }, near]), { lat: 45.42, lng: -75.7 });
  assert.equal(await findIntersection(['Bank Street'], bounds, () => assert.fail('no request')), null);
  assert.match(intersectionQuery(['Bank Street'], ['Gladstone Avenue'], bounds), /way\["name"="Bank Street"\]/);

  // Busy servers get three tries in all; then it gives up.
  const asked = [];
  const busy = async (url) => { asked.push(url); return new Response('', { status: 502 }); };
  await assert.rejects(findIntersection(['Bank Street', 'Gladstone Avenue'], bounds, busy, async () => {}), /HTTP 502/);
  assert.equal(asked.length, 3);
});

test('issue bodies list the same labels the workflow and docs use', () => {
  const workflow = readFileSync(new URL('../.github/workflows/prefill-issue.yml', import.meta.url), 'utf8');
  assert.match(workflow, /label\.name == 'llm'/);
  assert.match(workflow, /sender\.login == github\.repository_owner/);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /id-token: write/);
});
