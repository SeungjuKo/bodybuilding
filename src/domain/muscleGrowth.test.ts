import { describe, expect, it } from 'vitest';
import { addDays, diffDays, todayIn } from './dates';
import { STAT_GROUPS } from './muscles';
import {
  CONSECUTIVE_DAY_FACTOR,
  GROWTH_DECAY_RATE,
  GROWTH_GAIN,
  GROWTH_GRACE_DAYS,
  growthAt,
  growthSeries,
  muscleGrowth,
  muscleGrowthFromDates,
  startValuesFromGrowth,
  trainedDates,
} from './muscleGrowth';
import { emptySnapshot, type DailyLog, type Exercise, type Snapshot, type StatueStart, type TopSet } from './types';

let seq = 0;
const nextId = () => `mg-${++seq}`;

function ensureDaily(snap: Snapshot, localDate: string): DailyLog {
  const existing = snap.dailies.find((d) => d.localDate === localDate);
  if (existing) return existing;
  const daily: DailyLog = {
    id: nextId(),
    localDate,
    weekId: `w-${localDate}`,
    titleOverride: null,
    targetOverrideTenths: null,
    measuredKg: null,
    cardioKcal: 0,
    legacyKcal: null,
    legacyProteinG: null,
    version: 1,
  };
  snap.dailies.push(daily);
  return daily;
}

function addMuscle(snap: Snapshot, localDate: string, muscleCode: string): void {
  const daily = ensureDaily(snap, localDate);
  snap.dailyMuscles.push({ id: nextId(), dailyId: daily.id, muscleCode });
}

function addExercise(snap: Snapshot, id: string, muscleGroup: string, subpart: string | null = null): Exercise {
  const ex: Exercise = {
    id,
    name: `운동-${id}`,
    muscleGroup,
    subpart,
    equipmentVariant: null,
    loadBasis: 'total',
    archived: false,
  };
  snap.exercises.push(ex);
  return ex;
}

function addTopSet(snap: Snapshot, exerciseId: string, localDate: string): TopSet {
  const set: TopSet = {
    id: nextId(),
    exerciseId,
    localDate,
    loadKg: 80,
    reps: 8,
    loadNote: null,
    memo: null,
    version: 1,
  };
  snap.topSets.push(set);
  return set;
}

describe('근육 성장 상수 계약', () => {
  it('성장·연속·유예·감쇠 상수가 기대 계약을 따른다', () => {
    expect(GROWTH_GAIN).toBeCloseTo(0.04, 5);
    expect(CONSECUTIVE_DAY_FACTOR).toBe(0.5);
    expect(GROWTH_GRACE_DAYS).toBe(7);
    expect(GROWTH_DECAY_RATE).toBeCloseTo(0.985, 6);
  });
});

