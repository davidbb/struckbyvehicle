// Coordinates of the place where two Ottawa streets meet, from OpenStreetMap's
// Overpass API. One small request per lookup, and only for issues David asks to
// have filled in. Returns null rather than guess.

const OVERPASS = 'https://overpass-api.de/api/interpreter';
const MAX_SPREAD_M = 250; // divided roads meet at several nodes close together

const FULL = {
  rd: 'road', st: 'street', ave: 'avenue', av: 'avenue', dr: 'drive', blvd: 'boulevard', pkwy: 'parkway', cres: 'crescent',
  ln: 'lane', pl: 'place', crt: 'court', ct: 'court', terr: 'terrace', prom: 'promenade', priv: 'private', cir: 'circle',
};

/** An Overpass (POSIX) regex for a street name, or null if it doesn't look like one. */
export function streetPattern(name) {
  const words = String(name).replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().split(' ');
  // The name comes from a model reading a web page, so only plain words go into the query.
  if (words.length < 2 || words.length > 6 || !words.every((w) => /^[\p{L}\d'.-]+$/u.test(w))) return null;
  if (/^(north|south|east|west|[nsew])\.?$/i.test(words.at(-1))) words.pop();
  const last = words.pop().replace(/\.$/, '').toLowerCase();
  if (!words.length) return null;
  const base = words
    .map((w) => (/^(st|saint)\.?$/i.test(w) ? '(St\\.?|Saint)' : w.replace(/\./g, '\\.').replace(/[eéè]/gi, '(e|é|è)')))
    .join(' ');
  return `^${base} ${FULL[last] || last}( (North|South|East|West))?$`;
}

export function intersectionQuery(a, b, bounds) {
  const box = [bounds.minLat, bounds.minLng, bounds.maxLat, bounds.maxLng].join(',');
  // Overpass strings use backslash escapes, so the regex's own backslashes are doubled.
  const way = (p) => `way["highway"]["name"~"${p.replace(/\\/g, '\\\\')}",i](${box})`;
  return `[out:json][timeout:25];${way(a)}->.a;${way(b)}->.b;node(w.a)(w.b);out;`;
}

function metres(p, q) {
  const rad = Math.PI / 180;
  return Math.hypot((p.lat - q.lat) * 111_200, (p.lon - q.lon) * 111_200 * Math.cos(p.lat * rad));
}

/** { lat, lng } rounded to 3 decimals, or null when the streets don't meet at exactly one place. */
export async function findIntersection(streets, bounds, fetchImpl = fetch) {
  if (streets?.length !== 2) return null;
  const [a, b] = streets.map(streetPattern);
  if (!a || !b || a === b) return null;
  const res = await fetchImpl(OVERPASS, {
    method: 'POST',
    headers: { 'User-Agent': 'struckbyvehicle-prefill/1.0 (+https://struckbyvehicle.ca)' },
    body: new URLSearchParams({ data: intersectionQuery(a, b, bounds) }),
    signal: AbortSignal.timeout(40_000),
  });
  if (!res.ok) throw new Error(`OpenStreetMap lookup: HTTP ${res.status}`);
  const nodes = (await res.json()).elements || [];
  if (!nodes.length || nodes.some((n) => metres(n, nodes[0]) > MAX_SPREAD_M)) return null;
  const mean = (key) => Math.round((nodes.reduce((sum, n) => sum + n[key], 0) / nodes.length) * 1000) / 1000;
  return { lat: mean('lat'), lng: mean('lon') };
}
