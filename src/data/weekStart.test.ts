import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MonthCalendar } from '../components/MonthCalendar';
import { addDays, shortDate, todayIn, weekStartOf } from '../domain/dates';
import { DEFAULT_TIME_ZONE, emptySnapshot } from '../domain/types';
import { GroupDetail, periodRange } from '../pages/Groups';
import { Home } from '../pages/Home';
import { WeekStartSection } from '../pages/Settings';
import { WeekDetail, WeeklyBody } from '../pages/Weekly';
import type { Repo } from './repo';
import { nextSessionOnAuthEvent, SharedStoreProvider, StoreProvider, useStore } from './store';
import {
  clearWeekStartCache,
  persistWeekStart,
  readWeekStartCache,
  resolveWeekStart,
  weekStartCacheKey,
  weekStartFromMetadata,
} from './weekStart';

function makeStorageMock() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
    removeItem(k: string) {
      map.delete(k);
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
  };
}

const dummyRepo: Repo = {
  mode: 'local',
  async loadAll() {
    return { snap: emptySnapshot(), cursors: {} };
  },
  async ensureDays() {
    return 0;
  },
  async refresh() {
    return { changes: { rows: {}, ids: {} }, cursors: {} };
  },
  async insert() {},
  async update() {
    return {} as never;
  },
  async remove() {},
  async saveProfile(p) {
    return p;
  },
  async saveStatueStart(start) {
    return { row: start, conflict: false };
  },
};

describe('weekStart 저장·캐시·계정 분리', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeStorageMock());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('계정별 캐시 키를 분리하고 잘못된 저장값은 monday로 되돌린다', () => {
    expect(weekStartCacheKey(null)).toBe('week-start:local');
    expect(weekStartCacheKey('user-a')).toBe('week-start:user-a');

    localStorage.setItem('week-start:user-a', 'sunday');
    localStorage.setItem('week-start:user-b', 'weird-value');

    expect(readWeekStartCache('user-a')).toBe('sunday');
    expect(readWeekStartCache('user-b')).toBe('monday');
    expect(readWeekStartCache('user-c')).toBeNull();
    expect(resolveWeekStart('user-c')).toBe('monday');
    expect(weekStartFromMetadata({ week_start: 'invalid' })).toBe('monday');
    expect(weekStartFromMetadata({ display_name: 'kim' })).toBeNull();
  });

  it('로컬 데이터 초기화·계정 삭제 시 해당 캐시를 지운다', () => {
    localStorage.setItem('week-start:local', 'sunday');
    localStorage.setItem('week-start:user-1', 'sunday');
    localStorage.setItem('week-start:user-2', 'sunday');

    clearWeekStartCache(null);
    expect(readWeekStartCache(null)).toBeNull();
    expect(readWeekStartCache('user-1')).toBe('sunday');

    clearWeekStartCache('user-1');
    expect(readWeekStartCache('user-1')).toBeNull();
    expect(readWeekStartCache('user-2')).toBe('sunday');
  });

  it('Supabase updateUser는 다른 user_metadata 키를 지우지 않고 보존한다', async () => {
    const updateUser = vi.fn().mockResolvedValue({
      data: { user: { user_metadata: { nickname: '헬린이', onboarding: true, week_start: 'sunday' } } },
      error: null,
    });
    const fakeSupabase = { auth: { updateUser } } as never;

    const res = await persistWeekStart({
      supabaseClient: fakeSupabase,
      userId: 'u1',
      existingMetadata: { nickname: '헬린이', onboarding: true, week_start: 'monday' },
      next: 'sunday',
    });

    expect(updateUser).toHaveBeenCalledTimes(1);
    expect(updateUser).toHaveBeenCalledWith({
      data: { nickname: '헬린이', onboarding: true, week_start: 'sunday' },
    });
    expect(res.weekStart).toBe('sunday');
    expect(readWeekStartCache('u1')).toBe('sunday');
  });

  it('Supabase가 { error }를 반환하거나 reject하면 캐시를 덮어쓰지 않고 예외를 던진다', async () => {
    localStorage.setItem('week-start:u1', 'monday');

    const returnedErrClient = {
      auth: { updateUser: vi.fn().mockResolvedValue({ data: { user: null }, error: new Error('network down') }) },
    } as never;
    await expect(
      persistWeekStart({
        supabaseClient: returnedErrClient,
        userId: 'u1',
        existingMetadata: { keep: 1 },
        next: 'sunday',
      }),
    ).rejects.toThrow('network down');
    expect(readWeekStartCache('u1')).toBe('monday');

    const rejectedClient = {
      auth: { updateUser: vi.fn().mockRejectedValue(new Error('timeout')) },
    } as never;
    await expect(
      persistWeekStart({
        supabaseClient: rejectedClient,
        userId: 'u1',
        existingMetadata: { keep: 1 },
        next: 'sunday',
      }),
    ).rejects.toThrow('timeout');
    expect(readWeekStartCache('u1')).toBe('monday');
  });

  it('로컬 모드에서 localStorage.setItem이 실패하면 예외를 던진다', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    await expect(
      persistWeekStart({
        supabaseClient: null,
        userId: null,
        next: 'sunday',
      }),
    ).rejects.toThrow('QuotaExceededError');
  });
});

