const C='basma-v3';
const OFFLINE='<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>مفيش نت</title><body style="font-family:system-ui;background:#f2f4f6;color:#111;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><div style="font-size:42px">📴</div><h1 style="font-size:18px">مفيش اتصال بالنت</h1><p style="color:#666">اتأكد من النت وجرّب تاني.</p><button onclick="location.reload()" style="padding:12px 22px;border:0;border-radius:12px;background:#0d7c6a;color:#fff;font-size:15px">جرّب تاني</button></div></body></html>';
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
});