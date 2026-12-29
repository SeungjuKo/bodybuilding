import { useCallback, useEffect, useRef, useState } from 'react';
import type { Goal, GoalType } from '../../domain/types';
import { computeWeightDial } from '../../domain/weightDial';
import { MorphIcon } from '../MorphIcon';
import { NumInput, touchPad } from '../NumPad';
import { DialSvg } from './DialSvg';
import { useDialBall } from './useDialBall';
import { useDialInput } from './useDialInput';

/** 목표 대비 차이가 목표 방향에 맞는지 */
function onTrack(type: GoalType, diff: number) {
  if (type === 'bulk') return diff >= 0;
  if (type === 'maintain') return Math.abs(diff) <= 0.5;
  return diff <= 0;
}

/** 오늘 체중: 스톤 다이얼 + ±0.1 조절 + 직접 입력 + 기록 */
export function WeightHero({ measured, targetTenths, goal, goalType, lastKg, readOnly, onSave }: {
  measured: number | null;
  targetTenths: number | null;
  goal: Goal | null;
  goalType: GoalType;
  lastKg: number | null;
  readOnly: boolean;
  onSave: (kg: number | null) => Promise<void>;
}) {
  const start = measured ?? lastKg ?? (targetTenths != null ? targetTenths / 10 : 70);
  const [draft, setDraft] = useState(Math.round(start * 10));
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState<string | null>(null);

  const isDraggingBridgeRef = useRef(false);
  const resetDragBridgeRef = useRef<() => void>(() => {});
  const onResetDrag = useCallback(() => resetDragBridgeRef.current(), []);

  // 저장된 값이 바뀌면 (다른 기기 동기화 등) 따라가되, 드래그·직접 입력 중에는 덮어쓰지 않는다
  const typingRef = useRef(typing);
  typingRef.current = typing;
  useEffect(() => {
    if (isDraggingBridgeRef.current || typingRef.current != null) return;
    setDraft(Math.round(start * 10));
  }, [start]);

  const draftRef = useRef(draft);
  draftRef.current = draft;

  const kg = draft / 10;
  const saved = measured != null && Math.round(measured * 10) === draft;
  const shown = readOnly ? measured : kg;
  const diff = shown != null && targetTenths != null ? Math.round(shown * 10 - targetTenths) / 10 : null;
  const dial = computeWeightDial(goal, shown);

  const ball = useDialBall({
    hasArc: dial.hasArc,
    progress: dial.progress,
    readOnly,
    isDraggingRef: isDraggingBridgeRef,
    onResetDrag,
  });

  const input = useDialInput({
    hasArc: dial.hasArc,
    startKg: dial.startKg,
    targetKg: dial.targetKg,
    goal,
    readOnly,
    isTyping: typing != null,
    draftRef,
    setDraft,
    knobRef: ball.knobRef,
    visualProgressRef: ball.visualProgressRef,
    applyDialVisual: ball.applyDialVisual,
    animateToProgress: ball.animateToProgress,
    cancelSettleAnimation: ball.cancelSettleAnimation,
    cancelEndstopBump: ball.cancelEndstopBump,
    triggerEndstopBump: ball.triggerEndstopBump,
  });

  isDraggingBridgeRef.current = input.isDraggingRef.current;
  resetDragBridgeRef.current = input.resetDrag;

  async function save(value: number | null = kg) {
    if (busy) return;
    setBusy(true);
    try { await onSave(value); } catch { /* 상태 표시줄에서 재시도 */ } finally { setBusy(false); }
  }

  /** 숫자를 눌러 직접 입력: Enter 또는 바깥을 누르면 바로 저장, 비우면 확인 후 삭제 */
  function commitTyping() {
    if (typing == null) return;
    const raw = typing.trim();
    setTyping(null);
    if (raw === '') {
      if (measured != null && window.confirm('오늘 체중을 지울까요?')) {
        void save(null);
      }
      return;
    }
    const n = Number(raw.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 20 || n >= 400) return;
    const t = Math.round(n * 10);
    setDraft(t);
    if (measured == null || Math.round(measured * 10) !== t) void save(t / 10);
  }

  const sliderMin = !readOnly && dial.hasArc ? 0.1 : undefined;
  const sliderMax = !readOnly && dial.hasArc ? 399.9 : undefined;
  const stateNote = readOnly
    ? ''
    : saved ? '오늘 체중 저장됨' : '저장 전 · 기록을 누르면 저장';

  return (
    <section className="dial-section ord-1" aria-label="오늘 체중">
      <div className={`stone-dial-wrap${input.dragging ? ' dragging' : ''}`}>
        <div ref={input.bezelRef} className="stone-bezel">
          <DialSvg
            svgRef={input.svgRef}
            knobRef={ball.knobRef}
            arcFillGroupRef={ball.arcFillGroupRef}
            arcGlowGroupRef={ball.arcGlowGroupRef}
            arcFillMaskPathRef={ball.arcFillMaskPathRef}
            arcGlowMaskPathRef={ball.arcGlowMaskPathRef}
            ballCanvasRef={ball.ballCanvasRef}
            ballReady={ball.ballReady}
            dragging={input.dragging}
            readOnly={readOnly}
            hasArc={dial.hasArc}
            startKg={dial.startKg}
            targetKg={dial.targetKg}
            kg={kg}
            sliderMin={sliderMin}
            sliderMax={sliderMax}
            onDialKeyDown={input.onDialKeyDown}
            onKnobPointerDown={input.onKnobPointerDown}
            onKnobPointerMove={input.onKnobPointerMove}
            stopKnobDrag={input.stopKnobDrag}
          />

          <div className="dial-dish">
            <div className="dial-caption">오늘 체중</div>
            {typing != null ? (
              <div className="weight-input-wrap">
                <NumInput
                  className="weight-input serif num"
                  decimal
                  aria-label="오늘 체중 직접 입력"
                  autoFocus
                  value={typing}
                  onFocus={(e) => { if (!touchPad) e.target.select(); }}
                  onChange={(e) => setTyping(e.target.value)}
                  onBlur={commitTyping}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setTyping(null);
                  }}
                />
                <span className="weight-unit">kg</span>
              </div>
            ) : readOnly ? (
              <div className="weight-tap readonly">
                <span className="weight-val serif num">{shown == null ? '—' : shown.toFixed(1)}</span>
                <span className="weight-unit">kg</span>
              </div>
            ) : (
              <button
                type="button"
                className={`weight-tap${saved ? '' : ' draft'}`}
                data-tactile="flat"
                aria-label={`오늘 체중 ${kg.toFixed(1)}kg, 눌러서 직접 입력`}
                onClick={() => setTyping(kg.toFixed(1))}
              >
                <span className="weight-val serif num">{kg.toFixed(1)}</span>
                <span className="weight-unit">kg</span>
              </button>
            )}
            <div className="dial-state-note num">{stateNote}</div>
          </div>
        </div>
      </div>

      <div className="dial-sub num">
        {diff == null ? (
          <span className="muted">{targetTenths == null ? '목표 기간이 아닙니다' : '아직 기록 전'}</span>
        ) : (
          <>
            목표 {(targetTenths! / 10).toFixed(1)}kg보다{' '}
            <b className={onTrack(goalType, diff) ? 'pos' : 'over'}>
              {diff > 0 ? '+' : diff < 0 ? '−' : '±'}{Math.abs(diff).toFixed(1)}
            </b>
          </>
        )}
        {!readOnly && measured == null && lastKg != null && <span className="muted"> · 지난 {lastKg.toFixed(1)}kg</span>}
        {!readOnly && !saved && lastKg == null && <span className="muted"> · 숫자를 눌러 입력</span>}
      </div>

      {!readOnly && (
        <div className="stepper">
          <button type="button" className="raised-btn num" aria-label="0.1kg 빼기" onClick={() => setDraft((d) => Math.max(1, d - 1))}><span className="t-cap">−0.1</span></button>
          <button
            type="button"
            className={`raised-btn ${saved ? 'done' : 'primary'}`}
            disabled={busy || saved}
            onClick={() => save()}
          >
            <span className="t-cap">
              <MorphIcon name={saved ? 'check' : 'save'} size={15} />
              <span>{saved ? '저장됨' : busy ? '저장 중' : '기록'}</span>
            </span>
            <span className="sr-only" aria-live="polite">{saved ? '오늘 체중 저장됨' : ''}</span>
          </button>
          <button type="button" className="raised-btn num" aria-label="0.1kg 더하기" onClick={() => setDraft((d) => Math.min(3999, d + 1))}><span className="t-cap">+0.1</span></button>
        </div>
      )}
    </section>
  );
}
