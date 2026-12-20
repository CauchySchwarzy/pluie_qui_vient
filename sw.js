// Service worker : rend l'application installable et garde l'interface en mémoire.
// Les fichiers de l'appli sont pris sur le réseau d'abord (pour avoir toujours la dernière version),
// la copie en mémoire ne sert que hors connexion. Les données météo ne sont jamais mises en cache.
const CACHE = 'pluie-v3';
const SHELL = ['./', 'index.html', 'app.js', 'nowcast.js', 'lib/leaflet.js', 'lib/leaflet.css', 'lib/archivo-latin.woff2', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // météo, radar, carte : réseau direct
  e.respondWith(
    fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request))
  );
});
