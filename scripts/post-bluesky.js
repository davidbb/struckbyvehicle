#!/usr/bin/env node
// Run by .github/workflows/post-bluesky.yml after a change to a city's data file
// lands on main. Compares the file with the version before the push and posts to
// Bluesky:
//   - every incident that newly appears on the site (added, or verified), and
//   - a reply under the incident's post for a correction whose merged pull
//     request has the post-to-bluesky label. Other updates post nothing.
// Unverified and retracted entries are never posted. Old incidents are never
// posted in bulk: a push with more than MAX_POSTS posts is skipped. Incidents
// dated more than MAX_AGE_DAYS ago (late finds) aren't posted either.
//
// Each post carries a link card with the site's preview image (this year's
// people killed and injured), drawn fresh from the data being posted.
// Talks to Bluesky through its plain HTTP (XRPC) API with fetch.
//
// Env: BLUESKY_HANDLE, BLUESKY_APP_PASSWORD (without them it only prints what it
// would post), GITHUB_TOKEN, GITHUB_REPOSITORY, BEFORE and AFTER (commit SHAs of
// the push), or IDS (comma-separated incident IDs to post as new, for a run by
// hand). Optional: CITY (default ottawa), DRY_RUN=true, GITHUB_API_URL.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatDate, incidentIdsFrom, incidentPermalink, todayInTimeZone } from '../assets/incidents.js';
// Static imports are Node built-ins and assets/ only. The card image is drawn
// by ./preview-image.js, loaded only when needed; without it, posts go out
// with no card.

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_POSTS = 5;
// A new incident dated more than this many days ago is old news and isn't
// posted. A run by hand can still post it.
export const MAX_AGE_DAYS = 30;
// A merged pull request with this label has its correction posted. The approval
// workflow adds it when the correction form's Bluesky box is ticked.
export const BLUESKY_LABEL = 'post-to-bluesky';
const MAX_GRAPHEMES = 300; // Bluesky's limit for a post
const SITE = 'https://struckbyvehicle.ca';
const CITY_NAMES = { ottawa: 'Ottawa' };

const shown = (i) => i && !i.status;

/**
 * Incidents that newly appear on the site (added, or no longer unverified), and
 * shown incidents whose entry changed in any way.
 */
export function diffIncidents(before, after) {
  const old = new Map((before || []).map((i) => [i.id, i]));
  const added = [];
  const updated = [];
  for (const inc of after || []) {
    if (!shown(inc)) continue;
    const prev = old.get(inc.id);
    if (!shown(prev)) added.push(inc);
    else if (JSON.stringify(prev) !== JSON.stringify(inc)) updated.push(inc);
  }
  return { added, updated };
}

const NOUNS = {
  pedestrian: ['a pedestrian', 'pedestrians'],
  cyclist: ['a cyclist', 'cyclists'],
  e_bike: ['an e-bike rider', 'e-bike riders'],
  micromobility: ['an e-scooter or moped rider', 'e-scooter or moped riders'],
  mobility_device: ['a person using a mobility device', 'people using mobility devices'],
  unknown: ['a person', 'people'],
};

// "A driver" or, when the vehicle is known, "An SUV driver".
const DRIVERS = {
  car: 'A car driver', suv: 'An SUV driver', pickup: 'A pickup driver', van: 'A van driver', truck: 'A truck driver',
  bus: 'A bus driver', school_bus: 'A school bus driver', train: 'A train operator', motorcycle: 'A motorcycle rider',
};

/** One sentence with the driver as the actor, from the structured fields. */
export function describe(inc) {
  const sentence = describeWith(inc);
  return DRIVERS[inc.vehicle_type] ? sentence.replace(/^A driver/, DRIVERS[inc.vehicle_type]) : sentence;
}

