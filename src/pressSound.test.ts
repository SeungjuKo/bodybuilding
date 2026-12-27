import { describe, expect, it } from 'vitest';
import { pressWave } from './pressSound';

const peakOf = (w: Float32Array) => w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const TAKES = [0, 1, 2, 3, 4, 5];

describe('버튼 소리', () => {
  for (const kind of ['down', 'up'] as const) {
    it(`${kind}: 짧고, 터지지 않고, 처음과 끝이 0에 가깝다`, () => {
      for (const take of TAKES) {
        const w = pressWave(kind, take, 48000);
        expect(w.length / 48000).toBeLessThan(0.12);
        expect(peakOf(w)).toBeGreaterThan(0.1);
        expect(peakOf(w)).toBeLessThanOrEqual(0.9001);
        expect(Math.abs(w[0])).toBeLessThan(0.01);
        expect(Math.abs(w[w.length - 1])).toBeLessThan(0.01);
      }
    });
  }
  it('뗄 때가 누를 때보다 작다', () => {
    for (const take of TAKES) expect(peakOf(pressWave('up', take, 48000))).toBeLessThan(peakOf(pressWave('down', take, 48000)));
  });
  it('누를 때마다 결이 조금씩 다르다', () => {
    expect(pressWave('down', 0, 48000)).not.toEqual(pressWave('down', 1, 48000));
  });
});
