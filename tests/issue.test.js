import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseIssueForm, formKind, readForm, letterSuffix, manualArchiveSite, nextId, addIncident, correctIncident, parseCoordinates,
  incidentIdFrom,
} from '../scripts/issue-entry.js';
import { run } from '../scripts/approve-issue.js';
import { validateIncidents } from '../scripts/validate.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ottawa.example.json', import.meta.url), 'utf8'));
const TODAY = '2026-12-11';

// Bodies as GitHub renders the issue forms in .github/ISSUE_TEMPLATE.
function body(fields) {
  return Object.entries(fields).map(([k, v]) => `### ${k}\n\n${v || '_No response_'}`).join('\n\n');
}

const REPORT = {
  'Source URL': 'https://news.example/new-story',
  'Archive URL': '',
  'More sources': '',
  Date: '2026-03-15',
  'Person struck was': 'micromobility (e-scooter, e-bike, skateboard)',
  Location: 'Example St at Sample Ave',
  Coordinates: '45.42137, -75.69712',
  Severity: 'serious',
  'People struck': '',
  'People killed': '',
  Notes: '',
  'Source type': 'Verified (news, police, paramedics, City)',
};

const CORRECTION = {
  'Incident ID': 'ott-2026-01-04-a',
  'What changed': 'Severity updated from a police release.',
  Status: '',
  'Add a source URL': '',
  'Archive URL': '',
  Date: '',
  'Person struck was': '',
  Location: '',
  Coordinates: '',
  Severity: '',
  'People struck': '',
  'People killed': '',
  'Replace notes': '',
  'Remove fields': '- [ ] Location\n- [x] Coordinates\n- [ ] Severity\n- [ ] People struck\n- [ ] Notes',
};

const ARCHIVED = (f) => ({ ...f, sources: f.sources.map((s) => ({ ...s, archive: s.archive || `https://web.archive.org/web/2026/${s.url}` })) });

test('issue form bodies parse, with blank answers as empty strings', () => {
  const fields = parseIssueForm(body(REPORT).replace(/\n/g, '\r\n'));
  assert.equal(fields['Source URL'], 'https://news.example/new-story');
  assert.equal(fields['Archive URL'], '');
  assert.equal(formKind(fields), 'report');
  assert.equal(formKind(parseIssueForm(body(CORRECTION))), 'correction');
  assert.equal(formKind(parseIssueForm('just some text')), null);
});

test('a report form becomes field values', () => {
  const form = readForm(parseIssueForm(body(REPORT)), 'report');
  assert.deepEqual(form.errors, []);
  assert.deepEqual(form.set, {
    date: '2026-03-15', mode: 'micromobility', location: 'Example St at Sample Ave',
    lat: 45.421, lng: -75.697, severity: 'serious',
  });
  assert.deepEqual(form.sources, [{ url: 'https://news.example/new-story', archive: null }]);
  assert.equal(form.status, null);
});

test('coordinates are read from text or map links and rounded', () => {
  assert.deepEqual(parseCoordinates('45.4153,-75.6881'), { lat: 45.415, lng: -75.688 });
  assert.deepEqual(parseCoordinates('https://www.google.com/maps/@45.41527,-75.68813,17z'), { lat: 45.415, lng: -75.688 });
  assert.equal(parseCoordinates('Elgin and Frank'), null);
});

test('form mistakes are reported in plain words', () => {
  const bad = readForm(parseIssueForm(body({
    ...REPORT, 'Source URL': 'not a link', Date: 'Dec 9', Coordinates: 'downtown', 'People struck': 'two',
  })), 'report');
  assert.equal(bad.errors.length, 4);
  const noNote = readForm(parseIssueForm(body({ ...CORRECTION, 'What changed': '' })), 'correction');
  assert.ok(noNote.errors.some((e) => e.includes('What changed')));
});

test('more sources accept an optional archive link per line', () => {
  const form = readForm(parseIssueForm(body({
    ...REPORT,
    'More sources': 'https://a.example/1\n- https://b.example/2 https://web.archive.org/web/2026/https://b.example/2',
  })), 'report');
  assert.deepEqual(form.sources.slice(1), [
    { url: 'https://a.example/1', archive: null },
    { url: 'https://b.example/2', archive: 'https://web.archive.org/web/2026/https://b.example/2' },
  ]);
});

