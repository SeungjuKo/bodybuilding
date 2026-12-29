import { describe, expect, it } from 'vitest';
import { aminoDayTimeline, aminoPoolAt, foodIntakeAt } from '../domain/aminoPool';
import {
  buildLedger, estimateMaintenance, indexFoods, musclesByDaily, recentRepeatFoods,
  recommendFromRecovery, recoveryFor, todayRecovery, weekStats,
} from '../domain/calc';
import { addDays } from '../domain/dates';
import { STAT_GROUPS } from '../domain/muscles';
import { applyChanges } from './repo';
import { fixtureToday as today, twoYearsOfRecords } from './homePerformance.fixture';
import { aminoIntakesFor, buildDailyView } from './selectors';

describe('730일치 홈 계산', () => {
  it('기존 방식으로 매번 분류하고 순회한 계산과 일치한다', () => {
    const snap = twoYearsOfRecords();
    const day = snap.dailies.find((d) => d.localDate === today)!;
    const foodIndex = new Map(snap.dailies.map((d): [string, typeof snap.foods] => [
      d.id, snap.foods.filter((f) => f.dailyId === d.id).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1),
    ]).filter(([, rows]) => rows.length > 0));
    const muscleIndex = new Map(snap.dailies.map((d): [string, string[]] => [
      d.id, snap.dailyMuscles.filter((m) => m.dailyId === d.id).map((m) => m.muscleCode),
    ]).filter(([, rows]) => rows.length > 0));
    expect(indexFoods(snap.foods)).toEqual(foodIndex);
    expect(musclesByDaily(snap)).toEqual(muscleIndex);

    const prevRecovery = STAT_GROUPS.map((g) => ({ g, r: recoveryFor(snap, g.code, today, today, undefined, muscleIndex) }));
    const recovery = todayRecovery(snap.dailies, musclesByDaily(snap), today);
    expect(recovery).toEqual(prevRecovery);
    expect(recommendFromRecovery(recovery)).toEqual(recommendFromRecovery(prevRecovery));

    const prevIntakes = snap.foods.flatMap((food) => {
      const day = snap.dailies.find((d) => d.id === food.dailyId);
      const at = day && foodIntakeAt(food.eatenAt, food.createdAt, day.localDate);
      return at && food.proteinG > 0 ? [{ at, proteinG: food.proteinG }] : [];
    });
    const intakes = aminoIntakesFor(snap);
    const start = Date.parse(`${today}T00:00:00+09:00`);
    const now = Date.parse(`${today}T13:00:00+09:00`);
    const end = Date.parse(`${addDays(today, 1)}T00:00:00+09:00`);
    expect(intakes).toEqual(prevIntakes);
    expect(aminoPoolAt(intakes, new Date(now))).toEqual(aminoPoolAt(prevIntakes, new Date(now)));
    expect(aminoDayTimeline(intakes, start, end, now)).toEqual(aminoDayTimeline(prevIntakes, start, end, now));
    expect(buildDailyView(snap, day, today, buildLedger(snap, today), foodIndex, muscleIndex))
      .toEqual(buildDailyView(snap, day, today, buildLedger(snap, today)));
  });

  it('목록을 재사용하고 같은 ID를 가진 다른 사용자의 계산을 섞지 않는다', () => {
    const snap = twoYearsOfRecords();
    const shared = { ...snap };
    expect(indexFoods(shared.foods)).toBe(indexFoods(snap.foods));
    expect(musclesByDaily(shared)).toBe(musclesByDaily(snap));
    expect(aminoIntakesFor(shared)).toBe(aminoIntakesFor(snap));
    expect(aminoIntakesFor({ ...snap, dailies: [] })).toEqual([]);

    const other = twoYearsOfRecords();
    other.foods = other.foods.slice(1);
    other.dailyMuscles = other.dailyMuscles.slice(1);
    expect(indexFoods(other.foods)).not.toEqual(indexFoods(snap.foods));
    expect(musclesByDaily(other)).not.toEqual(musclesByDaily(snap));
    expect(aminoIntakesFor(other)).not.toEqual(aminoIntakesFor(snap));
  });

  it('음식 추가·편집·삭제 직후 합계, 적립, 주간 통계와 아미노산이 바뀐다', () => {
    const original = twoYearsOfRecords();
    const day = original.dailies.find((d) => d.localDate === today)!;
    const food = {
      ...original.foods[0], id: '추가 음식', dailyId: day.id, name: '새 음식', kcal: 300, proteinG: 25,
      eatenAt: `${today}T09:00:00+09:00`,
    };
    const added = applyChanges(original, { rows: { foods: [food] }, ids: {} });
    const edited = applyChanges(added, { rows: { foods: [{ ...food, kcal: 500, proteinG: 40 }] }, ids: {} });
    const deleted = applyChanges(edited, { rows: {}, ids: { foods: original.foods.map((f) => f.id) } });
    const now = new Date(`${today}T09:00:00+09:00`);
    const values = [original, added, edited, deleted].map((snap) => {
      const view = buildDailyView(snap, day, today, buildLedger(snap, today));
      const avg = weekStats(snap, today, today).avgKcal;
      const pool = aminoPoolAt(aminoIntakesFor(snap).filter((i) => i.at === food.eatenAt), now).poolG;
      return [view.totals.kcal, view.totals.protein, view.accrued, avg, pool];
    });
    expect(values[1]).toEqual([Number(values[0][0]) + 300, Number(values[0][1]) + 25, Number(values[0][2]) - 300, Number(values[0][3]) + 300, 25]);
    expect(values[2]).toEqual([Number(values[0][0]) + 500, Number(values[0][1]) + 40, Number(values[0][2]) - 500, Number(values[0][3]) + 500, 40]);
    expect(values[3]).toEqual(values[0]);
    expect(recentRepeatFoods(deleted, today)).toEqual(recentRepeatFoods(original, today));
    expect(estimateMaintenance(deleted, today, original.goals[0])).toEqual(estimateMaintenance(original, today, original.goals[0]));
  });
});
