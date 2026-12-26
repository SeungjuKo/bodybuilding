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
  replaceAll(tokens: string[]) {
    this.set = new Set(tokens);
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
  private listeners = new Map<string, EventListener[]>();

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

  get className() {
    return '';
  }

  /** React가 리렌더하며 className을 덮어쓰는 상황 시뮬레이션 (data-* 속성은 유지됨) */
  set className(val: string) {
    const tokens = val.split(/\s+/).filter(Boolean);
    this.classList.replaceAll(tokens);
    this.selectors = new Set(tokens.map((c) => `.${c}`));
  }

  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, val: string) {
    this.attrs.set(name, val);
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
  }

  getBoundingClientRect() {
    return this.rect;
  }

  contains(other: MockElement | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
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
      if (part === 'a.list-row') {
        if (this.tagName === 'A' && this.selectors.has('.list-row')) return true;
        continue;
      }
      if (part === '.day-list button') {
        if (this.tagName === 'BUTTON' && this.parentElement?.classList.contains('day-list')) return true;
        continue;
      }
      if (part === 'tr.clickable') {
        if (this.tagName === 'TR' && this.selectors.has('.clickable')) return true;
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

  addEventListener(type: string, fn: EventListener) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: EventListener) {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((f) => f !== fn));
  }

  dispatchBlur() {
    for (const fn of [...(this.listeners.get('blur') ?? [])]) {
      fn({ type: 'blur', target: this } as unknown as Event);
    }
  }
}

type Listener = { fn: EventListener; capture: boolean };

class MockDocument {
  private listeners = new Map<string, Listener[]>();
  documentElement = new MockElement('HTML', []);
  body = new MockElement('BODY', []);
  defaultView: {
    addEventListener: (t: string, fn: EventListener) => void;
    removeEventListener: (t: string, fn: EventListener) => void;
    navigator: { vibrate: (ms: number) => boolean };
    emitBlur: () => void;
  };

