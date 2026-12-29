import { useMemo } from 'react';
import {
  accruedFromLedger, dailyTargetTenths, dailyTitle, dayMileage, dayTotals, indexFoods, inStatsPeriod,
  linkGoalFor, musclesByDaily, titleGoalFor, currentGoalFor, type LedgerEntry,
} from '../domain/calc';
import type { DailyLog, Goal, Snapshot } from '../domain/types';
import { foodIntakeAt, type AminoIntake } from '../domain/aminoPool';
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

const aminoIntakesByDays = new WeakMap<Snapshot['dailies'], WeakMap<Snapshot['foods'], AminoIntake[]>>();

export function aminoIntakesFor({ dailies, foods }: Pick<Snapshot, 'dailies' | 'foods'>): AminoIntake[] {
  let byFoods = aminoIntakesByDays.get(dailies);
  if (!byFoods) {
    byFoods = new WeakMap();
    aminoIntakesByDays.set(dailies, byFoods);
  }
  const cached = byFoods.get(foods);
  if (cached) return cached;
  const dates = new Map(dailies.map((day) => [day.id, day.localDate]));
  const intakes: AminoIntake[] = [];
  for (const food of foods) {
    if (food.proteinG <= 0) continue;
    const dailyDate = dates.get(food.dailyId);
    const at = dailyDate && foodIntakeAt(food.eatenAt, food.createdAt, dailyDate);
    if (at) intakes.push({ at, proteinG: food.proteinG });
  }
  byFoods.set(foods, intakes);
  return intakes;
}

export function useAminoIntakes() {
  return aminoIntakesFor(useStore().snap);
}

/** 오늘 진행 중이거나 다음 예정 목표 */
export function useCurrentGoal() {
  const { snap, today } = useStore();
  return useMemo(() => currentGoalFor(snap.goals, today), [snap.goals, today]);
}

export { titleGoalFor };
