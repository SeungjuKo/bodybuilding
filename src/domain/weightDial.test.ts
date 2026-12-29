import { describe, expect, it } from 'vitest';
import {
  angleDegToProgress,
  applyDialDetent,
  computeWeightDial,
  DIAL_CX,
  DIAL_CY,
  DIAL_ENDSTOP_DURATION_MS,
  DIAL_SETTLE_DURATION_MS,
  DIAL_START_DEG,
  DIAL_SWEEP_DEG,
  easeOutCubic,
  evalDialEndstopBumpDeg,
  interpolateDialProgress,
  pointerToProgress,
  polarOnDial,
  progressToAngleDeg,
  progressToKg,
  progressToTenths,
  shortestAngleDelta,
  snappedProgressForTenths,
  startDialDrag,
  stepDialDrag,
  stepDialKey,
  stepDialWheel,
} from './weightDial';

function vecAt(deg: number, r = 108) {
  const p = polarOnDial(deg, r);
  return { dx: p.x - DIAL_CX, dy: p.y - DIAL_CY };
}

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

  describe('연속 구슬 드래그 (누름 불변 · 오프셋 유지 · 양끝 빈틈 통과)', () => {
    it('최단 회전각 차이(-180, 180]를 경계(±180°) 포함 정확히 구한다', () => {
      expect(shortestAngleDelta(10, 350)).toBeCloseTo(-20, 6);
      expect(shortestAngleDelta(350, 10)).toBeCloseTo(20, 6);
      expect(shortestAngleDelta(0, 180)).toBeCloseTo(180, 6);
      expect(shortestAngleDelta(0, 181)).toBeCloseTo(-179, 6);
      expect(shortestAngleDelta(45, 45)).toBe(0);
    });

    it('구슬을 누르기만 하거나 0.4° 미만 미세 이동이면 값이 바뀌지 않는다', () => {
      // 구슬은 12시(270°, progress=0.5)에 있고 가장자리(278°)를 잡음
      const downPos = vecAt(278);
      const initial = startDialDrag(downPos.dx, downPos.dy, 0.5);
      expect(initial.moved).toBe(false);
      expect(initial.arcDeg).toBeCloseTo(0.5 * DIAL_SWEEP_DEG, 6);

      // 제자리 또는 0.3° 미세 이동: moved=false 유지, 진행률 불변
      const tinyPos = vecAt(278.3);
      const tinyStep = stepDialDrag(initial, tinyPos.dx, tinyPos.dy);
      expect(tinyStep.state.moved).toBe(false);
      expect(tinyStep.progress).toBeCloseTo(0.5, 6);

      // 범위 밖 체중(progress=1)에서 구슬 가장자리를 눌렀다 미세 이동해도 불변
      const outStart = startDialDrag(vecAt(52).dx, vecAt(52).dy, 1);
      const outTiny = stepDialDrag(outStart, vecAt(52.2).dx, vecAt(52.2).dy);
      expect(outTiny.state.moved).toBe(false);
      expect(outTiny.progress).toBe(1);

      // 누른 위치에서 0.4° 이상(0.5°) 이동하면 비로소 움직임 시작
      const overThreshold = vecAt(278.5);
      const movedStep = stepDialDrag(tinyStep.state, overThreshold.dx, overThreshold.dy);
      expect(movedStep.state.moved).toBe(true);
      expect(movedStep.progress).toBeCloseTo((135 + 0.5) / DIAL_SWEEP_DEG, 6);
    });

    it('구슬 가장자리 각도 오프셋을 유지한 채 움직인 만큼만 변한다', () => {
      // 구슬 위치 270°(progress=0.5), 포인터는 가장자리 +8°(278°)에서 시작
      let state = startDialDrag(vecAt(278).dx, vecAt(278).dy, 0.5);

      // 손가락을 시계 방향으로 +12° 이동(278° → 290°)
      const step1 = stepDialDrag(state, vecAt(290).dx, vecAt(290).dy);
      state = step1.state;
      expect(state.moved).toBe(true);
      // 구슬도 270°에서 정확히 +12°만 이동해 135+12=147° 위치 (290°로 점프하지 않음)
      expect(state.arcDeg).toBeCloseTo(147, 6);
      expect(step1.progress).toBeCloseTo(147 / DIAL_SWEEP_DEG, 6);

      // 다시 반시계로 -22° 이동(290° → 268°)
      const step2 = stepDialDrag(state, vecAt(268).dx, vecAt(268).dy);
      expect(step2.state.arcDeg).toBeCloseTo(125, 6);
      expect(step2.progress).toBeCloseTo(125 / DIAL_SWEEP_DEG, 6);
    });

    it('목표점(270°) 너머 하단 빈틈(315° 지점 포함)을 지나쳐도 1에 머물고 되돌아오면 270° 안쪽에서 이어진다', () => {
      // 목표점 바로 앞(고리 각도 260°, SVG 395° ≡ 35°)에서 시작
      let state = startDialDrag(vecAt(35).dx, vecAt(35).dy, 260 / DIAL_SWEEP_DEG);

      // 목표점(45°)을 지나 하단 빈틈(90°=고리 315° 지점, 115°=빈틈 왼쪽)까지 시계방향으로 계속 끔
      for (const deg of [45, 70, 90, 115]) {
        const step = stepDialDrag(state, vecAt(deg).dx, vecAt(deg).dy);
        state = step.state;
        // 끝에서 0으로 튀지 않고 계속 1 유지
        expect(step.progress).toBe(1);
      }
      expect(state.arcDeg).toBeCloseTo(340, 6);

      // 반시계방향으로 되돌아와도 목표점(45°, arcDeg=270)까지는 계속 1 유지
      for (const deg of [90, 65, 45]) {
        const step = stepDialDrag(state, vecAt(deg).dx, vecAt(deg).dy);
        state = step.state;
        expect(step.progress).toBe(1);
      }
      expect(state.arcDeg).toBeCloseTo(270, 6);

      // 45° 안쪽(30°)으로 돌아오자마자 1 아래로 연속 이어짐
      const backInside = stepDialDrag(state, vecAt(30).dx, vecAt(30).dy);
      expect(backInside.state.arcDeg).toBeCloseTo(255, 6);
      expect(backInside.progress).toBeCloseTo(255 / DIAL_SWEEP_DEG, 6);
    });

    it('시작점(0°) 아래로 하단 빈틈(315° 지점 포함)을 지나쳐도 0에 머물고 되돌아오면 0° 안쪽에서 이어진다', () => {
      // 시작점 바로 안쪽(고리 각도 10°, SVG 145°)에서 시작
      let state = startDialDrag(vecAt(145).dx, vecAt(145).dy, 10 / DIAL_SWEEP_DEG);

      // 시작점(135°)을 지나 하단 빈틈(90°=315° 지점, 65°=빈틈 오른쪽)까지 반시계방향으로 계속 끔
      for (const deg of [135, 110, 90, 65]) {
        const step = stepDialDrag(state, vecAt(deg).dx, vecAt(deg).dy);
        state = step.state;
        // 시작 끝에서 1로 튀지 않고 계속 0 유지
        expect(step.progress).toBe(0);
      }
      expect(state.arcDeg).toBeCloseTo(-70, 6);

      // 시계방향으로 되돌아와도 시작점(135°, arcDeg=0)까지는 계속 0 유지
      for (const deg of [90, 115, 135]) {
        const step = stepDialDrag(state, vecAt(deg).dx, vecAt(deg).dy);
        state = step.state;
        expect(step.progress).toBe(0);
      }
      expect(state.arcDeg).toBeCloseTo(0, 6);

      // 135° 안쪽(155°)으로 돌아오자마자 0 위에서 연속 이어짐
      const backInside = stepDialDrag(state, vecAt(155).dx, vecAt(155).dy);
      expect(backInside.state.arcDeg).toBeCloseTo(20, 6);
      expect(backInside.progress).toBeCloseTo(20 / DIAL_SWEEP_DEG, 6);
    });
  });

  describe('연속 각도와 0.1kg 이산 값 분리 및 정착 보간', () => {
    it('연속 각도는 미세 이동마다 연속 변하지만 0.1kg 값은 반올림된 칸에서만 바뀐다', () => {
      const goal = { baseWeightTenths: 760, targetKg: 72 }; // 4.0kg = 40칸, 칸당 6.75°
      let state = startDialDrag(vecAt(135).dx, vecAt(135).dy, 0);

      // 0°에서 1°씩 3번 이동: 각도는 1°, 2°, 3° 연속 증가하지만 값은 계속 76.0kg(760 tenths)
      for (const stepDeg of [136, 137, 138]) {
        const res = stepDialDrag(state, vecAt(stepDeg).dx, vecAt(stepDeg).dy);
        state = res.state;
        const visualDeg = progressToAngleDeg(res.progress);
        expect(visualDeg).toBeCloseTo(stepDeg, 5);
        expect(progressToTenths(76, 72, res.progress)).toBe(760);
        // 정착 목표는 아직 0(135°), 보이는 각도는 이미 stepDeg(136~138°)로 분리됨
        expect(snappedProgressForTenths(goal, 760)).toBe(0);
        expect(visualDeg).toBeGreaterThan(progressToAngleDeg(snappedProgressForTenths(goal, 760)));
      }

      // 3.4°를 넘어 4°(139°) 이동하면 반올림이 75.9kg(759 tenths)로 바뀜
      const crossStep = stepDialDrag(state, vecAt(139).dx, vecAt(139).dy);
      expect(progressToAngleDeg(crossStep.progress)).toBeCloseTo(139, 5);
      expect(progressToTenths(76, 72, crossStep.progress)).toBe(759);
      expect(snappedProgressForTenths(goal, 759)).toBeCloseTo(0.025, 6);
    });

    it('놓았을 때 가장 가까운 0.1kg 정착 자리로 180ms ease-out 보간되며 60Hz/120Hz 독립적이고 튕기지 않는다', () => {
      const goal = { baseWeightTenths: 760, targetKg: 72 };
      // 73.976kg (progress=0.506)에서 놓음 → 가장 가까운 0.1kg은 74.0kg (progress=0.5)
      const releaseProgress = 0.506;
      const tenths = progressToTenths(76, 72, releaseProgress);
      expect(tenths).toBe(740);
      const settleTarget = snappedProgressForTenths(goal, tenths);
      expect(settleTarget).toBeCloseTo(0.5, 6);

      // 60Hz(16.67ms * 3 = 50ms)와 120Hz(8.33ms * 6 = 50ms)에서 같은 경과시간이면 같은 위치
      const s0 = interpolateDialProgress(releaseProgress, settleTarget, 0);
      expect(s0.progress).toBeCloseTo(releaseProgress, 6);
      expect(s0.done).toBe(false);

      const s60 = interpolateDialProgress(releaseProgress, settleTarget, (1000 / 60) * 3);
      const s120 = interpolateDialProgress(releaseProgress, settleTarget, (1000 / 120) * 6);
      expect(s60.progress).toBeCloseTo(s120.progress, 9);

      // 경과시간 내내 [settleTarget, releaseProgress] 범위를 벗어나지 않고(튕김·오버슈트 없음) 단조 감소
      let prev = releaseProgress;
      for (let t = 10; t <= DIAL_SETTLE_DURATION_MS; t += 10) {
        const sample = interpolateDialProgress(releaseProgress, settleTarget, t);
        expect(sample.progress).toBeLessThanOrEqual(prev + 1e-12);
        expect(sample.progress).toBeGreaterThanOrEqual(settleTarget - 1e-12);
        prev = sample.progress;
      }

      const sEnd = interpolateDialProgress(releaseProgress, settleTarget, DIAL_SETTLE_DURATION_MS);
      expect(sEnd.progress).toBeCloseTo(settleTarget, 9);
      expect(sEnd.done).toBe(true);
      expect(easeOutCubic(0)).toBe(0);
      expect(easeOutCubic(1)).toBe(1);
    });

    it('정착 도중 다시 잡으면 현재 보이는 그 자리에서 드래그를 이어받는다', () => {
      const releaseProgress = 0.52;
      const settleTarget = 0.5;
      // 정착 중간(60ms)에 보이는 위치 계산
      const mid = interpolateDialProgress(releaseProgress, settleTarget, 60);
      expect(mid.done).toBe(false);
      expect(mid.progress).toBeGreaterThan(settleTarget);
      expect(mid.progress).toBeLessThan(releaseProgress);

      // 보이는 위치에서 구슬을 다시 잡음 (예: 포인터 각도 280°)
      const downVec = vecAt(280);
      const grabbed = startDialDrag(downVec.dx, downVec.dy, mid.progress);
      expect(grabbed.arcDeg).toBeCloseTo(mid.progress * DIAL_SWEEP_DEG, 6);
      expect(grabbed.moved).toBe(false);

      // 미세 흔들림(0.2°)은 무시되어 보이는 자리 유지
      const tiny = stepDialDrag(grabbed, vecAt(280.2).dx, vecAt(280.2).dy);
      expect(tiny.state.moved).toBe(false);
      expect(tiny.progress).toBeCloseTo(mid.progress, 6);

      // 시계 방향으로 +5° 이동하면 mid.progress 위치에서 정확히 +5°만 이어서 이동
      const moved = stepDialDrag(grabbed, vecAt(285).dx, vecAt(285).dy);
      expect(moved.state.moved).toBe(true);
      expect(moved.state.arcDeg).toBeCloseTo(mid.progress * DIAL_SWEEP_DEG + 5, 6);
    });

    it('양 끝 범위 밖 체중도 정착 자리가 0과 1로 클램프되며 목표 없음이면 0을 반환한다', () => {
      const goal = { baseWeightTenths: 760, targetKg: 72 };
      expect(snappedProgressForTenths(goal, 775)).toBe(0);
      expect(snappedProgressForTenths(goal, 705)).toBe(1);
      expect(snappedProgressForTenths(null, 740)).toBe(0);
      expect(snappedProgressForTenths({ baseWeightTenths: 700, targetKg: 70 }, 700)).toBe(0);
    });

    it('시작·목표가 0.1kg 차이(69.9↔70.0)뿐이어도 연속 각도 분리와 정착이 동작한다', () => {
      const bulkOneStep = { baseWeightTenths: 699, targetKg: 70 };
      const cutOneStep = { baseWeightTenths: 700, targetKg: 69.9 };

      expect(computeWeightDial(bulkOneStep, 69.9).hasArc).toBe(true);
      expect(snappedProgressForTenths(bulkOneStep, 699)).toBe(0);
      expect(snappedProgressForTenths(bulkOneStep, 700)).toBe(1);
      expect(progressToTenths(69.9, 70, 0.4)).toBe(699);
      expect(progressToTenths(69.9, 70, 0.6)).toBe(700);
      // 0.6에서 놓으면 목표(1.0 = 405°)로 정착
      const bulkMid = interpolateDialProgress(0.6, snappedProgressForTenths(bulkOneStep, 700), 90);
      expect(bulkMid.progress).toBeGreaterThan(0.6);
      expect(bulkMid.progress).toBeLessThan(1);

      expect(computeWeightDial(cutOneStep, 70.0).hasArc).toBe(true);
      expect(snappedProgressForTenths(cutOneStep, 700)).toBe(0);
      expect(snappedProgressForTenths(cutOneStep, 699)).toBe(1);
      expect(progressToTenths(70.0, 69.9, 0.4)).toBe(700);
      expect(progressToTenths(70.0, 69.9, 0.6)).toBe(699);
    });

    it('증량 목표(65.0 → 75.0)에서도 연속 각도 분리·정착 보간·양 끝 클램프가 정확하다', () => {
      const bulkGoal = { baseWeightTenths: 650, targetKg: 75 };
      expect(snappedProgressForTenths(bulkGoal, 650)).toBe(0);
      expect(snappedProgressForTenths(bulkGoal, 700)).toBeCloseTo(0.5, 6);
      expect(snappedProgressForTenths(bulkGoal, 750)).toBe(1);
      expect(snappedProgressForTenths(bulkGoal, 640)).toBe(0);
      expect(snappedProgressForTenths(bulkGoal, 760)).toBe(1);

      // 70.04kg (progress = 0.504) → 0.1kg 값은 70.0kg(700), 정착 목표 0.5
      expect(progressToTenths(65, 75, 0.504)).toBe(700);
      // 65.0kg → 65.5kg (progress 0 → 0.05) +0.5kg 이동 시 정방향 보간도 단조 증가 및 무오버슈트
      const from = snappedProgressForTenths(bulkGoal, 650);
      const to = snappedProgressForTenths(bulkGoal, 655);
      let prev = from;
      for (let t = 15; t <= DIAL_SETTLE_DURATION_MS; t += 15) {
        const sample = interpolateDialProgress(from, to, t);
        expect(sample.progress).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(sample.progress).toBeLessThanOrEqual(to + 1e-12);
        prev = sample.progress;
      }
      expect(interpolateDialProgress(from, to, DIAL_SETTLE_DURATION_MS).progress).toBeCloseTo(to, 9);
    });
  });

  describe('눈금 걸림(detent), 끝점 되튐, 손동작 0.1kg 값 불변', () => {
    it('눈금 걸림은 0·1·각 눈금 정위치를 유지하고 단조 증가한다', () => {
      const steps = 40;
      expect(applyDialDetent(0, steps)).toBe(0);
      expect(applyDialDetent(1, steps)).toBe(1);
      for (let k = 0; k <= steps; k++) {
        expect(applyDialDetent(k / steps, steps)).toBeCloseTo(k / steps, 9);
      }
      // 눈금 사이에서는 가장 가까운 눈금 쪽으로 살짝 당겨짐
      const near = applyDialDetent(10.2 / steps, steps);
      expect(near).toBeLessThan(10.2 / steps);
      expect(near).toBeGreaterThan(10 / steps);

      let prev = -1;
      for (let i = 0; i <= 400; i++) {
        const v = applyDialDetent(i / 400, steps);
        expect(v).toBeGreaterThan(prev);
        prev = v;
      }
    });

    it('같은 손동작(dx, dy)에서 눈금 걸림이 있어도 0.1kg 단위의 값이 전과 같다', () => {
      const startKg = 76;
      const targetKg = 72;
      let state = startDialDrag(vecAt(140).dx, vecAt(140).dy, 0.25);
      const gestureDegs = [142, 151, 169.3, 198.7, 244.1, 310, 385, 405, 415, 290, 130];

      for (const deg of gestureDegs) {
        const { dx, dy } = vecAt(deg);
        const step = stepDialDrag(state, dx, dy);
        state = step.state;
        // 실제 값 계산은 원본 progress를 쓰고, applyDialDetent는 시각 위치에만 쓴다
        const rawTenths = progressToTenths(startKg, targetKg, step.progress);
        const expectedTenths = Math.round((startKg + step.progress * (targetKg - startKg)) * 10);
        expect(rawTenths).toBe(Math.max(1, Math.min(3999, expectedTenths)));
        // 끝점에서도 0.1kg 값이 정확히 시작/목표와 일치
        if (step.progress === 0) expect(rawTenths).toBe(760);
        if (step.progress === 1) expect(rawTenths).toBe(720);
      }
    });

    it('끝점에 닿으면 안쪽으로 작게 한 번 되튄 뒤 0도로 멈춘다', () => {
      expect(evalDialEndstopBumpDeg('start', 0)).toBe(0);
      expect(evalDialEndstopBumpDeg('start', 45)).toBeGreaterThan(0);
      expect(evalDialEndstopBumpDeg('start', 45)).toBeLessThanOrEqual(2.5);
      expect(evalDialEndstopBumpDeg('start', DIAL_ENDSTOP_DURATION_MS)).toBe(0);

      expect(evalDialEndstopBumpDeg('end', 45)).toBeLessThan(0);
      expect(evalDialEndstopBumpDeg('end', 45)).toBeGreaterThanOrEqual(-2.5);
      expect(evalDialEndstopBumpDeg('end', DIAL_ENDSTOP_DURATION_MS)).toBe(0);
    });
  });

  describe('마우스 휠·트랙패드 누적(stepDialWheel)', () => {
    it('트랙패드의 잘게 나뉜 값을 모아서 한 눈금씩 옮긴다', () => {
      let s = { acc: 0, lastTime: 0 };
      let total = 0;
      for (let i = 1; i <= 8; i++) {
        const res = stepDialWheel(s, 0, -20, 0, i * 16);
        s = res.state;
        total += res.steps;
        if (i < 4) expect(total).toBe(0);
        if (i === 4) expect(total).toBe(1);
      }
      expect(total).toBe(2);
    });

    it('방향을 바꾸거나 멈춘 뒤 다시 굴리면 남은 델타를 비운다', () => {
      const r1 = stepDialWheel({ acc: 0, lastTime: 0 }, 0, -60, 0, 100);
      expect(r1.steps).toBe(0);
      const rFlip = stepDialWheel(r1.state, 0, 30, 0, 120);
      expect(rFlip.steps).toBe(0);
      expect(rFlip.state.acc).toBe(-30);

      const rIdle = stepDialWheel(r1.state, 0, -30, 0, 500);
      expect(rIdle.steps).toBe(0);
      expect(rIdle.state.acc).toBe(30);
    });

    it('줄 단위(deltaMode=1) 휠 입력도 눈금 단위로 변환한다', () => {
      const r = stepDialWheel({ acc: 0, lastTime: 0 }, 0, -3, 1, 100);
      expect(r.steps).toBe(1);
    });
  });

  it('키보드 화살표·PageUp/Down·Home/End 입력을 허용 범위 안에서 처리한다', () => {
    const bounds = { minTenths: 700, maxTenths: 740 };
    expect(stepDialKey(715, 'ArrowRight', bounds)).toBe(716);
    expect(stepDialKey(715, 'ArrowLeft', bounds)).toBe(714);
    expect(stepDialKey(715, 'PageUp', bounds)).toBe(720);
    expect(stepDialKey(715, 'PageDown', bounds)).toBe(710);
    expect(stepDialKey(715, 'Home', bounds)).toBe(700);
    expect(stepDialKey(715, 'End', bounds)).toBe(740);
    expect(stepDialKey(1, 'ArrowLeft', bounds)).toBe(1);
    expect(stepDialKey(3999, 'ArrowRight', bounds)).toBe(3999);
    expect(stepDialKey(715, 'Enter', bounds)).toBeNull();
  });
});
