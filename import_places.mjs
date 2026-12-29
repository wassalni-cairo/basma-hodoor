import fs from 'node:fs';
import crypto from 'node:crypto';
import { pool } from './server/db.mjs';

const places = JSON.parse(fs.readFileSync('places_osm.json', 'utf8'));
const now = new Date().toISOString();
const hav = (a, b, c, d) => {
  const R = 6371000, t = (x) => (x * Math.PI) / 180;
  const dLat = t(c - a), dLng = t(d - b);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

const existing = (await pool.query('SELECT id,name,lat,lng,radius FROM places WHERE active=1')).rows;
console.log('existing places', existing.length);

let added = 0, skipped = 0;
const inserted = [];
for (const p of places) {
  const near = existing.concat(inserted).some((e) => hav(e.lat, e.lng, p.lat, p.lng) < 250);
  if (near) { skipped++; continue; }
  const id = 'osm-' + crypto.randomBytes(6).toString('hex');
  await pool.query(
    'INSERT INTO places (id,name,gov,kind,lat,lng,radius,active,created_at,coords_verified) VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,1)',
    [id, p.name, p.gov || 'غير محدد', p.type, p.lat, p.lon, p.radius, now]
  );
  inserted.push({ id, lat: p.lat, lng: p.lon });
  added++;
}
console.log('added', added, 'skipped(near existing)', skipped);

const stats = (await pool.query("SELECT gov, count(*)::int n FROM places WHERE active=1 GROUP BY gov ORDER BY n DESC")).rows;
const types = (await pool.query("SELECT kind, count(*)::int n FROM places WHERE active=1 GROUP BY kind ORDER BY n DESC")).rows;
const total = (await pool.query('SELECT count(*)::int n FROM places WHERE active=1')).rows[0].n;
console.log('total places', total);
console.log('by type', types.map((t) => t.kind + ':' + t.n).join(', '));
console.log('by gov', stats.map((s) => s.gov + ':' + s.n).join(', '));
await pool.end();
