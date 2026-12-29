import { addDays, diffDays } from '../domain/dates';
import { GROWTH_GRACE_DAYS, type MuscleGrowth } from '../domain/muscleGrowth';

const REST_FULL_DAYS = 21;

export const MUSCLE_GROUPS = ['chest', 'back', 'legs', 'shoulder', 'biceps', 'triceps', 'abs'] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];
export type StatueLevels = Record<MuscleGroup, number>;

export function statueLevels(growth: Record<string, MuscleGrowth>): StatueLevels {
  return Object.fromEntries(MUSCLE_GROUPS.map((group) => [
    group, 100 * growth[group === 'shoulder' ? 'shoulders' : group].level,
  ])) as StatueLevels;
}

/** 가장 최근 운동부터 센 쉬는 정도. 7일까지 0, 21일에 1이고 기록이 없으면 0이다. */
export function restLevel(growth: Record<string, MuscleGrowth>): number {
  const days = Object.values(growth).flatMap(({ restDays }) => restDays ?? []);
  if (days.length === 0) return 0;
  return Math.max(0, Math.min(1, (Math.min(...days) - GROWTH_GRACE_DAYS) / (REST_FULL_DAYS - GROWTH_GRACE_DAYS)));
}

export function growthStatus({ state, restDays }: MuscleGrowth): string {
  if (state === 'none') return '아직 기록 없음';
  if (state === 'waiting') return '운동을 기다리는 중';
  if (state === 'shrinking') return `${restDays}일 쉬어서 줄어드는 중`;
  return '자라는 중';
}

export function historyRange(datesByGroup: Record<string, string[]>, today: string, startDate?: string | null) {
  const first = startDate
    ?? Object.values(datesByGroup).map((dates) => dates[0]).filter(Boolean).sort()[0];
  if (!first) return null;
  const days = diffDays(today, first);
  return days >= 14 ? { first, days } : null;
}

export function historyDate(range: { first: string; days: number }, offset: number): string {
  return addDays(range.first, Math.max(0, Math.min(range.days, Math.round(offset))));
}
