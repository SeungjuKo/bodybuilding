import { afterEach, describe, expect, it, vi } from 'vitest';
import { rpcErrorKo } from './authErrors';

const rpcMock = vi.fn();

vi.mock('./supabaseRepo', async () => {
  const actual = await vi.importActual<typeof import('./supabaseRepo')>('./supabaseRepo');
  return {
    ...actual,
    db: () => ({ rpc: rpcMock }),
  };
});

describe('0013 헬스장·기구·그룹 신고 클라이언트 감지 및 오류 매핑', () => {
  afterEach(() => {
    rpcMock.mockReset();
  });

  it('0013 미적용 서버(PGRST202/42883)에서는 contentReportReady가 false를 반환한다', async () => {
    const { cloud } = await import('./cloud');

    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.content_report_ready in the schema cache' },
    });
    expect(await cloud.contentReportReady()).toBe(false);

    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: '42883', message: 'function public.content_report_ready() does not exist' },
    });
    expect(await cloud.contentReportReady()).toBe(false);

    rpcMock.mockResolvedValueOnce({ data: true, error: null });
    expect(await cloud.contentReportReady()).toBe(true);
  });

  it('신고 RPC 호출과 한국어 오류 매핑이 정확하다', async () => {
    const { cloud } = await import('./cloud');

    rpcMock.mockResolvedValueOnce({ data: 'r-1', error: null });
    expect(await cloud.reportGym('g-1', 'spam', '홍보')).toBe('r-1');
    expect(rpcMock).toHaveBeenLastCalledWith('report_gym', {
      p_gym_id: 'g-1',
      p_reason: 'spam',
      p_detail: '홍보',
    });

    rpcMock.mockResolvedValueOnce({ data: 'r-2', error: null });
    expect(await cloud.reportGymMachine('m-1', 'other', '')).toBe('r-2');
    expect(rpcMock).toHaveBeenLastCalledWith('report_gym_machine', {
      p_machine_id: 'm-1',
      p_reason: 'other',
      p_detail: '',
    });

    rpcMock.mockResolvedValueOnce({ data: 'r-3', error: null });
    expect(await cloud.reportGroup('gr-1', 'harassment')).toBe('r-3');
    expect(rpcMock).toHaveBeenLastCalledWith('report_group', {
      p_group_id: 'gr-1',
      p_reason: 'harassment',
      p_detail: '',
    });

    rpcMock.mockResolvedValueOnce({ data: null, error: null });
    await cloud.blockGymOwner('g-1');
    expect(rpcMock).toHaveBeenLastCalledWith('block_gym_owner', { p_gym_id: 'g-1' });

    expect(rpcErrorKo({ message: 'report_rate_limited' })).toContain('하루 신고 한도');
    expect(rpcErrorKo({ message: 'gym_machine_not_found' })).toContain('기구를 찾을 수 없습니다');
    expect(rpcErrorKo({ message: 'cannot_report_self' })).toContain('신고할 수 없습니다');
  });
});
