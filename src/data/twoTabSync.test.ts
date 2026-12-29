import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBodyFigure, subscribeBodyFigure, writeBodyFigure } from './bodyFigure';
import { LOCAL_STORAGE_KEY } from './localRepo';
import { shouldRefreshLocalOnStorageKey } from './store';
import { pressSoundOn, setPressSound, subscribePressSound } from '../pressSound';

function makeWindowTarget() {
  const listeners = new Map<string, Set<(ev: any) => void>>();
  return {
    addEventListener(type: string, cb: (ev: any) => void) {
      let set = listeners.get(type);
      if (!set) { set = new Set(); listeners.set(type, set); }
      set.add(cb);
    },
    removeEventListener(type: string, cb: (ev: any) => void) {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent(ev: { type: string; key?: string | null }) {
      for (const cb of listeners.get(ev.type) ?? []) cb(ev);
      return true;
    },
  };
}

function installStorageAndWindow() {
  const map = new Map<string, string>();
  const win = makeWindowTarget();
  vi.stubGlobal('Event', class FakeEvent {
    type: string;
    constructor(type: string) { this.type = type; }
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  });
  vi.stubGlobal('window', win);
  return { map, win };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('두 탭 localStorage 동기화', () => {
  it('body-figure 변경 시 storage 이벤트와 같은 탭 이벤트 모두 구독자에게 전달된다', () => {
    const { map, win } = installStorageAndWindow();
    const listener = vi.fn();
    const unsub = subscribeBodyFigure(listener);

    writeBodyFigure('female');
    expect(readBodyFigure()).toBe('female');
    expect(listener).toHaveBeenCalledTimes(1);

    // 다른 탭에서 localStorage를 바꾼 storage 이벤트 시뮬레이션
    map.set('body-figure', 'male');
    win.dispatchEvent({ type: 'storage', key: 'body-figure' });
    expect(readBodyFigure()).toBe('male');
    expect(listener).toHaveBeenCalledTimes(2);

    // 무관한 키는 무시하고, storage 전체 초기화(key === null)는 반영
    win.dispatchEvent({ type: 'storage', key: 'unrelated-key' });
    expect(listener).toHaveBeenCalledTimes(2);
    win.dispatchEvent({ type: 'storage', key: null });
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });

  it('press-sound 변경 시 storage 이벤트를 구독해 즉시 반영한다', () => {
    const { map, win } = installStorageAndWindow();
    const listener = vi.fn();
    const unsub = subscribePressSound(listener);

    setPressSound(false);
    expect(pressSoundOn()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    map.set('press-sound', 'on');
    win.dispatchEvent({ type: 'storage', key: 'press-sound' });
    expect(pressSoundOn()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);

    unsub();
  });

  it('로컬 저장소 키(bodybuilding-log:v2)와 전체 초기화(null)에서만 저장소 새로고침을 트리거한다', () => {
    expect(shouldRefreshLocalOnStorageKey(LOCAL_STORAGE_KEY)).toBe(true);
    expect(shouldRefreshLocalOnStorageKey(null)).toBe(true);
    expect(shouldRefreshLocalOnStorageKey('body-figure')).toBe(false);
    expect(shouldRefreshLocalOnStorageKey('other')).toBe(false);
  });
});
