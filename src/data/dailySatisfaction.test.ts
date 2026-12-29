import { afterEach, describe, expect, it, vi } from 'vitest';
import { todayIn } from '../domain/dates';
import { emptySnapshot, type DailySatisfaction, type Snapshot } from '../domain/types';
import { importLocal, localRepo } from './localRepo';
import { applyChanges, ConflictError, type Row } from './repo';
import { makeSupabaseRepo } from './supabaseRepo';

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

describe('오늘의 만족도 로컬 저장소·동기화·시간대 동작', () => {
  it('dailySatisfaction 필드가 없는 옛 기기 저장분도 빈 배열로 안전하게 연다', async () => {
    const legacy = {
      goals: [], weeks: [], dailies: [], foods: [],
      dailyMuscles: [], exercises: [], topSets: [], favorites: [], profiles: [], comments: [],
    };
    installMemoryStorage({ 'bodybuilding-log:v2': JSON.stringify(legacy) });

    const { snap } = await localRepo.loadAll();
    expect(snap.dailySatisfaction).toEqual([]);

    importLocal(JSON.stringify(legacy));
    const afterImport = await localRepo.loadAll();
    expect(afterImport.snap.dailySatisfaction).toEqual([]);
  });

  it('하루에 하나만 저장하고 수정·삭제하며 중복 날짜 삽입을 거부한다', async () => {
    installMemoryStorage();
    const row: DailySatisfaction & Row = {
      id: 's1',
      localDate: '2026-12-29',
      value: 75,
      version: 1,
      createdAt: '2026-12-29T10:00:00.000Z',
      updatedAt: '2026-12-29T10:00:00.000Z',
    };
    await localRepo.insert('daily_satisfaction', row);
    await expect(localRepo.insert('daily_satisfaction', { ...row, id: 's2', value: 50 })).rejects.toBeInstanceOf(ConflictError);

    const updated = await localRepo.update('daily_satisfaction', 's1', { value: 100 }, 1);
    expect(updated.value).toBe(100);
    expect(updated.version).toBe(2);

    await localRepo.remove('daily_satisfaction', 's1');
    const { snap } = await localRepo.loadAll();
    expect(snap.dailySatisfaction).toEqual([]);
  });

  it('Supabase 저장소에서 같은 날짜 만족도 중복 삽입(23505) 시 최신 행을 담아 ConflictError를 던진다', async () => {
    const serverRow = {
      id: 'srv-1',
      user_id: 'u1',
      local_date: '2026-12-29',
      value: 80,
      version: 1,
      created_at: '2026-12-29T10:00:00Z',
      updated_at: '2026-12-29T10:00:00Z',
    };
    const client = {
      from: () => ({
        upsert: async () => ({ error: { code: '23505', message: 'duplicate key value' } }),
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: serverRow, error: null }),
            }),
          }),
        }),
      }),
    };
    const repo = makeSupabaseRepo('u1', ['daily_satisfaction'], client as never);
    await expect(
      repo.insert('daily_satisfaction', {
        id: 'cli-2',
        localDate: '2026-12-29',
        value: 60,
        version: 1,
        createdAt: '',
        updatedAt: '',
      }),
    ).rejects.toMatchObject({
      name: 'Error',
      latest: expect.objectContaining({ id: 'srv-1', localDate: '2026-12-29', value: 80, version: 1 }),
    });
  });

  it('applyChanges로 만족도 추가·수정·삭제를 반영한다', () => {
    const row: DailySatisfaction & Row = {
      id: 's1', localDate: '2026-12-29', value: 50, version: 1, createdAt: '', updatedAt: '',
    };
    const s1: Snapshot = applyChanges(emptySnapshot(), { rows: { daily_satisfaction: [row] }, ids: { daily_satisfaction: ['s1'] } });
    expect(s1.dailySatisfaction).toHaveLength(1);

    const s2 = applyChanges(s1, { rows: { daily_satisfaction: [] }, ids: { daily_satisfaction: [] } });
    expect(s2.dailySatisfaction).toEqual([]);
  });

  it('자정 앞뒤 시각에서 Asia/Seoul 날짜 키를 정확히 구분한다', () => {
    const beforeMidnightKst = new Date('2026-12-29T14:59:59.000Z');
    const afterMidnightKst = new Date('2026-12-29T15:00:00.000Z');
    expect(todayIn('Asia/Seoul', beforeMidnightKst)).toBe('2026-12-29');
    expect(todayIn('Asia/Seoul', afterMidnightKst)).toBe('2026-12-30');
    expect(todayIn('UTC', afterMidnightKst)).toBe('2026-12-29');
  });
});
