import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { api } from './api.mjs';
import { db } from './db.mjs';

const env = { DB: db, DEMO: process.env.DEMO === '1' ? '1' : '0' };
const PUB = path.join(process.cwd(), 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const t0 = Date.now();
  const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '-').trim();
  const ua = String(req.headers['user-agent'] || '-').slice(0, 80);
  res.on('finish', () => {
    console.log('REQ ' + new Date().toISOString() + ' ' + req.method + ' ' + url.pathname + ' ' + res.statusCode + ' ' + (Date.now() - t0) + 'ms ip=' + ip + ' ua="' + ua + '"');
  });

  if (url.pathname.startsWith('/api/')) {
    let body = null;
    if (req.method === 'POST' || req.method === 'DELETE') {
      const MAX = 15 * 1024 * 1024; // 15 MB — صور الموبايل بعد الضغط أقل من ده بكتير
      const chunks = [];
      let size = 0, tooBig = false;
      for await (const c of req) {
        size += c.length;
        if (size > MAX) { tooBig = true; break; }
        chunks.push(c);
      }
      if (tooBig) {
        res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'الصورة كبيرة أوي — خد سيلفي تاني أو جرّب صورة أصغر' }));
        return;
      }
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
      catch (e) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'البيانات اللي وصلت للسيرفر مش مكتملة — جرّب تاني' }));
        return;
      }
    }
    const request = { method: req.method, json: async () => body };
    try {
      const r = await api(request, env, url);
      const headers = {};
      r.headers.forEach((v, k) => { headers[k] = v; });
      const buf = Buffer.from(await r.arrayBuffer());
      res.writeHead(r.status, headers);
      res.end(buf);
    } catch (e) {
      console.error('api error', e);
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'حصل خطأ في السيرفر' }));
    }
    return;
  }

  let p = url.pathname;
  if (p === '/' || p.startsWith('/admin') || p.startsWith('/app')) p = '/index.html';
  const safe = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(PUB, safe);
  if (!file.startsWith(PUB)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (e, buf) => {
    if (e) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('الصفحة غير موجودة');
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
      'cache-control': safe === '/index.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(buf);
  });
});

const port = process.env.PORT || 8080;
server.listen(port, () => console.log('basma listening on ' + port));

// ---------------------------------------------------------------------------
// مُحدِّث سجل DNS المجاني (dynv6): السجل بيتمسح لو المنطقة قعدت بدون تحديث،
// فبنجددها كل 10 دقايق. التوكن بييجي من متغير بيئة (مش في الكود).
// ---------------------------------------------------------------------------
const DDNS_HOST = process.env.DDNS_HOSTNAME || '';
const DDNS_TOKEN = process.env.DDNS_TOKEN || '';
const DDNS_IP = process.env.DDNS_IPV4 || '';
async function refreshDdns() {
  if (!DDNS_HOST || !DDNS_TOKEN) return;
  try {
    const u = 'https://dynv6.com/api/update?hostname=' + encodeURIComponent(DDNS_HOST) +
      '&token=' + encodeURIComponent(DDNS_TOKEN) + (DDNS_IP ? '&ipv4=' + encodeURIComponent(DDNS_IP) : '');
    const r = await fetch(u, { headers: { 'user-agent': 'basma-hodoor/1.0 (+render)' }, signal: AbortSignal.timeout(45000) });
    console.log('DDNS ' + new Date().toISOString() + ' ' + DDNS_HOST + ' ' + r.status + ' ' + (await r.text()).slice(0, 80));
  } catch (e) {
    console.log('DDNS error ' + new Date().toISOString() + ' ' + (e && e.message));
  }
}
if (DDNS_HOST && DDNS_TOKEN) {
  refreshDdns();
  setInterval(refreshDdns, 10 * 60 * 1000);
}
