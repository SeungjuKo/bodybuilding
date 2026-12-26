import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeWeekStart, type WeekStart } from '../domain/dates';

export const WEEK_START_CACHE_PREFIX = 'week-start:';

export function weekStartCacheKey(userId: string | null | undefined): string {
  return `${WEEK_START_CACHE_PREFIX}${userId ?? 'local'}`;
}

export function readWeekStartCache(userId: string | null | undefined): WeekStart | null {
  try {
    const raw = localStorage.getItem(weekStartCacheKey(userId));
    return raw == null ? null : normalizeWeekStart(raw);
  } catch {
    return null;
  }
}

export function writeWeekStartCache(userId: string | null | undefined, value: WeekStart): void {
  localStorage.setItem(weekStartCacheKey(userId), normalizeWeekStart(value));
}

export function tryWriteWeekStartCache(userId: string | null | undefined, value: WeekStart): void {
  try {
    writeWeekStartCache(userId, value);
  } catch {
    /* 저장 공간 부족·접근 제한 시 무시 */
  }
}

export function clearWeekStartCache(userId?: string | null): void {
  try {
    if (userId === undefined) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith(WEEK_START_CACHE_PREFIX)) localStorage.removeItem(k);
      }
      return;
    }
    localStorage.removeItem(weekStartCacheKey(userId));
  } catch {
    /* 무시 */
  }
}

export function weekStartFromMetadata(metadata: Record<string, unknown> | null | undefined): WeekStart | null {
  if (!metadata || !('week_start' in metadata) || metadata.week_start === undefined || metadata.week_start === null) {
    return null;
  }
  return normalizeWeekStart(metadata.week_start);
}

export function resolveWeekStart(
  userId: string | null | undefined,
  metadata?: Record<string, unknown> | null,
): WeekStart {
  const fromMeta = weekStartFromMetadata(metadata);
  if (fromMeta) return fromMeta;
  return readWeekStartCache(userId) ?? 'monday';
}

export interface PersistWeekStartOptions {
  supabaseClient: SupabaseClient | null;
  userId: string | null | undefined;
  existingMetadata?: Record<string, unknown> | null;
  next: WeekStart;
}

/**
 * 주 시작 요일을 저장한다.
 * - Supabase 로그인 상태: 기존 user_metadata의 다른 키를 보존한 채 week_start만 갱신하고 기기 캐시에도 반영.
 * - 로컬 모드: 계정별 기기 캐시(week-start:local)에 저장한다.
 */
export async function persistWeekStart({
  supabaseClient,
  userId,
  existingMetadata,
  next,
}: PersistWeekStartOptions): Promise<{ weekStart: WeekStart; userMetadata?: Record<string, unknown> }> {
  const normalized = normalizeWeekStart(next);

  if (supabaseClient && userId) {
    const baseMeta = existingMetadata && typeof existingMetadata === 'object' ? existingMetadata : {};
    const payload = { ...baseMeta, week_start: normalized };
    const { data, error } = await supabaseClient.auth.updateUser({ data: payload });
    if (error) throw error;
    tryWriteWeekStartCache(userId, normalized);
    const updatedMeta = (data?.user?.user_metadata as Record<string, unknown> | undefined) ?? payload;
    return { weekStart: normalized, userMetadata: updatedMeta };
  }

  writeWeekStartCache(userId, normalized);
  return { weekStart: normalized };
}
