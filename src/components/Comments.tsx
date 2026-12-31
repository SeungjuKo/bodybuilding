import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ReportSheet } from './ReportSheet';
import { Sheet } from './ui';
import { rpcErrorKo } from '../data/authErrors';
import { cloud } from '../data/cloud';
import { useStore } from '../data/store';
import { containsProfanity, maskProfanity, WORD_FILTER_ERROR } from '../domain/wordFilter';
import type { Comment } from '../domain/types';

/** 날짜별 댓글 (공유받은 사람·코치가 남기고, 기록 주인이 읽고 답한다) */
export function Comments({ date }: { date: string }) {
  const { snap, canComment, userId, ownerId, readOnly, addComment, deleteComment, removeCommentsByAuthor, syncNow, mode } = useStore();
  const nav = useNavigate();
  const [text, setText] = useState('');
  const [commentErr, setCommentErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [menuId, setMenuId] = useState<string | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  const [reportTarget, setReportTarget] = useState<Comment | null>(null);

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
    if (containsProfanity(text)) {
      setCommentErr(WORD_FILTER_ERROR);
      return;
    }
    setCommentErr(null);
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
        const shownAuthor = isMine ? '나' : maskProfanity(c.authorName);
        const shownBody = isMine ? c.body : maskProfanity(c.body);
        return (
          <div key={c.id} className="comment">
            <div className="comment-head">
              <b className="comment-author">{shownAuthor}</b>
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
            <p>{shownBody}</p>
          </div>
        );
      })}
      {!list.length && <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>{readOnly ? '응원이나 조언을 남겨 보세요.' : '아직 댓글이 없습니다.'}</p>}
      {canComment && (
        <>
          <div className="comment-form">
            <textarea
              className={commentErr ? 'invalid' : undefined}
              aria-invalid={commentErr ? true : undefined}
              value={text}
              maxLength={1000}
              onChange={(e) => {
                setText(e.target.value);
                if (commentErr) setCommentErr(null);
              }}
              placeholder="댓글 입력"
              rows={2}
            />
            <button className="btn primary" disabled={busy || !text.trim()} onClick={send}><span className="t-cap">등록</span></button>
          </div>
          {commentErr && <span className="err" role="alert" style={{ display: 'block', marginTop: 6 }}>{commentErr}</span>}
        </>
      )}

      {reportTarget && (
        <ReportSheet
          title="댓글 신고"
          targetLabel={maskProfanity(reportTarget.authorName)}
          onSubmit={(r, d) => cloud.reportComment(reportTarget.id, r, d)}
          onClose={() => setReportTarget(null)}
        />
      )}

      {blockTarget && (
        <Sheet title="이 사람 차단" onClose={closeBlock}>
          {blockShareEnded ? (
            <div style={{ display: 'grid', gap: 14 }}>
              <p role="status" style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                <b>{maskProfanity(blockTarget.authorName)}</b>님을 차단했습니다. 기록 공유가 즉시 끊어져 공유 화면으로 이동합니다.
              </p>
              <div className="sheet-actions">
                <button type="button" className="btn primary" onClick={closeBlock}><span className="t-cap">공유 화면으로 이동</span></button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                {maskProfanity(blockTarget.authorName)}님을 차단할까요?
              </p>
              <ul className="block-effects">
                <li>서로의 댓글이 보이지 않습니다.</li>
                <li>주고받던 기록 공유가 즉시 끊깁니다.</li>
                <li>다시 공유 초대 링크로 들어올 수 없습니다.</li>
                <li>참여 중인 그룹에서 차단한 사람의 이름이 가려집니다.</li>
                <li>상대가 주인인 헬스장이나 방장인 그룹에 들어가 있다면 자동으로 나가게 되며, 초대 코드로 다시 들어갈 수 없습니다.</li>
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
