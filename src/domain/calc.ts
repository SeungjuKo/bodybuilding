// 모든 유도값(합계·적립·통계·회복·성장곡선)은 이 모듈에서만 계산한다.
import { addDays, diffDays, dRemaining, maxDate, minDate, mondayOf, shortDate } from './dates';
import { groupOf, STAT_GROUPS } from './muscles';
import type { DailyLog, Food, Goal, Snapshot, TopSet } from './types';

export const DAILY_WINDOW = 11; // 오늘 + 10일

export function makeDefaultGoal(id: string): Goal {
  return {
    id,
    name: '2027년 체중 70kg',
    linkStart: '2026-11-26',
    statsStart: '2026-12-01',
    endDate: '2027-01-01',
    targetKg: 70,
    kcalBudget: 2000,
    weightBaseDate: '2026-12-01',
    baseWeightTenths: 730,
    dailyDeltaTenths: -1,
    memo: '',
    version: 1,
  };
}

// ── 목표 ─────────────────────────────────────────────

/** 날짜가 연결 기간 안에 드는 목표 (없으면 null) */
export function linkGoalFor(goals: Goal[], date: string): Goal | null {
  return goals.find((g) => g.linkStart <= date && date <= g.endDate) ?? null;
}

/** 제목·체중 경로 기준 목표: 연결 목표, 없으면 이미 시작한 가장 최근 목표, 없으면 가장 이른 목표 */
export function titleGoalFor(goals: Goal[], date: string): Goal | null {
  const linked = linkGoalFor(goals, date);
  if (linked) return linked;
  const sorted = [...goals].sort((a, b) => (a.linkStart < b.linkStart ? -1 : 1));
  const started = sorted.filter((g) => g.linkStart <= date);
  return started[started.length - 1] ?? sorted[0] ?? null;
}

export const inStatsPeriod = (g: Goal, date: string) => g.statsStart <= date && date <= g.endDate;

export function targetTenthsFor(goal: Goal | null, date: string): number {
  if (!goal) return 0;
  return goal.baseWeightTenths + goal.dailyDeltaTenths * diffDays(date, goal.weightBaseDate);
}

export function titleFor(goal: Goal | null, date: string): string {
  return goal ? `${shortDate(date)}[${dRemaining(goal.endDate, date)}]` : shortDate(date);
}

export const tenthsToKg = (t: number) => (t / 10).toFixed(1);

// ── 일일 합계 ─────────────────────────────────────────

export interface DayTotals {
  foods: Food[];
  kcal: number | null; // null = 기록 없음
  protein: number | null;
  hasNutrition: boolean;
  source: 'foods' | 'legacy' | 'none';
}

export function indexFoods(foods: Food[]): Map<string, Food[]> {
  const m = new Map<string, Food[]>();
  for (const f of foods) {
    const arr = m.get(f.dailyId);
    if (arr) arr.push(f);
    else m.set(f.dailyId, [f]);
  }
  for (const arr of m.values()) arr.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  return m;
}

export function dayTotals(daily: DailyLog, foodsOfDay: Food[] = []): DayTotals {
  if (foodsOfDay.length > 0) {
    return {
      foods: foodsOfDay,
      kcal: foodsOfDay.reduce((s, f) => s + f.kcal, 0),
      protein: foodsOfDay.reduce((s, f) => s + f.proteinG, 0),
      hasNutrition: true,
      source: 'foods',
    };
  }
  // 음식 상세가 없고 이관된 수기 합계만 있으면 그 값을 기준으로 삼는다 (이중 가산 없음)
  if (daily.legacyKcal != null || daily.legacyProteinG != null) {
    return {
      foods: [],
      kcal: daily.legacyKcal,
      protein: daily.legacyProteinG,
      hasNutrition: daily.legacyKcal != null,
      source: 'legacy',
    };
  }
  return { foods: [], kcal: null, protein: null, hasNutrition: false, source: 'none' };
}

/** 당일 마일리지 = 목표칼로리 − 총칼로리 + 유산소. 목표 집계 기간 밖이거나 영양 기록이 없으면 null */
export function dayMileage(goal: Goal | null, daily: DailyLog, totals: DayTotals): number | null {
  if (!goal || daily.goalId !== goal.id || !inStatsPeriod(goal, daily.localDate)) return null;
  if (!totals.hasNutrition || totals.kcal == null) return null;
  return goal.kcalBudget - totals.kcal + daily.cardioKcal;
}

