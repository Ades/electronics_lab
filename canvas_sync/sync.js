// Electronics Lab → Canvas: sets "Förberedelse Laboration N" (percent) from the lab-challenge
// progress that the app's API stores in PostgreSQL (electronics_lab.challenge_progress).
//
//   node sync.js             run forever, one pass every INTERVAL seconds
//   node sync.js --once      one pass, then exit
//   node sync.js --dry-run   show what would be set in Canvas, change nothing (implies --once)
//
// Percent per lab = completed checked steps / checked steps of that lab's challenge, rounded down
// (Lab 2 has two challenges: their mean, an unstarted one counting as 0 %).
// The user id typed in the app is matched to the Canvas login_id of a student in the course
// (Canvas "Personer"); USER_MAP overrides that, e.g. "aq5772=Teststudent" (a name or Canvas user id).
// What was last set is kept in electronics_lab.canvas_grades, so only changed grades are sent.
'use strict';
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

// Optional .env next to this file (KEY=value lines); real environment variables win.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (e) { /* no .env */ }

const env = (k, d) => { const v = process.env[k]; if (v === undefined || v === '') { if (d === undefined) { console.error(`Missing ${k}`); process.exit(2); } return d; } return v; };
const CANVAS = env('CANVAS_URL', 'https://mau.instructure.com').replace(/\/+$/, '');
const TOKEN = env('CANVAS_TOKEN');
const COURSE = env('CANVAS_COURSE', '24236');
const PREFIX = env('ASSIGNMENT_PREFIX', 'Förberedelse Laboration');
const INTERVAL = +env('INTERVAL', '900') * 1000;
const SCHEMA = env('PGSCHEMA', 'electronics_lab').replace(/"/g, '');
const USER_MAP = Object.fromEntries(env('USER_MAP', '').split(',').map((s) => s.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]).map(([u, c]) => [u.toLowerCase(), c]));
const DRY = process.argv.includes('--dry-run');
const ONCE = DRY || process.argv.includes('--once');

/** Lab number → the app's challenge ids (js/labs.js). */
const LABS = { 1: ['lab1'], 2: ['lab2a', 'lab2b'], 3: ['lab3'], 4: ['lab4'], 5: ['lab5'], 6: ['lab6'], 7: ['lab7'] };

const pool = new Pool({ connectionString: env('DATABASE_URL'), max: 2 });
const log = (...a) => console.log(new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }), ...a);

