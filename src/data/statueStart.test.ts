import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emptySnapshot, type Snapshot, type StatueStart } from '../domain/types';
import { exportJson } from './exportData';
import { importLocal, localRepo } from './localRepo';
import { applyChanges, type Row } from './repo';
import { resolveOfflineCacheState } from './store';
import { isUnavailableOptionalError, makeSupabaseRepo } from './supabaseRepo';

function installMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('시작 몸(statueStarts) 저장소·동기화·내보내기', () => {
  it('statueStarts 필드가 없는 옛 백업/저장분도 빈 배열로 안전하게 연다', async () => {
    const legacy = {
      goals: [], weeks: [], dailies: [], foods: [],
      dailyMuscles: [], exercises: [], topSets: [], favorites: [], profiles: [], comments: [],
    };
    installMemoryStorage({ 'bodybuilding-log:v2': JSON.stringify(legacy) });

    const { snap } = await localRepo.loadAll();
    expect(snap.statueStarts).toEqual([]);

    importLocal(JSON.stringify(legacy));
    const afterImport = await localRepo.loadAll();
    expect(afterImport.snap.statueStarts).toEqual([]);
  });

  it('한 번 저장한 뒤 두 번째 저장 시 먼저 저장된 값을 반환한다', async () => {
    installMemoryStorage();
    const first: StatueStart = {
      startDate: '2026-12-29',
      chest: 60, back: 55, legs: 70, shoulders: 50, biceps: 45, triceps: 40, abs: 35,
    };
    const second: StatueStart = {
      startDate: '2026-12-29',
      chest: 10, back: 10, legs: 10, shoulders: 10, biceps: 10, triceps: 10, abs: 10,
    };

    const res1 = await localRepo.saveStatueStart(first);
    expect(res1.conflict).toBe(false);
    expect(res1.row).toMatchObject(first);

    const res2 = await localRepo.saveStatueStart(second);
    expect(res2.conflict).toBe(true);
    expect(res2.row).toMatchObject(first);

    const { snap } = await localRepo.loadAll();
    expect(snap.statueStarts).toHaveLength(1);
    expect(snap.statueStarts[0]).toMatchObject(first);
  });

  it('applyChanges로 statueStarts를 userId 기준으로 반영한다', () => {
    const row: StatueStart & Row = {
      id: 'ignored',
      userId: 'u1',
      startDate: '2026-12-29',
      chest: 50, back: 50, legs: 50, shoulders: 50, biceps: 50, triceps: 50, abs: 50,
    };
    const s1: Snapshot = applyChanges(emptySnapshot(), {
      rows: { statue_starts: [row] },
      ids: { statue_starts: ['u1'] },
    });
    expect(s1.statueStarts).toHaveLength(1);
    expect(s1.statueStarts[0].chest).toBe(50);
  });

  it('exportJson 백업에 statueStarts가 포함된다', () => {
    let exported = '';
    const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:mock', revokeObjectURL: vi.fn() });
    vi.stubGlobal('Blob', class { constructor(parts: string[]) { exported = parts.join(''); } });
    vi.stubGlobal('document', {
      createElement: () => link,
      body: { appendChild: vi.fn() },
    });

    const snap = emptySnapshot();
    snap.statueStarts.push({
      startDate: '2026-12-29',
      chest: 60, back: 60, legs: 60, shoulders: 60, biceps: 60, triceps: 60, abs: 60,
    });
    exportJson(snap);

    const parsed = JSON.parse(exported) as Snapshot;
    expect(parsed.statueStarts).toHaveLength(1);
    expect(parsed.statueStarts[0]).toMatchObject({ startDate: '2026-12-29', chest: 60 });
  });
});

