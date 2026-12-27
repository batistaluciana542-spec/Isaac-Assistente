/* Service worker do Isaac: deixa o app instalável e abrir rápido. Nunca guarda conversas nem chamadas de API. */
const VERSION='isaac-v4';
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
   // Rede primeiro: a atualização aparece na hora. Sem internet, usa a cópia guardada.
   try{const r=await fetch(req);if(r.ok)c.put(req,r.clone());return r}catch(_){const hit=await c.match(req);if(hit)return hit;throw _}
  }));
 }
});

/* Avisos com o app fechado: o push chega sem texto; buscamos o texto no servidor pelo identificador da assinatura. */
async function sha40(text){const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,40)}
self.addEventListener('push',e=>{
 e.waitUntil((async()=>{
  let items=[];
  try{
   const sub=await self.registration.pushManager.getSubscription();
   if(sub){const r=await fetch('/api/push/pending?h='+await sha40(sub.endpoint),{cache:'no-store'});items=(await r.json()).items||[]}
  }catch(_){}
  if(!items.length)items=[{text:'Você tem um aviso do Isaac.'}];
  await Promise.all(items.map(i=>self.registration.showNotification('Isaac',{body:i.text,tag:'isaac-'+i.text,icon:'/assets/icons/icon-192.png',badge:'/assets/icons/icon-192.png',vibrate:[120,60,120],data:{url:'/'}})));
 })());
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
  for(const c of list){if('focus' in c)return c.focus()}
  return self.clients.openWindow((e.notification.data&&e.notification.data.url)||'/');
 }));
});
