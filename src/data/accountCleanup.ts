import { clearMiniStatueForUser, type MiniStatueStore } from '../statue/miniCache';
import { weekStartCacheKey } from './weekStart';

const APP_SETTING_KEYS = ['body-figure', 'press-sound', 'install-banner-dismissed'] as const;
const LOCAL_LOG_KEYS = ['bodybuilding-log:v2', 'bodybuilding-log:v1'] as const;
const MACHINE_PHOTO_PREFIX = 'machine-photo:';
const SNAP_CACHE_PREFIX = 'snap-cache:';

export interface ClearAccountLocalDataOptions {
  mode: 'local' | 'supabase';
  userId: string | null | undefined;
  exerciseIds: Iterable<string>;
  storage?: Pick<Storage, 'removeItem'> | null;
  session?: Pick<Storage, 'removeItem'> | null;
  miniStore?: MiniStatueStore;
}

function safeRemove(store: Pick<Storage, 'removeItem'> | null | undefined, key: string) {
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    /* 저장소 접근이 막힌 환경에서도 탈퇴 흐름을 끊지 않는다 */
  }
}

/**
 * 탈퇴/초기화 시 현재 계정이 이 기기에 남긴 머신 사진·작은 그림·앱 설정만 지운다.
 * 다른 계정의 기록 캐시(snap-cache:*), 주 시작 요일(week-start:*), 머신 사진, 작은 그림은 건드리지 않는다.
 */
export async function clearAccountLocalData({
  mode,
  userId,
  exerciseIds,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  session = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  miniStore,
}: ClearAccountLocalDataOptions): Promise<void> {
  const accountId = mode === 'supabase' ? userId : 'local';

  for (const exId of exerciseIds) {
    if (exId) safeRemove(storage, `${MACHINE_PHOTO_PREFIX}${exId}`);
  }

  if (mode === 'local') {
    for (const k of LOCAL_LOG_KEYS) safeRemove(storage, k);
    safeRemove(storage, `${SNAP_CACHE_PREFIX}local`);
    safeRemove(storage, weekStartCacheKey(null));
  } else if (userId) {
    safeRemove(storage, `${SNAP_CACHE_PREFIX}${userId}`);
    safeRemove(storage, weekStartCacheKey(userId));
  }

  for (const k of APP_SETTING_KEYS) {
    safeRemove(storage, k);
  }

  safeRemove(session, 'daily-list-state');
  safeRemove(session, 'after-login');

  await clearMiniStatueForUser(accountId, miniStore);
}
