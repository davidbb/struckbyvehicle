import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  diffIncidents, describe, waitForSite, buildPost, graphemes, whatChanged, postsFor, replyRef, plan, run, MAX_POSTS, MAX_AGE_DAYS, tooOld,
} from '../scripts/post-bluesky.js';
import { blueskyNote } from '../scripts/approve-issue.js';
import { BLUESKY_LABEL } from '../scripts/post-bluesky.js';
import { execFileSync } from 'node:child_process';
import { readForm, parseIssueForm } from '../scripts/issue-entry.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ottawa.example.json', import.meta.url), 'utf8'));
// "Today" for tests, a few days after the fixtures' dates.
const today = '2026-03-20';
const inc = (id, extra = {}) => ({ id, date: '2026-03-15', mode: 'pedestrian', sources: [{ url: `https://news.example/${id}` }], ...extra });

test('only incidents new to the site, or changed, are picked up', () => {
  const before = [inc('ott-2026-03-15-a'), inc('ott-2026-03-15-b', { status: 'unverified' }), inc('ott-2026-03-15-c')];
  const after = [
    inc('ott-2026-03-15-a', { location: 'Example St' }), // changed
    inc('ott-2026-03-15-b'), // verified: new to the site
    inc('ott-2026-03-15-c'), // unchanged
    inc('ott-2026-03-15-d'), // added
    inc('ott-2026-03-15-e', { status: 'unverified' }), // hidden
  ];
  const { added, updated } = diffIncidents(before, after);
  assert.deepEqual(added.map((i) => i.id), ['ott-2026-03-15-b', 'ott-2026-03-15-d']);
  assert.deepEqual(updated.map((i) => i.id), ['ott-2026-03-15-a']);
  // A retraction is never posted.
  assert.deepEqual(diffIncidents(before, [inc('ott-2026-03-15-a', { status: 'retracted' })]), { added: [], updated: [] });
});

test('generated sentences name the driver as the actor', () => {
  assert.equal(describe(inc('x')), 'A driver struck a pedestrian.');
  assert.equal(describe(inc('x', { mode: 'micromobility', severity: 'killed' })), 'A driver struck and killed an e-scooter or moped rider.');
  assert.equal(describe(inc('x', { mode: 'e_bike', vehicle_type: 'suv' })), 'An SUV driver struck an e-bike rider.');
  assert.equal(describe(inc('x', { vehicle_type: 'bus', count: 2, severity: 'serious', serious: 1 })), 'A bus driver struck 2 pedestrians, seriously injuring 1.');
  assert.equal(describe(inc('x', { mode: 'cyclist', severity: 'serious' })), 'A driver struck a cyclist, who was seriously injured.');
  assert.equal(describe(inc('x', { count: 3, severity: 'killed', killed: 1 })), 'A driver struck 3 pedestrians, killing 1.');
  assert.equal(describe(inc('x', { count: 2, severity: 'killed', killed: 2 })), 'A driver struck and killed 2 pedestrians.');
  for (const i of fixture) assert.match(describe(i), /^A driver struck/);
});

