import { useEffect, useState } from 'react';
import { useStore } from '../data/store';
import type { DailyLog } from '../domain/types';
import { InlineNumber } from './ui';

export const CONDITION_LABEL = ['', '매우 나쁨', '나쁨', '보통', '좋음', '매우 좋음'];
export const MEASURES = [
  { key: 'waistCm', label: '허리' },
  { key: 'chestCm', label: '가슴' },
  { key: 'armCm', label: '팔' },
  { key: 'thighCm', label: '허벅지' },
] as const;

/** 하루 컨디션 · 수면 · 메모 */
export function DayNotes({ daily }: { daily: DailyLog }) {
  const { patch, readOnly } = useStore();
  const [memo, setMemo] = useState(daily.memo ?? '');
  useEffect(() => setMemo(daily.memo ?? ''), [daily.memo]);
  const cond = daily.condition ?? null;

  return (
    <>
      <div className="section-title">컨디션 · 메모 <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>체중이 튄 이유를 나중에 찾기 쉬워요</span></div>
      <section className="card">
        <div className="cond" role="radiogroup" aria-label="컨디션">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} role="radio" aria-checked={cond === n} aria-label={`${n} ${CONDITION_LABEL[n]}`} className={`cond-btn ${cond === n ? 'on' : ''}`} disabled={readOnly}
              onClick={() => patch('daily_logs', daily, { condition: cond === n ? null : n }).catch(() => {})}>
              <span className="t-cap"><b className="num">{n}</b><span>{CONDITION_LABEL[n]}</span></span>
            </button>
          ))}
        </div>
        <ul className="props" style={{ marginTop: 6 }}>
          <li>
            <span className="label">수면</span>
            <span className="value">
              {readOnly ? <span className="num">{daily.sleepH ?? '—'}</span> : (
                <InlineNumber ariaLabel="수면 시간" decimal allowEmpty value={daily.sleepH ?? null}
                  validate={(n) => (n >= 0 && n <= 24 ? null : '0~24시간')}
                  onSave={(n) => patch('daily_logs', daily, { sleepH: n == null ? null : Math.round(n * 10) / 10 })} />
              )}
              <span className="unit">시간</span>
            </span>
          </li>
        </ul>
        {readOnly ? (
          <p style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0' }}>{daily.memo || <span className="muted">메모 없음</span>}</p>
        ) : (
          <>
            <textarea aria-label="하루 메모" value={memo} maxLength={2000} onChange={(e) => setMemo(e.target.value)} placeholder="예: 짜게 먹음, 잠 부족, 생리 중, 회식" style={{ minHeight: 90, marginTop: 8 }} />
            <div className="form-actions" style={{ marginTop: 8 }}>
              <span className="hint" style={{ flex: 1, alignSelf: 'center' }}>기록을 공유한 사람도 볼 수 있어요</span>
              <button className="btn primary small" disabled={memo === (daily.memo ?? '')}
                onClick={() => patch('daily_logs', daily, { memo: memo.trim() ? memo : null }).catch(() => {})}><span className="t-cap">메모 저장</span></button>
            </div>
          </>
        )}
      </section>
    </>
  );
}

/** 신체 치수 (주 1회 정도) */
export function BodyMeasures({ daily }: { daily: DailyLog }) {
  const { patch, readOnly } = useStore();
  return (
    <>
      <div className="section-title">신체 치수 <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>주 1회, 같은 시간에 재면 좋아요</span></div>
      <section className="card">
        <ul className="props measure-grid">
          {MEASURES.map((m) => (
            <li key={m.key}>
              <span className="label">{m.label}</span>
              <span className="value">
                {readOnly ? <span className="num">{daily[m.key] ?? '—'}</span> : (
                  <InlineNumber ariaLabel={`${m.label} 둘레`} decimal allowEmpty value={daily[m.key] ?? null}
                    validate={(n) => (n > 0 && n < 300 ? null : '0~300cm')}
                    onSave={(n) => patch('daily_logs', daily, { [m.key]: n == null ? null : Math.round(n * 10) / 10 })} />
                )}
                <span className="unit">cm</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
