import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type Ref } from 'react';
import { pressNumKey, type NumKey } from '../domain/numKeys';

/**
 * 손가락으로 쓰는 기기에서는 시스템 키보드 대신 돌 숫자판을 띄운다.
 * 칸에 실제 초점을 주면 아이폰이 파란 선택 표시와 자동 완성 막대를 붙이므로,
 * 초점은 막고 칸의 onFocus·onChange·onBlur만 같은 순서로 불러 준다.
 */
export const touchPad = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;

let openPad: ((input: HTMLInputElement) => void) | null = null;

type NumInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'inputMode'> & {
  decimal?: boolean;
  signed?: boolean;
  ref?: Ref<HTMLInputElement>;
};

export function NumInput({ decimal, signed, autoFocus, ref, ...rest }: NumInputProps) {
  const own = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (touchPad && autoFocus && own.current) openPad?.(own.current);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      {...rest}
      ref={(el) => {
        own.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      autoComplete="off"
      inputMode={touchPad ? 'none' : decimal ? 'decimal' : 'numeric'}
      readOnly={touchPad || undefined}
      autoFocus={!touchPad && autoFocus}
      data-num-pad={decimal ? 'decimal' : 'numeric'}
      data-signed={signed || undefined}
    />
  );
}

const PAD_INPUT = 'input[data-num-pad]';

/** 칸이나 칸을 감싼 라벨을 눌렀을 때 그 칸 */
function padInputAt(target: EventTarget | null): HTMLInputElement | null {
  const el = target as Element | null;
  const input = el?.closest?.(PAD_INPUT) ?? el?.closest?.('label')?.querySelector(PAD_INPUT) ?? null;
  return input && !(input as HTMLInputElement).disabled ? (input as HTMLInputElement) : null;
}

function writeValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function nextInput(input: HTMLInputElement): HTMLInputElement | null {
  const scope = input.closest('form, .set-row, .measure-grid');
  const all = scope ? [...scope.querySelectorAll<HTMLInputElement>(PAD_INPUT)] : [];
  return all[all.indexOf(input) + 1] ?? null;
}

function leave(input: HTMLInputElement) {
  delete input.dataset.padOn;
  if (document.activeElement === input) input.blur();
  else input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
}

export function NumPadHost() {
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  const current = useRef<HTMLInputElement | null>(null);
  const fresh = useRef(true);
  const pad = useRef<HTMLDivElement>(null);
  const byPointer = useRef(false);
  const repeat = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const open = (el: HTMLInputElement) => {
    const before = current.current;
    if (before === el) return;
    current.current = el;
    if (before?.isConnected) leave(before);
    fresh.current = true;
    el.dataset.padOn = 'fresh';
    if (document.activeElement instanceof HTMLElement && document.activeElement !== el) document.activeElement.blur();
    if (document.activeElement !== el) el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    setInput(el);
  };
  const close = () => {
    const el = current.current;
    if (!el) return;
    current.current = null;
    clearTimeout(repeat.current);
    if (el.isConnected) leave(el);
    setInput(null);
  };
  const press = (key: NumKey) => {
    const el = current.current;
    if (!el?.isConnected) return close();
    const value = pressNumKey(el.value, key, fresh.current);
    fresh.current = false;
    el.dataset.padOn = 'typing';
    if (value !== el.value) writeValue(el, value);
  };

  useEffect(() => {
    if (!touchPad) return;
    openPad = open;
    const onMouseDown = (e: MouseEvent) => {
      if (padInputAt(e.target)) e.preventDefault(); // 시스템 초점을 막는다
    };
    const onClick = (e: MouseEvent) => {
      const el = padInputAt(e.target);
      if (el) {
        e.preventDefault();
        open(el);
      } else if (!pad.current?.contains(e.target as Node)) close();
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (el === current.current) return;
      if (el.matches?.(PAD_INPUT)) open(el as HTMLInputElement);
      else if (el.matches?.('input, textarea, select')) close();
    };
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      openPad = null;
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!input) return;
    // 저장하거나 창을 닫아 칸이 사라지면 숫자판도 내린다
    const gone = new MutationObserver(() => { if (!current.current?.isConnected) close(); });
    gone.observe(document.body, { childList: true, subtree: true });
    // 연결한 키보드로도 쓸 수 있게 한다
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key) || (e.key === '.' && input.dataset.numPad === 'decimal')) press(e.key as NumKey);
      else if (e.key === 'Backspace') press('back');
      else if (e.key === 'Escape' || (e.key === 'Enter' && !pad.current?.contains(e.target as Node))) close();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => { gone.disconnect(); window.removeEventListener('keydown', onKey); };
  }, [input]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (!input || !pad.current) return;
    const root = document.documentElement;
    const height = pad.current.offsetHeight;
    root.style.setProperty('--pad-h', `${height}px`);
    root.classList.add('pad-open');
    // 숫자판에 가리면 보이는 곳까지만 올린다
    const box = (input.closest('.field') ?? input).getBoundingClientRect();
    const hidden = box.bottom + 16 - (innerHeight - height);
    if (hidden > 0) {
      const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      (input.closest('.sheet') ?? window).scrollBy({ top: hidden, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    return () => root.classList.remove('pad-open');
  }, [input]);

  if (!input) return null;
  const decimal = input.dataset.numPad === 'decimal';
  const signed = 'signed' in input.dataset;
  const next = nextInput(input);
  const key = (k: NumKey, label: string, name: string, cls = '') => (
    <button
      key={k}
      type="button"
      className={`btn np-key num ${cls}`}
      aria-label={name}
      onPointerDown={() => {
        byPointer.current = true;
        press(k);
        clearTimeout(repeat.current);
        if (k !== 'back') return;
        const again = () => { press('back'); repeat.current = setTimeout(again, 90); };
        repeat.current = setTimeout(again, 420);
      }}
      onPointerUp={() => clearTimeout(repeat.current)}
      onPointerLeave={() => clearTimeout(repeat.current)}
      onPointerCancel={() => { byPointer.current = false; clearTimeout(repeat.current); }}
      onClick={(e) => {
        // 손가락은 닿는 순간 이미 들어갔다. 키보드나 화면 읽기로 누른 것만 여기서 넣는다
        if (!byPointer.current || e.detail === 0) press(k);
        byPointer.current = false;
      }}
    >
      <span className="t-cap">{label}</span>
    </button>
  );
  const digit = (n: NumKey) => key(n, n, n);
  return (
    <div ref={pad} className="num-pad" role="group" aria-label="숫자판" onContextMenu={(e) => e.preventDefault()}>
      <div className="np-grid">
        {digit('1')}{digit('2')}{digit('3')}
        {key('back', '⌫', '지우기', next ? 'np-back' : 'np-back np-tall')}
        {digit('4')}{digit('5')}{digit('6')}
        {next && <button type="button" className="btn np-key np-side" onClick={() => open(next)}><span className="t-cap">다음</span></button>}
        {digit('7')}{digit('8')}{digit('9')}
        <button type="button" className="btn primary np-key np-side np-tall" onClick={close}><span className="t-cap">완료</span></button>
        {decimal && key('.', '.', '소수점')}
        {key('0', '0', '0', decimal && signed ? '' : decimal ? 'np-wide' : 'np-full')}
        {decimal && signed && key('sign', '±', '더하기 빼기 바꾸기')}
      </div>
    </div>
  );
}