describe('누적 성장 곡선 (빈도와 연속 훈련)', () => {
  it('주 2회 12주(24번) 훈련하면 성장 수준이 약 0.62가 된다', () => {
    const start = '2026-01-05';
    const dates: string[] = [];
    const snap = emptySnapshot();

    for (let week = 0; week < 12; week++) {
      const d1 = addDays(start, week * 7);
      const d2 = addDays(start, week * 7 + 3);
      dates.push(d1, d2);
      addMuscle(snap, d1, 'chest');
      addMuscle(snap, d2, 'chest');
    }

    const lastDate = dates.at(-1)!;
    expect(dates).toHaveLength(24);
    expect(growthAt(dates, lastDate)).toBeCloseTo(0.62, 2);
    expect(muscleGrowth(snap, lastDate).chest.level).toBeCloseTo(0.62, 2);
  });

  it('주 1회 12주(12번) 훈련하면 성장 수준이 약 0.39가 된다', () => {
    const start = '2026-01-05';
    const dates: string[] = [];
    const snap = emptySnapshot();

    for (let week = 0; week < 12; week++) {
      const d = addDays(start, week * 7);
      dates.push(d);
      addMuscle(snap, d, 'back');
    }

    const lastDate = dates.at(-1)!;
    expect(dates).toHaveLength(12);
    expect(growthAt(dates, lastDate)).toBeCloseTo(0.39, 2);
    expect(muscleGrowth(snap, lastDate).back.level).toBeCloseTo(0.39, 2);
  });

  it('이틀 잇따라 훈련하면 둘째 날은 절반(f = 0.5)만 증가하고 하루 쉬면 다시 1배로 자란다', () => {
    const d1 = '2026-03-02';
    const d2 = '2026-03-03';
    const d3 = '2026-03-04';
    const d5 = '2026-03-06';

    const l1 = growthAt([d1], d1);
    const l2 = growthAt([d1, d2], d2);
    const l3 = growthAt([d1, d2, d3], d3);
    const l5 = growthAt([d1, d2, d3, d5], d5);

    const expectedL1 = GROWTH_GAIN;
    const expectedL2 = expectedL1 + (1 - expectedL1) * GROWTH_GAIN * CONSECUTIVE_DAY_FACTOR;
    const expectedL3 = expectedL2 + (1 - expectedL2) * GROWTH_GAIN * CONSECUTIVE_DAY_FACTOR;
    const expectedL5 = expectedL3 + (1 - expectedL3) * GROWTH_GAIN;

    expect(l1).toBeCloseTo(expectedL1, 10);
    expect(l2).toBeCloseTo(expectedL2, 10);
    expect(l3).toBeCloseTo(expectedL3, 10);
    expect(l5).toBeCloseTo(expectedL5, 10);
  });
});

describe('휴식 유예 기간과 감쇠 규칙', () => {
  it('마지막 훈련 후 딱 7일 쉼까지는 값이 유지되고 state는 growing, restDays는 7이다', () => {
    const snap = emptySnapshot();
    const dates = ['2026-04-01', '2026-04-05', '2026-04-09'];
    for (const d of dates) addMuscle(snap, d, 'legs');

    const baseLevel = growthAt(dates, '2026-04-09');
    const day7 = addDays('2026-04-09', 7);
    const result = muscleGrowth(snap, day7).legs;

    expect(growthAt(dates, day7)).toBeCloseTo(baseLevel, 10);
    expect(result).toEqual({
      level: baseLevel,
      lastDate: '2026-04-09',
      restDays: 7,
      state: 'growing',
    });
  });

  it('8일째에는 직전 성장 수준의 0.985배로 감소하고 restDays는 8, state는 shrinking이다', () => {
    const snap = emptySnapshot();
    const dates = ['2026-04-01', '2026-04-05', '2026-04-09'];
    for (const d of dates) addMuscle(snap, d, 'shoulders');

    const baseLevel = growthAt(dates, '2026-04-09');
    const day8 = addDays('2026-04-09', 8);
    const expected = baseLevel * 0.985;
    const result = muscleGrowth(snap, day8).shoulders;

    expect(growthAt(dates, day8)).toBeCloseTo(expected, 10);
    expect(result.level).toBeCloseTo(expected, 10);
    expect(result.lastDate).toBe('2026-04-09');
    expect(result.restDays).toBe(8);
    expect(result.state).toBe('shrinking');
  });

  it('28일 쉬면 유예 7일을 제외한 21일 동안 감쇠하여 0.985^21(약 0.73배)이 된다', () => {
    const snap = emptySnapshot();
    const dates = ['2026-04-01', '2026-04-05', '2026-04-09'];
    for (const d of dates) addMuscle(snap, d, 'chest');

    const baseLevel = growthAt(dates, '2026-04-09');
    const day28 = addDays('2026-04-09', 28);
    const ratio = 0.985 ** 21;
    const expected = baseLevel * ratio;
    const result = muscleGrowth(snap, day28).chest;

    expect(ratio).toBeCloseTo(0.73, 2);
    expect(growthAt(dates, day28)).toBeCloseTo(expected, 10);
    expect(result.level / baseLevel).toBeCloseTo(ratio, 10);
    expect(result.restDays).toBe(28);
    expect(result.state).toBe('shrinking');
  });

  it('28일 쉬어 감소한 뒤 다음 날 다시 운동하면 줄어든 값에서 이어서 자란다', () => {
    const snap = emptySnapshot();
    const d1 = '2026-05-01';
    const d2 = '2026-05-05';
    const day28 = addDays(d2, 28); // 21일치 감쇠 완료 시점
    const resume = addDays(day28, 1);

    addMuscle(snap, d1, 'biceps');
    addMuscle(snap, d2, 'biceps');
    const decayedLevel = growthAt([d1, d2], day28);
    const peakLevel = growthAt([d1, d2], d2);
    expect(decayedLevel).toBeCloseTo(peakLevel * 0.985 ** 21, 10);

    addMuscle(snap, resume, 'biceps');
    const expectedAfterResume = decayedLevel + (1 - decayedLevel) * GROWTH_GAIN;
    const result = muscleGrowth(snap, resume).biceps;

    expect(growthAt([d1, d2, resume], resume)).toBeCloseTo(expectedAfterResume, 10);
    expect(result.level).toBeCloseTo(expectedAfterResume, 10);
    expect(result.lastDate).toBe(resume);
    expect(result.restDays).toBe(0);
    expect(result.state).toBe('growing');
  });
});

