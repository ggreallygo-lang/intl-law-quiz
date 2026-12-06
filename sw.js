/* 离线引擎 v63.1：计算机与 AI 学习空间（Course 1 M1-M6 84 题 + Course 2 M1-M6 84 题完结版 + 实战主线驾驶舱）；navigate 网络优先防滞留 */
const CACHE = 'card-quiz-v631-cs-ai';
const PREFIX = 'card-quiz-';
const CORE = [
  './',
  './index.html',
  './styles.css',
  './db.js',
  './rich-text.js',
  './domain-config.js',
  './course-cs.js',
  './course-ai.js',
  './course-finance.js',
  './courses-registry.js',
  './learning-roadmap.js',
  './markdown-lite.js',
  './course-ui.js',
  './parser.js',
  './slicer.js',
  './scheduler.js',
  './scoring.js',
  './exam.js',
  './sfx.js',
  './bgm.js',
  './ai.js',
  './asr.js',
  './app.js'
];
const DECOR = ['./manifest.webmanifest', './icon.svg', './bg-light.webp', './bg-dark.webp'];
const OPTIONAL = [];
const SHELL = CORE.concat(DECOR, OPTIONAL);

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const failed = [];
    await Promise.all(CORE.map(url =>
      c.add(url).catch(() => { failed.push(url); })
    ));
    if (failed.length) {
      await caches.delete(CACHE).catch(() => {});
      throw new Error('[sw] 核心资源缓存失败，拒绝激活：' + failed.join(','));
    }
    await Promise.all(DECOR.map(url => c.add(url).catch(err => {
      console.warn('[sw] 装饰资源缓存失败（可容忍）：', url, err);
    })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => (k.startsWith(PREFIX) && k !== CACHE) ? caches.delete(k) : null));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  const inShell = SHELL.some(u => url.pathname === new URL(u, self.location.href).pathname);

  // navigate 走网络优先 + 缓存兜底：在线必取最新版，断网无缝降级本地外壳
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).then(res => {
        if (res && res.ok) {
          const cp = res.clone();
          caches.open(CACHE).then(c => c.put('./index.html', cp)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(e.request).then(hit => hit || caches.match('./index.html').then(idx => idx || caches.match('./'))))
    );
    return;
  }

  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (inShell && res.ok) {
        const cp = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, cp)).catch(() => {});
      }
      return res;
    }))
  );
});
