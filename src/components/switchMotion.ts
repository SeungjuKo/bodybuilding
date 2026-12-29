/* Adapted from Bevel (Copyright (c) 2026 the Bevel authors, MIT License). */

export const SWITCH_TRAVEL_PX = 22;
export const SWITCH_DRAG_THRESHOLD_PX = 4;
export const SWITCH_TOGGLE_DURATION_MS = 260;
export const SWITCH_CLICK_SUPPRESS_MS = 350;

export function shouldSuppressSwitchClick(suppressUntilMs: number, nowMs: number): boolean {
  return suppressUntilMs > 0 && nowMs < suppressUntilMs;
}

export type SwitchGestureAxis = 'pending' | 'horizontal' | 'vertical';

/**
 * 스위치 포인터 이동 방향을 판정한다.
 * 세로 스크롤(|dy| > |dx|)이면 수평 드래그로 진입하지 않는다.
 */
export function classifySwitchGesture(
  dx: number,
  dy: number,
  thresholdPx = SWITCH_DRAG_THRESHOLD_PX,
): SwitchGestureAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < thresholdPx && absY < thresholdPx) return 'pending';
  return absY > absX ? 'vertical' : 'horizontal';
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

/**
 * 스위치 가운데를 넘을 때 걸리는 저항 곡선.
 * 0.5 이전에서는 손가락보다 약간 뒤처져 저항감을 주고, 0.5를 넘으면 반대쪽으로 넘어간다.
 */
export function applySwitchResistance(u: number): number {
  const c = clamp01(u);
  return c - 0.08 * Math.sin(2 * Math.PI * c);
}

/**
 * 드래그 종료 시 최종 켜짐/꺼짐 판정.
 * 시작 상태에서 가운데(0.5)를 넘겨야 전환되고, 넘기지 못하면 원래 상태로 돌아간다.
 */
export function commitSwitchDrag(startedChecked: boolean, rawRatio: number): boolean {
  const u = clamp01(rawRatio);
  return startedChecked ? u >= 0.5 : u > 0.5;
}

/**
 * 클릭/키보드 전환 시 진행도(0..1)에 따른 시각 위치(0..1, 도착 시 작은 되튐 포함).
 * - 전반부(0..0.42): 가운데 저항을 이기며 서서히 가속
 * - 중반부(0.42..0.72): 가운데를 넘어 반대편 벽으로 빠르게 이동
 * - 후반부(0.72..1.0): 도착 후 한 번 작게 되튀며 안착
 */
export function evalSwitchToggleProgress(t: number): number {
  const c = clamp01(t);
  if (c < 0.42) {
    const p = c / 0.42;
    return 0.44 * p * p;
  }
  if (c < 0.72) {
    const p = (c - 0.42) / 0.30;
    const ease = 1 - (1 - p) * (1 - p);
    return 0.44 + 0.635 * ease; // 최고 1.075까지 살짝 넘김
  }
  const p = (c - 0.72) / 0.28;
  // 1.075 -> 0.988 -> 1.0으로 한 번 작게 되튀고 안착
  return 1 + 0.075 * Math.cos(Math.PI * 1.15 * p) * (1 - p);
}

/**
 * 드래그 복귀/정착용 감쇠 스프링 한 스텝 (semi-implicit Euler).
 */
export function stepSwitchSpring(
  pos: number,
  vel: number,
  target: number,
  dtSec: number,
  stiffness = 430,
  damping = 25,
): { pos: number; vel: number; settled: boolean } {
  const dt = Math.min(0.05, Math.max(0.001, dtSec));
  const substeps = Math.max(1, Math.min(8, Math.ceil(dt / (1 / 240))));
  const h = dt / substeps;
  let x = pos;
  let v = vel;
  for (let i = 0; i < substeps; i++) {
    const a = stiffness * (target - x) - damping * v;
    v += a * h;
    x += v * h;
  }
  // 홈 끝을 지나치게 뚫지 않도록 작은 되튐 범위(-0.08..1.08)로 제한
  x = Math.max(-0.08, Math.min(1.08, x));
  const settled = Math.abs(target - x) < 0.002 && Math.abs(v) < 0.02;
  return settled ? { pos: target, vel: 0, settled: true } : { pos: x, vel: v, settled: false };
}
