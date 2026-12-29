import { describe, expect, it } from 'vitest';
import { defaultFoodTime } from './FoodSection';

// 앱은 먹은 시각을 기기 시간대로 읽고 저장하므로, 시험도 돌리는 기기의 시간대를 쓴다
const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe('defaultFoodTime', () => {
  it('같은 날에는 추가하는 현재 시각(HH:MM)을 반환한다', () => {
    const now = new Date(2026, 11, 29, 15, 16);
    expect(defaultFoodTime('2026-12-29', deviceZone, now)).toBe('15:16');
  });

  it('자정을 넘겨 앞날 일지에 추가할 때는 다음 날 시각 대신 23:59로 제한한다', () => {
    const afterMidnight = new Date(2026, 11, 30, 0, 5, 30);
    expect(defaultFoodTime('2026-12-29', deviceZone, afterMidnight)).toBe('23:59');
  });

  it('자정을 넘긴 뒤 당일 일지에서는 새 날짜의 현재 시각을 사용한다', () => {
    const afterMidnight = new Date(2026, 11, 30, 0, 5, 30);
    expect(defaultFoodTime('2026-12-30', deviceZone, afterMidnight)).toBe('00:05');
  });
});
