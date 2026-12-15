// Turns a "Report an incident" or "Correct an incident" issue form into a change
// to a city's incidents file. Pure functions only: no network, no file access.
// scripts/approve-issue.js does the GitHub and Wayback calls around them.

// What GitHub writes for a blank text field, and for a dropdown left unpicked.
const NO_RESPONSE = new Set(['_No response_', 'None']);

/** Splits an issue-form body into { "Heading": "value" }. Blank answers become ''. */
export function parseIssueForm(body) {
  const fields = {};
  const parts = String(body || '').replace(/\r\n/g, '\n').split(/^### /m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const label = (nl === -1 ? part : part.slice(0, nl)).trim();
    let value = nl === -1 ? '' : part.slice(nl + 1).trim();
    if (NO_RESPONSE.has(value)) value = '';
    fields[label] = value;
  }
  return fields;
}

/** "report", "correction", or null when the body isn't one of our forms. */
export function formKind(fields) {
  if ('Incident ID' in fields) return 'correction';
  if ('Source URL' in fields) return 'report';
  return null;
}

/** Ticked boxes of a checkboxes field, by label. */
function ticked(value) {
  return (value || '').split('\n')
    .map((l) => l.match(/^- \[[xX]\] (.+)$/))
    .filter(Boolean)
    .map((m) => m[1].trim());
}

const MODES = {
  pedestrian: 'pedestrian',
  cyclist: 'cyclist',
  micromobility: 'micromobility',
  mobility: 'mobility_device',
  mobility_device: 'mobility_device',
  unknown: 'unknown',
};

const URL_RE = /^https?:\/\/\S+$/;
const ARCHIVE_RE = /^https:\/\/web\.archive\.org\/web\/\S+$/;

/** Accepts "45.4153, -75.6881" or a map link containing the pair. Rounds to 3 decimals. */
export function parseCoordinates(text) {
  const m = String(text).match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const round = (n) => Math.round(Number(n) * 1000) / 1000;
  return { lat: round(m[1]), lng: round(m[2]) };
}

function parseSourceLines(text, errors) {
  const out = [];
  for (const line of (text || '').split('\n').map((l) => l.replace(/^[-*]\s+/, '').trim()).filter(Boolean)) {
    const [url, archive, ...rest] = line.split(/\s+/);
    if (!URL_RE.test(url) || rest.length) {
      errors.push(`"${line}" in More sources isn't a link (one link per line, optionally followed by its archive link).`);
      continue;
    }
    if (archive && !ARCHIVE_RE.test(archive)) {
      errors.push(`The archive link after ${url} must be a https://web.archive.org/web/... snapshot.`);
      continue;
    }
    out.push({ url, archive: archive || null });
  }
  return out;
}

/**
 * Reads the form fields into a list of field changes. Sources come back with
 * archive: null when the form didn't give one, for the caller to fill in.
 */