describe('스냅샷 부위 집계와 예외 규칙', () => {
  it('같은 날 dailyMuscles 여러 개와 topSets 중복이 있어도 1회만 반영한다', () => {
    const snap = emptySnapshot();
    const date = '2026-06-01';
    addExercise(snap, 'ex-bench', 'chest', 'mid_chest');
    addMuscle(snap, date, 'chest');
    addMuscle(snap, date, 'upper_chest');
    addMuscle(snap, date, 'lower_chest');
    addTopSet(snap, 'ex-bench', date);
    addTopSet(snap, 'ex-bench', date);

    const byGroup = trainedDates(snap, date);
    expect(byGroup.chest).toEqual([date]);
    expect(muscleGrowth(snap, date).chest.level).toBeCloseTo(GROWTH_GAIN, 10);
  });

  it('정렬되지 않았거나 중복된 날짜 배열을 growthAt에 직접 넘겨도 동일하게 계산한다', () => {
    const sorted = ['2026-06-01', '2026-06-04', '2026-06-08'];
    const unsortedDup = ['2026-06-08', '2026-06-01', '2026-06-04', '2026-06-04', '2026-06-20'];

    expect(growthAt([], '2026-06-10')).toBe(0);
    expect(growthAt(unsortedDup, '2026-06-10')).toBeCloseTo(growthAt(sorted, '2026-06-10'), 10);
  });

  it('가슴만 훈련하면 다른 6개 부위는 level 0, state none, lastDate null, restDays null이다', () => {
    const snap = emptySnapshot();
    addMuscle(snap, '2026-06-02', 'chest');

    const status = muscleGrowth(snap, '2026-06-02');
    expect(Object.keys(status).sort()).toEqual(STAT_GROUPS.map((g) => g.code).sort());
    expect(status.chest.level).toBeCloseTo(GROWTH_GAIN, 10);
    expect(status.chest.state).toBe('growing');

    for (const group of STAT_GROUPS) {
      if (group.code === 'chest') continue;
      expect(status[group.code]).toEqual({
        level: 0,
        lastDate: null,
        restDays: null,
        state: 'none',
      });
    }
  });

  it('세부 부위(upper_chest 등)는 상위 그룹으로 묶이고 dailyMuscles 없는 날의 topSets도 반영된다', () => {
    const snap = emptySnapshot();
    addExercise(snap, 'ex-incline', 'chest', 'upper_chest');
    addExercise(snap, 'ex-lat', 'back', 'lats');

    addMuscle(snap, '2026-06-01', 'upper_chest');
    addTopSet(snap, 'ex-incline', '2026-06-05'); // dailyMuscles 없이 topSet만 기록
    addMuscle(snap, '2026-06-02', 'quads');
    addMuscle(snap, '2026-06-03', 'front_delt');
    addMuscle(snap, '2026-06-04', 'abs_core');
    addTopSet(snap, 'ex-lat', '2026-06-06');

    const dates = trainedDates(snap, '2026-06-10');
    expect(dates.chest).toEqual(['2026-06-01', '2026-06-05']);
    expect(dates.legs).toEqual(['2026-06-02']);
    expect(dates.shoulders).toEqual(['2026-06-03']);
    expect(dates.abs).toEqual(['2026-06-04']);
    expect(dates.back).toEqual(['2026-06-06']);
  });

  it('완전휴식(rest)은 어느 부위에도 세지 않는다', () => {
    const snap = emptySnapshot();
    addMuscle(snap, '2026-06-01', 'chest');
    addMuscle(snap, '2026-06-02', 'rest');
    addMuscle(snap, '2026-06-03', 'rest');

    const dates = trainedDates(snap, '2026-06-03');
    expect(dates.rest).toBeUndefined();
    for (const g of STAT_GROUPS) {
      if (g.code === 'chest') expect(dates[g.code]).toEqual(['2026-06-01']);
      else expect(dates[g.code] ?? []).toEqual([]);
    }

    const status = muscleGrowth(snap, '2026-06-03');
    expect(status.chest.restDays).toBe(2);
    expect(status.chest.level).toBeCloseTo(GROWTH_GAIN, 10);
  });

  it('today보다 앞선 미래 날짜의 dailyMuscles와 topSets는 세지 않는다', () => {
    const snap = emptySnapshot();
    addExercise(snap, 'ex-squat', 'legs');
    addMuscle(snap, '2026-06-10', 'chest');
    addMuscle(snap, '2026-06-11', 'chest'); // 미래
    addTopSet(snap, 'ex-squat', '2026-06-12'); // 미래

    const today = '2026-06-10';
    const dates = trainedDates(snap, today);
    const status = muscleGrowth(snap, today);

    expect(dates.chest).toEqual(['2026-06-10']);
    expect(dates.legs ?? []).toEqual([]);
    expect(status.chest.level).toBeCloseTo(GROWTH_GAIN, 10);
    expect(status.legs).toEqual({
      level: 0,
      lastDate: null,
      restDays: null,
      state: 'none',
    });
  });

  it('기록을 지우고 재계산하면 그만큼 되돌아가며 입력 배열·스냅샷을 변이시키지 않는다', () => {
    const snap = emptySnapshot();
    addMuscle(snap, '2026-07-01', 'triceps');
    addMuscle(snap, '2026-07-04', 'triceps');
    const secondId = snap.dailyMuscles[1].id;

    const before = muscleGrowth(snap, '2026-07-04').triceps.level;
    const oneDayLevel = muscleGrowth(
      { ...snap, dailyMuscles: snap.dailyMuscles.filter((dm) => dm.id !== secondId) },
      '2026-07-04',
    ).triceps.level;

    expect(before).toBeGreaterThan(oneDayLevel);
    expect(oneDayLevel).toBeCloseTo(GROWTH_GAIN, 10);
    expect(snap.dailyMuscles).toHaveLength(2);
  });
});

