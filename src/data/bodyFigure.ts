import { useSyncExternalStore } from 'react';

// 내 석상과 아미노풀에 보이는 모습. 화면 취향일 뿐이라 서버로 보내지 않고 이 기기에만 둔다
export type BodyFigure = 'male' | 'female';
const KEY = 'body-figure';
const CHANGE_EVENT = 'body-figure-change';

export function readBodyFigure(): BodyFigure {
  try { return localStorage.getItem(KEY) === 'female' ? 'female' : 'male'; } catch { return 'male'; }
}
export const figureTitle = (figure: BodyFigure) => figure === 'female' ? '내 캐릭터' : '내 석상';
export function writeBodyFigure(value: BodyFigure): void {
  try { localStorage.setItem(KEY, value); } catch { /* 저장이 막힌 환경 */ }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
}

export function subscribeBodyFigure(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, listener);
  };
}

export function useBodyFigure(): BodyFigure {
  return useSyncExternalStore(subscribeBodyFigure, readBodyFigure, () => 'male');
}
