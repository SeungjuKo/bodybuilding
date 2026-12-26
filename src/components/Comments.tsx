import { useState } from 'react';
import { useStore } from '../data/store';

/** 날짜별 댓글 (공유받은 사람·코치가 남기고, 기록 주인이 읽고 답한다) */
export function Comments({ date }: { date: string }) {
  const { snap, canComment, userId, ownerId, readOnly, addComment, deleteComment, mode } = useStore();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (mode !== 'supabase') return null;
  const list = snap.comments.filter((c) => c.localDate === date).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  if (!list.length && !canComment) return null;
  async function send() {
    if (!text.trim()) return;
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
  return (
    <section className="card">
      <div className="card-title"><span>댓글</span><span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>{list.length}개</span></div>
      {list.map((c) => (
        <div key={c.id} className="comment">
          <div className="comment-head">
            <b>{c.authorId === userId ? '나' : c.authorName}</b>
            <span className="muted">{new Date(c.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            {(c.authorId === userId || (!readOnly && ownerId === userId)) && (
              <button className="icon-btn" aria-label="댓글 삭제" onClick={() => confirm('댓글을 삭제할까요?') && deleteComment(c).catch(() => {})}><span className="t-cap">✕</span></button>
            )}
          </div>
          <p>{c.body}</p>
        </div>
      ))}
      {!list.length && <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>{readOnly ? '응원이나 조언을 남겨 보세요.' : '아직 댓글이 없습니다.'}</p>}
      {canComment && (
        <div className="comment-form">
          <textarea value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="댓글 입력" rows={2} />
          <button className="btn primary" disabled={busy || !text.trim()} onClick={send}><span className="t-cap">등록</span></button>
        </div>
      )}
    </section>
  );
}
