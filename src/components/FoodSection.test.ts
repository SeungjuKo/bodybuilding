import { describe, expect, it } from 'vitest';
import { defaultFoodTime } from './FoodSection';

describe('defaultFoodTime', () => {
  it('같은 날에는 추가하는 현재 시각(HH:MM)을 반환한다', () => {
    const now = new Date('2026-12-29T15:16:00+09:00');
    expect(defaultFoodTime('2026-12-29', 'Asia/Seoul', now)).toBe('15:16');
  });

  it('자정을 넘겨 앞날 일지에 추가할 때는 다음 날 시각 대신 23:59로 제한한다', () => {
    const afterMidnight = new Date('2026-12-30T00:05:30+09:00');
    expect(defaultFoodTime('2026-12-29', 'Asia/Seoul', afterMidnight)).toBe('23:59');
  });

  it('자정을 넘긴 뒤 당일 일지에서는 새 날짜의 현재 시각을 사용한다', () => {
    const afterMidnight = new Date('2026-12-30T00:05:30+09:00');
    expect(defaultFoodTime('2026-12-30', 'Asia/Seoul', afterMidnight)).toBe('00:05');
  });
});
