import { describe, expect, it } from 'vitest';
import { aminoPoolAt, intakeTime } from './aminoPool';

const start = Date.parse('2026-12-08T00:00:00Z');
const after = (minutes: number) => new Date(start + minutes * 60_000);
const intake = (minutes: number, proteinG: number) => ({ at: after(minutes).toISOString(), proteinG });

describe('아미노풀', () => {
  it('기록이 없거나 첫 섭취 전이면 시각 정보가 없는 빈 풀이다', () => {
    const empty = { poolG: 0, lastIntakeAt: null, alertAt: null, emptyAt: null };
    expect(aminoPoolAt([], after(0))).toEqual(empty);
    expect(aminoPoolAt([intake(1, 20)], after(0))).toEqual(empty);
  });

  it('6분에 1g씩 연속 감소하며 표시용 반올림을 하지 않는다', () => {
    expect(aminoPoolAt([intake(0, 20)], after(1)).poolG).toBeCloseTo(20 - 1 / 6, 10);
  });

  it('여러 섭취를 시각순으로 적용하고 100g을 초과한 양은 버린다', () => {
    const events = [intake(60, 40), intake(120, 80), intake(0, 85)];
    const original = [...events];
    expect(aminoPoolAt(events, after(90))).toEqual({
      poolG: 95,
      lastIntakeAt: after(60).toISOString(),
      alertAt: after(630).toISOString(),
      emptyAt: after(660).toISOString(),
    });
    expect(events).toEqual(original);
  });

  it('이미 소진된 풀에 다시 채울 때는 0g에서 시작한다', () => {
    expect(aminoPoolAt([intake(0, 1), intake(20, 5)], after(20))).toEqual({
      poolG: 5,
      lastIntakeAt: after(20).toISOString(),
      alertAt: null,
      emptyAt: after(50).toISOString(),
    });
  });

  it('알림과 소진 시각이 과거여도 유지하고 남은 양은 0g에서 멈춘다', () => {
    const events = [intake(0, 10)];
    expect(aminoPoolAt(events, after(30)).poolG).toBe(5);
    expect(aminoPoolAt(events, after(120))).toEqual({
      poolG: 0,
      lastIntakeAt: after(0).toISOString(),
      alertAt: after(30).toISOString(),
      emptyAt: after(60).toISOString(),
    });
  });

  it('5g 미만만 섭취하면 알림 시각이 없고, 단백질 없는 기록은 섭취로 세지 않는다', () => {
    expect(aminoPoolAt([intake(0, 2.5), intake(1, 0)], after(2))).toMatchObject({
      lastIntakeAt: after(0).toISOString(), alertAt: null, emptyAt: after(15).toISOString(),
    });
  });
});

describe('섭취 시각', () => {
  it('로컬 달력의 당일과 전날에는 원래 작성 시각을 사용한다', () => {
    const createdAt = new Date(2026, 0, 1, 0, 5).toISOString();
    expect(intakeTime(createdAt, '2026-01-01')).toBe(createdAt);
    expect(intakeTime(createdAt, '2025-12-31')).toBe(createdAt);
    expect(intakeTime(createdAt, '2025-12-30')).toBeNull();
  });

  it('로컬 자정 직전에도 이틀 전 기록은 제외한다', () => {
    const createdAt = new Date(2026, 2, 10, 23, 59).toISOString();
    expect(intakeTime(createdAt, '2026-03-09')).toBe(createdAt);
    expect(intakeTime(createdAt, '2026-03-08')).toBeNull();
  });
});
