/* Lost in Frames · service worker
   Met l'app entière en cache (versionnée) pour qu'elle s'ouvre sans réseau.
   Une nouvelle version s'installe en attente : la page affiche « Nouvelle version · Recharger »,
   et elle ne prend la main qu'après ce clic (jamais de rechargement forcé). */
const VERSION = '__VERSION__';
const SCOPE = self.registration.scope;               // https://lostinframes.github.io/ ou .../dev/
const CACHE = 'lif-app-' + SCOPE + '-' + VERSION;
const FILES = ['./', 'index.html', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/lost-but-free.png', 'icons/pied-lost-but-free.webp', 'icons/pied-lost-in-frames.webp', 'icons/pied-lost-in-waves.webp', 'icons/icon-512.png', 'icons/icon-maskable-192.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'polices/fraunces-latin.woff2', 'polices/ibm-plex-mono-latin.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))));
});
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k.startsWith('lif-app-' + SCOPE + '-') && k !== CACHE).map(k => caches.delete(k))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!url.href.startsWith(SCOPE)) return;                                  // TMDB, Firebase… : réseau normal
  if (!SCOPE.endsWith('/dev/') && url.href.startsWith(SCOPE + 'dev/')) return; // la prod ne touche pas au site de test
  if (!SCOPE.includes('/lostinframes-dev/') && url.pathname.startsWith('/lostinframes-dev/')) return; // ni au nouveau site de test
  if (req.mode === 'navigate'){
    e.respondWith(caches.open(CACHE).then(c => c.match('index.html')).then(r => r || fetch(req)));
    return;
  }
  e.respondWith(caches.open(CACHE).then(c => c.match(req, {ignoreSearch: true})).then(r => r || fetch(req)));
});

// ----- notification du matin : sorties du jour préparées par l'app (IndexedDB « mediatheque », clé lif_notif_plan) -----
function idb(){ return new Promise((res, rej) => { const r = indexedDB.open('__IDB_MEDIA__'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function idbGet(d, k){ return new Promise((res, rej) => { if (!d.objectStoreNames.contains('cache')) return res(null); const r = d.transaction('cache').objectStore('cache').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function idbSet(d, k, v){ return new Promise(res => { const tx = d.transaction('cache', 'readwrite'); tx.objectStore('cache').put(v, k); tx.oncomplete = tx.onerror = () => res(); }); }
async function morningNotif(){
  const d = await idb();
  try{
    const plan = await idbGet(d, 'lif_notif_plan'), last = await idbGet(d, 'lif_notif_last');
    const t = new Date(), day = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    if (!plan || !plan.plan || last === day) return;
    const l = plan.plan[day] || [];
    if (!l.length) return;
    const names = l.map(x => x.t + (x.sub ? ' ' + x.sub : ''));
    await self.registration.showNotification(l.length === 1 ? 'Sortie du jour' : l.length + ' sorties aujourd\u2019hui', {
      body: names.slice(0, 4).join('\n') + (names.length > 4 ? '\n+ ' + (names.length - 4) + ' autres' : ''),
      icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'lif-sorties', data: {url: SCOPE}});
    await idbSet(d, 'lif_notif_last', day);   // une seule notification par jour, même si /dev/ et la prod tournent
  } finally { d.close(); }
}
self.addEventListener('periodicsync', e => { if (e.tag === 'lif-sorties') e.waitUntil(morningNotif()); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(cs => {
    for (const c of cs) if (c.url.startsWith(SCOPE) && 'focus' in c) return c.focus();
    return self.clients.openWindow(SCOPE);
  }));
});
