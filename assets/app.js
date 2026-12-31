import {
  todayInTimeZone, publishedIncidents, sortNewestFirst, daysSinceLast,
  formatDate, yearTotals, sameDateLastYear, MODE_LABELS, SEVERITY_LABELS, incidentFacts, sourceLabel,
  linkedIncident, hiddenIncidentMessage, incidentPermalink, historyUrl, groupSources,
} from './incidents.js';

const INITIAL_LIMIT = 25;

const app = document.getElementById('app');
const daysEl = document.getElementById('days-since');
const labelEl = document.getElementById('counter-label');
const lastEl = document.getElementById('last-incident');
const statusEl = document.getElementById('status');
const listEl = document.getElementById('incident-list');
const showAllBtn = document.getElementById('show-all');
const city = app.dataset.city;
const trackingYear = Number(app.dataset.trackingYear);
const yearTotalsEl = document.getElementById('year-totals');
const yearPreviousEl = document.getElementById('year-previous');
const yearNoteEl = document.getElementById('year-note');
const linkNoticeEl = document.getElementById('link-notice');

let incidents = [];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(href, text, label) {
  const a = el('a', null, text);
  a.href = href;
  a.rel = 'noopener noreferrer';
  if (label) a.setAttribute('aria-label', label);
  return a;
}

/** "Updated <date>", linking to the pull requests that changed the incident. */
function updatedLine(incident) {
  const p = el('p', 'incident-updated');
  const text = `Updated ${formatDate(incident.updated)}`;
  p.append(link(historyUrl(incident.id), text, `${text}: change history on GitHub`));
  return p;
}

function people(n) {
  return n === 1 ? '1 person' : `${n} people`;
}

function renderYearTotals(today) {
  const year = Number(today.slice(0, 4));
  const current = yearTotals(incidents, year);
  // Compare with last year only when last year was fully tracked.
  const hasLastYear = Number.isInteger(trackingYear) && year - 1 >= trackingYear;
  const soFar = hasLastYear ? yearTotals(incidents, year - 1, sameDateLastYear(today)) : null;

  for (const key of ['killed', 'injured']) {
    document.getElementById(`${key}-count`).textContent = String(current[key]);
    document.getElementById(`${key}-sub`).textContent = `walking or riding in ${year} so far`;
    const compare = document.getElementById(`${key}-compare`);
    compare.hidden = !soFar;
    if (soFar) compare.textContent = `${soFar[key]} by this date in ${year - 1}`;
  }

  yearPreviousEl.hidden = !hasLastYear;
  if (hasLastYear) {
    const last = yearTotals(incidents, year - 1);
    yearPreviousEl.textContent = `All of ${year - 1}: ${people(last.killed)} killed, ${people(last.injured)} injured.`;
  }
  yearTotalsEl.hidden = false;
  yearNoteEl.hidden = false;
}

function renderCounter() {
  const today = todayInTimeZone();
  renderYearTotals(today);
  const days = daysSinceLast(incidents, today);
  if (days === null) {
    daysEl.hidden = true;
    labelEl.textContent = `No person struck by a vehicle in ${city} has been documented yet.`;
    lastEl.textContent = `Tracking since ${app.dataset.trackingSince}.`;
    return;
  }
  daysEl.hidden = false;
  daysEl.textContent = String(days);
  labelEl.textContent = `${days === 1 ? 'day' : 'days'} since the last documented person struck by a vehicle in ${city}`;
  const latest = sortNewestFirst(publishedIncidents(incidents))
    .find((i) => i.date.length === 10 && i.date <= today);
  lastEl.textContent = days === 0
    ? 'The most recent was today.'
    : `The most recent was on ${formatDate(latest.date)}.`;
}

