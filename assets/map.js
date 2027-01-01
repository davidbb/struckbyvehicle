import * as maplibregl from './vendor/maplibre-gl/maplibre-gl.mjs';
import { layers, namedFlavor } from './vendor/protomaps-basemaps/basemaps.mjs';
import {
  todayInTimeZone, formatDate, MODE_LABELS, SEVERITY_LABELS, incidentFacts, sourceLabel,
  linkedIncident, hiddenIncidentMessage, incidentPermalink, historyUrl, groupSources,
} from './incidents.js';
import {
  ALL, filterIncidents, toGeoJSON, mappedSummary, yearOptions, boundsOf, parseFilters,
  hasCoordinates, incidentYear, defaultYear, wardsOf, wardOptions, wardBounds, isUnverified,
} from './map-data.js';
import {
  SEVERITY_COLORS, SEVERITY_LEGEND, MODE_LEGEND, symbolSvg, markerImageData,
} from './map-icons.js';
import { roadClassOf, ROAD_CLASS_LABELS } from './roads.js';

const MAX_BOUNDS = [[-76.9, 44.6], [-74.7, 45.9]];
// The urban core, for the first view when nothing is mapped yet.
const CORE_BOUNDS = [[-75.95, 45.25], [-75.55, 45.48]];
const CLUSTER_MAX_ZOOM = 15;

const app = document.getElementById('map-app');
const statusEl = document.getElementById('map-status');
const emptyEl = document.getElementById('map-empty');
const form = document.getElementById('map-filters');
const yearSelect = document.getElementById('filter-year');
const modeSelect = document.getElementById('filter-mode');
const severitySelect = document.getElementById('filter-severity');
const wardLabel = document.getElementById('ward-filter');
const wardSelect = document.getElementById('filter-ward');
const roadLabel = document.getElementById('road-filter');
const roadSelect = document.getElementById('filter-road');
const unverifiedBox = document.getElementById('filter-unverified');
const unverifiedLegend = document.getElementById('legend-unverified');
const noticeEl = document.getElementById('map-notice');

const abs = (path) => new URL(path, document.baseURI).href;

let incidents = [];
let byId = new Map();
let map;
let popup;
let startYear; // the year shown when the address names none
let wards = null; // Ward boundaries GeoJSON, when the city has a file.
let roads = null; // Road classes GeoJSON, downloaded the first time the road filter is used.
let roadsLoading = null;
let roadsFailed = false;

/** Shareable link to an incident on the Incidents list. */
function permalink(id) {
  return incidentPermalink(new URL('../', window.location.href).href, id);
}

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

// ---- Legend ---------------------------------------------------------------

function renderLegend() {
  const sev = document.getElementById('legend-severity');
  for (const [key, label] of Object.entries(SEVERITY_LEGEND)) {
    const li = el('li');
    const swatch = el('span', 'legend-swatch');
    swatch.style.background = SEVERITY_COLORS[key];
    li.append(swatch, label);
    sev.append(li);
  }
  const modes = document.getElementById('legend-mode');
  for (const [key, label] of Object.entries(MODE_LEGEND)) {
    const li = el('li');
    const icon = el('span', 'legend-icon');
    icon.innerHTML = symbolSvg(key, 22); // fixed markup from map-icons.js
    li.append(icon, label);
    modes.append(li);
  }
}

// ---- Base map -------------------------------------------------------------

function darkMode() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function baseStyle() {
  const flavor = darkMode() ? 'dark' : 'grayscale';
  const assets = abs(app.dataset.assets);
  return {
    version: 8,
    glyphs: `${assets}fonts/{fontstack}/{range}.pbf`,
    sprite: `${assets}sprites/${flavor}`,
    sources: {
      protomaps: {
        type: 'vector',
        url: `pmtiles://${abs(app.dataset.tiles)}`,
        attribution: '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>',
      },
    },
    layers: layers('protomaps', namedFlavor(flavor), { lang: 'en' }),
  };
}

// ---- Incident layers ------------------------------------------------------

/** "Ward 14, Somerset" */
function wardName(ward) {
  return `Ward ${ward.id}, ${ward.name}`;
}

