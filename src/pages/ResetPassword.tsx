import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authErrorKo } from '../data/authErrors';
import { supabase } from '../data/supabaseRepo';

/** 비밀번호 재설정 메일의 링크로 들어온 화면 (링크가 임시 로그인 세션을 만든다) */
export function ResetPassword({ hasSession, onDone }: { hasSession: boolean; onDone: () => void }) {
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setMsg('비밀번호는 8자 이상으로 정하세요.');
    if (pw !== pw2) return setMsg('두 비밀번호가 다릅니다.');
    setBusy(true);
    const { error } = await supabase!.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setMsg(authErrorKo(error));
    onDone();
    nav('/', { replace: true });
  }

  return (
    <div className="app">
      <div className="center">
        <h1 style={{ margin: 0 }}>새 비밀번호</h1>
        {!hasSession ? (
          <div className="card" style={{ width: '100%' }}>
            <p>재설정 링크가 만료되었거나 이미 사용되었습니다. 로그인 화면에서 다시 요청하세요.</p>
            <button className="btn primary block" onClick={() => { onDone(); nav('/', { replace: true }); }}><span className="t-cap">로그인 화면으로</span></button>
          </div>
        ) : (
          <form onSubmit={submit} className="card" style={{ width: '100%', display: 'grid', gap: 10 }}>
            <label className="field"><span>새 비밀번호 (8자 이상)</span><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            <label className="field"><span>한 번 더</span><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
            {msg && <span className="err">{msg}</span>}
            <button className="btn primary block" disabled={busy}><span className="t-cap">{busy ? '저장 중…' : '비밀번호 바꾸기'}</span></button>
          </form>
        )}
      </div>
    </div>
  );
}
