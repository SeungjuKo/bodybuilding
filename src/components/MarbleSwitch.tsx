/* Adapted from Bevel ToggleLever (Copyright (c) 2026 the Bevel authors, MIT License). */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { wakePressSound } from '../pressSound';
import {
  applySwitchResistance,
  classifySwitchGesture,
  commitSwitchDrag,
  evalSwitchToggleProgress,
  shouldSuppressSwitchClick,
  stepSwitchSpring,
  SWITCH_CLICK_SUPPRESS_MS,
  SWITCH_TOGGLE_DURATION_MS,
  SWITCH_TRAVEL_PX,
  type SwitchGestureAxis,
} from './switchMotion';

export interface MarbleSwitchProps {
  checked: boolean;
  onCheckedChange: (next: boolean) => void | Promise<unknown>;
  label: ReactNode;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * 대리석 홈 안을 미끄러지는 물리 스위치.
 * - 진짜 <input type="checkbox" role="switch"> 유지
 * - 손가락으로 끌어서 넘길 수 있고, 가운데를 못 넘기면 되돌아옴
 * - 비동기 저장 실패(또는 값 미변경) 시 원래 위치로 되돌림
 * - 색뿐 아니라 트랙 내 각인(I/O)과 옆 표시등으로도 켜짐 구분 가능
 */
export function MarbleSwitch({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  className,
  style,
}: MarbleSwitchProps) {
  const [pendingTarget, setPendingTarget] = useState<boolean | null>(null);
  const [pressed, setPressed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const effectiveChecked = pendingTarget ?? checked;
  const isDisabled = disabled || pendingTarget !== null;

  const trackRef = useRef<HTMLSpanElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const posRef = useRef(effectiveChecked ? 1 : 0);
  const velRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const prevEffectiveRef = useRef(effectiveChecked);
  const mountedRef = useRef(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPos: number;
    startedChecked: boolean;
    rawRatio: number;
    axis: SwitchGestureAxis;
    moved: boolean;
  } | null>(null);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);
  const suppressUntilRef = useRef(0);
  const latestCheckedRef = useRef(checked);
  latestCheckedRef.current = checked;

  const stopAnim = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const paintPosition = useCallback((pos: number) => {
    posRef.current = pos;
    const track = trackRef.current;
    if (!track) return;
    const clamped = Math.max(0, Math.min(1, pos));
    track.style.setProperty('--switch-x', `${(pos * SWITCH_TRAVEL_PX).toFixed(2)}px`);
    track.style.setProperty('--switch-p', clamped.toFixed(3));
  }, []);

  const animateToggle = useCallback(
    (fromPos: number, toChecked: boolean) => {
      stopAnim();
      const target = toChecked ? 1 : 0;
      if (prefersReducedMotion() || Math.abs(target - fromPos) < 0.002) {
        velRef.current = 0;
        paintPosition(target);
        return;
      }

      const startAt = performance.now();
      const span = target - fromPos;
      const tick = (now: number) => {
        const elapsed = Math.max(0, now - startAt);
        const t = Math.min(1, elapsed / SWITCH_TOGGLE_DURATION_MS);
        const eased = evalSwitchToggleProgress(t);
        const pos = fromPos + span * eased;
        paintPosition(pos);
        if (t >= 1) {
          rafRef.current = null;
          velRef.current = 0;
          paintPosition(target);
          return;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [paintPosition, stopAnim],
  );

  const animateSpringTo = useCallback(
    (toChecked: boolean) => {
      stopAnim();
      const target = toChecked ? 1 : 0;
      if (prefersReducedMotion() || Math.abs(target - posRef.current) < 0.002) {
        velRef.current = 0;
        paintPosition(target);
        return;
      }
      let last = performance.now();
      const tick = (now: number) => {
        const dt = (now - last) / 1000;
        last = now;
        const step = stepSwitchSpring(posRef.current, velRef.current, target, dt);
        velRef.current = step.vel;
        paintPosition(step.pos);
        if (step.settled) {
          rafRef.current = null;
          return;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [paintPosition, stopAnim],
  );

  useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      paintPosition(effectiveChecked ? 1 : 0);
      prevEffectiveRef.current = effectiveChecked;
      return;
    }
    if (dragRef.current?.moved) {
      prevEffectiveRef.current = effectiveChecked;
      return;
    }
    if (prevEffectiveRef.current !== effectiveChecked) {
      prevEffectiveRef.current = effectiveChecked;
      animateToggle(posRef.current, effectiveChecked);
    }
  }, [animateToggle, effectiveChecked, paintPosition]);

  useEffect(
    () => () => {
      stopAnim();
      cleanupDragListenersRef.current?.();
      cleanupDragListenersRef.current = null;
    },
    [stopAnim],
  );

  const commitChange = useCallback(
    (next: boolean) => {
      if (isDisabled || next === effectiveChecked) return;
      setPendingTarget(next);
      try {
        const res = onCheckedChange(next);
        if (res && typeof (res as Promise<unknown>).then === 'function') {
          void (res as Promise<unknown>).then(
            () => {
              setPendingTarget((cur) => (cur === next ? null : cur));
            },
            () => {
              setPendingTarget((cur) => (cur === next ? null : cur));
            },
          );
        } else {
          setPendingTarget(null);
        }
      } catch {
        setPendingTarget(null);
      }
    },
    [isDisabled, effectiveChecked, onCheckedChange],
  );

  const finishDrag = useCallback(
    (pointerId: number, cancelled: boolean) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== pointerId) return;
      dragRef.current = null;
      cleanupDragListenersRef.current?.();
      cleanupDragListenersRef.current = null;
      setPressed(false);
      setDragging(false);

      if (d.axis === 'vertical') {
        suppressUntilRef.current = performance.now() + SWITCH_CLICK_SUPPRESS_MS;
        return;
      }

      if (!d.moved) return;

      suppressUntilRef.current = performance.now() + SWITCH_CLICK_SUPPRESS_MS;

      if (cancelled) {
        animateSpringTo(d.startedChecked);
        return;
      }

      const next = commitSwitchDrag(d.startedChecked, d.rawRatio);
      wakePressSound();
      if (next !== d.startedChecked) {
        prevEffectiveRef.current = next;
        animateSpringTo(next);
        commitChange(next);
      } else {
        animateSpringTo(d.startedChecked);
      }
    },
    [animateSpringTo, commitChange],
  );

  function onControlPointerDown(e: PointerEvent<HTMLSpanElement>) {
    if (isDisabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    suppressUntilRef.current = 0;
    stopAnim();
    velRef.current = 0;
    cleanupDragListenersRef.current?.();
    const startPos = effectiveChecked ? 1 : 0;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPos,
      startedChecked: effectiveChecked,
      rawRatio: startPos,
      axis: 'pending',
      moved: false,
    };
    setPressed(true);

    const onMove = (ev: globalThis.PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== ev.pointerId) return;
      if (d.axis === 'vertical') return;

      const dx = ev.clientX - d.startX;
      const dy = ev.clientY - d.startY;
      if (d.axis === 'pending') {
        const axis = classifySwitchGesture(dx, dy);
        if (axis === 'pending') return;
        d.axis = axis;
        if (axis === 'vertical') {
          setPressed(false);
          return;
        }
        d.moved = true;
        setDragging(true);
      }

      const rawRatio = Math.max(0, Math.min(1, d.startPos + dx / SWITCH_TRAVEL_PX));
      d.rawRatio = rawRatio;
      const visual = prefersReducedMotion() ? rawRatio : applySwitchResistance(rawRatio);
      paintPosition(visual);
    };
    const onUp = (ev: globalThis.PointerEvent) => finishDrag(ev.pointerId, false);
    const onCancel = (ev: globalThis.PointerEvent) => finishDrag(ev.pointerId, true);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    cleanupDragListenersRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }

  return (
    <label
      className={className ? `switch-row ${className}` : 'switch-row'}
      style={style}
      data-checked={effectiveChecked ? 'true' : 'false'}
      data-pressed={pressed ? 'true' : 'false'}
      data-dragging={dragging ? 'true' : 'false'}
      data-disabled={isDisabled ? 'true' : undefined}
      onClick={(e) => {
        if (shouldSuppressSwitchClick(suppressUntilRef.current, performance.now())) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <span
        className="switch-control"
        onPointerDown={onControlPointerDown}
      >
        <input
          ref={inputRef}
          type="checkbox"
          role="switch"
          className="switch-input"
          checked={effectiveChecked}
          disabled={disabled}
          // 저장 중에 disabled를 쓰면 키보드 초점이 사라진다
          aria-disabled={isDisabled || undefined}
          onClick={(e) => {
            if (shouldSuppressSwitchClick(suppressUntilRef.current, performance.now())) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onChange={(e) => {
            if (shouldSuppressSwitchClick(suppressUntilRef.current, performance.now())) {
              e.preventDefault();
              return;
            }
            commitChange(e.target.checked);
          }}
        />
        <span ref={trackRef} className="switch-track" aria-hidden="true">
          <span className="switch-legend switch-legend-on">I</span>
          <span className="switch-legend switch-legend-off">O</span>
          <span className="switch-knob" />
        </span>
        <span className="switch-lamp" aria-hidden="true" />
      </span>
      <span className="switch-label">{label}</span>
    </label>
  );
}