// The selected ward's outline, drawn under the incidents.
function addWardLayers() {
  if (!wards || map.getSource('wards')) return;
  map.addSource('wards', { type: 'geojson', data: wards });
  map.addLayer({
    id: 'ward-fill',
    type: 'fill',
    source: 'wards',
    filter: ['==', ['get', 'id'], ''],
    paint: { 'fill-color': '#1565c0', 'fill-opacity': 0.08 },
  });
  map.addLayer({
    id: 'ward-line',
    type: 'line',
    source: 'wards',
    filter: ['==', ['get', 'id'], ''],
    paint: { 'line-color': '#1565c0', 'line-width': 2.5, 'line-dasharray': [3, 1.5] },
  });
}

function showWard(id) {
  if (!map?.getLayer('ward-line')) return;
  const filter = ['==', ['get', 'id'], id === ALL ? '' : id];
  map.setFilter('ward-fill', filter);
  map.setFilter('ward-line', filter);
}

function addIncidentLayers() {
  addWardLayers();
  if (map.getSource('incidents')) return;
  map.addSource('incidents', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    cluster: true,
    clusterRadius: 40,
    clusterMaxZoom: CLUSTER_MAX_ZOOM,
  });
  map.addLayer({
    id: 'clusters',
    type: 'circle',
    source: 'incidents',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': '#37474f',
      'circle-radius': ['step', ['get', 'point_count'], 15, 5, 19, 20, 24],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
    },
  });
  map.addLayer({
    id: 'cluster-count',
    type: 'symbol',
    source: 'incidents',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': ['get', 'point_count_abbreviated'],
      'text-font': ['Noto Sans Medium'],
      'text-size': 14,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#ffffff' },
  });
  map.addLayer({
    id: 'incident-points',
    type: 'symbol',
    source: 'incidents',
    filter: ['!', ['has', 'point_count']],
    layout: {
      'icon-image': ['concat', 'marker-', ['get', 'mode'], '-', ['get', 'severity'], ['case', ['get', 'unverified'], '-unverified', '']],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-sort-key': ['get', 'rank'],
    },
  });
}

// Marker images are drawn on demand, so they survive a change of base style.
function resolveMissingImage(id) {
  const m = /^marker-([a-z_]+)-([a-z]+)(-unverified)?$/.exec(id);
  if (!m || map.hasImage(id)) return;
  map.addImage(id, markerImageData(m[1], m[2], 2, Boolean(m[3])), { pixelRatio: 2 });
}

// ---- Popups ---------------------------------------------------------------

function incidentDetails(incident, { compact = false } = {}) {
  const box = el('div', 'popup-incident');
  const head = el('p', 'incident-head');
  const time = el('time', 'incident-date', formatDate(incident.date));
  time.dateTime = incident.date;
  head.append(time);
  if (incident.severity && SEVERITY_LABELS[incident.severity]) {
    head.append(' ', el('span', `severity severity-${incident.severity}`, SEVERITY_LABELS[incident.severity]));
  }
  box.append(head);
  if (isUnverified(incident)) {
    box.append(el('p', 'incident-unverified', 'Unverified report: first-hand, with no public source yet. Not counted anywhere on this site.'));
  }
  const count = incident.count > 1 ? `${incident.count} people: ` : '';
  box.append(el('p', 'incident-mode', count + (MODE_LABELS[incident.mode] || MODE_LABELS.unknown)));
  box.append(el('p', 'incident-location', incident.location || 'Location not reported'));
  const facts = incidentFacts(incident);
  if (facts.length) box.append(el('p', 'incident-facts', facts.join(' · ')));
  const [ward, ...nextDoor] = wardsOf(incident, wards);
  if (ward) {
    const border = nextDoor.length ? ` (on the border with ${nextDoor.map(wardName).join(' and ')})` : '';
    box.append(el('p', 'incident-ward', wardName(ward) + border));
  }
  // Only known once the road filter has been used (see loadRoads).
  const roadClass = roadClassOf(incident, roads).class;
  if (roadClass) box.append(el('p', 'incident-ward', ROAD_CLASS_LABELS[roadClass]));
  if (incident.notes && !compact) box.append(el('p', 'incident-notes', incident.notes));
  if (incident.updated && !compact) box.append(updatedLine(incident));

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
    box.append(ul);
  }
  const ref = el('p', 'incident-id');
  ref.append('ID ', link(permalink(incident.id), incident.id, `Incident ${incident.id} on the Incidents list`));
  box.append(ref);
  return box;
}

