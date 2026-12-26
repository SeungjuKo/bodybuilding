const TACTILE_SELECTOR = [
  '.btn:not(input):not(select)',
  '.raised-btn',
  '.pill-btn',
  '.icon-btn',
  '.tab',
  '.chip-btn',
  '.sp-chip',
  '.pad-key',
  '.pk-expand',
  '.back',
  '.cal-day',
  '.cond-btn',
  '.brand-btn',
  '.machine-card',
  '.seg button',
  '.bottom-nav a',
  '.day-list button',
  'a.list-row',
  'tr.clickable',
  '.pr-strip',
  '.flat-panel-link',
  '.star-btn',
  '.th-btn',
  '.meal-time-toggle',
  '.suggest button',
  '.switch-row',
  '.check-row',
  '[data-tactile]',
].join(',');

const MIN_PRESS_MS = 90;
const SPRING_MS = 240;
const SCROLL_GUARD_MS = 120;
const MOVE_THRESHOLD_PX = 8;
const CANCEL_CLICK_WINDOW_MS = 500;

interface ActivePress {
  el: Element;
  pointerId: number | null;
  startX: number;
  startY: number;
  startAt: number;
  source: 'pointer' | 'key';
  key?: string;
}

function isDisabledTarget(el: Element): boolean {
  if (el.classList.contains('done')) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  if ((el as { disabled?: boolean }).disabled === true) return true;
  try {
    if (typeof el.matches === 'function' && el.matches(':disabled')) return true;
  } catch {
    /* 환경에 따라 :disabled 미지원 시 무시 */
  }
  const innerInput = el.querySelector?.('input');
  if (innerInput && (innerInput as HTMLInputElement).disabled) return true;
  return false;
}

function findTactileTarget(target: EventTarget | null): Element | null {
  const el = target as Element | null;
  if (!el || typeof el.closest !== 'function') return null;
  const matched = el.closest(TACTILE_SELECTOR);
  if (!matched || isDisabledTarget(matched)) return null;
  return matched;
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return false;
}

/**
 * 문서 전체 위임 촉각 누름 엔진.
 * - 바깥 요소에는 상태 클래스(`.t-down`, `.t-spring`)만 부여하고, 실제 동작(`click`)은 절대 지연하지 않는다.
 * - 8px 초과 이동, 스크롤, 경계 밖 이탈 시 누름을 취소하고 직후 합성 클릭 1회를 막는다.
 */
