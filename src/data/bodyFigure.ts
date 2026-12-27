// 아미노풀 사람 그림. 화면 취향일 뿐이라 서버로 보내지 않고 이 기기에만 둔다
export type BodyFigure = 'male' | 'female';
const KEY = 'body-figure';

export function readBodyFigure(): BodyFigure {
  try { return localStorage.getItem(KEY) === 'female' ? 'female' : 'male'; } catch { return 'male'; }
}
export function writeBodyFigure(value: BodyFigure): void {
  try { localStorage.setItem(KEY, value); } catch { /* 저장이 막힌 환경 */ }
}
