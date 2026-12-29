import type { Goal } from './types';

export const DIAL_CX = 150;
export const DIAL_CY = 150;
export const DIAL_R = 108;
export const DIAL_START_DEG = 135;
export const DIAL_SWEEP_DEG = 270;
export const DIAL_ARC_LENGTH = (DIAL_SWEEP_DEG / 360) * 2 * Math.PI * DIAL_R;
export const DIAL_SETTLE_DURATION_MS = 180;
export const DIAL_ENDSTOP_DURATION_MS = 170;
export const DIAL_ENDSTOP_BUMP_DEG = 2.0;
export const DIAL_WHEEL_STEP_PX = 80;
export const DIAL_WHEEL_IDLE_MS = 240;

export interface DialWheelState {
  acc: number;
  lastTime: number;
}

/** 마우스 휠·트랙패드 델타를 누적해 눈금(0.1kg) 단위 증감 횟수를 계산한다 */
export function stepDialWheel(
  state: DialWheelState,
  deltaX: number,
  deltaY: number,
  deltaMode: number,
  nowMs: number,
): { state: DialWheelState; steps: number } {
  const scale = deltaMode === 1 ? 32 : deltaMode === 2 ? 400 : 1;
  const raw = Math.abs(deltaY) >= Math.abs(deltaX) ? -deltaY : deltaX;
  const delta = Number.isFinite(raw) ? raw * scale : 0;
  if (delta === 0) return { state, steps: 0 };

  let acc = nowMs - state.lastTime > DIAL_WHEEL_IDLE_MS ? 0 : state.acc;
  if (acc !== 0 && Math.sign(delta) !== Math.sign(acc)) acc = 0;
  acc += delta;
  const steps = Math.trunc(acc / DIAL_WHEEL_STEP_PX) || 0;
  return {
    state: { acc: acc - steps * DIAL_WHEEL_STEP_PX, lastTime: nowMs },
    steps,
  };
}

export const DIAL_MIN_TENTHS = 1;
export const DIAL_MAX_TENTHS = 3999;

/** 다이얼 키보드 조작(화살표·PageUp/Down·Home/End)에 따른 다음 체중(0.1kg 단위)을 계산한다 */
export function stepDialKey(
  draftTenths: number,
  key: string,
  bounds?: { minTenths: number; maxTenths: number },
): number | null {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return Math.max(DIAL_MIN_TENTHS, draftTenths - 1);
    case 'ArrowRight':
    case 'ArrowUp':
      return Math.min(DIAL_MAX_TENTHS, draftTenths + 1);
    case 'PageUp':
      return Math.min(DIAL_MAX_TENTHS, draftTenths + 5);
    case 'PageDown':
      return Math.max(DIAL_MIN_TENTHS, draftTenths - 5);
    case 'Home':
      return Math.max(DIAL_MIN_TENTHS, Math.min(DIAL_MAX_TENTHS, bounds?.minTenths ?? DIAL_MIN_TENTHS));
    case 'End':
      return Math.max(DIAL_MIN_TENTHS, Math.min(DIAL_MAX_TENTHS, bounds?.maxTenths ?? DIAL_MAX_TENTHS));
    default:
      return null;
  }
}

export type DialGoalInput = Pick<Goal, 'baseWeightTenths' | 'targetKg'>;
export type DialOutOfRange = 'before-start' | 'past-target' | null;

export interface WeightDialState {
  hasArc: boolean;
  startKg: number | null;
  targetKg: number | null;
  rawProgress: number;
  progress: number;
  outOfRange: DialOutOfRange;
  endDeg: number;
}

export interface DialDragState {
  prevPointerDeg: number;
  arcDeg: number;
  moved: boolean;
}

export interface DialDragStep {
  state: DialDragState;
  progress: number;
}

export interface DialSettleSample {
  progress: number;
  done: boolean;
}

const EPS = 1e-9;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

/** 연속 진행률 [0, 1]을 다이얼 원호 위 SVG 각도(135°~405°)로 변환 */
export function progressToAngleDeg(progress: number): number {
  return DIAL_START_DEG + clamp01(progress) * DIAL_SWEEP_DEG;
}