export function installTactile(doc: Document = document): () => void {
  let active: ActivePress | null = null;
  let lastScrollAt = -Infinity;
  let cancelledPointer: { id: number; at: number } | null = null;

  const releaseTimers = new Map<Element, ReturnType<typeof setTimeout>>();
  const springTimers = new Map<Element, ReturnType<typeof setTimeout>>();

  const now = () => Date.now();

  function clearTimers(el: Element) {
    const rt = releaseTimers.get(el);
    if (rt != null) {
      clearTimeout(rt);
      releaseTimers.delete(el);
    }
    const st = springTimers.get(el);
    if (st != null) {
      clearTimeout(st);
      springTimers.delete(el);
    }
  }

  function triggerVibrate() {
    try {
      const nav = doc.defaultView?.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined);
      nav?.vibrate?.(10);
    } catch {
      /* 진동 미지원/차단 환경 무시 */
    }
  }

  function pressStart(el: Element) {
    clearTimers(el);
    el.classList.remove('t-spring');
    el.classList.add('t-down');
    triggerVibrate();
  }

  function finishRelease(el: Element) {
    releaseTimers.delete(el);
    el.classList.remove('t-down');
    el.classList.add('t-spring');
    const st = setTimeout(() => {
      springTimers.delete(el);
      el.classList.remove('t-spring');
    }, SPRING_MS);
    springTimers.set(el, st);
  }

  function releaseWithMinHold(el: Element, startAt: number) {
    const elapsed = now() - startAt;
    clearTimers(el);
    if (elapsed < MIN_PRESS_MS) {
      const rt = setTimeout(() => finishRelease(el), MIN_PRESS_MS - elapsed);
      releaseTimers.set(el, rt);
    } else {
      finishRelease(el);
    }
  }

  function cancelActive(blockNextClick: boolean) {
    if (!active) return;
    const { el, pointerId, source } = active;
    active = null;
    clearTimers(el);
    el.classList.remove('t-down', 't-spring');
    if (blockNextClick && source === 'pointer' && pointerId != null) {
      cancelledPointer = { id: pointerId, at: now() };
    }
  }

  function onPointerDown(e: Event) {
    const pe = e as PointerEvent;
    if (pe.pointerType === 'mouse' && pe.button != null && pe.button !== 0) return;
    if (now() - lastScrollAt < SCROLL_GUARD_MS) return;

    const el = findTactileTarget(pe.target);
    if (!el) return;

    if (active) cancelActive(false);
    cancelledPointer = null;

    active = {
      el,
      pointerId: pe.pointerId ?? 0,
      startX: pe.clientX ?? 0,
      startY: pe.clientY ?? 0,
      startAt: now(),
      source: 'pointer',
    };
    pressStart(el);
  }

  function onPointerMove(e: Event) {
    const pe = e as PointerEvent;
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;

    const dx = (pe.clientX ?? 0) - active.startX;
    const dy = (pe.clientY ?? 0) - active.startY;
    if (Math.hypot(dx, dy) > MOVE_THRESHOLD_PX) {
      cancelActive(true);
    }
  }

  function onPointerLeave(e: Event) {
    const pe = e as PointerEvent;
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;
    if (pe.target !== active.el) return;

    const rect = active.el.getBoundingClientRect?.();
    if (rect && typeof pe.clientX === 'number' && typeof pe.clientY === 'number') {
      const inside =
        pe.clientX >= rect.left &&
        pe.clientX <= rect.right &&
        pe.clientY >= rect.top &&
        pe.clientY <= rect.bottom;
      if (inside) return;
    }
    cancelActive(true);
  }

  function onPointerUp(e: Event) {
    const pe = e as PointerEvent;
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;
    const { el, startAt } = active;
    active = null;
    releaseWithMinHold(el, startAt);
  }

  function onPointerCancel(e: Event) {
    const pe = e as PointerEvent;
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;
    cancelActive(true);
  }

  function onScroll() {
    lastScrollAt = now();
    if (active && active.source === 'pointer') {
      cancelActive(true);
    }
  }

  function onClick(e: Event) {
    if (!cancelledPointer) return;
    const fresh = now() - cancelledPointer.at <= CANCEL_CLICK_WINDOW_MS;
    if (!fresh) {
      cancelledPointer = null;
      return;
    }
    if ((e as MouseEvent).isTrusted !== false) {
      cancelledPointer = null;
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function onKeyDown(e: Event) {
    const ke = e as KeyboardEvent;
    if (ke.repeat) return;
    if (ke.key !== 'Enter' && ke.key !== ' ') return;
    if (isEditableElement(ke.target)) return;

    const el = findTactileTarget(ke.target);
    if (!el) return;

    if (active) cancelActive(false);
    active = {
      el,
      pointerId: null,
      startX: 0,
      startY: 0,
      startAt: now(),
      source: 'key',
      key: ke.key,
    };
    pressStart(el);
  }

  function onKeyUp(e: Event) {
    const ke = e as KeyboardEvent;
    if (!active || active.source !== 'key') return;
    if (ke.key !== active.key && ke.key !== 'Enter' && ke.key !== ' ') return;
    const { el, startAt } = active;
    active = null;
    releaseWithMinHold(el, startAt);
  }

  function onBlur() {
    if (!active) return;
    if (active.source === 'key') {
      const { el, startAt } = active;
      active = null;
      releaseWithMinHold(el, startAt);
    } else {
      cancelActive(false);
    }
  }

  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('pointermove', onPointerMove, true);
  doc.addEventListener('pointerleave', onPointerLeave, true);
  doc.addEventListener('pointerup', onPointerUp, true);
  doc.addEventListener('pointercancel', onPointerCancel, true);
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('keyup', onKeyUp, true);
  doc.addEventListener('blur', onBlur, true);
  const win = doc.defaultView;
  win?.addEventListener('blur', onBlur);

  return () => {
    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('pointermove', onPointerMove, true);
    doc.removeEventListener('pointerleave', onPointerLeave, true);
    doc.removeEventListener('pointerup', onPointerUp, true);
    doc.removeEventListener('pointercancel', onPointerCancel, true);
    doc.removeEventListener('scroll', onScroll, { capture: true });
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('keyup', onKeyUp, true);
    doc.removeEventListener('blur', onBlur, true);
    win?.removeEventListener('blur', onBlur);

    if (active) {
      active.el.classList.remove('t-down', 't-spring');
      active = null;
    }
    for (const [el, timer] of releaseTimers) {
      clearTimeout(timer);
      el.classList.remove('t-down', 't-spring');
    }
    releaseTimers.clear();
    for (const [el, timer] of springTimers) {
      clearTimeout(timer);
      el.classList.remove('t-spring');
    }
    springTimers.clear();
  };
}
