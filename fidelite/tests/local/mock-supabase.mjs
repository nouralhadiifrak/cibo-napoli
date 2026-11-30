// LOCAL TESTS ONLY. Serves the site AND imitates the few Supabase endpoints the site uses, backed by a local
// Postgres that has 00_fake_supabase.sql + 01_schema.sql. Every call runs with the same role (anon / authenticated)
// and JWT claims that Supabase would use, so the database security is exercised for real.
// Usage: PGDATABASE=demo node tests/local/mock-supabase.mjs   (needs the "pg" package: npm i pg)
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { root } from '../../scripts/load-config.mjs';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const pool = new Pool();
const PORT = Number(process.env.PORT || 8787);
const ORIGIN = `http://localhost:${PORT}`;
const KEY = 'sb_publishable_local_test_key';
const PASSWORD = process.env.TEST_PASSWORD || 'test-password-123';
const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.x`;
const claimsOf = (req) => {
  const a = req.headers.authorization || '';
  if (!a.startsWith('Bearer ') || a.slice(7) === KEY) return { role: 'anon' };
  try { return JSON.parse(Buffer.from(a.slice(7).split('.')[1], 'base64url').toString()); } catch { return null; }
};

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

// vercel.json "source" patterns → RegExp (enough for the patterns we use)
function matches(source, p) {
  return new RegExp('^' + source.replace(/\\\./g, '\\.') + '$').test(p);
}
function applyHeaders(res, p) {
  for (const rule of vercel.headers) if (matches(rule.source, p)) for (const h of rule.headers) {
    res.setHeader(h.key, h.key === 'Content-Security-Policy' ? h.value.replace('; upgrade-insecure-requests', '') : h.value);
  }
}

function send(res, status, body, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...extra });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString();
  return s ? JSON.parse(s) : {};
}

async function rpc(req, res, fn) {
  if (req.headers.apikey !== KEY) return send(res, 401, { message: 'No API key found in request' });
  const claims = claimsOf(req);
  if (!claims) return send(res, 401, { message: 'bad jwt' });
  const role = claims.role === 'authenticated' ? 'authenticated' : 'anon';
  const args = await readBody(req);
  const c = await pool.connect();
  try {
    const meta = await c.query(
      `select p.proretset from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [fn]);
    if (!meta.rowCount) return send(res, 404, { code: 'PGRST202', message: 'function not found' });
    const names = Object.keys(args).filter((k) => /^p_[a-z_]+$/.test(k));
    const call = `public.${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
    const q = meta.rows[0].proretset ? `select coalesce(jsonb_agg(t), '[]'::jsonb) as r from ${call} t` : `select to_jsonb(${call}) as r`;
    await c.query('begin');
    await c.query(`set local role ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.headers', $2, true)`,
      [JSON.stringify(claims), JSON.stringify({ 'x-forwarded-for': req.headers['x-test-ip'] || req.socket.remoteAddress })]);
    const r = await c.query(q, names.map((k) => args[k]));
    await c.query('commit');
    return send(res, 200, r.rows[0].r);
  } catch (e) {
    await c.query('rollback').catch(() => {});
    const status = e.code === '42501' ? 403 : e.code === '42883' ? 404 : 400;
    return send(res, status, { code: e.code, message: e.message });
  } finally { c.release(); }
}

async function auth(req, res, p, url) {
  if (p === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
    const { email, password } = await readBody(req);
    const r = await pool.query('select id, email from auth.users where lower(email) = lower($1)', [email]);
    if (!r.rowCount || password !== PASSWORD) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials' });
    await pool.query('update auth.users set last_sign_in_at = now() where id = $1', [r.rows[0].id]);
    const user = { id: r.rows[0].id, email: r.rows[0].email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} };
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return send(res, 200, { access_token: jwt({ sub: user.id, role: 'authenticated', email: user.email, exp }), token_type: 'bearer',
      expires_in: 3600, expires_at: exp, refresh_token: 'local-refresh', user });
  }
  if (p === '/auth/v1/user') {
    const c = claimsOf(req);
    if (!c || c.role !== 'authenticated') return send(res, 401, { message: 'not signed in' });
    return send(res, 200, { id: c.sub, email: c.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} });
  }
  if (p === '/auth/v1/logout') return send(res, 204);
  return send(res, 404, { message: 'not in mock' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  const p = decodeURIComponent(url.pathname);
  try {
    if (req.method === 'OPTIONS') return send(res, 204, undefined, { 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
    if (p.startsWith('/rest/v1/rpc/')) return await rpc(req, res, p.slice('/rest/v1/rpc/'.length));
    if (p.startsWith('/rest/v1/')) return send(res, 404, { message: 'tables are not exposed in the mock either' });
    if (p.startsWith('/auth/v1/')) return await auth(req, res, p, url);

    // static files, with the vercel.json headers
    let file = path.join(root, p);
    if (!file.startsWith(root)) return send(res, 403, {});
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!p.endsWith('/')) { res.writeHead(308, { Location: p + '/' }); return res.end(); }
      file = path.join(file, 'index.html');
    }
    if (!existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end(readFileSync(path.join(root, '404.html'))); }
    applyHeaders(res, p);
    let body = readFileSync(file);
    if (p === '/config.js' && !process.env.DEMO) { // point the site at this mock instead of a real Supabase project
      body = body.toString().replace(/url: '[^']*'/, `url: '${ORIGIN}'`).replace(/publishableKey: '[^']*'/, `publishableKey: '${KEY}'`);
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    console.error(e);
    send(res, 500, { message: String(e.message) });
  }
}).listen(PORT, () => console.log(`mock on ${ORIGIN}  (password for every staff account: ${PASSWORD})`));
