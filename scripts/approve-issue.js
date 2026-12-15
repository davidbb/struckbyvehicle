#!/usr/bin/env node
// Run by .github/workflows/approve-issue.yml when the repository owner adds the
// "approved" label to an incident or correction issue. Reads the issue form,
// builds the change, validates the whole file and opens a pull request.
// On a problem it comments on the issue and removes the label, so the issue can
// be edited and approved again. Approving again rebuilds the branch from main.
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, ISSUE_NUMBER, APPROVER, and optionally
// CITY (default ottawa), BASE_BRANCH (default main), GITHUB_API_URL.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITIES, validateIncidents } from './validate.js';
import { todayInTimeZone } from '../assets/incidents.js';
import {
  parseIssueForm, formKind, readForm, addIncident, correctIncident, formatData, manualArchiveSite,
} from './issue-entry.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LABEL = 'approved';
export const MANUAL_ARCHIVE_LABEL = 'needs-manual-archive';
const ADD_BRANCH = 'add/'; // add/<incident id>: the branch name reserves the id
// A merged pull request with this label has its correction posted to Bluesky
// by scripts/post-bluesky.js. The owner can also add or remove it by hand.
export const BLUESKY_LABEL = 'post-to-bluesky';

export function makeApi({ token, repo, apiUrl = 'https://api.github.com', fetchImpl = fetch }) {
  return async function api(method, path, body) {
    const res = await fetchImpl(`${apiUrl}/repos/${repo}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error(`${method} ${path}: ${res.status} ${json?.message || text}`);
      err.status = res.status;
      throw err;
    }
    return json;
  };
}

/** Asks the Wayback Machine for a snapshot, falling back to the latest existing one. */
export async function archiveFor(url, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`https://web.archive.org/save/${url}`, {
      redirect: 'follow',
      signal: AbortSignal.timeout(120_000),
      headers: { 'User-Agent': 'struckbyvehicle-archiver' },
    });
    const loc = res.headers.get('content-location');
    if (res.ok && loc?.startsWith('/web/')) return `https://web.archive.org${loc}`;
    if (res.ok && res.url?.startsWith('https://web.archive.org/web/')) return res.url;
  } catch { /* fall through */ }
  try {
    const res = await fetchImpl(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(30_000),
    });
    const snap = (await res.json())?.archived_snapshots?.closest;
    if (snap?.available && snap.url) return snap.url.replace(/^http:/, 'https:');
  } catch { /* give up */ }
  return null;
}

/** What merging the pull request will post to Bluesky, for its description. */
export function blueskyNote(kind, form, before, after) {
  if (after.status) return 'It isn\'t shown on the site, so nothing is posted to Bluesky.';
  if (kind === 'report' || before?.status) return 'Merging also posts it to Bluesky.';
  if (form.post) return `Merging also posts "What changed" to Bluesky as a reply to the incident's post. Remove the \`${BLUESKY_LABEL}\` label to skip that.`;
  return `This update won't be posted to Bluesky. Add the \`${BLUESKY_LABEL}\` label before merging to post it.`;
}

function b64(s) {
  return Buffer.from(s, 'utf8').toString('base64');
}

