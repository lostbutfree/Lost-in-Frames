/* Lost in Frames · service worker
   Met l'app entière en cache (versionnée) pour qu'elle s'ouvre sans réseau.
   Une nouvelle version s'installe en attente : la page affiche « Nouvelle version · Recharger »,
   et elle ne prend la main qu'après ce clic (jamais de rechargement forcé). */
const VERSION = 'df104a8da9d6';
const SCOPE = self.registration.scope;               // .../Lost-in-Frames/ ou .../Lost-in-Frames/dev/
const CACHE = 'lif-app-' + SCOPE + '-' + VERSION;
const FILES = ['./', 'index.html', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-192.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'polices/fraunces-latin.woff2'];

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
  if (req.mode === 'navigate'){
    e.respondWith(caches.open(CACHE).then(c => c.match('index.html')).then(r => r || fetch(req)));
    return;
  }
  e.respondWith(caches.open(CACHE).then(c => c.match(req, {ignoreSearch: true})).then(r => r || fetch(req)));
});
