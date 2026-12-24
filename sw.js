const CACHE='jarvis-v3';
const FILES=['./','./index.html','./app.js','./manifest.json','./icon.svg'];

self.addEventListener('install',e=>{
 e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).catch(()=>{}));
 self.skipWaiting();
});

self.addEventListener('activate',e=>{
 e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))));
 self.clients.claim();
});

// Siempre pide la versión más nueva a la red (sin usar la copia del navegador).
// Sin conexión, usa la última copia guardada.
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return;
 if(new URL(e.request.url).origin!==location.origin)return;
 e.respondWith(
  fetch(e.request,{cache:'no-store'}).then(res=>{
   if(res&&res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{})}
   return res;
  }).catch(()=>caches.match(e.request,{ignoreSearch:true}))
 );
});
