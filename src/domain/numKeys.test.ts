import { describe, expect, it } from 'vitest';
import { pressNumKey, type NumKey } from './numKeys';

/** 처음에는 있던 값을 통째로 고른 상태에서 차례로 누른다 */
const type = (start: string, ...keys: NumKey[]) =>
  keys.reduce((s, k, i) => pressNumKey(s, k, i === 0), start);

describe('숫자판', () => {
  it('처음 누른 숫자가 있던 값을 덮어쓴다', () => {
    expect(type('79.1', '7', '8', '.', '6')).toBe('78.6');
  });
  it('처음에 지우면 비고, 그 뒤에는 한 글자씩 지운다', () => {
    expect(type('79.1', 'back')).toBe('');
    expect(type('', '7', '8', 'back')).toBe('7');
    expect(pressNumKey('', 'back', false)).toBe('');
  });
  it('점은 하나만, 앞이 비면 0을 붙인다', () => {
    expect(type('', '.', '5')).toBe('0.5');
    expect(type('', '7', '.', '.', '5')).toBe('7.5');
  });
  it('쓸데없는 앞 0을 만들지 않는다', () => {
    expect(type('', '0', '0', '8')).toBe('8');
  });
  it('부호를 바꿔도 숫자는 남는다', () => {
    expect(pressNumKey('0.1', 'sign', true)).toBe('-0.1');
    expect(pressNumKey('-0.1', 'sign', false)).toBe('0.1');
    expect(type('0.1', 'sign', 'back', '2')).toBe('-0.2');
  });
  it('끝없이 길어지지 않는다', () => {
    expect(type('', '1', '2', '3', '4', '5', '6')).toBe('12345');
    expect(type('', '1', '.', '2', '3', '4', '5')).toBe('1.234');
  });
});
