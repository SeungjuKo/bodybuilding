import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DIAL_ARC_LENGTH,
  DIAL_ENDSTOP_DURATION_MS,
  DIAL_R,
  DIAL_SETTLE_DURATION_MS,
  DIAL_START_DEG,
  DIAL_SWEEP_DEG,
  evalDialEndstopBumpDeg,
  interpolateDialProgress,
  polarOnDial,
  progressToAngleDeg,
} from '../../domain/weightDial';
import { createRollingBall } from '../../rollingBall';
import { playRoll } from '../../rollSound';

interface UseDialBallOptions {
  hasArc: boolean;
  progress: number;
  readOnly: boolean;
  isDraggingRef: React.RefObject<boolean>;
  onResetDrag: () => void;
}

/** 체중 다이얼의 돌구슬 캔버스, 호 채움 마스크, 안착·끝단 튕김 애니메이션을 관리한다. */
export function useDialBall({
  hasArc,
  progress,
  readOnly,
  isDraggingRef,
  onResetDrag,
}: UseDialBallOptions) {
  const knobRef = useRef<SVGGElement | null>(null);
  const arcFillGroupRef = useRef<SVGGElement | null>(null);
  const arcGlowGroupRef = useRef<SVGGElement | null>(null);
  const arcFillMaskPathRef = useRef<SVGPathElement | null>(null);
  const arcGlowMaskPathRef = useRef<SVGPathElement | null>(null);
  const ballCanvasRef = useRef<HTMLCanvasElement>(null);
  const ballRef = useRef<ReturnType<typeof createRollingBall> | null>(null);
  const [ballReady, setBallReady] = useState(false);

  const settleRafRef = useRef<number | null>(null);
  const settleStartTimeRef = useRef<number | null>(null);
  const settleFromRef = useRef(0);
  const endstopRafRef = useRef<number | null>(null);
  const endstopBumpRef = useRef<{ side: 'start' | 'end'; startTime: number } | null>(null);

  const visualProgressRef = useRef(hasArc ? progress : 0);
  const settleTargetRef = useRef(hasArc ? progress : 0);
  const didMountRef = useRef(false);
  const prevHasArcRef = useRef(hasArc);
  const prevReadOnlyRef = useRef(readOnly);

  function cancelSettleAnimation() {
    if (settleRafRef.current != null) {
      cancelAnimationFrame(settleRafRef.current);
      settleRafRef.current = null;
    }
    settleStartTimeRef.current = null;
  }

  function cancelEndstopBump() {
    if (endstopRafRef.current != null) {
      cancelAnimationFrame(endstopRafRef.current);
      endstopRafRef.current = null;
    }
    endstopBumpRef.current = null;
  }

  function placeKnobVisual(nextProgress: number, degBump = 0) {
    if (!knobRef.current) return;
    const baseDeg = progressToAngleDeg(nextProgress);
    const deg = Math.max(DIAL_START_DEG, Math.min(DIAL_START_DEG + DIAL_SWEEP_DEG, baseDeg + degBump));
    const pos = polarOnDial(deg);
    knobRef.current.style.transform = `translate3d(${pos.x.toFixed(3)}px, ${pos.y.toFixed(3)}px, 0)`;
    ballRef.current?.place(pos.x, pos.y, deg);
  }

  function applyDialVisual(nextProgress: number, rolling = false) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(nextProgress) ? nextProgress : 0));
    if (rolling) {
      const moved = Math.abs(clamped - visualProgressRef.current);
      playRoll(moved * DIAL_ARC_LENGTH, moved > 0 && (clamped === 0 || clamped === 1));
    }
    visualProgressRef.current = clamped;

    const bump = endstopBumpRef.current
      ? evalDialEndstopBumpDeg(endstopBumpRef.current.side, performance.now() - endstopBumpRef.current.startTime)
      : 0;
    placeKnobVisual(clamped, bump);

    const showFill = clamped > 0.0005;
    if (arcFillGroupRef.current) {
      arcFillGroupRef.current.style.display = showFill ? '' : 'none';
    }
    if (arcGlowGroupRef.current) {
      arcGlowGroupRef.current.style.display = showFill ? '' : 'none';
    }
    if (showFill) {
      const dashOffset = (1000 * (1 - clamped)).toFixed(3);
      arcFillMaskPathRef.current?.setAttribute('stroke-dashoffset', dashOffset);
      arcGlowMaskPathRef.current?.setAttribute('stroke-dashoffset', dashOffset);
    }
  }

  function triggerEndstopBump(side: 'start' | 'end') {
    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
    if (reduceMotion) return;
    cancelEndstopBump();
    const startTime = performance.now();
    endstopBumpRef.current = { side, startTime };
    const tick = () => {
      const active = endstopBumpRef.current;
      if (!active || active.startTime !== startTime) return;
      const elapsed = performance.now() - startTime;
      const bump = evalDialEndstopBumpDeg(side, elapsed);
      placeKnobVisual(visualProgressRef.current, bump);
      if (elapsed >= DIAL_ENDSTOP_DURATION_MS) {
        endstopBumpRef.current = null;
        endstopRafRef.current = null;
        placeKnobVisual(visualProgressRef.current, 0);
        return;
      }
      endstopRafRef.current = requestAnimationFrame(tick);
    };
    endstopRafRef.current = requestAnimationFrame(tick);
  }

  function animateToProgress(targetProgress: number) {
    const clampedTarget = Math.max(0, Math.min(1, Number.isFinite(targetProgress) ? targetProgress : 0));
    settleTargetRef.current = clampedTarget;

    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

    if (reduceMotion || Math.abs(visualProgressRef.current - clampedTarget) <= 1e-4) {
      cancelSettleAnimation();
      applyDialVisual(clampedTarget);
      return;
    }

    cancelSettleAnimation();
    settleFromRef.current = visualProgressRef.current;
    const startTime = performance.now();
    settleStartTimeRef.current = startTime;

    const tick = () => {
      if (settleStartTimeRef.current !== startTime) return;
      const elapsed = Math.max(0, performance.now() - startTime);
      const { progress: next, done } = interpolateDialProgress(
        settleFromRef.current,
        clampedTarget,
        elapsed,
        DIAL_SETTLE_DURATION_MS,
      );
      applyDialVisual(next, true);
      if (done) {
        settleRafRef.current = null;
        settleStartTimeRef.current = null;
        return;
      }
      settleRafRef.current = requestAnimationFrame(tick);
    };

    settleRafRef.current = requestAnimationFrame(tick);
  }

  useLayoutEffect(() => {
    const hadArc = prevHasArcRef.current;
    const wasReadOnly = prevReadOnlyRef.current;
    prevHasArcRef.current = hasArc;
    prevReadOnlyRef.current = readOnly;

    if (!hasArc) {
      onResetDrag();
      cancelSettleAnimation();
      visualProgressRef.current = 0;
      settleTargetRef.current = 0;
      didMountRef.current = true;
      return;
    }

    if (!didMountRef.current || !hadArc || wasReadOnly !== readOnly) {
      didMountRef.current = true;
      if (wasReadOnly !== readOnly && readOnly) {
        onResetDrag();
      }
      cancelSettleAnimation();
      settleTargetRef.current = progress;
      applyDialVisual(progress);
      return;
    }

    if (isDraggingRef.current) return;

    if (
      Math.abs(settleTargetRef.current - progress) > 1e-6 ||
      (settleRafRef.current == null && Math.abs(visualProgressRef.current - progress) > 1e-4)
    ) {
      animateToProgress(progress);
    }
  }, [hasArc, progress, readOnly]);

  useEffect(() => {
    return () => {
      cancelSettleAnimation();
      cancelEndstopBump();
    };
  }, []);

  // 돌 이미지가 준비되면 납작한 SVG 구슬 대신 굴러가는 구슬을 보인다
  useEffect(() => {
    const canvas = ballCanvasRef.current;
    if (!canvas || readOnly || !hasArc) return;
    const ball = createRollingBall(canvas, DIAL_R, () => setBallReady(true));
    ballRef.current = ball;
    applyDialVisual(visualProgressRef.current);
    return () => {
      ball.destroy();
      ballRef.current = null;
      setBallReady(false);
    };
  }, [hasArc, readOnly]);

  return {
    knobRef,
    arcFillGroupRef,
    arcGlowGroupRef,
    arcFillMaskPathRef,
    arcGlowMaskPathRef,
    ballCanvasRef,
    ballReady,
    visualProgressRef,
    applyDialVisual,
    animateToProgress,
    cancelSettleAnimation,
    cancelEndstopBump,
    triggerEndstopBump,
  };
}
