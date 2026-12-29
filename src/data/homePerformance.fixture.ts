import { makeDefaultGoal, planDays, windowDates } from '../domain/calc';
import { addDays, rangeDates } from '../domain/dates';
import { emptySnapshot } from '../domain/types';

export const fixtureToday = '2026-12-29';

export function twoYearsOfRecords() {
  const snap = emptySnapshot();
  const first = addDays(fixtureToday, -729);
  snap.goals = [{
    ...makeDefaultGoal('목표'), name: '연습 목표',
    linkStart: first, statsStart: first, weightBaseDate: first, endDate: fixtureToday,
  }];
  let id = 0;
  const plan = planDays(snap, [...rangeDates(first, addDays(fixtureToday, -1)), ...windowDates(fixtureToday)], () => String(++id));
  snap.weeks = plan.newWeeks;
  snap.dailies = plan.newDailies.map((day, i) => ({
    ...day,
    measuredKg: i < 730 && i % 7 !== 0 ? 76 - (i % 43) / 10 : null,
    cardioKcal: i < 730 ? i % 70 : 0,
    legacyKcal: i === 725 ? 1750 : null,
    legacyProteinG: i === 725 ? 87 : null,
  })).reverse(); // 날짜순이 아닌 기록도 포함한다.
  const codes = ['upper_chest', 'lats', 'quads', 'side_delt', 'biceps', 'triceps', 'abs_core', 'rest'];
  for (const [i, day] of snap.dailies.entries()) {
    const { id: dailyId, localDate } = day;
    snap.dailyMuscles.push({ id: String(++id), dailyId, muscleCode: codes[i % codes.length] });
    if (localDate > fixtureToday || day.legacyKcal != null) continue;
    for (let meal = 3; meal >= 0; meal--) {
      const time = `${localDate}T${['07', '11', '15', '19'][meal]}:00:00+09:00`;
      snap.foods.push({
        id: String(++id), dailyId, name: `연습 음식 ${meal + 1}`,
        kcal: 450 + i % 40, proteinG: 20 + meal, eatenAt: meal === 0 ? null : time,
        createdAt: time, updatedAt: time, version: 1,
      });
    }
  }
  return snap;
}
