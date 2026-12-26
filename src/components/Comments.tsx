import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sheet } from './ui';
import { rpcErrorKo } from '../data/authErrors';
import { cloud, type ReportReason } from '../data/cloud';
import { useStore } from '../data/store';
import type { Comment } from '../domain/types';

const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'spam', label: '스팸·광고' },
  { value: 'harassment', label: '욕설·괴롭힘' },
  { value: 'hate', label: '혐오·차별' },
  { value: 'sexual', label: '음란·부적절' },
  { value: 'self_harm', label: '자해·위험' },
  { value: 'other', label: '기타' },
];

/** 날짜별 댓글 (공유받은 사람·코치가 남기고, 기록 주인이 읽고 답한다) */
export function Comments({ date }: { date: string }) {
  const { snap, canComment, userId, ownerId, readOnly, addComment, deleteComment, removeCommentsByAuthor, syncNow, mode } = useStore();
  const nav = useNavigate();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const [menuId, setMenuId] = useState<string | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  const [reportTarget, setReportTarget] = useState<Comment | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [detail, setDetail] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportErr, setReportErr] = useState<string | null>(null);
  const [reportDone, setReportDone] = useState(false);
  const reportLockRef = useRef(false);

  const [blockTarget, setBlockTarget] = useState<Comment | null>(null);
  const [blockBusy, setBlockBusy] = useState(false);
  const [blockErr, setBlockErr] = useState<string | null>(null);
  const [blockShareEnded, setBlockShareEnded] = useState(false);
  const blockLockRef = useRef(false);

  useEffect(() => {
    if (!menuId) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuId(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuId]);

  if (mode !== 'supabase') return null;
  const list = snap.comments.filter((c) => c.localDate === date).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  if (!list.length && !canComment) return null;

  async function send() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await addComment(date, text);
      setText('');
    } catch {
      /* 상태 표시줄에 오류 */
    } finally {
      setBusy(false);
    }
  }

  function openReport(c: Comment) {
    setMenuId(null);
    setReportTarget(c);
    setReason(null);
    setDetail('');
    setReportErr(null);
    setReportDone(false);
  }

  function closeReport() {
    if (reportBusy) return;
    setReportTarget(null);
  }

  async function submitReport() {
    if (!reportTarget || !reason || reportBusy || reportLockRef.current) return;
    if (detail.trim().length > 500) {
      setReportErr('상세 내용은 500자 이하로 입력해 주세요.');
      return;
    }
    reportLockRef.current = true;
    setReportBusy(true);
    setReportErr(null);
    try {
      await cloud.reportComment(reportTarget.id, reason, detail.trim());
      setReportDone(true);
    } catch (e) {
      setReportErr(rpcErrorKo(e));
    } finally {
      reportLockRef.current = false;
      setReportBusy(false);
    }
  }

  function openBlock(c: Comment) {
    setMenuId(null);
    setBlockTarget(c);
    setBlockErr(null);
    setBlockShareEnded(false);
  }

  function closeBlock() {
    if (blockBusy) return;
    const ended = blockShareEnded;
    setBlockTarget(null);
    setBlockShareEnded(false);
    if (ended) nav('/sharing', { replace: true });
  }

  async function confirmBlock() {
    if (!blockTarget || blockBusy || blockLockRef.current) return;
    blockLockRef.current = true;
    setBlockBusy(true);
    setBlockErr(null);
    try {
      await cloud.blockUser(blockTarget.authorId);
      removeCommentsByAuthor(blockTarget.authorId);
      if (readOnly && ownerId === blockTarget.authorId) {
        setBlockShareEnded(true);
      } else {
        setBlockTarget(null);
        await syncNow().catch(() => {});
      }
    } catch (e) {
      setBlockErr(rpcErrorKo(e));
    } finally {
      blockLockRef.current = false;
      setBlockBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-title"><span>댓글</span><span className="muted num" style={{ fontSize: 13, fontWeight: 400 }}>{list.length}개</span></div>
      {list.map((c) => {
        const isMine = c.authorId === userId;
        const canDelete = isMine || (!readOnly && ownerId === userId);
        const canModerate = !isMine && !!c.authorId;
        const hasMenu = canDelete || canModerate;
        const menuOpen = menuId === c.id;
        return (
          <div key={c.id} className="comment">
            <div className="comment-head">
              <b className="comment-author">{isMine ? '나' : c.authorName}</b>
              <span className="muted num">{new Date(c.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              {hasMenu && (
                <div className="comment-more" ref={menuOpen ? menuWrapRef : undefined}>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="댓글 더보기"
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    onClick={() => setMenuId(menuOpen ? null : c.id)}
                  >
                    <span className="t-cap">⋯</span>
                  </button>
                  {menuOpen && (
                    <div className="comment-menu" role="menu">
                      {canModerate && (
                        <>
                          <button type="button" role="menuitem" className="comment-menu-item" onClick={() => openReport(c)}>
                            신고
                          </button>
                          <button type="button" role="menuitem" className="comment-menu-item danger" onClick={() => openBlock(c)}>
                            이 사람 차단
                          </button>
                        </>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          role="menuitem"
                          className="comment-menu-item danger"
                          onClick={() => {
                            setMenuId(null);
                            if (confirm('댓글을 삭제할까요?')) deleteComment(c).catch(() => {});
                          }}
                        >
                          삭제
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            <p>{c.body}</p>
          </div>
        );
      })}
      {!list.length && <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>{readOnly ? '응원이나 조언을 남겨 보세요.' : '아직 댓글이 없습니다.'}</p>}
      {canComment && (
        <div className="comment-form">
          <textarea value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="댓글 입력" rows={2} />
          <button className="btn primary" disabled={busy || !text.trim()} onClick={send}><span className="t-cap">등록</span></button>
        </div>
      )}

      {reportTarget && (
        <Sheet title="댓글 신고" onClose={closeReport}>
          {reportDone ? (
            <div style={{ display: 'grid', gap: 14 }}>
              <p className="ok" role="status" style={{ margin: 0, lineHeight: 1.55 }}>
                신고가 접수되었습니다. 검토 후 조치하며 상대방에게는 알리지 않습니다.
              </p>
              <div className="sheet-actions">
                <button type="button" className="btn primary" onClick={closeReport}><span className="t-cap">확인</span></button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                신고 대상: <b style={{ color: 'var(--text)' }}>{reportTarget.authorName}</b>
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
                        disabled={reportBusy}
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
                  disabled={reportBusy}
                  placeholder="구체적인 상황이 있다면 적어 주세요."
                  onChange={(e) => setDetail(e.target.value)}
                />
              </label>
              {reportErr && <span className="err" role="alert">{reportErr}</span>}
              <div className="sheet-actions">
                <button type="button" className="btn ghost" disabled={reportBusy} onClick={closeReport}><span className="t-cap">취소</span></button>
                <button type="button" className="btn primary" disabled={!reason || reportBusy} onClick={submitReport}>
                  <span className="t-cap">{reportBusy ? '접수 중…' : '신고하기'}</span>
                </button>
              </div>
            </div>
          )}
        </Sheet>
      )}

      {blockTarget && (
        <Sheet title="이 사람 차단" onClose={closeBlock}>
          {blockShareEnded ? (
            <div style={{ display: 'grid', gap: 14 }}>
              <p role="status" style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                <b>{blockTarget.authorName}</b>님을 차단했습니다. 기록 공유가 즉시 끊어져 공유 화면으로 이동합니다.
              </p>
              <div className="sheet-actions">
                <button type="button" className="btn primary" onClick={closeBlock}><span className="t-cap">공유 화면으로 이동</span></button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                {blockTarget.authorName}님을 차단할까요?
              </p>
              <ul className="block-effects">
                <li>서로의 댓글이 보이지 않습니다.</li>
                <li>주고받던 기록 공유가 즉시 끊깁니다.</li>
                <li>다시 공유 초대 링크로 들어올 수 없습니다.</li>
                <li>참여 중인 그룹에서 차단한 사람의 이름이 가려집니다.</li>
                <li>설정 &gt; 차단한 사람에서 언제든 차단을 해제할 수 있습니다.</li>
              </ul>
              {blockErr && <span className="err" role="alert">{blockErr}</span>}
              <div className="sheet-actions">
                <button type="button" className="btn ghost" disabled={blockBusy} onClick={closeBlock}><span className="t-cap">취소</span></button>
                <button type="button" className="btn danger" disabled={blockBusy} onClick={confirmBlock}>
                  <span className="t-cap">{blockBusy ? '차단 중…' : '차단하기'}</span>
                </button>
              </div>
            </div>
          )}
        </Sheet>
      )}
    </section>
  );
}
