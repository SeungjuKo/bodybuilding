import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PageHead } from '../../components/ui';
import { rpcErrorKo } from '../../data/authErrors';
import { cloud, type GymPreview } from '../../data/cloud';
import { useStore } from '../../data/store';
import { maskProfanity } from '../../domain/wordFilter';

export function GymInvite() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const { mode } = useStore();
  const [info, setInfo] = useState<GymPreview | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (mode !== 'supabase') return;
    setErr(null);
    setInfo(undefined);
    try {
      setInfo(await cloud.peekGym(code));
    } catch (e) {
      setErr(rpcErrorKo(e));
    }
  }, [code, mode]);

  useEffect(() => {
    sessionStorage.removeItem('after-login');
    void load();
  }, [load]);

  async function enterGym() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const gymId = await cloud.joinGym(code);
      nav(`/gyms/${gymId}`, { replace: true });
    } catch (e) {
      setErr(rpcErrorKo(e));
      setBusy(false);
    }
  }

  return (
    <div className="gym-page">
      <PageHead title="헬스장 초대" />
      <section className="card" style={{ display: 'grid', gap: 10 }}>
        {mode !== 'supabase' ? (
          <p className="muted" style={{ margin: 0 }}>로그인한 뒤 이용할 수 있습니다.</p>
        ) : err ? (
          <div className="gym-state-box" role="alert">
            <p className="err" style={{ margin: 0 }}>{err}</p>
            <button type="button" className="btn small" onClick={load}>
              <span className="t-cap">다시 시도</span>
            </button>
          </div>
        ) : info === undefined ? (
          <p className="muted" style={{ margin: 0 }}>확인 중…</p>
        ) : info === null ? (
          <p className="err" style={{ margin: 0 }}>{rpcErrorKo('gym_not_found')}</p>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: 16 }}>
              <b>{maskProfanity(info.name)}</b> <span className="muted num">· 기구 {info.machineCount}대</span>
            </p>
            {info.alreadyMember ? (
              <>
                <p className="muted gym-keep-all" style={{ margin: 0, fontSize: 14 }}>
                  이미 들어가 있는 헬스장입니다.
                </p>
                <button type="button" className="btn primary block" disabled={busy} onClick={enterGym}>
                  <span className="t-cap">{busy ? '여는 중…' : '헬스장 열기'}</span>
                </button>
              </>
            ) : (
              <>
                <p className="muted gym-keep-all" style={{ margin: 0, fontSize: 14 }}>
                  헬스장 주인과 다른 회원은 내 이름과 기록을 볼 수 없습니다.
                </p>
                <button type="button" className="btn primary block" disabled={busy} onClick={enterGym}>
                  <span className="t-cap">{busy ? '들어가는 중…' : '들어가기'}</span>
                </button>
              </>
            )}
          </>
        )}
        <button type="button" className="btn ghost block" onClick={() => nav('/', { replace: true })}>
          <span className="t-cap">내 기록으로</span>
        </button>
      </section>
    </div>
  );
}