test('a post fits Bluesky\'s limit and links the incident permalink', () => {
  const i = inc('ott-2026-03-15-a', { location: 'Bank St at Somerset St W', notes: 'A driver struck a pedestrian. '.repeat(20).trim() });
  const words = buildPost(inc('ott-2026-03-15-a', { notes: 'a driver struck '.repeat(40).trim() }));
  assert.match(words.text, /(a|driver|struck)…\n\n/);
  const { text, facets, url } = buildPost(i);
  assert.equal(url, 'https://struckbyvehicle.ca/ottawa/#ott-2026-03-15-a');
  assert.ok(graphemes(text) <= 300);
  assert.match(text, /pedestrian\.\n\nMarch 15, 2026, Bank St at Somerset St W, Ottawa\nstruckbyvehicle\.ca\/ottawa\/#ott-2026-03-15-a$/);
  const bytes = Buffer.from(text);
  assert.equal(bytes.subarray(facets[0].index.byteStart, facets[0].index.byteEnd).toString(), 'struckbyvehicle.ca/ottawa/#ott-2026-03-15-a');
  assert.equal(facets[0].features[0].uri, url);
  // Byte offsets stay right after non-ASCII text.
  const accented = buildPost(inc('ott-2026-03-15-b', { location: 'Boul. Saint-Joseph près de la rue Montée' }));
  const b = Buffer.from(accented.text);
  assert.equal(b.subarray(accented.facets[0].index.byteStart, accented.facets[0].index.byteEnd).toString(), 'struckbyvehicle.ca/ottawa/#ott-2026-03-15-b');
});

test('an update post starts with "Update:" and uses What changed', () => {
  const { text } = buildPost(inc('ott-2026-03-15-a'), { kind: 'update', note: 'Police say the pedestrian died in hospital.' });
  assert.match(text, /^Update: Police say the pedestrian died in hospital\.\n\n/);
  assert.equal(whatChanged('x\n**What changed:** Severity updated.\n\n```'), 'Severity updated.');
});

test('replies go under the first post, after the newest one', () => {
  const url = 'https://struckbyvehicle.ca/ottawa/#ott-2026-03-15-a';
  const link = { facets: [{ features: [{ uri: url }] }] };
  const posts = [
    { uri: 'at://3', cid: 'c3', record: { ...link, reply: { root: { uri: 'at://1', cid: 'c1' } } } },
    { uri: 'at://2', cid: 'c2', record: { facets: [{ features: [{ uri: 'https://struckbyvehicle.ca/ottawa/#other' }] }] } },
    { uri: 'at://1', cid: 'c1', record: link },
  ];
  const matches = postsFor(posts, url);
  assert.deepEqual(replyRef(matches), { root: { uri: 'at://1', cid: 'c1' }, parent: { uri: 'at://3', cid: 'c3' } });
  assert.equal(replyRef([]), null);
});

function fakeGitHub({ before, pulls = [] }) {
  return async (method, path) => {
    if (path.startsWith('/contents/')) return before;
    if (path.startsWith('/compare/')) return { commits: [{ sha: 'm1' }] };
    if (path === '/commits/m1/pulls') return pulls;
    throw new Error(`unexpected ${method} ${path}`);
  };
}

test('updates are posted only when their pull request has the label', async () => {
  const before = [inc('ott-2026-03-15-a'), inc('ott-2026-03-15-b')];
  const data = [inc('ott-2026-03-15-a', { severity: 'killed' }), inc('ott-2026-03-15-b', { location: 'X St' }), inc('ott-2026-03-16-a')];
  const pulls = [{
    title: 'Correct ott-2026-03-15-a', merged_at: '2026-12-15', labels: [{ name: BLUESKY_LABEL }], body: '**What changed:** The pedestrian died.',
  }];
  const posts = await plan({ api: fakeGitHub({ before, pulls }), before: 'a1', after: 'b2', today, data });
  assert.deepEqual(posts.map((p) => [p.incident.id, p.kind, p.note]), [
    ['ott-2026-03-16-a', 'new', undefined],
    ['ott-2026-03-15-a', 'update', 'The pedestrian died.'],
  ]);
  const unlabelled = await plan({ api: fakeGitHub({ before, pulls: [{ ...pulls[0], labels: [] }] }), before: 'a1', after: 'b2', today, data });
  assert.deepEqual(unlabelled.map((p) => p.kind), ['new']);
  // A new branch push (no previous commit) posts nothing.
  assert.deepEqual(await plan({ api: fakeGitHub({ before }), before: '0'.repeat(64), after: 'b2', data }), []);
});

test('posting skips incidents already posted and replies to the original', async () => {
  const before = [inc('ott-2026-03-15-a')];
  const data = [inc('ott-2026-03-15-a', { severity: 'serious' }), inc('ott-2026-03-16-a')];
  const pulls = [{ title: 'Correct ott-2026-03-15-a', merged_at: 'x', labels: [{ name: BLUESKY_LABEL }], body: '**What changed:** Serious injuries.' }];
  const original = buildPost(data[0]);
  const already = buildPost(data[1]);
  const sent = [];
  const login = async () => ({
    recentPosts: async () => [
      { uri: 'at://new', cid: 'cn', record: { facets: already.facets } },
      { uri: 'at://orig', cid: 'co', record: { facets: original.facets } },
    ],
    uploadBlob: async (bytes, type) => ({ $type: 'blob', ref: { $link: 'img' }, mimeType: type, size: bytes.length }),
    post: async (p) => { sent.push(p); return { uri: 'at://r', cid: 'cr' }; },
  });
  const result = await run({
    api: fakeGitHub({ before, pulls }), before: 'a1', after: 'b2', today, readData: () => data, login, log: () => {}, waitSite: async () => true,
    drawImage: async () => Buffer.from('png'),
  });
  assert.deepEqual(result.posted, [{ id: 'ott-2026-03-15-a', kind: 'update', reply: true }]);
  assert.deepEqual(sent[0].reply, { root: { uri: 'at://orig', cid: 'co' }, parent: { uri: 'at://orig', cid: 'co' } });
  assert.match(sent[0].text, /^Update: Serious injuries\./);
  // The post carries a link card with the uploaded preview image.
  assert.equal(sent[0].embed.$type, 'app.bsky.embed.external');
  assert.equal(sent[0].embed.external.uri, 'https://struckbyvehicle.ca/ottawa/#ott-2026-03-15-a');
  assert.equal(sent[0].embed.external.thumb.ref.$link, 'img');
});

test('a bulk import posts nothing', async () => {
  const data = Array.from({ length: MAX_POSTS + 1 }, (_, n) => inc(`ott-2026-03-15-${'abcdefgh'[n]}`));
  let loggedIn = false;
  const result = await run({
    api: fakeGitHub({ before: [] }), before: 'a1', after: 'b2', today, readData: () => data, login: async () => { loggedIn = true; }, log: () => {},
  });
  assert.equal(result.skipped, MAX_POSTS + 1);
  assert.equal(loggedIn, false);
});

test('posting waits for the live site to serve the new data', async () => {
  const i = inc('ott-2026-03-15-a');
  let calls = 0;
  const fetchImpl = async () => ({ json: async () => (++calls < 3 ? [] : [i]) });
  assert.equal(await waitForSite([{ incident: i }], 'ottawa', { fetchImpl, delayMs: 0, log: () => {} }), true);
  assert.equal(calls, 3);
  assert.equal(await waitForSite([{ incident: inc('x') }], 'ottawa', { fetchImpl, tries: 2, delayMs: 0, log: () => {} }), false);
});

test('a run by hand posts the given IDs, and a dry run posts nothing', async () => {
  const data = [inc('ott-2026-03-15-a'), inc('ott-2026-03-15-b', { status: 'unverified' })];
  const result = await run({ api: null, ids: 'ott-2026-03-15-a', readData: () => data, dryRun: true, log: () => {} });
  assert.deepEqual(result.posted, [{ id: 'ott-2026-03-15-a', kind: 'new', reply: false }]);
  await assert.rejects(run({ api: null, ids: 'ott-2026-03-15-b', readData: () => data, dryRun: true, log: () => {} }), /isn't a published/);
});

test('a run by hand accepts links copied from the list or map page', async () => {
  const data = [inc('ott-2026-12-14-c'), inc('ott-2026-12-14-b'), inc('ott-2026-03-15-a')];
  const result = await run({
    api: null,
    ids: ' https://struckbyvehicle.ca/ottawa/#ott-2026-12-14-c, https://struckbyvehicle.ca/ottawa/map/#OTT-2026-12-14-B\nott-2026-03-15-a ',
    readData: () => data, dryRun: true, log: () => {},
  });
  assert.deepEqual(result.posted.map((p) => p.id), ['ott-2026-12-14-c', 'ott-2026-12-14-b', 'ott-2026-03-15-a']);
});

test('the correction form\'s checkbox opts in, and the PR says what will be posted', () => {
  const form = readForm(parseIssueForm('### Incident ID\n\nott-2026-01-04-a\n\n### What changed\n\nX\n\n### Bluesky\n\n- [X] Post this update to Bluesky'), 'correction');
  assert.equal(form.post, true);
  const off = readForm(parseIssueForm('### Incident ID\n\nott-2026-01-04-a\n\n### What changed\n\nX\n\n### Bluesky\n\n- [ ] Post this update to Bluesky'), 'correction');
  assert.equal(off.post, false);
  const a = inc('a');
  assert.match(blueskyNote('report', {}, undefined, a), /also posts it/);
  assert.match(blueskyNote('report', {}, undefined, { ...a, status: 'unverified' }), /nothing is posted/);
  assert.match(blueskyNote('correction', { post: false }, { ...a, status: 'unverified' }, a), /also posts it/);
  assert.match(blueskyNote('correction', { post: true }, a, a), /as a reply/);
  assert.match(blueskyNote('correction', { post: false }, a, a), /won't be posted/);
});

test('the posting script runs without npm install (built-ins and assets/ only)', () => {
  const src = readFileSync(new URL('../scripts/post-bluesky.js', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.ok(imports.length);
  for (const spec of imports) assert.match(spec, /^(node:|\.\.\/assets\/)/, spec);
  // And it actually starts: a dry run by hand of a published incident.
  const data = JSON.parse(readFileSync(new URL('../data/ottawa.json', import.meta.url), 'utf8'));
  const id = data.find((i) => !i.status).id;
  const out = execFileSync(process.execPath, ['scripts/post-bluesky.js'], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8',
    env: { PATH: process.env.PATH, IDS: id, DRY_RUN: 'true', NODE_PATH: '/nonexistent' },
  });
  assert.match(out, new RegExp(`\\[dry run\\] new ${id}`));
});

test('a post still goes out if the card image fails, and cards count as earlier posts', async () => {
  const data = [inc('ott-2026-03-15-a')];
  const sent = [];
  const logs = [];
  const login = async () => ({
    recentPosts: async () => [],
    uploadBlob: async () => { throw new Error('too big'); },
    post: async (p) => { sent.push(p); return { uri: 'at://r', cid: 'cr' }; },
  });
  await run({
    api: null, ids: 'ott-2026-03-15-a', readData: () => data, login, log: (m) => logs.push(m),
    waitSite: async () => true, drawImage: async () => Buffer.from('png'),
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embed.external.thumb, undefined);
  assert.ok(logs.some((m) => /No card image \(too big\)/.test(m)));
  const url = 'https://struckbyvehicle.ca/ottawa/#ott-2026-03-15-a';
  assert.equal(postsFor([{ record: { embed: { external: { uri: url } } } }], url).length, 1);
});

test('new incidents dated more than a month ago are not posted, but a run by hand still posts them', async () => {
  assert.equal(MAX_AGE_DAYS, 30);
  assert.equal(tooOld(inc('x', { date: '2026-02-18' }), today), false); // 30 days before
  assert.equal(tooOld(inc('x', { date: '2026-02-17' }), today), true);
  assert.equal(tooOld(inc('x', { date: '2026-02' }), today), false); // month-only: its last day
  assert.equal(tooOld(inc('x', { date: '2026-01' }), today), true);
  const data = [inc('ott-2026-01-10-a', { date: '2026-01-10' }), inc('ott-2026-03-15-a')];
  const logs = [];
  const posts = await plan({ api: fakeGitHub({ before: [] }), before: 'a1', after: 'b2', today, data, log: (m) => logs.push(m) });
  assert.deepEqual(posts.map((p) => p.incident.id), ['ott-2026-03-15-a']);
  assert.match(logs.join('\n'), /ott-2026-01-10-a .*isn't posted/);
  const byHand = await plan({ data, ids: 'ott-2026-01-10-a' });
  assert.deepEqual(byHand.map((p) => p.incident.id), ['ott-2026-01-10-a']);
});
