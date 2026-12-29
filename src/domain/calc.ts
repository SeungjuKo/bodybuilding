// 모든 유도값(제목·목표 체중·합계·마일리지·통계·회복·체중 추세·성장곡선)은 이 모듈에서만 계산한다.
import { addDays, diffDays, dRemaining, minDate, mondayOf, rangeDates, shortDate, weekStartOf, type WeekStart } from './dates';
import { groupOf, STAT_GROUPS } from './muscles';
import type { DailyLog, FavoriteFood, Food, Goal, GoalType, Snapshot, TopSet } from './types';

export const DAILY_WINDOW = 11; // 오늘 + 10일

/** 원래 사용자의 초기 목표 (PRD 2장). 새 사용자는 온보딩에서 직접 목표를 만든다. */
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
    goalType: 'cut',
    pathMode: 'daily_delta',
    memo: '',
    version: 1,
  };
}

// ── 목표 ─────────────────────────────────────────────

export const inLink = (g: Goal, date: string) => g.linkStart <= date && date <= g.endDate;
export const inStatsPeriod = (g: Goal, date: string) => g.statsStart <= date && date <= g.endDate;

/** 날짜가 연결 기간 안에 드는 목표 (목표 기간은 겹칠 수 없으므로 최대 하나) */
export function linkGoalFor(goals: Goal[], date: string): Goal | null {
  return goals.find((g) => inLink(g, date)) ?? null;
}

/** 제목·체중 경로 기준 목표: 연결 목표, 없으면 이미 시작한 가장 최근 목표, 없으면 가장 이른 목표 */
export function titleGoalFor(goals: Goal[], date: string): Goal | null {
  const linked = linkGoalFor(goals, date);
  if (linked) return linked;
  const sorted = [...goals].sort((a, b) => (a.linkStart < b.linkStart ? -1 : 1));
  const started = sorted.filter((g) => g.linkStart <= date);
  return started[started.length - 1] ?? sorted[0] ?? null;
}

/** 오늘 진행 중인 목표, 없으면 다음 예정 목표 */
export function currentGoalFor(goals: Goal[], today: string): Goal | null {
  return linkGoalFor(goals, today) ?? [...goals].filter((g) => g.linkStart > today).sort((a, b) => (a.linkStart < b.linkStart ? -1 : 1))[0] ?? null;
}

export function targetTenthsFor(goal: Goal | null, date: string): number | null {
  if (!goal) return null;
  if (goal.pathMode === 'reach_target') {
    const target = Math.round(goal.targetKg * 10);
    const total = diffDays(goal.endDate, goal.weightBaseDate);
    if (total <= 0) return target;
    const t = Math.min(Math.max(diffDays(date, goal.weightBaseDate), 0), total);
    return Math.round(goal.baseWeightTenths + ((target - goal.baseWeightTenths) * t) / total);
  }
  return goal.baseWeightTenths + goal.dailyDeltaTenths * diffDays(date, goal.weightBaseDate);
}

export function titleFor(goal: Goal | null, date: string): string {
  return goal ? `${shortDate(date)}[${dRemaining(goal.endDate, date)}]` : shortDate(date);
}

export const dailyTitle = (goals: Goal[], d: DailyLog) =>
  d.titleOverride ?? titleFor(titleGoalFor(goals, d.localDate), d.localDate);

export const dailyTargetTenths = (goals: Goal[], d: DailyLog): number | null =>
  d.targetOverrideTenths ?? targetTenthsFor(titleGoalFor(goals, d.localDate), d.localDate);

export const tenthsToKg = (t: number | null) => (t == null ? '—' : (t / 10).toFixed(1));

export const GOAL_TYPE_LABEL: Record<GoalType, string> = { cut: '감량', maintain: '유지', bulk: '증량' };
export const MILEAGE_LABEL: Record<GoalType, string> = {
  cut: '적립 마일리지',
  bulk: '추가 섭취 마일리지',
  maintain: '목표 이탈 누적',
};

/** 목표 기간이 다른 목표와 겹치는지 (겹치면 그 목표) */
export function overlappingGoal(goals: Goal[], linkStart: string, endDate: string, exceptId?: string): Goal | null {
  return goals.find((g) => g.id !== exceptId && g.linkStart <= endDate && linkStart <= g.endDate) ?? null;
}

