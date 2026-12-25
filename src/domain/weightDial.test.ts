import { describe, expect, it } from 'vitest';
import {
  angleDegToProgress,
  computeWeightDial,
  DIAL_START_DEG,
  pointerToProgress,
  polarOnDial,
  progressToKg,
} from './weightDial';

describe('체중 다이얼 계산', () => {
  describe('감량 목표 (74.0 → 70.0)', () => {
    const goal = { baseWeightTenths: 740, targetKg: 70 };

    it('시작 체중(74.0)에서는 진행률 0, 범위 안', () => {
      const res = computeWeightDial(goal, 74);
      expect(res.hasArc).toBe(true);
      expect(res.startKg).toBe(74);
      expect(res.targetKg).toBe(70);
      expect(res.progress).toBe(0);
      expect(res.outOfRange).toBeNull();
      expect(res.endDeg).toBe(135);
    });

    it('중간 체중(71.4)에서는 진행률 0.65, 범위 안', () => {
      const res = computeWeightDial(goal, 71.4);
      expect(res.hasArc).toBe(true);
      expect(res.rawProgress).toBeCloseTo(0.65, 6);
      expect(res.progress).toBeCloseTo(0.65, 6);
      expect(res.outOfRange).toBeNull();
      expect(res.endDeg).toBeCloseTo(135 + 0.65 * 270, 6);
    });

    it('목표 체중(70.0)에서는 진행률 1, 범위 안', () => {
      const res = computeWeightDial(goal, 70);
      expect(res.hasArc).toBe(true);
      expect(res.progress).toBe(1);
      expect(res.outOfRange).toBeNull();
      expect(res.endDeg).toBe(405);
    });
  });

  describe('증량 목표 (65.0 → 72.0)', () => {
    const goal = { baseWeightTenths: 650, targetKg: 72 };

    it('시작 체중(65.0)에서는 진행률 0, 범위 안', () => {
      const res = computeWeightDial(goal, 65);
      expect(res.hasArc).toBe(true);
      expect(res.progress).toBe(0);
      expect(res.outOfRange).toBeNull();
    });

    it('중간 체중(68.5)에서는 진행률 0.5, 범위 안', () => {
      const res = computeWeightDial(goal, 68.5);
      expect(res.hasArc).toBe(true);
      expect(res.progress).toBeCloseTo(0.5, 6);
      expect(res.outOfRange).toBeNull();
      expect(res.endDeg).toBeCloseTo(270, 6);
    });

    it('목표 체중(72.0)에서는 진행률 1, 범위 안', () => {
      const res = computeWeightDial(goal, 72);
      expect(res.hasArc).toBe(true);
      expect(res.progress).toBe(1);
      expect(res.outOfRange).toBeNull();
      expect(res.endDeg).toBe(405);
    });
  });

  describe('범위 밖 클램프', () => {
    it('감량 목표에서 시작보다 무거우면 before-start, 진행률 0 클램프', () => {
      const res = computeWeightDial({ baseWeightTenths: 740, targetKg: 70 }, 75.2);
      expect(res.hasArc).toBe(true);
      expect(res.rawProgress).toBeLessThan(0);
      expect(res.progress).toBe(0);
      expect(res.outOfRange).toBe('before-start');
      expect(res.endDeg).toBe(DIAL_START_DEG);
    });

    it('감량 목표에서 목표보다 가벼우면 past-target, 진행률 1 클램프', () => {
      const res = computeWeightDial({ baseWeightTenths: 740, targetKg: 70 }, 69.1);
      expect(res.hasArc).toBe(true);
      expect(res.rawProgress).toBeGreaterThan(1);
      expect(res.progress).toBe(1);
      expect(res.outOfRange).toBe('past-target');
      expect(res.endDeg).toBe(405);
    });

    it('증량 목표에서 시작보다 가벼우면 before-start, 목표보다 무거우면 past-target', () => {
      const before = computeWeightDial({ baseWeightTenths: 650, targetKg: 72 }, 63.8);
      expect(before.outOfRange).toBe('before-start');
      expect(before.progress).toBe(0);

      const past = computeWeightDial({ baseWeightTenths: 650, targetKg: 72 }, 73.5);
      expect(past.outOfRange).toBe('past-target');
      expect(past.progress).toBe(1);
    });
  });

  describe('고리 비활성 (hasArc: false)', () => {
    it('목표가 없으면 hasArc: false', () => {
      expect(computeWeightDial(null, 71).hasArc).toBe(false);
      expect(computeWeightDial(undefined, 71).hasArc).toBe(false);
    });

    it('시작 체중이나 목표 체중이 유효하지 않으면 hasArc: false', () => {
      expect(computeWeightDial({ baseWeightTenths: 0, targetKg: 70 }, 70).hasArc).toBe(false);
      expect(computeWeightDial({ baseWeightTenths: 700, targetKg: 0 }, 70).hasArc).toBe(false);
      expect(computeWeightDial({ baseWeightTenths: Number.NaN, targetKg: 70 }, 70).hasArc).toBe(false);
      expect(computeWeightDial({ baseWeightTenths: 700, targetKg: Number.POSITIVE_INFINITY }, 70).hasArc).toBe(false);
    });

    it('시작 체중과 목표 체중이 같거나 차이가 0.1kg 미만이면 hasArc: false', () => {
      expect(computeWeightDial({ baseWeightTenths: 700, targetKg: 70 }, 70).hasArc).toBe(false);
      expect(computeWeightDial({ baseWeightTenths: 700, targetKg: 70.04 }, 70).hasArc).toBe(false);
    });

    it('0.1kg 차이면 hasArc: true (부동소수점 오차 방어)', () => {
      const res = computeWeightDial({ baseWeightTenths: 701, targetKg: 70 }, 70);
      expect(res.hasArc).toBe(true);
      expect(res.progress).toBe(1);
      expect(res.outOfRange).toBeNull();
    });

    it('현재 체중이 null이어도 목표가 유효하면 hasArc: true, 진행률 0', () => {
      const res = computeWeightDial({ baseWeightTenths: 740, targetKg: 70 }, null);
      expect(res.hasArc).toBe(true);
      expect(res.progress).toBe(0);
      expect(res.outOfRange).toBeNull();
    });
  });

  describe('각도 및 진행률 → 0.1kg 역산', () => {
    it('고리 각도(135°~405°)와 하단 빈 구간 스냅을 정확히 변환한다', () => {
      expect(angleDegToProgress(135)).toBe(0);
      expect(angleDegToProgress(270)).toBeCloseTo(0.5, 6);
      expect(angleDegToProgress(45)).toBeCloseTo(1, 6); // 135 + 270 = 405 ≡ 45
      expect(angleDegToProgress(100)).toBe(0); // 하단 빈 구간의 왼쪽(325°) → 시작점 0
      expect(angleDegToProgress(80)).toBe(1); // 하단 빈 구간의 오른쪽(305°) → 끝점 1
    });

    it('좌표 (dx, dy)에서 진행률을 계산하고 감량/증량 0.1kg 단위로 역산한다', () => {
      const top = polarOnDial(270); // 12시 방향 (dx=0, dy=-108)
      const pTop = pointerToProgress(top.x - 150, top.y - 150);
      expect(pTop).toBeCloseTo(0.5, 6);
      expect(progressToKg(74, 70, pTop)).toBe(72);
      expect(progressToKg(65, 72, pTop)).toBe(68.5);

      // 감량 0.1kg 단위 역산
      expect(progressToKg(74, 70, 0.65)).toBe(71.4);
      expect(progressToKg(74, 70, 0)).toBe(74);
      expect(progressToKg(74, 70, 1)).toBe(70);

      // 증량 0.1kg 단위 역산
      expect(progressToKg(65, 72, 0.2)).toBe(66.4);
      expect(progressToKg(65, 72, 0.8714)).toBe(71.1);
      expect(progressToKg(65, 72, 1.4)).toBe(72); // 범위 밖 클램프
      expect(progressToKg(65, 72, -0.3)).toBe(65);
    });
  });
});
