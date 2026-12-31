import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { GoalForm } from '../components/GoalForm';
import { importLocal } from '../data/localRepo';
import { errMsg, useStore } from '../data/store';
import { supabase } from '../data/supabaseRepo';
import { DEFAULT_TIME_ZONE } from '../domain/types';
import { isValidTimeZone } from '../domain/dates';
import { containsProfanity, WORD_FILTER_ERROR } from '../domain/wordFilter';

/** 처음 사용하는 사람: (클라우드) 동의·이름 → 첫 목표 */
export function Onboarding() {
  const { mode, profile, snap } = useStore();
  const needProfile = mode === 'supabase' && !profile?.privacyAcceptedAt;
  return (
    <>
      <header className="page-head"><h1>시작하기</h1></header>
      <ol className="steps">
        {mode === 'supabase' && <li className={needProfile ? 'on' : 'done'}>동의·이름</li>}
        <li className={!needProfile && snap.goals.length === 0 ? 'on' : ''}>첫 목표</li>
      </ol>
      {needProfile ? <ProfileStep /> : <GoalStep />}
    </>
  );
}

function ProfileStep() {
  const { profile, saveProfile } = useStore();
  const [name, setName] = useState(profile?.displayName ?? '');
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase?.auth.getUser().then(({ data }) => {
      if (data.user?.user_metadata?.privacy_accepted_at) setAgree(true);
      if (!name && data.user?.email) setName(data.user.email.split('@')[0].slice(0, 30));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function next() {
    if (!agree) return setErr('만 14세 이상이며 이용약관과 개인정보 수집·이용에 동의해야 사용할 수 있습니다.');
    const trimmed = name.trim();
    if (!trimmed) return setErr('표시 이름을 입력하세요.');
    if (containsProfanity(trimmed)) return setErr(WORD_FILTER_ERROR);
    setErr(null);
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setBusy(true);
    try {
      await saveProfile({
        displayName: trimmed.slice(0, 30),
        timeZone: profile?.timeZone ?? (isValidTimeZone(device) ? device : DEFAULT_TIME_ZONE),
        privacyAcceptedAt: new Date().toISOString(),
      });
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card" style={{ display: 'grid', gap: 12 }}>
      <label className="field"><span>표시 이름 (공유·그룹·댓글에 보이는 이름)</span>
        <input
          className={err === WORD_FILTER_ERROR ? 'invalid' : undefined}
          aria-invalid={err === WORD_FILTER_ERROR ? true : undefined}
          value={name}
          maxLength={30}
          onChange={(e) => {
            setName(e.target.value);
            if (err === WORD_FILTER_ERROR) setErr(null);
          }}
          autoFocus
        />
      </label>
      <label className="check-row">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>
          만 14세 이상이며 <Link to="/terms" target="_blank" className="link">이용약관</Link>과{' '}
          <Link to="/privacy" target="_blank" className="link">개인정보 수집·이용</Link>에 동의합니다 (필수).
          이메일과 직접 입력한 체중·식단·운동 기록을 저장하며, 내가 허락한 사람에게만 공유됩니다.
        </span>
      </label>
      {err && <span className="err" role="alert">{err}</span>}
      <button className="btn primary block" disabled={busy || !agree} onClick={next}><span className="t-cap">{busy ? '저장 중…' : '다음'}</span></button>
      <button className="btn ghost small" onClick={() => supabase?.auth.signOut()}><span className="t-cap">다른 계정으로 로그인</span></button>
    </section>
  );
}

function GoalStep() {
  const { mode, reload } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>
        목표 기간 동안 매일 체중·식단·운동을 기록하면 목표 체중 경로, 칼로리 마일리지, 주간·기간 통계를 자동으로 계산합니다.
      </p>
      <GoalForm onSaved={() => reload().catch(() => {})} submitLabel="시작하기" />
      {mode === 'local' && (
        <section className="card" style={{ display: 'grid', gap: 8 }}>
          <span className="muted" style={{ fontSize: 14 }}>다른 기기에서 받은 백업 파일이 있나요?</span>
          <button className="btn" onClick={() => fileRef.current?.click()}><span className="t-cap">백업 파일 가져오기</span></button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              importLocal(await file.text());
              await reload();
            } catch (err) {
              setMsg(errMsg(err));
            }
          }} />
          {msg && <span className="err">{msg}</span>}
        </section>
      )}
    </>
  );
}