export function readForm(fields, kind) {
  const errors = [];
  const set = {};
  const sources = [];

  const source = fields['Source URL'] || fields['Add a source URL'] || '';
  const archive = fields['Archive URL'] || '';
  if (source) {
    if (!URL_RE.test(source)) errors.push(`The source URL "${source}" isn't a link.`);
    else if (archive && !ARCHIVE_RE.test(archive)) errors.push('The archive URL must be a https://web.archive.org/web/... snapshot.');
    else sources.push({ url: source, archive: archive || null });
  } else if (archive) {
    errors.push('An archive URL was given without a source URL.');
  } else if (kind === 'report') {
    errors.push('A source URL is required.');
  }
  sources.push(...parseSourceLines(fields['More sources'], errors));
  // The feed scanner can only give Google News redirect links for stories it
  // finds through Google News. They aren't a source, so ask for the outlet's own.
  for (const s of sources) {
    if (/^https?:\/\/news\.google\.com\//i.test(s.url)) {
      errors.push(`${s.url} is a Google News link. Open it and paste the outlet's own link instead.`);
    }
  }

  const date = fields.Date;
  if (date) {
    if (/^\d{4}-\d{2}(-\d{2})?$/.test(date)) set.date = date;
    else errors.push(`The date "${date}" must be YYYY-MM-DD, or YYYY-MM when only the month is known.`);
  }

  const modeText = fields['Person struck was'];
  if (modeText) {
    const mode = MODES[modeText.split(/[\s(]/)[0].toLowerCase()];
    if (mode) set.mode = mode;
    else errors.push(`Unknown mode "${modeText}".`);
  }

  if (fields.Location) set.location = fields.Location.replace(/\s+/g, ' ');

  if (fields.Coordinates) {
    const c = parseCoordinates(fields.Coordinates);
    if (c) Object.assign(set, c);
    else errors.push(`Couldn't find a latitude and longitude in "${fields.Coordinates}". Use the form 45.415, -75.688.`);
  }

  if (fields.Severity) set.severity = fields.Severity.toLowerCase();

  const countText = fields['People struck'];
  if (countText) {
    const n = Number(countText);
    if (!Number.isInteger(n) || n < 1) errors.push(`"People struck" must be a whole number, not "${countText}".`);
    else if (n > 1) set.count = n;
    else set.count = undefined; // one person is the default, so "1" removes the field
  }

  const killedText = fields['People killed'];
  if (killedText) {
    const n = Number(killedText);
    if (!Number.isInteger(n) || n < 1) errors.push(`"People killed" must be a whole number, not "${killedText}".`);
    else set.killed = n;
  }

  const notes = fields.Notes ?? fields['Replace notes'];
  if (notes) set.notes = notes.replace(/\s+/g, ' ');

  let status;
  const statusText = fields['Source type'] || fields.Status || '';
  if (/^unverified/i.test(statusText)) status = 'unverified';
  else if (/^retracted/i.test(statusText)) status = 'retracted';
  else if (/^(verified|published)/i.test(statusText)) status = null;

  const clear = ticked(fields['Remove fields']);
  const id = incidentIdFrom(fields['Incident ID']);
  const note = (fields['What changed'] || '').replace(/\s+/g, ' ');
  // Corrections can opt in to a Bluesky reply; new incidents are always posted.
  const post = ticked(fields.Bluesky).length > 0;
  if (kind === 'correction' && !id) errors.push('The incident ID is required.');
  if (kind === 'correction' && !note) errors.push('"What changed" is required: it goes in the pull request and commit message.');

  return { errors, set, sources, status, clear, id, note, post };
}

/**
 * The incident ID as typed, or pulled from a link copied off the site, such as
 * https://struckbyvehicle.ca/ottawa/#ott-2026-12-14-c or .../ottawa/map/#ott-...
 * Anything up to the last "#" is dropped, with stray spaces and slashes.
 */
export function incidentIdFrom(text) {
  let id = (text || '').replace(/\s+/g, '').toLowerCase();
  const hash = id.lastIndexOf('#');
  if (hash >= 0) id = id.slice(hash + 1);
  try { id = decodeURIComponent(id); } catch { /* keep as typed */ }
  return id.replace(/^\/+|\/+$/g, '');
}

/** a, b, ..., z, aa, ab, ... */
export function letterSuffix(n) {
  let s = '';
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s;
  return s;
}

/** First free id for a date: <prefix>-<date>-a, then -b and so on. */
export function nextId(prefix, date, takenIds) {
  const taken = new Set(takenIds);
  for (let i = 0; ; i++) {
    const id = `${prefix}-${date}-${letterSuffix(i)}`;
    if (!taken.has(id)) return id;
  }
}

// Field order in the file, so entries read the same way everywhere.
const ORDER = ['id', 'date', 'mode', 'location', 'lat', 'lng', 'severity', 'count', 'killed', 'notes', 'updated', 'status', 'sources'];

function ordered(inc) {
  const out = {};
  for (const k of ORDER) if (inc[k] !== undefined) out[k] = inc[k];
  return out;
}

/** Inserts keeping the file in date order (oldest first); same-day entries go after existing ones. */
function insertByDate(data, inc) {
  let at = data.length;
  while (at > 0 && data[at - 1].date > inc.date) at--;
  return [...data.slice(0, at), inc, ...data.slice(at)];
}

const placeKey = (location) => (location || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The existing incident that the new one duplicates through a shared source, or
 * undefined. A roundup story can describe several separate incidents, so a shared
 * source is fine when both entries have a location and the locations differ.
 */
function sourceOwner(data, url, set) {
  return data.find((d) => (d.sources || []).some((s) => s.url === url)
    && (!placeKey(d.location) || !placeKey(set.location) || placeKey(d.location) === placeKey(set.location)
      || (set.lat !== undefined && d.lat === set.lat && d.lng === set.lng)));
}

/**
 * Builds a new incident. `form` is readForm's result with every source's archive
 * filled in. Returns { errors } or { data, incident }.
 */
export function addIncident(data, form, { prefix, takenIds = [] }) {
  const errors = [];
  if (!form.set.date) errors.push('The date is required before approval. Edit the issue, fill in Date, and add the label again.');
  for (const s of form.sources) {
    const owner = sourceOwner(data, s.url, form.set);
    if (owner) {
      errors.push(`${s.url} is already a source of ${owner.id}${owner.location ? ` (${owner.location})` : ''}. `
        + 'Close this issue as a duplicate, or use a correction. If the story describes a separate incident, fill in its location (different from the other entry\'s).');
    }
  }
  if (errors.length) return { errors };

  const id = nextId(prefix, form.set.date, [...data.map((d) => d.id), ...takenIds]);
  const incident = ordered({
    mode: 'unknown',
    ...form.set,
    id,
    status: form.status || undefined,
    sources: form.sources.length ? form.sources : undefined,
  });
  return { data: insertByDate(data, incident), incident };
}

const CLEARABLE = {
  Location: ['location'],
  Coordinates: ['lat', 'lng'],
  Severity: ['severity'],
  'People struck': ['count', 'killed'],
  Notes: ['notes'],
};

/** Applies a correction in place (same position in the file). Returns { errors } or { data, incident }. */
export function correctIncident(data, form, { today }) {
  const index = data.findIndex((d) => d.id === form.id);
  if (index === -1) return { errors: [`No incident has the ID "${form.id}".`] };

  const inc = { ...data[index] };
  for (const label of form.clear) for (const key of CLEARABLE[label] || []) delete inc[key];
  for (const [k, v] of Object.entries(form.set)) {
    if (v === undefined) delete inc[k];
    else inc[k] = v;
  }
  if (form.status === null) delete inc.status;
  else if (form.status) inc.status = form.status;

  const sources = [...(inc.sources || [])];
  for (const s of form.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
  if (sources.length) inc.sources = sources;

  // "What changed" goes only in the pull request and commit message; the site
  // links to the incident's pull requests for its history.
  inc.updated = today;

  const incident = ordered(inc);
  const next = [...data];
  next[index] = incident;
  return { data: next, incident };
}

/**
 * The entry from config/manual-archive.json that covers url's site (the domain or
 * any subdomain of it), or null. Those sites block automatic Wayback snapshots.
 */
export function manualArchiveSite(url, sites) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
  return sites.find((s) => host === s.domain || host.endsWith(`.${s.domain}`)) || null;
}

/** Serialises a city file the way it's stored in the repository. */
export function formatData(data) {
  return `${JSON.stringify(data, null, 2)}\n`;
}