function describeWith(inc) {
  const [one, many] = NOUNS[inc.mode] || NOUNS.unknown;
  const n = inc.count || 1;
  if (n === 1) {
    if (inc.severity === 'killed') return `A driver struck and killed ${one}.`;
    if (inc.severity === 'serious') return `A driver struck ${one}, who was seriously injured.`;
    return `A driver struck ${one}.`;
  }
  const killed = inc.killed || 0;
  if (inc.severity === 'killed' && killed >= n) return `A driver struck and killed ${n} ${many}.`;
  if (inc.severity === 'killed' && killed) return `A driver struck ${n} ${many}, killing ${killed}.`;
  if (inc.severity === 'serious' && inc.serious >= n) return `A driver struck ${n} ${many}, seriously injuring all of them.`;
  if (inc.severity === 'serious' && inc.serious) return `A driver struck ${n} ${many}, seriously injuring ${inc.serious}.`;
  if (inc.severity === 'serious') return `A driver struck ${n} ${many}, seriously injuring at least one.`;
  return `A driver struck ${n} ${many}.`;
}

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const graphemes = (s) => [...segmenter.segment(s)].length;

/** Shortens text to max graphemes: whole sentences if any fit, else whole words and "…". */
function clip(text, max) {
  const parts = [...segmenter.segment(text)].map((x) => x.segment);
  if (parts.length <= max) return text;
  const room = parts.slice(0, max - 1).join('');
  const sentence = room.match(/^.*[.!?](?=\s)/s);
  if (sentence) return sentence[0];
  return `${room.replace(/\s+\S*$/, '').trimEnd()}…`;
}

/**
 * The post for an incident: { text, facets }. kind is "new" or "update"; an
 * update uses the correction's "What changed" note when there is one.
 */
