import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MarbleSwitch } from '../components/MarbleSwitch';
import { MorphIcon, useMorphConfirm } from '../components/MorphIcon';
import { PageHead } from '../components/ui';
import { rpcErrorKo } from '../data/authErrors';
import { cloud, type Invite, type Peer } from '../data/cloud';
import { useStore } from '../data/store';
import { maskProfanity } from '../domain/wordFilter';

const inviteUrl = (token: string) => `${window.location.origin}/invite/${token}`;

export async function shareLink(url: string, title: string) {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return '공유 창을 열었습니다.';
    } catch {
      /* 취소하면 복사로 */
    }
  }
  await navigator.clipboard.writeText(url);
  return '링크를 복사했습니다.';
}

export function Sharing() {
  const { userId } = useStore();
  const [peers, setPeers] = useState<Peer[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [canComment, setCanComment] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const createMorph = useMorphConfirm();
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const inviteMorph = useMorphConfirm();

  const load = useCallback(async () => {
    try {
      const [p, i] = await Promise.all([cloud.peers(), cloud.invites()]);
      setPeers(p);
      setInvites(i);
    } catch (e) {
      setMsg(rpcErrorKo(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const act = async (fn: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setMsg(null);
    try {
      await fn();
      if (done) setMsg(done);
      await load();
      return true;
    } catch (e) {
      setMsg(rpcErrorKo(e));
      return false;
    }
  };

  const viewers = (peers ?? []).filter((p) => p.iShare);
  const owners = (peers ?? []).filter((p) => p.sharesWithMe);
  const live = invites.filter((i) => new Date(i.expiresAt) > new Date());

  return (
    <>
      <PageHead back="/more" title="기록 공유" />

      <div className="section-title">공유받은 기록</div>
      <section className="card" style={{ padding: '4px 16px' }}>
        {owners.map((p) => {
          const shownName = maskProfanity(p.displayName);
          return (
          <div key={p.userId} className="list-row">
            <Link to={`/shared/${p.userId}`} style={{ flex: 1, minHeight: 44, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <div style={{ fontWeight: 600 }}>{shownName}</div>
              <div className="muted" style={{ fontSize: 13 }}>{p.iCanComment ? '읽기 · 댓글 가능' : '읽기 전용'}</div>
            </Link>
            <button className="btn small ghost" onClick={() => confirm(`${shownName}님의 기록을 더 이상 보지 않을까요?`) && act(() => cloud.leaveShare(p.userId, userId!))}><span className="t-cap">그만 보기</span></button>
          </div>
          );
        })}
        {peers && !owners.length && <div className="empty">공유받은 기록이 없습니다. 상대가 보낸 초대 링크를 열면 여기에 나타납니다.</div>}
        {!peers && <div className="empty">불러오는 중…</div>}
      </section>

      <div className="section-title">내 기록을 보는 사람</div>
      <section className="card" style={{ padding: '4px 16px' }}>
        {viewers.map((p) => {
          const shownName = maskProfanity(p.displayName);
          return (
          <div key={p.userId} className="list-row">
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <div style={{ fontWeight: 600 }}>{shownName}</div>
              <MarbleSwitch
                style={{ fontSize: 13 }}
                checked={p.canCommentOnMe}
                onCheckedChange={async (next) => {
                  const ok = await act(() => cloud.setViewerComment(p.userId, userId!, next));
                  if (!ok) throw new Error('save_failed');
                }}
                label="댓글 허용"
              />
            </span>
            <button className="btn small danger ghost" onClick={() => confirm(`${shownName}님이 더 이상 내 기록을 보지 못하게 할까요?`) && act(() => cloud.revokeViewer(p.userId, userId!))}><span className="t-cap">공유 중단</span></button>
          </div>
          );
        })}
        {peers && !viewers.length && <div className="empty">아직 아무도 내 기록을 보지 않습니다.</div>}
      </section>

      <div className="section-title">초대 링크 만들기</div>
      <section className="card" style={{ display: 'grid', gap: 10 }}>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>링크를 받은 사람이 로그인하면 내 기록 전체(체중·식단·운동·목표 메모)를 <b>읽기 전용</b>으로 볼 수 있습니다. 링크는 7일 뒤 만료되고 한 번 쓰면 사라집니다.</p>
        <MarbleSwitch
          checked={canComment}
          onCheckedChange={setCanComment}
          label="댓글 허용 (코치 피드백용)"
        />
        <button className="btn primary block" onClick={() => act(async () => {
          const inv = await cloud.createInvite(canComment);
          setMsg(await shareLink(inviteUrl(inv.token), '내 운동 기록 공유'));
          createMorph.trigger();
        })}>
          <span className="t-cap">
            <MorphIcon name={createMorph.confirmed ? 'check' : 'share'} size={15} />
            <span>링크 만들어 보내기</span>
          </span>
          <span className="sr-only" aria-live="polite">{createMorph.confirmed ? '링크 준비 완료' : ''}</span>
        </button>
        {live.map((i) => {
          const isSent = inviteMorph.confirmed && copiedToken === i.token;
          return (
          <div key={i.token} className="list-row" style={{ padding: 0 }}>
            <span className="muted" style={{ fontSize: 13 }}>
              {i.canComment ? '댓글 허용' : '읽기 전용'} · {new Date(i.expiresAt).toLocaleDateString('ko-KR')}까지
            </span>
            <span style={{ display: 'flex', gap: 4 }}>
              <button
                className="btn small"
                onClick={() => shareLink(inviteUrl(i.token), '내 운동 기록 공유').then(
                  (res) => { setMsg(res); setCopiedToken(i.token); inviteMorph.trigger(); },
                  () => setMsg('복사하지 못했습니다.'),
                )}
              >
                <span className="t-cap">
                  <MorphIcon name={isSent ? 'check' : 'share'} size={14} />
                  <span>보내기</span>
                </span>
                <span className="sr-only" aria-live="polite">{isSent ? '링크 복사됨' : ''}</span>
              </button>
              <button className="btn small ghost" onClick={() => act(() => cloud.deleteInvite(i.token))}><span className="t-cap">취소</span></button>
            </span>
          </div>
          );
        })}
        {msg && <span className="muted" role="status">{msg}</span>}
      </section>
    </>
  );
}