test('ids are date-based with a letter per incident that day', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 701, 702].map(letterSuffix), ['a', 'b', 'z', 'aa', 'ab', 'zz', 'aaa']);
  assert.equal(nextId('ott', '2026-12-09', []), 'ott-2026-12-09-a');
  assert.equal(nextId('ott', '2026-12-09', ['ott-2026-12-09-a', 'ott-2026-12-09-b']), 'ott-2026-12-09-c');
  assert.equal(nextId('ott', '2026-02', ['ott-2026-02-a']), 'ott-2026-02-b');
});

test('an approved report becomes a valid entry, in date order', () => {
  const form = ARCHIVED(readForm(parseIssueForm(body(REPORT)), 'report'));
  const { data, incident, errors } = addIncident(fixture, form, { prefix: 'ott', takenIds: [] });
  assert.equal(errors, undefined);
  assert.equal(incident.id, 'ott-2026-03-15-b'); // -a is taken in the fixture
  assert.deepEqual(Object.keys(incident), ['id', 'date', 'mode', 'location', 'lat', 'lng', 'severity', 'sources']);
  // In a date-ordered file it lands after the other entries for that day.
  const sorted = [...fixture].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const placed = addIncident(sorted, form, { prefix: 'ott' });
  assert.equal(placed.data.indexOf(placed.incident), sorted.findIndex((d) => d.id === 'ott-2026-03-15-a') + 1);
  assert.deepEqual(validateIncidents(data, { city: 'ottawa', today: TODAY }), []);
  // Ids reserved by other open PRs are skipped.
  assert.equal(addIncident(fixture, form, { prefix: 'ott', takenIds: ['ott-2026-03-15-b'] }).incident.id, 'ott-2026-03-15-c');
});

test('a report with only a link defaults to unknown mode but needs a date', () => {
  const minimal = { 'Source URL': 'https://news.example/x', 'Archive URL': '' };
  const form = ARCHIVED(readForm(parseIssueForm(body(minimal)), 'report'));
  assert.match(addIncident([], form, { prefix: 'ott' }).errors[0], /date is required/);
  form.set.date = '2026-05';
  const { incident } = addIncident([], form, { prefix: 'ott' });
  assert.deepEqual(incident, { id: 'ott-2026-05-a', date: '2026-05', mode: 'unknown', sources: form.sources });
});

test('unverified reports are marked, and duplicate sources are refused', () => {
  const form = ARCHIVED(readForm(parseIssueForm(body({ ...REPORT, 'Source type': 'Unverified (eyewitness or social post)' })), 'report'));
  assert.equal(addIncident([], form, { prefix: 'ott' }).incident.status, 'unverified');
  const dup = ARCHIVED(readForm(parseIssueForm(body({ ...REPORT, 'Source URL': fixture[0].sources[0].url })), 'report'));
  assert.match(addIncident(fixture, dup, { prefix: 'ott' }).errors[0], /already a source of ott-2026-01-04-a/);
});

test('a roundup story can be the source of separate incidents at different locations', () => {
  const shared = fixture[0].sources[0].url;
  const report = (extra) => ARCHIVED(readForm(parseIssueForm(body({ ...REPORT, 'Source URL': shared, ...extra })), 'report'));
  // Different location: a separate incident, built normally.
  const other = addIncident(fixture, report({ Location: 'Somewhere Else Rd. and Other St.', Coordinates: '' }), { prefix: 'ott' });
  assert.equal(other.errors, undefined);
  assert.equal(other.incident.sources[0].url, shared);
  // Same location (ignoring case and punctuation), or no location: still a duplicate.
  const same = fixture[0].location.toUpperCase().replace(/\./g, '');
  assert.match(addIncident(fixture, report({ Location: same, Coordinates: '' }), { prefix: 'ott' }).errors[0], /already a source/);
  assert.match(addIncident(fixture, report({ Location: '', Coordinates: '' }), { prefix: 'ott' }).errors[0], /already a source/);
});

test('a correction edits in place and sets updated, leaving "What changed" out of the notes', () => {
  const form = readForm(parseIssueForm(body({ ...CORRECTION, Severity: 'killed', Date: '2026-01-03' })), 'correction');
  const { data, incident } = correctIncident(fixture, form, { today: TODAY });
  assert.equal(data.indexOf(incident), 0);
  assert.equal(incident.id, 'ott-2026-01-04-a'); // ids never change
  assert.equal(incident.date, '2026-01-03');
  assert.equal(incident.severity, 'killed');
  assert.equal(incident.lat, undefined);
  assert.equal(incident.notes, fixture[0].notes);
  assert.equal(incident.updated, TODAY);
  assert.deepEqual(validateIncidents(data, { city: 'ottawa', today: TODAY }), []);
});

