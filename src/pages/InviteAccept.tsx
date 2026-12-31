import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { rpcErrorKo } from '../data/authErrors';
import { cloud } from '../data/cloud';
import { maskProfanity } from '../domain/wordFilter';

export function InviteAccept() {
  const { token = '' } = useParams();
  const nav = useNavigate();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof cloud.peekInvite>> | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    sessionStorage.removeItem('after-login');
    cloud.peekInvite(token).then(setInfo, (e) => setErr(rpcErrorKo(e)));
  }, [token]);

  async function accept() {
    setBusy(true);
    try {
      const owner = await cloud.acceptInvite(token);
      nav(`/shared/${owner}`, { replace: true });
    } catch (e) {
      setErr(rpcErrorKo(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead title="기록 공유 초대" />
      <section className="card" style={{ display: 'grid', gap: 10 }}>
        {err ? <p className="err" style={{ margin: 0 }}>{err}</p>
          : info === undefined ? <p className="muted">확인 중…</p>
          : info === null ? <p className="err" style={{ margin: 0 }}>{rpcErrorKo('invite_not_found')}</p>
          : info.isSelf ? <p style={{ margin: 0 }}>{rpcErrorKo('invite_self')}</p>
          : info.expired ? <p className="err" style={{ margin: 0 }}>{rpcErrorKo('invite_expired')}</p>
          : (
            <>
              <p style={{ margin: 0 }}><b>{maskProfanity(info.ownerName)}</b>님이 운동 기록을 공유했습니다.</p>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                수락하면 {maskProfanity(info.ownerName)}님의 체중·식단·운동 기록을 읽기 전용으로 볼 수 있습니다{info.canComment ? ' (댓글 가능)' : ''}.
                내 기록은 공유되지 않습니다.
              </p>
              <button className="btn primary block" disabled={busy} onClick={accept}><span className="t-cap">수락하고 보기</span></button>
            </>
          )}
        <button className="btn ghost block" onClick={() => nav('/', { replace: true })}><span className="t-cap">내 기록으로</span></button>
      </section>
    </>
  );
}
