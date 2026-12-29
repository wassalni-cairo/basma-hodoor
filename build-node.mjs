import fs from 'node:fs';
import path from 'node:path';

const pub = path.resolve('public');
const html = fs.readFileSync(path.join(pub, 'part1.html'), 'utf8') + fs.readFileSync(path.join(pub, 'rest.html'), 'utf8');
fs.writeFileSync(path.join(pub, 'index.html'), html);

const manifest = {
  name: 'بصمة الحضور', short_name: 'بصمة',
  description: 'تسجيل حضور بالموبايل بالمكان والصورة، وتتبع موقع أثناء الشيفت',
  start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
  background_color: '#f2f4f6', theme_color: '#0d7c6a', dir: 'rtl', lang: 'ar',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
  ],
};
fs.writeFileSync(path.join(pub, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2));

fs.writeFileSync(path.join(pub, 'sw.js'), `const C='basma-v3';
const OFFLINE='<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>مفيش نت</title><body style="font-family:system-ui;background:#f2f4f6;color:#111;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><div style="font-size:42px">\u{1F4F4}</div><h1 style="font-size:18px">مفيش اتصال بالنت</h1><p style="color:#666">اتأكد من النت وجرّب تاني.</p><button onclick="location.reload()" style="padding:12px 22px;border:0;border-radius:12px;background:#0d7c6a;color:#fff;font-size:15px">جرّب تاني</button></div></body></html>';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('message',e=>{if(e.data==='skip-waiting')self.skipWaiting()});
self.addEventListener('fetch',e=>{
  const req=e.request, u=new URL(req.url);
  if(req.method!=='GET'||u.pathname.startsWith('/api/'))return;
  if(req.mode==='navigate'){
    e.respondWith(fetch(req,{cache:'no-store'}).catch(()=>new Response(OFFLINE,{headers:{'content-type':'text/html; charset=utf-8'}})));
    return;
  }
  e.respondWith(fetch(req).then(r=>{const c=r.clone();caches.open(C).then(k=>k.put(req,c));return r}).catch(()=>caches.match(req)));
});`);
console.log('built public/index.html', (html.length/1024).toFixed(1)+' KB');