/** 다이얼 원호 위 각도(deg)에 해당하는 SVG 좌표 */
export function polarOnDial(deg: number, r = DIAL_R): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return {
    x: DIAL_CX + r * Math.cos(rad),
    y: DIAL_CY + r * Math.sin(rad),
  };
}

/** 다이얼 중심 대비 포인터 좌표 (dx, dy)의 각도(deg, [-180, 180]) */
export function pointerAngleDeg(dx: number, dy: number): number {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return 0;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return deg === 0 ? 0 : deg;
}

/** 두 각도 사이의 최단 회전각 차이 (-180, 180] (시계 방향 양수) */
export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  if (!Number.isFinite(fromDeg) || !Number.isFinite(toDeg)) return 0;
  const raw = (((toDeg - fromDeg) % 360) + 360) % 360;
  const delta = raw > 180 ? raw - 360 : raw;
  return delta === 0 ? 0 : delta;
}

/** 포인터 각도(deg)를 135° 시작·시계 방향 270° 고리 기준 진행률 [0, 1]로 변환 */
export function angleDegToProgress(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const rel = (((deg - DIAL_START_DEG) % 360) + 360) % 360;
  if (rel <= DIAL_SWEEP_DEG) return rel / DIAL_SWEEP_DEG;
  const deadMid = DIAL_SWEEP_DEG + (360 - DIAL_SWEEP_DEG) / 2; // 315°
  return rel >= deadMid ? 0 : 1;
}

/** 다이얼 중심 대비 포인터 좌표 (dx, dy)를 진행률 [0, 1]로 변환 */
export function pointerToProgress(dx: number, dy: number): number {
  return angleDegToProgress(pointerAngleDeg(dx, dy));
}

/** 구슬 드래그 시작: 현재 진행률의 고리 각도와 누른 포인터 각도를 기억(값 변경 없음) */
export function startDialDrag(dx: number, dy: number, initialProgress: number): DialDragState {
  return {
    prevPointerDeg: pointerAngleDeg(dx, dy),
    arcDeg: clamp01(initialProgress) * DIAL_SWEEP_DEG,
    moved: false,
  };
}

/** 구슬 드래그 한 스텝: 직전 각도에서 움직인 만큼만 언클램프 누적해 양끝 점프를 방지 */
export function stepDialDrag(
  state: DialDragState,
  dx: number,
  dy: number,
  minMoveDeg = 0.4,
): DialDragStep {
  const nextDeg = pointerAngleDeg(dx, dy);
  const delta = shortestAngleDelta(state.prevPointerDeg, nextDeg);
  if (!state.moved && Math.abs(delta) < minMoveDeg) {
    return {
      state,
      progress: clamp01(state.arcDeg / DIAL_SWEEP_DEG),
    };
  }
  const arcDeg = state.arcDeg + delta;
  return {
    state: {
      prevPointerDeg: nextDeg,
      arcDeg,
      moved: true,
    },
    progress: clamp01(arcDeg / DIAL_SWEEP_DEG),
  };
}

/** 진행률 t ∈ [0, 1]을 시작~목표 체중 범위의 0.1kg 단위 체중으로 역산 */
export function progressToKg(startKg: number, targetKg: number, progress: number): number {
  const clamped = clamp01(progress);
  const raw = startKg + clamped * (targetKg - startKg);
  const rounded = Math.round(raw * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

/** 진행률 t ∈ [0, 1]을 유효 범위 [1, 3999]의 0.1kg 정수로 역산 */
export function progressToTenths(startKg: number, targetKg: number, progress: number): number {
  const kg = progressToKg(startKg, targetKg, progress);
  return Math.max(1, Math.min(3999, Math.round(kg * 10)));
}

/** 0.1kg 단위 체중(tenths)이 원호 위에서 정착할 목표 진행률 [0, 1] 계산 */
export function snappedProgressForTenths(goal: DialGoalInput | null | undefined, tenths: number): number {
  if (!Number.isFinite(tenths)) return 0;
  return computeWeightDial(goal, tenths / 10).progress;
}

/**
 * 0.1kg 눈금을 지날 때 아주 약한 걸림을 주는 시각 진행률 보정.
 * 눈금 정위치(k / stepCount)와 양끝(0, 1)에서는 원래 값과 완전히 일치하며,
 * 0.1kg 값 계산은 원본 progress를 그대로 쓰므로 값이 튀거나 늦어지지 않는다.
 */
export function applyDialDetent(progress: number, stepCount: number): number {
  const p = clamp01(progress);
  if (!Number.isFinite(stepCount) || stepCount < 2) return p;
  const stepDeg = DIAL_SWEEP_DEG / stepCount;
  const amp = Math.min(0.055, 0.9 / stepDeg);
  if (amp <= 0) return p;
  return clamp01(p - (amp * Math.sin(2 * Math.PI * p * stepCount)) / stepCount);
}

/**
 * 홈의 양 끝(0 또는 1)에 닿았을 때 딱 멈추며 안쪽으로 작게 되튀는 각도(deg).
 * side: 'start'는 시작 끝(135°), 'end'는 목표 끝(405°)에서 안쪽으로 1회 되틴다.
 */
export function evalDialEndstopBumpDeg(
  side: 'start' | 'end',
  elapsedMs: number,
  durationMs = DIAL_ENDSTOP_DURATION_MS,
): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || elapsedMs >= durationMs) return 0;
  const t = elapsedMs / durationMs;
  const pulse = Math.sin(Math.PI * Math.pow(t, 0.7)) * (1 - t);
  const mag = DIAL_ENDSTOP_BUMP_DEG * (pulse / 0.56);
  return side === 'start' ? mag : -mag;
}

