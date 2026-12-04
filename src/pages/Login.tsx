import { useState } from 'react';
import { supabase } from '../data/supabaseRepo';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setMsg(null);
    const { error } = mode === 'in'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (error) setMsg(error.message);
    else if (mode === 'up') setMsg('가입 확인 메일을 확인한 뒤 로그인하세요.');
  }

  return (
    <div className="app">
      <div className="center">
        <h1 style={{ margin: 0 }}>보디빌딩</h1>
        <form onSubmit={submit} className="card" style={{ width: '100%', display: 'grid', gap: 10 }}>
          <label className="field"><span>이메일</span><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label className="field"><span>비밀번호</span><input type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} /></label>
          {msg && <span className="muted">{msg}</span>}
          <button className="btn primary block" disabled={busy}>{mode === 'in' ? '로그인' : '가입'}</button>
          <button type="button" className="btn ghost block" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
            {mode === 'in' ? '계정 만들기' : '이미 계정이 있어요'}
          </button>
        </form>
      </div>
    </div>
  );
}