test('a correction can retract, verify and add sources', () => {
  const retract = readForm(parseIssueForm(body({ ...CORRECTION, Status: 'Retracted (not an incident, a duplicate, or outside Ottawa)' })), 'correction');
  assert.equal(correctIncident(fixture, retract, { today: TODAY }).incident.status, 'retracted');

  const verify = ARCHIVED(readForm(parseIssueForm(body({
    ...CORRECTION, 'Incident ID': 'ott-2026-03-20-a', Status: 'Published (verified source)',
    'Add a source URL': 'https://news.example/confirmed', 'Remove fields': '',
  })), 'correction'));
  const { data, incident } = correctIncident(fixture, verify, { today: TODAY });
  assert.equal(incident.status, undefined);
  assert.equal(incident.sources.length, 1);
  assert.doesNotMatch(incident.notes, /Severity updated/);
  assert.deepEqual(validateIncidents(data, { city: 'ottawa', today: TODAY }), []);

  const missing = readForm(parseIssueForm(body({ ...CORRECTION, 'Incident ID': 'ott-2026-0001' })), 'correction');
  assert.match(correctIncident(fixture, missing, { today: TODAY }).errors[0], /No incident/);
});

test('a correction accepts the incident link copied from the site', () => {
  for (const text of [
    'ott-2026-12-14-c',
    '  OTT-2026-12-14-C ',
    'https://struckbyvehicle.ca/ottawa/#ott-2026-12-14-c',
    'https://struckbyvehicle.ca/ottawa/map/#ott-2026-12-14-c',
    'struckbyvehicle.ca/ottawa/#ott-2026-12-14-c',
    'www.struckbyvehicle.ca/ottawa/map#ott-2026-12-14-c/',
    ' http://struckbyvehicle.ca/ottawa/#ott-2026-12-14-c\n',
  ]) assert.equal(incidentIdFrom(text), 'ott-2026-12-14-c', text);
  assert.equal(incidentIdFrom(''), '');
  assert.equal(incidentIdFrom(undefined), '');

  const form = readForm(parseIssueForm(body({
    ...CORRECTION, 'Incident ID': 'https://struckbyvehicle.ca/ottawa/map/#ott-2026-01-04-a',
  })), 'correction');
  assert.equal(form.id, 'ott-2026-01-04-a');
});

