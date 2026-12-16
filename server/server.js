// Electronics Lab API: stores each user's challenge progress in PostgreSQL.
//   GET /api/state/:user  -> { state: {...} | null }
//   PUT /api/state/:user  body { ... }  -> { ok: true }
// Config (environment): DATABASE_URL, PGSCHEMA (default electronics_lab), PORT (default 3000),
// STATIC_ROOT (optional, for local development: also serve the site from that folder).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const SCHEMA = process.env.PGSCHEMA || 'electronics_lab';
const PORT = +process.env.PORT || 3000;
const MAX_BODY = 64 * 1024;
const USER_RE = /^[a-z0-9._@-]{1,64}$/;

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const TABLE = `"${SCHEMA.replace(/"/g, '')}".challenge_state`;

const STATIC_ROOT = process.env.STATIC_ROOT && path.resolve(process.env.STATIC_ROOT);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
const serveStatic = (pathname, res) => {
  const file = path.join(STATIC_ROOT, path.normalize(decodeURIComponent(pathname)).replace(/^([/\\]|\.\.)+/, ''));
  const f = file.endsWith(path.sep) || pathname === '/' ? path.join(file, 'index.html') : file;
  if (!f.startsWith(STATIC_ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
};

const send = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

const readBody = (req) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('Body too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (STATIC_ROOT && !url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res);
    if (url.pathname === '/api/health') return send(res, 200, { ok: true });
    const m = url.pathname.match(/^\/api\/state\/([^/]+)$/);
    if (!m) return send(res, 404, { error: 'Not found' });
    const user = decodeURIComponent(m[1]).trim().toLowerCase();
    if (!USER_RE.test(user)) return send(res, 400, { error: 'Invalid user id' });

    if (req.method === 'GET') {
      const r = await pool.query(`SELECT state FROM ${TABLE} WHERE user_id = $1`, [user]);
      return send(res, 200, { state: r.rows.length ? r.rows[0].state : null });
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      let state;
      try { state = JSON.parse(await readBody(req)); } catch (e) { return send(res, e.code || 400, { error: e.code ? e.message : 'Invalid JSON' }); }
      if (!state || typeof state !== 'object' || Array.isArray(state)) return send(res, 400, { error: 'State must be an object' });
      await pool.query(
        `INSERT INTO ${TABLE} (user_id, state, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (user_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
        [user, state]);
      return send(res, 200, { ok: true });
    }
    send(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'Server error' });
  }
}).listen(PORT, () => console.log(`electronics_lab api on :${PORT} (schema ${SCHEMA})`));
