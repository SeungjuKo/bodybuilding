import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installTactile } from './tactile';

class MockClassList {
  private set = new Set<string>();
  constructor(initial: string[] = []) {
    for (const c of initial) this.set.add(c);
  }
  add(...tokens: string[]) {
    for (const t of tokens) this.set.add(t);
  }
  remove(...tokens: string[]) {
    for (const t of tokens) this.set.delete(t);
  }
  contains(token: string) {
    return this.set.has(token);
  }
}

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

class MockElement {
  tagName: string;
  classList: MockClassList;
  disabled = false;
  isContentEditable = false;
  parentElement: MockElement | null = null;
  private attrs = new Map<string, string>();
  private rect: Rect = { left: 10, right: 110, top: 10, bottom: 54 };
  private selectors: Set<string>;

  constructor(
    tagName = 'BUTTON',
    classes: string[] = ['btn'],
    opts?: { disabled?: boolean; attrs?: Record<string, string>; rect?: Rect; isContentEditable?: boolean },
  ) {
    this.tagName = tagName.toUpperCase();
    this.classList = new MockClassList(classes);
    this.selectors = new Set(classes.map((c) => `.${c}`));
    if (opts?.disabled) this.disabled = true;
    if (opts?.isContentEditable) this.isContentEditable = true;
    if (opts?.rect) this.rect = opts.rect;
    if (opts?.attrs) {
      for (const [k, v] of Object.entries(opts.attrs)) {
        this.attrs.set(k, v);
        if (k === 'data-tactile') this.selectors.add('[data-tactile]');
      }
    }
  }

  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  matches(selector: string) {
    for (const part of selector.split(',').map((s) => s.trim())) {
      if (part === ':disabled') {
        if (this.disabled) return true;
        continue;
      }
      if (part === '.btn:not(input):not(select)') {
        if (this.selectors.has('.btn') && this.tagName !== 'INPUT' && this.tagName !== 'SELECT') return true;
        continue;
      }
      if (this.selectors.has(part)) return true;
    }
    return false;
  }

  closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector() {
    return null;
  }
}

type Listener = { fn: EventListener; capture: boolean };

class MockDocument {
  private listeners = new Map<string, Listener[]>();
  defaultView: { addEventListener: () => void; removeEventListener: () => void; navigator: { vibrate: (ms: number) => boolean } };

  constructor(vibrateMock: (ms: number) => boolean = vi.fn(() => true)) {
    this.defaultView = {
      addEventListener: () => {},
      removeEventListener: () => {},
      navigator: { vibrate: vibrateMock },
    };
  }

  addEventListener(type: string, fn: EventListener, options?: boolean | AddEventListenerOptions) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, capture });
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: EventListener, options?: boolean | EventListenerOptions) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((l) => !(l.fn === fn && l.capture === capture)),
    );
  }

  emit(type: string, eventInit: Record<string, unknown> = {}) {
    let prevented = false;
    let stopped = false;
    const ev: Record<string, unknown> = {
      type,
      defaultPrevented: false,
      preventDefault() {
        prevented = true;
        ev.defaultPrevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      ...eventInit,
    };
    const list = [...(this.listeners.get(type) ?? [])];
    for (const l of list) {
      l.fn(ev as unknown as Event);
      if (stopped) break;
    }
    return { prevented, stopped, ev };
  }
}