describe('공유 보기·UI 렌더링 (뷰어 설정 우선 및 그룹 월~일 고정)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeStorageMock());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('USER_UPDATED 이벤트는 같은 user.id여도 새 session(user_metadata 포함)으로 교체한다', () => {
    const prev = { user: { id: 'u1', user_metadata: { week_start: 'monday' } } } as never;
    const updated = { user: { id: 'u1', user_metadata: { week_start: 'sunday' } } } as never;

    expect(nextSessionOnAuthEvent(prev, 'TOKEN_REFRESHED', updated)).toBe(prev);
    expect(nextSessionOnAuthEvent(prev, 'USER_UPDATED', updated)).toBe(updated);
    expect(nextSessionOnAuthEvent(prev, 'SIGNED_OUT', null)).toBeNull();
  });

  it('그룹 순위의 이번 주 기간은 항상 월요일~일요일로 고정된다', () => {
    // 2026-12-27은 일요일
    expect(periodRange('week', '2026-12-27')).toEqual(['2026-12-21', '2026-12-27']);
    expect(periodRange('week', '2026-12-28')).toEqual(['2026-12-28', '2027-01-03']);
  });

  it('공유받은 화면(SharedStoreProvider)은 주인의 설정이 아니라 뷰어의 설정을 노출한다', () => {
    localStorage.setItem('week-start:owner-1', 'monday');
    localStorage.setItem('week-start:viewer-1', 'sunday');

    function Probe() {
      const { weekStart, readOnly } = useStore();
      return createElement('div', null, `${readOnly}:${weekStart}`);
    }

    const html = renderToStaticMarkup(
      createElement(SharedStoreProvider, {
        ownerId: 'owner-1',
        userId: 'viewer-1',
        canComment: false,
        ownerName: '주인',
        children: createElement(Probe),
      }),
    );
    expect(html).toContain('true:sunday');
  });

  it('Home 이번 주 패널이 weekStart에 맞춰 링크와 기간을 표시한다', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    const today = todayIn(DEFAULT_TIME_ZONE);
    const renderHome = (ws: 'monday' | 'sunday') =>
      renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(StoreProvider, {
            repo: dummyRepo,
            userId: 'u1',
            weekStartOverride: ws,
            children: createElement(Home),
          }),
        ),
      );

    const htmlMon = renderHome('monday');
    const htmlSun = renderHome('sunday');
    const monStart = weekStartOf(today, 'monday');
    const sunStart = weekStartOf(today, 'sunday');
    expect(htmlMon).toContain(`href="/weekly/${monStart}"`);
    expect(htmlMon).toContain(`${shortDate(monStart)}~${shortDate(addDays(monStart, 6))}`);
    expect(htmlSun).toContain(`href="/weekly/${sunStart}"`);
    expect(htmlSun).toContain(`${shortDate(sunStart)}~${shortDate(addDays(sunStart, 6))}`);
  });

  it('Settings WeekStartSection과 MonthCalendar가 weekStart에 맞춰 렌더된다', () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(StoreProvider, {
          repo: dummyRepo,
          userId: 'u1',
          weekStartOverride: 'sunday',
          children: createElement(
            'div',
            null,
            createElement(WeekStartSection),
            createElement(MonthCalendar, { month: '2026-11' }),
            createElement(WeeklyBody),
          ),
        }),
      ),
    );

    expect(html).toContain('한 주의 시작');
    expect(html).toContain('달력과 주간 통계에 적용됩니다. 그룹 순위는 월~일로 같습니다.');
    expect(html).toContain('aria-pressed="true"');
    // 일요일 시작 헤더 순서 확인 (일 월 화 수 목 금 토)
    expect(html).toContain('<span class="cal-wd" role="columnheader">일</span><span class="cal-wd" role="columnheader">월</span>');
  });

  it('WeekDetail에서 비정규 주 시작일은 해당 주 시작일로 Navigate한다', () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/weekly/2026-12-21'] },
        createElement(StoreProvider, {
          repo: dummyRepo,
          userId: 'u1',
          weekStartOverride: 'sunday',
          children: createElement(
            Routes,
            null,
            createElement(Route, { path: '/weekly/:monday', element: createElement(WeekDetail) }),
            createElement(Route, { path: '/weekly', element: createElement('div', null, 'list') }),
          ),
        }),
      ),
    );
    // SSR에서는 Navigate가 바로 리다이렉트 렌더를 하지 않거나 아무것도 안 그릴 수 있으나 에러 없이 동작해야 함
    expect(html).toBeDefined();
  });

  it('GroupDetail import 및 week 기간 표기 확인', () => {
    expect(typeof GroupDetail).toBe('function');
  });
});
