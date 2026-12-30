import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { muscleByCode, MUSCLES } from '../domain/muscles';
import { fmtSigned } from '../domain/calc';
import { NumInput, touchPad } from './NumPad';

export function PageHead({ title, back, right }: { title: ReactNode; back?: string | boolean; right?: ReactNode }) {
  const nav = useNavigate();
  return (
    <header className="page-head">
      {back && (
        <button className="back" aria-label="뒤로" onClick={() => (typeof back === 'string' ? nav(back) : nav(-1))}>
          <span className="t-cap">‹</span>
        </button>
      )}
      <h1>{title}</h1>
      <div className="spacer" />
      {right}
    </header>
  );
}

export function Sheet({ title, onClose, right, children }: { title: string; onClose: () => void; right?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <div className="sheet-head-actions">
            {right}
            <button className="btn small ghost" onClick={onClose}><span className="t-cap">닫기</span></button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function MuscleChips({ codes }: { codes: string[] }) {
  if (!codes.length) return <span className="muted">—</span>;
  const order = (c: string) => { const i = MUSCLES.findIndex((m) => m.code === c); return i < 0 ? 99 : i; };
  const labels = [...new Set([...codes].sort((a, b) => order(a) - order(b)).map((c) => muscleByCode(c)?.label ?? c))];
  return (
    <span className="chips">
      {labels.map((l) => (
        <span key={l} className="chip">{l}</span>
      ))}
    </span>
  );
}

export function Signed({ n, suffix = '' }: { n: number | null; suffix?: string }) {
  if (n == null) return <span className="muted">—</span>;
  return (
    <span className={`num ${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}`}>
      {fmtSigned(n)}
      {suffix}
    </span>
  );
}

/** 숫자 입력 후 blur/Enter 시 저장. 실패해도 입력값을 유지한다. */
export function InlineNumber({
  value,
  onSave,
  allowEmpty,
  decimal,
  validate,
  ariaLabel,
}: {
  value: number | null;
  onSave: (v: number | null) => Promise<void>;
  allowEmpty?: boolean;
  decimal?: boolean;
  validate?: (v: number) => string | null;
  ariaLabel: string;
}) {
  const [text, setText] = useState(value == null ? '' : String(value));
  const [err, setErr] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(value == null ? '' : String(value));
  }, [value, focused]);

  async function commit() {
    setFocused(false);
    const t = text.trim().replace(',', '.');
    if (t === '') {
      if (!allowEmpty) return setErr('값을 입력하세요');
      if (value == null) return setErr(null);
      setErr(null);
      return onSave(null).catch(() => {});
    }
    const n = Number(t);
    const v = Number.isFinite(n) ? validate?.(n) ?? null : '숫자를 입력하세요';
    if (v) return setErr(v);
    setErr(null);
    if (n !== value) await onSave(n).catch(() => {});
  }
  return (
    <span style={{ display: 'grid', justifyItems: 'end', gap: 2 }}>
      <NumInput
        className={`inline-input num ${err ? 'invalid' : ''}`}
        decimal={decimal}
        aria-label={ariaLabel}
        value={text}
        placeholder="—"
        onFocus={(e) => { setFocused(true); if (!touchPad) e.target.select(); }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      {err && <span className="err">{err}</span>}
    </span>
  );
}
