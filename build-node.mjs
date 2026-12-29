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

fs.writeFileSync(path.join(pub, 'sw.js'), `const C='basma-v1';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.pathname.startsWith('/api/'))return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(C).then(k=>k.put(e.request,c));return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match('/'))));
});`);
console.log('built public/index.html', (html.length/1024).toFixed(1)+' KB');
