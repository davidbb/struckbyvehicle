// Works out what class of road an incident happened on, from the city's road
// centrelines file (config/roads.json, built by scripts/build-roads.js).
// Like wards, the class is never stored in the data files: it is looked up
// from the incident's `road` and `road_cross` names near its lat/lng.
//
// At an intersection (at_intersection: true) both roads are looked up and the
// incident counts for the higher class. Otherwise ("on X near Y", or not
// reported) only `road`, where it happened, counts.

/** Classes from highest to lowest. `federal` is NCC and other federal roads. */
export const ROAD_CLASSES = ['freeway', 'arterial', 'federal', 'major_collector', 'collector', 'local'];

export const ROAD_CLASS_LABELS = {
  freeway: 'Freeway or highway',
  arterial: 'Arterial road',
  federal: 'Federal road (NCC)',
  major_collector: 'Major collector road',
  collector: 'Collector road',
  local: 'Local street',
};

/**
 * How far, in metres, a named road can be from the incident's point and still
 * match. Coordinates are rounded to 3 decimals (up to ~70 m off) and are often
 * placed at the cross street, so the road itself can be a block away.
 */
export const ROAD_MATCH_METRES = 250;

const TYPES = {
  AVENUE: 'AVE', AV: 'AVE', AVE: 'AVE',
  STREET: 'ST', ST: 'ST', RUE: 'ST',
  ROAD: 'RD', RD: 'RD', CHEMIN: 'RD', CH: 'RD',
  DRIVE: 'DR', DR: 'DR', PROMENADE: 'DR', PROM: 'DR',
  BOULEVARD: 'BLVD', BLVD: 'BLVD', BOUL: 'BLVD',
  CRESCENT: 'CRES', CRES: 'CRES',
  COURT: 'CRT', CRT: 'CRT', CT: 'CRT',
  PLACE: 'PL', PL: 'PL',
  PARKWAY: 'PKWY', PKWY: 'PKWY',
  LANE: 'LANE', LN: 'LANE',
  TERRACE: 'TERR', TERR: 'TERR',
  CIRCLE: 'CIR', CIR: 'CIR',
  HIGHWAY: 'HWY', HWY: 'HWY',
  WAY: 'WAY', GATE: 'GATE', TRAIL: 'TRAIL', PRIVATE: 'PVT', PVT: 'PVT',
  SQUARE: 'SQ', SQ: 'SQ', GROVE: 'GROVE', HEIGHTS: 'HTS', HTS: 'HTS',
  RIDGE: 'RIDGE', ROW: 'ROW', LINE: 'LINE', SIDEROAD: 'SDRD', SDRD: 'SDRD',
};

const DIRECTIONS = {
  EAST: 'E', E: 'E', EST: 'E', WEST: 'W', W: 'W', OUEST: 'W', O: 'W',
  NORTH: 'N', N: 'N', NORD: 'N', SOUTH: 'S', S: 'S', SUD: 'S',
};

const WORDS = { SAINT: 'ST', STE: 'ST', SAINTE: 'ST', MOUNT: 'MT', FORT: 'FT' };

/**
 * A road name reduced to its core words, so "Laurier Avenue East",
 * "LAURIER AVE E" and "Laurier Ave. E." all give "LAURIER".
 * Also returns the type and direction it had, which break ties.
 */
export function roadKey(name) {
  const words = String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/['’.]/g, '')
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  let direction = '';
  let type = '';
  if (words.length > 1 && DIRECTIONS[words.at(-1)]) direction = DIRECTIONS[words.pop()];
  if (words.length > 1 && TYPES[words.at(-1)]) type = TYPES[words.pop()];
  // French order: "Promenade Sussex", "Chemin Montreal".
  if (!type && words.length > 1 && TYPES[words[0]] && ['RUE', 'CHEMIN', 'CH', 'PROMENADE', 'PROM', 'BOUL', 'BOULEVARD', 'AVENUE'].includes(words[0])) {
    type = TYPES[words.shift()];
  }
  const core = words.map((w) => WORDS[w] || w).join(' ');
  return { core, type, direction };
}

/** Distance in metres from point p to segment a-b, all [lng, lat]. */
function segmentMetres(p, a, b) {
  const ky = 111320;
  const kx = ky * Math.cos((p[1] * Math.PI) / 180);
  const ax = (a[0] - p[0]) * kx;
  const ay = (a[1] - p[1]) * ky;
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * ky;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function lineMetres(feature, point) {
  const g = feature.geometry;
  const parts = g?.type === 'LineString' ? [g.coordinates] : (g?.type === 'MultiLineString' ? g.coordinates : []);
  let best = Infinity;
  for (const line of parts) {
    for (let i = 1; i < line.length; i += 1) best = Math.min(best, segmentMetres(point, line[i - 1], line[i]));
  }
  return best;
}

const indexCache = new WeakMap();

/** Road features grouped by core name, built once per roads file. */
function index(roads) {
  if (!indexCache.has(roads)) {
    const byCore = new Map();
    for (const f of roads?.features || []) {
      const key = roadKey(f.properties?.name);
      if (!key.core) continue;
      if (!byCore.has(key.core)) byCore.set(key.core, []);
      byCore.get(key.core).push({ feature: f, key });
    }
    indexCache.set(roads, byCore);
  }
  return indexCache.get(roads);
}

/**
 * The city road that `name` most likely means near [lng, lat]: same core
 * name, within ROAD_MATCH_METRES, preferring the same type and direction,
 * then the nearest. Returns { name, class, speed, lanes, metres } or null.
 */
export function findRoad(roads, name, point) {
  const want = roadKey(name);
  if (!want.core) return null;
  const candidates = (index(roads).get(want.core) || [])
    .map(({ feature, key }) => ({ feature, key, metres: lineMetres(feature, point) }))
    .filter((c) => c.metres <= ROAD_MATCH_METRES);
  if (!candidates.length) return null;
  const score = (c) => (want.type && c.key.type && want.type !== c.key.type ? 2 : 0)
    + (want.direction && c.key.direction && want.direction !== c.key.direction ? 1 : 0);
  candidates.sort((a, b) => score(a) - score(b) || a.metres - b.metres);
  const best = candidates[0];
  return { ...best.feature.properties, metres: Math.round(best.metres) };
}

const higher = (a, b) => (ROAD_CLASSES.indexOf(a) <= ROAD_CLASSES.indexOf(b) ? a : b);

/**
 * The road class for an incident: { class, road, cross, missing }.
 * `class` is null when it can't be worked out: no coordinates, no road name,
 * or a road that counts wasn't found near the point (`missing` names it).
 */
export function roadClassOf(incident, roads) {
  const empty = { class: null, road: null, cross: null, missing: [] };
  if (!Number.isFinite(incident?.lat) || !Number.isFinite(incident?.lng) || !roads?.features) return empty;
  const point = [incident.lng, incident.lat];
  const result = { ...empty, missing: [] };
  if (incident.road) {
    result.road = findRoad(roads, incident.road, point);
    if (!result.road) result.missing.push(incident.road);
  }
  if (incident.at_intersection === true && incident.road_cross) {
    result.cross = findRoad(roads, incident.road_cross, point);
    if (!result.cross) result.missing.push(incident.road_cross);
  }
  const classes = [result.road, result.cross].filter(Boolean).map((r) => r.class);
  // If a road that counts wasn't found, the class could be too low: say unknown.
  if (result.missing.length) return result;
  result.class = classes.length ? classes.reduce(higher) : null;
  return result;
}