describe('윤년과 해 넘김 달력 경계', () => {
  it('윤년(2024-02-28 → 2024-02-29 → 2024-03-01)과 비윤년(2025-02-28 → 2025-03-01)을 정확히 계산한다', () => {
    const leapConsecutive = growthAt(['2024-02-28', '2024-02-29'], '2024-02-29');
    const leapSkippedDay = growthAt(['2024-02-28', '2024-03-01'], '2024-03-01');
    const expectedHalf = GROWTH_GAIN + (1 - GROWTH_GAIN) * GROWTH_GAIN * CONSECUTIVE_DAY_FACTOR;
    const expectedFull = GROWTH_GAIN + (1 - GROWTH_GAIN) * GROWTH_GAIN;

    expect(leapConsecutive).toBeCloseTo(expectedHalf, 10);
    expect(leapSkippedDay).toBeCloseTo(expectedFull, 10);

    const nonLeapConsecutive = growthAt(['2025-02-28', '2025-03-01'], '2025-03-01');
    expect(nonLeapConsecutive).toBeCloseTo(expectedHalf, 10);

    const snapLeap = emptySnapshot();
    addMuscle(snapLeap, '2024-02-25', 'chest');
    expect(diffDays('2024-03-03', '2024-02-25')).toBe(7);
    expect(muscleGrowth(snapLeap, '2024-03-03').chest).toMatchObject({
      restDays: 7,
      state: 'growing',
    });
    expect(muscleGrowth(snapLeap, '2024-03-04').chest).toMatchObject({
      restDays: 8,
      state: 'shrinking',
    });
    expect(muscleGrowth(snapLeap, '2024-03-04').chest.level).toBeCloseTo(GROWTH_GAIN * 0.985, 10);
  });

  it('해 넘김(2025-12-31 → 2026-01-01)에서 연속일과 유예·감쇠 경계를 유지한다', () => {
    const expectedHalf = GROWTH_GAIN + (1 - GROWTH_GAIN) * GROWTH_GAIN * CONSECUTIVE_DAY_FACTOR;
    expect(growthAt(['2025-12-31', '2026-01-01'], '2026-01-01')).toBeCloseTo(expectedHalf, 10);

    const snap = emptySnapshot();
    addMuscle(snap, '2025-12-26', 'back');
    expect(muscleGrowth(snap, '2026-01-02').back).toMatchObject({
      restDays: 7,
      state: 'growing',
    });
    expect(muscleGrowth(snap, '2026-01-03').back).toMatchObject({
      restDays: 8,
      state: 'shrinking',
    });
    expect(muscleGrowth(snap, '2026-01-03').back.level).toBeCloseTo(GROWTH_GAIN * 0.985, 10);
  });
});

