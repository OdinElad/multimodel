// Tahazit service worker: offline app shell + unusual-weather notifications.
const CACHE='mm-shell-v50';
const SHELL=['./','index.html','manifest.json','icons/icon-192.png','icons/icon-512.png','fonts/heebo-hebrew.woff2','fonts/heebo-latin.woff2','fonts/heebo-latin-ext.woff2'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  // Only good answers are kept (an error page must never become the offline app), and never the ?v= version checks.
  // The app opened as ./?apk=... is kept as index.html.
  const nav=e.request.mode==='navigate',home=nav&&/\/(index\.html)?$/.test(u.pathname);
  const key=home?'index.html':u.search?null:e.request;
  const saved=()=>caches.match(key||e.request).then(r=>r||(nav?caches.match('index.html'):undefined));
  e.respondWith(fetch(e.request).then(r=>{
    if(r.ok&&r.type==='basic'){if(key){const c=r.clone();caches.open(CACHE).then(x=>x.put(key,c)).catch(()=>{})}return r}
    return home&&r.status>=500?saved().then(s=>s||r):r;
  }).catch(()=>saved().then(r=>r||Response.error())));
});
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(err){d={title:'Tahazit',body:e.data?e.data.text():''}}
  // A safety alert that reached the phone late, inside the person's quiet hours, shows without a sound
  const h=new Date().getHours(),q=Array.isArray(d.q)?d.q:null,quiet=!!q&&q[0]!==q[1]&&(q[0]<q[1]?h>=q[0]&&h<q[1]:h>=q[0]||h<q[1]);
  e.waitUntil(self.registration.showNotification(d.title||'Tahazit',{silent:quiet,
    body:d.body||'',tag:d.tag||'mm',renotify:true,icon:'icons/icon-192.png',badge:'icons/badge-96.png',
    data:{url:d.url||self.registration.scope},lang:d.lang||undefined
  }));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const url=(e.notification.data&&e.notification.data.url)||self.registration.scope;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    for(const c of list){if(c.url.startsWith(self.registration.scope)&&'focus' in c)return c.focus()}
    return self.clients.openWindow(url);
  }));
});
