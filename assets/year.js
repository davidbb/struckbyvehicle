import {
  todayInTimeZone, formatDate, MODE_LABELS,
} from './incidents.js';
import {
  incidentsInYear, unverifiedInYear, tally, byMonth, byMode, byWard, worstDay, longestGap, daysPerIncident, shareLinks,
} from './year-data.js';
import { symbolSvg } from './map-icons.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const app = document.getElementById('year-app');
const year = Number(app.dataset.year);
const city = app.dataset.city;
const statusEl = document.getElementById('status');
const contentEl = document.getElementById('year-content');
const tipEl = document.getElementById('month-tip');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(href, text) {
  const a = el('a', null, text);
  a.href = href;
  return a;
}

function set(id, text) {
  document.getElementById(id).textContent = text;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const people = (n) => plural(n, 'person', 'people');
const incidentCount = (n) => plural(n, 'incident', 'incidents');
/** "October 20", without the year. */
const dayOf = (date) => formatDate(date).replace(/, \d{4}$/, '');

/** A table row: a header cell, then one cell per number. */
function row(name, numbers) {
  const tr = el('tr');
  const th = el('th');
  th.scope = 'row';
  th.append(name);
  tr.append(th, ...numbers.map((n) => el('td', null, String(n))));
  return tr;
}

function renderShare(text) {
  const url = document.querySelector('link[rel="canonical"]').href;
  const list = document.getElementById('share-list');
  const add = (node) => {
    const li = el('li');
    li.append(node);
    list.append(li);
    return node;
  };
  for (const { name, href } of shareLinks(text, url)) {
    const a = add(el('a', 'share-button', name));
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', `Share on ${name}`);
  }
  if (navigator.clipboard && window.isSecureContext) {
    const copy = add(el('button', 'share-button', 'Copy link'));
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Could not copy';
      }
      setTimeout(() => { copy.textContent = 'Copy link'; }, 2500);
    });
  }
  // The phone's own share sheet, where there is one.
  if (navigator.share) {
    const more = add(el('button', 'share-button', 'More…'));
    more.type = 'button';
    more.addEventListener('click', () => {
      navigator.share({ title: document.title, text, url }).catch(() => { /* closed without sharing */ });
    });
  }
}

function renderSummary(incidents, today) {
  const t = tally(incidents);
  const over = today > `${year}-12-31`;
  set('year-lead', `Drivers struck ${people(t.people)} outside a vehicle in ${city}, in ${incidentCount(t.incidents)} documented with a public source.`);
  set('killed-count', String(t.killed));
  set('injured-count', String(t.injured));
  set('year-asof', over ? `All of ${year}` : `${year} so far, as of ${dayOf(today)}`);

  const every = daysPerIncident(incidents, year, today);
  set('year-average', `In ${year}, drivers struck someone every ${every} ${every === '1' ? 'day' : 'days'} on average.`);
  renderShare(`In ${year}${over ? '' : ' so far'}, drivers in ${city} killed ${people(t.killed)} and injured ${t.injured} who were walking, cycling or otherwise outside a vehicle.`);

  const facts = document.getElementById('year-facts');
  const worst = worstDay(incidents);
  if (worst && worst.people > 1) {
    facts.append(el('li', null, `The most people struck in one day was ${worst.people}, on ${dayOf(worst.date)}, in ${incidentCount(worst.incidents)}.`));
  }
  const gap = longestGap(incidents);
  if (gap) {
    facts.append(el('li', null, `The longest stretch between documented incidents was ${plural(gap.days, 'day', 'days')}, from ${dayOf(gap.from)} to ${dayOf(gap.to)}.`));
  }
}

// One square per person, killed at the bottom, so every bar can be counted.
function renderMonths(incidents, today) {
  const chart = document.getElementById('month-chart');
  const body = document.getElementById('month-table');
  byMonth(incidents).forEach((t, m) => {
    const name = MONTHS[m];
    const future = `${year}-${String(m + 1).padStart(2, '0')}` > today.slice(0, 7);
    const text = future
      ? `${name}: not yet`
      : `${name}: ${t.killed} killed, ${t.injured} injured, in ${incidentCount(t.incidents)}`;
    const col = el('button', 'month');
    col.type = 'button';
    col.setAttribute('aria-label', text);
    const stack = el('span', 'month-stack');
    for (let i = 0; i < t.people; i += 1) {
      stack.append(el('span', i < t.killed ? 'person person-killed' : 'person'));
    }
    col.append(el('span', 'month-total', future ? '' : String(t.people)), stack, el('span', 'month-name', name.slice(0, 1)));
    const show = () => { tipEl.textContent = text; };
    col.addEventListener('pointerenter', show);
    col.addEventListener('focus', show);
    col.addEventListener('click', show);
    chart.append(col);
    if (!future) body.append(row(name, [t.incidents, t.killed, t.injured]));
  });
  const hint = tipEl.textContent;
  chart.addEventListener('pointerleave', () => { tipEl.textContent = hint; });
}

