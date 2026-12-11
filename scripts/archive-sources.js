#!/usr/bin/env node
// Replaces placeholder archive links in the data files with real Wayback snapshots.
// A placeholder is any archive link without a 14-digit snapshot timestamp, such as
// https://web.archive.org/web/2026/<url>, which only looks up the nearest capture.
// Sites in config/manual-archive.json are never sent to Wayback; they are listed
// so David can save them by hand. Run by .github/workflows/archive-sources.yml.
//
// Usage: node scripts/archive-sources.js [file ...]   (defaults to every data/*.json)
// Env: GITHUB_STEP_SUMMARY (optional) receives a Markdown report.

import { readFileSync, writeFileSync, readdirSync, appendFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveFor } from './approve-issue.js';
import { manualArchiveSite, formatData } from './issue-entry.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT = /^https:\/\/web\.archive\.org\/web\/\d{14}\//;

export const isPlaceholder = (archive) => !archive || !SNAPSHOT.test(archive);

/**
 * Fills in real snapshots for one city file's parsed contents, in place.
 * Returns { archived, manual, failed, skipped }, each a list of { id, url }.
 * Links not tried before `deadline` (ms since epoch) are listed as skipped.
 */
export async function archiveSources(data, {
  archive = archiveFor, manualSites = [], pauseMs = 0, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  deadline = Infinity, now = Date.now,
} = {}) {
  const report = { archived: [], manual: [], failed: [], skipped: [] };
  const done = new Map(); // one Wayback request per URL, even if several entries cite it
  for (const inc of data) {
    for (const s of inc.sources || []) {
      if (!isPlaceholder(s.archive)) continue;
      const item = { id: inc.id, url: s.url };
      if (manualArchiveSite(s.url, manualSites)) {
        report.manual.push(item);
        continue;
      }
      if (!done.has(s.url) && now() >= deadline) {
        report.skipped.push(item); // out of time: the next run picks these up
        continue;
      }
      if (!done.has(s.url)) {
        if (done.size && pauseMs) await sleep(pauseMs); // stay under Save Page Now's rate limit
        done.set(s.url, await archive(s.url));
      }
      const snap = done.get(s.url);
      if (snap && SNAPSHOT.test(snap)) {
        s.archive = snap;
        report.archived.push(item);
      } else {
        report.failed.push(item);
      }
    }
  }
  return report;
}

function markdown(file, r) {
  const list = (items) => items.map((i) => `- \`${i.id}\`: ${i.url}`).join('\n');
  const parts = [`### ${file}`, `Archived ${r.archived.length} source links.`];
  if (r.manual.length) parts.push(`**Manual archive needed** (site blocks Wayback; label: needs-manual-archive):\n\n${list(r.manual)}`);
  if (r.skipped.length) parts.push(`**Out of time** for ${r.skipped.length} links. The snapshots so far are committed; run this workflow again to continue.`);
  if (r.failed.length) parts.push(`**Wayback couldn't archive these.** Save them at https://web.archive.org/save, or run this workflow again later:\n\n${list(r.failed)}`);
  return `${parts.join('\n\n')}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const manualSites = JSON.parse(readFileSync(join(root, 'config', 'manual-archive.json'), 'utf8'));
  const files = process.argv.slice(2).length
    ? process.argv.slice(2)
    : readdirSync(join(root, 'data')).filter((f) => f.endsWith('.json')).map((f) => join(root, 'data', f));
  // Stop asking Wayback before the job's time limit, so the snapshots made so far
  // still get committed. ARCHIVE_MINUTES defaults to 40.
  const deadline = Date.now() + Number(process.env.ARCHIVE_MINUTES || 40) * 60_000;
  for (const file of files) {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const report = await archiveSources(data, { manualSites, pauseMs: 6000, deadline });
    if (report.archived.length) writeFileSync(file, formatData(data));
    const md = markdown(relative(root, file), report);
    console.log(md);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  }
}