function makeMockClient(
  responder: (table: string) => { data: unknown[] | null; error: unknown } | Promise<{ data: unknown[] | null; error: unknown }>,
) {
  return {
    from(table: string) {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        gte() { return chain; },
        order() { return chain; },
        range() { return Promise.resolve(responder(table)); },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

describe('시작 몸·만족도 일시적 읽기 실패 보호', () => {
  it('표 없음(PGRST205/42P01)과 권한 없음(42501)만 비활성 오류로 판정하고 네트워크·서버 오류는 일시 오류로 본다', () => {
    expect(isUnavailableOptionalError({ code: 'PGRST205', message: 'Could not find the table' })).toBe(true);
    expect(isUnavailableOptionalError({ code: '42P01', message: 'relation does not exist' })).toBe(true);
    expect(isUnavailableOptionalError({ code: '42501', message: 'permission denied for table statue_starts' })).toBe(true);
    expect(isUnavailableOptionalError(new TypeError('Failed to fetch'))).toBe(false);
    expect(isUnavailableOptionalError({ code: '502', message: 'Bad Gateway' })).toBe(false);
  });

  it('refresh 중 잠깐의 네트워크 실패에서는 앞서 읽은 시작 몸과 만족도를 지우지 않고 그대로 유지한다', async () => {
    let transientFail = false;
    const client = makeMockClient((table) => {
      if (transientFail && (table === 'statue_starts' || table === 'daily_satisfaction')) {
        throw new TypeError('Failed to fetch');
      }
      if (table === 'statue_starts') {
        return {
          data: [{
            user_id: 'u1', start_date: '2026-12-29',
            chest: 60, back: 55, legs: 70, shoulders: 50, biceps: 45, triceps: 40, abs: 35,
          }],
          error: null,
        };
      }
      if (table === 'daily_satisfaction') {
        return {
          data: [{ id: 'sat-1', local_date: '2026-12-29', value: 80, version: 1, created_at: '', updated_at: '' }],
          error: null,
        };
      }
      return { data: [], error: null };
    });

    const repo = makeSupabaseRepo('u1', ['statue_starts', 'daily_satisfaction'], client);
    const initial = await repo.loadAll();
    expect(initial.statueStartAvailable).toBe(true);
    expect(initial.satisfactionAvailable).toBe(true);
    expect(initial.snap.statueStarts).toHaveLength(1);
    expect(initial.snap.dailySatisfaction).toHaveLength(1);

    transientFail = true;
    const refreshed = await repo.refresh(initial.cursors);
    expect(refreshed.changes.statueStartAvailable).toBeUndefined();
    expect(refreshed.changes.satisfactionAvailable).toBeUndefined();
    expect(refreshed.changes.rows.statue_starts).toBeUndefined();
    expect(refreshed.changes.ids.statue_starts).toBeUndefined();
    expect(refreshed.changes.rows.daily_satisfaction).toBeUndefined();
    expect(refreshed.changes.ids.daily_satisfaction).toBeUndefined();

    const after = applyChanges(initial.snap, refreshed.changes);
    expect(after.statueStarts).toHaveLength(1);
    expect(after.statueStarts[0].chest).toBe(60);
    expect(after.dailySatisfaction).toHaveLength(1);
    expect(after.dailySatisfaction[0].value).toBe(80);
  });

  it('표 없음(PGRST205)이나 권한 없음(42501)일 때는 비활성으로 숨기고 비운다', async () => {
    const client = makeMockClient((table) => {
      if (table === 'statue_starts') {
        return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.statue_starts'" } };
      }
      if (table === 'daily_satisfaction') {
        return { data: null, error: { code: '42501', message: 'permission denied for table daily_satisfaction' } };
      }
      return { data: [], error: null };
    });

    const repo = makeSupabaseRepo('u1', ['statue_starts', 'daily_satisfaction'], client);
    const loaded = await repo.loadAll();
    expect(loaded.statueStartAvailable).toBe(false);
    expect(loaded.satisfactionAvailable).toBe(false);
    expect(loaded.snap.statueStarts).toEqual([]);
    expect(loaded.snap.dailySatisfaction).toEqual([]);

    const refreshed = await repo.refresh({});
    expect(refreshed.changes.statueStartAvailable).toBe(false);
    expect(refreshed.changes.satisfactionAvailable).toBe(false);
    expect(refreshed.changes.ids.statue_starts).toEqual([]);
    expect(refreshed.changes.ids.daily_satisfaction).toEqual([]);
  });

  it('기기 캐시(오프라인 폴백)에서 시작 몸과 만족도를 모두 유지한다', () => {
    const cached: Snapshot = {
      ...emptySnapshot(),
      statueStarts: [{
        userId: 'u1', startDate: '2026-12-28',
        chest: 65, back: 60, legs: 70, shoulders: 55, biceps: 50, triceps: 45, abs: 40,
      }],
      dailySatisfaction: [{
        id: 'sat-1', localDate: '2026-12-28', value: 85, version: 1, createdAt: '', updatedAt: '',
      }],
    };
    const offlineState = resolveOfflineCacheState(cached, 'u1');
    expect(offlineState.snap.statueStarts).toHaveLength(1);
    expect(offlineState.snap.statueStarts[0].chest).toBe(65);
    expect(offlineState.snap.dailySatisfaction).toHaveLength(1);
    expect(offlineState.snap.dailySatisfaction[0].value).toBe(85);
    expect(offlineState.satisfactionAvailable).toBe(true);
    expect(offlineState.statueStartAvailable).toBe(false);
  });
});
