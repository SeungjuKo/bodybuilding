import { describe, expect, it } from 'vitest';
import type { GymMachine } from '../../data/cloud';
import type { Exercise } from '../../domain/types';
import {
  createLatestRequestGuard,
  extractGymCode,
  findMatchingExercise,
  matchesGymMachine,
  resolveGymMachineNavigation,
} from './gymHelpers';

const baseMachine = (overrides: Partial<GymMachine> = {}): GymMachine => ({
  id: 'm1',
  gymId: 'g1',
  name: '핵 스쿼트',
  brandId: 'hammer',
  machineId: 'hammer.plate-loaded.hack-squat',
  muscleGroup: 'legs',
  label: '2번',
  guide: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const baseExercise = (overrides: Partial<Exercise> = {}): Exercise => ({
  id: 'ex1',
  name: '핵 스쿼트',
  muscleGroup: 'legs',
  subpart: null,
  equipmentVariant: '해머 스트렝스',
  loadBasis: 'total',
  archived: false,
  ...overrides,
});

describe('헬스장 화면 보조 함수', () => {
  it('초대 링크와 코드에서 12자리 코드를 꺼낸다', () => {
    expect(extractGymCode('abcdef123456')).toBe('abcdef123456');
    expect(extractGymCode(' https://example.com/gym/abcdef123456 ')).toBe('abcdef123456');
  });

  it('부위와 검색어(이름·번호·회사)로 기구를 거른다', () => {
    const m = baseMachine();
    expect(matchesGymMachine(m, '', 'all')).toBe(true);
    expect(matchesGymMachine(m, '', 'legs')).toBe(true);
    expect(matchesGymMachine(m, '', 'chest')).toBe(false);
    expect(matchesGymMachine(m, '핵스쿼트', 'all')).toBe(true);
    expect(matchesGymMachine(m, '2번', 'all')).toBe(true);
    expect(matchesGymMachine(m, '해머', 'all')).toBe(true);
    expect(matchesGymMachine(m, 'hammer', 'all')).toBe(true);
    expect(matchesGymMachine(m, '랫풀다운', 'all')).toBe(false);
  });

  it('내 운동에서 같은 회사·기구를 찾고 보관된 종목은 건너뛴다', () => {
    const m = baseMachine();
    const archived = baseExercise({ id: 'old', archived: true });
    const active = baseExercise({ id: 'live' });
    expect(findMatchingExercise(m, [archived], null)).toBeNull();
    expect(findMatchingExercise(m, [archived, active], null)?.id).toBe('live');

    const custom = baseMachine({ brandId: null, machineId: null, name: '트랩바 데드리프트', muscleGroup: 'legs' });
    const customEx = baseExercise({ id: 'ex-custom', name: '트랩바 데드리프트', equipmentVariant: null });
    expect(findMatchingExercise(custom, [customEx], null)?.id).toBe('ex-custom');
  });

  it('내 운동에 없는 기구는 이름·회사·부위·중량 기준이 채워진 추가 정보를 만든다', async () => {
    const m = baseMachine({
      brandId: 'hammer',
      machineId: 'hammer.plate-loaded.iso-lateral-bench-press',
      name: '아이소 래터럴 벤치 프레스',
      muscleGroup: 'chest',
    });
    const res = await resolveGymMachineNavigation(m, []);
    expect(res).toEqual({
      kind: 'prefill',
      prefill: {
        name: '아이소 래터럴 벤치 프레스',
        muscleGroup: 'chest',
        equipmentVariant: '해머 스트렝스',
        loadBasis: 'per_side',
      },
    });
  });

  it('헬스장 화면 빠른 이동 시 늦게 끝난 이전 요청과 언마운트 후 응답을 무시한다', () => {
    const guard = createLatestRequestGuard();
    const first = guard.next();
    expect(guard.isCurrent(first)).toBe(true);

    const second = guard.next();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);

    guard.invalidate();
    expect(guard.isCurrent(second)).toBe(false);
  });
});
