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
