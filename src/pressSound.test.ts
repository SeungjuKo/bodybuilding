import { describe, expect, it } from 'vitest';
import { pebbleWave } from './pressSound';

describe('조약돌 소리', () => {
  for (const kind of ['down', 'up'] as const) {
    it(`${kind}: 짧고, 터지지 않고, 처음과 끝이 0에 가깝다`, () => {
      const w = pebbleWave(kind, 48000);
      const peak = w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(w.length / 48000).toBeLessThan(0.12);
      expect(peak).toBeLessThanOrEqual(1.0001);
      expect(Math.abs(w[0])).toBeLessThan(0.01);
      expect(Math.abs(w[w.length - 1])).toBeLessThan(0.01);
    });
  }
  it('뗄 때가 누를 때보다 작다', () => {
    const top = (k: 'down' | 'up') => pebbleWave(k, 48000).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(top('up')).toBeLessThan(top('down') / 2);
  });
});
