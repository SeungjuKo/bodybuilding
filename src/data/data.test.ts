import { describe, expect, it } from 'vitest';
import { dailyTargetTenths, dailyTitle } from '../domain/calc';
import { emptySnapshot, type Snapshot } from '../domain/types';
import { migrateV1 } from './localRepo';
import { applyChanges, type Row } from './repo';

const food = (id: string, name: string, kcal = 100) =>
  ({ id, dailyId: 'd1', name, kcal, proteinG: 1, createdAt: '', updatedAt: '', version: 1 }) as unknown as Row;

describe('applyChanges (변경분 동기화)', () => {
  it('바뀐 행은 덮어쓰고 새 행은 추가한다', () => {
    const s: Snapshot = { ...emptySnapshot(), foods: [food('a', '밥') as never, food('b', '김치') as never] };
    const next = applyChanges(s, { rows: { foods: [food('a', '현미밥', 150), food('c', '계란')] }, ids: {} });
    expect(next.foods.map((f) => [f.id, f.name])).toEqual([['a', '현미밥'], ['b', '김치'], ['c', '계란']]);
  });
  it('서버 id 목록에 없는 행은 지운다 (다른 기기에서 삭제)', () => {
    const s: Snapshot = { ...emptySnapshot(), foods: [food('a', '밥') as never, food('b', '김치') as never] };
    const next = applyChanges(s, { rows: { foods: [] }, ids: { foods: ['b'] } });
    expect(next.foods.map((f) => f.id)).toEqual(['b']);
  });
  it('id 목록이 없는 테이블은 삭제 판단을 하지 않는다', () => {
    const s: Snapshot = { ...emptySnapshot(), foods: [food('a', '밥') as never] };
    expect(applyChanges(s, { rows: { foods: [] }, ids: {} }).foods).toHaveLength(1);
  });
  it('프로필은 user_id 기준으로 합친다', () => {
    const p = { userId: 'u1', displayName: 'A', timeZone: 'Asia/Seoul', privacyAcceptedAt: null, reminderWeightHour: null, reminderFoodHour: null };
    const s: Snapshot = { ...emptySnapshot(), profiles: [p] };
    const next = applyChanges(s, { rows: { profiles: [{ ...p, displayName: 'B' } as unknown as Row] }, ids: {} });
    expect(next.profiles).toEqual([{ ...p, displayName: 'B' }]);
  });
  it('원본 스냅샷은 바꾸지 않는다', () => {
    const s: Snapshot = { ...emptySnapshot(), foods: [food('a', '밥') as never] };
    applyChanges(s, { rows: { foods: [food('a', '현미밥')] }, ids: {} });
    expect(s.foods[0].name).toBe('밥');
  });
});

describe('로컬 v1 → v2 이관', () => {
  const v1 = {
    goals: [{ id: 'g1', name: '2027년 체중 70kg', linkStart: '2026-11-26', statsStart: '2026-12-01', endDate: '2027-01-01', targetKg: 70, kcalBudget: 2000, weightBaseDate: '2026-12-01', baseWeightTenths: 730, dailyDeltaTenths: -1, memo: '', version: 1 }],
    weeks: [{ id: 'w1', monday: '2026-11-30' }],
    dailies: [{ id: 'd1', localDate: '2026-12-03', weekId: 'w1', goalId: 'g1', title: '12/3(목)[D-29]', targetTenths: 728, measuredKg: 72.9, cardioKcal: 0, legacyKcal: null, legacyProteinG: null, version: 2 }],
    foods: [], dailyMuscles: [], exercises: [], topSets: [],
  };
  it('저장된 제목·목표 체중·목표 연결을 지우고 계산값과 같게 만든다', () => {
    const s = migrateV1(v1 as never);
    const d = s.dailies[0] as unknown as Record<string, unknown>;
    expect(d.title).toBeUndefined();
    expect(d.targetTenths).toBeUndefined();
    expect(d.goalId).toBeUndefined();
    expect(d.titleOverride).toBeNull();
    expect(dailyTitle(s.goals, s.dailies[0])).toBe('12/3(목)[D-29]');
    expect(dailyTargetTenths(s.goals, s.dailies[0])).toBe(728);
  });
  it('목표에 기본 종류(감량)와 경로 방식(하루 변화량)을 채우고 새 목록은 비워 둔다', () => {
    const s = migrateV1(v1 as never);
    expect(s.goals[0].goalType).toBe('cut');
    expect(s.goals[0].pathMode).toBe('daily_delta');
    expect(s.favorites).toEqual([]);
    expect(s.profiles).toEqual([]);
    expect(s.comments).toEqual([]);
    expect(s.dailies[0].measuredKg).toBe(72.9);
  });
});