/** 적립 마일리지: 집계 시작일 ~ min(선택일, 오늘) 동안 같은 목표의 유효한 당일 마일리지 합 */
export function accruedMileage(snap: Snapshot, goal: Goal, uptoDate: string, today: string): number {
  const end = minDate(minDate(uptoDate, today), goal.endDate);
  const foodsBy = indexFoods(snap.foods);
  let sum = 0;
  for (const d of snap.dailies) {
    if (d.goalId !== goal.id || d.localDate < goal.statsStart || d.localDate > end) continue;
    const m = dayMileage(goal, d, dayTotals(d, foodsBy.get(d.id)));
    if (m != null) sum += m;
  }
  return sum;
}

// ── 운동 부위 ─────────────────────────────────────────

export function musclesByDaily(snap: Snapshot): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const dm of snap.dailyMuscles) {
    const arr = m.get(dm.dailyId);
    if (arr) arr.push(dm.muscleCode);
    else m.set(dm.dailyId, [dm.muscleCode]);
  }
  return m;
}

export type Recovery =
  | { kind: 'same-day' }
  | { kind: 'first' }
  | { kind: 'elapsed'; days: number; level: 'red' | 'yellow' | 'green' };

/**
 * 선택한 날짜 이전 가장 최근 운동일 기준 경과일 (집계 그룹 단위).
 * 근거는 date 이전이면서 오늘까지 실제로 지난 기록만.
 */
export function recoveryFor(snap: Snapshot, group: string, date: string, today: string, excludeCode?: string): Recovery {
  const mus = musclesByDaily(snap);
  let last: string | null = null;
  for (const d of snap.dailies) {
    const codes = mus.get(d.id);
    if (!codes) continue;
    if (d.localDate === date) {
      if (codes.some((c) => c !== excludeCode && groupOf(c) === group)) return { kind: 'same-day' };
      continue;
    }
    if (d.localDate > date || d.localDate > today) continue;
    if (codes.some((c) => groupOf(c) === group) && (!last || d.localDate > last)) last = d.localDate;
  }
  if (!last) return { kind: 'first' };
  const days = diffDays(date, last);
  return { kind: 'elapsed', days, level: days <= 2 ? 'red' : days === 3 ? 'yellow' : 'green' };
}

// ── 통계 ─────────────────────────────────────────────

export interface PeriodStats {
  from: string;
  to: string; // 실제 집계 마지막 날 (종료일과 오늘 중 이른 날)
  avgWeight: number | null;
  avgKcal: number | null;
  avgProtein: number | null;
  muscleCounts: { code: string; label: string; count: number }[];
  totalCardio: number;
  days: DailyLog[];
}

export function periodStats(
  snap: Snapshot,
  from: string,
  to: string,
  today: string,
  filter: (d: DailyLog) => boolean = () => true,
): PeriodStats {
  const end = minDate(to, today);
  const foodsBy = indexFoods(snap.foods);
  const mus = musclesByDaily(snap);
  const days = snap.dailies
    .filter((d) => d.localDate >= from && d.localDate <= end && filter(d))
    .sort((a, b) => (a.localDate < b.localDate ? -1 : 1));

  let wSum = 0, wN = 0, kSum = 0, kN = 0, pSum = 0, pN = 0, cardio = 0;
  const groupDates = new Map<string, Set<string>>();
  for (const d of days) {
    if (d.measuredKg != null) { wSum += d.measuredKg; wN++; }
    const t = dayTotals(d, foodsBy.get(d.id));
    if (t.kcal != null) { kSum += t.kcal; kN++; }
    if (t.protein != null) { pSum += t.protein; pN++; }
    cardio += d.cardioKcal;
    for (const c of mus.get(d.id) ?? []) {
      const g = groupOf(c);
      if (!groupDates.has(g)) groupDates.set(g, new Set());
      groupDates.get(g)!.add(d.localDate);
    }
  }
  return {
    from,
    to: end,
    avgWeight: wN ? wSum / wN : null,
    avgKcal: kN ? kSum / kN : null,
    avgProtein: pN ? pSum / pN : null,
    muscleCounts: STAT_GROUPS.map((g) => ({ code: g.code, label: g.label, count: groupDates.get(g.code)?.size ?? 0 })),
    totalCardio: cardio,
    days,
  };
}

