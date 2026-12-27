export type NumKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back' | 'sign';

const MAX_DIGITS = 5;
const MAX_DECIMALS = 3;

/** 숫자판을 눌렀을 때 칸에 들어갈 글자. fresh면 있던 값을 통째로 고른 상태라 새 숫자가 덮어쓴다. */
export function pressNumKey(value: string, key: NumKey, fresh: boolean): string {
  if (key === 'sign') return value.startsWith('-') ? value.slice(1) : `-${value}`;
  if (key === 'back') return fresh ? '' : value.slice(0, -1);
  const now = fresh ? '' : value.replace(',', '.');
  const minus = now.startsWith('-') ? '-' : '';
  const body = now.slice(minus.length);
  if (key === '.') return body.includes('.') ? now : `${minus}${body || '0'}.`;
  const [whole, decimals] = body.split('.');
  if (decimals != null) return decimals.length >= MAX_DECIMALS ? now : now + key;
  if (whole === '0') return minus + key;
  return whole.length >= MAX_DIGITS ? now : now + key;
}
