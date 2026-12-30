import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { captchaEnabled, Turnstile } from '../components/Turnstile';
import { authErrorKo } from '../data/authErrors';
import { supabase } from '../data/supabaseRepo';

const SIGNUP_OPEN = import.meta.env.VITE_SIGNUP !== 'off';
const KAKAO = import.meta.env.VITE_AUTH_KAKAO === 'on';
type Mode = 'in' | 'up' | 'forgot';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agree, setAgree] = useState(false);
  const [mode, setMode] = useState<Mode>('in');
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const onToken = useCallback((t: string | null) => setCaptcha(t), []);
  const pendingJoin = sessionStorage.getItem('after-login');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    if (mode === 'up' && !agree) return setMsg({ text: '만 14세 이상이며 이용약관과 개인정보 수집·이용에 동의해야 가입할 수 있습니다.' });
    if (mode === 'up' && password.length < 8) return setMsg({ text: '비밀번호는 8자 이상으로 정하세요.' });
    if (captchaEnabled && !captcha) return setMsg({ text: '봇 확인을 마쳐 주세요.' });
    setBusy(true);
    setMsg(null);
    const captchaToken = captcha ?? undefined;
    const origin = window.location.origin;
    const { error } =
      mode === 'in'
        ? await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } })
        : mode === 'up'
          ? await supabase.auth.signUp({
              email, password,
              options: { emailRedirectTo: origin, captchaToken, data: { privacy_accepted_at: new Date().toISOString() } },
            })
          : await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/reset-password`, captchaToken });
    setBusy(false);
    setResetKey((k) => k + 1);
    if (error) return setMsg({ text: authErrorKo(error) });
    if (mode === 'up') setMsg({ ok: true, text: `${email}로 가입 확인 메일을 보냈습니다. 메일의 링크를 누른 뒤 로그인하세요. (메일이 없으면 스팸함도 확인하세요)` });
    if (mode === 'forgot') setMsg({ ok: true, text: '비밀번호 재설정 메일을 보냈습니다. 메일의 링크를 눌러 새 비밀번호를 정하세요.' });
  }

  async function kakao() {
    if (!supabase) return;
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'kakao', options: { redirectTo: window.location.origin } });
    if (error) setMsg({ text: authErrorKo(error) });
  }

  const title = mode === 'in' ? '로그인' : mode === 'up' ? '계정 만들기' : '비밀번호 재설정';
  return (
    <div className="app">
      <div className="center" style={{ minHeight: '80dvh' }}>
        <div style={{ textAlign: 'center' }}>
          <img src="/icon-192.png?v=5" alt="" width={56} height={56} className="login-icon" />
          <h1 style={{ margin: '8px 0 0' }}>보디빌딩</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>체중 · 식단 · 운동 기록</p>
        </div>
        {pendingJoin && <p className="banner" style={{ width: '100%' }}>로그인하면 받은 초대를 이어서 확인합니다.</p>}
        <form onSubmit={submit} className="card" style={{ width: '100%', display: 'grid', gap: 10 }} noValidate>
          <div className="card-title" style={{ marginBottom: 0 }}>{title}</div>
          <label className="field"><span>이메일</span>
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          {mode !== 'forgot' && (
            <label className="field"><span>비밀번호{mode === 'up' && ' (8자 이상)'}</span>
              <input type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={password}
                onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'up' ? 8 : 6} />
            </label>
          )}
          {mode === 'up' && (
            <label className="check-row">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>
                만 14세 이상이며 <Link to="/terms" target="_blank" className="link">이용약관</Link>과{' '}
                <Link to="/privacy" target="_blank" className="link">개인정보 수집·이용</Link>에 동의합니다 (필수).
                이메일과 직접 입력한 체중·식단·운동 기록을 기록 보관 목적으로 저장합니다.
              </span>
            </label>
          )}
          <Turnstile onToken={onToken} resetKey={resetKey} />
          {msg && <span className={msg.ok ? 'ok' : 'err'} role="status">{msg.text}</span>}
          <button className="btn primary block" disabled={busy || (mode === 'up' && !agree)}>
            <span className="t-cap">{busy ? '처리 중…' : mode === 'in' ? '로그인' : mode === 'up' ? '가입하기' : '재설정 메일 보내기'}</span>
          </button>
          {KAKAO && mode === 'in' && (
            <button type="button" className="btn block kakao" onClick={kakao}><span className="t-cap">카카오로 계속하기</span></button>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
            {mode !== 'in' && <button type="button" className="btn ghost small" onClick={() => { setMode('in'); setMsg(null); }}><span className="t-cap">로그인으로</span></button>}
            {mode === 'in' && SIGNUP_OPEN && <button type="button" className="btn ghost small" onClick={() => { setMode('up'); setMsg(null); }}><span className="t-cap">계정 만들기</span></button>}
            {mode === 'in' && <button type="button" className="btn ghost small" onClick={() => { setMode('forgot'); setMsg(null); }}><span className="t-cap">비밀번호를 잊었어요</span></button>}
          </div>
          {!SIGNUP_OPEN && mode === 'in' && <p className="muted" style={{ fontSize: 13, margin: 0 }}>지금은 초대받은 사람만 가입할 수 있습니다.</p>}
        </form>
        <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 4 }}>
          <Link to="/terms" className="muted" style={{ fontSize: 13, minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 10px' }}>이용약관</Link>
          <Link to="/privacy" className="muted" style={{ fontSize: 13, minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 10px' }}>개인정보 처리방침</Link>
          <Link to="/account-deletion" className="muted" style={{ fontSize: 13, minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 10px' }}>탈퇴 안내</Link>
        </div>
      </div>
    </div>
  );
}