async function listAll(api, path) {
  const out = [];
  for (let page = 1; ; page++) {
    const items = await api('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    out.push(...items);
    if (items.length < 100) return out;
  }
}

export async function run({
  api, issueNumber, approver, owner, city = 'ottawa', base = 'main',
  readData = () => JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8')),
  archive = archiveFor, today = todayInTimeZone(), log = console.log,
  manualSites = JSON.parse(readFileSync(join(root, 'config', 'manual-archive.json'), 'utf8')),
}) {
  const comment = (body) => api('POST', `/issues/${issueNumber}/comments`, { body });
  const reject = async (problems, { manualArchive = false } = {}) => {
    await comment(`I couldn't build this entry:\n\n${problems.map((p) => `- ${p}`).join('\n')}\n\nEdit the issue, then add the \`${LABEL}\` label again.`);
    await api('DELETE', `/issues/${issueNumber}/labels/${LABEL}`).catch(() => {});
    // Issues waiting on a hand-made snapshot are easy to find by this label.
    if (manualArchive) await api('POST', `/issues/${issueNumber}/labels`, { labels: [MANUAL_ARCHIVE_LABEL] }).catch(() => {});
    log(`Rejected: ${problems.join(' | ')}`);
    return { ok: false, problems };
  };

  if (approver !== owner) {
    log(`Ignored: label added by ${approver}, not ${owner}.`);
    return { ok: false, ignored: true };
  }
  const cfg = CITIES[city];
  const issue = await api('GET', `/issues/${issueNumber}`);
  if (issue.pull_request || issue.state !== 'open') return { ok: false, ignored: true };

  const fields = parseIssueForm(issue.body);
  const kind = formKind(fields);
  if (!kind) return reject(['This issue wasn\'t made from the "Report an incident" or "Correct an incident" form.']);

  const form = readForm(fields, kind);
  if (form.errors.length) return reject(form.errors);

  // Sites in config/manual-archive.json are never sent to Wayback: the issue asks
  // for a snapshot made by hand instead. Every missing archive is listed at once.
  const where = 'paste the snapshot link into Archive URL (or after the link in More sources)';
  const archiveProblems = [];
  for (const s of form.sources) {
    if (s.archive) continue;
    const site = manualArchiveSite(s.url, manualSites);
    if (site) {
      archiveProblems.push(`**Manual archive needed:** ${site.domain} blocks automatic archiving, so ${s.url} wasn't sent to the Wayback Machine. Save it yourself at https://web.archive.org/save and ${where}.`);
      continue;
    }
    s.archive = await archive(s.url);
    if (!s.archive) {
      archiveProblems.push(`The Wayback Machine couldn't archive ${s.url}. Save it at https://web.archive.org/save and ${where}. If this site keeps failing, add it to config/manual-archive.json.`);
    }
  }
  if (archiveProblems.length) return reject(archiveProblems, { manualArchive: true });

  const data = readData();
  const marker = `<!-- approve-issue:${issueNumber} -->`;
  const openPulls = await listAll(api, '/pulls?state=open');
  const existing = openPulls.find((p) => p.body?.includes(marker));

  let result;
  let branch;
  if (kind === 'report') {
    // Ids reserved by other pending adds (their branch names), so two open PRs
    // never share an id. This issue's own earlier branch doesn't count.
    const refs = await api('GET', `/git/matching-refs/heads/${ADD_BRANCH}`);
    const takenIds = refs.map((r) => r.ref.slice(`refs/heads/${ADD_BRANCH}`.length))
      .filter((id) => `${ADD_BRANCH}${id}` !== existing?.head.ref);
    result = addIncident(data, form, { prefix: cfg.idPrefix, takenIds });
    if (!result.errors) branch = `${ADD_BRANCH}${result.incident.id}`;
  } else {
    result = correctIncident(data, form, { today });
    if (!result.errors) branch = `fix/${form.id}-issue-${issueNumber}`;
  }
  if (result.errors) return reject(result.errors);

  const problems = validateIncidents(result.data, { city, today });
  if (problems.length) return reject(problems);

  // Branch from the current base. On re-approval the old branch is replaced.
  const baseSha = (await api('GET', `/git/ref/heads/${base}`)).object.sha;
  if (existing && existing.head.ref !== branch) {
    await api('PATCH', `/pulls/${existing.number}`, { state: 'closed' });
    await api('DELETE', `/git/refs/heads/${existing.head.ref}`).catch(() => {});
  }
  try {
    await api('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: baseSha });
  } catch (err) {
    if (err.status !== 422) throw err;
    if (kind === 'report' && !(existing && existing.head.ref === branch)) {
      // Another approval took this id between our check and now.
      return reject([`The id ${result.incident.id} was just taken by another approval. Add the label again to get the next one.`]);
    }
    await api('PATCH', `/git/refs/heads/${branch}`, { sha: baseSha, force: true });
  }

  const path = `data/${city}.json`;
  const current = await api('GET', `/contents/${path}?ref=${encodeURIComponent(branch)}`);
  const verb = kind === 'report' ? 'Add' : 'Correct';
  const id = result.incident.id;
  const summary = [result.incident.mode, result.incident.location].filter(Boolean).join(', ');
  await api('PUT', `/contents/${path}`, {
    message: `${verb} ${id}${summary ? `: ${summary}` : ''}\n\n${form.note ? `${form.note}\n\n` : ''}From #${issueNumber}, approved by @${approver}.`,
    content: b64(formatData(result.data)),
    sha: current.sha,
    branch,
  });

  const body = [
    marker,
    `${verb}s \`${id}\` from #${issueNumber}. Built and validated by the approval workflow.`,
    '',
    ...(form.note ? [`**What changed:** ${form.note}`, ''] : []),
    '```json',
    JSON.stringify(result.incident, null, 2),
    '```',
    '',
    blueskyNote(kind, form, data.find((d) => d.id === id), result.incident),
    '',
    `Merging publishes it. To change it, edit #${issueNumber} and add the \`${LABEL}\` label again.`,
    '',
    `Closes #${issueNumber}`,
  ].join('\n');

  let pr = existing && existing.head.ref === branch ? existing : null;
  if (pr) {
    pr = await api('PATCH', `/pulls/${pr.number}`, { title: `${verb} ${id}`, body });
  } else {
    pr = await api('POST', '/pulls', { title: `${verb} ${id}`, head: branch, base, body });
  }
  if (kind === 'correction') {
    if (form.post) await api('POST', `/issues/${pr.number}/labels`, { labels: [BLUESKY_LABEL] });
    else await api('DELETE', `/issues/${pr.number}/labels/${BLUESKY_LABEL}`).catch(() => {});
  }
  await api('DELETE', `/issues/${issueNumber}/labels/${MANUAL_ARCHIVE_LABEL}`).catch(() => {});
  await comment(`Approved as \`${id}\`: ${pr.html_url}. Merge it to publish.`);
  log(`Opened ${pr.html_url}`);
  return { ok: true, id, branch, pr: pr.number };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const repo = env.GITHUB_REPOSITORY;
  const api = makeApi({ token: env.GITHUB_TOKEN, repo, apiUrl: env.GITHUB_API_URL });
  run({
    api,
    issueNumber: Number(env.ISSUE_NUMBER),
    approver: env.APPROVER,
    owner: repo.split('/')[0],
    city: env.CITY || 'ottawa',
    base: env.BASE_BRANCH || 'main',
  }).then((r) => {
    if (!r.ok && !r.ignored) process.exitCode = 1;
  }).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