  constructor(vibrateMock: (ms: number) => boolean = vi.fn(() => true)) {
    const winListeners = new Map<string, EventListener[]>();
    this.body.parentElement = this.documentElement;
    this.defaultView = {
      addEventListener: (t, fn) => {
        const list = winListeners.get(t) ?? [];
        list.push(fn);
        winListeners.set(t, list);
      },
      removeEventListener: (t, fn) => {
        winListeners.set(t, (winListeners.get(t) ?? []).filter((f) => f !== fn));
      },
      navigator: { vibrate: vibrateMock },
      emitBlur: () => {
        for (const fn of [...(winListeners.get('blur') ?? [])]) {
          fn({ type: 'blur' } as unknown as Event);
        }
      },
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

  it('① 큰 단추 안에서 15px 움직이고 떼도 data-press="down" 유지 및 정상 실행', () => {
    const btn = new MockElement('BUTTON', ['btn'], { rect: { left: 10, right: 310, top: 20, bottom: 72 } });
    const cap = new MockElement('SPAN', ['t-cap']);
    cap.parentElement = btn;

    doc.emit('pointerdown', { target: cap, pointerId: 1, pointerType: 'touch', button: 0, clientX: 60, clientY: 45 });
    expect(btn.getAttribute('data-press')).toBe('down');
    // 닿는 순간에는 진동하지 않음
    expect(vibrateMock).not.toHaveBeenCalled();

    // 손가락이 15px 구름 (여전히 요소 내부)
    doc.emit('pointermove', { target: cap, pointerId: 1, pointerType: 'touch', clientX: 75, clientY: 45 });
    expect(btn.getAttribute('data-press')).toBe('down');

    vi.advanceTimersByTime(100);
    doc.emit('pointerup', { target: cap, pointerId: 1, pointerType: 'touch', clientX: 75, clientY: 45 });
    expect(vibrateMock).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledWith(10);
    expect(btn.getAttribute('data-press')).toBe('spring');

    const clickRes = doc.emit('click', { target: cap, isTrusted: true });
    expect(clickRes.prevented).toBe(false);
  });

  it('② 요소 둘레(+10px) 밖으로 나갔다 떼면 취소되고 해당 요소 클릭은 실행 안 됨', () => {
    const btn = new MockElement('BUTTON', ['btn'], { rect: { left: 10, right: 110, top: 10, bottom: 54 } });

    doc.emit('pointerdown', { target: btn, pointerId: 2, pointerType: 'touch', button: 0, clientX: 50, clientY: 30 });
    expect(btn.getAttribute('data-press')).toBe('down');

    // +10px 여유 안(118px)까지는 유지
    doc.emit('pointermove', { target: btn, pointerId: 2, pointerType: 'touch', clientX: 118, clientY: 30 });
    expect(btn.getAttribute('data-press')).toBe('down');

    // +10px 여유 밖(125px)으로 벗어남 → 즉시 취소, 진동 없음
    doc.emit('pointermove', { target: btn, pointerId: 2, pointerType: 'touch', clientX: 125, clientY: 30 });
    expect(btn.getAttribute('data-press')).toBeNull();
    expect(vibrateMock).not.toHaveBeenCalled();

    // 취소된 그 요소에서 뒤따라오는 클릭은 막힘
    const blocked = doc.emit('click', { target: btn, isTrusted: true });
    expect(blocked.prevented).toBe(true);
    expect(blocked.stopped).toBe(true);
  });

  it('③ 밀기(스크롤/pointercancel/이탈) 취소 뒤 100ms·300ms에 다른 입력칸·링크·단추를 누르면 모두 실행', () => {
    const listRow = new MockElement('A', ['list-row'], { rect: { left: 0, right: 300, top: 10, bottom: 60 } });
    const otherBtn = new MockElement('BUTTON', ['btn'], { rect: { left: 0, right: 300, top: 100, bottom: 150 } });
    const inputEl = new MockElement('INPUT', [], { rect: { left: 0, right: 300, top: 200, bottom: 244 } });
    const linkEl = new MockElement('A', ['link'], { rect: { left: 0, right: 300, top: 260, bottom: 304 } });
    const wrapper = new MockElement('DIV', []);
    listRow.parentElement = wrapper;
    otherBtn.parentElement = wrapper;

    // Case A: pointercancel / scroll 후 100ms 뒤 단추 클릭
    doc.emit('pointerdown', { target: listRow, pointerId: 3, pointerType: 'touch', button: 0, clientX: 40, clientY: 30 });
    doc.emit('scroll', { target: wrapper });
    doc.emit('pointercancel', { target: listRow, pointerId: 3, pointerType: 'touch' });
    expect(listRow.getAttribute('data-press')).toBeNull();

    vi.advanceTimersByTime(100);
    doc.emit('pointerdown', { target: otherBtn, pointerId: 4, pointerType: 'touch', button: 0, clientX: 40, clientY: 120 });
    expect(otherBtn.getAttribute('data-press')).toBe('down');
    doc.emit('pointerup', { target: otherBtn, pointerId: 4, pointerType: 'touch', clientX: 40, clientY: 120 });
    expect(doc.emit('click', { target: otherBtn, isTrusted: true }).prevented).toBe(false);

    // Case B: 이탈 취소 후 100ms·300ms 뒤 다른 입력칸/링크 클릭 → 새 pointerdown이 표시를 맨 먼저 지워 실행됨
    doc.emit('pointerdown', { target: otherBtn, pointerId: 5, pointerType: 'touch', button: 0, clientX: 40, clientY: 120 });
    doc.emit('pointerleave', { target: otherBtn, pointerId: 5, clientX: 400, clientY: 400 });

    vi.advanceTimersByTime(100);
    doc.emit('pointerdown', { target: inputEl, pointerId: 6, pointerType: 'touch', button: 0, clientX: 40, clientY: 220 });
    doc.emit('pointerup', { target: inputEl, pointerId: 6, pointerType: 'touch', clientX: 40, clientY: 220 });
    expect(doc.emit('click', { target: inputEl, isTrusted: true }).prevented).toBe(false);

    vi.advanceTimersByTime(200); // 총 300ms
    doc.emit('pointerdown', { target: linkEl, pointerId: 7, pointerType: 'touch', button: 0, clientX: 40, clientY: 280 });
    doc.emit('pointerup', { target: linkEl, pointerId: 7, pointerType: 'touch', clientX: 40, clientY: 280 });
    expect(doc.emit('click', { target: linkEl, isTrusted: true }).prevented).toBe(false);
  });

  it('④ 다른 상자가 스크롤되는 동안 눌러도 모습 유지되고 실행됨', () => {
    const mainBox = new MockElement('MAIN', []);
    const btn = new MockElement('BUTTON', ['btn']);
    btn.parentElement = mainBox;
    const otherTabStrip = new MockElement('DIV', ['tabs']); // btn을 품지 않은 별개 상자

    doc.emit('pointerdown', { target: btn, pointerId: 8, pointerType: 'touch', button: 0, clientX: 40, clientY: 30 });
    expect(btn.getAttribute('data-press')).toBe('down');

    // 다른 상자 스크롤 발생 → btn은 그대로 down 유지
    doc.emit('scroll', { target: otherTabStrip });
    expect(btn.getAttribute('data-press')).toBe('down');

    vi.advanceTimersByTime(100);
    doc.emit('pointerup', { target: btn, pointerId: 8, pointerType: 'touch', clientX: 40, clientY: 30 });
    expect(doc.emit('click', { target: btn, isTrusted: true }).prevented).toBe(false);
  });

  it('⑤ 입력칸에 커서가 있을 때 기록 단추를 누르면(입력칸 blur 발생) 눌린 모습 유지', () => {
    const inputEl = new MockElement('INPUT', []);
    const saveBtn = new MockElement('BUTTON', ['raised-btn', 'primary']);

    doc.emit('pointerdown', { target: saveBtn, pointerId: 9, pointerType: 'mouse', button: 0, clientX: 40, clientY: 30 });
    expect(saveBtn.getAttribute('data-press')).toBe('down');

    // 입력칸 blur가 document에 발생해도 saveBtn 자체 blur가 아니므로 유지
    doc.emit('blur', { target: inputEl });
    expect(saveBtn.getAttribute('data-press')).toBe('down');

    // 단, 창 blur가 나면 풀림
    doc.defaultView.emitBlur();
    expect(saveBtn.getAttribute('data-press')).toBeNull();
  });

  it('⑥ React가 className을 다시 써도 data-press 최소 90ms 유지 및 짧은 톡·키보드·비활성 처리', () => {
    const btn = new MockElement('BUTTON', ['raised-btn', 'primary']);
    doc.emit('pointerdown', { target: btn, pointerId: 10, pointerType: 'touch', button: 0, clientX: 40, clientY: 30 });
    expect(btn.getAttribute('data-press')).toBe('down');

    // 15ms 후 뗌 → 클릭 후 React가 className을 바꿈
    vi.advanceTimersByTime(15);
    doc.emit('pointerup', { target: btn, pointerId: 10, pointerType: 'touch', clientX: 40, clientY: 30 });
    btn.className = 'raised-btn done';

    // 90ms가 될 때까지는 여전히 data-press="down" 유지
    vi.advanceTimersByTime(50);
    expect(btn.getAttribute('data-press')).toBe('down');

    // 90ms 지난 뒤 done 상태면 spring 없이 속성 제거
    vi.advanceTimersByTime(30);
    expect(btn.getAttribute('data-press')).toBeNull();

    // 비활성 버튼 무반응
    const disBtn = new MockElement('BUTTON', ['btn'], { disabled: true });
    doc.emit('pointerdown', { target: disBtn, pointerId: 11, pointerType: 'mouse', button: 0, clientX: 20, clientY: 20 });
    expect(disBtn.getAttribute('data-press')).toBeNull();

    // 키보드 Enter 누름/뗌 + 진동
    const keyBtn = new MockElement('BUTTON', ['btn']);
    doc.emit('keydown', { key: 'Enter', target: keyBtn, repeat: false });
    expect(keyBtn.getAttribute('data-press')).toBe('down');
    vi.advanceTimersByTime(100);
    doc.emit('keyup', { key: 'Enter', target: keyBtn });
    expect(keyBtn.getAttribute('data-press')).toBe('spring');
    expect(vibrateMock).toHaveBeenCalledTimes(2);
  });

  it('⑦ 목록 줄/카드는 터치 시 60ms 기다려 밀기 깜빡임 방지, 60ms 전 떼면 짧게 눌림 표시', () => {
    const row = new MockElement('A', ['list-row']);
    doc.emit('pointerdown', { target: row, pointerId: 12, pointerType: 'touch', button: 0, clientX: 40, clientY: 30 });
    // 닿자마자 깜빡이지 않음
    expect(row.getAttribute('data-press')).toBeNull();

    // 30ms 시점에 스크롤 취소 → 끝까지 data-press 미노출
    vi.advanceTimersByTime(30);
    doc.emit('scroll', { target: doc });
    vi.advanceTimersByTime(60);
    expect(row.getAttribute('data-press')).toBeNull();
    expect(vibrateMock).not.toHaveBeenCalled();

    // 반면 20ms 만에 빠르게 탭(pointerup)하면 90ms 짧게 눌린 모습 표시
    vi.advanceTimersByTime(200);
    doc.emit('pointerdown', { target: row, pointerId: 13, pointerType: 'touch', button: 0, clientX: 40, clientY: 30 });
    expect(row.getAttribute('data-press')).toBeNull();
    vi.advanceTimersByTime(20);
    doc.emit('pointerup', { target: row, pointerId: 13, pointerType: 'touch', clientX: 40, clientY: 30 });
    expect(row.getAttribute('data-press')).toBe('down');
    expect(vibrateMock).toHaveBeenCalledWith(10);
    vi.advanceTimersByTime(95);
    expect(row.getAttribute('data-press')).toBe('spring');
  });
});
