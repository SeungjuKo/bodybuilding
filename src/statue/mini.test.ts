import { describe, expect, it } from 'vitest';
import { AMINO_MAX } from '../domain/aminoPool';
import type { StatueLevels } from './history';
import { clearMiniStatueCache, loadMiniStatue, miniSaveTicket, saveMiniStatue, type MiniStatueStore, type StoredMiniStatue } from './miniCache';
import { computeAminoFillLayout, pickMiniStep, shouldUseCustomMini } from './miniRules';

function makeLevels(base: number, overrides: Partial<StatueLevels> = {}): StatueLevels {
  return {
    chest: base,
    back: base,
    legs: base,
    shoulder: base,
    biceps: base,
    triceps: base,
    abs: base,
    ...overrides,
  };
}

function createMemoryStore(failMode = false): MiniStatueStore & { rows: Map<string, StoredMiniStatue> } {
  const rows = new Map<string, StoredMiniStatue>();
  return {
    rows,
    async get(key) {
      if (failMode) throw new Error('저장소 읽기 실패');
      return rows.get(key) ?? null;
    },
    async put(entry) {
      if (failMode) throw new Error('저장소 쓰기 실패');
      rows.set(entry.accountKey, entry);
    },
    async deleteOtherUsers(currentUserId) {
      if (failMode) throw new Error('저장소 정리 실패');
      const prefix = `${currentUserId}:`;
      for (const key of [...rows.keys()]) {
        if (!key.startsWith(prefix)) rows.delete(key);
      }
    },
    async clearAll() {
      if (failMode) throw new Error('저장소 비우기 실패');
      rows.clear();
    },
  };
}

