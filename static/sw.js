/* 별별딜리버리 DEX — Service Worker
 * 전략: 네트워크 우선(Network-first) + 오프라인 폴백 캐시
 * - GET 이외 요청(POST 등), 교차 출처 요청, /api/ 요청은 캐시하지 않고 그대로 통과
 * - 내비게이션 요청은 네트워크 우선, 실패(오프라인) 시 캐시된 셸로 폴백
 * - 정적 자산은 네트워크 우선 후 성공 응답만 캐시에 갱신
 */
const CACHE_NAME = 'byulbyul-dex-v1';
const PRECACHE_URLS = [
  '/',
  '/privacy',
  '/manifest.json',
  '/bbdl-logo.png',
  '/static/app.css',
  '/static/app.js',
  '/static/icon-192.png',
  '/static/icon-512.png',
  '/static/brand-logo.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        PRECACHE_URLS.map((url) =>
          fetch(url, { cache: 'reload' })
            .then((res) => (res && res.ok ? cache.put(url, res) : undefined))
            .catch(() => undefined)
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_err) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/healthz') return;

  // 내비게이션: 네트워크 우선, 오프라인일 때만 캐시 사용
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(async () => {
          const hit = await caches.match(req);
          if (hit) return hit;
          if (url.pathname.startsWith('/privacy')) {
            return (await caches.match('/privacy')) || caches.match('/');
          }
          return caches.match('/');
        })
    );
    return;
  }

  // 정적 자산 등: 네트워크 우선, 실패 시 캐시 폴백
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        return new Response('', { status: 504, statusText: 'Offline' });
      })
  );
});
