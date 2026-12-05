/* 비투게더 점수계산기 — 오프라인에서도 열리도록 앱 껍데기만 캐시한다.
   index.html 은 네트워크 우선(수정본이 바로 반영), 나머지 자산은 캐시 우선.
   홍보영상(assets/promo.mp4, 11MB)은 프리캐시에 넣지 않고 서비스워커가 가로채지도 않는다. */
const CACHE = 'beetogether-score-v8';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './assets/queen-char.png',
  './assets/queen.png',
  './assets/worker.png',
  './assets/larva.png',
  './assets/flower.png',
  './assets/env.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 영상(mp4)은 브라우저 기본 동작에 맡긴다(Range 요청·부분 로딩 유지). 캐시도 하지 않는다.
  if (url.pathname.endsWith('.mp4')) return;

  // 폰트는 한 번 받은 뒤 캐시에서 재사용(오프라인에서도 같은 글꼴)
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      }).catch(() => hit))
    );
    return;
  }

  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html')) {
    e.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put('./index.html', copy));
        return res;
      }).catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
