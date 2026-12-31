#!/usr/bin/env node
// Run by .github/workflows/prefill-issue.yml when the repository owner adds the
// `llm` label to a "Report an incident" issue. Reads the story behind Source URL,
// has Claude pick out the details, and fills in the issue's BLANK fields. It never
// touches data/, never overwrites what's typed in, and never approves: the issue
// still goes through David and scripts/approve-issue.js.
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, ISSUE_NUMBER, LABELER, the
// ids read by federationFromEnv(), and optionally CITY (default ottawa),
// GITHUB_API_URL. Settings: config/prefill.json.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApi } from './approve-issue.js';
import { parseIssueForm, formKind, readForm, parseTime, LOOKUP_FAILED } from './issue-entry.js';
import { normalizeUrl, streetNames, isPoliceUrl, FORM_FIELDS, POLICE_LABEL } from './scan-feeds.js';
import { CITIES } from './validate.js';
import { PrefillError, fetchArticle, extractIncidents, claudeClient, federationFromEnv, isSetUp } from './read-article.js';
import { findIntersection } from './find-intersection.js';
import { todayInTimeZone } from '../assets/incidents.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const LLM_LABEL = 'llm';
const EXTRAS_MARKER = '<!-- prefill: extra issues opened -->';

// Dropdown answers as the form writes them.
const MODE_ANSWERS = {
  pedestrian: 'pedestrian',
  cyclist: 'cyclist',
  e_bike: 'e-bike (any style, including moped-style)',
  micromobility: 'micromobility (e-scooter, moped, skateboard)',
  mobility_device: 'mobility device (wheelchair, mobility scooter)',
};

const PLACE_ANSWERS = {
  crossing: 'at a crossing',
  road: 'on the road',
  sidewalk: 'on the sidewalk',
  pathway: 'on a pathway',
  parking_lot: 'in a parking lot',
  driveway: 'in a driveway',
  park: 'in a park',
  building: 'inside a building',
};
const AGE_ANSWERS = { child: 'child (under 13)', teen: 'teen', adult: 'adult', senior: 'senior (65 and over)' };
const VEHICLE_ANSWERS = {
  car: 'car', suv: 'SUV', pickup: 'pickup', van: 'van', truck: 'truck', bus: 'bus',
  school_bus: 'school bus', train: 'train', motorcycle: 'motorcycle', other: 'other',
};
const MOVEMENT_ANSWERS = {
  left_turn: 'turning left',
  unprotected_left_turn: 'unprotected left turn (on a green, with no left arrow)',
  right_turn: 'turning right',
  turning: 'turning (direction not reported)',
  reversing: 'reversing',
};
const FACTOR_ANSWERS = {
  speeding: 'speeding',
  ran_stop_or_light: 'ran a stop sign or red light',
  impaired: 'impaired (alcohol or drugs)',
  medical: 'medical event (at the wheel)',
};

