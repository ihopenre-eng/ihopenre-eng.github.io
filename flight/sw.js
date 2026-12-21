// 한 번 열어 두면 인터넷 없이도 동작하도록 앱 파일 전부를 저장한다.
const CACHE = 'flight-v1';
const ASSETS = ['./', 'index.html', 'app.js', 'tracker.js', 'geo.js', 'data/airports.json', 'data/land.json',
  'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('flight-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 저장본을 먼저 주고, 연결돼 있으면 뒤에서 새 버전을 받아 다음 실행에 쓴다.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const fresh = fetch(req).then((res) => {
        if (res.ok) cache.put(req.url.split('?')[0], res.clone());
        return res;
      });
      if (hit) { fresh.catch(() => {}); return hit; }
      return fresh;
    }),
  );
});
