// Coordinates of the place where two Ottawa streets meet, from OpenStreetMap's
// Overpass API. One small request per lookup, and only for issues David asks to
// have filled in. Returns null rather than guess.

// Public servers with the same data. The second is asked only when the first is busy.
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const MAX_SPREAD_M = 250; // divided roads meet at several nodes close together

const FULL = {
  rd: 'road', st: 'street', ave: 'avenue', av: 'avenue', dr: 'drive', blvd: 'boulevard', pkwy: 'parkway', cres: 'crescent',
  ln: 'lane', pl: 'place', crt: 'court', ct: 'court', terr: 'terrace', prom: 'promenade', priv: 'private', cir: 'circle',
};

/**
 * The ways OpenStreetMap may write a street's name ("Laurier Avenue", "Laurier
 * Avenue East"...), or [] if it doesn't look like a street. Exact names keep the
 * lookup cheap for the server; a pattern search over a whole city is slow.
 */
export function streetVariants(name) {
  const words = String(name).replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().split(' ');
  // The name comes from a model reading a web page, so only plain words go into the query.
  if (words.length < 2 || words.length > 6 || !words.every((w) => /^[\p{L}\d'.-]+$/u.test(w))) return [];
  if (/^(north|south|east|west|[nsew])\.?$/i.test(words.at(-1))) words.pop();
  const last = words.pop().replace(/\.$/, '').toLowerCase();
  if (!words.length) return [];
  const type = FULL[last] || last;
  const base = `${words.join(' ')} ${type[0].toUpperCase()}${type.slice(1)}`;
  const spellings = /^(St\.?|Saint) /i.test(base) ? ['St. ', 'St ', 'Saint '].map((s) => base.replace(/^(St\.?|Saint) /i, s)) : [base];
  return spellings.flatMap((s) => [s, ...['North', 'South', 'East', 'West'].map((d) => `${s} ${d}`)]);
}

export function intersectionQuery(a, b, bounds) {
  const box = [bounds.minLat, bounds.minLng, bounds.maxLat, bounds.maxLng].join(',');
  const ways = (names, set) => `(${names.map((n) => `way["name"="${n}"]["highway"];`).join('')})->.${set};`;
  return `[out:json][timeout:25][bbox:${box}];${ways(a, 'a')}${ways(b, 'b')}node(w.a)(w.b);out;`;
}

function metres(p, q) {
  const rad = Math.PI / 180;
  return Math.hypot((p.lat - q.lat) * 111_200, (p.lon - q.lon) * 111_200 * Math.cos(p.lat * rad));
}

/** The query's results from the first server that answers. */
async function ask(query, fetchImpl) {
  let problem;
  for (const server of SERVERS) {
    try {
      const res = await fetchImpl(server, {
        method: 'POST',
        headers: { 'User-Agent': 'struckbyvehicle-prefill/1.0 (+https://struckbyvehicle.ca)' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(40_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const answer = await res.json();
      // Overpass reports a query that ran out of time or memory as a "remark".
      if (answer.remark) throw new Error(answer.remark);
      return answer.elements || [];
    } catch (err) {
      problem = `${new URL(server).hostname}: ${err.message}`;
    }
  }
  throw new Error(`OpenStreetMap lookup failed (${problem})`);
}

/** { lat, lng } rounded to 3 decimals, or null when the streets don't meet at exactly one place. */
export async function findIntersection(streets, bounds, fetchImpl = fetch) {
  if (streets?.length !== 2) return null;
  const [a, b] = streets.map(streetVariants);
  if (!a.length || !b.length || a[0] === b[0]) return null;
  const nodes = await ask(intersectionQuery(a, b, bounds), fetchImpl);
  if (!nodes.length || nodes.some((n) => metres(n, nodes[0]) > MAX_SPREAD_M)) return null;
  const mean = (key) => Math.round((nodes.reduce((sum, n) => sum + n[key], 0) / nodes.length) * 1000) / 1000;
  return { lat: mean('lat'), lng: mean('lon') };
}
