import { useCallback, useEffect, useRef, useState } from 'react';
import type { MorphDriver } from '../morph';
import { MORPH_STATIC_PATHS, type MorphIconName } from './morphPaths';

type MorphModule = typeof import('../morph');

let morphMod: MorphModule | null = null;
let morphPromise: Promise<MorphModule | null> | null = null;
let idleScheduled = false;

function loadMorphModule(): Promise<MorphModule | null> {
  if (!morphPromise) {
    morphPromise = import('../morph')
      .then((m) => {
        morphMod = m;
        return m;
      })
      .catch(() => {
        morphPromise = null;
        return null;
      });
  }
  return morphPromise;
}

/**
 * 첫 화면이 그려지고 한가할 때 변형 엔진(src/morph)을 미리 받는다.
 */
function scheduleMorphPrefetch() {
  if (morphMod || idleScheduled || typeof window === 'undefined') return;
  idleScheduled = true;
  const kick = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(
        () => {
          void loadMorphModule();
        },
        { timeout: 2000 },
      );
    } else {
      window.setTimeout(() => {
        void loadMorphModule();
      }, 200);
    }
  };
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(kick);
    });
  } else {
    kick();
  }
}

export function isMorphEngineLoaded(): boolean {
  return morphMod !== null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * 확인 완료 아이콘을 약 1.6초 동안 보여 준 뒤 원래 아이콘으로 되돌리는 훅.
 * 빠르게 여러 번 누르면 타이머를 연장하고, 중간 복귀 중 눌러도 자연스럽게 이어진다.
 */
export function useMorphConfirm(revertMs = 1600) {
  const [confirmed, setConfirmed] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  const trigger = useCallback(() => {
    window.clearTimeout(timerRef.current);
    setConfirmed(true);
    timerRef.current = window.setTimeout(() => {
      setConfirmed(false);
    }, revertMs);
  }, [revertMs]);

  const reset = useCallback(() => {
    window.clearTimeout(timerRef.current);
    setConfirmed(false);
  }, []);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return { confirmed, trigger, reset };
}

export function MorphIcon({
  name,
  size = 16,
  className,
}: {
  name: MorphIconName;
  size?: number;
  className?: string;
}) {
  const pathRef = useRef<SVGPathElement | null>(null);
  const driverRef = useRef<MorphDriver | null>(null);
  const rafRef = useRef<number | null>(null);
  const prevNameRef = useRef<MorphIconName>(name);
  const initialDRef = useRef<string>(MORPH_STATIC_PATHS[name]);

  useEffect(() => {
    scheduleMorphPrefetch();
  }, []);

  useEffect(() => {
    const prevName = prevNameRef.current;
    prevNameRef.current = name;
    const pathEl = pathRef.current;
    if (!pathEl) return;

    if (!morphMod) {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      pathEl.setAttribute('d', MORPH_STATIC_PATHS[name]);
      return;
    }

    if (!driverRef.current) {
      driverRef.current = morphMod.createMorphDriver(prevName);
    }
    const driver = driverRef.current;

    if (prevName === name && !driver.isAnimating) {
      pathEl.setAttribute('d', MORPH_STATIC_PATHS[name]);
      return;
    }

    const reduce = prefersReducedMotion();
    driver.morphTo(name, reduce);

    if (reduce || !driver.isAnimating) {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      pathEl.setAttribute('d', MORPH_STATIC_PATHS[name]);
      return;
    }

    if (rafRef.current != null) return; // 이미 도는 루프가 새 activePlan을 이어서 그린다

    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const { d, done } = driver.step(dt);
      pathEl.setAttribute('d', d);
      if (done) {
        rafRef.current = null;
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [name]);

  useEffect(() => {
    return () => {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return (
    <svg
      className={className ? `morph-icon ${className}` : 'morph-icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path ref={pathRef} d={initialDRef.current} />
    </svg>
  );
}
