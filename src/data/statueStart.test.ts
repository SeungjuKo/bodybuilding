import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptySnapshot, type Snapshot, type StatueStart } from '../domain/types';
import { exportJson } from './exportData';
import { importLocal, localRepo } from './localRepo';
import { applyChanges, type Row } from './repo';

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