describe('아미노풀 작은 석상 규칙', () => {
  it('일곱 부위 평균값에서 가장 가까운 6단계(0, 20, 40, 60, 80, 100)를 고른다', () => {
    expect(pickMiniStep(makeLevels(0))).toBe(0);
    expect(pickMiniStep(makeLevels(9.9))).toBe(0);
    expect(pickMiniStep(makeLevels(10))).toBe(20);
    expect(pickMiniStep(makeLevels(29.9))).toBe(20);
    expect(pickMiniStep(makeLevels(30))).toBe(40);
    expect(pickMiniStep(makeLevels(50))).toBe(60);
    expect(pickMiniStep(makeLevels(70))).toBe(80);
    expect(pickMiniStep(makeLevels(90))).toBe(100);
    expect(pickMiniStep(makeLevels(100))).toBe(100);
    // 평균 (0*3 + 40*4) / 7 = 22.86 -> 20
    expect(pickMiniStep(makeLevels(0, { chest: 40, back: 40, legs: 40, shoulder: 40 }))).toBe(20);
  });

  it('부위별 차이가 모두 8 이하일 때만 내 석상 그림을 쓰고, 어느 부위든 8 넘게 달라지면 미리 찍은 그림으로 돌아간다', () => {
    const saved = makeLevels(40);
    expect(shouldUseCustomMini(saved, makeLevels(40))).toBe(true);
    expect(shouldUseCustomMini(saved, makeLevels(40, { chest: 48, legs: 32 }))).toBe(true);
    expect(shouldUseCustomMini(saved, makeLevels(40, { biceps: 48.1 }))).toBe(false);
    expect(shouldUseCustomMini(saved, makeLevels(40, { abs: 31.9 }))).toBe(false);
  });

  it('계정이 바뀌거나 로그아웃하면 남의 석상 그림을 쓰지 않고 지운다', async () => {
    const store = createMemoryStore();
    const blob = new Blob(['ok'], { type: 'image/webp' });
    const levels = makeLevels(42);

    const saved = await saveMiniStatue('user-a', 'male', {
      levels,
      footRatio: 0.92,
      headRatio: 0.04,
      image: blob,
      mask: blob,
    }, store);
    expect(saved).toBe(true);
    expect(store.rows.size).toBe(1);

    const hitA = await loadMiniStatue('user-a', 'male', store);
    expect(hitA?.levels).toEqual(levels);

    // 다른 계정(user-b)으로 조회하면 null을 반환하고 user-a 그림을 즉시 지운다
    const hitB = await loadMiniStatue('user-b', 'male', store);
    expect(hitB).toBeNull();
    expect(store.rows.size).toBe(0);

    // 로그아웃 시 전체 삭제
    await saveMiniStatue('user-b', 'male', {
      levels,
      footRatio: 0.92,
      headRatio: 0.04,
      image: blob,
      mask: blob,
    }, store);
    expect(store.rows.size).toBe(1);
    await clearMiniStatueCache(store);
    expect(store.rows.size).toBe(0);
  });

  it('저장하는 도중 로그아웃하면 앞 계정의 그림이 남지 않는다', async () => {
    const store = createMemoryStore();
    const put = store.put;
    let started!: () => void;
    let release!: () => void;
    const putting = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    store.put = async (entry) => {
      started();
      await gate;
      await put(entry);
    };
    const blob = new Blob(['ok'], { type: 'image/webp' });
    const shot = { levels: makeLevels(42), footRatio: 0.92, headRatio: 0.04, image: blob, mask: blob };

    const saving = saveMiniStatue('user-a', 'male', shot, store);
    await putting;
    const waiting = saveMiniStatue('user-a', 'female', shot, store);
    const clearing = clearMiniStatueCache(store);
    release();
    await clearing;
    expect(await saving).toBe(false);
    expect(await waiting).toBe(false);
    expect(store.rows.size).toBe(0);

    // 찍는 도중 로그아웃하고 나서야 저장을 부른 그림도 버린다
    const ticket = miniSaveTicket();
    await clearMiniStatueCache(store);
    expect(await saveMiniStatue('user-a', 'male', shot, store, ticket)).toBe(false);
    expect(store.rows.size).toBe(0);

    // 새로 로그인한 계정은 그대로 저장된다
    expect(await saveMiniStatue('user-b', 'male', shot, store)).toBe(true);
    expect([...store.rows.values()].map((row) => row.userId)).toEqual(['user-b']);
  });

  it('저장소가 막혀 실패해도 예외 없이 안전하게 동작한다', async () => {
    const broken = createMemoryStore(true);
    const blob = new Blob(['x'], { type: 'image/webp' });
    await expect(saveMiniStatue('user-a', 'male', {
      levels: makeLevels(20),
      footRatio: 0.92,
      headRatio: 0.04,
      image: blob,
      mask: blob,
    }, broken)).resolves.toBe(false);
    await expect(loadMiniStatue('user-a', 'male', broken)).resolves.toBeNull();
    await expect(clearMiniStatueCache(broken)).resolves.toBeUndefined();
  });

  it('수위 계산은 발바닥(0g)부터 머리 끝(가득)까지 정확히 비례한다', () => {
    const head = 0.04;
    const foot = 0.94;
    const span = foot - head;

    const empty = computeAminoFillLayout(0, AMINO_MAX, head, foot);
    expect(empty.ratio).toBe(0);
    expect(empty.fillHeightPct).toBe(0);
    expect(empty.fillTopPct).toBeCloseTo(94, 5);

    const fiveG = computeAminoFillLayout(5, AMINO_MAX, head, foot);
    expect(fiveG.ratio).toBeCloseTo(0.05, 5);
    expect(fiveG.fillHeightPct).toBeCloseTo(span * 5, 5);
    expect(fiveG.fillTopPct).toBeCloseTo((foot - span * 0.05) * 100, 5);

    const half = computeAminoFillLayout(AMINO_MAX / 2, AMINO_MAX, head, foot);
    expect(half.ratio).toBeCloseTo(0.5, 5);
    expect(half.fillHeightPct).toBeCloseTo(span * 50, 5);
    expect(half.fillTopPct).toBeCloseTo(((head + foot) / 2) * 100, 5);

    const full = computeAminoFillLayout(AMINO_MAX, AMINO_MAX, head, foot);
    expect(full.ratio).toBe(1);
    expect(full.fillTopPct).toBeCloseTo(head * 100, 5);
    expect(full.fillHeightPct).toBeCloseTo(span * 100, 5);

    const over = computeAminoFillLayout(AMINO_MAX + 50, AMINO_MAX, head, foot);
    expect(over.ratio).toBe(1);
    expect(over.fillTopPct).toBeCloseTo(head * 100, 5);
  });
});