function showPopup(lngLat, ids) {
  const list = ids.map((id) => byId.get(id)).filter(Boolean)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (list.length === 0) return;
  const content = el('div', 'popup');
  if (list.length > 1) content.append(el('p', 'popup-heading', `${list.length} incidents here`));
  for (const incident of list) content.append(incidentDetails(incident, { compact: list.length > 2 }));
  if (popup) popup.remove();
  popup = new maplibregl.Popup({ maxWidth: '20rem', focusAfterOpen: true, className: 'incident-popup' })
    .setLngLat(lngLat)
    .setDOMContent(content)
    .addTo(map);
  // A popup for one incident gets its own shareable address, e.g. map/#ott-2026-11-10-a.
  setHash(list.length === 1 ? list[0].id : '');
  popup.on('close', () => setHash(''));
}

function setHash(id) {
  const { pathname, search } = window.location;
  history.replaceState(null, '', `${pathname}${search}${id ? `#${id}` : ''}`);
}

async function onClusterClick(e) {
  const feature = e.features[0];
  const source = map.getSource('incidents');
  const clusterId = feature.properties.cluster_id;
  const leaves = await source.getClusterLeaves(clusterId, Infinity, 0);
  const coords = new Set(leaves.map((f) => f.geometry.coordinates.join(',')));
  const zoom = await source.getClusterExpansionZoom(clusterId);
  // Incidents at the same spot never split apart, so list them instead.
  if (coords.size === 1 || zoom > CLUSTER_MAX_ZOOM) {
    showPopup(feature.geometry.coordinates, leaves.map((f) => f.properties.id));
  } else {
    map.easeTo({ center: feature.geometry.coordinates, zoom });
  }
}

function onPointClick(e) {
  // Every marker under the tap, in case some overlap.
  const ids = [...new Set(e.features.map((f) => f.properties.id))];
  showPopup(e.features[0].geometry.coordinates, ids);
}

// ---- Filters --------------------------------------------------------------

function currentFilters() {
  const year = yearSelect.value === ALL ? ALL : Number(yearSelect.value);
  const ward = wards ? wardSelect.value : ALL;
  return {
    year,
    mode: modeSelect.value,
    severity: severitySelect.value,
    ward,
    wards,
    road: roads ? roadSelect.value : ALL,
    roads,
    unverified: unverifiedBox.checked,
  };
}

function syncUrl(filters, defaultYear) {
  const params = new URLSearchParams();
  if (filters.year !== defaultYear) params.set('year', String(filters.year));
  if (filters.mode !== ALL) params.set('mode', filters.mode);
  if (filters.severity !== ALL) params.set('severity', filters.severity);
  if (filters.ward !== ALL) params.set('ward', filters.ward);
  if (filters.road !== ALL) params.set('road', filters.road);
  if (filters.unverified) params.set('unverified', '1');
  const qs = params.toString();
  history.replaceState(null, '', `${qs ? `?${qs}` : window.location.pathname}${window.location.hash}`);
}

function describeYear(year) {
  return year === ALL ? 'since tracking began' : `in ${year}`;
}

function update({ fit = false, defaultYear } = {}) {
  const filters = currentFilters();
  const shown = filterIncidents(incidents, filters);
  // Unverified reports are drawn but never counted with the documented incidents.
  const reports = shown.filter(isUnverified);
  const summary = mappedSummary(shown.filter((i) => !isUnverified(i)));
  const ward = filters.ward === ALL ? null : wardOptions(wards).find((w) => w.id === filters.ward);
  const extra = filters.unverified
    ? ` Also shown: ${reports.length === 1 ? '1 unverified report' : `${reports.length} unverified reports`}, drawn hollow.`
    : '';
  statusEl.textContent = (summary.total === 0
    ? `No documented incidents match these filters ${describeYear(filters.year)}${ward ? ` in ${wardName(ward)}` : ''}.`
    : `${ward ? `${wardName(ward)}: ` : ''}${summary.text}`) + extra
    + (roadsFailed ? ' The road types could not be loaded, so this shows all roads.' : '');
  unverifiedLegend.hidden = !filters.unverified;

  emptyEl.hidden = summary.mapped > 0 || reports.some(hasCoordinates);
  if (summary.total === 0) emptyEl.textContent = 'No incidents match these filters.';
  else emptyEl.textContent = 'None of these incidents has a map location yet. They are all on the Incidents list.';

  if (defaultYear !== undefined) syncUrl(filters, defaultYear);
  if (!map) return;
  if (popup) popup.remove();
  map.getSource('incidents')?.setData(toGeoJSON(shown));
  showWard(filters.ward);
  if (fit && ward) {
    map.fitBounds(wardBounds(wards, ward.id), { padding: 32, maxZoom: 15, duration: 0 });
  } else if (fit) {
    const b = boundsOf(shown);
    if (b && summary.mapped > 1) map.fitBounds(b, { padding: 48, maxZoom: 13, duration: 0 });
    else if (b) map.jumpTo({ center: b[0], zoom: 13 });
  }
}

function fillWards() {
  for (const w of wardOptions(wards)) {
    const opt = el('option', null, wardName(w));
    opt.value = w.id;
    wardSelect.append(opt);
  }
  wardLabel.hidden = false;
}

function fillYears(years, selected) {
  yearSelect.replaceChildren();
  for (const y of years) {
    const opt = el('option', null, String(y));
    opt.value = String(y);
    yearSelect.append(opt);
  }
  const all = el('option', null, 'All years');
  all.value = ALL;
  yearSelect.append(all);
  yearSelect.value = String(selected);
}

// ---- Links to one incident (map/#ott-2026-11-10-a) -----------------------

function showNotice(...parts) {
  noticeEl.replaceChildren(...parts);
  noticeEl.hidden = parts.length === 0;
}

/** Open the popup of the incident named in the URL fragment, if any. */
function goToLinkedIncident() {
  const target = linkedIncident(incidents, window.location.hash);
  if (!target) {
    showNotice();
    return;
  }
  // A link to an unverified report turns them on, so it can be shown.
  if (target.state === 'unverified' && !unverifiedBox.checked) {
    unverifiedBox.checked = true;
    update({ defaultYear: startYear });
  }
  if (target.state !== 'published' && target.state !== 'unverified') {
    showNotice(hiddenIncidentMessage(target));
    return;
  }
  const { incident } = target;
  if (!hasCoordinates(incident)) {
    showNotice(
      `Incident ${incident.id} (${formatDate(incident.date)}) has no map location yet. `,
      link(permalink(incident.id), 'See it on the Incidents list'),
      '.',
    );
    return;
  }
  showNotice();
  // Widen the filters if they hide the linked incident.
  if (filterIncidents([incident], currentFilters()).length === 0) {
    yearSelect.value = String(incidentYear(incident));
    modeSelect.value = ALL;
    severitySelect.value = ALL;
    wardSelect.value = ALL;
    roadSelect.value = ALL;
    unverifiedBox.checked = isUnverified(incident);
    update({ defaultYear: startYear });
  }
  if (!map) return;
  const at = [incident.lng, incident.lat];
  // Zoom past clustering so the marker itself shows under the popup.
  map.jumpTo({ center: at, zoom: Math.max(map.getZoom(), CLUSTER_MAX_ZOOM + 1) });
  showPopup(at, [incident.id]);
}

// ---- Start ----------------------------------------------------------------

function startMap(onReady) {
  if (!window.pmtiles) throw new Error('PMTiles did not load');
  const protocol = new window.pmtiles.Protocol();
  maplibregl.addProtocol('pmtiles', protocol.tile);

  map = new maplibregl.Map({
    container: 'map',
    style: baseStyle(),
    bounds: CORE_BOUNDS,
    maxBounds: MAX_BOUNDS,
    minZoom: 8,
    maxZoom: 18,
    attributionControl: { compact: true },
    cooperativeGestures: window.matchMedia('(pointer: coarse)').matches,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new maplibregl.FullscreenControl(), 'top-right');
  map.setMissingStyleImageResolver(resolveMissingImage);
  map.on('click', 'clusters', onClusterClick);
  map.on('click', 'incident-points', onPointClick);
  for (const layer of ['clusters', 'incident-points']) {
    map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
  }
  map.on('load', () => {
    addIncidentLayers();
    onReady();
  });

  // Follow the system light or dark setting, keeping the incident layers.
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    map.setStyle(baseStyle(), {
      transformStyle: (prev, next) => ({
        ...next,
        sources: { ...next.sources, incidents: prev.sources.incidents, ...(prev.sources.wards ? { wards: prev.sources.wards } : {}) },
        layers: [...next.layers, ...prev.layers.filter((l) => l.source === 'incidents' || l.source === 'wards')],
      }),
    });
  });
}

