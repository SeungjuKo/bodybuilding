import { describe, expect, it } from 'vitest';
import { bedWave, grainWave, knockWave, rollLevel } from './rollSound';

const RATE = 48000;
const peakOf = (w: Float32Array) => w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('구슬 구르는 소리', () => {
  it('멈춰 있으면 조용하고 빠를수록 커지되 끝이 있다', () => {
    expect(rollLevel(0)).toBe(0);
    expect(rollLevel(Number.NaN)).toBe(0);
    expect(rollLevel(60)).toBeGreaterThan(0.05);
    expect(rollLevel(600)).toBeGreaterThan(rollLevel(200));
    expect(rollLevel(99999)).toBe(1);
  });
  it('바닥 울림은 이어 붙인 자리가 튀지 않는다', () => {
    const w = bedWave(RATE);
    let step = 0;
    for (let i = 1; i < w.length; i++) step = Math.max(step, Math.abs(w[i] - w[i - 1]));
    expect(Math.abs(w[0] - w[w.length - 1])).toBeLessThanOrEqual(step);
    expect(peakOf(w)).toBeLessThanOrEqual(0.8001);
  });
  it('짧은 소리들은 0에서 시작해 0으로 끝난다', () => {
    for (const w of [knockWave(RATE), ...Array.from({ length: 10 }, (_, i) => grainWave(i, RATE))]) {
      expect(peakOf(w)).toBeLessThanOrEqual(0.8001);
      expect(Math.abs(w[0])).toBeLessThan(0.02);
      expect(Math.abs(w[w.length - 1])).toBeLessThan(0.01);
    }
  });
});
