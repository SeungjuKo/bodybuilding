import { describe, expect, it } from 'vitest';
import * as C from './calc';
import { dRemaining, mondayOf, seoulToday } from './dates';
import { emptySnapshot, type Food, type Snapshot, type TopSet } from './types';

let seq = 0;
const id = () => `id${++seq}`;
const goal = C.makeDefaultGoal('g1');

function snapWith(dates: string[]): Snapshot {
  const s = emptySnapshot();
  s.goals = [goal];
  const plan = C.planDays(s, dates, id);
  s.weeks = plan.newWeeks;
  s.dailies = plan.newDailies;
  return s;
}
const day = (s: Snapshot, date: string) => s.dailies.find((d) => d.localDate === date)!;
function food(s: Snapshot, date: string, kcal: number, protein = 0): Food {
  const f: Food = { id: id(), dailyId: day(s, date).id, name: '음식', kcal, proteinG: protein, createdAt: `${date}T${seq}`, updatedAt: '', version: 1 };
  s.foods.push(f);
  return f;
}

describe('dates', () => {
  it('서울 기준 오늘', () => {
    expect(seoulToday(new Date('2026-12-03T15:30:00Z'))).toBe('2026-12-04');
    expect(seoulToday(new Date('2026-12-03T14:59:00Z'))).toBe('2026-12-03');
  });
  it('A03 D 라벨', () => {
    expect(dRemaining('2027-01-01', '2026-12-31')).toBe('D-1');
    expect(dRemaining('2027-01-01', '2027-01-01')).toBe('D-Day');
    expect(dRemaining('2027-01-01', '2027-01-02')).toBe('D+1');
  });
});

