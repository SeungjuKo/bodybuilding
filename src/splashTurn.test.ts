import { describe, expect, it } from 'vitest';
import { canContinueDialTurn } from './splashTurn';

describe('첫 화면 전환(splashTurn)', () => {
  it('전환 중 스플래시나 다이얼이 DOM에서 떨어지면 즉시 중단 신호를 준다', () => {
    expect(canContinueDialTurn({ isConnected: true }, { isConnected: true }, { isConnected: true })).toBe(true);
    expect(canContinueDialTurn({ isConnected: true }, { isConnected: false }, { isConnected: true })).toBe(false);
    expect(canContinueDialTurn({ isConnected: true }, { isConnected: true }, { isConnected: false })).toBe(false);
    expect(canContinueDialTurn({ isConnected: false }, { isConnected: true }, { isConnected: true })).toBe(false);
  });
});
