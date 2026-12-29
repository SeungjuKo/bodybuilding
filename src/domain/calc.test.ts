import { describe, expect, it } from 'vitest';
import * as C from './calc';
import { dRemaining, hourIn, mondayOf, seoulToday, todayIn } from './dates';
import { emptySnapshot, type Food, type Goal, type Snapshot, type TopSet } from './types';

let seq = 0;
const id = () => `id${++seq}`;
const goal = C.makeDefaultGoal('g1');

function snapWith(dates: string[], goals: Goal[] = [goal]): Snapshot {
  const s = emptySnapshot();
  s.goals = goals;
  const plan = C.planDays(s, dates, id);
  s.weeks = plan.newWeeks;
  s.dailies = plan.newDailies;
  return s;
}
const day = (s: Snapshot, date: string) => s.dailies.find((d) => d.localDate === date)!;
function food(s: Snapshot, date: string, kcal: number, protein = 0, name = '음식'): Food {
  const f: Food = { id: id(), dailyId: day(s, date).id, name, kcal, proteinG: protein, createdAt: `${date}T${String(seq).padStart(6, '0')}`, updatedAt: '', version: 1 };
  s.foods = [...s.foods, f];
  return f;
}
const title = (s: Snapshot, date: string) => C.dailyTitle(s.goals, day(s, date));
const target = (s: Snapshot, date: string) => C.tenthsToKg(C.dailyTargetTenths(s.goals, day(s, date)));

describe('dates', () => {
  it('서울 기준 오늘', () => {
    expect(seoulToday(new Date('2026-12-03T15:30:00Z'))).toBe('2026-12-04');
    expect(seoulToday(new Date('2026-12-03T14:59:00Z'))).toBe('2026-12-03');
  });
  it('시간대별 오늘과 시각', () => {
    const t = new Date('2026-12-04T02:00:00Z');
    expect(todayIn('Asia/Seoul', t)).toBe('2026-12-04');
    expect(todayIn('America/Los_Angeles', t)).toBe('2026-12-03');
    expect(hourIn('Asia/Seoul', t)).toBe(11);
    expect(todayIn('Not/AZone', t)).toBe('2026-12-04'); // 잘못된 시간대는 서울로
  });
  it('A03 D 라벨', () => {
    expect(dRemaining('2027-01-01', '2026-12-31')).toBe('D-1');
    expect(dRemaining('2027-01-01', '2027-01-01')).toBe('D-Day');
    expect(dRemaining('2027-01-01', '2027-01-02')).toBe('D+1');
  });
});