/** 튕김과 오버슈트 없는 ease-out cubic 곡선 */
export function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - (1 - c) ** 3;
}

/** 경과 시간(ms) 기반 원호 진행률 보간 (주사율 60Hz/120Hz 독립, 튕김 없음) */
export function interpolateDialProgress(
  fromProgress: number,
  toProgress: number,
  elapsedMs: number,
  durationMs = DIAL_SETTLE_DURATION_MS,
): DialSettleSample {
  const from = clamp01(fromProgress);
  const to = clamp01(toProgress);
  if (!Number.isFinite(durationMs) || durationMs <= 0 || Math.abs(to - from) <= EPS) {
    return { progress: to, done: true };
  }
  const safeElapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : durationMs;
  if (safeElapsed >= durationMs) {
    return { progress: to, done: true };
  }
  const eased = easeOutCubic(safeElapsed / durationMs);
  return {
    progress: clamp01(from + (to - from) * eased),
    done: false,
  };
}

/** 목표(시작/목표 체중)와 현재 체중으로 다이얼 고리 진행률·범위 밖 상태 계산 */
export function computeWeightDial(
  goal: DialGoalInput | null | undefined,
  kg: number | null | undefined,
): WeightDialState {
  const empty: WeightDialState = {
    hasArc: false,
    startKg: null,
    targetKg: null,
    rawProgress: 0,
    progress: 0,
    outOfRange: null,
    endDeg: DIAL_START_DEG,
  };
  if (!goal) return empty;

  const startKg = goal.baseWeightTenths / 10;
  const targetKg = goal.targetKg;
  if (!Number.isFinite(startKg) || !Number.isFinite(targetKg) || startKg <= 0 || targetKg <= 0) {
    return empty;
  }

  // 부동소수점 오차(예: 70.1 - 70.0 = 0.09999999999999432)로 0.1kg 차이가 누락되지 않도록 0.1kg 단위로 판정
  const diffTenths = Math.round(Math.abs(targetKg - startKg) * 10);
  if (diffTenths < 1) {
    return empty;
  }

  if (kg == null || !Number.isFinite(kg)) {
    return {
      hasArc: true,
      startKg,
      targetKg,
      rawProgress: 0,
      progress: 0,
      outOfRange: null,
      endDeg: DIAL_START_DEG,
    };
  }

  const raw = (kg - startKg) / (targetKg - startKg);
  const outOfRange: DialOutOfRange = raw < -EPS ? 'before-start' : raw > 1 + EPS ? 'past-target' : null;
  const rawProgress = Math.abs(raw) < EPS ? 0 : Math.abs(raw - 1) < EPS ? 1 : raw;
  const progress = Math.max(0, Math.min(1, rawProgress));
  return {
    hasArc: true,
    startKg,
    targetKg,
    rawProgress,
    progress,
    outOfRange,
    endDeg: DIAL_START_DEG + progress * DIAL_SWEEP_DEG,
  };
}