function renderIncident(incident) {
  const li = el('li', 'incident');
  li.id = incident.id;

  const head = el('p', 'incident-head');
  const time = el('time', 'incident-date', formatDate(incident.date));
  time.dateTime = incident.date;
  head.append(time);
  const count = incident.count > 1 ? `${incident.count} people: ` : '';
  head.append(' ', el('span', 'incident-mode', count + (MODE_LABELS[incident.mode] || MODE_LABELS.unknown)));
  if (incident.severity && SEVERITY_LABELS[incident.severity]) {
    head.append(' ', el('span', `severity severity-${incident.severity}`, SEVERITY_LABELS[incident.severity]));
  }
  li.append(head);

  li.append(el('p', 'incident-location', incident.location || 'Location not reported'));
  const facts = incidentFacts(incident);
  if (facts.length) li.append(el('p', 'incident-facts', facts.join(' · ')));

  if (incident.notes) li.append(el('p', 'incident-notes', incident.notes));
  if (incident.updated) li.append(updatedLine(incident));

  const sources = groupSources(incident.sources);
  if (sources.length) {
    const ul = el('ul', 'incident-sources');
    ul.setAttribute('aria-label', 'Sources');
    for (const s of sources) {
      const item = el('li');
      const name = sourceLabel(s.url);
      item.append(link(s.url, name));
      s.archives.forEach((archive, i) => {
        const [text, label] = s.archives.length > 1
          ? [`snapshot ${i + 1}`, `Archived snapshot ${i + 1} of the ${name} source`]
          : ['archived', `Archived copy of the ${name} source`];
        const copy = el('span', 'source-archive', '(');
        copy.append(link(archive, text, label), ')');
        item.append(' ', copy);
      });
      if (s.changes) {
        const compare = link(s.changes, 'See what changed', `See what changed in the ${name} story, on the Wayback Machine`);
        compare.className = 'see-changes';
        const line = el('div');
        line.append(compare);
        item.append(line);
      }
      ul.append(item);
    }
    li.append(ul);
  }

  const ref = el('p', 'incident-id', 'ID ');
  ref.append(link(`#${incident.id}`, incident.id, `Link to incident ${incident.id}`));
  const copy = el('button', 'copy-link', 'Copy link');
  copy.type = 'button';
  copy.dataset.id = incident.id;
  copy.setAttribute('aria-label', `Copy link to incident ${incident.id}`);
  ref.append(' ', copy);
  li.append(ref);
  return li;
}

function renderList(showAll) {
  const shown = sortNewestFirst(publishedIncidents(incidents));
  listEl.replaceChildren();
  if (shown.length === 0) {
    statusEl.textContent = 'None yet. Incidents appear here once they are confirmed with a public source.';
    showAllBtn.hidden = true;
    return;
  }
  const visible = showAll ? shown : shown.slice(0, INITIAL_LIMIT);
  listEl.append(...visible.map(renderIncident));
  statusEl.textContent = visible.length < shown.length
    ? `Showing the ${visible.length} most recent of ${shown.length} documented incidents.`
    : `${shown.length} documented ${shown.length === 1 ? 'incident' : 'incidents'}.`;
  showAllBtn.hidden = visible.length >= shown.length;
  showAllBtn.textContent = `Show all ${shown.length} incidents`;
}

// ---- Links to one incident (#ott-2026-11-10-a) ---------------------------

function showLinkNotice(message) {
  linkNoticeEl.textContent = message;
  linkNoticeEl.hidden = !message;
}

/** Scroll to and highlight the incident named in the URL fragment, if any. */
function goToLinkedIncident() {
  for (const node of listEl.querySelectorAll('.is-linked')) node.classList.remove('is-linked');
  const target = linkedIncident(incidents, window.location.hash);
  if (!target) {
    showLinkNotice('');
    return;
  }
  if (target.state !== 'published') {
    showLinkNotice(hiddenIncidentMessage(target));
    linkNoticeEl.scrollIntoView({ block: 'center' });
    return;
  }
  showLinkNotice('');
  // Older incidents are only rendered once the full list is shown.
  if (!document.getElementById(target.id)) renderList(true);
  const item = document.getElementById(target.id);
  if (!item) return;
  item.classList.add('is-linked');
  item.tabIndex = -1;
  item.focus({ preventScroll: true });
  item.scrollIntoView({ block: 'center' });
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = el('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Copy failed');
}

listEl.addEventListener('click', async (e) => {
  const button = e.target.closest('.copy-link');
  if (!button) return;
  const url = incidentPermalink(window.location.href, button.dataset.id);
  try {
    await copyText(url);
    button.textContent = 'Copied';
  } catch {
    // No clipboard access: put the link in the address bar so it can be copied from there.
    history.replaceState(null, '', `#${button.dataset.id}`);
    goToLinkedIncident();
    button.textContent = 'Link is in the address bar';
  }
  clearTimeout(button.resetTimer);
  button.resetTimer = setTimeout(() => { button.textContent = 'Copy link'; }, 2500);
});

window.addEventListener('hashchange', () => { if (incidents.length) goToLinkedIncident(); });

showAllBtn.addEventListener('click', () => {
  renderList(true);
  // Move focus to the first newly shown incident so keyboard users keep their place.
  const next = listEl.children[INITIAL_LIMIT];
  if (next) {
    next.tabIndex = -1;
    next.focus();
  }
});

async function load() {
  try {
    const res = await fetch(app.dataset.src, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Data is not a list');
    incidents = data.filter((i) => i && typeof i.id === 'string' && typeof i.date === 'string');
  } catch (err) {
    console.error('Could not load incidents', err);
    daysEl.hidden = true;
    labelEl.textContent = 'The count could not be loaded right now.';
    lastEl.textContent = '';
    statusEl.textContent = 'The incident data could not be loaded. Please try again later.';
    return;
  }
  renderCounter();
  renderList(false);
  goToLinkedIncident();
}

// Keep the count right if the page stays open past midnight.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && incidents.length) renderCounter();
});
setInterval(() => { if (incidents.length) renderCounter(); }, 10 * 60 * 1000);

load();
