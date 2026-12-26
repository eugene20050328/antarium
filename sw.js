/* 蟻境 Antarium — Service Worker
 * 只管理本遊戲的程式快取，不碰遊戲存檔（IndexedDB）與同網域其他專案的快取。
 * 發布新版時：修改 VERSION（需與 js/config.js 的 APP_VERSION 相同），並更新 CORE 清單。
 */
const VERSION = '0.14.29';
const SCOPE = self.registration.scope;                 // 例如 https://xxx.github.io/antarium/
const PREFIX = 'antarium-shell::' + new URL(SCOPE).pathname + '::';
const CACHE = PREFIX + VERSION;

// 核心資源：全部下載成功才算可離線
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/config.js',
  './js/util.js',
  './js/schema.js',
  './js/storage.js',
  './js/backup.js',
  './js/camera.js',
  './js/geometry.js',
  './js/nav.js',
  './js/sim.js',
  './js/life.js',
  './js/yard.js',
  './js/yarddraw.js',
  './js/preydraw.js', './js/relief.js', './js/greenery.js', './js/species.js', './js/attadraw.js', './js/soildraw.js',
  './js/journal.js',
  './js/book.js',
  './js/move.js',
  './js/annex.js',
  './js/leafnest.js',
  './js/place.js', './js/arrange.js',
  './js/leafdraw.js',
  './js/leafhaul.js',
  './js/refuse.js',
  './js/weave.js',
  './js/chores.js',
  './js/sandbox.js',
  './js/hunt.js',
  './js/render.js',
  './js/room.js',
  './js/room3d.js',
  './js/pages.js',
  './js/icons.js',
  './js/pwa.js',
  './js/ui.js',
  './js/main.js',
  './img/room.bin',
  './img/room-a.jpg',
  './img/room-b.jpg',
  './icons/icon-v2-180.png',
  './icons/icon-v2-192.png',
  './icons/icon-v2-512.png',
  './icons/icon-v2-maskable-512.png',
];
const CORE_URLS = CORE.map((p) => new URL(p, SCOPE).href);

async function fetchFresh(url) {
  // 加上版本參數並略過 HTTP 快取，避免把舊檔存進新版本
  const bust = url + (url.includes('?') ? '&' : '?') + '__v=' + encodeURIComponent(VERSION);
  const res = await fetch(new Request(bust, { cache: 'reload', credentials: 'same-origin' }));
  if (!res.ok) throw new Error('下載失敗 ' + res.status + ' ' + url);
  // Safari 不接受「經過轉址」的快取回應用於頁面導覽，因此重新包裝
  if (res.redirected) {
    const body = await res.blob();
    return new Response(body, { status: 200, statusText: 'OK', headers: { 'Content-Type': res.headers.get('Content-Type') || 'text/html' } });
  }
  return res;
}

async function fillCache(urls) {
  const cache = await caches.open(CACHE);
  const results = await Promise.all(urls.map(async (u) => [u, await fetchFresh(u)]));
  // 全部成功後才寫入，任何一項失敗就整個安裝失敗，舊版本保持不變
  await Promise.all(results.map(([u, res]) => cache.put(u, res)));
}

async function missingCore() {
  const cache = await caches.open(CACHE);
  const missing = [];
  for (const u of CORE_URLS) {
    const hit = await cache.match(u);
    if (!hit) missing.push(new URL(u).pathname);
  }
  return missing;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      await fillCache(CORE_URLS);
    } catch (err) {
      await caches.delete(CACHE);   // 只刪自己這個版本的不完整快取
      throw err;
    }
  })());
  // 不自動 skipWaiting：等玩家存檔後按「重新啟動」才切換
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // 只刪除「同一路徑」的舊版程式快取；其他專案與測試站的快取一律不碰
    await Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const msg = event.data || {};
  const port = event.ports && event.ports[0];
  const reply = (data) => { if (port) port.postMessage(data); };
  if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (msg.type === 'STATUS') {
    event.waitUntil(missingCore()
      .then((missing) => reply({ version: VERSION, cache: CACHE, total: CORE_URLS.length, missing }))
      .catch((err) => reply({ version: VERSION, cache: CACHE, total: CORE_URLS.length, missing: ['?'], error: String(err) })));
  } else if (msg.type === 'RECACHE') {
    event.waitUntil(missingCore()
      .then((missing) => fillCache(missing.map((p) => new URL(p, self.location.origin).href)))
      .then(() => missingCore())
      .then((missing) => reply({ version: VERSION, cache: CACHE, total: CORE_URLS.length, missing }))
      .catch((err) => reply({ version: VERSION, cache: CACHE, total: CORE_URLS.length, missing: ['?'], error: String(err) })));
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(SCOPE)) return;
  const clean = url.origin + url.pathname;
  const isCore = CORE_URLS.includes(clean);
  const isNav = req.mode === 'navigate';
  if (!isCore && !isNav) return;   // 其他檔案（例如 tests/）直接走網路

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (isCore) {
      const hit = await cache.match(clean);
      if (hit) return hit;
    }
    try {
      return await fetch(req);
    } catch (err) {
      // 離線時，打開遊戲首頁的導覽改用快取的 index.html
      if (isNav && (url.pathname === new URL(SCOPE).pathname || url.pathname.endsWith('/index.html'))) {
        const idx = await cache.match(new URL('./index.html', SCOPE).href);
        if (idx) return idx;
      }
      throw err;
    }
  })());
});
