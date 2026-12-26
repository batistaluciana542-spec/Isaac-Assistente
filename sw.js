/* Service worker do Isaac: deixa o app instalável e abrir rápido. Nunca guarda conversas nem chamadas de API. */
const VERSION='isaac-v1';
const SHELL=['/assets/app.css','/assets/tailwind.css','/assets/isaac-icon.svg','/assets/icons/icon-192.png','/manifest.webmanifest'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(VERSION).then(c=>c.addAll(SHELL).catch(()=>{})).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
 const req=e.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==location.origin)return;
 if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/v1/'))return; // sempre direto na rede
 if(req.mode==='navigate'){
  e.respondWith(fetch(req).then(r=>{const copy=r.clone();if(url.pathname==='/')caches.open(VERSION).then(c=>c.put('/offline-shell',copy)).catch(()=>{});return r}).catch(()=>caches.match('/offline-shell').then(r=>r||new Response('<meta charset="utf-8"><body style="background:#131314;color:#e3e3e3;font-family:sans-serif;padding:2rem"><h2>Isaac sem internet</h2><p>Conecte-se para conversar com o Isaac.</p>',{headers:{'Content-Type':'text/html; charset=utf-8'}}))));
  return;
 }
 if(url.pathname.startsWith('/assets/')){
  e.respondWith(caches.open(VERSION).then(async c=>{
   const hit=await c.match(req);
   const net=fetch(req).then(r=>{if(r.ok)c.put(req,r.clone());return r}).catch(()=>hit);
   return hit||net;
  }));
 }
});
