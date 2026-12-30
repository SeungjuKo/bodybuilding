import { describe, expect, it } from 'vitest';
import { clearAccountLocalData } from './accountCleanup';
import type { MiniStatueStore, StoredMiniStatue } from '../statue/miniCache';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

function createMemoryMiniStore(entries: StoredMiniStatue[]): MiniStatueStore & { rows: Map<string, StoredMiniStatue> } {
  const rows = new Map(entries.map((e) => [e.accountKey, e]));
  return {
    rows,
    async get(key) {
      return rows.get(key) ?? null;
    },
    async put(entry) {
      rows.set(entry.accountKey, entry);
    },
    async deleteUser(userId) {
      const prefix = `${userId}:`;
      for (const k of [...rows.keys()]) {
        if (k.startsWith(prefix)) rows.delete(k);
      }
    },
    async deleteOtherUsers(currentUserId) {
      const prefix = `${currentUserId}:`;
      for (const k of [...rows.keys()]) {
        if (!k.startsWith(prefix)) rows.delete(k);
      }
    },
    async clearAll() {
      rows.clear();
    },
  };
}

function makeMiniEntry(userId: string, figure: 'male' | 'female'): StoredMiniStatue {
  const blob = new Blob(['ok'], { type: 'image/webp' });
  return {
    accountKey: `${userId}:${figure}`,
    userId,
    figure,
    levels: { chest: 10, back: 10, legs: 10, shoulder: 10, biceps: 10, triceps: 10, abs: 10 },
    footRatio: 0.9,
    headRatio: 0.05,
    image: blob,
    mask: blob,
    savedAt: 1,
  };
}

describe('회원 탈퇴·초기화 기기 정리', () => {
  it('클라우드 탈퇴 시 내 머신 사진·작은 그림·이 앱 설정만 지우고 다른 계정 것은 남긴다', async () => {
    const storage = createMemoryStorage({
      'machine-photo:ex-user-a-1': 'data:image/jpeg;base64,aaa',
      'machine-photo:ex-user-a-2': 'data:image/jpeg;base64,bbb',
      'machine-photo:ex-user-b-1': 'data:image/jpeg;base64,ccc',
      'snap-cache:user-a': '{"goals":[]}',
      'snap-cache:user-b': '{"goals":[1]}',
      'week-start:user-a': 'monday',
      'week-start:user-b': 'sunday',
      'bodybuilding-log:v2': '{"goals":[]}',
      'body-figure': 'female',
      'press-sound': 'off',
      'install-banner-dismissed': '1',
      'unrelated-key': 'keep',
    });
    const session = createMemoryStorage({
      'daily-list-state': '{}',
      'after-login': '/invite/abc',
    });
    const miniStore = createMemoryMiniStore([
      makeMiniEntry('user-a', 'male'),
      makeMiniEntry('user-a', 'female'),
      makeMiniEntry('user-b', 'male'),
    ]);

    await clearAccountLocalData({
      mode: 'supabase',
      userId: 'user-a',
      exerciseIds: ['ex-user-a-1', 'ex-user-a-2'],
      storage,
      session,
      miniStore,
    });

    expect(storage.map.has('machine-photo:ex-user-a-1')).toBe(false);
    expect(storage.map.has('machine-photo:ex-user-a-2')).toBe(false);
    expect(storage.map.has('snap-cache:user-a')).toBe(false);
    expect(storage.map.has('week-start:user-a')).toBe(false);
    expect(storage.map.has('body-figure')).toBe(false);
    expect(storage.map.has('press-sound')).toBe(false);
    expect(storage.map.has('install-banner-dismissed')).toBe(false);
    expect(session.map.size).toBe(0);

    // 다른 계정의 머신 사진·캐시·주 시작·작은 그림과 로컬 기록은 유지
    expect(storage.map.get('machine-photo:ex-user-b-1')).toBe('data:image/jpeg;base64,ccc');
    expect(storage.map.get('snap-cache:user-b')).toBe('{"goals":[1]}');
    expect(storage.map.get('week-start:user-b')).toBe('sunday');
    expect(storage.map.get('bodybuilding-log:v2')).toBe('{"goals":[]}');
    expect(storage.map.get('unrelated-key')).toBe('keep');
    expect([...miniStore.rows.keys()]).toEqual(['user-b:male']);
  });

  it('로컬 초기화 시 로컬 기록·내 머신 사진·작은 그림·설정만 지우고 클라우드 계정 것은 남긴다', async () => {
    const storage = createMemoryStorage({
      'bodybuilding-log:v2': '{"goals":[]}',
      'bodybuilding-log:v1': '{"dailies":[]}',
      'snap-cache:local': '{}',
      'snap-cache:user-b': '{"goals":[1]}',
      'week-start:local': 'monday',
      'week-start:user-b': 'sunday',
      'machine-photo:ex-local-1': 'data:image/jpeg;base64,local',
      'machine-photo:ex-user-b-1': 'data:image/jpeg;base64,cloud',
      'body-figure': 'male',
      'press-sound': 'on',
    });
    const miniStore = createMemoryMiniStore([
      makeMiniEntry('local', 'male'),
      makeMiniEntry('user-b', 'female'),
    ]);

    await clearAccountLocalData({
      mode: 'local',
      userId: null,
      exerciseIds: ['ex-local-1'],
      storage,
      session: createMemoryStorage(),
      miniStore,
    });

    expect(storage.map.has('bodybuilding-log:v2')).toBe(false);
    expect(storage.map.has('bodybuilding-log:v1')).toBe(false);
    expect(storage.map.has('snap-cache:local')).toBe(false);
    expect(storage.map.has('week-start:local')).toBe(false);
    expect(storage.map.has('machine-photo:ex-local-1')).toBe(false);
    expect(storage.map.has('body-figure')).toBe(false);
    expect(storage.map.has('press-sound')).toBe(false);

    expect(storage.map.get('snap-cache:user-b')).toBe('{"goals":[1]}');
    expect(storage.map.get('week-start:user-b')).toBe('sunday');
    expect(storage.map.get('machine-photo:ex-user-b-1')).toBe('data:image/jpeg;base64,cloud');
    expect([...miniStore.rows.keys()]).toEqual(['user-b:female']);
  });
});
