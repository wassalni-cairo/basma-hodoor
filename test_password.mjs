import pg from 'pg';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const base = process.env.DATABASE_URL;
const admin = new pg.Pool({ connectionString: base, ssl: { rejectUnauthorized: false } });

await admin.query('DROP DATABASE IF EXISTS basma_test WITH (FORCE)');
await admin.query('CREATE DATABASE basma_test');
console.log('created basma_test');

const testUrl = base.replace('/neondb?', '/basma_test?');
const pool = new pg.Pool({ connectionString: testUrl, ssl: { rejectUnauthorized: false } });
for (const f of ['schema.sql', 'schema2.sql', 'schema3.sql']) await pool.query(fs.readFileSync(f, 'utf8'));
await pool.end();
console.log('schema ok');

process.env.DATABASE_URL = testUrl;
process.env.PORT = '8096';
const srv = spawn('node', ['server/server.mjs'], { env: process.env, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));

const B = 'http://localhost:8096';
const post = async (p, body) => {
  const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let j = {}; try { j = await r.json(); } catch (e) {}
  return { status: r.status, j };
};
const get = async (p) => {
  const r = await fetch(B + p);
  let j = {}; try { j = await r.json(); } catch (e) {}
  return { status: r.status, j };
};

const setup = await post('/api/admin/setup', { password: 'first-pass-123' });
console.log('setup ->', setup.status, 'token', !!setup.j.token);
const tok1 = setup.j.token;

const wrong = await post('/api/admin/password?t=' + tok1, { current: 'nope-nope', next: 'second-pass-456' });
console.log('wrong current ->', wrong.status, wrong.j.error);

const shortPw = await post('/api/admin/password?t=' + tok1, { current: 'first-pass-123', next: 'short' });
console.log('short new ->', shortPw.status, shortPw.j.error);

const chg = await post('/api/admin/password?t=' + tok1, { current: 'first-pass-123', next: 'second-pass-456' });
console.log('change ->', chg.status, 'newToken', !!chg.j.token);
const tok2 = chg.j.token;

console.log('old session ->', (await get('/api/daily?t=' + tok1)).status);
console.log('new session ->', (await get('/api/daily?t=' + tok2)).status);
console.log('login old pw ->', (await post('/api/admin/login', { password: 'first-pass-123' })).status);
console.log('login new pw ->', (await post('/api/admin/login', { password: 'second-pass-456' })).status);

srv.kill();
await new Promise((r) => setTimeout(r, 800));
await admin.query('DROP DATABASE IF EXISTS basma_test WITH (FORCE)');
console.log('dropped basma_test');
await admin.end();
