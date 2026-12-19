const CACHE_NAME = 'treino-md-v13';

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './media.js',
  './parser.js',
  './scheduler.js',
  './storage.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './assets/exercises/supino-inclinado.jpg',
  './assets/exercises/supino-reto.jpg',
  './assets/exercises/crucifixo-maquina.jpg',
  './assets/exercises/crucifixo-inclinado.jpg',
  './assets/exercises/desenvolvimento.jpg',
  './assets/exercises/elevacao-lateral.jpg',
  './assets/exercises/crucifixo-inverso.jpg',
  './assets/exercises/puxada-frontal.jpg',
  './assets/exercises/pulldown.jpg',
  './assets/exercises/remada-baixa.jpg',
  './assets/exercises/remada-curvada.jpg',
  './assets/exercises/remada-unilateral.jpg',
  './assets/exercises/rotacao-externa.jpg',
  './assets/exercises/rotacao-externa-abducao.jpg',
  './assets/exercises/triceps-polia.jpg',
  './assets/exercises/rosca-direta.jpg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => {
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return Response.error();
      }))
  );
});