/* ---------- Canvas ---------- */
async function canvas(method, url, form) {
  const r = await fetch(url.startsWith('http') ? url : `${CANVAS}/api/v1${url}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form) : undefined,
  });
  const body = await r.json().catch(() => null);
  if (!r.ok || (body && body.errors)) {
    const msg = body && body.errors ? [].concat(body.errors).map((e) => e.message || JSON.stringify(e)).join('; ') : r.statusText;
    throw new Error(`Canvas ${method} ${url.split('?')[0]}: ${r.status} ${msg}`);
  }
  return { body, next: ((r.headers.get('link') || '').match(/<([^>]+)>;\s*rel="next"/) || [])[1] };
}
async function canvasAll(url) {
  const out = [];
  for (let next = url; next;) { const r = await canvas('GET', next); out.push(...r.body); next = r.next; }
  return out;
}

let cache = { at: 0 };
/** Assignments by lab number and course students by login id; refreshed every 10 minutes. */
async function canvasInfo() {
  if (Date.now() - cache.at < 10 * 60 * 1000) return cache;
  const assignments = {};
  for (const a of await canvasAll(`/courses/${COURSE}/assignments?per_page=100&search_term=${encodeURIComponent(PREFIX)}`)) {
    const m = a.name.trim().match(new RegExp('^' + PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(\\d+)$', 'i'));
    if (m) assignments[+m[1]] = { id: a.id, name: a.name, published: a.published, points: a.points_possible };
  }
  const students = [];
  for (const e of await canvasAll(`/courses/${COURSE}/enrollments?per_page=100&type[]=StudentEnrollment&type[]=StudentViewEnrollment&state[]=active&state[]=invited`)) {
    students.push({ id: e.user.id, name: e.user.name, login: (e.user.login_id || '').toLowerCase() });
  }
  cache = { at: Date.now(), assignments, students };
  return cache;
}
/** Canvas student for an app user id, or null. */
function studentFor(user, students) {
  const want = USER_MAP[user];
  if (want) return students.find((s) => String(s.id) === want || s.name.toLowerCase() === want.toLowerCase()) || null;
  return students.find((s) => s.login === user) || null;
}

/* ---------- one pass ---------- */
const warned = new Map(); // key → message, so a lasting problem is logged once, not every pass
function warnOnce(key, msg) { if (warned.get(key) !== msg) { warned.set(key, msg); log('WARN', msg); } }

async function pass() {
  const { assignments, students } = await canvasInfo();
  const ids = Object.values(LABS).flat();
  const { rows } = await pool.query(
    `SELECT user_id, challenge_id, cardinality(steps) AS done, steps_total AS total
       FROM "${SCHEMA}".challenge_progress WHERE challenge_id = ANY($1)`, [ids]);
  const synced = new Map((await pool.query(`SELECT user_id, lab, percent, canvas_user_id FROM "${SCHEMA}".canvas_grades`)).rows
    .map((r) => [`${r.user_id}/${r.lab}`, r]));

  // percent per user and lab
  const frac = new Map();
  for (const r of rows) frac.set(`${r.user_id}/${r.challenge_id}`, Math.min(1, r.done / r.total));
  const users = [...new Set(rows.map((r) => r.user_id))];
  let changed = 0;
  for (const user of users) {
    const st = studentFor(user, students);
    if (!st) { warnOnce('user:' + user, `No student in the course for user id "${user}" – skipped`); continue; }
    for (const [lab, chs] of Object.entries(LABS)) {
      if (!chs.some((c) => frac.has(`${user}/${c}`))) continue; // lab not started: leave Canvas alone
      const percent = Math.floor((100 * chs.reduce((s, c) => s + (frac.get(`${user}/${c}`) || 0), 0)) / chs.length + 1e-9);
      const prev = synced.get(`${user}/${lab}`);
      if (prev && prev.percent === percent && +prev.canvas_user_id === st.id) continue;
      const a = assignments[lab];
      if (!a) { warnOnce('asg:' + lab, `No assignment "${PREFIX} ${lab}" in the course`); continue; }
      // A percent grade is score / points possible: with 0 points Canvas stores every grade as 0 %.
      if (!(a.points > 0)) { warnOnce('pts:' + lab, `"${a.name}" has 0 points possible, so Canvas would store 0 % – set its points (e.g. 100) in Canvas; skipped until then`); cache.at = 0; continue; }
      const what = `${user} → ${st.name}: ${a.name} = ${percent} %`;
      if (DRY) { log('would set', what); changed++; continue; }
      try {
        const { body } = await canvas('PUT', `/courses/${COURSE}/assignments/${a.id}/submissions/${st.id}`, { 'submission[posted_grade]': `${percent}%` });
        await pool.query(
          `INSERT INTO "${SCHEMA}".canvas_grades (user_id, lab, canvas_user_id, percent, synced_at) VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (user_id, lab) DO UPDATE SET canvas_user_id = EXCLUDED.canvas_user_id, percent = EXCLUDED.percent, synced_at = now()`,
          [user, +lab, st.id, percent]);
        warned.delete(`put:${user}/${lab}`);
        log('set', what, `(Canvas grade: ${body.grade})`);
        changed++;
      } catch (e) {
        const hint = !a.published ? ' – the assignment is unpublished; publish it in Canvas' : '';
        warnOnce(`put:${user}/${lab}`, `${what} failed: ${e.message}${hint}`);
        if (!a.published) cache.at = 0; // re-read assignments next pass, in case it was published
      }
    }
  }
  return changed;
}

/* ---------- main ---------- */
(async () => {
  log(`canvas_sync: course ${COURSE}, "${PREFIX} N"${DRY ? ', dry run' : ONCE ? ', once' : `, every ${INTERVAL / 1000} s`}` +
    (Object.keys(USER_MAP).length ? `, user map ${JSON.stringify(USER_MAP)}` : ''));
  for (;;) {
    try { const n = await pass(); if (ONCE) log(`${n} grade(s) ${DRY ? 'would change' : 'set'}`); }
    catch (e) { log('ERROR', e.message); if (ONCE) process.exitCode = 1; }
    if (ONCE) break;
    await new Promise((r) => setTimeout(r, INTERVAL));
  }
  await pool.end();
})();
