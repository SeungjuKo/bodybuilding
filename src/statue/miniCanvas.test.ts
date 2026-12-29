import { describe, expect, it } from 'vitest';
import { fillColor, shadeAmber, surfaceY } from './miniCanvas';

const sum = (c: readonly number[]) => c[0] + c[1] + c[2];

describe('아미노풀 작은 석상의 색', () => {
  it('수면은 0이면 발바닥, 1이면 머리 끝이고 범위를 넘지 않는다', () => {
    expect(surfaceY(0, 20, 420)).toBe(420);
    expect(surfaceY(0.5, 20, 420)).toBe(220);
    expect(surfaceY(1, 20, 420)).toBe(20);
    expect(surfaceY(1.4, 20, 420)).toBe(20);
  });

  it('돌이 밝을수록 물든 색도 밝아 근육의 명암이 남는다', () => {
    for (const h of [0, 0.5, 1]) {
      const tones = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => sum(shadeAmber(fillColor(h, false), t, false)));
      for (let i = 1; i < tones.length; i++) expect(tones[i]).toBeGreaterThan(tones[i - 1]);
      expect(tones[5] - tones[0]).toBeGreaterThan(250);
    }
  });

  it('옷은 같은 자리의 몸보다 짙고, 모자랄 때는 높이와 상관없이 붉다', () => {
    const base = fillColor(0.5, false);
    expect(sum(shadeAmber(base, 0.6, true))).toBeLessThan(sum(shadeAmber(base, 0.6, false)));
    expect(fillColor(0, true)).toEqual(fillColor(1, true));
  });
});