export function buildPost(inc, { kind = 'new', note = '', city = 'ottawa' } = {}) {
  const url = incidentPermalink(`${SITE}/${city}/`, inc.id);
  const shownUrl = url.replace(/^https:\/\//, '');
  const where = [formatDate(inc.date), inc.location, CITY_NAMES[city] || city].filter(Boolean).join(', ');
  const body = kind === 'update'
    ? `Update: ${note || inc.notes || describe(inc)}`
    : (inc.notes || describe(inc));
  const tail = `\n\n${where}\n${shownUrl}`;
  const text = clip(body, MAX_GRAPHEMES - graphemes(tail)) + tail;
  // Facet offsets are UTF-8 byte positions.
  const byteStart = Buffer.byteLength(text.slice(0, text.length - shownUrl.length));
  const facets = [{
    index: { byteStart, byteEnd: byteStart + Buffer.byteLength(shownUrl) },
    features: [{ $type: 'app.bsky.richtext.facet#link', uri: url }],
  }];
  return { text, facets, url };
}

/**
 * Waits until the live site serves the data being posted, so a link followed
 * right away doesn't land on "no incident with this ID". Gives up after ~10 min
 * and posts anyway.
 */
export async function waitForSite(posts, city, { fetchImpl = fetch, tries = 20, delayMs = 30_000, log = console.log } = {}) {
  const want = posts.map((p) => JSON.stringify(p.incident));
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchImpl(`${SITE}/data/${city}.json`, { cache: 'no-store' });
      const live = new Set((await res.json()).map((x) => JSON.stringify(x)));
      if (want.every((w) => live.has(w))) return true;
    } catch { /* try again */ }
    if (i < tries - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  log('::warning::The site still serves older data; posting anyway.');
  return false;
}

/** The "**What changed:** ..." line an approval pull request carries. */
export function whatChanged(prBody) {
  const m = String(prBody || '').match(/^\*\*What changed:\*\* (.+)$/m);
  return m ? m[1].trim() : '';
}

/** A tiny Bluesky client over XRPC. */
export async function blueskyLogin({ handle, password, service = 'https://bsky.social', fetchImpl = fetch }) {
  const call = async (base, method, nsid, { token, query, body, bytes, contentType } = {}) => {
    const qs = query ? `?${new URLSearchParams(query)}` : '';
    const res = await fetchImpl(`${base}/xrpc/${nsid}${qs}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(bytes ? { 'Content-Type': contentType } : {}),
      },
      body: bytes || (body ? JSON.stringify(body) : undefined),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Bluesky ${nsid}: ${res.status} ${json?.message || json?.error || ''}`);
    return json;
  };
  const session = await call(service, 'POST', 'com.atproto.server.createSession', {
    body: { identifier: handle, password },
  });
  const pds = session.didDoc?.service?.find((s) => s.id === '#atproto_pds')?.serviceEndpoint || service;
  const token = session.accessJwt;
  const did = session.did;
  return {
    did,
    /** Our own recent posts, newest first: [{ uri, cid, record }]. */
    async recentPosts(pages = 3) {
      const out = [];
      let cursor;
      for (let i = 0; i < pages; i++) {
        const res = await call(pds, 'GET', 'app.bsky.feed.getAuthorFeed', {
          token, query: { actor: did, limit: '100', filter: 'posts_with_replies', ...(cursor ? { cursor } : {}) },
        });
        for (const item of res.feed || []) {
          if (!item.reason && item.post?.author?.did === did) out.push(item.post);
        }
        cursor = res.cursor;
        if (!cursor) break;
      }
      return out;
    },
    /** Uploads an image; returns the blob reference a post's embed needs. */
    async uploadBlob(bytes, contentType = 'image/png') {
      return (await call(pds, 'POST', 'com.atproto.repo.uploadBlob', { token, bytes, contentType })).blob;
    },
    async post({ text, facets, reply, embed }) {
      return call(pds, 'POST', 'com.atproto.repo.createRecord', {
        token,
        body: {
          repo: did,
          collection: 'app.bsky.feed.post',
          record: {
            $type: 'app.bsky.feed.post', text, facets, langs: ['en'], createdAt: new Date().toISOString(), ...(reply ? { reply } : {}), ...(embed ? { embed } : {}),
          },
        },
      });
    },
  };
}

/** Our posts that link to url (in the text or the card), newest first. */
export function postsFor(posts, url) {
  return posts.filter((p) => p.record?.embed?.external?.uri === url
    || (p.record?.facets || []).some((f) => (f.features || []).some((x) => x.uri === url)));
}

/** The link card under a post: the incident's permalink with the preview image. */
export function linkCard(inc, { url, city = 'ottawa', thumb }) {
  const name = CITY_NAMES[city] || city;
  return {
    $type: 'app.bsky.embed.external',
    external: {
      uri: url,
      title: `Struck by Vehicle: ${name}`,
      description: [formatDate(inc.date), inc.location].filter(Boolean).join(', '),
      ...(thumb ? { thumb } : {}),
    },
  };
}

/** The preview image for the data being posted, as PNG bytes. */
export async function drawCardImage(data, city, today = todayInTimeZone()) {
  const p = await import('./preview-image.js');
  return p.renderPng(p.previewSvg(p.previewFacts(data, { city, today })));
}

/**
 * Where a reply about an incident goes: under its first post (root), after the
 * newest post about it (parent). Null when it was never posted.
 */
export function replyRef(matches) {
  if (!matches.length) return null;
  const ref = (p) => ({ uri: p.uri, cid: p.cid });
  const first = matches[matches.length - 1];
  const root = first.record?.reply?.root || ref(first);
  return { root, parent: ref(matches[0]) };
}

/** The YYYY-MM-DD date `days` days before `today` (also YYYY-MM-DD). */
export function daysBefore(today, days) {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** True when an incident is too old to post as new. A month-only date counts as its last day. */
export function tooOld(incident, today = todayInTimeZone()) {
  const date = incident.date.length === 7 ? `${incident.date}-31` : incident.date;
  return date < daysBefore(today, MAX_AGE_DAYS);
}

/** Works out the posts for a push. Returns [{ incident, kind, note }]. */
export async function plan({ api, before, after, data, ids, city = 'ottawa', today = todayInTimeZone(), log = () => {} }) {
  if (ids) {
    const want = incidentIdsFrom(ids);
    return want.map((id) => {
      const incident = data.find((i) => i.id === id);
      if (!shown(incident)) throw new Error(`${id} isn't a published incident.`);
      return { incident, kind: 'new' };
    });
  }
  if (!before || /^0+$/.test(before)) return [];
  const path = `data/${city}.json`;
  let old;
  try {
    old = await api('GET', `/contents/${path}?ref=${before}`, undefined, { raw: true });
  } catch (err) {
    if (err.status === 404) old = [];
    else throw err;
  }
  const { added, updated } = diffIncidents(old, data);
  const out = [];
  for (const incident of added) {
    if (tooOld(incident, today)) log(`${incident.id} is dated ${incident.date}, more than ${MAX_AGE_DAYS} days ago, so it isn't posted. Post it by hand from the Actions tab if wanted.`);
    else out.push({ incident, kind: 'new' });
  }
  if (updated.length) {
    // Pull requests merged in this push that asked for their update to be posted.
    const { commits = [] } = await api('GET', `/compare/${before}...${after}`);
    const notes = new Map(); // incident id -> "What changed"
    for (const c of commits.slice(-30)) {
      for (const pr of await api('GET', `/commits/${c.sha}/pulls`)) {
        if (!pr.merged_at || !(pr.labels || []).some((l) => l.name === BLUESKY_LABEL)) continue;
        const id = (pr.title.match(/^Correct (\S+)/) || [])[1];
        for (const inc of updated) {
          if (id ? inc.id === id : true) notes.set(inc.id, whatChanged(pr.body));
        }
      }
    }
    for (const incident of updated) {
      if (notes.has(incident.id)) out.push({ incident, kind: 'update', note: notes.get(incident.id) });
    }
  }
  return out;
}

export async function run({
  api, before, after, ids, city = 'ottawa', dryRun = false, login = null, log = console.log, waitSite = waitForSite,
  today = todayInTimeZone(),
  drawImage = drawCardImage,
  readData = () => JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8')),
}) {
  const data = readData();
  const posts = await plan({ api, before, after, data, ids, city, today, log });
  if (!posts.length) {
    log('Nothing to post.');
    return { posted: [] };
  }
  if (posts.length > MAX_POSTS && !ids) {
    log(`::warning::${posts.length} posts in one push is more than ${MAX_POSTS}, so none were made (this looks like a bulk import). Post any by hand from the Actions tab with their IDs.`);
    return { posted: [], skipped: posts.length };
  }
  const client = dryRun || !login ? null : await login();
  if (client) await waitSite(posts, city, { log });
  const recent = client ? await client.recentPosts() : [];
  // One image for the whole run; any problem means posts go out without it.
  let thumb;
  try {
    const png = await drawImage(data, city);
    if (client) thumb = await client.uploadBlob(png, 'image/png');
    log(`Card image: ${png.length} bytes.`);
  } catch (err) {
    log(`::warning::No card image (${err.message}); posting without one.`);
  }
  const posted = [];
  for (const { incident, kind, note } of posts) {
    const post = buildPost(incident, { kind, note, city });
    const earlier = postsFor(recent, post.url);
    let reply;
    if (kind === 'new' && earlier.length) {
      log(`${incident.id} was already posted; skipping.`);
      continue;
    }
    if (kind === 'update') reply = replyRef(earlier) || undefined; // never posted: post on its own
    log(`${dryRun || !client ? '[dry run] ' : ''}${kind} ${incident.id}${reply ? ' (reply)' : ''}:\n${post.text}\n`);
    if (client) {
      const embed = linkCard(incident, { url: post.url, city, thumb });
      const res = await client.post({ ...post, reply, embed });
      // Later posts in this run can reply to this one.
      recent.unshift({ uri: res.uri, cid: res.cid, record: { facets: post.facets, ...(reply ? { reply } : {}) } });
    }
    posted.push({ id: incident.id, kind, reply: Boolean(reply) });
  }
  return { posted };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const apiUrl = env.GITHUB_API_URL || 'https://api.github.com';
  // GET-only GitHub client; raw returns a file's contents parsed as JSON.
  const api = async (method, path, body, { raw } = {}) => {
    const res = await fetch(`${apiUrl}/repos/${env.GITHUB_REPOSITORY}${path}`, {
      method,
      headers: {
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status}`), { status: res.status });
    return res.json();
  };
  const haveLogin = Boolean(env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD);
  if (!haveLogin) console.log('BLUESKY_HANDLE or BLUESKY_APP_PASSWORD is not set, so this is a dry run.');
  run({
    api,
    before: env.BEFORE,
    after: env.AFTER,
    ids: env.IDS,
    city: env.CITY || 'ottawa',
    dryRun: env.DRY_RUN === 'true' || !haveLogin,
    login: () => blueskyLogin({ handle: env.BLUESKY_HANDLE.replace(/^@/, ''), password: env.BLUESKY_APP_PASSWORD }),
  }).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
