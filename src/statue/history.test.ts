import { describe, expect, it } from 'vitest';
import { muscleGrowth } from '../domain/muscleGrowth';
import { emptySnapshot } from '../domain/types';
import { growthStatus, historyDate, historyRange, statueLevels } from './history';

describe('석상 화면의 성장 기록', () => {
  it('어깨 이름을 바꾸고 일곱 부위의 값을 백분율로 바꾼다', () => {
    const growth = muscleGrowth(emptySnapshot(), '2026-12-29');
    growth.shoulders.level = 0.23;
    growth.chest.level = 0.92;
    growth.abs.level = 1;
    expect(statueLevels(growth)).toEqual({
      chest: 92, back: 0, legs: 0, shoulder: 23, biceps: 0, triceps: 0, abs: 100,
    });
  });

  it('마지막 운동 후 6일과 7일은 성장, 8일은 감소로 표시한다', () => {
    const snapshot = emptySnapshot();
    snapshot.exercises.push({
      id: '운동', name: '가슴 운동', muscleGroup: 'chest', subpart: null,
      equipmentVariant: null, loadBasis: 'total', archived: false,
    });
    snapshot.topSets.push({
      id: '세트', exerciseId: '운동', localDate: '2026-12-21', loadKg: 20, reps: 8,
      loadNote: null, memo: null, version: 1,
    });
    for (const date of ['2026-12-27', '2026-12-28']) {
      expect(growthStatus(muscleGrowth(snapshot, date).chest)).toBe('자라는 중');
    }
    const growth = muscleGrowth(snapshot, '2026-12-29');
    expect(growthStatus(growth.chest)).toBe('8일 쉬어서 줄어드는 중');
    expect(growthStatus(growth.back)).toBe('아직 기록 없음');
  });

  it('첫 운동 날부터 오늘까지 날짜를 계산하며 2주 미만은 숨긴다', () => {
    const dates = { legs: ['2026-03-05'], abs: [], chest: ['2026-02-24', '2026-03-06'] };
    expect(historyRange({}, '2026-03-10')).toBeNull();
    expect(historyRange(dates, '2026-03-09')).toBeNull();
    const range = historyRange(dates, '2026-03-10')!;
    expect(range).toEqual({ first: '2026-02-24', days: 14 });
    expect([-1, 0, 7, 14, 20].map((day) => historyDate(range, day))).toEqual([
      '2026-02-24', '2026-02-24', '2026-03-03', '2026-03-10', '2026-03-10',
    ]);
  });
});