describe('A01/A02 daily window', () => {
  it('12/4~12/14 한 행씩, 반복 실행에도 중복 없음', () => {
    const s = snapWith(C.windowDates('2026-12-04'));
    expect(s.dailies.map((d) => d.localDate)).toHaveLength(11);
    expect(s.dailies.at(-1)!.localDate).toBe('2026-12-14');
    const again = C.planDays(s, C.windowDates('2026-12-04'), id);
    expect(again.newDailies).toHaveLength(0);
    expect(again.newWeeks).toHaveLength(0);
  });
  it('12/14 상세', () => {
    const s = snapWith(['2026-12-14']);
    const d = day(s, '2026-12-14');
    expect(d.title).toBe('12/14(월)[D-18]');
    expect(C.tenthsToKg(d.targetTenths)).toBe('71.7');
    expect(d.cardioKcal).toBe(0);
    expect(s.weeks.find((w) => w.id === d.weekId)!.monday).toBe('2026-12-14');
    expect(day(snapWith(['2026-12-04']), '2026-12-04').title).toBe('12/4(금)[D-28]');
  });
  it('체중 경로와 목표 연결', () => {
    const s = snapWith(['2026-11-25', '2026-11-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(C.tenthsToKg(day(s, '2026-12-31').targetTenths)).toBe('70.0');
    expect(C.tenthsToKg(day(s, '2027-01-01').targetTenths)).toBe('69.9');
    expect(day(s, '2027-01-01').goalId).toBe('g1');
    expect(day(s, '2027-01-02').goalId).toBeNull();
    expect(day(s, '2027-01-02').title).toBe('1/2(토)[D+1]');
    expect(day(s, '2026-11-30').goalId).toBe('g1');
    expect(day(s, '2026-11-25').goalId).toBeNull();
    expect(mondayOf('2026-12-06')).toBe('2026-11-30');
  });
});

describe('A04 음식 합계', () => {
  it('편집·삭제 후 재계산', () => {
    const s = snapWith(['2026-12-04']);
    const d = day(s, '2026-12-04');
    const f1 = food(s, '2026-12-04', 200, 20);
    const f2 = food(s, '2026-12-04', 350, 15);
    const tot = () => C.dayTotals(d, C.indexFoods(s.foods).get(d.id));
    expect([tot().kcal, tot().protein]).toEqual([550, 35]);
    f1.kcal = 250; f1.proteinG = 22;
    expect([tot().kcal, tot().protein]).toEqual([600, 37]);
    s.foods = s.foods.filter((f) => f !== f2);
    expect([tot().kcal, tot().protein]).toEqual([250, 22]);
  });
  it('빈 날은 기록 없음, 이관 합계는 음식이 없을 때만', () => {
    const s = snapWith(['2026-12-04']);
    const d = day(s, '2026-12-04');
    expect(C.dayTotals(d).source).toBe('none');
    d.legacyKcal = 1500;
    expect(C.dayTotals(d).kcal).toBe(1500);
    food(s, '2026-12-04', 300);
    expect(C.dayTotals(d, C.indexFoods(s.foods).get(d.id)).kcal).toBe(300);
  });
});

describe('A05 적립 마일리지', () => {
  it('+350 → −50 → 과거 수정 −150, 빈 날은 0 기여', () => {
    const s = snapWith(C.rangeDatesForTest('2026-12-01', '2026-12-10'));
    food(s, '2026-12-01', 1800);
    day(s, '2026-12-01').cardioKcal = 150;
    food(s, '2026-12-02', 2400);
    const today = '2026-12-04';
    expect(C.accruedMileage(s, goal, '2026-12-01', today)).toBe(350);
    expect(C.accruedMileage(s, goal, '2026-12-02', today)).toBe(-50);
    food(s, '2026-12-01', 100);
    expect(C.accruedMileage(s, goal, '2026-12-02', today)).toBe(-150);
    // 빈 날(12/3, 12/4)과 미래 계획값은 반영되지 않는다
    food(s, '2026-12-08', 500);
    expect(C.accruedMileage(s, goal, '2026-12-10', today)).toBe(-150);
    // 그 날짜가 되면 반영
    expect(C.accruedMileage(s, goal, '2026-12-10', '2026-12-08')).toBe(-150 + 1500);
  });
});

describe('A06/A12 통계', () => {
  it('주간 평균', () => {
    const s = snapWith(C.rangeDatesForTest('2026-12-07', '2026-12-20'));
    day(s, '2026-12-07').measuredKg = 73.0;
    day(s, '2026-12-08').measuredKg = 72.6;
    food(s, '2026-12-07', 1800, 100);
    const st = C.weekStats(s, '2026-12-07', '2026-12-08');
    expect(st.avgWeight).toBeCloseTo(72.8);
    expect(st.avgKcal).toBe(1800);
    expect(st.avgProtein).toBe(100);
  });
  it('11/30 제외, 12/1·1/1 포함', () => {
    const s = snapWith(['2026-11-30', '2026-12-01', '2027-01-01']);
    for (const d of s.dailies) day(s, d.localDate).measuredKg = 70;
    food(s, '2026-11-30', 1000);
    food(s, '2026-12-01', 1000);
    food(s, '2027-01-01', 1000);
    const st = C.goalStats(s, goal, '2027-01-05');
    expect(st.days.map((d) => d.localDate)).toEqual(['2026-12-01', '2027-01-01']);
    expect(C.accruedMileage(s, goal, '2027-01-01', '2027-01-05')).toBe(2000);
  });
});

describe('A07 부위', () => {
  it('같은 날 광배+등상부 = 등 1회, 회복 색상', () => {
    const s = snapWith(C.rangeDatesForTest('2026-12-07', '2026-12-13'));
    const add = (date: string, code: string) => s.dailyMuscles.push({ id: id(), dailyId: day(s, date).id, muscleCode: code });
    add('2026-12-07', 'lats');
    add('2026-12-07', 'upper_back');
    add('2026-12-08', 'back');
    const st = C.weekStats(s, '2026-12-07', '2026-12-13');
    expect(st.muscleCounts.find((m) => m.code === 'back')!.count).toBe(2);
    const today = '2026-12-12';
    expect(C.recoveryFor(s, 'back', '2026-12-10', today)).toEqual({ kind: 'elapsed', days: 2, level: 'red' });
    expect(C.recoveryFor(s, 'back', '2026-12-11', today)).toEqual({ kind: 'elapsed', days: 3, level: 'yellow' });
    expect(C.recoveryFor(s, 'back', '2026-12-12', today)).toEqual({ kind: 'elapsed', days: 4, level: 'green' });
    expect(C.recoveryFor(s, 'back', '2026-12-08', today)).toEqual({ kind: 'same-day' });
    expect(C.recoveryFor(s, 'chest', '2026-12-12', today)).toEqual({ kind: 'first' });
  });
});

describe('A08 탑세트', () => {
  it('80kg 5회 → 7회', () => {
    const mk = (date: string, kg: number, reps: number, ex = 'e1'): TopSet => ({ id: id(), exerciseId: ex, localDate: date, loadKg: kg, reps, loadNote: null, memo: null, version: 1 });
    const sets = [mk('2026-12-01', 80, 5), mk('2026-12-03', 80, 7), mk('2026-12-03', 70, 10), mk('2026-12-02', 80, 9, 'e2')];
    const mine = sets.filter((s) => s.exerciseId === 'e1');
    expect(C.progressByReps(mine, 80).map((p) => p.reps)).toEqual([5, 7]);
    expect(C.progressByWeight(mine).map((p) => p.loadKg)).toEqual([80, 80]);
  });
});