// ── 일일 합계 ─────────────────────────────────────────

export interface DayTotals {
  foods: Food[];
  kcal: number | null; // null = 기록 없음
  protein: number | null;
  hasNutrition: boolean;
  source: 'foods' | 'legacy' | 'none';
}

// 스토어는 행을 추가하거나 수정·삭제할 때 해당 목록을 교체한다.
const foodIndexes = new WeakMap<Food[], Map<string, Food[]>>();

export function indexFoods(foods: Food[]): Map<string, Food[]> {
  const cached = foodIndexes.get(foods);
  if (cached) return cached;
  const m = new Map<string, Food[]>();
  for (const f of foods) {
    const arr = m.get(f.dailyId);
    if (arr) arr.push(f);
    else m.set(f.dailyId, [f]);
  }
  for (const arr of m.values()) arr.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  foodIndexes.set(foods, m);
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

// ── 마일리지 ──────────────────────────────────────────

/**
 * 하루 마일리지. 높을수록 목표에 맞게 먹은 것.
 * 감량: 목표칼로리 − 섭취 + 유산소 · 증량: 섭취 − 유산소 − 목표칼로리 · 유지: −|목표칼로리 − 섭취 + 유산소|
 * (supabase 0002의 group_leaderboard 도 같은 규칙)
 */
export function mileageValue(type: GoalType, budget: number, kcal: number, cardio: number): number {
  const diff = budget - kcal + cardio;
  if (type === 'bulk') return -diff;
  if (type === 'maintain') return -Math.abs(diff);
  return diff;
}

/** 당일 마일리지. 목표 집계 기간 밖이거나 영양 기록이 없으면 null */
export function dayMileage(goal: Goal | null, daily: DailyLog, totals: DayTotals): number | null {
  if (!goal || !inLink(goal, daily.localDate) || !inStatsPeriod(goal, daily.localDate)) return null;
  if (!totals.hasNutrition || totals.kcal == null) return null;
  return mileageValue(goal.goalType, goal.kcalBudget, totals.kcal, daily.cardioKcal);
}

/** 적립 마일리지: 집계 시작일 ~ min(선택일, 오늘) 동안 같은 목표의 유효한 당일 마일리지 합 */
export function accruedMileage(snap: Snapshot, goal: Goal, uptoDate: string, today: string): number {
  const end = minDate(minDate(uptoDate, today), goal.endDate);
  const foodsBy = indexFoods(snap.foods);
  let sum = 0;
  for (const d of snap.dailies) {
    if (d.localDate < goal.statsStart || d.localDate > end) continue;
    const m = dayMileage(goal, d, dayTotals(d, foodsBy.get(d.id)));
    if (m != null) sum += m;
  }
  return sum;
}

export interface LedgerEntry {
  daily: DailyLog;
  day: number;
  accrued: number;
}

/** 목표별 날짜순 적립 내역 (오늘까지). 화면은 이 결과를 한 번 계산해 재사용한다. */
export function buildLedger({ foods, dailies, goals }: Pick<Snapshot, 'foods' | 'dailies' | 'goals'>, today: string): Map<string, LedgerEntry[]> {
  const foodsBy = indexFoods(foods);
  const days = [...dailies].sort((a, b) => (a.localDate < b.localDate ? -1 : 1));
  const out = new Map<string, LedgerEntry[]>();
  for (const g of goals) {
    const end = minDate(today, g.endDate);
    let acc = 0;
    const entries: LedgerEntry[] = [];
    for (const d of days) {
      if (d.localDate < g.statsStart || d.localDate > end) continue;
      const m = dayMileage(g, d, dayTotals(d, foodsBy.get(d.id)));
      if (m == null) continue;
      acc += m;
      entries.push({ daily: d, day: m, accrued: acc });
    }
    out.set(g.id, entries);
  }
  return out;
}

/** ledger에서 선택일(미래면 오늘)까지의 적립값 */
export function accruedFromLedger(ledger: Map<string, LedgerEntry[]>, goalId: string, date: string, today: string): number {
  const entries = ledger.get(goalId) ?? [];
  const upto = minDate(date, today);
  let lo = 0, hi = entries.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid].daily.localDate <= upto) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found < 0 ? 0 : entries[found].accrued;
}

