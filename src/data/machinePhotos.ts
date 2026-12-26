import { supabase } from './supabaseRepo';

export const DEV_MACHINE_PHOTO_BASE = '/__private_machine_photos';
const MACHINE_PHOTO_BUCKET = 'machine-photos';
const SIGNED_URL_TTL_SEC = 180;
const SIGNED_URL_TTL_MS = SIGNED_URL_TTL_SEC * 1000;
const SIGNED_URL_REFRESH_MARGIN_MS = 30 * 1000;
const ACCESS_TTL_MS = 180 * 1000;

export interface MachinePhotoAccess {
  isViewer: boolean;
  approvedBrands: Set<string>;
}

/** 테스트 DI를 위한 최소 Supabase 클라이언트 인터페이스 */
export interface MachinePhotoSupabaseLike {
  from(table: string): {
    select(columns: string): {
      maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: unknown }>;
      then?: PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>['then'];
    } & PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>;
  };
  storage: {
    from(bucket: string): {
      createSignedUrls(
        paths: string[],
        expiresIn: number,
      ): Promise<{
        data: Array<{ path: string | null; signedUrl: string; error: string | null }> | null;
        error: unknown;
      }>;
    };
  };
}

export interface MachinePhotoOptions {
  client?: MachinePhotoSupabaseLike | null;
  base?: string | null;
  isDev?: boolean;
  now?: () => number;
}

interface CachedAccess {
  access: MachinePhotoAccess;
  expiresAt: number;
}

interface CachedSignedUrl {
  url: string | null;
  expiresAt: number;
}

let cacheEpoch = 0;
const accessCache = new Map<string, CachedAccess>();
const inflightAccess = new Map<string, Promise<MachinePhotoAccess>>();
const signedUrlCache = new Map<string, CachedSignedUrl>();

export function emptyMachinePhotoAccess(): MachinePhotoAccess {
  return { isViewer: false, approvedBrands: new Set() };
}

function normalizeBase(base: string): string {
  return base.replace(/\/+$/, '');
}

/**
 * 개발 서버에서만 로컬 비공개 폴더(/__private_machine_photos) 또는 명시적 dev 베이스를 허용한다.
 * 프로덕션 빌드(import.meta.env.PROD)에서는 절대 dev 경로를 쓰지 않고 Supabase Storage signed URL만 사용한다.
 */
export function resolveMachinePhotoBase(overrideBase?: string | null, isDev = import.meta.env.DEV): string | null {
  if (import.meta.env.PROD || !isDev) return null;

  if (overrideBase !== undefined) {
    const trimmed = overrideBase?.trim();
    return trimmed ? normalizeBase(trimmed) : null;
  }

  const envBase = (import.meta.env.VITE_MACHINE_PHOTO_BASE as string | undefined)?.trim();
  if (envBase) return normalizeBase(envBase);

  const devFlag = (import.meta.env.VITE_DEV_MACHINE_PHOTOS as string | undefined)?.trim().toLowerCase();
  if (devFlag === '1' || devFlag === 'true' || devFlag === 'on') {
    return DEV_MACHINE_PHOTO_BASE;
  }

  return null;
}

export function isBrandPhotoEnabled(access: MachinePhotoAccess, brandId: string): boolean {
  if (!brandId) return false;
  return access.isViewer || access.approvedBrands.has(brandId);
}

function isMissingSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === 'PGRST205' || code === '42P01' || code === 'PGRST204') return true;
  const text = `${e.message ?? ''} ${e.details ?? ''} ${e.hint ?? ''}`.toLowerCase();
  return text.includes('does not exist') || text.includes('schema cache') || text.includes('could not find the table');
}

function isSafePhotoPath(path: string): boolean {
  if (!path || path.includes('..') || path.includes('\\') || path.startsWith('/')) return false;
  const parts = path.split('/');
  return parts.length === 2 && parts[0].length > 0 && parts[1].length > 0;
}

function cloneAccess(a: MachinePhotoAccess): MachinePhotoAccess {
  return { isViewer: a.isViewer, approvedBrands: new Set(a.approvedBrands) };
}

/**
 * 사용자의 머신 사진 열람 권한(미리 보기 허용 명단 + 공개 승인 브랜드)을 조회한다.
 * - 비로그인/로컬 모드: dev 미들웨어 베이스가 명시되지 않으면 네트워크 요청 없이 비활성 반환.
 * - 0008 마이그레이션이 아직 없는 DB(PGRST205/42P01)에서도 예외 없이 비활성으로 안전 처리한다.
 */