describe('growthSeries 시계열', () => {
  it('from 이전 기록을 반영하고 각 지점이 growthAt(dates, point.date)와 일치한다', () => {
    const dates = ['2026-01-01', '2026-01-04', '2026-01-10', '2026-01-20', '2026-01-28'];
    const from = '2026-01-10';
    const to = '2026-01-25';
    const series = growthSeries(dates, from, to);

    expect(series.length).toBe(diffDays(to, from) + 1);
    expect(series[0].date).toBe(from);
    expect(series[0].level).toBeGreaterThan(GROWTH_GAIN * 2);
    expect(series.at(-1)!.date).toBe(to);

    for (const point of series) {
      expect(point.level).toBeCloseTo(growthAt(dates, point.date), 10);
    }

    const weekly = growthSeries(dates, '2026-01-01', '2026-01-29', 7);
    expect(weekly.map((p) => p.date)).toEqual(['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22', '2026-01-29']);
    for (const point of weekly) {
      expect(point.level).toBeCloseTo(growthAt(dates, point.date), 10);
    }

    expect(growthSeries([], '2026-01-01', '2026-01-03')).toEqual([
      { date: '2026-01-01', level: 0 },
      { date: '2026-01-02', level: 0 },
      { date: '2026-01-03', level: 0 },
    ]);
  });

  it('from이 to보다 늦으면 빈 배열을 반환하고 같으면 한 지점을 반환한다', () => {
    const dates = ['2026-01-05'];
    expect(growthSeries(dates, '2026-01-10', '2026-01-09')).toEqual([]);
    expect(growthSeries(dates, '2026-01-10', '2026-01-10')).toEqual([
      { date: '2026-01-10', level: growthAt(dates, '2026-01-10') },
    ]);
  });
});