// ── 운동 부위 ─────────────────────────────────────────

const muscleIndexes = new WeakMap<Snapshot['dailyMuscles'], Map<string, string[]>>();

export function musclesByDaily({ dailyMuscles }: Pick<Snapshot, 'dailyMuscles'>): Map<string, string[]> {
  const cached = muscleIndexes.get(dailyMuscles);
  if (cached) return cached;
  const m = new Map<string, string[]>();
  for (const dm of dailyMuscles) {
    const arr = m.get(dm.dailyId);
    if (arr) arr.push(dm.muscleCode);
    else m.set(dm.dailyId, [dm.muscleCode]);
  }
  muscleIndexes.set(dailyMuscles, m);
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
export function recoveryFor(snap: Snapshot, group: string, date: string, today: string, excludeCode?: string, mus = musclesByDaily(snap)): Recovery {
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
  return elapsedRecovery(date, last);
}

function elapsedRecovery(date: string, last: string | null): Recovery {
  if (!last) return { kind: 'first' };
  const days = diffDays(date, last);
  return { kind: 'elapsed', days, level: days <= 2 ? 'red' : days === 3 ? 'yellow' : 'green' };
}

/** 오늘 운동한 부위와 각 부위의 마지막 운동일을 일지 한 번으로 찾는다. */
export function todayRecovery(dailies: DailyLog[], mus: Map<string, string[]>, today: string) {
  const lastByGroup = new Map<string, string>();
  for (const { id, localDate } of dailies) {
    if (localDate > today) continue;
    for (const code of mus.get(id) ?? []) {
      const group = groupOf(code);
      if (localDate > (lastByGroup.get(group) ?? '')) lastByGroup.set(group, localDate);
    }
  }
  return STAT_GROUPS.map((g) => {
    const last = lastByGroup.get(g.code) ?? null;
    const r: Recovery = last === today ? { kind: 'same-day' } : elapsedRecovery(today, last);
    return { g, r };
  });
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

export const weekStats = (snap: Snapshot, weekStartDate: string, today: string) =>
  periodStats(snap, weekStartDate, addDays(weekStartDate, 6), today);

/** 실제 일일 기록 날짜를 고른 주 시작 요일로 묶어 최신순 주 시작일 목록을 만든다. */
export function listWeekStarts(
  dailies: readonly Pick<DailyLog, 'localDate'>[],
  today: string,
  weekStart: WeekStart = 'monday',
): string[] {
  const thisStart = weekStartOf(today, weekStart);
  const seen = new Set<string>();
  for (const d of dailies) {
    const start = weekStartOf(d.localDate, weekStart);
    if (start <= thisStart) seen.add(start);
  }
  return [...seen].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

export const goalStats = (snap: Snapshot, goal: Goal, today: string) =>
  periodStats(snap, goal.statsStart, goal.endDate, today, (d) => inLink(goal, d.localDate));

// ── 일일 창 준비 ──────────────────────────────────────

export interface WindowPlan {
  newWeeks: { id: string; monday: string }[];
  newDailies: DailyLog[];
}

/** 누락된 날짜·주만 만들고 기존 값은 보존하는 계획을 세운다. */
export function planDays(snap: Snapshot, dates: string[], newId: () => string): WindowPlan {
  const weeksByMonday = new Map(snap.weeks.map((w) => [w.monday, w.id]));
  const have = new Set(snap.dailies.map((d) => d.localDate));
  const plan: WindowPlan = { newWeeks: [], newDailies: [] };
  for (const date of dates) {
    const monday = mondayOf(date);
    let weekId = weeksByMonday.get(monday);
    if (!weekId) {
      weekId = newId();
      weeksByMonday.set(monday, weekId);
      plan.newWeeks.push({ id: weekId, monday });
    }
    if (have.has(date)) continue;
    have.add(date);
    plan.newDailies.push({
      id: newId(),
      localDate: date,
      weekId,
      titleOverride: null,
      targetOverrideTenths: null,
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

// ── 체중 추세 ─────────────────────────────────────────

export interface WeightPoint {
  date: string;
  kg: number;
}

export function weightPoints(dailies: DailyLog[], from: string, to: string): WeightPoint[] {
  return dailies
    .filter((d) => d.measuredKg != null && d.localDate >= from && d.localDate <= to)
    .sort((a, b) => (a.localDate < b.localDate ? -1 : 1))
    .map((d) => ({ date: d.localDate, kg: d.measuredKg! }));
}

/** 각 측정일 기준 최근 7일(당일 포함) 측정값 평균 */
export function movingAverage(points: WeightPoint[], days = 7): WeightPoint[] {
  return points.map((p, i) => {
    let sum = 0, n = 0;
    for (let j = i; j >= 0 && diffDays(p.date, points[j].date) < days; j--) { sum += points[j].kg; n++; }
    return { date: p.date, kg: sum / n };
  });
}

/** 기간 내 목표 체중 경로 (목표 기간 안의 날만) */
export function targetPath(goals: Goal[], from: string, to: string): WeightPoint[] {
  if (!goals.length) return [];
  const out: WeightPoint[] = [];
  for (const date of rangeDates(from, to)) {
    const t = targetTenthsFor(linkGoalFor(goals, date), date);
    if (t != null) out.push({ date, kg: t / 10 });
  }
  return out;
}

// ── 탑세트 성장곡선 ────────────────────────────────────

/** 추정 1RM (Epley). 1회는 그대로. */
export const estimate1RM = (kg: number, reps: number) => (reps <= 1 ? kg : kg * (1 + reps / 30));

export interface ProgressPoint {
  date: string;
  loadKg: number;
  reps: number;
  e1rm: number;
  set: TopSet;
}

const toPoint = (s: TopSet): ProgressPoint => ({ date: s.localDate, loadKg: s.loadKg, reps: s.reps, e1rm: estimate1RM(s.loadKg, s.reps), set: s });

function bestPerDate(sets: TopSet[], better: (a: TopSet, b: TopSet) => boolean): ProgressPoint[] {
  const best = new Map<string, TopSet>();
  for (const s of sets) {
    const b = best.get(s.localDate);
    if (!b || better(s, b)) best.set(s.localDate, s);
  }
  return [...best.values()].sort((a, b) => (a.localDate < b.localDate ? -1 : 1)).map(toPoint);
}

/** 같은 날 여러 기록 중 가장 무거운 세트 (동률이면 성공 횟수 최대) */
export const progressByWeight = (sets: TopSet[]) =>
  bestPerDate(sets, (a, b) => a.loadKg > b.loadKg || (a.loadKg === b.loadKg && a.reps > b.reps));

/** 선택한 중량에서의 최대 성공 횟수 */
export const progressByReps = (sets: TopSet[], loadKg: number) => progressByWeight(sets.filter((s) => s.loadKg === loadKg));

/** 날짜별 최고 추정 1RM */
export const progressByE1RM = (sets: TopSet[]) =>
  bestPerDate(sets, (a, b) => estimate1RM(a.loadKg, a.reps) > estimate1RM(b.loadKg, b.reps));

export function distinctLoads(sets: TopSet[]): number[] {
  return [...new Set(sets.map((s) => s.loadKg))].sort((a, b) => b - a);
}

export type PRKind = 'weight' | 'e1rm' | 'reps';
export const PR_LABEL: Record<PRKind, string> = { weight: '최고 중량', e1rm: '최고 1RM', reps: '횟수 기록' };

/** 이전 날짜들의 최고치를 넘은 세트 (첫 기록 날짜는 제외) */
export function personalRecords(sets: TopSet[]): Map<string, PRKind[]> {
  const byDate = new Map<string, TopSet[]>();
  for (const s of sets) byDate.set(s.localDate, [...(byDate.get(s.localDate) ?? []), s]);
  const dates = [...byDate.keys()].sort();
  const out = new Map<string, PRKind[]>();
  const add = (id: string, k: PRKind) => out.set(id, [...(out.get(id) ?? []), k]);
  let bestW = -Infinity, bestE = -Infinity;
  const bestReps = new Map<number, number>();
  dates.forEach((date, i) => {
    const day = byDate.get(date)!;
    if (i > 0) {
      const w = day.reduce((a, b) => (b.loadKg > a.loadKg || (b.loadKg === a.loadKg && b.reps > a.reps) ? b : a));
      if (w.loadKg > bestW) add(w.id, 'weight');
      const e = day.reduce((a, b) => (estimate1RM(b.loadKg, b.reps) > estimate1RM(a.loadKg, a.reps) ? b : a));
      if (estimate1RM(e.loadKg, e.reps) > bestE + 1e-9) add(e.id, 'e1rm');
      const byLoad = new Map<number, TopSet>();
      for (const s of day) if (!byLoad.has(s.loadKg) || s.reps > byLoad.get(s.loadKg)!.reps) byLoad.set(s.loadKg, s);
      for (const [load, s] of byLoad) if (bestReps.has(load) && s.reps > bestReps.get(load)!) add(s.id, 'reps');
    }
    for (const s of day) {
      bestW = Math.max(bestW, s.loadKg);
      bestE = Math.max(bestE, estimate1RM(s.loadKg, s.reps));
      bestReps.set(s.loadKg, Math.max(bestReps.get(s.loadKg) ?? 0, s.reps));
    }
  });
  return out;
}

// ── 음식 빠른 입력 ─────────────────────────────────────

export interface FoodSuggestion {
  name: string;
  kcal: number;
  proteinG: number;
  count: number;
  lastUsed: string;
  favoriteId: string | null;
}

export const normalizeFoodName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** 내가 먹었던 음식(이름별 가장 최근 수치)과 즐겨찾기를 합친 목록 */
export function foodLibrary(foods: Food[], favorites: FavoriteFood[]): FoodSuggestion[] {
  const map = new Map<string, FoodSuggestion>();
  for (const f of [...foods].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))) {
    const key = normalizeFoodName(f.name);
    const e = map.get(key) ?? { name: f.name, kcal: f.kcal, proteinG: f.proteinG, count: 0, lastUsed: '', favoriteId: null };
    e.count++;
    if (f.createdAt >= e.lastUsed) Object.assign(e, { name: f.name, kcal: f.kcal, proteinG: f.proteinG, lastUsed: f.createdAt });
    map.set(key, e);
  }
  for (const fav of favorites) {
    const key = normalizeFoodName(fav.name);
    const e = map.get(key) ?? { name: fav.name, kcal: fav.kcal, proteinG: fav.proteinG, count: 0, lastUsed: '', favoriteId: null };
    Object.assign(e, { name: fav.name, kcal: fav.kcal, proteinG: fav.proteinG, favoriteId: fav.id });
    map.set(key, e);
  }
  return [...map.values()];
}

const rank = (a: FoodSuggestion, b: FoodSuggestion) =>
  (b.favoriteId ? 1 : 0) - (a.favoriteId ? 1 : 0) || b.count - a.count || (a.lastUsed < b.lastUsed ? 1 : a.lastUsed > b.lastUsed ? -1 : 0);

/** 입력 중인 이름과 맞는 음식 (즐겨찾기 → 앞부분 일치 → 자주 먹은 순) */
export function searchFoods(lib: FoodSuggestion[], query: string, limit = 6): FoodSuggestion[] {
  const q = normalizeFoodName(query);
  if (!q) return [];
  return lib
    .filter((e) => normalizeFoodName(e.name).includes(q))
    .sort((a, b) => {
      const pa = normalizeFoodName(a.name).startsWith(q) ? 0 : 1;
      const pb = normalizeFoodName(b.name).startsWith(q) ? 0 : 1;
      return (b.favoriteId ? 1 : 0) - (a.favoriteId ? 1 : 0) || pa - pb || rank(a, b);
    })
    .slice(0, limit);
}

/** 바로 고를 수 있는 음식: 즐겨찾기 전부 + 두 번 이상 먹은 음식 */
export function quickFoods(lib: FoodSuggestion[], limit = 10): FoodSuggestion[] {
  return lib.filter((e) => e.favoriteId || e.count >= 2).sort(rank).slice(0, limit);
}

/** 최근 반복해서 먹은 음식: 최근 days일 동안 서로 다른 2일 이상 먹은 음식.
 *  먹은 날 수 → 마지막으로 먹은 때 순. 수치는 가장 최근에 먹은 값. */
export function recentRepeatFoods(snap: Snapshot, today: string, days = 14, limit = 6): (FoodSuggestion & { days: number })[] {
  const from = addDays(today, -(days - 1));
  const dateOf = new Map(snap.dailies.map((d) => [d.id, d.localDate]));
  const map = new Map<string, FoodSuggestion & { days: number; dates: Set<string> }>();
  for (const f of snap.foods) {
    const date = dateOf.get(f.dailyId);
    if (!date || date < from || date > today) continue;
    const key = normalizeFoodName(f.name);
    const e = map.get(key) ?? { name: f.name, kcal: f.kcal, proteinG: f.proteinG, count: 0, lastUsed: '', favoriteId: null, days: 0, dates: new Set<string>() };
    e.count++;
    e.dates.add(date);
    const stamp = `${date}|${f.createdAt}`;
    if (stamp >= e.lastUsed) Object.assign(e, { name: f.name, kcal: f.kcal, proteinG: f.proteinG, lastUsed: stamp });
    map.set(key, e);
  }
  return [...map.values()]
    .map(({ dates, ...e }) => ({ ...e, days: dates.size }))
    .filter((e) => e.days >= 2)
    .sort((a, b) => b.days - a.days || (a.lastUsed < b.lastUsed ? 1 : a.lastUsed > b.lastUsed ? -1 : 0))
    .slice(0, limit);
}

/** date 이전에 음식 기록이 있는 가장 최근 날짜 */
export function previousFoodDay(snap: Snapshot, date: string): { daily: DailyLog; foods: Food[] } | null {
  const foodsBy = indexFoods(snap.foods);
  const prev = snap.dailies
    .filter((d) => d.localDate < date && (foodsBy.get(d.id)?.length ?? 0) > 0)
    .sort((a, b) => (a.localDate < b.localDate ? 1 : -1))[0];
  return prev ? { daily: prev, foods: foodsBy.get(prev.id)! } : null;
}

// ── 표시 ─────────────────────────────────────────────

export const fmtKcal = (n: number | null) => (n == null ? '—' : `${Math.round(n).toLocaleString('ko-KR')}`);
export const fmtKg = (n: number | null) => (n == null ? '—' : n.toFixed(1));
export const fmtProtein = (n: number | null) => (n == null ? '—' : (Math.round(n * 10) / 10).toFixed(1));
export const fmtSigned = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('ko-KR')}`;

/** 테스트·유틸용 날짜 범위 */
export { rangeDates as rangeDatesForTest } from './dates';

// ── 유지 칼로리 추정 ──────────────────────────────────

/** 체지방 1kg ≈ 7,700kcal (추정용 관례값) */
export const KCAL_PER_KG = 7700;

export interface MaintenanceEstimate {
  from: string;
  to: string;
  /** 음식 기록이 있는 날 수 */
  intakeDays: number;
  intakeAvg: number;
  cardioAvg: number;
  /** 7일 평균 체중의 주당 변화 (kg) */
  weeklyChange: number;
  /** 실제 하루 소모 칼로리 (유산소 포함) */
  tdee: number;
  /** 유산소를 뺀 유지 칼로리 = 목표 칼로리와 같은 기준 */
  maintenance: number;
  /** 목표 속도에 맞춘 목표 칼로리 제안 (목표 없으면 null) */
  suggestedBudget: number | null;
}

const round50 = (n: number) => Math.round(n / 50) * 50;

/**
 * 최근 기간의 섭취량과 7일 평균 체중 추세로 실제 소모 칼로리를 거꾸로 계산한다.
 * 섭취 − 소모 = 체중 변화 × 7,700. 오늘은 기록이 덜 끝났을 수 있어 어제까지만 본다.
 * 음식 기록 10일 이상, 체중 추세 10일 이상이 있어야 추정한다.
 */
export function estimateMaintenance(snap: Snapshot, today: string, goal: Goal | null, windowDays = 21): MaintenanceEstimate | null {
  const to = addDays(today, -1);
  const from = addDays(to, -(windowDays - 1));
  const foodsBy = indexFoods(snap.foods);
  const days = snap.dailies.filter((d) => d.localDate >= from && d.localDate <= to);
  const intakes = days.map((d) => dayTotals(d, foodsBy.get(d.id)).kcal).filter((k): k is number => k != null);
  if (intakes.length < 10) return null;

  const avg = movingAverage(weightPoints(snap.dailies, addDays(from, -6), to)).filter((p) => p.date >= from);
  if (avg.length < 2 || diffDays(avg[avg.length - 1].date, avg[0].date) < 10) return null;
  // 7일 평균 체중의 기울기 (최소제곱)
  const xs = avg.map((p) => diffDays(p.date, from));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = avg.reduce((a, p) => a + p.kg, 0) / avg.length;
  let num = 0, den = 0;
  avg.forEach((p, i) => { num += (xs[i] - mx) * (p.kg - my); den += (xs[i] - mx) ** 2; });
  const slope = den ? num / den : 0; // kg/일

  const intakeAvg = intakes.reduce((a, b) => a + b, 0) / intakes.length;
  const cardioAvg = days.length ? days.reduce((a, d) => a + d.cardioKcal, 0) / days.length : 0;
  const tdee = intakeAvg - slope * KCAL_PER_KG;
  const maintenance = tdee - cardioAvg;
  const rate = goal ? goal.dailyDeltaTenths / 10 : null; // kg/일
  return {
    from, to,
    intakeDays: intakes.length,
    intakeAvg: Math.round(intakeAvg),
    cardioAvg: Math.round(cardioAvg),
    weeklyChange: Math.round(slope * 7 * 100) / 100,
    tdee: round50(tdee),
    maintenance: round50(maintenance),
    suggestedBudget: rate == null ? null : Math.max(1200, round50(maintenance + rate * KCAL_PER_KG)),
  };
}

// ── 오늘 추천 부위 · 최근 신기록 ───────────────────────

/** 오늘 아직 안 한 부위 중 오래 쉰 순서 (4일 이상 → 3일). 한 번도 안 한 부위는 맨 뒤 */
export function recommendGroups(snap: Snapshot, today: string, limit = 2, mus = musclesByDaily(snap)): string[] {
  return recommendFromRecovery(todayRecovery(snap.dailies, mus, today), limit);
}

export function recommendFromRecovery(rows: { g: { code: string }; r: Recovery }[], limit = 2): string[] {
  if (rows.some((x) => x.r.kind === 'elapsed' || x.r.kind === 'same-day') === false) return [];
  const ready = rows
    .filter((x) => x.r.kind === 'elapsed' && x.r.days >= 3)
    .sort((a, b) => (b.r.kind === 'elapsed' ? b.r.days : 0) - (a.r.kind === 'elapsed' ? a.r.days : 0));
  const firsts = rows.filter((x) => x.r.kind === 'first');
  const green = ready.filter((x) => x.r.kind === 'elapsed' && x.r.days >= 4);
  return (green.length ? green : ready).concat(green.length >= limit ? [] : firsts).slice(0, limit).map((x) => x.g.code);
}

export interface RecentPR {
  set: TopSet;
  exerciseName: string;
  kinds: PRKind[];
}

/** 최근 며칠 안에 세운 신기록 (새 날짜 순) */
export function recentPRs(snap: Snapshot, today: string, days = 7): RecentPR[] {
  const since = addDays(today, -(days - 1));
  const out: RecentPR[] = [];
  for (const ex of snap.exercises) {
    const sets = snap.topSets.filter((s) => s.exerciseId === ex.id);
    if (!sets.some((s) => s.localDate >= since)) continue;
    const prs = personalRecords(sets);
    for (const s of sets) {
      const kinds = prs.get(s.id);
      if (kinds && s.localDate >= since && s.localDate <= today) {
        out.push({ set: s, exerciseName: [ex.name, ex.equipmentVariant].filter(Boolean).join(' · '), kinds });
      }
    }
  }
  return out.sort((a, b) => (a.set.localDate < b.set.localDate ? 1 : -1));
}
