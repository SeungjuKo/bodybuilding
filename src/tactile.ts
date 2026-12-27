import { playPress, wakePressSound } from './pressSound';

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

const DELAYED_TOUCH_SELECTOR = [
  'a.list-row',
  '.day-list button',
  '.pr-strip',
  '.flat-panel-link',
  'tr.clickable',
].join(',');

const MIN_PRESS_MS = 90;
const TOUCH_ROW_DELAY_MS = 60;
const SPRING_MS = 240;
const SCROLL_GUARD_MS = 120;
const OUT_MARGIN_PX = 10;
const CANCEL_CLICK_WINDOW_MS = 500;

interface ActivePress {
  el: Element;
  pointerId: number | null;
  source: 'pointer' | 'key';
  key?: string;
  startAt: number;
  visualDownShown: boolean;
  visualStartAt: number;
  delayTimer: ReturnType<typeof setTimeout> | null;
  detachBlur: (() => void) | null;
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

function matchesSelector(el: Element, selector: string): boolean {
  try {
    return typeof el.matches === 'function' && el.matches(selector);
  } catch {
    return false;
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return false;
}

function containsNode(parent: unknown, child: Element): boolean {
  if (parent === child) return true;
  const maybeNode = parent as { contains?: (n: unknown) => boolean } | null;
  if (maybeNode && typeof maybeNode.contains === 'function') {
    return maybeNode.contains(child);
  }
  return false;
}

function isOutsideBoundsWithMargin(el: Element, clientX: number, clientY: number, margin = OUT_MARGIN_PX): boolean {
  const rect = el.getBoundingClientRect?.();
  if (!rect) return false;
  return (
    clientX < rect.left - margin ||
    clientX > rect.right + margin ||
    clientY < rect.top - margin ||
    clientY > rect.bottom + margin
  );
}

/**
 * 문서 전체 위임 촉각 누름 엔진.
 * - React className 재렌더와 분리된 `data-press="down|spring"` 속성 사용.
 * - 거리로 취소하지 않고 요소 둘레 +10px 이탈 또는 pointercancel만 취소(나갔다 뗀 해당 요소 클릭만 1회 차단).
 * - 누른 요소를 품은 상자의 스크롤만 모습 복구(클릭 차단은 브라우저에 위임, 다른 상자 스크롤 무시).
 * - 터치 목록 줄·카드는 60ms 지연으로 스크롤 시작 깜빡임 억제, 정상 릴리즈 시에만 10ms 진동.
 */
export function installTactile(doc: Document = document): () => void {
  let active: ActivePress | null = null;
  let lastContainerScroll: { target: EventTarget | null; at: number } | null = null;
  let cancelledOut: { el: Element; at: number } | null = null;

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

  function showDown(el: Element) {
    clearTimers(el);
    el.setAttribute('data-press', 'down');
    playPress('down');
  }

  function finishRelease(el: Element) {
    releaseTimers.delete(el);
    if (isDisabledTarget(el)) {
      el.removeAttribute('data-press');
      return;
    }
    el.setAttribute('data-press', 'spring');
    playPress('up');
    const st = setTimeout(() => {
      springTimers.delete(el);
      if (el.getAttribute('data-press') === 'spring') {
        el.removeAttribute('data-press');
      }
    }, SPRING_MS);
    springTimers.set(el, st);
  }

  function releaseWithMinHold(el: Element, visualStartAt: number) {
    const elapsed = now() - visualStartAt;
    clearTimers(el);
    if (elapsed < MIN_PRESS_MS) {
      const rt = setTimeout(() => finishRelease(el), MIN_PRESS_MS - elapsed);
      releaseTimers.set(el, rt);
    } else {
      finishRelease(el);
    }
  }

  function cleanupActive(press: ActivePress) {
    if (press.delayTimer != null) {
      clearTimeout(press.delayTimer);
      press.delayTimer = null;
    }
    if (press.detachBlur) {
      press.detachBlur();
      press.detachBlur = null;
    }
  }

  function cancelActive(blockOutClick: boolean) {
    if (!active) return;
    const press = active;
    active = null;
    cleanupActive(press);
    clearTimers(press.el);
    press.el.removeAttribute('data-press');
    if (blockOutClick && press.source === 'pointer') {
      cancelledOut = { el: press.el, at: now() };
    }
  }

  function scrollAffectsElement(scrollTarget: EventTarget | null, el: Element): boolean {
    if (!scrollTarget) return false;
    if (scrollTarget === doc || scrollTarget === doc.documentElement || scrollTarget === doc.body || scrollTarget === doc.defaultView) {
      return true;
    }
    return containsNode(scrollTarget, el);
  }

  function attachTargetBlur(press: ActivePress) {
    const onElBlur = () => {
      if (active !== press) return;
      if (press.source === 'key') {
        const wasShown = press.visualDownShown;
        const vStart = press.visualStartAt;
        active = null;
        cleanupActive(press);
        if (wasShown) releaseWithMinHold(press.el, vStart);
        else press.el.removeAttribute('data-press');
      } else {
        cancelActive(false);
      }
    };
    press.el.addEventListener?.('blur', onElBlur);
    press.detachBlur = () => press.el.removeEventListener?.('blur', onElBlur);
  }

  function onPointerDown(e: Event) {
    const pe = e as PointerEvent;
    if (pe.pointerType === 'mouse' && pe.button != null && pe.button !== 0) return;

    // 2. 새 pointerdown이 오면 대상·스크롤 여부와 무관하게 맨 먼저 이전 이탈 차단 표시 제거
    cancelledOut = null;

    const el = findTactileTarget(pe.target);
    if (!el) return;

    const isDelayedRow = pe.pointerType === 'touch' && matchesSelector(el, DELAYED_TOUCH_SELECTOR);

    // 목록 줄·누를 수 있는 카드는 품은 상자가 방금 스크롤된 직후(120ms) 터치 시 깜빡임 억제
    if (
      isDelayedRow &&
      lastContainerScroll &&
      now() - lastContainerScroll.at < SCROLL_GUARD_MS &&
      scrollAffectsElement(lastContainerScroll.target, el)
    ) {
      return;
    }

    if (active) cancelActive(false);

    const startAt = now();
    const press: ActivePress = {
      el,
      pointerId: pe.pointerId ?? 0,
      source: 'pointer',
      startAt,
      visualDownShown: !isDelayedRow,
      visualStartAt: startAt,
      delayTimer: null,
      detachBlur: null,
    };
    active = press;
    attachTargetBlur(press);

    if (isDelayedRow) {
      press.delayTimer = setTimeout(() => {
        press.delayTimer = null;
        if (active !== press) return;
        press.visualDownShown = true;
        press.visualStartAt = now();
        showDown(press.el);
      }, TOUCH_ROW_DELAY_MS);
    } else {
      showDown(el);
    }
  }

  function onPointerMove(e: Event) {
    const pe = e as PointerEvent;
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;
    if (typeof pe.clientX !== 'number' || typeof pe.clientY !== 'number') return;

    // 1. 거리로 취소하지 않고 요소 둘레 +10px를 벗어났을 때만 취소
    if (isOutsideBoundsWithMargin(active.el, pe.clientX, pe.clientY)) {
      cancelActive(true);
    }
  }

  function onPointerLeave(e: Event) {
    const pe = e as PointerEvent;
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;
    if (pe.target !== active.el) return;

    if (typeof pe.clientX === 'number' && typeof pe.clientY === 'number') {
      if (!isOutsideBoundsWithMargin(active.el, pe.clientX, pe.clientY)) return;
    }
    cancelActive(true);
  }

  function onPointerUp(e: Event) {
    const pe = e as PointerEvent;
    wakePressSound();
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;

    const press = active;
    active = null;
    cleanupActive(press);

    // 6. 정상으로 눌렀다 뗀 때만 짧게 진동 (실제 클릭은 지연하지 않음)
    if (!isDisabledTarget(press.el)) {
      triggerVibrate();
    }

    if (!press.visualDownShown) {
      // 목록 줄/카드 60ms 전에 떼면 짧게(90ms) 눌린 모습을 보여 준 뒤 복귀
      showDown(press.el);
      releaseWithMinHold(press.el, now());
    } else {
      releaseWithMinHold(press.el, press.visualStartAt);
    }
  }

  function onPointerCancel(e: Event) {
    const pe = e as PointerEvent;
    if (!active || active.source !== 'pointer') return;
    if (pe.pointerId != null && active.pointerId !== pe.pointerId) return;
    // 2. pointercancel은 브라우저가 클릭을 안 보내므로 차단 표시 남기지 않음
    cancelActive(false);
  }

  function onScroll(e: Event) {
    const target = e.target ?? doc;
    lastContainerScroll = { target, at: now() };
    // 3. 누른 요소를 품은 상자 스크롤일 때만 모습만 되돌리고 클릭 차단 표시 미설정
    if (active && active.source === 'pointer' && scrollAffectsElement(target, active.el)) {
      cancelActive(false);
    }
  }

  function onClick(e: Event) {
    if (!cancelledOut) return;
    const { el, at } = cancelledOut;
    const fresh = now() - at <= CANCEL_CLICK_WINDOW_MS;
    if (!fresh) {
      cancelledOut = null;
      return;
    }
    const target = e.target;
    const matchesCancelledEl = target != null && containsNode(el, target as Element);
    if (matchesCancelledEl && (e as MouseEvent).isTrusted !== false) {
      cancelledOut = null;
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
    const startAt = now();
    const press: ActivePress = {
      el,
      pointerId: null,
      source: 'key',
      key: ke.key,
      startAt,
      visualDownShown: true,
      visualStartAt: startAt,
      delayTimer: null,
      detachBlur: null,
    };
    active = press;
    attachTargetBlur(press);
    showDown(el);
  }

  function onKeyUp(e: Event) {
    const ke = e as KeyboardEvent;
    if (!active || active.source !== 'key') return;
    if (ke.key !== active.key && ke.key !== 'Enter' && ke.key !== ' ') return;
    const press = active;
    active = null;
    cleanupActive(press);
    if (!isDisabledTarget(press.el)) {
      triggerVibrate();
    }
    releaseWithMinHold(press.el, press.visualStartAt);
  }

  function onWindowBlur() {
    if (!active) return;
    if (active.source === 'key') {
      const press = active;
      active = null;
      cleanupActive(press);
      releaseWithMinHold(press.el, press.visualStartAt);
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
  const win = doc.defaultView;
  win?.addEventListener('blur', onWindowBlur);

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
    win?.removeEventListener('blur', onWindowBlur);

    if (active) {
      cleanupActive(active);
      active.el.removeAttribute('data-press');
      active = null;
    }
    for (const [el, timer] of releaseTimers) {
      clearTimeout(timer);
      el.removeAttribute('data-press');
    }
    releaseTimers.clear();
    for (const [el, timer] of springTimers) {
      clearTimeout(timer);
      el.removeAttribute('data-press');
    }
    springTimers.clear();
  };
}
