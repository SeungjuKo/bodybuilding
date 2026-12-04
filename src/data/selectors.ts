import { useMemo } from 'react';
import {
  accruedFromLedger, dailyTargetTenths, dailyTitle, dayMileage, dayTotals, indexFoods, inStatsPeriod,
  linkGoalFor, musclesByDaily, titleGoalFor, currentGoalFor, type LedgerEntry,
} from '../domain/calc';
import type { DailyLog, Goal, Snapshot } from '../domain/types';
import { useStore } from './store';

export interface DailyView {
  daily: DailyLog;
  title: string;
  targetTenths: number | null;
  /** 이 날짜가 속한 목표 (연결 기간 기준) */
  goal: Goal | null;
  inStats: boolean;
  totals: ReturnType<typeof dayTotals>;
  mileage: number | null; // 당일
  accrued: number | null; // 적립 (집계 기간 밖이면 null)
  muscles: string[];
}

export function buildDailyView(
  snap: Snapshot, daily: DailyLog, today: string, ledger: Map<string, LedgerEntry[]>,
  foodsBy = indexFoods(snap.foods), mus = musclesByDaily(snap),
): DailyView {
  const goal = linkGoalFor(snap.goals, daily.localDate);
  const inStats = !!goal && inStatsPeriod(goal, daily.localDate);
  const totals = dayTotals(daily, foodsBy.get(daily.id));
  return {
    daily,
    title: dailyTitle(snap.goals, daily),
    targetTenths: dailyTargetTenths(snap.goals, daily),
    goal,
    inStats,
    totals,
    mileage: dayMileage(goal, daily, totals),
    accrued: inStats && goal ? accruedFromLedger(ledger, goal.id, daily.localDate, today) : null,
    muscles: mus.get(daily.id) ?? [],
  };
}

export function useDailyView(date: string): DailyView | null {
  const { snap, today, ledger } = useStore();
  return useMemo(() => {
    const d = snap.dailies.find((x) => x.localDate === date);
    return d ? buildDailyView(snap, d, today, ledger) : null;
  }, [snap, today, ledger, date]);
}

/** 오늘 진행 중이거나 다음 예정 목표 */
export function useCurrentGoal() {
  const { snap, today } = useStore();
  return useMemo(() => currentGoalFor(snap.goals, today), [snap.goals, today]);
}

export { titleGoalFor };