export async function loadMachinePhotoAccess(
  userId: string | null,
  opts?: MachinePhotoOptions,
): Promise<MachinePhotoAccess> {
  const devBase = resolveMachinePhotoBase(opts?.base, opts?.isDev);
  const client = opts?.client !== undefined ? opts.client : (supabase as unknown as MachinePhotoSupabaseLike | null);

  if (!client || !userId) {
    if (devBase) return { isViewer: true, approvedBrands: new Set() };
    return emptyMachinePhotoAccess();
  }

  const now = opts?.now ? opts.now() : Date.now();
  const cached = accessCache.get(userId);
  if (cached && cached.expiresAt > now) {
    const cloned = cloneAccess(cached.access);
    if (devBase && !cloned.isViewer) cloned.isViewer = true;
    return cloned;
  }

  const existing = inflightAccess.get(userId);
  if (existing) return existing.then(cloneAccess);

  const epoch = cacheEpoch;
  const task = (async (): Promise<MachinePhotoAccess> => {
    try {
      const [viewerRes, brandsRes] = await Promise.all([
        client.from('machine_photo_viewers').select('user_id').maybeSingle(),
        client.from('machine_photo_brands').select('brand_id, approved'),
      ]);

      const viewerOk = !viewerRes.error;
      const brandsOk = !brandsRes.error;
      if (!viewerOk && !isMissingSchemaError(viewerRes.error)) {
        // 일시적 오류에서도 앱 전체를 깨지 않고 비활성 폴백
      }
      if (!brandsOk && !isMissingSchemaError(brandsRes.error)) {
        // 일시적 오류에서도 앱 전체를 깨지 않고 비활성 폴백
      }

      const isViewer = viewerOk && Boolean(viewerRes.data && viewerRes.data.user_id);
      const approvedBrands = new Set<string>();
      if (brandsOk && Array.isArray(brandsRes.data)) {
        for (const row of brandsRes.data) {
          if (row.approved === true && typeof row.brand_id === 'string' && row.brand_id) {
            approvedBrands.add(row.brand_id);
          }
        }
      }

      const result: MachinePhotoAccess = { isViewer, approvedBrands };
      if (epoch === cacheEpoch) {
        accessCache.set(userId, { access: cloneAccess(result), expiresAt: (opts?.now ? opts.now() : Date.now()) + ACCESS_TTL_MS });
      }
      if (devBase && !result.isViewer) {
        return { isViewer: true, approvedBrands: new Set(result.approvedBrands) };
      }
      return result;
    } catch {
      return devBase ? { isViewer: true, approvedBrands: new Set() } : emptyMachinePhotoAccess();
    } finally {
      inflightAccess.delete(userId);
    }
  })();

  inflightAccess.set(userId, task);
  return task.then(cloneAccess);
}

/**
 * 허용된 브랜드의 머신 사진 URL을 배치로 발급받는다 (메모리 Map에만 180초 TTL로 캐시).
 * 권한이 없으면 createSignedUrls / fetch 호출 자체를 하지 않고 빈 객체를 반환한다.
 */
export async function requestMachinePhotoUrls(
  paths: string[],
  userId: string | null,
  access: MachinePhotoAccess,
  opts?: MachinePhotoOptions,
): Promise<Record<string, string>> {
  const allowedPaths = [...new Set(paths)].filter(
    (p) => isSafePhotoPath(p) && isBrandPhotoEnabled(access, p.split('/')[0]),
  );
  if (allowedPaths.length === 0) return {};

  const devBase = resolveMachinePhotoBase(opts?.base, opts?.isDev);
  if (devBase) {
    const out: Record<string, string> = {};
    for (const p of allowedPaths) out[p] = `${devBase}/${p}`;
    return out;
  }

  const client = opts?.client !== undefined ? opts.client : (supabase as unknown as MachinePhotoSupabaseLike | null);
  if (!client || !userId) return {};

  const now = opts?.now ? opts.now() : Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];

  for (const p of allowedPaths) {
    const hit = signedUrlCache.get(`${userId}\0${p}`);
    if (hit) {
      if (hit.url !== null && hit.expiresAt - now > SIGNED_URL_REFRESH_MARGIN_MS) {
        out[p] = hit.url;
        continue;
      }
      if (hit.url === null && hit.expiresAt > now) {
        continue;
      }
    }
    missing.push(p);
  }

  if (missing.length === 0) return out;

  const epoch = cacheEpoch;
  try {
    const { data, error } = await client.storage
      .from(MACHINE_PHOTO_BUCKET)
      .createSignedUrls(missing, SIGNED_URL_TTL_SEC);

    if (epoch !== cacheEpoch) return {};

    const doneAt = opts?.now ? opts.now() : Date.now();
    const resolved = new Set<string>();

    if (!error && Array.isArray(data)) {
      data.forEach((item, idx) => {
        const path = item.path ?? missing[idx];
        if (!path) return;
        resolved.add(path);
        const key = `${userId}\0${path}`;
        if (item.signedUrl && !item.error) {
          signedUrlCache.set(key, { url: item.signedUrl, expiresAt: doneAt + SIGNED_URL_TTL_MS });
          out[path] = item.signedUrl;
        } else {
          signedUrlCache.set(key, { url: null, expiresAt: doneAt + SIGNED_URL_TTL_MS });
        }
      });
    }

    // 응답에서 빠졌거나 에러인 경로도 부정 캐시해 재요청 폭주를 막는다
    for (const p of missing) {
      if (!resolved.has(p)) {
        signedUrlCache.set(`${userId}\0${p}`, { url: null, expiresAt: doneAt + 30_000 });
      }
    }
  } catch {
    const doneAt = opts?.now ? opts.now() : Date.now();
    for (const p of missing) {
      if (epoch === cacheEpoch) {
        signedUrlCache.set(`${userId}\0${p}`, { url: null, expiresAt: doneAt + 30_000 });
      }
    }
  }

  return out;
}

/**
 * 로그아웃·사용자 변경 시 모든 머신 사진 관련 메모리 캐시(권한·브랜드·signed URL)를 즉시 비운다.
 */
export function clearMachinePhotoCache(): void {
  cacheEpoch++;
  accessCache.clear();
  inflightAccess.clear();
  signedUrlCache.clear();
}
