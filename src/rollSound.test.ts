import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { singWave, grainWave, knockWave, rollLevel } from './rollSound';

const RATE = 48000;
const peakOf = (w: Float32Array) => w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const sha256 = (w: Float32Array) =>
  createHash('sha256').update(Buffer.from(w.buffer, w.byteOffset, w.byteLength)).digest('hex');

const EXPECTED_SING_SHA256 = '398b0dec5413be27e2ddf348193ea7f9ebbf79c15e29a77ca5fe902f5342c12d';
const EXPECTED_GRAIN_SHA256 = [
  '2f2baec540b283575c1354008dd5eb5e27e78491fb63dabf0a46fd3d8461e874',
  'd18eb493819622c50502cfb5116eb3656b67786478940d925e695e90519d1de5',
  'b0a73d2c15537a6c563ef4620800637d978028d7134b4279b48f971f3a646c4d',
  '7f2d61e16b4711091815f2261d06a3fa52011ed6bb51ab12dc1f4c7bc0bec976',
  '85652a8abcde0246de51d71278234f4334b3f2fa664f111bba9f0ca6a857b12d',
  'e58c577fa03737e6b5d5cd0281a0b29a5b7109f7a6ae1e7ae1768de1f9238e31',
  '1f3611ea804078cad31cacb72e412cd9122300c5fa3d42088bc6741968a09334',
  '5313c4e7e0adbd81fd936538e57a519599d0be3bf11ebf22bcdeeae8d1c35d8a',
  'adefacf7a9b5b175252d4d33b5cdd01f9544ffd10c069fd60472b1c5fb969429',
  '35b97492f66c741508d8056d84781f8340df99bac70a6e840789fd23b4a2c604',
];
const EXPECTED_KNOCK_SHA256 = '67c653414959444880e42380b357c6159bcf01d9037d0ad3facfcb82a7744ef5';

describe('구슬 구르는 소리', () => {
  it('멈춰 있으면 조용하고 빠를수록 커지되 끝이 있다', () => {
    expect(rollLevel(0)).toBe(0);
    expect(rollLevel(Number.NaN)).toBe(0);
    expect(rollLevel(60)).toBeGreaterThan(0.05);
    expect(rollLevel(600)).toBeGreaterThan(rollLevel(200));
    expect(rollLevel(99999)).toBe(1);
  });
  it('지속음은 이어 붙인 자리가 튀지 않는다', () => {
    const w = singWave(RATE);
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
  it('고치기 전후 singWave·grainWave·knockWave 파형이 한 값도 달라지지 않는다', () => {
    expect(sha256(singWave(RATE))).toBe(EXPECTED_SING_SHA256);
    expect(Array.from({ length: 10 }, (_, i) => sha256(grainWave(i, RATE)))).toEqual(EXPECTED_GRAIN_SHA256);
    expect(sha256(knockWave(RATE))).toBe(EXPECTED_KNOCK_SHA256);
  });
});