describe('성능 기준', () => {
  it('5년치 7개 부위 대량 데이터에서 muscleGrowth 실행 시간이 20ms 안쪽이다', () => {
    const snap = emptySnapshot();
    const start = '2021-01-01';
    const totalDays = 365 * 5;
    const today = addDays(start, totalDays - 1);

    STAT_GROUPS.forEach((g, idx) => addExercise(snap, `ex-${idx}`, g.code));

    for (let i = 0; i < totalDays; i++) {
      const date = addDays(start, i);
      const dailyId = `d-${i}`;
      snap.dailies.push({
        id: dailyId,
        localDate: date,
        weekId: `w-${Math.floor(i / 7)}`,
        titleOverride: null,
        targetOverrideTenths: null,
        measuredKg: null,
        cardioKcal: 0,
        legacyKcal: null,
        legacyProteinG: null,
        version: 1,
      });
      for (let g = 0; g < STAT_GROUPS.length; g++) {
        if ((i + g) % 3 === 0) {
          snap.dailyMuscles.push({ id: `dm-${i}-${g}`, dailyId, muscleCode: STAT_GROUPS[g].code });
        }
        if ((i + g) % 5 === 0) {
          snap.topSets.push({
            id: `ts-${i}-${g}`,
            exerciseId: `ex-${g}`,
            localDate: date,
            loadKg: 80,
            reps: 8,
            loadNote: null,
            memo: null,
            version: 1,
          });
        }
      }
    }

    // 공용 검사 서버의 첫 실행 준비 시간이 섞이지 않게, 되풀이해 가장 빠른 값으로 계산량을 잰다
    let result = muscleGrowth(snap, today);
    let elapsedMs = Infinity;
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      result = muscleGrowth(snap, today);
      elapsedMs = Math.min(elapsedMs, performance.now() - t0);
    }

    expect(Object.keys(result)).toHaveLength(STAT_GROUPS.length);
    expect(elapsedMs).toBeLessThan(20);
  });
});

