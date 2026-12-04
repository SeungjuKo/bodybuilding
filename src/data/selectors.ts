import { useMemo } from 'react';
import { accruedMileage, dayMileage, dayTotals, indexFoods, inStatsPeriod, musclesByDaily, titleGoalFor } from '../domain/calc';
import type { DailyLog, Snapshot } from '../domain/types';
import { useStore } from './store';

export interface DailyView {
  daily: DailyLog;
  goal: ReturnType<typeof titleGoalFor>;
  inStats: boolean;
  totals: ReturnType<typeof dayTotals>;
  mileage: number | null; // 당일
  accrued: number | null; // 적립 (집계 기간 밖이면 null)
  muscles: string[];
}

export function buildDailyView(snap: Snapshot, daily: DailyLog, today: string, foodsBy = indexFoods(snap.foods), mus = musclesByDaily(snap)): DailyView {
  const statGoal = snap.goals.find((g) => g.id === daily.goalId) ?? null;
  const goal = statGoal ?? titleGoalFor(snap.goals, daily.localDate);
  const inStats = !!statGoal && inStatsPeriod(statGoal, daily.localDate);
  const totals = dayTotals(daily, foodsBy.get(daily.id));
  return {
    daily,
    goal,
    inStats,
    totals,
    mileage: dayMileage(statGoal, daily, totals),
    accrued: inStats && statGoal ? accruedMileage(snap, statGoal, daily.localDate, today) : null,
    muscles: mus.get(daily.id) ?? [],
  };
}

export function useDailyView(date: string): DailyView | null {
  const { snap, today } = useStore();
  return useMemo(() => {
    const d = snap.dailies.find((x) => x.localDate === date);
    return d ? buildDailyView(snap, d, today) : null;
  }, [snap, today, date]);
}

/** 현재 목표: 오늘이 연결 기간에 드는 목표, 없으면 가장 최근 목표 */
export function useCurrentGoal() {
  const { snap, today } = useStore();
  return useMemo(() => titleGoalFor(snap.goals, today), [snap.goals, today]);
}
