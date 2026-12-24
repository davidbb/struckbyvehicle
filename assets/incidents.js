// Pure functions shared by the site and the Node tests. No DOM access here.

export const TIME_ZONE = 'America/Toronto';

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's calendar date in Ottawa as YYYY-MM-DD. */
export function todayInTimeZone(now = new Date(), timeZone = TIME_ZONE) {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Entries shown on the site: not unverified, not retracted. */
export function publishedIncidents(incidents) {
  if (!Array.isArray(incidents)) return [];
  return incidents.filter((i) => i && !i.status);
}

/** Newest first. Month-only dates sort as the start of their month; ties break on id. */
export function sortNewestFirst(incidents) {
  return [...incidents].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

function dayNumber(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

/**
 * Days since the most recent published incident with a full date, or null
 * when there is none. Month-only dates are ignored. Never negative.
 */
export function daysSinceLast(incidents, today) {
  const dated = publishedIncidents(incidents)
    .map((i) => i.date)
    .filter((d) => typeof d === 'string' && FULL_DATE.test(d) && d <= today);
  if (dated.length === 0) return null;
  const latest = dated.reduce((a, b) => (a > b ? a : b));
  return Math.max(0, Math.round(dayNumber(today) - dayNumber(latest)));
}

/**
 * People killed and injured among published incidents in one year. Counts
 * people, not incidents. "Injured" is everyone struck who didn't die, including
 * entries whose severity wasn't reported. With `through` (YYYY-MM-DD), only
 * incidents up to that date count; month-only dates count once their month has
 * ended. Without it, month-only dates count toward their year.
 */
export function yearTotals(incidents, year, through) {
  const prefix = `${year}-`;
  let killed = 0;
  let injured = 0;
  for (const i of publishedIncidents(incidents)) {
    if (typeof i.date !== 'string' || !i.date.startsWith(prefix)) continue;
    if (through) {
      const inRange = FULL_DATE.test(i.date) ? i.date <= through : i.date < through.slice(0, 7);
      if (!inRange) continue;
    }
    const people = peopleStruck(i);
    killed += people.killed;
    injured += people.injured;
  }
  return { killed, injured };
}

/**
 * How many people one incident counts: killed is `killed` (or 1 when severity
 * is killed and one person was struck); injured is everyone else struck,
 * whatever the reported severity, including none.
 */
export function peopleStruck(incident) {
  const people = Number.isInteger(incident.count) && incident.count > 1 ? incident.count : 1;
  let killed = 0;
  if (incident.severity === 'killed') {
    killed = Number.isInteger(incident.killed) ? Math.min(Math.max(incident.killed, 1), people) : 1;
  }
  return { people, killed, injured: people - killed };
}

/** The same calendar date one year earlier (Feb 29 becomes Feb 28). */
export function sameDateLastYear(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const day = m === 2 && d === 29 ? 28 : d;
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/** "December 9, 2026", or "February 2026" for month-only dates. */
export function formatDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const month = MONTHS[m - 1];
  return d ? `${month} ${d}, ${y}` : `${month} ${y}`;
}

export const MODE_LABELS = {
  pedestrian: 'Pedestrian',
  cyclist: 'Cyclist',
  micromobility: 'E-scooter or e-bike rider',
  mobility_device: 'Mobility device user',
  unknown: 'Road user (type not reported)',
};

export const SEVERITY_LABELS = {
  injured: 'Injured',
  serious: 'Serious injuries',
  killed: 'Killed',
};

/** Short site name for a source link, e.g. "cbc.ca". */
export function sourceLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Source';
  }
}

/** Only http(s) links are ever rendered. */
export function isSafeUrl(url) {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

const WAYBACK_SNAPSHOT = /^https?:\/\/web\.archive\.org\/web\/(\d{14})\/(.+)$/;

/**
 * Sources with a safe link, one per URL, in listed order. A story updated in
 * place is listed in the data once per snapshot; here its `archives` are
 * together, oldest first. `changes` is the Wayback Machine page comparing the
 * oldest snapshot with the newest, or null when there are not two to compare.
 * Placeholder archives without a full timestamp can't be compared.
 */
export function groupSources(sources) {
  const byUrl = new Map();
  for (const { url, archive } of sources || []) {
    if (!isSafeUrl(url)) continue;
    if (!byUrl.has(url)) byUrl.set(url, new Set());
    if (archive && isSafeUrl(archive)) byUrl.get(url).add(archive);
  }
  return [...byUrl].map(([url, set]) => {
    const time = (archive) => archive.match(WAYBACK_SNAPSHOT)?.[1] || '';
    const archives = [...set].sort((a, b) => (time(a) < time(b) ? -1 : time(a) > time(b) ? 1 : 0));
    const dated = archives.filter(time);
    const older = dated.length ? time(dated[0]) : '';
    const [, newer, page] = dated.length ? dated.at(-1).match(WAYBACK_SNAPSHOT) : [];
    const changes = older < newer ? `https://web.archive.org/web/diff/${older}/${newer}/${page}` : null;
    return { url, archives, changes };
  });
}

const INCIDENT_ID = /^[a-z]{3}-[0-9]{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?-[a-z]+$/;

/**
 * The incident a link fragment such as "#ott-2026-11-10-a" points at, or null
 * when the fragment isn't an incident ID (e.g. "#recent"). `state` is
 * "published", "unverified", "retracted" or "missing".
 */
export function linkedIncident(incidents, hash) {
  let id;
  try {
    id = decodeURIComponent(String(hash || '').replace(/^#/, '')).trim().toLowerCase();
  } catch {
    return null;
  }
  if (!INCIDENT_ID.test(id)) return null;
  const incident = (Array.isArray(incidents) ? incidents : []).find((i) => i && i.id === id);
  if (!incident) return { id, state: 'missing' };
  if (!incident.status) return { id, state: 'published', incident };
  return { id, state: incident.status === 'retracted' ? 'retracted' : 'unverified', incident };
}

/** What to tell a visitor who followed a link to an incident that isn't shown. */
export function hiddenIncidentMessage({ id, state }) {
  if (state === 'retracted') return `Incident ${id} was retracted after it was logged, so it is no longer listed.`;
  if (state === 'unverified') return `Incident ${id} is waiting for a public source and isn't shown yet.`;
  return `There is no incident with the ID ${id}.`;
}

export const REPO_URL = 'https://github.com/davidbb/struckbyvehicle';

/**
 * GitHub search for every pull request that added or corrected an incident.
 * Their titles are "Add <id>" and "Correct <id>".
 */
export function historyUrl(id, repoUrl = REPO_URL) {
  return `${repoUrl}/pulls?q=${encodeURIComponent(`is:pr in:title "${id}"`)}`;
}

/** Shareable link to one incident on a city's list page, e.g. ".../ottawa/#ott-2026-11-10-a". */
export function incidentPermalink(listPageUrl, id) {
  const url = new URL(listPageUrl);
  url.search = '';
  url.hash = id;
  return url.href;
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

/** Incident IDs or site links, separated by commas, spaces or new lines. */
export function incidentIdsFrom(text) {
  return (text || '').split(/[\s,]+/).map(incidentIdFrom).filter(Boolean);
}
