import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const SW_SOURCE = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8');

class MemCache {
  readonly map = new Map<string, { res: Response; origin: string | null }>();
  private keyOf(req: Request | string): string {
    if (typeof req === 'string') return new URL(req, 'https://app.test').href;
    return new URL(req.url, 'https://app.test').href;
  }
  async match(req: Request | string, opts?: CacheQueryOptions): Promise<Response | undefined> {
    const entry = this.map.get(this.keyOf(req));
    if (!entry) return undefined;
    if (!opts?.ignoreVary && entry.res.headers.get('vary')?.toLowerCase().includes('origin')) {
      const reqOrigin = typeof req === 'string' ? null : req.headers.get('origin');
      if (reqOrigin !== entry.origin) return undefined;
    }
    return entry.res.clone();
  }
  async put(req: Request | string, res: Response): Promise<void> {
    const origin = typeof req === 'string' ? null : req.headers.get('origin');
    this.map.set(this.keyOf(req), { res, origin });
  }
  async add(url: string): Promise<void> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    await this.put(url, res);
  }
  async keys(): Promise<Request[]> {
    return [...this.map.keys()].map((u) => new Request(u));
  }
  async delete(req: Request | string): Promise<boolean> {
    return this.map.delete(this.keyOf(req));
  }
}

function createSwHarness(initialFiles: Record<string, string>, oldCacheName?: string) {
  const files = { ...initialFiles };
  const store = new Map<string, MemCache>();
  if (oldCacheName) {
    const old = new MemCache();
    old.map.set('https://app.test/index.html', { res: new Response('<html>old</html>'), origin: null });
    store.set(oldCacheName, old);
  }

  let online = true;
  let openTabs = [{ url: 'https://app.test/', focused: false, navigate: vi.fn(), focus: vi.fn() }];

  const cachesMock = {
    async open(name: string) {
      let c = store.get(name);
      if (!c) { c = new MemCache(); store.set(name, c); }
      return c;
    },
    async keys() { return [...store.keys()]; },
    async delete(name: string) { return store.delete(name); },
    async match(req: Request | string) {
      for (const c of store.values()) {
        const hit = await c.match(req);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (!online) throw new TypeError('Failed to fetch');
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const rawPath = new URL(url, 'https://app.test').pathname;
    const pathname = rawPath === '/' || !rawPath.includes('.') ? '/index.html' : rawPath;
    if (!(pathname in files)) {
      return new Response('Not Found', { status: 404 });
    }
    const contentType = pathname.endsWith('.html')
      ? 'text/html; charset=utf-8'
      : pathname.endsWith('.js')
        ? 'application/javascript'
        : pathname.endsWith('.css')
          ? 'text/css'
          : pathname.endsWith('.webp')
            ? 'image/webp'
            : 'application/json';
    return new Response(files[pathname], {
      status: 200,
      headers: { 'content-type': contentType, ...(pathname.endsWith('.js') ? { vary: 'Origin' } : {}) },
    });
  });

  const listeners = new Map<string, ((ev: any) => void)[]>();
  const selfMock: any = {
    location: { origin: 'https://app.test' },
    skipWaiting: vi.fn(async () => {}),
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => openTabs),
      openWindow: vi.fn(async () => null),
    },
    registration: {
      showNotification: vi.fn(async () => {}),
    },
    addEventListener(type: string, cb: (ev: any) => void) {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
  };

  vm.runInNewContext(SW_SOURCE, {
    self: selfMock,
    caches: cachesMock,
    fetch: fetchMock,
    Response,
    Request,
    URL,
    Promise,
    Set,
    Error,
  });

  async function dispatchLifecycle(type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = [];
    for (const cb of listeners.get(type) ?? []) {
      cb({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    }
    await Promise.all(waits);
  }

  async function dispatchFetch(pathname: string, opts?: { mode?: 'navigate' | 'cors'; origin?: string; reqOrigin?: string }) {
    const url = `${opts?.origin ?? 'https://app.test'}${pathname}`;
    const waits: Promise<unknown>[] = [];
    let respondWithPromise: Promise<Response> | undefined;
    const reqHeaders = new Headers(opts?.reqOrigin ? { origin: opts.reqOrigin } : undefined);
    const req: any = {
      method: 'GET',
      url,
      mode: opts?.mode ?? 'cors',
      headers: reqHeaders,
    };
    for (const cb of listeners.get('fetch') ?? []) {
      cb({
        request: req,
        waitUntil: (p: Promise<unknown>) => waits.push(p),
        respondWith: (p: Promise<Response>) => { respondWithPromise = p; },
      });
    }
    const res = respondWithPromise ? await respondWithPromise : undefined;
    const text = res ? await res.text() : undefined;
    await Promise.all(waits);
    return { res, text };
  }

  async function dispatchPush(payload: unknown) {
    const waits: Promise<unknown>[] = [];
    for (const cb of listeners.get('push') ?? []) {
      cb({
        data: { json: () => payload, text: () => JSON.stringify(payload) },
        waitUntil: (p: Promise<unknown>) => waits.push(p),
      });
    }
    await Promise.all(waits);
  }

  async function dispatchNotificationClick(urlPath: string) {
    const waits: Promise<unknown>[] = [];
    const close = vi.fn();
    for (const cb of listeners.get('notificationclick') ?? []) {
      cb({
        notification: { close, data: { url: urlPath } },
        waitUntil: (p: Promise<unknown>) => waits.push(p),
      });
    }
    await Promise.all(waits);
    return close;
  }

  return {
    files,
    store,
    setOnline: (v: boolean) => { online = v; },
    setOpenTabs: (tabs: typeof openTabs) => { openTabs = tabs; },
    dispatchLifecycle,
    dispatchFetch,
    dispatchPush,
    dispatchNotificationClick,
    selfMock,
  };
}

const ALL_TEXTURES: Record<string, string> = {
  '/manifest.webmanifest': '{"name":"헬스"}',
  '/icon-192.png': 'png',
  '/textures/stone-bg-light.webp': 'bg-l',
  '/textures/stone-bg-dark.webp': 'bg-d',
  '/textures/dial-plate-light.webp': 'plate-l',
  '/textures/dial-plate-dark.webp': 'plate-d',
  '/textures/dial-dish-light.webp': 'dish-l',
  '/textures/dial-dish-dark.webp': 'dish-d',
  '/textures/stone-honed-light.webp': 'honed-l',
  '/textures/stone-honed-dark.webp': 'honed-d',
  '/textures/stone-clay-light.webp': 'clay-l',
  '/textures/stone-clay-dark.webp': 'clay-d',
};

describe('public/sw.js 오프라인 새 판·캐시·푸시 검증', () => {
  it('install 성공 후 activate에서 옛 shell-v3 캐시를 지우고, 도중 실패 시 옛 캐시를 지우지 않는다', async () => {
    const broken = createSwHarness({ '/index.html': '<html>broken</html>' }, 'shell-v3');
    broken.files['/assets/index-111.js'] = 'console.log(1)';
    await expect(broken.dispatchLifecycle('install')).rejects.toThrow();
    expect(broken.selfMock.skipWaiting).not.toHaveBeenCalled();
    expect(broken.store.has('shell-v3')).toBe(true);

    const h = createSwHarness({
      ...ALL_TEXTURES,
      '/index.html': '<script src="/assets/index-A1.js"></script><link href="/assets/index-A1.css">',
      '/assets/index-A1.js': 'import("./Settings-A1.js"); /* assets/Settings-A1.js */',
      '/assets/index-A1.css': 'body{}',
      '/assets/Settings-A1.js': 'settings-v1',
    }, 'shell-v3');

    await h.dispatchLifecycle('install');
    expect(h.store.has('shell-v3')).toBe(true);
    await h.dispatchLifecycle('activate');
    expect(h.store.has('shell-v3')).toBe(false);
    expect(h.store.has('shell-v4')).toBe(true);

    const shell = h.store.get('shell-v4')!;
    expect(await shell.match('/textures/stone-clay-light.webp')).toBeDefined();
    expect(await shell.match('/assets/index-A1.js')).toBeDefined();
  });

  it('응답 소비 전에 복사(res.clone)해 1차·2차 새 판 배포 후 오프라인에서 새 HTML·짝 에셋·지연 청크·폰트·돌 그림이 열리고 옛 에셋은 정리된다', async () => {
    const h = createSwHarness({
      ...ALL_TEXTURES,
      '/index.html': '<script src="/assets/index-V1.js"></script><link href="/assets/index-V1.css">',
      '/assets/index-V1.js': 'console.log("assets/Lazy-V1.js")',
      '/assets/index-V1.css': '@font-face{src:url(/assets/font-V1.woff2)}',
      '/assets/Lazy-V1.js': 'lazy-v1',
      '/assets/font-V1.woff2': 'woff-v1',
    }, 'shell-v3');
    await h.dispatchLifecycle('install');
    await h.dispatchLifecycle('activate');

    const shellAfterV1 = h.store.get('shell-v4')!;
    expect(await shellAfterV1.match('/assets/Lazy-V1.js')).toBeDefined();
    expect(await shellAfterV1.match('/assets/font-V1.woff2')).toBeDefined();

    // v2 배포 (sw.js 변경 없음): 온라인 navigate 후 즉시 오프라인 전환 (추가 방문 없이 Lazy 청크·폰트 포함 확인)
    h.files['/index.html'] = '<script src="/assets/index-V2.js"></script><link href="/assets/index-V2.css">';
    h.files['/assets/index-V2.js'] = 'console.log("assets/TopSets-V2.js")';
    h.files['/assets/index-V2.css'] = '@font-face{src:url(/assets/fraunces-V2.woff2)}';
    h.files['/assets/TopSets-V2.js'] = 'topsets-v2';
    h.files['/assets/fraunces-V2.woff2'] = 'woff-v2';

    const nav2 = await h.dispatchFetch('/', { mode: 'navigate' });
    expect(nav2.text).toContain('index-V2.js');

    h.setOnline(false);
    const offNav2 = await h.dispatchFetch('/', { mode: 'navigate' });
    expect(offNav2.text).toContain('index-V2.js');
    expect((await h.dispatchFetch('/assets/index-V2.js')).text).toContain('TopSets-V2');
    expect((await h.dispatchFetch('/assets/TopSets-V2.js')).text).toBe('topsets-v2');
    expect((await h.dispatchFetch('/assets/fraunces-V2.woff2')).text).toBe('woff-v2');
    expect((await h.dispatchFetch('/textures/stone-honed-dark.webp')).text).toBe('honed-d');
    expect(await shellAfterV1.match('/assets/index-V1.js')).toBeUndefined();
    expect(await shellAfterV1.match('/assets/Lazy-V1.js')).toBeUndefined();
    expect(await shellAfterV1.match('/assets/font-V1.woff2')).toBeUndefined();

    // 캐시에 없는 에셋 오프라인 요청 시 reject 대신 Response.error() 반환 확인
    const missing = await h.dispatchFetch('/assets/missing.js');
    expect(missing.res?.type).toBe('error');

    // v3 한 번 더 교체
    h.setOnline(true);
    h.files['/index.html'] = '<script src="/assets/index-V3.js"></script><link href="/assets/index-V3.css">';
    h.files['/assets/index-V3.js'] = 'console.log("assets/Settings-V3.js")';
    h.files['/assets/index-V3.css'] = 'body{color:#333}';
    h.files['/assets/Settings-V3.js'] = 'settings-v3';

    await h.dispatchFetch('/', { mode: 'navigate' });
    h.setOnline(false);
    const offNav3 = await h.dispatchFetch('/', { mode: 'navigate' });
    expect(offNav3.text).toContain('index-V3.js');
    expect((await h.dispatchFetch('/assets/index-V3.css')).text).toBe('body{color:#333}');
    expect((await h.dispatchFetch('/assets/Settings-V3.js')).text).toBe('settings-v3');
    expect((await h.dispatchFetch('/textures/stone-clay-dark.webp')).text).toBe('clay-d');
  });

  it('다른 탭이 열려 있으면 옛 /assets/ 정리를 보류하고, 다른 출처(Supabase) 요청은 가로채지 않는다', async () => {
    const h = createSwHarness({
      ...ALL_TEXTURES,
      '/index.html': '<script src="/assets/index-V1.js"></script>',
      '/assets/index-V1.js': 'v1',
    });
    await h.dispatchLifecycle('install');
    await h.dispatchLifecycle('activate');

    h.setOpenTabs([
      { url: 'https://app.test/', focused: false, navigate: vi.fn(), focus: vi.fn() },
      { url: 'https://app.test/settings', focused: false, navigate: vi.fn(), focus: vi.fn() },
    ]);
    h.files['/index.html'] = '<script src="/assets/index-V2.js"></script>';
    h.files['/assets/index-V2.js'] = 'v2';

    await h.dispatchFetch('/', { mode: 'navigate' });
    expect(await h.store.get('shell-v4')!.match('/assets/index-V1.js')).toBeDefined();

    // 외부 출처(Supabase) 요청 미가로챔 확인
    const supa = await h.dispatchFetch('/rest/v1/logs', { origin: 'https://xyz.supabase.co' });
    expect(supa.res).toBeUndefined();
  });

  it('동일 출처 비공개 머신 사진과 signed URL 요청은 가로채지도 캐시하지도 않는다', async () => {
    const h = createSwHarness({
      ...ALL_TEXTURES,
      '/index.html': '<script src="/assets/index-V1.js"></script>',
      '/assets/index-V1.js': 'v1',
      '/__private_machine_photos/hammer/hammer.plate-loaded.chest-press.webp': 'secret-webp',
      '/storage/v1/object/sign/machine-photos/hammer/hammer.plate-loaded.chest-press.webp': 'signed-webp',
    });
    await h.dispatchLifecycle('install');
    await h.dispatchLifecycle('activate');

    const priv = await h.dispatchFetch('/__private_machine_photos/hammer/hammer.plate-loaded.chest-press.webp');
    expect(priv.res).toBeUndefined();

    const signed = await h.dispatchFetch('/storage/v1/object/sign/machine-photos/hammer/hammer.plate-loaded.chest-press.webp?token=secret-token');
    expect(signed.res).toBeUndefined();

    const bucketPath = await h.dispatchFetch('/machine-photos/hammer/hammer.plate-loaded.chest-press.thumb.webp');
    expect(bucketPath.res).toBeUndefined();

    const shell = h.store.get('shell-v4')!;
    expect(await shell.match('/__private_machine_photos/hammer/hammer.plate-loaded.chest-press.webp')).toBeUndefined();
    expect(await shell.match('/storage/v1/object/sign/machine-photos/hammer/hammer.plate-loaded.chest-press.webp?token=secret-token')).toBeUndefined();
    expect(await shell.match('/machine-photos/hammer/hammer.plate-loaded.chest-press.thumb.webp')).toBeUndefined();
  });

  it('회사 로고는 저장본을 바로 주고, 바뀐 그림은 다음번에 보인다', async () => {
    const files = { '/brands/cybex.png': 'logo-v1' };
    const h = createSwHarness(files);
    expect((await h.dispatchFetch('/brands/cybex.png')).text).toBe('logo-v1');
    h.files['/brands/cybex.png'] = 'logo-v2';
    expect((await h.dispatchFetch('/brands/cybex.png')).text).toBe('logo-v1');
    expect((await h.dispatchFetch('/brands/cybex.png')).text).toBe('logo-v2');
  });

  it('석상·캐릭터 화면과 렌더러는 화면을 열기 전에는 받지 않는다', async () => {
    const page = '/assets/StatuePage-V1.js';
    const style = '/assets/StatuePage-V1.css';
    const renderer = '/assets/mountStatue-V1.js';
    const heroine = '/assets/mountHeroine-V1.js';
    const stage = '/assets/figure-stage-V1.js';
    const h = createSwHarness({
      ...ALL_TEXTURES,
      '/index.html': '<script src="/assets/index-V1.js"></script>',
      '/assets/index-V1.js': 'import("./StatuePage-V1.js"); /* assets/StatuePage-V1.css assets/mountStatue-V1.js assets/mountHeroine-V1.js assets/figure-stage-V1.js */',
      [page]: 'import("./mountStatue-V1.js");',
      [style]: 'body{}',
      [renderer]: '렌더러',
      [heroine]: '캐릭터',
      [stage]: '무대',
    });
    await h.dispatchLifecycle('install');
    await h.dispatchLifecycle('activate');
    const shell = h.store.get('shell-v4')!;
    for (const path of [page, style, renderer, heroine, stage]) {
      expect(await shell.match(path, { ignoreVary: true })).toBeUndefined();
      expect((await h.dispatchFetch(path, { reqOrigin: 'https://app.test' })).res?.ok).toBe(true);
    }

    // 한 번 연 뒤 같은 판에서 '/'로 돌아가도 Vary: Origin 응답으로 저장된 석상·무대 청크가 지워지지 않는다
    await h.dispatchFetch('/', { mode: 'navigate' });
    for (const path of [page, style, renderer, heroine, stage]) {
      expect(await shell.match(path, { ignoreVary: true })).toBeDefined();
    }

    // 새 판으로 바뀌면 옛 석상 청크는 정리된다
    h.files['/index.html'] = '<script src="/assets/index-V2.js"></script>';
    h.files['/assets/index-V2.js'] = 'import("./StatuePage-V2.js")';
    await h.dispatchFetch('/', { mode: 'navigate' });
    for (const path of [page, style, renderer, heroine, stage]) {
      expect(await shell.match(path, { ignoreVary: true })).toBeUndefined();
    }
  });

  it('2단계 상대경로(./hammer-*.js) 머신 목록까지 선캐시하고, 하나를 못 받아도 설치가 성공하며, 브랜드 로고는 미리 받지 않고, 새 판 교체 시 옛 2단계 파일도 지운다', async () => {
    const h = createSwHarness({
      ...ALL_TEXTURES,
      '/brands/hammer-strength.svg': '<svg></svg>',
      '/index.html': '<script src="/assets/index-V1.js"></script><link href="/assets/index-V1.css">',
      '/assets/index-V1.js': 'import("./TopSets-V1.js")',
      '/assets/index-V1.css': 'body{}',
      '/assets/TopSets-V1.js': 'const a=import(`./hammer-V1.js`);const b=import(`./missing-V1.js`);const logo="/brands/hammer-strength.svg";',
      '/assets/hammer-V1.js': 'hammer-catalog-v1',
    });

    await h.dispatchLifecycle('install');
    await h.dispatchLifecycle('activate');

    const shell = h.store.get('shell-v4')!;
    expect(await shell.match('/assets/TopSets-V1.js')).toBeDefined();
    expect(await shell.match('/assets/hammer-V1.js')).toBeDefined();
    expect(await shell.match('/brands/hammer-strength.svg')).toBeUndefined();

    // 오프라인 전환 후에도 2단계 머신 목록 파일 반환 확인
    h.setOnline(false);
    expect((await h.dispatchFetch('/assets/hammer-V1.js')).text).toBe('hammer-catalog-v1');

    // 새 판 v2로 교체 시 옛 2단계 머신 목록(hammer-V1.js)도 정리
    h.setOnline(true);
    h.files['/index.html'] = '<script src="/assets/index-V2.js"></script>';
    h.files['/assets/index-V2.js'] = 'import("./TopSets-V2.js")';
    h.files['/assets/TopSets-V2.js'] = 'import(`./hammer-V2.js`)';
    h.files['/assets/hammer-V2.js'] = 'hammer-catalog-v2';

    await h.dispatchFetch('/', { mode: 'navigate' });
    expect(await shell.match('/assets/hammer-V2.js')).toBeDefined();
    expect(await shell.match('/assets/hammer-V1.js')).toBeUndefined();
    expect(await shell.match('/assets/TopSets-V1.js')).toBeUndefined();
  });

  it('push 수신과 notificationclick 동작을 유지한다', async () => {
    const h = createSwHarness({
      ...ALL_TEXTURES,
      '/index.html': '<script src="/assets/index-V1.js"></script>',
      '/assets/index-V1.js': 'v1',
    });
    await h.dispatchPush({ title: '오늘 기록', body: '체중을 기록하세요', url: '/daily' });
    expect(h.selfMock.registration.showNotification).toHaveBeenCalledWith(
      '오늘 기록',
      expect.objectContaining({ body: '체중을 기록하세요', icon: '/icon-192.png' }),
    );
    const close = await h.dispatchNotificationClick('/daily');
    expect(close).toHaveBeenCalledTimes(1);
    expect(h.selfMock.clients.matchAll).toHaveBeenCalled();
  });
});
