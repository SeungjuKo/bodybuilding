// 표정의 움직임은 Yash Bavadiya의 ui-lab mood-slider(MIT)를 바탕으로 구현했다.
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useStore } from '../data/store';
import './dailySatisfaction.css';

const LABELS = ['힘든 날', '아쉬운 날', '그럭저럭', '좋은 날', '최고의 날'];
const EMPTY = '밀어서 남기기';
const RANGE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

type Gesture = { id: number; x: number; y: number; offset: number; last: number; direction?: 'horizontal' | 'vertical' };

function Face({ value }: { value: number }) {
  const mood = value / 100;
  const smile = clamp((value - 65) / 35, 0, 1);
  const brows = clamp((40 - value) / 40, 0, 1);
  return (
    <>
      <g className="satisfaction-eyes">
        <path d={`M12 17 Q14.5 ${18 - smile * 6} 17 17 M23 17 Q25.5 ${18 - smile * 6} 28 17`} />
      </g>
      <path opacity={brows} d="M11 13 Q14 13 17 10 M23 10 Q26 13 29 13" />
      <path d={`M12 ${26 - mood * 3} Q20 ${18 + mood * 20} 28 ${26 - mood * 3}`} />
    </>
  );
}

export function DailySatisfaction({ date }: { date: string }) {
  const { snap, readOnly, satisfactionAvailable, saveSatisfaction } = useStore();
  if (readOnly || !satisfactionAvailable) return null;
  const saved = snap.dailySatisfaction.find((row) => row.localDate === date)?.value ?? null;
  return <SatisfactionRange key={date} saved={saved} onSave={(value) => saveSatisfaction(date, value)} />;
}

function SatisfactionRange({ saved, onSave }: { saved: number | null; onSave(value: number | null): Promise<void> }) {
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const draftRef = useRef<number | null>(null);
  const saving = useRef(false);
  const keys = useRef(new Set<string>());
  const gesture = useRef<Gesture | null>(null);
  const knob = useRef<HTMLDivElement>(null);
  const motion = useRef({ frame: 0, angle: 0, target: 0, blinkAt: 0 });
  const visible = draft ?? saved;
  const value = visible ?? 50;
  const label = visible === null ? EMPTY : LABELS[Math.min(4, Math.floor(value / 20))];

  useEffect(() => () => cancelAnimationFrame(motion.current.frame), []);

  function animate(target: number, blink = false) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const state = motion.current;
    state.target = target;
    if (blink) state.blinkAt = performance.now();
    if (state.frame) return;
    const tick = (now: number) => {
      state.angle += (state.target - state.angle) * 0.24;
      if (Math.abs(state.target - state.angle) < 0.1) state.angle = state.target;
      const blinkProgress = state.blinkAt ? clamp((now - state.blinkAt) / 220, 0, 1) : 1;
      knob.current?.style.setProperty('--tilt', `${state.angle}deg`);
      knob.current?.style.setProperty('--blink', String(1 - 0.9 * Math.sin(Math.PI * blinkProgress)));
      state.frame = state.angle !== state.target || blinkProgress < 1 ? requestAnimationFrame(tick) : 0;
    };
    state.frame = requestAnimationFrame(tick);
  }

  function preview(next: number | null) {
    draftRef.current = next;
    setDraft(next);
  }

  async function commit(next: number | null) {
    if (saving.current) return;
    if (next === saved) {
      preview(null);
      return;
    }
    saving.current = true;
    setBusy(true);
    try {
      await onSave(next);
    } catch {
      // 저장소의 공통 상태 표시줄에서 오류를 알린다.
    } finally {
      saving.current = false;
      preview(null);
      setBusy(false);
    }
  }

  function pointerValue(event: PointerEvent<HTMLInputElement>, offset: number) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return clamp(Math.round((event.clientX - bounds.left - 22 - offset) * 100 / Math.max(1, bounds.width - 44)), 0, 100);
  }

  function start(event: PointerEvent<HTMLInputElement>) {
    if (event.button !== 0 || !event.isPrimary || saving.current || gesture.current) return;
    event.preventDefault();
    if (event.pointerType === 'mouse') event.currentTarget.focus({ preventScroll: true });
    const bounds = event.currentTarget.getBoundingClientRect();
    const center = bounds.left + 22 + (bounds.width - 44) * value / 100;
    const distance = event.clientX - center;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, offset: Math.abs(distance) <= 22 ? distance : 0, last: value };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 합성 포인터 이벤트 대응 */ }
  }

  function direction(event: PointerEvent<HTMLInputElement>, active: Gesture) {
    const dx = Math.abs(event.clientX - active.x);
    const dy = Math.abs(event.clientY - active.y);
    if (active.direction === undefined && Math.max(dx, dy) >= 5) {
      active.direction = dy > dx && event.pointerType !== 'mouse' ? 'vertical' : 'horizontal';
    }
    return active.direction;
  }

  function move(event: PointerEvent<HTMLInputElement>) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId || direction(event, active) !== 'horizontal') return;
    const next = pointerValue(event, active.offset);
    animate(clamp((next - active.last) * 1.8, -14, 14));
    active.last = next;
    preview(next);
  }

  function finish(event: PointerEvent<HTMLInputElement>, cancelled = false) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    gesture.current = null;
    if (cancelled || direction(event, active) === 'vertical') {
      animate(0);
      preview(null);
      return;
    }
    const next = pointerValue(event, active.offset);
    preview(next);
    animate(0, true);
    void commit(next);
  }

  function finishKeys() {
    keys.current.clear();
    if (draftRef.current !== null) {
      animate(0, true);
      void commit(draftRef.current);
    }
  }

  return (
    <section className="card satisfaction" aria-labelledby={id}>
      <div className="satisfaction-head">
        <div>
          <h3 id={id}>오늘의 만족도</h3>
          <p id={`${id}-private`}>나만 볼 수 있어요</p>
        </div>
        <span className="satisfaction-label">{label}</span>
      </div>
      <div className="satisfaction-control" style={{ '--position': `${value}%` } as CSSProperties}>
        <div className="satisfaction-track" aria-hidden="true">
          {visible !== null && <div className="satisfaction-fill" />}
          <div className="satisfaction-knob" ref={knob}>
            {visible !== null && (
              <svg viewBox="0 0 40 40" focusable="false">
                <Face value={value} />
              </svg>
            )}
          </div>
        </div>
        <input type="range" min={0} max={100} step={1} value={value} aria-labelledby={id}
          aria-describedby={`${id}-private`} aria-valuetext={label} aria-disabled={busy} disabled={busy}
          onPointerDown={start} onPointerMove={move} onPointerUp={finish}
          onPointerCancel={(event) => finish(event, true)} onLostPointerCapture={(event) => finish(event, true)}
          onKeyDown={(event) => {
            if (!RANGE_KEYS.has(event.key)) return;
            if (saving.current || gesture.current) event.preventDefault();
            else keys.current.add(event.key);
          }}
          onKeyUp={(event) => {
            if (keys.current.delete(event.key) && keys.current.size === 0) finishKeys();
          }}
          onBlur={() => { if (keys.current.size) finishKeys(); }}
          onChange={(event) => {
            if (saving.current || gesture.current) return;
            const next = event.currentTarget.valueAsNumber;
            preview(next);
            if (keys.current.size === 0) void commit(next);
          }} />
      </div>
      {saved !== null && (
        <button type="button" className="btn ghost small satisfaction-clear" disabled={busy}
          onClick={() => void commit(null)}><span className="t-cap">지우기</span></button>
      )}
    </section>
  );
}