function renderModes(incidents) {
  const list = document.getElementById('mode-list');
  const modes = byMode(incidents);
  const most = Math.max(...modes.map((m) => m.people));
  for (const m of modes) {
    const li = el('li');
    const label = el('p', 'mode-label');
    const icon = el('span', 'legend-icon');
    icon.innerHTML = symbolSvg(m.mode, 22); // fixed markup from map-icons.js
    label.append(icon, el('span', null, MODE_LABELS[m.mode]), el('span', 'mode-numbers', `${m.killed} killed, ${m.injured} injured`));
    const bar = el('div', 'mode-bar');
    bar.setAttribute('aria-hidden', 'true');
    for (const key of ['killed', 'injured']) {
      if (!m[key]) continue;
      const part = el('span', key === 'killed' ? 'person-killed' : 'person-injured');
      part.style.width = `${(m[key] / most) * 100}%`;
      bar.append(part);
    }
    li.append(label, bar);
    list.append(li);
  }
}

function renderWards(incidents, wards) {
  const section = document.getElementById('wards');
  if (!wards) return;
  const { rows, none, shared, unplaced } = byWard(incidents, wards);
  const body = document.getElementById('ward-table');
  for (const w of rows) {
    const a = el('a', null, w.name);
    a.href = `${app.dataset.map}?year=${year}&ward=${encodeURIComponent(w.id)}`;
    a.setAttribute('aria-label', `Ward ${w.id}, ${w.name}, on the map`);
    const name = el('span', 'ward-name');
    name.append(el('span', 'ward-number', w.id), a);
    body.append(row(name, [w.killed, w.injured]));
  }
  const notes = [];
  if (none.length) notes.push(`No incidents documented: ${none.map((w) => w.name).join(', ')}.`);
  if (shared) notes.push(`${incidentCount(shared)} on or near a ward border ${shared === 1 ? 'counts' : 'count'} for each ward ${shared === 1 ? 'it touches' : 'they touch'}, so the columns add up to more than the ${city} totals.`);
  if (unplaced) notes.push(`${incidentCount(unplaced)} without a map location ${unplaced === 1 ? 'is' : 'are'} not in this table.`);
  document.getElementById('ward-notes').append(...notes.map((n) => el('p', 'year-caveat', n)));
  section.hidden = false;
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// One line about first-hand reports that no public source has confirmed. They
// are never counted; the map shows them when "Show unverified reports" is ticked.
function renderUnverified(reports) {
  if (!reports.length) return;
  const p = document.getElementById('year-unverified');
  const n = reports.length;
  p.append(
    `Not counted: ${n === 1 ? '1 first-hand report' : `${n} first-hand reports`} from eyewitnesses or social media that no public source has confirmed. `,
    link(`${app.dataset.map}?year=${year}&unverified=1`, n === 1 ? 'See it on the map' : 'See them on the map'),
    '.',
  );
  p.hidden = false;
}

async function load() {
  let incidents;
  let reports;
  try {
    const data = await getJson(app.dataset.src);
    if (!Array.isArray(data)) throw new Error('Data is not a list');
    incidents = incidentsInYear(data.filter((i) => i && typeof i.date === 'string'), year);
    reports = unverifiedInYear(data, year);
  } catch (err) {
    console.error('Could not load incidents', err);
    statusEl.textContent = 'The incident data could not be loaded. Please try again later.';
    return;
  }
  if (incidents.length === 0) {
    statusEl.textContent = `No incidents have been documented in ${year} yet.`;
    return;
  }
  const today = todayInTimeZone();
  renderSummary(incidents, today);
  renderMonths(incidents, today);
  renderModes(incidents);
  renderUnverified(reports);
  statusEl.hidden = true;
  contentEl.hidden = false;
  // The rest of the page works without the ward boundaries.
  try {
    if (app.dataset.wards) renderWards(incidents, await getJson(app.dataset.wards));
  } catch (err) {
    console.error('Could not load wards', err);
  }
}

load();
