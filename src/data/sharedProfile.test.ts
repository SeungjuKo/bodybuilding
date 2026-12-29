import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rpcErrorKo } from './authErrors';
import { cloud } from './cloud';
import { applyChanges } from './repo';
import { db, isUnavailableRpcError, makeSupabaseRepo } from './supabaseRepo';

vi.mock('./supabaseRepo', async (original) => ({
  ...await original<typeof import('./supabaseRepo')>(),
  db: vi.fn(),
}));

const ownerId = '10000000-0000-4000-8000-000000000001';
const groupId = '10000000-0000-4000-8000-000000000002';

function makeRepoMockClient({
  rpcResult,
  tableRows,
  onTableQuery,
}: {
  rpcResult: (fn: string, args: unknown) => { data: unknown; error: unknown } | Promise<{ data: unknown; error: unknown }>;
  tableRows: Record<string, unknown>[];
  onTableQuery?: (table: string, hasSince: boolean) => void;
}) {
  const rpcCalls: Array<{ fn: string; args: unknown }> = [];
  const tableCalls: Array<{ table: string; hasSince: boolean }> = [];

  const client = {
    rpc(fn: string, args: unknown) {
      rpcCalls.push({ fn, args });
      return Promise.resolve(rpcResult(fn, args));
    },
    from(table: string) {
      let hasSince = false;
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        gte() {
          hasSince = true;
          return chain;
        },
        order() { return chain; },
        range() {
          tableCalls.push({ table, hasSince });
          onTableQuery?.(table, hasSince);
          return Promise.resolve({ data: table === 'profiles' ? tableRows : [], error: null });
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;

  return { client, rpcCalls, tableCalls };
}

describe('공유 프로필 RPC(shared_profile) 및 0012 미적용 서버 폴백', () => {
  it('isUnavailableRpcError는 함수 미배포 오류(PGRST202/42883/schema cache)만 폴백 대상으로 본다', () => {
    expect(isUnavailableRpcError({ code: 'PGRST202', message: 'Could not find the function public.shared_profile(p_owner) in the schema cache' })).toBe(true);
    expect(isUnavailableRpcError({ code: '42883', message: 'function public.shared_profile(uuid) does not exist' })).toBe(true);
    expect(isUnavailableRpcError(new TypeError('Failed to fetch'))).toBe(false);
    expect(isUnavailableRpcError({ code: '502', message: 'Bad Gateway' })).toBe(false);
  });

  it('공유 저장소(shared=true)는 shared_profile RPC를 쓰고 이름·시간대만 노출한다', async () => {
    const { client, rpcCalls, tableCalls } = makeRepoMockClient({
      rpcResult: () => ({
        data: [{ display_name: '에이', time_zone: 'America/Los_Angeles' }],
        error: null,
      }),
      tableRows: [{
        user_id: ownerId,
        display_name: '에이',
        time_zone: 'America/Los_Angeles',
        privacy_accepted_at: '2026-12-01T00:00:00Z',
        reminder_weight_hour: 8,
        reminder_food_hour: 12,
      }],
    });

    const repo = makeSupabaseRepo(ownerId, ['profiles'], client, true);
    const loaded = await repo.loadAll();
    expect(rpcCalls).toEqual([{ fn: 'shared_profile', args: { p_owner: ownerId } }]);
    expect(tableCalls).toEqual([]);
    expect(loaded.snap.profiles).toEqual([{
      userId: ownerId,
      displayName: '에이',
      timeZone: 'America/Los_Angeles',
      privacyAcceptedAt: null,
      reminderWeightHour: null,
      reminderFoodHour: null,
    }]);

    const refreshed = await repo.refresh(loaded.cursors);
    expect(rpcCalls).toHaveLength(2);
    expect(tableCalls).toEqual([]);
    const after = applyChanges(loaded.snap, refreshed.changes);
    expect(after.profiles).toEqual(loaded.snap.profiles);
  });

  it('본인 저장소(shared=false)는 profiles 표에서 본인 설정 컬럼까지 그대로 읽는다', async () => {
    const { client, rpcCalls, tableCalls } = makeRepoMockClient({
      rpcResult: () => ({ data: null, error: new Error('should not be called') }),
      tableRows: [{
        user_id: ownerId,
        display_name: '본인',
        time_zone: 'Asia/Seoul',
        privacy_accepted_at: '2026-12-01T00:00:00Z',
        reminder_weight_hour: 8,
        reminder_food_hour: 19,
        updated_at: '2026-12-30T00:00:00Z',
      }],
    });

    const repo = makeSupabaseRepo(ownerId, ['profiles'], client, false);
    const loaded = await repo.loadAll();
    expect(rpcCalls).toEqual([]);
    expect(tableCalls).toEqual([{ table: 'profiles', hasSince: false }]);
    expect(loaded.snap.profiles[0]).toMatchObject({
      userId: ownerId,
      displayName: '본인',
      reminderWeightHour: 8,
      reminderFoodHour: 19,
    });
  });

  it('0012 미적용 서버(PGRST202/42883)에서는 기존 profiles 조회로 안전하게 폴백한다', async () => {
    const fallbackRow = {
      user_id: ownerId,
      display_name: '에이',
      time_zone: 'Asia/Seoul',
      privacy_accepted_at: '2026-12-01T00:00:00Z',
      reminder_weight_hour: 8,
      reminder_food_hour: null,
      updated_at: '2026-12-30T00:00:00Z',
    };
    const { client, rpcCalls, tableCalls } = makeRepoMockClient({
      rpcResult: () => ({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.shared_profile(p_owner) in the schema cache' },
      }),
      tableRows: [fallbackRow],
    });

    const repo = makeSupabaseRepo(ownerId, ['profiles'], client, true);
    const loaded = await repo.loadAll();
    expect(rpcCalls).toHaveLength(1);
    expect(tableCalls).toEqual([{ table: 'profiles', hasSince: false }]);
    expect(loaded.snap.profiles[0]).toMatchObject({
      userId: ownerId,
      displayName: '에이',
      timeZone: 'Asia/Seoul',
    });
    expect(loaded.cursors.profiles).toBe('2026-12-30T00:00:00Z');

    const refreshed = await repo.refresh(loaded.cursors);
    expect(rpcCalls).toHaveLength(2);
    expect(tableCalls).toEqual([
      { table: 'profiles', hasSince: false },
      { table: 'profiles', hasSince: true },
    ]);
    expect(refreshed.changes.rows.profiles).toHaveLength(1);
  });

  it('일시적 네트워크 오류는 폴백하지 않고 그대로 전달한다', async () => {
    const { client, tableCalls } = makeRepoMockClient({
      rpcResult: () => {
        throw new TypeError('Failed to fetch');
      },
      tableRows: [],
    });

    const repo = makeSupabaseRepo(ownerId, ['profiles'], client, true);
    await expect(repo.loadAll()).rejects.toThrow('Failed to fetch');
    expect(tableCalls).toEqual([]);
  });
});

describe('그룹 가입 null 처리 및 새 보안 오류 한국어 변환', () => {
  const fakeFetch = vi.fn<typeof fetch>();

  beforeEach(() => {
    fakeFetch.mockReset();
    vi.mocked(db).mockReturnValue(createClient('http://127.0.0.1:1', 'fake-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fakeFetch },
    }));
  });

  it('join_group이 null을 반환하면 group_not_found 오류로 바꾸고 UUID면 그대로 반환한다', async () => {
    fakeFetch.mockResolvedValueOnce(new Response(JSON.stringify(null), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    await expect(cloud.joinGroup('000000000000')).rejects.toThrow('group_not_found');

    fakeFetch.mockResolvedValueOnce(new Response(JSON.stringify(groupId), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    await expect(cloud.joinGroup('abcdef123456')).resolves.toBe(groupId);
  });

  it('새 보안 오류 코드를 한국어 안내로 바꾼다', () => {
    expect(rpcErrorKo({ message: 'group_rate_limited' })).toContain('10분');
    expect(rpcErrorKo({ message: 'push_subscription_conflict' })).toContain('다른 계정');
    expect(rpcErrorKo({ message: 'invalid_push_endpoint' })).toContain('알림 주소');
    expect(rpcErrorKo({ message: 'invalid_push_keys' })).toContain('알림 인증 키');
  });
});
