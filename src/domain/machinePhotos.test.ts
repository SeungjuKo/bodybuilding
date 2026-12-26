import { execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearMachinePhotoCache,
  DEV_MACHINE_PHOTO_BASE,
  isBrandPhotoEnabled,
  loadMachinePhotoAccess,
  requestMachinePhotoUrls,
  resolveMachinePhotoBase,
  type MachinePhotoSupabaseLike,
} from '../data/machinePhotos';
import { loadBrandCatalog, resolveCatalogEntry } from './machines';
import type { MachineCatalogEntry } from './machineCatalog/types';

function createMockSupabase(opts?: {
  viewerRow?: Record<string, unknown> | null;
  viewerError?: unknown;
  brandRows?: Record<string, unknown>[] | null;
  brandError?: unknown;
  signedResult?: Array<{ path: string | null; signedUrl: string; error: string | null }>;
  signedError?: unknown;
}) {
  const fromCalls: string[] = [];
  const createSignedUrls = vi.fn(async (paths: string[], _expiresIn: number) => {
    if (opts?.signedError) return { data: null, error: opts.signedError };
    if (opts?.signedResult) return { data: opts.signedResult, error: null };
    return {
      data: paths.map((p) => ({
        path: p,
        signedUrl: `https://storage.example.test/storage/v1/object/sign/machine-photos/${p}?token=mock`,
        error: null,
      })),
      error: null,
    };
  });

  const client: MachinePhotoSupabaseLike = {
    from(table: string) {
      fromCalls.push(table);
      if (table === 'machine_photo_viewers') {
        const result = { data: opts?.viewerRow ?? null, error: opts?.viewerError ?? null };
        return {
          select: () => ({
            maybeSingle: async () => result,
            then: (onfulfilled, onrejected) => Promise.resolve({ data: result.data ? [result.data] : [], error: result.error }).then(onfulfilled, onrejected),
          }),
        };
      }
      if (table === 'machine_photo_brands') {
        const result = { data: opts?.brandRows ?? [], error: opts?.brandError ?? null };
        return {
          select: () => ({
            maybeSingle: async () => ({ data: result.data?.[0] ?? null, error: result.error }),
            then: (onfulfilled, onrejected) => Promise.resolve(result).then(onfulfilled, onrejected),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    storage: {
      from: () => ({ createSignedUrls }),
    },
  };

  return { client, fromCalls, createSignedUrls };
}

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

afterEach(() => {
  clearMachinePhotoCache();
  vi.restoreAllMocks();
});

describe('resolveCatalogEntry 정확도 검증', () => {
  it('단일 시리즈 머신과 시리즈 접미사가 있는 복수 시리즈 머신을 정확히 찾는다', async () => {
    const hammer = await loadBrandCatalog('hammer');
    const belt = resolveCatalogEntry('hammer', '벨트 스쿼트', hammer);
    expect(belt?.id).toBe('hammer.plate-loaded.belt-squat');

    const precor = await loadBrandCatalog('precor');
    const dpl = resolveCatalogEntry('precor', '체스트 프레스 · Discovery Plate Loaded', precor);
    const vit = resolveCatalogEntry('precor', '체스트 프레스 · Vitality', precor);
    expect(dpl?.model).toBe('DPL0540');
    expect(vit?.model).toBe('VSL001BP');
  });

  it('동명이 여러 시리즈에 있는데 시리즈 접미사가 없으면 null을 반환한다', async () => {
    const precor = await loadBrandCatalog('precor');
    expect(resolveCatalogEntry('precor', '체스트 프레스', precor)).toBeNull();
  });

  it('단일 매칭 별칭(aliases)은 찾고, 중복 별칭이나 다른 브랜드는 null을 반환한다', async () => {
    const hammer = await loadBrandCatalog('hammer');
    const bench = resolveCatalogEntry('hammer', '아이소 래터럴 체스트 프레스', hammer);
    expect(bench?.id).toBe('hammer.plate-loaded.iso-lateral-bench-press');
    expect(resolveCatalogEntry('cybex', '벨트 스쿼트', hammer)).toBeNull();

    const synthetic: MachineCatalogEntry[] = [
      { id: 'b.s1.m1', name: '머신 A', en: 'M1', series: 'S1', mode: 'pin', groups: ['chest'], loadBasis: 'total', aliases: ['공통별칭'] },
      { id: 'b.s2.m2', name: '머신 B', en: 'M2', series: 'S2', mode: 'pin', groups: ['chest'], loadBasis: 'total', aliases: ['공통별칭'] },
    ];
    expect(resolveCatalogEntry('b', '공통별칭', synthetic)).toBeNull();
  });
});

describe('머신 사진 권한·보안·캐시 동작 검증', () => {
  it('비로그인 / 로컬 모드에서는 dev 베이스 미지정 시 네트워크 호출 없이 비활성 반환한다', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const mock = createMockSupabase();

    const accNoUser = await loadMachinePhotoAccess(null, { client: mock.client, base: null });
    expect(accNoUser.isViewer).toBe(false);
    expect(accNoUser.approvedBrands.size).toBe(0);

    const accNoClient = await loadMachinePhotoAccess('user-1', { client: null, base: null });
    expect(accNoClient.isViewer).toBe(false);
    expect(accNoClient.approvedBrands.size).toBe(0);

    expect(mock.fromCalls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('권한 없음(isViewer=false, approved=false)이면 createSignedUrls 및 fetch 호출이 0건이다', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const mock = createMockSupabase();
    const access = { isViewer: false, approvedBrands: new Set<string>() };

    const urls = await requestMachinePhotoUrls(
      ['hammer/hammer.plate-loaded.belt-squat.webp', 'hammer/hammer.plate-loaded.belt-squat.thumb.webp'],
      'user-1',
      access,
      { client: mock.client, base: null },
    );

    expect(urls).toEqual({});
    expect(mock.createSignedUrls).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('승인된 브랜드만 signed URL을 배치 요청하고 미승인 브랜드는 제외한다', async () => {
    const mock = createMockSupabase({
      viewerRow: null,
      brandRows: [
        { brand_id: 'hammer', approved: true },
        { brand_id: 'cybex', approved: false },
      ],
    });

    const access = await loadMachinePhotoAccess('user-1', { client: mock.client, base: null });
    expect(access.isViewer).toBe(false);
    expect(isBrandPhotoEnabled(access, 'hammer')).toBe(true);
    expect(isBrandPhotoEnabled(access, 'cybex')).toBe(false);

    const urls = await requestMachinePhotoUrls(
      ['hammer/hammer.plate-loaded.belt-squat.thumb.webp', 'cybex/cybex.vrs.chest-press.thumb.webp'],
      'user-1',
      access,
      { client: mock.client, base: null },
    );

    expect(mock.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(mock.createSignedUrls).toHaveBeenCalledWith(['hammer/hammer.plate-loaded.belt-squat.thumb.webp'], 180);
    expect(Object.keys(urls)).toEqual(['hammer/hammer.plate-loaded.belt-squat.thumb.webp']);
  });

  it('0008 미적용 에러(PGRST205 / 42P01 / does not exist) 시 예외 없이 비활성 반환한다', async () => {
    const mockPgrst = createMockSupabase({
      viewerError: { code: 'PGRST205', message: "Could not find the table 'public.machine_photo_viewers' in the schema cache" },
      brandError: { code: 'PGRST205', message: "Could not find the table 'public.machine_photo_brands' in the schema cache" },
    });
    const acc1 = await loadMachinePhotoAccess('user-a', { client: mockPgrst.client, base: null });
    expect(acc1.isViewer).toBe(false);
    expect(acc1.approvedBrands.size).toBe(0);

    clearMachinePhotoCache();

    const mockPg = createMockSupabase({
      viewerError: { code: '42P01', message: 'relation "public.machine_photo_viewers" does not exist' },
      brandError: { code: '42P01', message: 'relation "public.machine_photo_brands" does not exist' },
    });
    const acc2 = await loadMachinePhotoAccess('user-b', { client: mockPg.client, base: null });
    expect(acc2.isViewer).toBe(false);
    expect(acc2.approvedBrands.size).toBe(0);
  });

  it('메모리 캐시 TTL·만료 30초 전 재발급·없는 파일 null 캐시·로그아웃 초기화를 수행한다', async () => {
    let clock = 1_000_000;
    const mock = createMockSupabase({
      viewerRow: { user_id: 'user-preview' },
      brandRows: [{ brand_id: 'hammer', approved: false }],
      signedResult: [
        { path: 'hammer/hammer.plate-loaded.belt-squat.webp', signedUrl: 'https://signed.test/1', error: null },
        { path: 'hammer/hammer.plate-loaded.missing.webp', signedUrl: '', error: 'Object not found' },
      ],
    });

    const access = await loadMachinePhotoAccess('user-preview', { client: mock.client, base: null, now: () => clock });
    expect(access.isViewer).toBe(true);

    const paths = ['hammer/hammer.plate-loaded.belt-squat.webp', 'hammer/hammer.plate-loaded.missing.webp'];
    const r1 = await requestMachinePhotoUrls(paths, 'user-preview', access, { client: mock.client, base: null, now: () => clock });
    expect(r1).toEqual({ 'hammer/hammer.plate-loaded.belt-squat.webp': 'https://signed.test/1' });
    expect(mock.createSignedUrls).toHaveBeenCalledTimes(1);

    // 100초 경과(잔여 80초 > 30초): 유효 URL·null 캐시 모두 재사용해 재요청 0회
    clock += 100_000;
    const r2 = await requestMachinePhotoUrls(paths, 'user-preview', access, { client: mock.client, base: null, now: () => clock });
    expect(r2).toEqual({ 'hammer/hammer.plate-loaded.belt-squat.webp': 'https://signed.test/1' });
    expect(mock.createSignedUrls).toHaveBeenCalledTimes(1);

    // 155초 경과(잔여 25초 <= 30초): 유효 URL 자동 재발급
    clock += 55_000;
    await requestMachinePhotoUrls(['hammer/hammer.plate-loaded.belt-squat.webp'], 'user-preview', access, {
      client: mock.client,
      base: null,
      now: () => clock,
    });
    expect(mock.createSignedUrls).toHaveBeenCalledTimes(2);

    // 로그아웃/사용자 변경 시 clearMachinePhotoCache()로 캐시 전부 초기화
    clearMachinePhotoCache();
    await loadMachinePhotoAccess('user-preview', { client: mock.client, base: null, now: () => clock });
    await requestMachinePhotoUrls(['hammer/hammer.plate-loaded.belt-squat.webp'], 'user-preview', access, {
      client: mock.client,
      base: null,
      now: () => clock,
    });
    expect(mock.fromCalls).toEqual([
      'machine_photo_viewers',
      'machine_photo_brands',
      'machine_photo_viewers',
      'machine_photo_brands',
    ]);
    expect(mock.createSignedUrls).toHaveBeenCalledTimes(3);
  });

  it('프로덕션 환경(isDev=false)에서는 절대 dev 경로를 쓰지 않는다', () => {
    expect(resolveMachinePhotoBase(DEV_MACHINE_PHOTO_BASE, false)).toBeNull();
    expect(resolveMachinePhotoBase(DEV_MACHINE_PHOTO_BASE, true)).toBe(DEV_MACHINE_PHOTO_BASE);
  });
});

describe('저장소·public/·빌드 산출물에 머신 사진 자산 0개 검증', () => {
  const MACHINE_PHOTO_FILE_RE = /^[a-z0-9]+\.[a-z0-9-]+\.[a-z0-9-]+(?:\.thumb)?\.webp$/i;

  it('public/ 폴더에 머신 사진 자산이 0개다', () => {
    const publicDir = resolve(process.cwd(), 'public');
    const files = walkFiles(publicDir);
    const leaked = files.filter((f) => {
      const rel = f.slice(publicDir.length + 1);
      return (
        rel.includes('machine-photos') ||
        rel.includes('__private_machine_photos') ||
        MACHINE_PHOTO_FILE_RE.test(basename(f))
      );
    });
    expect(leaked).toEqual([]);
  });

  it('git 추적 파일 목록(git ls-files)에 머신 사진 자산이 0개다', () => {
    const tracked = execSync('git ls-files', { encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean);
    const leaked = tracked.filter(
      (p) =>
        p.includes('machine-photos/') ||
        p.includes('__private_machine_photos') ||
        p.includes('배경제거') ||
        MACHINE_PHOTO_FILE_RE.test(basename(p)),
    );
    expect(leaked).toEqual([]);
  });

  it('dist/가 존재하면 빌드 결과물에도 머신 사진 자산이 0개다', () => {
    const distDir = resolve(process.cwd(), 'dist');
    if (!existsSync(distDir)) return;
    const files = walkFiles(distDir);
    const leaked = files.filter((f) => {
      const rel = f.slice(distDir.length + 1);
      return (
        rel.includes('machine-photos') ||
        rel.includes('__private_machine_photos') ||
        MACHINE_PHOTO_FILE_RE.test(basename(f))
      );
    });
    expect(leaked).toEqual([]);
  });
});
