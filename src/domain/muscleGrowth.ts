// 실제 근육량이 아니라 운동 꾸준함(0~1)을 나타내는 성장 지수 계산 규칙이다.
import { addDays, diffDays } from './dates';
import { REST, STAT_GROUPS, groupOf } from './muscles';
import type { Snapshot, StatueStart } from './types';

export const GROWTH_GAIN = 0.04;
export const CONSECUTIVE_DAY_FACTOR = 0.5;
export const GROWTH_GRACE_DAYS = 7;
export const GROWTH_DECAY_RATE = 0.985;

export type GrowthState = 'none' | 'waiting' | 'growing' | 'shrinking';
export type StatuePartCode = 'chest' | 'back' | 'legs' | 'shoulders' | 'biceps' | 'triceps' | 'abs';
export type StatueStartValues = Record<StatuePartCode, number>;

export interface MuscleGrowth {
  level: number;
  lastDate: string | null;
  restDays: number | null;
  state: GrowthState;
}

export interface GrowthPoint {
  date: string;
  level: number;
}

const STAT_GROUP_CODES = new Set(STAT_GROUPS.map((g) => g.code));

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** 날짜 배열에서 maxDate 이하인 항목만 중복 없이 오름차순으로 정규화한다. */
function normalizeDates(dates: string[], maxDate?: string): string[] {
  if (dates.length === 0) return [];

  let isStrictAsc = true;
  let cut = dates.length;
  for (let i = 0; i < dates.length; i++) {
    const curr = dates[i];
    if (i > 0 && curr <= dates[i - 1]) {
      isStrictAsc = false;
      break;
    }
    if (maxDate !== undefined && curr > maxDate && cut === dates.length) {
      cut = i;
    }
  }
  if (isStrictAsc) {
    return cut === dates.length ? dates : dates.slice(0, cut);
  }

  const unique = new Set<string>();
  for (const d of dates) {
    if (maxDate === undefined || d <= maxDate) unique.add(d);
  }
  return [...unique].sort();
}

function applyWorkout(level: number, prevDate: string | null, currDate: string, allowConsecutive = true): number {
  let next = level;
  let factor = 1;

  if (prevDate !== null) {
    const gap = diffDays(currDate, prevDate);
    const idleDecayDays = Math.max(0, gap - 1 - GROWTH_GRACE_DAYS);
    if (idleDecayDays > 0) {
      next *= GROWTH_DECAY_RATE ** idleDecayDays;
    }
    if (allowConsecutive && gap === 1) {
      factor = CONSECUTIVE_DAY_FACTOR;
    }
  }

  return clamp01(next + GROWTH_GAIN * factor * (1 - next));
}

function applyTailDecay(level: number, lastDate: string, targetDate: string): number {
  const tailDecayDays = Math.max(0, diffDays(targetDate, lastDate) - GROWTH_GRACE_DAYS);
  const decayed = tailDecayDays > 0 ? level * GROWTH_DECAY_RATE ** tailDecayDays : level;
  return clamp01(decayed);
}

/** 스냅샷에서 오늘(today) 이하의 부위별 운동 날짜 목록을 중복 없이 오름차순으로 추출한다. */
export function trainedDates(snap: Snapshot, today: string): Record<string, string[]> {
  const byGroup: Record<string, Set<string>> = {};
  for (const g of STAT_GROUPS) {
    byGroup[g.code] = new Set();
  }

  const dailyDateById = new Map<string, string>();
  for (const d of snap.dailies) {
    dailyDateById.set(d.id, d.localDate);
  }

  for (const dm of snap.dailyMuscles) {
    const localDate = dailyDateById.get(dm.dailyId);
    if (!localDate || localDate > today) continue;
    const group = groupOf(dm.muscleCode);
    if (group === REST || !STAT_GROUP_CODES.has(group)) continue;
    byGroup[group].add(localDate);
  }

  const exerciseGroupById = new Map<string, string>();
  for (const ex of snap.exercises) {
    exerciseGroupById.set(ex.id, groupOf(ex.muscleGroup));
  }

  for (const ts of snap.topSets) {
    if (ts.localDate > today) continue;
    const group = exerciseGroupById.get(ts.exerciseId);
    if (!group || group === REST || !STAT_GROUP_CODES.has(group)) continue;
    byGroup[group].add(ts.localDate);
  }

  const result: Record<string, string[]> = {};
  for (const g of STAT_GROUPS) {
    result[g.code] = [...byGroup[g.code]].sort();
  }
  return result;
}

/** 운동 날짜 목록을 기준으로 특정 날짜(date) 시점의 꾸준함 지수(0~1)를 계산한다. */
export function growthAt(dates: string[], date: string): number {
  const normalized = normalizeDates(dates, date);
  if (normalized.length === 0) return 0;

  let level = 0;
  let prev: string | null = null;
  for (const curr of normalized) {
    level = applyWorkout(level, prev, curr);
    prev = curr;
  }

  return applyTailDecay(level, normalized[normalized.length - 1], date);
}

