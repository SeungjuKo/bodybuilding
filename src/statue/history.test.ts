import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

  it('시작 몸이 있을 때 상태 글과 되돌려 보기 범위를 시작한 날 기준으로 계산한다', () => {
    const snapshot = emptySnapshot();
    snapshot.dailyMuscles.push({ id: 'dm-old', dailyId: 'd-old', muscleCode: 'chest' });
    snapshot.dailies.push({
      id: 'd-old', localDate: '2026-01-01', weekId: 'w-old',
      titleOverride: null, targetOverrideTenths: null, measuredKg: null,
      cardioKcal: 0, legacyKcal: null, legacyProteinG: null, version: 1,
    });
    snapshot.statueStarts.push({
      startDate: '2026-03-01',
      chest: 50, back: 40, legs: 60, shoulders: 30, biceps: 20, triceps: 10, abs: 0,
    });

    const g7 = muscleGrowth(snapshot, '2026-03-08');
    expect(growthStatus(g7.chest)).toBe('운동을 기다리는 중');
    expect(growthStatus(g7.abs)).toBe('운동을 기다리는 중');

    const g8 = muscleGrowth(snapshot, '2026-03-09');
    expect(growthStatus(g8.chest)).toBe('8일 쉬어서 줄어드는 중');

    expect(historyRange({ chest: ['2026-01-01'] }, '2026-03-14', '2026-03-01')).toBeNull();
    expect(historyRange({ chest: ['2026-01-01'] }, '2026-03-15', '2026-03-01')).toEqual({
      first: '2026-03-01',
      days: 14,
    });
  });

  it('석상 슬라이더는 44px 이상 터치 영역을 확보하고 짧은 가로 화면에서는 무대 고정을 푼다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/pages/StatuePage.css'), 'utf8');
    const historyHeight = css.match(/\.statue-history input\s*\{[^}]*height:\s*(\d+)px/)?.[1];
    const sliderHeight = css.match(/\.statue-slider-row input\[type='range'\]\s*\{[^}]*height:\s*(\d+)px/)?.[1];
    expect(Number(historyHeight)).toBeGreaterThanOrEqual(44);
    expect(Number(sliderHeight)).toBeGreaterThanOrEqual(44);
    expect(css).toContain('@media (orientation: landscape) and (max-height: 500px)');
    expect(css).toContain('position: static;');
  });
});
