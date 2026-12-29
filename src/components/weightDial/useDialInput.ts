import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Goal } from '../../domain/types';
import {
  applyDialDetent,
  progressToTenths,
  snappedProgressForTenths,
  startDialDrag,
  stepDialDrag,
  stepDialKey,
  stepDialWheel,
  type DialDragState,
  type DialWheelState,
} from '../../domain/weightDial';
import { wakePressSound } from '../../pressSound';

interface UseDialInputOptions {
  hasArc: boolean;
  startKg: number | null;
  targetKg: number | null;
  goal: Goal | null;
  readOnly: boolean;
  isTyping: boolean;
  draftRef: React.RefObject<number>;
  setDraft: React.Dispatch<React.SetStateAction<number>>;
  knobRef: React.RefObject<SVGGElement | null>;
  visualProgressRef: React.RefObject<number>;
  applyDialVisual: (progress: number, rolling?: boolean) => void;
  animateToProgress: (targetProgress: number) => void;
  cancelSettleAnimation: () => void;
  cancelEndstopBump: () => void;
  triggerEndstopBump: (side: 'start' | 'end') => void;
}

/** 체중 다이얼의 포인터 끌기, 마우스 휠, 키보드 화살표 조작을 처리한다. */
export function useDialInput({
  hasArc,
  startKg,
  targetKg,
  goal,
  readOnly,
  isTyping,
  draftRef,
  setDraft,
  knobRef,
  visualProgressRef,
  applyDialVisual,
  animateToProgress,
  cancelSettleAnimation,
  cancelEndstopBump,
  triggerEndstopBump,
}: UseDialInputOptions) {
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const bezelRef = useRef<HTMLDivElement | null>(null);
  const wheelRef = useRef<DialWheelState>({ acc: 0, lastTime: 0 });
  const dragRef = useRef<DialDragState | null>(null);
  const isDraggingRef = useRef(false);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragProgressRef = useRef<number | null>(null);
  const endstopSideRef = useRef<'start' | 'end' | null>(null);
  const svgCenterRef = useRef<{ x: number; y: number } | null>(null);

  const dialStepCount = hasArc && startKg != null && targetKg != null
    ? Math.max(1, Math.round(Math.abs(targetKg - startKg) * 10))
    : 0;
  const dialStepCountRef = useRef(dialStepCount);
  dialStepCountRef.current = dialStepCount;
  const dialRangeRef = useRef<{ startKg: number; targetKg: number } | null>(null);
  dialRangeRef.current = hasArc && startKg != null && targetKg != null
    ? { startKg, targetKg }
    : null;

  const cancelDragFrame = useCallback(() => {
    if (dragRafRef.current != null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    pendingDragProgressRef.current = null;
  }, []);

  const resetDrag = useCallback(() => {
    isDraggingRef.current = false;
    dragRef.current = null;
    cancelDragFrame();
    setDragging(false);
  }, [cancelDragFrame]);

  function commitDragProgress(progress: number) {
    if (progress <= 0) {
      if (endstopSideRef.current !== 'start') {
        endstopSideRef.current = 'start';
        triggerEndstopBump('start');
      }
    } else if (progress >= 1) {
      if (endstopSideRef.current !== 'end') {
        endstopSideRef.current = 'end';
        triggerEndstopBump('end');
      }
    } else {
      endstopSideRef.current = null;
    }

    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
    const visual = reduceMotion ? progress : applyDialDetent(progress, dialStepCountRef.current);
    applyDialVisual(visual, true);
    const range = dialRangeRef.current;
    if (!range) return;
    const nextTenths = progressToTenths(range.startKg, range.targetKg, progress);
    if (nextTenths !== draftRef.current) {
      draftRef.current = nextTenths;
      setDraft(nextTenths);
    }
  }

  useEffect(() => {
    return () => {
      cancelDragFrame();
    };
  }, [cancelDragFrame]);

  // iOS Safari에서 SVG <g>의 touch-action: none만으로는 세로 드래그 시 페이지 스크롤이 같이 움직일 수 있어
  // 구슬 요소에 passive: false 네이티브 터치 리스너를 직접 등록해 스크롤을 차단하고, 다이얼 밖 스크롤은 그대로 둔다.
  useEffect(() => {
    const el = knobRef.current;
    if (!el || readOnly || !hasArc) return;
    const preventTouch = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('touchstart', preventTouch, { passive: false });
    el.addEventListener('touchmove', preventTouch, { passive: false });
    return () => {
      el.removeEventListener('touchstart', preventTouch);
      el.removeEventListener('touchmove', preventTouch);
    };
  }, [hasArc, readOnly, knobRef]);

  // 다이얼 위 마우스 휠·트랙패드: 두 손가락 확대(ctrlKey)는 그대로 두고 원형 다이얼 안의 휠만 눈금 단위로 처리한다
  useEffect(() => {
    const bezel = bezelRef.current;
    wheelRef.current = { acc: 0, lastTime: 0 };
    if (!bezel || readOnly || !hasArc || isTyping) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || isDraggingRef.current) return;
      const rect = bezel.getBoundingClientRect();
      const r = rect.width / 2;
      if (!(r > 0)) return;
      const dx = e.clientX - (rect.left + r);
      const dy = e.clientY - (rect.top + rect.height / 2);
      if (dx * dx + dy * dy > r * r) return;
      e.preventDefault();
      const next = stepDialWheel(wheelRef.current, e.deltaX, e.deltaY, e.deltaMode, performance.now());
      wheelRef.current = next.state;
      if (next.steps !== 0) {
        wakePressSound();
        setDraft((d) => Math.max(1, Math.min(3999, d + next.steps)));
      }
    };
    bezel.addEventListener('wheel', onWheel, { passive: false });
    return () => bezel.removeEventListener('wheel', onWheel);
  }, [hasArc, readOnly, isTyping, setDraft]);

  function readSvgCenter(): { x: number; y: number } | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  }

  function pointerOffsetFromSvg(clientX: number, clientY: number): { dx: number; dy: number } | null {
    const center = svgCenterRef.current ?? readSvgCenter();
    if (!center) return null;
    return {
      dx: clientX - center.x,
      dy: clientY - center.y,
    };
  }

  function onKnobPointerDown(e: PointerEvent<SVGGElement>) {
    if (readOnly || !hasArc) return;
    const center = readSvgCenter();
    if (!center) return;
    svgCenterRef.current = center;
    const offset = { dx: e.clientX - center.x, dy: e.clientY - center.y };
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 일부 환경에서 pointerId 캡처 미지원 시 무시 */
    }
    cancelSettleAnimation();
    cancelDragFrame();
    cancelEndstopBump();
    endstopSideRef.current = visualProgressRef.current <= 0 ? 'start' : visualProgressRef.current >= 1 ? 'end' : null;
    dragRef.current = startDialDrag(offset.dx, offset.dy, visualProgressRef.current);
    isDraggingRef.current = true;
    setDragging(true);
  }

  function onKnobPointerMove(e: PointerEvent<SVGGElement>) {
    if (!isDraggingRef.current || !dragRef.current || !hasArc) return;
    const offset = pointerOffsetFromSvg(e.clientX, e.clientY);
    if (!offset) return;
    e.preventDefault();
    const { state, progress } = stepDialDrag(dragRef.current, offset.dx, offset.dy);
    dragRef.current = state;
    if (!state.moved) return;
    pendingDragProgressRef.current = progress;
    if (dragRafRef.current == null) {
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = null;
        if (!isDraggingRef.current) return;
        const pending = pendingDragProgressRef.current;
        if (pending == null) return;
        pendingDragProgressRef.current = null;
        commitDragProgress(pending);
      });
    }
  }

  function stopKnobDrag(e: PointerEvent<SVGGElement>) {
    if (!isDraggingRef.current && !dragRef.current) return;
    const wasMoved = Boolean(dragRef.current?.moved);
    if (dragRafRef.current != null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    const pending = pendingDragProgressRef.current;
    pendingDragProgressRef.current = null;
    if (pending != null) {
      commitDragProgress(pending);
    }
    dragRef.current = null;
    isDraggingRef.current = false;
    wakePressSound(); // 앱을 켜고 구슬부터 굴린 경우, 손을 뗄 때 소리 장치를 연다
    svgCenterRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const targetProgress = snappedProgressForTenths(goal, draftRef.current);
    if (wasMoved || Math.abs(visualProgressRef.current - targetProgress) > 1e-4) {
      animateToProgress(targetProgress);
    }
  }

  const sliderBounds = hasArc && startKg != null && targetKg != null
    ? {
        minTenths: Math.round(Math.min(startKg, targetKg) * 10),
        maxTenths: Math.round(Math.max(startKg, targetKg) * 10),
      }
    : undefined;

  function onDialKeyDown(e: KeyboardEvent<SVGSVGElement>) {
    if (readOnly || !hasArc) return;
    const next = stepDialKey(draftRef.current, e.key, sliderBounds);
    if (next == null) return;
    e.preventDefault();
    setDraft(next);
  }

  return {
    svgRef,
    bezelRef,
    dragging,
    isDraggingRef,
    resetDrag,
    onKnobPointerDown,
    onKnobPointerMove,
    stopKnobDrag,
    onDialKeyDown,
  };
}