function sliceUpTo(sortedDates: string[], date: string): string[] {
  if (sortedDates.length === 0 || sortedDates[sortedDates.length - 1] <= date) return sortedDates;
  let lo = 0;
  let hi = sortedDates.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedDates[mid] <= date) lo = mid + 1;
    else hi = mid;
  }
  return sortedDates.slice(0, lo);
}

/** 이미 모아 정렬해 둔 부위별 운동 날짜(<= today)를 재사용해 특정 날짜(date) 기준 성장 상태를 계산한다. */
export function muscleGrowthFromDates(
  datesByGroup: Record<string, string[]>,
  rawStart: StatueStart | null,
  date: string,
): Record<string, MuscleGrowth> {
  const activeStart = rawStart && date >= rawStart.startDate ? rawStart : null;
  const result: Record<string, MuscleGrowth> = {};

  for (const g of STAT_GROUPS) {
    const dates = sliceUpTo(datesByGroup[g.code] ?? [], date);
    if (activeStart) {
      const startLevel = clamp01((activeStart[g.code as StatuePartCode] ?? 0) / 100);
      const hasOnStart = dates.includes(activeStart.startDate);
      const afterDates = dates.filter((d) => d > activeStart.startDate);
      if (afterDates.length === 0) {
        const restDays = diffDays(date, activeStart.startDate);
        result[g.code] = {
          level: applyTailDecay(startLevel, activeStart.startDate, date),
          lastDate: null,
          restDays,
          state: restDays <= GROWTH_GRACE_DAYS ? 'waiting' : 'shrinking',
        };
        continue;
      }

      let level = applyWorkout(startLevel, activeStart.startDate, afterDates[0], hasOnStart);
      for (let i = 1; i < afterDates.length; i++) {
        level = applyWorkout(level, afterDates[i - 1], afterDates[i]);
      }
      const lastDate = afterDates[afterDates.length - 1];
      const restDays = diffDays(date, lastDate);
      result[g.code] = {
        level: applyTailDecay(level, lastDate, date),
        lastDate,
        restDays,
        state: restDays <= GROWTH_GRACE_DAYS ? 'growing' : 'shrinking',
      };
      continue;
    }

    if (dates.length === 0) {
      result[g.code] = { level: 0, lastDate: null, restDays: null, state: 'none' };
      continue;
    }

    const lastDate = dates[dates.length - 1];
    const restDays = diffDays(date, lastDate);
    const state: GrowthState = restDays <= GROWTH_GRACE_DAYS ? 'growing' : 'shrinking';
    result[g.code] = {
      level: growthAt(dates, date),
      lastDate,
      restDays,
      state,
    };
  }

  return result;
}

/** 오늘(today) 기준 7개 부위별 꾸준함 지수와 휴식 경과 상태를 반환한다. */
export function muscleGrowth(snap: Snapshot, today: string): Record<string, MuscleGrowth> {
  return muscleGrowthFromDates(trainedDates(snap, today), snap.statueStarts?.[0] ?? null, today);
}

/** 현재 계산된 성장 지수에서 일곱 부위 시작값(0~100 정수)을 뽑는다. */
export function startValuesFromGrowth(growth: Record<string, MuscleGrowth>): StatueStartValues {
  const out = {} as StatueStartValues;
  for (const g of STAT_GROUPS) {
    out[g.code as StatuePartCode] = Math.round(clamp01(growth[g.code]?.level ?? 0) * 100);
  }
  return out;
}

/** from~to 구간의 꾸준함 지수 시계열을 한 번의 순회로 계산한다. */
export function growthSeries(dates: string[], from: string, to: string, stepDays = 1): GrowthPoint[] {
  if (from > to) return [];

  const step = Number.isFinite(stepDays) ? Math.max(1, Math.floor(stepDays)) : 1;
  const normalized = normalizeDates(dates, to);

  let level = 0;
  let lastDate: string | null = null;
  let idx = 0;

  while (idx < normalized.length && normalized[idx] < from) {
    const curr = normalized[idx];
    level = applyWorkout(level, lastDate, curr);
    lastDate = curr;
    idx++;
  }

  const series: GrowthPoint[] = [];
  for (let cursor = from; cursor <= to; cursor = addDays(cursor, step)) {
    while (idx < normalized.length && normalized[idx] <= cursor) {
      const curr = normalized[idx];
      level = applyWorkout(level, lastDate, curr);
      lastDate = curr;
      idx++;
    }

    series.push({
      date: cursor,
      level: lastDate === null ? 0 : applyTailDecay(level, lastDate, cursor),
    });
  }

  return series;
}