describe('installTactile', () => {
  let doc: MockDocument;
  let vibrateMock: ReturnType<typeof vi.fn<(ms: number) => boolean>>;
  let cleanup: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    vibrateMock = vi.fn<(ms: number) => boolean>(() => true);
    doc = new MockDocument(vibrateMock);
    cleanup = installTactile(doc as unknown as Document);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('1) 짧은 톡(10ms 후 pointerup) → 최소 90ms 동안 t-down 유지 후 t-spring 전환, 클릭 지연 없음', () => {
    const btn = new MockElement('BUTTON', ['btn']);
    const cap = new MockElement('SPAN', ['t-cap']);
    cap.parentElement = btn;

    doc.emit('pointerdown', { target: cap, pointerId: 1, pointerType: 'touch', button: 0, clientX: 40, clientY: 30 });
    expect(btn.classList.contains('t-down')).toBe(true);
    expect(btn.classList.contains('t-spring')).toBe(false);
    expect(vibrateMock).toHaveBeenCalledWith(10);

    vi.advanceTimersByTime(10);
    const upRes = doc.emit('pointerup', { target: cap, pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 30 });
    expect(upRes.prevented).toBe(false);

    // 실제 click은 지연 없이 바로 통과해야 한다
    const clickRes = doc.emit('click', { target: cap, isTrusted: true });
    expect(clickRes.prevented).toBe(false);

    // 아직 90ms가 지나지 않았으므로 t-down 유지
    vi.advanceTimersByTime(79);
    expect(btn.classList.contains('t-down')).toBe(true);
    expect(btn.classList.contains('t-spring')).toBe(false);

    // 90ms 도달 시 t-down → t-spring 전환
    vi.advanceTimersByTime(1);
    expect(btn.classList.contains('t-down')).toBe(false);
    expect(btn.classList.contains('t-spring')).toBe(true);

    // 240ms 뒤 t-spring 정리
    vi.advanceTimersByTime(240);
    expect(btn.classList.contains('t-spring')).toBe(false);
  });

  it('2) 누른 채 8px 초과 이동 → 즉시 취소(t-down 해제, t-spring 없음) + 뒤따른 click 차단', () => {
    const btn = new MockElement('BUTTON', ['raised-btn']);
    doc.emit('pointerdown', { target: btn, pointerId: 2, pointerType: 'touch', button: 0, clientX: 50, clientY: 30 });
    expect(btn.classList.contains('t-down')).toBe(true);

    // 10px 이동 (> 8px)
    doc.emit('pointermove', { target: btn, pointerId: 2, clientX: 50, clientY: 40 });
    expect(btn.classList.contains('t-down')).toBe(false);
    expect(btn.classList.contains('t-spring')).toBe(false);

    doc.emit('pointerup', { target: btn, pointerId: 2, clientX: 50, clientY: 40 });
    const clickRes = doc.emit('click', { target: btn, isTrusted: true });
    expect(clickRes.prevented).toBe(true);
    expect(clickRes.stopped).toBe(true);

    // 이후 별개의 새 클릭은 차단하지 않음
    const nextClick = doc.emit('click', { target: btn, isTrusted: true });
    expect(nextClick.prevented).toBe(false);
  });

  it('3) scroll 발생 → 즉시 취소 + 직후 120ms 이내 새 pointerdown 깜빡임 억제', () => {
    const btn = new MockElement('BUTTON', ['pill-btn']);
    doc.emit('pointerdown', { target: btn, pointerId: 3, pointerType: 'touch', button: 0, clientX: 30, clientY: 20 });
    expect(btn.classList.contains('t-down')).toBe(true);

    doc.emit('scroll', { target: doc });
    expect(btn.classList.contains('t-down')).toBe(false);
    expect(btn.classList.contains('t-spring')).toBe(false);

    // 스크롤 직후 60ms 시점 pointerdown은 억제
    vi.advanceTimersByTime(60);
    doc.emit('pointerdown', { target: btn, pointerId: 4, pointerType: 'touch', button: 0, clientX: 30, clientY: 20 });
    expect(btn.classList.contains('t-down')).toBe(false);

    // 120ms 경과 후 정상 동작
    vi.advanceTimersByTime(65);
    doc.emit('pointerdown', { target: btn, pointerId: 5, pointerType: 'touch', button: 0, clientX: 30, clientY: 20 });
    expect(btn.classList.contains('t-down')).toBe(true);
  });

  it('4) pointerleave: 고정 히트 박스 경계 밖 이탈 시 취소 + click 차단, 경계 안쪽이면 유지', () => {
    const btn = new MockElement('BUTTON', ['btn'], { rect: { left: 10, right: 110, top: 10, bottom: 54 } });
    doc.emit('pointerdown', { target: btn, pointerId: 6, pointerType: 'mouse', button: 0, clientX: 50, clientY: 12 });
    expect(btn.classList.contains('t-down')).toBe(true);

    // 캡이 내려가서 가장자리 안쪽에서 leave 이벤트가 발생해도 경계 안이면 유지
    doc.emit('pointerleave', { target: btn, pointerId: 6, clientX: 50, clientY: 11 });
    expect(btn.classList.contains('t-down')).toBe(true);

    // 경계 밖(y=5 < top:10)으로 완전히 나가면 즉시 취소 + 직후 click 차단
    doc.emit('pointerleave', { target: btn, pointerId: 6, clientX: 50, clientY: 5 });
    expect(btn.classList.contains('t-down')).toBe(false);
    expect(btn.classList.contains('t-spring')).toBe(false);

    const clickRes = doc.emit('click', { target: btn, isTrusted: true });
    expect(clickRes.prevented).toBe(true);
  });

  it('5) :disabled, .done, [aria-disabled="true"] 버튼 → t-down 미적용', () => {
    const disabledBtn = new MockElement('BUTTON', ['btn'], { disabled: true });
    const doneBtn = new MockElement('BUTTON', ['raised-btn', 'done']);
    const ariaDisabledBtn = new MockElement('BUTTON', ['tab'], { attrs: { 'aria-disabled': 'true' } });

    doc.emit('pointerdown', { target: disabledBtn, pointerId: 7, pointerType: 'touch', button: 0, clientX: 20, clientY: 20 });
    doc.emit('pointerdown', { target: doneBtn, pointerId: 8, pointerType: 'touch', button: 0, clientX: 20, clientY: 20 });
    doc.emit('pointerdown', { target: ariaDisabledBtn, pointerId: 9, pointerType: 'touch', button: 0, clientX: 20, clientY: 20 });

    expect(disabledBtn.classList.contains('t-down')).toBe(false);
    expect(doneBtn.classList.contains('t-down')).toBe(false);
    expect(ariaDisabledBtn.classList.contains('t-down')).toBe(false);
  });

  it('6) 키보드 Enter / Space 누름·뗌 동작 및 입력칸 제외 확인', () => {
    const btn = new MockElement('BUTTON', ['tab']);
    const input = new MockElement('INPUT', ['btn']);

    // 입력칸에서는 무시
    doc.emit('keydown', { target: input, key: 'Enter', repeat: false });
    expect(input.classList.contains('t-down')).toBe(false);

    // Enter 누름 → 최소 90ms 유지 후 t-spring
    doc.emit('keydown', { target: btn, key: 'Enter', repeat: false });
    expect(btn.classList.contains('t-down')).toBe(true);
    vi.advanceTimersByTime(20);
    doc.emit('keyup', { target: btn, key: 'Enter' });
    expect(btn.classList.contains('t-down')).toBe(true);
    vi.advanceTimersByTime(70);
    expect(btn.classList.contains('t-down')).toBe(false);
    expect(btn.classList.contains('t-spring')).toBe(true);

    // Space 길게 누름(120ms) → 즉시 t-spring 전환
    vi.advanceTimersByTime(240);
    doc.emit('keydown', { target: btn, key: ' ', repeat: false });
    expect(btn.classList.contains('t-down')).toBe(true);
    vi.advanceTimersByTime(120);
    doc.emit('keyup', { target: btn, key: ' ' });
    expect(btn.classList.contains('t-down')).toBe(false);
    expect(btn.classList.contains('t-spring')).toBe(true);
  });
});
