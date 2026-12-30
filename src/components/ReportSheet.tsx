import { useEffect, useRef, useState } from 'react';
import { Sheet } from './ui';
import { rpcErrorKo } from '../data/authErrors';
import type { ReportReason } from '../data/cloud';

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'spam', label: '스팸·광고' },
  { value: 'harassment', label: '욕설·괴롭힘' },
  { value: 'hate', label: '혐오·차별' },
  { value: 'sexual', label: '음란·부적절' },
  { value: 'self_harm', label: '자해·위험' },
  { value: 'other', label: '기타' },
];

export interface MoreMenuItem {
  label: string;
  danger?: boolean;
  onClick: () => void;
}

/** 댓글·상세 화면 공용 ⋯ 더보기 메뉴 */
export function MoreMenu({ label, items }: { label: string; items: MoreMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="comment-more" ref={wrapRef}>
      <button
        type="button"
        className="icon-btn"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="t-cap">⋯</span>
      </button>
      {open && (
        <div className="comment-menu" role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={`comment-menu-item${item.danger ? ' danger' : ''}`}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 댓글과 같은 모양의 신고 입력 본문 */
export function ReportFormBody({
  targetLabel,
  onSubmit,
  onClose,
}: {
  targetLabel: string;
  onSubmit: (reason: ReportReason, detail: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const lockRef = useRef(false);

  async function handleSubmit() {
    if (!reason || busy || lockRef.current) return;
    if (detail.trim().length > 500) {
      setErr('상세 내용은 500자 이하로 입력해 주세요.');
      return;
    }
    lockRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      await onSubmit(reason, detail.trim());
      setDone(true);
    } catch (e) {
      setErr(rpcErrorKo(e));
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <p className="ok" role="status" style={{ margin: 0, lineHeight: 1.55 }}>
          신고가 접수되었습니다. 검토 후 조치하며 상대방에게는 알리지 않습니다.
        </p>
        <div className="sheet-actions">
          <button type="button" className="btn primary" onClick={onClose}>
            <span className="t-cap">확인</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        신고 대상: <b style={{ color: 'var(--text)' }}>{targetLabel}</b>
      </p>
      <div className="report-reasons" role="radiogroup" aria-label="신고 까닭">
        {REPORT_REASONS.map((item) => {
          const selected = reason === item.value;
          return (
            <label key={item.value} className="report-reason" data-selected={selected ? 'true' : undefined}>
              <input
                type="radio"
                name="report-reason"
                value={item.value}
                checked={selected}
                disabled={busy}
                onChange={() => setReason(item.value)}
              />
              <span>{item.label}</span>
            </label>
          );
        })}
      </div>
      <label className="field">
        <span>상세 내용 (선택 · <span className="num">{detail.length}/500</span>)</span>
        <textarea
          rows={3}
          maxLength={500}
          value={detail}
          disabled={busy}
          placeholder="구체적인 상황이 있다면 적어 주세요."
          onChange={(e) => setDetail(e.target.value)}
        />
      </label>
      {err && <span className="err" role="alert">{err}</span>}
      <div className="sheet-actions">
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
          <span className="t-cap">취소</span>
        </button>
        <button type="button" className="btn primary" disabled={!reason || busy} onClick={handleSubmit}>
          <span className="t-cap">{busy ? '접수 중…' : '신고하기'}</span>
        </button>
      </div>
    </div>
  );
}

export function ReportSheet({
  title,
  targetLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  targetLabel: string;
  onSubmit: (reason: ReportReason, detail: string) => Promise<unknown>;
  onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <ReportFormBody targetLabel={targetLabel} onSubmit={onSubmit} onClose={onClose} />
    </Sheet>
  );
}

/** 헬스장 주인·그룹 방장 차단 확인 본문 */
export function BlockOwnerBody({
  question,
  effects,
  onConfirm,
  onClose,
}: {
  question: string;
  effects: string[];
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const lockRef = useRef(false);

  async function handleConfirm() {
    if (busy || lockRef.current) return;
    lockRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      await onConfirm();
    } catch (e) {
      setErr(rpcErrorKo(e));
      lockRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{question}</p>
      <ul className="block-effects">
        {effects.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {err && <span className="err" role="alert">{err}</span>}
      <div className="sheet-actions">
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
          <span className="t-cap">취소</span>
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={handleConfirm}>
          <span className="t-cap">{busy ? '차단 중…' : '차단하고 나가기'}</span>
        </button>
      </div>
    </div>
  );
}

export function BlockOwnerSheet({
  title,
  question,
  effects,
  onConfirm,
  onClose,
}: {
  title: string;
  question: string;
  effects: string[];
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <BlockOwnerBody question={question} effects={effects} onConfirm={onConfirm} onClose={onClose} />
    </Sheet>
  );
}