/** One line of plain text: nothing that GitHub would turn into a link, mention, heading or HTML. */
export function plain(text, max = 300) {
  const s = String(text ?? '')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '')
    .replace(/[<>@`*_[\]|\\]/g, '')
    .replace(/#(?=\w)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[#\s-]+/, '')
    .trim();
  return s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, '')}…` : s;
}

/** "a 74-year-old woman" becomes "a woman in her 70s": the site never gives exact ages. */
export function roundAges(text) {
  return String(text).replace(/\b(an?|the) (\d{1,3})[- ]years?[- ]old (\w+)/gi, (_, article, n, who) => {
    const age = Number(n);
    const capital = (s) => (/^[A-Z]/.test(article) ? s[0].toUpperCase() + s.slice(1) : s);
    if (age < 13) return capital(`${/^the$/i.test(article) ? 'the' : 'a'} child`);
    if (age < 20) return capital(`${/^the$/i.test(article) ? 'the' : 'a'} teen`);
    const whose = /^(woman|female|lady)$/i.test(who) ? 'her' : /^(man|male)$/i.test(who) ? 'his' : 'their';
    const a = /^the$/i.test(article) ? 'the' : /^[aeiou]/i.test(who) ? 'an' : 'a';
    return `${capital(a)} ${who} in ${whose} ${Math.floor(age / 10) * 10}s`;
  });
}

const EXACT_AGE = /\b(?:\d{1,3}[- ]years?[- ]old|aged? \d{1,3})\b|,\s*\d{1,3},/i;

/** True when `text` repeats a long run of words from the article. Shorter runs are mostly stock phrases. */
export function copiesArticle(text, article, run = 14) {
  const words = (s) => String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const w = words(text);
  const source = ` ${words(article).join(' ')} `;
  for (let i = 0; i + run <= w.length; i++) if (source.includes(` ${w.slice(i, i + run).join(' ')} `)) return true;
  return false;
}

/** Form answers for one incident from the model, plus warnings for the reviewer. */
export function formAnswers(inc, { today, trackingSince, articleText = '' }) {
  const answers = {};
  const warnings = inc.uncertain.map((u) => plain(u)).filter((u) => u && !EXACT_AGE.test(u)).slice(0, 3);

  if (inc.date) {
    const date = inc.date.trim();
    const real = /^\d{4}-\d{2}(-\d{2})?$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
    if (!real || date > today || date < trackingSince.slice(0, date.length)) warnings.push(`Date left blank: the model's answer (${plain(date, 20)}) can't be right.`);
    else answers.Date = date;
  }
  if (MODE_ANSWERS[inc.mode]) answers['Person struck was'] = MODE_ANSWERS[inc.mode];

  const location = plain(inc.location, 200);
  if (/^\d/.test(location)) warnings.push('Location left blank: the model\'s answer started with a number.');
  else if (location) answers.Location = location;
  const road = plain(inc.road, 100);
  if (road && !/^\d/.test(road)) {
    answers.Road = road;
    const cross = plain(inc.road_cross, 100);
    if (cross) answers['Cross road'] = cross;
    if (cross && inc.at_intersection === true) answers['At the intersection'] = 'yes';
    if (inc.at_intersection === false) answers['At the intersection'] = 'no';
  }

  if (inc.severity) answers.Severity = inc.severity;
  if (inc.people_struck > 1) {
    answers['People struck'] = String(inc.people_struck);
    if (inc.severity === 'killed') {
      if (inc.people_killed >= 1 && inc.people_killed <= inc.people_struck) answers['People killed'] = String(inc.people_killed);
      else warnings.push('Fill in People killed: the model didn\'t give a usable number.');
    }
  }

  if (inc.people_struck > 1 && inc.people_serious >= 1
    && (Number(answers['People killed']) || 0) + inc.people_serious <= inc.people_struck) {
    answers['People seriously injured'] = String(inc.people_serious);
  }

  const time = inc.time && parseTime(inc.time);
  if (time) answers.Time = time;
  if (PLACE_ANSWERS[inc.place]) answers['Where they were'] = PLACE_ANSWERS[inc.place];
  if (AGE_ANSWERS[inc.age] && !(inc.people_struck > 1)) answers['Age group'] = AGE_ANSWERS[inc.age];
  if (VEHICLE_ANSWERS[inc.vehicle_type]) answers.Vehicle = VEHICLE_ANSWERS[inc.vehicle_type];
  if (MOVEMENT_ANSWERS[inc.vehicle_movement]) answers['Driver was'] = MOVEMENT_ANSWERS[inc.vehicle_movement];
  if (inc.left_road === true) answers['Left the road'] = 'yes: onto a sidewalk or pathway, into a park or building';
  const factors = Object.keys(FACTOR_ANSWERS).filter((f) => (inc.factors || []).includes(f));
  if (factors.length) {
    answers['What went wrong'] = Object.entries(FACTOR_ANSWERS).map(([f, label]) => `- [${factors.includes(f) ? 'X' : ' '}] ${label}`).join('\n');
  }
  const AFTER_ANSWERS = { stayed: 'driver stayed', fled: 'driver fled', left_unaware: 'driver left, may not have known' };
  if (AFTER_ANSWERS[inc.driver_after]) answers['After the crash'] = AFTER_ANSWERS[inc.driver_after];
  if (inc.charged === true) {
    answers['Driver charged'] = 'yes';
    const charges = roundAges(plain(inc.charges, 200));
    if (charges && !EXACT_AGE.test(charges)) answers.Charges = charges;
  } else if (inc.charged === false) {
    answers['Driver charged'] = 'no: police said no charges as of the report';
  }

  const notes = roundAges(plain(inc.notes, 450));
  if (EXACT_AGE.test(notes)) warnings.push('Notes left blank: the model gave an exact age.');
  else if (notes) {
    answers.Notes = notes;
    if (copiesArticle(notes, articleText)) warnings.push('Notes repeat the article\'s wording. Rephrase them.');
    if (/\b(?:accident|collided|(?:struck|hit) by an? (?:\w+ )?(?:vehicle|car|truck|bus|suv|van|train))\b(?! driver)/i.test(notes)) {
      warnings.push('Notes may not name the driver as the one who acted.');
    }
  }
  return { answers, warnings };
}

/** Puts answers into the blank fields of an issue body. Returns { body, filled } and leaves the rest untouched. */
export function fillBlankFields(body, answers) {
  const current = parseIssueForm(body);
  const filled = [];
  const parts = String(body).replace(/\r\n/g, '\n').split(/^(?=### )/m);
  const next = parts.map((part, i) => {
    const label = part.match(/^### (.*)/)?.[1].trim();
    if (label === undefined || !answers[label] || current[label]) return part;
    filled.push(label);
    return `### ${label}\n\n${answers[label]}\n${i < parts.length - 1 ? '\n' : ''}`;
  });
  return { body: next.join(''), filled };
}

/** A complete report form with these answers, for a further incident in the same story. */
export function reportBody(answers, intro) {
  return `${intro}\n\n${FORM_FIELDS.map((f) => `### ${f}\n\n${answers[f] || '_No response_'}`).join('\n\n')}\n`;
}

const sharedStreets = (a, b) => {
  const other = streetNames(b || '');
  return streetNames(a || '').filter((s) => other.includes(s)).length;
};

function datesClose(a, b) {
  if (!a || !b) return false;
  if (a.length < 10 || b.length < 10) return a.slice(0, 7) === b.slice(0, 7);
  return Math.abs(Date.parse(a) - Date.parse(b)) <= 86_400_000;
}

/**
 * The entry that already records this incident: { entry, sure }. "Sure" needs the
 * same source or both streets to match; one shared street is only worth a warning.
 */
export function alreadyLogged(data, { date, location, urls }) {
  const keys = new Set(urls.map(normalizeUrl));
  let maybe = null;
  for (const entry of data) {
    if (entry.status === 'retracted' || !datesClose(entry.date, date)) continue;
    const shared = sharedStreets(entry.location, location);
    if (!shared) continue;
    const sameSource = (entry.sources || []).some((s) => keys.has(normalizeUrl(s.url)));
    if (shared >= 2 || sameSource) return { entry, sure: true };
    maybe ||= { entry, sure: false };
  }
  return maybe;
}

const describe = (inc) => [plain(inc.location, 200) || 'location not reported', /^[\d-]+$/.test(inc.date || '') && inc.date].filter(Boolean).join(', ');

export async function run({
  api, issueNumber, labeler, owner, config, city = 'ottawa',
  readData = () => JSON.parse(readFileSync(join(root, 'data', `${city}.json`), 'utf8')),
  readArticle = fetchArticle, extract = extractIncidents, locate = findIntersection,
  today = todayInTimeZone(), log = console.log,
}) {
  if (labeler !== owner) {
    log(`Ignored: label added by ${labeler}, not ${owner}.`);
    return { ok: false, ignored: true };
  }
  const comment = (body) => api('POST', `/issues/${issueNumber}/comments`, { body });
  // The label comes off when nothing was filled in, so adding it again retries.
  const stop = async (message) => {
    await comment(message);
    await api('DELETE', `/issues/${issueNumber}/labels/${LLM_LABEL}`).catch(() => {});
    log(`Nothing filled in on #${issueNumber}.`);
    return { ok: false };
  };
  const again = `then add the \`${LLM_LABEL}\` label again`;

  const issue = await api('GET', `/issues/${issueNumber}`);
  if (issue.pull_request || issue.state !== 'open') return { ok: false, ignored: true };
  const fields = parseIssueForm(issue.body);
  if (formKind(fields) !== 'report') return stop('I can only fill in issues made with the "Report an incident" form.');
  if (!isSetUp(config)) return stop('The Claude sign-in isn\'t set up yet: the `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID` and `ANTHROPIC_ORGANIZATION_ID` repository secrets are needed.');

  const { sources, errors } = readForm(fields, 'report');
  const sourceProblem = errors.find((e) => /google\.com|source URL/i.test(e));
  if (sourceProblem) return stop(`I couldn't read the story: ${sourceProblem} Fix it, ${again}.`);

  const articles = [];
  const unread = [];
  for (const s of sources.slice(0, config.maxSources)) {
    try {
      articles.push(await readArticle(s));
    } catch (err) {
      if (!(err instanceof PrefillError)) throw err;
      unread.push(`${s.url} (${plain(err.message)})`);
    }
  }
  if (!articles.length) {
    return stop(`I couldn't read the story:\n\n${unread.map((u) => `- ${u}`).join('\n')}\n\nFill in the form by hand, or put another outlet's link in Source URL, ${again}.`);
  }
  // The feed's date, when the page itself doesn't give one.
  const feedDate = issue.body.match(/^- Published: (\d{4}-\d{2}-\d{2})/m)?.[1];
  if (!articles[0].published && feedDate) articles[0].published = feedDate;

  let extraction;
  try {
    extraction = await extract(articles, { ...config, client: claudeClient(config) });
  } catch (err) {
    if (!(err instanceof PrefillError)) throw err;
    return stop(`I couldn't fill this in: ${err.message}`);
  }
  const { result, usage } = extraction;
  log(`${config.model}: ${usage?.input_tokens} tokens in, ${usage?.output_tokens} out, ${result.incidents.length} incident(s).`);
  if (!result.relevant || !result.incidents.length) {
    return stop(`This doesn't look like a driver striking someone in Ottawa, so I filled in nothing.${result.reason ? ` ${plain(result.reason)}` : ''}\n\nClose the issue if you agree.`);
  }

  const cfg = CITIES[city];
  const data = readData();
  const urls = sources.map((s) => s.url);
  const articleText = articles.map((a) => a.text).join(' ');
  const logged = [];
  const fresh = [];
  for (const inc of result.incidents) {
    const match = alreadyLogged(data, { date: inc.date, location: inc.location, urls });
    if (match?.sure) logged.push(`${describe(inc)}: \`${match.entry.id}\``);
    else fresh.push({ inc, similar: match?.entry.id });
  }
  if (!fresh.length) {
    return stop(`This looks already logged, so I filled in nothing:\n\n${logged.map((l) => `- ${l}`).join('\n')}\n\nClose the issue if you agree. To add this story as a source, use the **Correct an incident** form.`);
  }

  // A typed location says which of several incidents this issue is about.
  let main = fresh[0];
  let extras = fresh.slice(1);
  if (extras.length && fields.Location) {
    main = fresh.find((f) => sharedStreets(f.inc.location, fields.Location));
    if (!main) return stop(`The story describes several incidents, and none clearly matches "${plain(fields.Location, 200)}":\n\n${fresh.map((f) => `- ${describe(f.inc)}`).join('\n')}\n\nCorrect Location or clear it, ${again}.`);
    extras = [];
  }

  const prepare = async ({ inc, similar }, { wantCoordinates = true } = {}) => {
    const { answers, warnings } = formAnswers(inc, { today, trackingSince: cfg.trackingSince, articleText });
    if (similar) warnings.unshift(`Possibly already logged as \`${similar}\` (same street, about the same day).`);
    let map = null;
    if (wantCoordinates) {
      // A failed lookup is written in the field itself; approval reads that as blank.
      const failed = (why) => { answers.Coordinates = `${LOOKUP_FAILED}: ${why}`; };
      if (inc.cross_streets.length !== 2) {
        failed('the location isn\'t given as two streets that meet.');
      } else {
        try {
          const point = await locate(inc.cross_streets, cfg.bounds);
          if (point) {
            answers.Coordinates = `${point.lat}, ${point.lng}`;
            map = `https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}#map=17/${point.lat}/${point.lng}`;
          } else {
            failed('OpenStreetMap has no single place where these streets meet.');
          }
        } catch (err) {
          log(err.message);
          failed(`the OpenStreetMap servers were busy. Remove the ${LLM_LABEL} label and add it again to retry.`);
        }
      }
    }
    return { answers, warnings, map };
  };

  const { answers, warnings, map } = await prepare(main, { wantCoordinates: !fields.Coordinates });
  // Read the issue again just before saving, in case it was edited meanwhile.
  const latest = await api('GET', `/issues/${issueNumber}`);
  const { body, filled } = fillBlankFields(latest.body, answers);
  const update = {};
  if (filled.length) update.body = body;
  if (/^Incident:?\s*$/i.test(latest.title) && answers.Location) update.title = `Incident: ${answers.Location}`;
  if (Object.keys(update).length) await api('PATCH', `/issues/${issueNumber}`, update);

  // One pre-filled issue per further incident, once per story.
  const opened = [];
  if (extras.length) {
    const comments = await api('GET', `/issues/${issueNumber}/comments?per_page=100`);
    if (comments.some((c) => c.user?.type === 'Bot' && c.body?.includes(EXTRAS_MARKER))) extras = [];
  }
  for (const extra of extras.slice(0, config.maxExtraIssues)) {
    const e = await prepare(extra);
    const more = sources.slice(1).map((s) => [s.url, s.archive].filter(Boolean).join(' ')).join('\n');
    const intro = [
      `**From the same story as #${issueNumber}**, which describes more than one incident. Claude filled this in from the article. Check it against the source, then add the \`approved\` label.`,
      ...(e.warnings.length || e.map ? [''] : []),
      ...(e.map ? [`- [Check the coordinates on a map](${e.map})`] : []),
      ...e.warnings.map((w) => `- ${w}`),
    ].join('\n');
    const created = await api('POST', '/issues', {
      title: `Incident: ${e.answers.Location || 'location not reported'}`,
      body: reportBody({
        ...e.answers, 'Source URL': sources[0].url, 'Archive URL': sources[0].archive, 'More sources': more, 'Source type': fields['Source type'],
      }, intro),
      labels: ['incident', ...(urls.some(isPoliceUrl) ? [POLICE_LABEL] : [])],
    });
    opened.push(`#${created.number}: ${describe(extra.inc)}`);
  }

  const values = parseIssueForm(body); // a failed lookup reads as blank here
  const found = filled.filter((f) => values[f]);
  const lookupProblem = filled.includes('Coordinates') && !values.Coordinates ? [`Coordinates: ${answers.Coordinates}`] : [];
  const blank = ['Date', 'Person struck was', 'Location', 'Coordinates', 'Severity', 'Notes'].filter((f) => !values[f]);
  const section = (title, items) => (items.length ? ['', `**${title}**`, '', ...items.map((i) => `- ${i}`)] : []);
  const lines = [
    found.length
      ? `**Claude filled in the blank fields.** Check them against [the story](${sources[0].url}), then add the \`approved\` label.`
      : '**There was nothing to add.** Every field the story covers was already filled in.',
    ...section('Filled in', found.map((f) => `${f}: ${answers[f]}${f === 'Coordinates' ? ` ([check on a map](${map}))` : ''}`)),
    ...section('Please check', [...warnings, ...lookupProblem]),
    ...(blank.length ? ['', `**Still blank:** ${blank.join(', ')}`] : []),
    ...section('Couldn\'t read', unread),
    ...section('Also in this story, already logged', logged),
    ...section('Also in this story, opened as separate issues', opened),
    ...(opened.length ? ['', EXTRAS_MARKER] : []),
  ];
  await comment(lines.join('\n'));
  log(`Filled in #${issueNumber}: ${found.join(', ') || 'nothing'}. Opened ${opened.length} more.`);
  return { ok: true, filled: found, opened: opened.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const repo = env.GITHUB_REPOSITORY;
  const api = makeApi({ token: env.GITHUB_TOKEN, repo, apiUrl: env.GITHUB_API_URL });
  const issueNumber = Number(env.ISSUE_NUMBER);
  run({
    api,
    issueNumber,
    labeler: env.LABELER,
    owner: repo.split('/')[0],
    city: env.CITY || 'ottawa',
    config: { ...JSON.parse(readFileSync(join(root, 'config', 'prefill.json'), 'utf8')), federation: federationFromEnv(env) },
  }).catch(async (err) => {
    console.error(err);
    process.exitCode = 1;
    await api('POST', `/issues/${issueNumber}/comments`, { body: `Filling this in failed unexpectedly. The [run's log](https://github.com/${repo}/actions/runs/${env.GITHUB_RUN_ID}) has the details.` }).catch(() => {});
    await api('DELETE', `/issues/${issueNumber}/labels/${LLM_LABEL}`).catch(() => {});
  });
}
