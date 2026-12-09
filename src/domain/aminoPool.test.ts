import { describe, expect, it } from 'vitest';
import { aminoDayTimeline, aminoPoolAt, foodIntakeAt, intakeTime } from './aminoPool';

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

describe('음식의 먹은 시각', () => {
  const createdAt = new Date(2026, 11, 8, 12, 30).toISOString();

  it('뒤늦게 입력한 기록도 명시한 섭취 시각을 유지한다', () => {
    expect(foodIntakeAt(after(0).toISOString(), createdAt, '2026-12-01')).toBe(after(0).toISOString());
  });

  it('먹은 시각이 없으면 기존 소급 기록 규칙을 따른다', () => {
    expect(foodIntakeAt(undefined, createdAt, '2026-12-08')).toBe(createdAt);
    expect(foodIntakeAt(null, createdAt, '2026-12-01')).toBeNull();
  });
});

describe('하루 활성 구간', () => {
  const end = after(1440).getTime();
  const segment = (state: 'mtor' | 'ampk', from: number, to: number) =>
    ({ state, startMs: after(from).getTime(), endMs: after(to).getTime() });

  it('자정과 소진 순간에 들어온 섭취는 이어지고 다음 날 섭취는 제외한다', () => {
    expect(aminoDayTimeline([intake(6, 1), intake(1440, 50), intake(0, 1)], start, end, end)).toEqual({
      mtorMin: 12, ampkMin: 1428, segments: [segment('mtor', 0, 12), segment('ampk', 12, 1440)],
    });
  });

  it('전날 남은 양만 이월하고 소진 뒤 다시 먹으면 새 구간을 연다', () => {
    expect(aminoDayTimeline([intake(-30, 10), intake(40, 0.25)], start, end, end)).toEqual({
      mtorMin: 31.5, ampkMin: 1408.5,
      segments: [segment('mtor', 0, 30), segment('ampk', 30, 40), segment('mtor', 40, 41.5), segment('ampk', 41.5, 1440)],
    });
  });

  it('전날부터 현재까지 매 섭취에 100g 상한을 적용한다', () => {
    const events = [intake(-30, 100), intake(-60, 100), intake(60, 100), intake(60, 100)];
    expect(aminoDayTimeline(events, start, end, end)).toEqual({
      mtorMin: 660, ampkMin: 780, segments: [segment('mtor', 0, 660), segment('ampk', 660, 1440)],
    });
  });

  it('오늘은 현재까지만 계산하고 미래 날짜는 빈 구간으로 둔다', () => {
    const events = [intake(20, 5), intake(40, 10)];
    expect(aminoDayTimeline(events, start, end, after(35).getTime())).toEqual({
      mtorMin: 15, ampkMin: 20, segments: [segment('ampk', 0, 20), segment('mtor', 20, 35)],
    });
    expect(aminoDayTimeline(events, start, end, after(-5).getTime())).toEqual({
      mtorMin: 0, ampkMin: 0, segments: [],
    });
  });
});
