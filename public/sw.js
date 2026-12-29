// 서비스 워커: 알림 + 오프라인에서도 최신 앱 화면·짝이 맞는 에셋·돌 텍스처 열기
// 기록 데이터(Supabase)는 다른 출처라 여기서 저장하지 않는다 (앱이 따로 처리).
const CACHE = 'shell-v4';

const STATIC_ASSETS = [
  '/manifest.webmanifest',
  '/icon-192.png',
  '/textures/stone-bg-light.webp',
  '/textures/stone-bg-dark.webp',
  '/textures/dial-plate-light.webp',
  '/textures/dial-plate-dark.webp',
  '/textures/dial-dish-light.webp',
  '/textures/dial-dish-dark.webp',
  '/textures/stone-honed-light.webp',
  '/textures/stone-honed-dark.webp',
  '/textures/stone-clay-light.webp',
  '/textures/stone-clay-dark.webp',
];

function extractHtmlAssets(html) {
  return [...new Set(html.match(/\/assets\/[^"' )>]+/g) ?? [])];
}

function extractTextAssets(text, ownerPath = '/assets/index.js') {
  const out = new Set();
  const absMatches = text.match(/\/?assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?|webp|png|svg)/g) ?? [];
  for (const p of absMatches) {
    out.add(p.startsWith('/') ? p : `/${p}`);
  }
  const relMatches = text.match(/\.\.?\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?|webp|png|svg)/g) ?? [];
  for (const p of relMatches) {
    try {
      const resolved = new URL(p, `https://sw.invalid${ownerPath}`).pathname;
      if (resolved.startsWith('/assets/')) out.add(resolved);
    } catch {
      /* 잘못된 상대 경로 무시 */
    }
  }
  return [...out];
}

async function fetchOk(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`SW fetch failed: ${url} (${res.status})`);
  return res;
}

async function cacheAssetIfNeeded(cache, path) {
  const hit = await cache.match(path, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetchOk(path);
  const copy = res.clone();
  await cache.put(path, copy);
  return res;
}

const FIGURE_ASSET_RE = /^\/assets\/(?:StatuePage|mountStatue|mountHeroine|figure-stage)-/;

async function collectAndCacheBuildAssets(cache, htmlAssets) {
  const keep = new Set(htmlAssets);
  const visited = new Set();
  const queue = [...htmlAssets];

  while (queue.length > 0) {
    const batch = queue.splice(0, queue.length);
    const nextDeps = [];
    for (const path of batch) {
      if (visited.has(path)) continue;
      visited.add(path);
      if (!path.endsWith('.js') && !path.endsWith('.css')) continue;
      try {
        const cached = await cache.match(path, { ignoreVary: true });
        if (!cached) continue;
        const text = await cached.clone().text();
        for (const dep of extractTextAssets(text, path)) {
          keep.add(dep);
          if (visited.has(dep) || queue.includes(dep) || nextDeps.includes(dep)) continue;
          // 석상과 캐릭터는 화면을 연 뒤에만 받되, 이미 저장된 현재 판의 묶음은 지우지 않도록 계속 살핀다.
          if (FIGURE_ASSET_RE.test(dep)) {
            if (await cache.match(dep, { ignoreVary: true })) queue.push(dep);
            continue;
          }
          nextDeps.push(dep);
        }
      } catch {
        /* 에셋 파싱 실패 시 지금까지 모은 목록만 유지 */
      }
    }
    if (nextDeps.length > 0) {
      // 지연 청크(TopSets·머신 목록 등)와 폰트는 하나가 실패해도 설치를 막지 않는다
      await Promise.all(nextDeps.map((dep) => cacheAssetIfNeeded(cache, dep).catch(() => null)));
      queue.push(...nextDeps);
    }
  }
  return keep;
}

async function pruneStaleAssets(cache, keepAssets) {
  try {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // 열려 있는 다른 옛 창이 남아 있을 때는 옛 /assets/ 정리를 미뤄 깨짐을 막는다
    if (windowClients.length > 1) return;
    const keys = await cache.keys();
    await Promise.all(
      keys.map((req) => {
        const pathname = new URL(req.url).pathname;
        if (pathname.startsWith('/assets/') && !keepAssets.has(pathname)) {
          return cache.delete(req);
        }
        return Promise.resolve(false);
      }),
    );
  } catch {
    /* 정리 실패 시 화면 동작을 막지 않는다 */
  }
}

async function deleteOldCaches() {
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
}

async function cacheBuildBundle(cache, indexCopy, html) {
  const htmlAssets = extractHtmlAssets(html);
  await Promise.all(htmlAssets.map((path) => cacheAssetIfNeeded(cache, path)));
  // 1단계(TopSets·Settings 등)와 2단계(머신 브랜드별 카탈로그 등) 지연 청크·폰트를 재귀적으로 저장
  const [keepAssets] = await Promise.all([
    collectAndCacheBuildAssets(cache, htmlAssets),
    Promise.all(STATIC_ASSETS.map((path) => cacheAssetIfNeeded(cache, path))),
  ]);
  // index.html은 짝이 맞는 /assets/와 돌 그림이 모두 저장된 뒤 마지막에 기록한다
  await cache.put('/index.html', indexCopy);
  await pruneStaleAssets(cache, keepAssets);
}

async function precache() {
  const cache = await caches.open(CACHE);
  const indexRes = await fetchOk('/index.html', { cache: 'no-store' });
  const indexCopy = indexRes.clone();
  const html = await indexRes.text();
  await cacheBuildBundle(cache, indexCopy, html);
}

async function syncNavigateBuild(res, htmlCopy) {
  const cache = await caches.open(CACHE);
  const html = await htmlCopy.text();
  const cachedHtmlRes = new Response(html, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
  await cacheBuildBundle(cache, cachedHtmlRes, html);
  await deleteOldCaches().catch(() => {});
}

async function putInCache(key, resCopy) {
  try {
    const cache = await caches.open(CACHE);
    await cache.put(key, resCopy);
  } catch {
    /* 저장 실패 시 네트워크 응답을 막지 않는다 */
  }
}

self.addEventListener('install', (event) => {
  // 새 저장본(precache)이 성공적으로 준비된 뒤에만 skipWaiting → activate에서 옛 저장본 정리
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(deleteOldCaches().then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname === '/sw.js') return;
  // 비공개 머신 사진과 signed URL은 오프라인 캐시에 남기지 않고 네트워크로 바로 통과시킨다
  if (
    url.href.includes('/__private_machine_photos/') ||
    url.href.includes('machine-photos') ||
    url.href.includes('/storage/v1/object/sign/')
  ) {
    return;
  }

  // 화면 이동: 네트워크 먼저 → 새 판 /index.html과 짝 /assets/ 함께 저장, 실패 시 저장본 반환
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const htmlCopy = res.clone();
            event.waitUntil(syncNavigateBuild(res, htmlCopy).catch(() => {}));
          }
          return res;
        })
        .catch(() => caches.match('/index.html', { ignoreVary: true }).then((r) => r || Response.error())),
    );
    return;
  }

  // 해시가 붙은 빌드 파일: 저장본 먼저 (내용이 바뀌면 이름이 바뀐다)
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then((hit) => {
        if (hit) return hit;
        return fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              event.waitUntil(putInCache(req, copy));
            }
            return res;
          })
          .catch(() => Response.error());
      }),
    );
    return;
  }

  // 회사 로고: 저장본을 바로 보여 주고, 새 그림은 뒤에서 받아 다음번에 쓴다
  if (url.pathname.startsWith('/brands/')) {
    const fresh = fetch(req).then(async (res) => {
      if (res.ok) await putInCache(req, res.clone());
      return res;
    });
    event.waitUntil(fresh.catch(() => {}));
    event.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fresh).catch(() => Response.error()));
    return;
  }

  // 돌 그림·아이콘·매니페스트 등: 네트워크 먼저, 응답 돌려주기 전에 복사 후 실패 시 저장본
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil(putInCache(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreVary: true }).then((r) => r || Response.error())),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || '보디빌딩', {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag || 'reminder',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && 'focus' in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
