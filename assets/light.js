// Light conditions from the sun's position, for the `lighting_conditions` field (schema v2).
// Pure functions, no dependencies: the approval workflow, the validator and the
// tests all use them. Accurate to well under a minute of sunrise or sunset,
// which is far finer than the "about 5:40 p.m." times news reports give.

export const TIME_ZONE = 'America/Toronto';
// Downtown Ottawa, for entries without coordinates. Across the city the sun
// rises and sets within about two minutes of this point.
export const OTTAWA = { lat: 45.42, lng: -75.7 };

const RAD = Math.PI / 180;

/** Minutes east of UTC that `timeZone` uses at the UTC instant `ms`. */
function offsetMinutes(ms, timeZone) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(ms))
    .find((p) => p.type === 'timeZoneName').value; // "GMT-05:00" or "GMT"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/** The UTC instant (ms) of a local date (YYYY-MM-DD) and time (HH:MM) in `timeZone`. */
export function localToUtc(date, time, timeZone = TIME_ZONE) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  let ms = asUtc - offsetMinutes(asUtc, timeZone) * 60000;
  ms = asUtc - offsetMinutes(ms, timeZone) * 60000; // settle across a clock change
  return ms;
}

/** The sun's elevation in degrees above the horizon at UTC instant `ms` (NOAA's method). */
export function sunElevation(ms, lat, lng) {
  const jd = ms / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * m * RAD) * (0.019993 - 0.000101 * t)
    + Math.sin(3 * m * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const eps0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * RAD);
  const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
  const y = Math.tan((eps / 2) * RAD) ** 2;
  const eqTime = 4 / RAD * (y * Math.sin(2 * l0 * RAD) - 2 * e * Math.sin(m * RAD)
    + 4 * e * y * Math.sin(m * RAD) * Math.cos(2 * l0 * RAD)
    - 0.5 * y * y * Math.sin(4 * l0 * RAD) - 1.25 * e * e * Math.sin(2 * m * RAD));
  const utcMinutes = ((ms % 86400000) + 86400000) % 86400000 / 60000;
  const trueSolarMinutes = (((utcMinutes + eqTime + 4 * lng) % 1440) + 1440) % 1440;
  const hourAngle = trueSolarMinutes / 4 - 180;
  const cosZenith = Math.sin(lat * RAD) * Math.sin(decl)
    + Math.cos(lat * RAD) * Math.cos(decl) * Math.cos(hourAngle * RAD);
  return 90 - Math.acos(Math.min(1, Math.max(-1, cosZenith))) / RAD;
}

/**
 * Light at an incident: "daylight" from sunrise to sunset, "twilight" while the
 * sun is less than 6 degrees below the horizon (civil twilight), else "dark".
 * Returns undefined unless `date` is a full YYYY-MM-DD and `time` is HH:MM.
 */
export function lightAt({ date, time, lat, lng }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^\d{2}:\d{2}$/.test(time ?? '')) return undefined;
  const at = lat === undefined ? OTTAWA : { lat, lng };
  const elevation = sunElevation(localToUtc(date, time), at.lat, at.lng);
  if (elevation >= -0.833) return 'daylight'; // the sun's upper edge, with refraction
  if (elevation >= -6) return 'twilight';
  return 'dark';
}

/**
 * The `lighting_conditions` an entry should have: worked out from a clock time, "dark" for a
 * time of "night", otherwise undefined (unknown). The validator holds every entry
 * to this, so `lighting_conditions` never needs to be typed in.
 */
export function lightFor(incident) {
  return lightAt(incident) ?? (incident.time === 'night' ? 'dark' : undefined);
}