async function loadWards(src) {
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return wardOptions(data).length ? data : null;
  } catch (err) {
    console.error('Could not load ward boundaries', err);
    return null;
  }
}

/**
 * The road classes file is far bigger than the rest of the data (about 0.5 MB
 * compressed), so it is downloaded only when someone filters by road type.
 * If it can't be loaded, the filter goes back to all roads.
 */
async function loadRoads() {
  if (roads || roadSelect.value === ALL) return;
  statusEl.textContent = 'Loading road types…';
  roadsLoading ??= fetch(app.dataset.roads).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  });
  try {
    const data = await roadsLoading;
    if (!Array.isArray(data?.features) || !data.features.length) throw new Error('No roads in the file');
    roads = data;
    roadsFailed = false;
  } catch (err) {
    console.error('Could not load road types', err);
    roadsLoading = null; // so choosing a road type again retries
    roadSelect.value = ALL;
    roadsFailed = true;
  }
}

async function onFilterChange() {
  await loadRoads();
  update({ fit: true, defaultYear: startYear });
}

async function load() {
  renderLegend();
  const today = todayInTimeZone();
  const currentYear = Number(today.slice(0, 4));

  // Ward boundaries are optional: without them there is no ward filter.
  const wardsLoaded = app.dataset.wards ? loadWards(app.dataset.wards) : Promise.resolve(null);

  try {
    const res = await fetch(app.dataset.src, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Data is not a list');
    incidents = data.filter((i) => i && typeof i.id === 'string' && typeof i.date === 'string');
    byId = new Map(incidents.map((i) => [i.id, i]));
  } catch (err) {
    console.error('Could not load incidents', err);
    statusEl.textContent = 'The incident data could not be loaded. Please try again later.';
    return;
  }

  wards = await wardsLoaded;
  if (wards) fillWards();

  const trackingYear = Number(app.dataset.trackingYear);
  const years = yearOptions(incidents, currentYear, trackingYear);
  startYear = defaultYear(incidents, currentYear, trackingYear);
  const fromUrl = parseFilters(window.location.search, years, wardOptions(wards).map((w) => w.id));
  fillYears(years, fromUrl.year ?? startYear);
  if (fromUrl.mode) modeSelect.value = fromUrl.mode;
  if (fromUrl.severity) severitySelect.value = fromUrl.severity;
  if (fromUrl.ward) wardSelect.value = fromUrl.ward;
  // Road types are optional too: without a file there is no road filter.
  roadLabel.hidden = !app.dataset.roads;
  if (app.dataset.roads && fromUrl.road) {
    roadSelect.value = fromUrl.road;
    await loadRoads();
  }
  if (fromUrl.unverified) unverifiedBox.checked = true;
  const reportCount = incidents.filter(isUnverified).length;
  document.getElementById('unverified-count').textContent = reportCount ? ` (${reportCount})` : '';

  form.addEventListener('change', onFilterChange);
  form.addEventListener('submit', (e) => e.preventDefault());

  update();
  try {
    startMap(() => {
      update({ fit: true });
      goToLinkedIncident();
      window.addEventListener('hashchange', goToLinkedIncident);
    });
  } catch (err) {
    console.error('Could not start the map', err);
    statusEl.textContent += ' The map could not be shown in this browser.';
    goToLinkedIncident();
  }
}

load();
