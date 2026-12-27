import { describe, expect, it } from 'vitest';
import { rollMatrix } from './rollingBall';

const front = (t: number) => { const m = rollMatrix(t, 108, 16); return [m[2], m[5], m[8]]; };

describe('구슬 구르기', () => {
  it('어느 각도에서도 회전 행렬이다(찌그러지지 않음)', () => {
    for (const t of [0, 0.4, 2.36, 5, 7.07]) {
      const m = rollMatrix(t, 108, 16);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const dot = m[i * 3] * m[j * 3] + m[i * 3 + 1] * m[j * 3 + 1] + m[i * 3 + 2] * m[j * 3 + 2];
        expect(dot).toBeCloseTo(i === j ? 1 : 0, 10);
      }
    }
  });
  it('미끄러지지 않는다: 회전 속도는 이동 거리 ÷ 반지름이고 앞면은 가는 쪽으로 돈다', () => {
    const h = 1e-5;
    for (const t of [0, 1.3, 4]) {
      const a = rollMatrix(t, 108, 16), b = rollMatrix(t + h, 108, 16);
      // 지금 앞(z)에 있는 표면 점이 다음 순간 어디로 가는지
      const p = [a[6], a[7], a[8]];
      const move = [0, 1, 2].map((i) => (b[i * 3] * p[0] + b[i * 3 + 1] * p[1] + b[i * 3 + 2] * p[2] - (i === 2 ? 1 : 0)) / h);
      expect(move[0]).toBeCloseTo(-Math.sin(t) * (108 / 16), 2);
      expect(move[1]).toBeCloseTo(Math.cos(t) * (108 / 16), 2);
    }
  });
  it('시작 자세는 돌지 않은 상태다', () => { expect(front(0)).toEqual([0, 0, 1]); });
});
