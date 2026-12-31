import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHead } from '../../components/ui';
import { rpcErrorKo } from '../../data/authErrors';
import { cloud, type GymOverview } from '../../data/cloud';
import { useStore } from '../../data/store';
import { containsProfanity, maskProfanity, WORD_FILTER_ERROR } from '../../domain/wordFilter';
import { extractGymCode } from './gymHelpers';

export function GymsList() {
  const nav = useNavigate();
  const { mode } = useStore();
  const [gyms, setGyms] = useState<GymOverview[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (mode !== 'supabase') return;
    setLoadErr(null);
    try {
      setGyms(await cloud.gymOverview());
    } catch (e) {
      setLoadErr(rpcErrorKo(e));
    }
  }, [mode]);

  useEffect(() => {
    void load();
  }, [load]);

  if (mode !== 'supabase') {
    return (
      <>
        <PageHead back="/more" title="헬스장" />
        <section className="card">
          <p className="muted" style={{ margin: 0 }}>로그인한 뒤 이용할 수 있습니다.</p>
        </section>
      </>
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    if (containsProfanity(trimmed)) {
      setNameErr(WORD_FILTER_ERROR);
      return;
    }
    setNameErr(null);
    setCreating(true);
    setActionErr(null);
    try {
      const id = await cloud.createGym(trimmed);
      nav(`/gyms/${id}`);
    } catch (err) {
      setActionErr(rpcErrorKo(err));
      setCreating(false);
    }
  }

  function handleJoinCode(e: React.FormEvent) {
    e.preventDefault();
    const extracted = extractGymCode(code);
    if (extracted.length < 6) return;
    nav(`/gym/${extracted}`);
  }

  return (
    <div className="gym-page">
      <PageHead back="/more" title="헬스장" />

      <section className="card" style={{ padding: '4px 16px' }}>
        {loadErr ? (
          <div className="gym-state-box" role="alert">
            <p className="err" style={{ margin: 0 }}>{loadErr}</p>
            <button type="button" className="btn small" onClick={load}>
              <span className="t-cap">다시 시도</span>
            </button>
          </div>
        ) : gyms === null ? (
          <div className="empty">불러오는 중…</div>
        ) : gyms.length === 0 ? (
          <div className="empty">등록된 헬스장이 없습니다.</div>
        ) : (
          gyms.map((g) => (
            <Link key={g.gymId} to={`/gyms/${g.gymId}`} className="list-row gym-list-row">
              <span className="gym-list-name">{g.isOwner ? g.name : maskProfanity(g.name)}</span>
              <span className="gym-list-meta num">
                기구 {g.machineCount}대
              </span>
            </Link>
          ))
        )}
      </section>

      <div className="section-title">새 헬스장 만들기</div>
      <section className="card">
        <form onSubmit={handleCreate} style={{ display: 'grid', gap: 10 }}>
          <label className="field">
            <span>헬스장 이름</span>
            <input
              className={nameErr ? 'invalid' : undefined}
              aria-invalid={nameErr ? true : undefined}
              value={name}
              maxLength={40}
              onChange={(e) => {
                setName(e.target.value);
                if (nameErr) setNameErr(null);
              }}
              placeholder="예: 우리 동네 헬스장"
            />
          </label>
          {nameErr && <span className="err" role="alert">{nameErr}</span>}
          <button type="submit" className="btn primary" disabled={creating || !name.trim()}>
            <span className="t-cap">{creating ? '만드는 중…' : '만들기'}</span>
          </button>
        </form>
      </section>

      <div className="section-title">초대 코드로 들어가기</div>
      <section className="card">
        <form onSubmit={handleJoinCode} style={{ display: 'grid', gap: 10 }}>
          <label className="field">
            <span>초대 코드</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="초대 코드 또는 링크 붙여넣기"
            />
          </label>
          <button type="submit" className="btn" disabled={extractGymCode(code).length < 6}>
            <span className="t-cap">들어가기</span>
          </button>
        </form>
      </section>

      {actionErr && <p className="err" role="alert">{actionErr}</p>}
    </div>
  );
}
