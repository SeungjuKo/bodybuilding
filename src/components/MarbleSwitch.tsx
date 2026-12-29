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
  commitSwitchDrag,
  evalSwitchToggleProgress,
  stepSwitchSpring,
  SWITCH_DRAG_THRESHOLD_PX,
  SWITCH_TOGGLE_DURATION_MS,
  SWITCH_TRAVEL_PX,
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
    startPos: number;
    startedChecked: boolean;
    rawRatio: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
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

  useEffect(() => () => stopAnim(), [stopAnim]);

  const commitChange = useCallback(
    (next: boolean) => {
      if (disabled || next === effectiveChecked) return;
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
    [disabled, effectiveChecked, onCheckedChange],
  );

  function onControlPointerDown(e: PointerEvent<HTMLSpanElement>) {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stopAnim();
    velRef.current = 0;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 일부 환경에서 pointerCapture 미지원 시 무시 */
    }
    const startPos = effectiveChecked ? 1 : 0;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startPos,
      startedChecked: effectiveChecked,
      rawRatio: startPos,
      moved: false,
    };
    setPressed(true);
  }

  function onControlPointerMove(e: PointerEvent<HTMLSpanElement>) {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) >= SWITCH_DRAG_THRESHOLD_PX) {
      d.moved = true;
      setDragging(true);
    }
    if (!d.moved) return;
    const rawRatio = Math.max(0, Math.min(1, d.startPos + dx / SWITCH_TRAVEL_PX));
    d.rawRatio = rawRatio;
    const visual = prefersReducedMotion() ? rawRatio : applySwitchResistance(rawRatio);
    paintPosition(visual);
  }

  function finishDrag(e: PointerEvent<HTMLSpanElement>, cancelled: boolean) {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setPressed(false);
    setDragging(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!d.moved) return;

    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);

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
  }

  return (
    <label
      className={className ? `switch-row ${className}` : 'switch-row'}
      style={style}
      data-checked={effectiveChecked ? 'true' : 'false'}
      data-pressed={pressed ? 'true' : 'false'}
      data-dragging={dragging ? 'true' : 'false'}
      data-disabled={disabled ? 'true' : undefined}
    >
      <span
        className="switch-control"
        onPointerDown={onControlPointerDown}
        onPointerMove={onControlPointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
      >
        <input
          ref={inputRef}
          type="checkbox"
          role="switch"
          className="switch-input"
          checked={effectiveChecked}
          disabled={disabled}
          onClick={(e) => {
            if (suppressClickRef.current) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onChange={(e) => {
            if (suppressClickRef.current) {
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