describe('시작 몸(statueStarts) 성장 규칙', () => {
  const makeStart = (startDate: string, overrides: Partial<StatueStart> = {}): StatueStart => ({
    startDate,
    chest: 50,
    back: 40,
    legs: 60,
    shoulders: 30,
    biceps: 20,
    triceps: 10,
    abs: 0,
    ...overrides,
  });

  it('시작한 날의 값은 고른 값 그대로이고 시작 전·시작 당일 운동은 더하지 않는다', () => {
    const snap = emptySnapshot();
    const startDate = '2026-12-10';
    addMuscle(snap, '2026-12-01', 'chest');
    addMuscle(snap, '2026-12-05', 'back');
    addMuscle(snap, startDate, 'chest');
    addMuscle(snap, startDate, 'legs');
    snap.statueStarts.push(makeStart(startDate));

    const onStart = muscleGrowth(snap, startDate);
    expect(onStart.chest).toEqual({ level: 0.5, lastDate: null, restDays: 0, state: 'waiting' });
    expect(onStart.back).toEqual({ level: 0.4, lastDate: null, restDays: 0, state: 'waiting' });
    expect(onStart.legs).toEqual({ level: 0.6, lastDate: null, restDays: 0, state: 'waiting' });
    expect(onStart.abs).toEqual({ level: 0, lastDate: null, restDays: 0, state: 'waiting' });
  });

  it('시작 후 운동이 없으면 7일까지 유지되고 8일째부터 줄어든다', () => {
    const snap = emptySnapshot();
    const startDate = '2026-12-01';
    snap.statueStarts.push(makeStart(startDate, { chest: 50, abs: 0 }));

    const day7 = addDays(startDate, 7);
    const g7 = muscleGrowth(snap, day7);
    expect(g7.chest).toEqual({ level: 0.5, lastDate: null, restDays: 7, state: 'waiting' });
    expect(g7.abs).toEqual({ level: 0, lastDate: null, restDays: 7, state: 'waiting' });

    const day8 = addDays(startDate, 8);
    const g8 = muscleGrowth(snap, day8);
    expect(g8.chest.level).toBeCloseTo(0.5 * GROWTH_DECAY_RATE, 10);
    expect(g8.chest.restDays).toBe(8);
    expect(g8.chest.state).toBe('shrinking');
    expect(g8.abs).toEqual({ level: 0, lastDate: null, restDays: 8, state: 'shrinking' });
  });

  it('시작한 날보다 뒤의 운동만 시작값에서 이어서 자란다 (시작일 운동 여부에 따른 연속일 포함)', () => {
    const snap = emptySnapshot();
    const startDate = '2026-12-10';
    snap.statueStarts.push(makeStart(startDate, { chest: 50, back: 50 }));
    addMuscle(snap, startDate, 'chest'); // 시작 당일 운동 있음
    addMuscle(snap, '2026-12-11', 'chest'); // 연속일 -> 0.5배
    addMuscle(snap, '2026-12-11', 'back'); // 시작 당일 운동 없음 -> 1배

    const g = muscleGrowth(snap, '2026-12-11');
    expect(g.chest.level).toBeCloseTo(0.5 + (1 - 0.5) * GROWTH_GAIN * CONSECUTIVE_DAY_FACTOR, 10);
    expect(g.chest.state).toBe('growing');
    expect(g.back.level).toBeCloseTo(0.5 + (1 - 0.5) * GROWTH_GAIN, 10);
    expect(g.back.state).toBe('growing');

    // 시작 후 9일째 첫 운동: 8일째 감쇠(1일)가 먼저 반영된 뒤 자란다
    const snapIdle = emptySnapshot();
    snapIdle.statueStarts.push(makeStart(startDate, { legs: 50 }));
    const day9 = addDays(startDate, 9);
    addMuscle(snapIdle, day9, 'legs');
    const decayed = 0.5 * GROWTH_DECAY_RATE;
    expect(muscleGrowth(snapIdle, day9).legs.level).toBeCloseTo(decayed + (1 - decayed) * GROWTH_GAIN, 10);
  });

  it('자정 전후 UTC와 Asia/Seoul 시간대 날짜 기준으로 시작일 경계를 구분한다', () => {
    const beforeMidnightKst = new Date('2026-12-29T14:59:59.000Z');
    const afterMidnightKst = new Date('2026-12-29T15:00:00.000Z');
    const utcDay = todayIn('UTC', afterMidnightKst); // 2026-12-29
    const kstDay = todayIn('Asia/Seoul', afterMidnightKst); // 2026-12-30
    expect(todayIn('Asia/Seoul', beforeMidnightKst)).toBe('2026-12-29');
    expect(utcDay).toBe('2026-12-29');
    expect(kstDay).toBe('2026-12-30');

    const snap = emptySnapshot();
    snap.statueStarts.push(makeStart(utcDay, { chest: 50 }));
    addMuscle(snap, '2026-12-30', 'chest');

    expect(muscleGrowth(snap, utcDay).chest.level).toBe(0.5);
    expect(muscleGrowth(snap, kstDay).chest.level).toBeCloseTo(0.5 + (1 - 0.5) * GROWTH_GAIN, 10);
    expect(startValuesFromGrowth(muscleGrowth(snap, utcDay)).chest).toBe(50);
  });

  it('730일 기록 재생 시 muscleGrowthFromDates가 날짜별 muscleGrowth와 같은 값을 훨씬 빠르게 돌려준다', () => {
    const snap = emptySnapshot();
    const start = '2025-01-01';
    const totalDays = 730;
    const today = addDays(start, totalDays - 1);
    for (let i = 0; i < totalDays; i += 2) {
      addMuscle(snap, addDays(start, i), STAT_GROUPS[i % STAT_GROUPS.length].code);
    }
    snap.statueStarts.push(makeStart(addDays(start, 200)));

    const datesByGroup = trainedDates(snap, today);
    const rawStart = snap.statueStarts[0];
    for (const dayOffset of [0, 100, 200, 365, 500, totalDays - 1]) {
      const target = addDays(start, dayOffset);
      expect(muscleGrowthFromDates(datesByGroup, rawStart, target)).toEqual(muscleGrowth(snap, target));
    }

    const t0 = performance.now();
    for (let i = 0; i < 120; i++) {
      muscleGrowthFromDates(datesByGroup, rawStart, addDays(start, i * 6));
    }
    expect(performance.now() - t0).toBeLessThan(100);
  });
});
