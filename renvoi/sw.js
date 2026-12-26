/* Lost in Frames a déménagé : ce service worker remplace l'ancien, vide sa copie hors ligne et s'efface.
   Une page ouverte n'est jamais rechargée de force ; le renvoi apparaît à la prochaine ouverture. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  const debut = 'lif-app-' + self.registration.scope + '-';
  e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k.startsWith(debut)).map(k => caches.delete(k))))
    .then(() => self.registration.unregister()));
});
