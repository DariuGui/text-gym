const CACHE_NAME = 'treino-md-v22';
const NETWORK_TIMEOUT_MS = 2500;

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './tempo.css',
  './app.js',
  './audio.js',
  './coach.js',
  './demo-sheet.js',
  './iso-timer.js',
  './media.js',
  './parser.js',
  './progress.js',
  './progress-ui.js',
  './scheduler.js',
  './sheets.js',
  './storage.js',
  './tempo.js',
  './ui-dialogs.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

const IMAGE_ASSETS = [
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
  './assets/exercises/rosca-direta.jpg',
  './assets/exercises/triceps-frances.jpg',
  './assets/exercises/rosca-martelo.jpg',
  './assets/exercises/agachamento.jpg',
  './assets/exercises/agachamento-goblet.jpg',
  './assets/exercises/leg-press.jpg',
  './assets/exercises/stiff.jpg',
  './assets/exercises/mesa-flexora.jpg',
  './assets/exercises/cadeira-extensora.jpg',
  './assets/exercises/cadeira-abdutora.jpg',
  './assets/exercises/elevacao-pelvica.jpg',
  './assets/exercises/cadeira-adutora.jpg',
  './assets/exercises/gluteo-maquina.jpg',
  './assets/exercises/panturrilha.jpg',
  './assets/exercises/abdominal-crunch.jpg',
  './assets/exercises/abdominal-infra.jpg',
  './assets/exercises/abdominal-bicicleta.jpg',
  './assets/exercises/prancha.jpg',
  './assets/exercises/alongar-iliopsoas.jpg',
  './assets/exercises/alongamento-melhor-do-mundo.jpg',
  './assets/exercises/alongar-posterior.jpg',
  './assets/exercises/abducao-quadril-solo.jpg',
  './assets/exercises/gato-cavalo.jpg',
  './assets/exercises/perdigueiro.jpg',
  './assets/exercises/iwt-ywt.jpg',
  './assets/exercises/abracar-bola-suica.jpg',
  './assets/exercises/deitar-bola-suica.jpg',
  './assets/exercises/aducao-bola-suica.jpg',
  './assets/exercises/flexao-joelho-bola-suica.jpg'
];

function isStaticMediaRequest(pathname) {
  return pathname.includes('/assets/exercises/') || /\.(jpg|jpeg|png|webp|svg|ico)$/i.test(pathname);
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Network timeout')), timeoutMs);
    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_ASSETS);
      // Imagens são pré-cacheadas de forma resiliente para 1 falha de rede não abortar o update
      await Promise.allSettled(IMAGE_ASSETS.map((asset) => cache.add(asset)));
    })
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

  // Cache-first para imagens e ícones: carregamento instantâneo mesmo com 4G fraco na academia
  if (isStaticMediaRequest(url.pathname)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        }).catch(() => Response.error());
      })
    );
    return;
  }

  // Network-first com timeout curto para app shell (HTML/JS/CSS)
  event.respondWith(
    fetchWithTimeout(event.request, NETWORK_TIMEOUT_MS)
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