export const weekStats = (snap: Snapshot, monday: string, today: string) =>
  periodStats(snap, monday, addDays(monday, 6), today);

export const goalStats = (snap: Snapshot, goal: Goal, today: string) =>
  periodStats(snap, goal.statsStart, goal.endDate, today, (d) => d.goalId === goal.id);

// ── 일일 창 준비 ──────────────────────────────────────

export interface WindowPlan {
  newWeeks: { id: string; monday: string }[];
  newDailies: DailyLog[];
  patchedDailies: { id: string; weekId?: string; goalId?: string }[];
}

/** 누락된 날짜·주만 만들고 기존 값은 보존하는 계획을 세운다. */
export function planDays(snap: Snapshot, dates: string[], newId: () => string): WindowPlan {
  const weeksByMonday = new Map(snap.weeks.map((w) => [w.monday, w.id]));
  const dailyByDate = new Map(snap.dailies.map((d) => [d.localDate, d]));
  const plan: WindowPlan = { newWeeks: [], newDailies: [], patchedDailies: [] };
  for (const date of dates) {
    const monday = mondayOf(date);
    let weekId = weeksByMonday.get(monday);
    if (!weekId) {
      weekId = newId();
      weeksByMonday.set(monday, weekId);
      plan.newWeeks.push({ id: weekId, monday });
    }
    const linkGoal = linkGoalFor(snap.goals, date);
    const existing = dailyByDate.get(date);
    if (existing) {
      const patch: { id: string; weekId?: string; goalId?: string } = { id: existing.id };
      if (!existing.weekId) patch.weekId = weekId;
      if (!existing.goalId && linkGoal) patch.goalId = linkGoal.id;
      if (patch.weekId || patch.goalId) plan.patchedDailies.push(patch);
      continue;
    }
    const tg = titleGoalFor(snap.goals, date);
    plan.newDailies.push({
      id: newId(),
      localDate: date,
      title: titleFor(tg, date),
      weekId,
      goalId: linkGoal?.id ?? null,
      targetTenths: targetTenthsFor(tg, date),
      measuredKg: null,
      cardioKcal: 0,
      legacyKcal: null,
      legacyProteinG: null,
      version: 1,
    });
  }
  return plan;
}

export const windowDates = (today: string) =>
  Array.from({ length: DAILY_WINDOW }, (_, i) => addDays(today, i));

// ── 탑세트 성장곡선 ────────────────────────────────────

export interface ProgressPoint {
  date: string;
  loadKg: number;
  reps: number;
  set: TopSet;
}

export function progressByWeight(sets: TopSet[]): ProgressPoint[] {
  const best = new Map<string, TopSet>();
  for (const s of sets) {
    const b = best.get(s.localDate);
    if (!b || s.loadKg > b.loadKg || (s.loadKg === b.loadKg && s.reps > b.reps)) best.set(s.localDate, s);
  }
  return [...best.values()]
    .sort((a, b) => (a.localDate < b.localDate ? -1 : 1))
    .map((s) => ({ date: s.localDate, loadKg: s.loadKg, reps: s.reps, set: s }));
}

export function progressByReps(sets: TopSet[], loadKg: number): ProgressPoint[] {
  return progressByWeight(sets.filter((s) => s.loadKg === loadKg));
}

export function distinctLoads(sets: TopSet[]): number[] {
  return [...new Set(sets.map((s) => s.loadKg))].sort((a, b) => b - a);
}

// ── 표시 ─────────────────────────────────────────────

export const fmtKcal = (n: number | null) => (n == null ? '—' : `${Math.round(n).toLocaleString('ko-KR')}`);
export const fmtKg = (n: number | null) => (n == null ? '—' : n.toFixed(1));
export const fmtProtein = (n: number | null) => (n == null ? '—' : (Math.round(n * 10) / 10).toFixed(1));
export const fmtSigned = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('ko-KR')}`;

export { maxDate };

/** 테스트·유틸용 날짜 범위 */
export { rangeDates as rangeDatesForTest } from './dates';
