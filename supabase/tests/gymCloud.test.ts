import { createClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cloud } from '../../src/data/cloud';
import { rpcErrorKo } from '../../src/data/authErrors';
import { db } from '../../src/data/supabaseRepo';

vi.mock('../../src/data/supabaseRepo', async (original) => ({
  ...await original<typeof import('../../src/data/supabaseRepo')>(),
  db: vi.fn(),
}));

const fakeFetch = vi.fn<typeof fetch>();
const gymId = '10000000-0000-4000-8000-000000000010';
const machineId = '10000000-0000-4000-8000-000000000011';
const userId = '10000000-0000-4000-8000-000000000012';
const now = '2026-01-01T00:00:00Z';
const machineRow = {
  id: machineId, gym_id: gymId, name: '가상 기구', brand_id: null, machine_id: null, muscle_group: null,
  label: '', guide: '', created_at: now, updated_at: now,
};

function respond(data: unknown, status = 200) {
  fakeFetch.mockResolvedValueOnce(new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json' },
  }));
}

function requestAt(index: number) {
  const [url, init] = fakeFetch.mock.calls[index];
  return {
    url: new URL(String(url)),
    method: init?.method,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  };
}

beforeEach(() => {
  fakeFetch.mockReset();
  vi.mocked(db).mockReturnValue(createClient('http://127.0.0.1:1', 'fake-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fakeFetch },
  }));
});

describe('헬스장 데이터 함수', () => {
  it('가입·코드·구성원·요약 함수가 서버 인자와 응답 모양을 맞춘다', async () => {
    const code = '123456789abc';
    respond(gymId);
    expect(await cloud.createGym('가상 헬스장')).toBe(gymId);
    respond([{ name: '가상 헬스장', machine_count: 2, already_member: false }]);
    expect(await cloud.peekGym(code)).toEqual({ name: '가상 헬스장', machineCount: 2, alreadyMember: false });
    respond([]);
    expect(await cloud.peekGym('000000000000')).toBeNull();
    respond(gymId);
    expect(await cloud.joinGym(code)).toBe(gymId);
    respond(true);
    expect(await cloud.isGymMember(gymId)).toBe(true);
    respond(code);
    expect(await cloud.gymInviteCode(gymId)).toBe(code);
    respond('abcdef123456');
    expect(await cloud.regenerateGymCode(gymId)).toBe('abcdef123456');
    respond([{ gym_id: gymId, name: '가상 헬스장', machine_count: 2, member_count: 3, is_owner: true }]);
    expect(await cloud.gymOverview()).toEqual([{ gymId, name: '가상 헬스장', machineCount: 2, memberCount: 3, isOwner: true }]);
    respond(null);
    await cloud.removeGymMember(gymId, userId);
    expect(fakeFetch.mock.calls.map((_, i) => {
      const { method, url, body } = requestAt(i);
      expect(method).toBe('POST');
      return [url.pathname, body];
    })).toEqual([
      ['/rest/v1/rpc/create_gym', { p_name: '가상 헬스장' }],
      ['/rest/v1/rpc/peek_gym', { p_code: code }],
      ['/rest/v1/rpc/peek_gym', { p_code: '000000000000' }],
      ['/rest/v1/rpc/join_gym', { p_code: code }],
      ['/rest/v1/rpc/is_gym_member', { p_gym: gymId }],
      ['/rest/v1/rpc/gym_invite_code', { p_gym: gymId }],
      ['/rest/v1/rpc/regenerate_gym_code', { p_gym: gymId }],
      ['/rest/v1/rpc/gym_overview', {}],
      ['/rest/v1/rpc/remove_gym_member', { p_gym: gymId, p_user: userId }],
    ]);
  });

  it('기구를 한 요청에 일괄 추가하고 목록·수정·삭제는 헬스장 범위를 건다', async () => {
    expect(await cloud.addGymMachines(gymId, [])).toEqual([]);
    respond([machineRow]);
    expect(await cloud.addGymMachine(gymId, { name: '가상 기구' })).toEqual({
      id: machineId, gymId, name: '가상 기구', brandId: null, machineId: null, muscleGroup: null,
      label: '', guide: '', createdAt: now, updatedAt: now,
    });
    respond([machineRow, { ...machineRow, name: '가상 기구 둘' }]);
    expect(await cloud.addGymMachines(gymId, [
      { name: '가상 기구' }, { name: '가상 기구 둘', machineId: '가상-01', label: '2번' },
    ])).toHaveLength(2);
    expect(requestAt(1)).toMatchObject({
      method: 'POST',
      body: [
        { gym_id: gymId, name: '가상 기구' },
        { gym_id: gymId, name: '가상 기구 둘', machine_id: '가상-01', label: '2번' },
      ],
    });
    respond([machineRow]);
    expect(await cloud.gymMachines(gymId)).toHaveLength(1);
    expect(requestAt(2).url.searchParams.get('gym_id')).toBe(`eq.${gymId}`);
    respond(null);
    await cloud.updateGymMachine(gymId, machineId, { label: '', machineId: null });
    respond(null);
    await cloud.deleteGymMachine(gymId, machineId);
    expect(requestAt(3)).toMatchObject({ method: 'PATCH', body: { label: '', machine_id: null } });
    expect(requestAt(4).method).toBe('DELETE');
    for (const i of [3, 4]) {
      expect(requestAt(i).url.searchParams.get('gym_id')).toBe(`eq.${gymId}`);
      expect(requestAt(i).url.searchParams.get('id')).toBe(`eq.${machineId}`);
    }
  });

  it('서버 오류를 호출자에게 전달하고 기구 정원 오류를 한국어로 안내한다', async () => {
    respond({ message: 'gym_machine_limit', code: 'P0001' }, 400);
    await expect(cloud.addGymMachine(gymId, { name: '가상 기구' })).rejects.toMatchObject({ message: 'gym_machine_limit' });
    expect(rpcErrorKo({ message: 'gym_machine_limit' })).toBe('헬스장에 기구를 최대 500대까지 등록할 수 있습니다.');
  });

  it('나가기 함수가 주인에게 전용 오류를 전달한다', async () => {
    respond({ message: 'gym_owner_cannot_leave', code: 'P0001' }, 400);
    await expect(cloud.leaveGym(gymId)).rejects.toMatchObject({ message: 'gym_owner_cannot_leave' });
    expect(requestAt(0)).toMatchObject({ method: 'POST', body: { p_gym: gymId } });
    expect(requestAt(0).url.pathname).toBe('/rest/v1/rpc/leave_gym');
    expect(rpcErrorKo({ message: 'gym_owner_cannot_leave' })).toContain('주인은 헬스장을 나갈 수 없습니다.');
  });
});