describe('A01/A02 날짜 창과 제목', () => {
  it('12/4~12/14 한 행씩, 반복 실행에도 중복 없음', () => {
    const s = snapWith(C.windowDates('2026-12-04'));
    expect(s.dailies).toHaveLength(11);
    expect(s.dailies.at(-1)!.localDate).toBe('2026-12-14');
    const again = C.planDays(s, C.windowDates('2026-12-04'), id);
    expect(again.newDailies).toHaveLength(0);
    expect(again.newWeeks).toHaveLength(0);
  });
  it('12/14 상세', () => {
    const s = snapWith(['2026-12-14', '2026-12-04']);
    expect(title(s, '2026-12-14')).toBe('12/14(월)[D-18]');
    expect(target(s, '2026-12-14')).toBe('71.7');
    expect(day(s, '2026-12-14').cardioKcal).toBe(0);
    expect(s.weeks.find((w) => w.id === day(s, '2026-12-14').weekId)!.monday).toBe('2026-12-14');
    expect(title(s, '2026-12-04')).toBe('12/4(금)[D-28]');
  });
  it('체중 경로와 목표 연결', () => {
    const s = snapWith(['2026-11-25', '2026-11-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(target(s, '2026-12-31')).toBe('70.0');
    expect(target(s, '2027-01-01')).toBe('69.9');
    expect(C.linkGoalFor(s.goals, '2027-01-01')?.id).toBe('g1');
    expect(C.linkGoalFor(s.goals, '2027-01-02')).toBeNull();
    expect(title(s, '2027-01-02')).toBe('1/2(토)[D+1]');
    expect(C.linkGoalFor(s.goals, '2026-11-30')?.id).toBe('g1');
    expect(C.linkGoalFor(s.goals, '2026-11-25')).toBeNull();
    expect(mondayOf('2026-12-06')).toBe('2026-11-30');
  });
  it('목표를 고치면 제목·목표 체중이 바로 바뀌고, 예외값은 유지', () => {
    const s = snapWith(['2026-12-14']);
    s.goals = [{ ...goal, endDate: '2027-01-31' }];
    expect(title(s, '2026-12-14')).toBe('12/14(월)[D-48]');
    day(s, '2026-12-14').targetOverrideTenths = 720;
    day(s, '2026-12-14').titleOverride = '이관 제목';
    expect(target(s, '2026-12-14')).toBe('72.0');
    expect(title(s, '2026-12-14')).toBe('이관 제목');
  });
  it('마감일 도달형 경로', () => {
    const g: Goal = { ...goal, id: 'g2', pathMode: 'reach_target', weightBaseDate: '2027-02-01', linkStart: '2027-02-01', statsStart: '2027-02-01', endDate: '2027-03-03', baseWeightTenths: 800, targetKg: 77 };
    expect(C.targetTenthsFor(g, '2027-02-01')).toBe(800);
    expect(C.targetTenthsFor(g, '2027-02-16')).toBe(785);
    expect(C.targetTenthsFor(g, '2027-03-03')).toBe(770);
    expect(C.targetTenthsFor(g, '2027-04-01')).toBe(770);
    expect(C.targetTenthsFor(g, '2027-01-01')).toBe(800);
  });
  it('겹치는 목표 감지와 현재 목표', () => {
    const next: Goal = { ...goal, id: 'g3', linkStart: '2027-01-02', statsStart: '2027-01-02', endDate: '2027-03-01' };
    expect(C.overlappingGoal([goal], '2027-01-01', '2027-02-01')?.id).toBe('g1');
    expect(C.overlappingGoal([goal], '2027-01-02', '2027-02-01')).toBeNull();
    expect(C.currentGoalFor([goal, next], '2027-01-05')?.id).toBe('g3');
    expect(C.currentGoalFor([goal, next], '2026-11-01')?.id).toBe('g1');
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
    s.foods = s.foods.map((f) => f === f1 ? { ...f, kcal: 250, proteinG: 22 } : f);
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
    food(s, '2026-12-08', 500);
    expect(C.accruedMileage(s, goal, '2026-12-10', today)).toBe(-150);
    expect(C.accruedMileage(s, goal, '2026-12-10', '2026-12-08')).toBe(-150 + 1500);
    // ledger 결과도 같다
    const ledger = C.buildLedger(s, today);
    expect(C.accruedFromLedger(ledger, 'g1', '2026-12-02', today)).toBe(-150);
    expect(C.accruedFromLedger(ledger, 'g1', '2026-12-10', today)).toBe(-150);
    expect(C.accruedFromLedger(ledger, 'g1', '2026-11-30', today)).toBe(0);
  });
  it('목표 유형별 마일리지', () => {
    expect(C.mileageValue('cut', 2000, 1800, 100)).toBe(300);
    expect(C.mileageValue('bulk', 3000, 3300, 100)).toBe(200);
    expect(C.mileageValue('maintain', 2500, 2700, 0)).toBe(-200);
    expect(C.mileageValue('maintain', 2500, 2300, 0)).toBe(-200);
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
    for (const d of s.dailies) d.measuredKg = 70;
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
  const mk = (date: string, kg: number, reps: number, ex = 'e1'): TopSet => ({ id: id(), exerciseId: ex, localDate: date, loadKg: kg, reps, loadNote: null, memo: null, version: 1 });
  it('80kg 5회 → 7회', () => {
    const sets = [mk('2026-12-01', 80, 5), mk('2026-12-03', 80, 7), mk('2026-12-03', 70, 10), mk('2026-12-02', 80, 9, 'e2')];
    const mine = sets.filter((s) => s.exerciseId === 'e1');
    expect(C.progressByReps(mine, 80).map((p) => p.reps)).toEqual([5, 7]);
    expect(C.progressByWeight(mine).map((p) => p.loadKg)).toEqual([80, 80]);
  });
  it('추정 1RM과 개인 최고기록', () => {
    expect(C.estimate1RM(100, 1)).toBe(100);
    expect(C.estimate1RM(90, 3)).toBeCloseTo(99);
    const a = mk('2026-12-01', 80, 5), b = mk('2026-12-03', 80, 7), c = mk('2026-12-05', 85, 3), d = mk('2026-12-07', 75, 5);
    const pr = C.personalRecords([a, b, c, d]);
    expect(pr.get(a.id)).toBeUndefined(); // 첫 기록
    expect(pr.get(b.id)).toEqual(['e1rm', 'reps']);
    expect(pr.get(c.id)).toEqual(['weight']); // 85×3 의 1RM(93.5)은 80×7(98.7)보다 낮다
    expect(pr.get(d.id)).toBeUndefined();
    expect(C.progressByE1RM([a, b]).map((p) => Math.round(p.e1rm))).toEqual([93, 99]);
  });
});

describe('음식 빠른 입력', () => {
  it('자동완성·자주 먹는 음식·즐겨찾기', () => {
    const s = snapWith(['2026-12-01', '2026-12-02', '2026-12-03']);
    food(s, '2026-12-01', 165, 31, '닭가슴살');
    food(s, '2026-12-02', 170, 32, '닭가슴살 ');
    food(s, '2026-12-02', 300, 6, '현미밥');
    food(s, '2026-12-03', 90, 1, '바나나');
    const lib = C.foodLibrary(s.foods, [{ id: 'fav1', name: '바나나', kcal: 95, proteinG: 1.2, createdAt: '' }]);
    const chicken = C.searchFoods(lib, '닭')[0];
    expect(chicken).toMatchObject({ name: '닭가슴살 ', kcal: 170, count: 2 });
    expect(C.searchFoods(lib, '밥').map((e) => e.name)).toEqual(['현미밥']);
    expect(C.quickFoods(lib).map((e) => e.name)).toEqual(['바나나', '닭가슴살 ']);
    expect(C.quickFoods(lib)[0].kcal).toBe(95); // 즐겨찾기 수치 우선
    expect(C.previousFoodDay(s, '2026-12-03')!.daily.localDate).toBe('2026-12-02');
    expect(C.previousFoodDay(s, '2026-12-01')).toBeNull();
  });

  it('최근 반복해서 먹은 음식: 2주 안에 이틀 이상, 먹은 날 많은 순', () => {
    const s = snapWith(['2026-11-01', '2026-11-02', '2026-12-01', '2026-12-02', '2026-12-03']);
    food(s, '2026-11-01', 500, 20, '피자'); // 2주 밖
    food(s, '2026-11-02', 500, 20, '피자');
    food(s, '2026-12-01', 165, 31, '닭가슴살');
    food(s, '2026-12-01', 165, 31, '닭가슴살'); // 같은 날 두 번은 하루로
    food(s, '2026-12-02', 120, 24, '프로틴');
    food(s, '2026-12-03', 120, 24, '프로틴');
    food(s, '2026-12-03', 170, 32, '닭가슴살 ');
    food(s, '2026-12-03', 120, 24, '프로틴');
    food(s, '2026-12-02', 300, 6, '현미밥'); // 하루만
    const r = C.recentRepeatFoods(s, '2026-12-03');
    expect(r.map((e) => [e.name, e.days])).toEqual([['프로틴', 2], ['닭가슴살 ', 2]]);
    expect(r[1].kcal).toBe(170); // 가장 최근 수치
    expect(C.recentRepeatFoods(s, '2026-11-02').map((e) => e.name)).toEqual(['피자']);
  });
});

describe('체중 추세', () => {
  it('7일 평균과 목표 경로', () => {
    const s = snapWith(C.rangeDatesForTest('2026-12-01', '2026-12-10'));
    day(s, '2026-12-01').measuredKg = 73;
    day(s, '2026-12-05').measuredKg = 72;
    day(s, '2026-12-09').measuredKg = 71;
    const pts = C.weightPoints(s.dailies, '2026-12-01', '2026-12-10');
    expect(C.movingAverage(pts).map((p) => p.kg)).toEqual([73, 72.5, 71.5]);
    const path = C.targetPath(s.goals, '2026-12-01', '2026-12-03');
    expect(path.map((p) => p.kg)).toEqual([73, 72.9, 72.8]);
    // 목표 기간 밖(연결 시작 11/26 이전, 마감 1/1 이후)은 경로 없음
    expect(C.targetPath(s.goals, '2026-11-20', '2026-11-25')).toEqual([]);
    expect(C.targetPath(s.goals, '2027-01-02', '2027-01-05')).toEqual([]);
  });
});

describe('유지 칼로리 추정', () => {
  const dates = Array.from({ length: 30 }, (_, i) => C.rangeDatesForTest('2026-11-06', '2026-12-05')[i]);
  it('하루 0.05kg씩 빠지며 2,000kcal 먹으면 소모는 약 2,385kcal', () => {
    const s = snapWith(dates);
    dates.forEach((d, i) => {
      day(s, d).measuredKg = Math.round((75 - i * 0.05) * 10) / 10;
      day(s, d).cardioKcal = 100;
      food(s, d, 2000);
    });
    const e = C.estimateMaintenance(s, '2026-12-05', null)!;
    expect(e.intakeDays).toBe(21);
    expect(e.weeklyChange).toBeCloseTo(-0.35, 1);
    expect(e.tdee).toBeGreaterThanOrEqual(2350);
    expect(e.tdee).toBeLessThanOrEqual(2450);
    expect(e.maintenance).toBe(e.tdee - 100);
    expect(e.suggestedBudget).toBeNull();
  });
  it('목표 속도에 맞춘 목표 칼로리 제안', () => {
    const s = snapWith(dates);
    dates.forEach((d) => { day(s, d).measuredKg = 75; food(s, d, 2500); });
    const g = { ...goal, dailyDeltaTenths: -1 } as Goal; // 하루 0.1kg 감량 → −770kcal
    const e = C.estimateMaintenance(s, '2026-12-05', g)!;
    expect(e.maintenance).toBe(2500);
    expect(e.suggestedBudget).toBe(1750);
  });
  it('음식 기록이 10일 미만이면 추정하지 않는다', () => {
    const s = snapWith(dates);
    dates.forEach((d, i) => { day(s, d).measuredKg = 75; if (i % 3 === 0) food(s, d, 2000); });
    expect(C.estimateMaintenance(s, '2026-12-05', null)).toBeNull();
  });
});

describe('추천 부위 · 최근 신기록', () => {
  it('오래 쉰 부위부터, 오늘 한 부위는 제외', () => {
    const s = snapWith(['2026-11-28', '2026-11-30', '2026-12-02', '2026-12-05']);
    const add = (date: string, code: string) => s.dailyMuscles.push({ id: id(), dailyId: day(s, date).id, muscleCode: code });
    add('2026-11-28', 'chest'); add('2026-11-30', 'lats'); add('2026-12-02', 'legs'); add('2026-12-05', 'biceps');
    expect(C.recommendGroups(s, '2026-12-05')).toEqual(['chest', 'back']);
    expect(C.recommendGroups(snapWith(['2026-12-05']), '2026-12-05')).toEqual([]);
  });
  it('최근 7일 신기록만', () => {
    const s = snapWith(['2026-12-05']);
    s.exercises.push({ id: 'b', name: '벤치프레스', muscleGroup: 'chest', subpart: null, equipmentVariant: null, loadBasis: 'total', archived: false });
    const mk = (date: string, kg: number, reps: number): TopSet => ({ id: id(), exerciseId: 'b', localDate: date, loadKg: kg, reps, loadNote: null, memo: null, version: 1 });
    const old = mk('2026-11-01', 80, 5), oldPr = mk('2026-11-10', 85, 5), fresh = mk('2026-12-03', 90, 5);
    s.topSets.push(old, oldPr, fresh);
    const r = C.recentPRs(s, '2026-12-05');
    expect(r.map((x) => x.set.id)).toEqual([fresh.id]);
    expect(r[0].exerciseName).toBe('벤치프레스');
  });
});