// A stand-in for the GitHub REST API that records what the workflow would do.
function fakeGitHub({ issueBody, refs = [], pulls = [] }) {
  const calls = [];
  const branches = new Set(refs);
  const api = async (method, path, payload) => {
    calls.push({ method, path, payload });
    if (method === 'GET' && path === '/issues/7') return { number: 7, state: 'open', body: issueBody };
    if (method === 'GET' && path.startsWith('/pulls?')) return pulls;
    if (method === 'GET' && path.startsWith('/git/matching-refs/heads/add/')) {
      return [...branches].filter((b) => b.startsWith('add/')).map((b) => ({ ref: `refs/heads/${b}` }));
    }
    if (method === 'GET' && path === '/git/ref/heads/main') return { object: { sha: 'base' } };
    if (method === 'POST' && path === '/git/refs') {
      const name = payload.ref.replace('refs/heads/', '');
      if (branches.has(name)) { const e = new Error('exists'); e.status = 422; throw e; }
      branches.add(name);
      return {};
    }
    if (method === 'PATCH' && path.startsWith('/git/refs/')) return {};
    if (method === 'GET' && path.startsWith('/contents/')) return { sha: 'file' };
    if (method === 'PUT' && path.startsWith('/contents/')) return {};
    if (method === 'POST' && path === '/pulls') return { number: 9, html_url: 'https://github.com/o/r/pull/9' };
    if (method === 'PATCH' && path.startsWith('/pulls/')) return { number: Number(path.split('/')[2]), html_url: 'https://github.com/o/r/pull/x' };
    if (method === 'POST' && path.endsWith('/comments')) return {};
    if (method === 'POST' && path.endsWith('/labels')) return [];
    if (method === 'DELETE') return {};
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { api, calls };
}

const runOpts = (api) => ({
  api, issueNumber: 7, approver: 'owner', owner: 'owner', readData: () => fixture,
  archive: async (url) => `https://web.archive.org/web/2026/${url}`, today: TODAY, log: () => {},
  manualSites: [{ domain: 'cbc.ca' }],
});

test('approval opens a PR that adds the entry and closes the issue', async () => {
  const gh = fakeGitHub({ issueBody: body(REPORT), refs: ['add/ott-2026-03-15-b'] });
  const result = await run(runOpts(gh.api));
  assert.equal(result.ok, true);
  assert.equal(result.id, 'ott-2026-03-15-c');
  const put = gh.calls.find((c) => c.method === 'PUT');
  assert.equal(put.payload.branch, 'add/ott-2026-03-15-c');
  const written = JSON.parse(Buffer.from(put.payload.content, 'base64').toString());
  assert.deepEqual(validateIncidents(written, { city: 'ottawa', today: TODAY }), []);
  assert.equal(written.length, fixture.length + 1);
  const pr = gh.calls.find((c) => c.method === 'POST' && c.path === '/pulls');
  assert.match(pr.payload.body, /Closes #7/);
  assert.match(pr.payload.body, /<!-- approve-issue:7 -->/);
});

test('approval by anyone but the owner does nothing', async () => {
  const gh = fakeGitHub({ issueBody: body(REPORT) });
  const result = await run({ ...runOpts(gh.api), approver: 'someone-else' });
  assert.equal(result.ignored, true);
  assert.equal(gh.calls.length, 0);
});

test('a problem is explained on the issue and the label is removed', async () => {
  const gh = fakeGitHub({ issueBody: body({ ...REPORT, Location: '123 Example St' }) });
  const result = await run(runOpts(gh.api));
  assert.equal(result.ok, false);
  const note = gh.calls.find((c) => c.path.endsWith('/comments'));
  assert.match(note.payload.body, /location/);
  assert.ok(gh.calls.some((c) => c.method === 'DELETE' && c.path === '/issues/7/labels/approved'));
  assert.ok(!gh.calls.some((c) => c.path === '/issues/7/labels')); // not an archive problem
  assert.ok(!gh.calls.some((c) => c.method === 'PUT'));
});

test('a missing archive that Wayback can\'t make is explained', async () => {
  const gh = fakeGitHub({ issueBody: body(REPORT) });
  const result = await run({ ...runOpts(gh.api), archive: async () => null });
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /couldn't archive/);
  assert.ok(gh.calls.some((c) => c.method === 'POST' && c.path === '/issues/7/labels'));
});

test('approving again rebuilds the same PR', async () => {
  const existing = { number: 4, head: { ref: 'add/ott-2026-03-15-b' }, body: '<!-- approve-issue:7 -->' };
  const gh = fakeGitHub({ issueBody: body(REPORT), refs: ['add/ott-2026-03-15-b'], pulls: [existing] });
  const result = await run(runOpts(gh.api));
  assert.equal(result.id, 'ott-2026-03-15-b');
  assert.ok(gh.calls.some((c) => c.method === 'PATCH' && c.path === '/git/refs/heads/add/ott-2026-03-15-b' && c.payload.force));
  assert.ok(gh.calls.some((c) => c.method === 'PATCH' && c.path === '/pulls/4'));
  assert.ok(!gh.calls.some((c) => c.method === 'POST' && c.path === '/pulls'));
});

test('a correction opens a fix branch', async () => {
  const gh = fakeGitHub({ issueBody: body(CORRECTION) });
  const result = await run(runOpts(gh.api));
  assert.equal(result.branch, 'fix/ott-2026-01-04-a-issue-7');
  // "What changed" goes in the commit and pull request, not the public notes.
  const put = gh.calls.find((c) => c.method === 'PUT');
  assert.match(put.payload.message, /^Correct ott-2026-01-04-a.*\n\nSeverity updated from a police release\.\n\nFrom #7/s);
  const written = JSON.parse(Buffer.from(put.payload.content, 'base64').toString());
  assert.equal(written[0].notes, undefined);
  const pr = gh.calls.find((c) => c.method === 'POST' && c.path === '/pulls');
  assert.equal(pr.payload.title, 'Correct ott-2026-01-04-a');
  assert.match(pr.payload.body, /\*\*What changed:\*\* Severity updated from a police release\./);
});

test('a correction replaces the notes when "Replace notes" is filled in', () => {
  const form = readForm(parseIssueForm(body({
    ...CORRECTION, 'Incident ID': 'ott-2026-03-20-a', 'Replace notes': 'A driver struck a cyclist.', 'Remove fields': '',
  })), 'correction');
  const { incident } = correctIncident(fixture, form, { today: TODAY });
  assert.equal(incident.notes, 'A driver struck a cyclist.');
});

test('sites that block archiving are matched by domain and subdomain', () => {
  const sites = JSON.parse(readFileSync(new URL('../config/manual-archive.json', import.meta.url), 'utf8'));
  assert.ok(sites.every((x) => /^[a-z0-9.-]+$/.test(x.domain) && x.reason));
  assert.equal(manualArchiveSite('https://www.cbc.ca/news/canada/ottawa/story-1.123', sites).domain, 'cbc.ca');
  assert.equal(manualArchiveSite('https://cbc.ca/x', sites).domain, 'cbc.ca');
  assert.equal(manualArchiveSite('https://notcbc.ca/x', sites), null);
  assert.equal(manualArchiveSite('https://ca.news.yahoo.com/x', sites), null);
});

test('blocked sites skip Wayback and the issue asks for a manual archive', async () => {
  const gh = fakeGitHub({
    issueBody: body({
      ...REPORT,
      'Source URL': 'https://www.cbc.ca/news/canada/ottawa/fake-story',
      'More sources': 'https://cbc.ca/other https://web.archive.org/web/2026/https://cbc.ca/other\nhttps://news.example/ok',
    }),
  });
  const tried = [];
  const result = await run({ ...runOpts(gh.api), archive: async (url) => { tried.push(url); return `https://web.archive.org/web/2026/${url}`; } });
  assert.equal(result.ok, false);
  assert.deepEqual(tried, ['https://news.example/ok']); // the CBC link was never sent
  assert.equal(result.problems.length, 1);
  assert.match(result.problems[0], /Manual archive needed.*cbc\.ca/);
  assert.ok(gh.calls.some((c) => c.method === 'DELETE' && c.path === '/issues/7/labels/approved'));
  const label = gh.calls.find((c) => c.method === 'POST' && c.path === '/issues/7/labels');
  assert.deepEqual(label.payload.labels, ['needs-manual-archive']);

  // With the snapshot pasted in, the same issue goes through.
  const fixed = fakeGitHub({
    issueBody: body({
      ...REPORT,
      'Source URL': 'https://www.cbc.ca/news/canada/ottawa/fake-story',
      'Archive URL': 'https://web.archive.org/web/2026/https://www.cbc.ca/news/canada/ottawa/fake-story',
    }),
  });
  assert.equal((await run(runOpts(fixed.api))).ok, true);
  assert.ok(fixed.calls.some((c) => c.method === 'DELETE' && c.path === '/issues/7/labels/needs-manual-archive'));
});

test('people killed is read from the form for multi-victim entries', () => {
  const form = readForm(parseIssueForm(body({
    ...REPORT, Severity: 'killed', 'People struck': '3', 'People killed': '1',
  })), 'report');
  assert.deepEqual(form.errors, []);
  assert.equal(form.set.count, 3);
  assert.equal(form.set.killed, 1);
  const bad = readForm(parseIssueForm(body({ ...REPORT, 'People killed': 'one' })), 'report');
  assert.equal(bad.errors.length, 1);
});

test('a correction that only adds a source passes with dropdowns left unpicked (GitHub writes "None")', () => {
  const id = fixture[0].id;
  const fields = parseIssueForm(body({
    'Incident ID': id, 'What changed': 'Added a second source.', Status: 'None',
    'Add a source URL': 'https://news.example/second', 'Person struck was': 'None', Severity: 'None',
  }));
  const form = readForm(fields, 'correction');
  assert.deepEqual(form.errors, []);
  assert.deepEqual(form.set, {});
  assert.equal(form.status, undefined);
  form.sources[0].archive = 'https://web.archive.org/web/20261214000000/https://news.example/second';
  const { incident } = correctIncident(fixture, form, { today: TODAY });
  assert.equal(incident.mode, fixture[0].mode);
  assert.equal(incident.severity, fixture[0].severity);
  assert.equal(incident.sources.at(-1).url, 'https://news.example/second');
});
