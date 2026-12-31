import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { clearAccountLocalData } from '../data/accountCleanup';
import { authErrorKo, rpcErrorKo } from '../data/authErrors';
import { cloud, type BlockedUser } from '../data/cloud';
import { useBodyFigure, writeBodyFigure, type BodyFigure } from '../data/bodyFigure';
import { appVersion } from '../data/errorLog';
import { exportCsv, exportJson } from '../data/exportData';
import { importLocal } from '../data/localRepo';
import { currentSubscription, disablePush, enablePush, pushSupported } from '../data/push';
import { errMsg, useStore } from '../data/store';
import { supabase } from '../data/supabaseRepo';
import { isValidTimeZone, type WeekStart } from '../domain/dates';
import { isBlockedOnEdit, maskProfanity, WORD_FILTER_ERROR } from '../domain/wordFilter';
import { pressSoundOn, setPressSound, subscribePressSound } from '../pressSound';
import { MarbleSwitch } from '../components/MarbleSwitch';

const ZONES = ['Asia/Seoul', 'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Bangkok', 'Asia/Kolkata', 'Asia/Dubai',
  'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Denver',
  'America/Los_Angeles', 'America/Vancouver', 'Australia/Sydney', 'Pacific/Auckland', 'Pacific/Honolulu', 'UTC'];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const ENV = import.meta.env.VITE_VERCEL_ENV || (import.meta.env.DEV ? 'development' : 'local');

export function Settings() {
  const { mode } = useStore();
  return (
    <>
      <PageHead back="/more" title="설정" />
      {mode === 'supabase' && <AccountSection />}
      <TimeZoneSection />
      <WeekStartSection />
      <BodyFigureSection />
      <SoundSection />
      {mode === 'supabase' && <ReminderSection />}
      <DataSection />
      {mode === 'supabase' && <PasswordSection />}
      {mode === 'supabase' && <BlockSection />}
      <DangerSection />
      <p className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
        {mode === 'supabase' ? '클라우드 저장' : '로컬 저장'} · {ENV} · {appVersion} · <Link to="/terms" className="link">이용약관</Link> · <Link to="/privacy" className="link">개인정보 처리방침</Link> · <Link to="/account-deletion" className="link">탈퇴 안내</Link>
      </p>
      <p className="muted" style={{ fontSize: 12, textAlign: 'center', marginTop: 4 }}>
        이 앱은 의료기기가 아닙니다. 건강에 문제가 있으면 의사와 상의하세요.
      </p>
    </>
  );
}

function AccountSection() {
  const { profile, saveProfile } = useStore();
  const [email, setEmail] = useState('');
  const [name, setName] = useState(profile?.displayName ?? '');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    supabase?.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ''));
  }, []);
  async function saveName() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === profile?.displayName || saving) return;
    if (isBlockedOnEdit(trimmed, profile?.displayName)) {
      setNameErr(WORD_FILTER_ERROR);
      return;
    }
    setNameErr(null);
    setSaving(true);
    try {
      await saveProfile({ displayName: trimmed });
    } catch (e) {
      setNameErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="section-title">계정</div>
      <section className="card" style={{ display: 'grid', gap: 10 }}>
        <div className="muted" style={{ fontSize: 14 }}>로그인 이메일 · <b style={{ color: 'var(--text)' }}>{email || '…'}</b></div>
        <label className="field"><span>표시 이름 (공유·그룹·댓글에 보임)</span>
          <input
            className={nameErr ? 'invalid' : undefined}
            aria-invalid={nameErr ? true : undefined}
            value={name}
            maxLength={30}
            onChange={(e) => {
              setName(e.target.value);
              if (nameErr) setNameErr(null);
            }}
          />
        </label>
        {nameErr && <span className="err" role="alert">{nameErr}</span>}
        <div className="form-actions">
          <button className="btn primary" disabled={saving || !name.trim() || name.trim() === profile?.displayName}
            onClick={saveName}><span className="t-cap">{saving ? '저장 중…' : '이름 저장'}</span></button>
        </div>
        <button className="btn block" onClick={() => supabase?.auth.signOut()}><span className="t-cap">로그아웃</span></button>
      </section>
    </>
  );
}

function TimeZoneSection() {
  const { timeZone, saveProfile, today } = useStore();
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = [...new Set([timeZone, device, ...ZONES])].filter(isValidTimeZone);
  return (
    <>
      <div className="section-title">시간대</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <label className="field"><span>하루가 바뀌는 기준 (오늘: {today})</span>
          <select value={timeZone} onChange={(e) => saveProfile({ timeZone: e.target.value }).catch(() => {})}>
            {zones.map((z) => <option key={z} value={z}>{z}{z === device ? ' (이 기기)' : ''}</option>)}
          </select>
        </label>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>해외에 머무는 동안 바꾸면 그 나라 자정에 날짜가 넘어갑니다. 이미 쓴 기록의 날짜는 바뀌지 않습니다.</p>
      </section>
    </>
  );
}

function BodyFigureSection() {
  const value = useBodyFigure();
  const pick = (next: BodyFigure) => { writeBodyFigure(next); };
  return (
    <>
      <div className="section-title">내 모습</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="seg wide" role="group" aria-label="내 모습">
          <button type="button" className={value === 'male' ? 'on' : ''} aria-pressed={value === 'male'} onClick={() => pick('male')}><span className="t-cap">남자</span></button>
          <button type="button" className={value === 'female' ? 'on' : ''} aria-pressed={value === 'female'} onClick={() => pick('female')}><span className="t-cap">여자</span></button>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>내 석상과 아미노풀에 보이는 모습입니다. 계산은 같습니다.</p>
      </section>
    </>
  );
}

function SoundSection() {
  const on = useSyncExternalStore(subscribePressSound, pressSoundOn, () => true);
  return (
    <>
      <div className="section-title">소리</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <MarbleSwitch
          checked={on}
          onCheckedChange={(next) => { setPressSound(next); }}
          label="버튼과 구슬 소리"
        />
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>이 기기에만 적용됩니다.</p>
      </section>
    </>
  );
}

export function WeekStartSection() {
  const { weekStart, setWeekStart } = useStore();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const lockRef = useRef(false);

  async function select(next: WeekStart) {
    if (lockRef.current || next === weekStart) return;
    lockRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      await setWeekStart(next);
    } catch (e) {
      setMsg(`저장 실패: ${errMsg(e)}`);
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <div className="section-title">한 주의 시작</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="seg wide" role="group" aria-label="한 주의 시작" aria-busy={busy}>
          <button type="button" className={weekStart === 'sunday' ? 'on' : ''} aria-pressed={weekStart === 'sunday'} onClick={() => void select('sunday')}>
            <span className="t-cap">일요일</span>
          </button>
          <button type="button" className={weekStart === 'monday' ? 'on' : ''} aria-pressed={weekStart === 'monday'} onClick={() => void select('monday')}>
            <span className="t-cap">월요일</span>
          </button>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>달력과 주간 통계에 적용됩니다. 그룹 순위는 월~일로 같습니다.</p>
        {msg && <span className="err" role="alert">{msg}</span>}
      </section>
    </>
  );
}

function ReminderSection() {
  const { profile, saveProfile } = useStore();
  const [on, setOn] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const supported = pushSupported();
  useEffect(() => {
    currentSubscription().then((s) => setOn(!!s)).catch(() => setOn(false));
  }, []);
  async function toggle() {
    setMsg(null);
    try {
      if (on) await disablePush();
      else await enablePush();
      setOn(!on);
    } catch (e) {
      setMsg(errMsg(e));
    }
  }
  const hourSelect = (label: string, key: 'reminderWeightHour' | 'reminderFoodHour') => (
    <label className="field"><span>{label}</span>
      <select value={profile?.[key] ?? ''} onChange={(e) => saveProfile({ [key]: e.target.value === '' ? null : Number(e.target.value) }).catch(() => {})}>
        <option value="">보내지 않음</option>
        {HOURS.map((h) => <option key={h} value={h}>{h}시</option>)}
      </select>
    </label>
  );
  return (
    <>
      <div className="section-title">알림</div>
      <section className="card" style={{ display: 'grid', gap: 10 }}>
        {!supported ? (
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            이 브라우저에서는 알림을 받을 수 없습니다. iPhone은 Safari에서 ‘홈 화면에 추가’한 앱에서 설정하세요.
            {!import.meta.env.VITE_VAPID_PUBLIC_KEY && ' (운영자가 알림 키를 아직 설정하지 않았습니다)'}
          </p>
        ) : (
          <>
            <div className="list-row" style={{ padding: 0, border: 0 }}>
              <span>이 기기로 알림 받기</span>
              <button className={`btn small ${on ? '' : 'primary'}`} disabled={on == null} onClick={toggle}><span className="t-cap">{on ? '끄기' : '켜기'}</span></button>
            </div>
            {hourSelect('체중 기록 알림 (그날 체중이 비어 있으면)', 'reminderWeightHour')}
            {hourSelect('식단 기록 알림 (그날 음식이 비어 있으면)', 'reminderFoodHour')}
            <p className="muted" style={{ fontSize: 13, margin: 0 }}>내 시간대 기준으로, 기록하지 않은 날에만 보냅니다.</p>
          </>
        )}
        {msg && <span className="err">{msg}</span>}
      </section>
    </>
  );
}

function DataSection() {
  const { snap, mode, reload } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <div className="section-title">데이터 내보내기</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>CSV는 엑셀·구글 시트에서 바로 열 수 있습니다.</p>
        <div className="grid2">
          <button className="btn" onClick={() => exportCsv(snap, 'daily')}><span className="t-cap">일일 기록 CSV</span></button>
          <button className="btn" onClick={() => exportCsv(snap, 'foods')}><span className="t-cap">음식 CSV</span></button>
          <button className="btn" onClick={() => exportCsv(snap, 'topsets')}><span className="t-cap">탑세트 CSV</span></button>
          <button className="btn" onClick={() => exportJson(snap)}><span className="t-cap">전체 백업 JSON</span></button>
        </div>
        {mode === 'local' && (
          <>
            <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>로컬 모드는 이 브라우저에만 저장됩니다. 기기를 바꾸기 전 백업 파일을 받아 두세요.</p>
            <button className="btn" onClick={() => fileRef.current?.click()}><span className="t-cap">백업 파일 가져오기</span></button>
            <input ref={fileRef} type="file" accept="application/json" hidden onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file || !confirm('현재 기기의 기록을 백업 파일 내용으로 교체할까요?')) return;
              try {
                importLocal(await file.text());
                await reload();
                setMsg('가져오기 완료');
              } catch (err) {
                setMsg(errMsg(err));
              }
            }} />
          </>
        )}
        {msg && <span className="muted">{msg}</span>}
      </section>
    </>
  );
}

function PasswordSection() {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  async function save() {
    if (pw.length < 8) return setMsg({ text: '8자 이상으로 정하세요.' });
    const { error } = await supabase!.auth.updateUser({ password: pw });
    if (error) return setMsg({ text: authErrorKo(error) });
    setPw('');
    setMsg({ ok: true, text: '비밀번호를 바꿨습니다.' });
  }
  return (
    <>
      <div className="section-title">비밀번호 변경</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <label className="field"><span>새 비밀번호 (8자 이상)</span>
          <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {msg && <span className={msg.ok ? 'ok' : 'err'}>{msg.text}</span>}
        <div className="form-actions"><button className="btn primary" disabled={!pw} onClick={save}><span className="t-cap">변경</span></button></div>
      </section>
    </>
  );
}

function BlockSection() {
  const { reload } = useStore();
  const [blocks, setBlocks] = useState<BlockedUser[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);

  const load = useCallback(async () => {
    setLoadErr(null);
    setBlocks(null);
    try {
      setBlocks(await cloud.myBlocks());
    } catch (e) {
      setLoadErr(rpcErrorKo(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function unblock(b: BlockedUser) {
    if (busyId) return;
    const shownName = maskProfanity(b.displayName);
    if (!confirm(`${shownName}님의 차단을 해제할까요?`)) return;
    setBusyId(b.blockedId);
    setMsg(null);
    try {
      await cloud.unblockUser(b.blockedId);
      setBlocks((prev) => (prev ? prev.filter((item) => item.blockedId !== b.blockedId) : prev));
      setMsg({ text: `${shownName}님의 차단을 해제했습니다.` });
      reload().catch(() => {});
    } catch (e) {
      setMsg({ err: true, text: rpcErrorKo(e) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="section-title">차단한 사람</div>
      <section className="card" style={{ padding: '4px 16px' }}>
        {loadErr ? (
          <div style={{ padding: '14px 0', display: 'grid', gap: 10, justifyItems: 'start' }}>
            <span className="err" role="alert">{loadErr}</span>
            <button type="button" className="btn small" onClick={() => void load()}><span className="t-cap">다시 시도</span></button>
          </div>
        ) : blocks === null ? (
          <div className="empty">불러오는 중…</div>
        ) : blocks.length === 0 ? (
          <div className="empty">차단한 사람이 없습니다.</div>
        ) : (
          blocks.map((b) => (
            <div key={b.blockedId} className="list-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{maskProfanity(b.displayName)}</div>
                <div className="muted num" style={{ fontSize: 12 }}>
                  {new Date(b.createdAt).toLocaleDateString('ko-KR')} 차단
                </div>
              </div>
              <button
                type="button"
                className="btn small"
                disabled={busyId === b.blockedId}
                onClick={() => void unblock(b)}
              >
                <span className="t-cap">{busyId === b.blockedId ? '해제 중…' : '차단 해제'}</span>
              </button>
            </div>
          ))
        )}
        {msg && (
          <p className={msg.err ? 'err' : 'ok'} role={msg.err ? 'alert' : 'status'} style={{ margin: '8px 0 12px' }}>
            {msg.text}
          </p>
        )}
      </section>
    </>
  );
}

function DangerSection() {
  const { mode, snap, userId } = useStore();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const lockRef = useRef(false);
  const word = mode === 'supabase' ? '탈퇴' : '삭제';

  async function run() {
    if (busy || lockRef.current) return;
    lockRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      const exerciseIds = snap.exercises.map((ex) => ex.id);
      if (mode === 'local') {
        await clearAccountLocalData({ mode: 'local', userId: null, exerciseIds });
        location.href = '/';
        return;
      }
      const r = await cloud.deleteMyAccount();
      await clearAccountLocalData({ mode: 'supabase', userId, exerciseIds });
      alert(r === 'deleted'
        ? '모든 기록과 계정을 삭제했습니다.'
        : '모든 기록을 삭제했습니다. 로그인 계정(이메일)은 운영자가 확인 후 삭제합니다.');
      await supabase!.auth.signOut();
    } catch (e) {
      setMsg(rpcErrorKo(e));
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <div className="section-title">{mode === 'supabase' ? '회원 탈퇴' : '기록 초기화'}</div>
      <section className="card" style={{ display: 'grid', gap: 10 }}>
        {!open ? (
          <button className="btn danger block" onClick={() => setOpen(true)}><span className="t-cap">{mode === 'supabase' ? '탈퇴하고 모든 기록 삭제' : '이 기기의 모든 기록 삭제'}</span></button>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
              아래 항목이 <b>되돌릴 수 없게</b> 삭제됩니다. 먼저 위에서 데이터를 내보내 두세요.
            </p>
            <div className="danger-details">
              <div>
                <b>지워지는 것</b>
                <ul>
                  <li>일일 기록 <span className="num">{snap.dailies.length}</span>일 · 음식 <span className="num">{snap.foods.length}</span>건 · 탑세트 <span className="num">{snap.topSets.length}</span>건 · 목표 · 프로필{mode === 'supabase' ? ' · 알림 구독' : ''}</li>
                  <li>이 기기에 남은 내 머신 사진 · 작은 그림 · 이 앱의 설정</li>
                  {mode === 'supabase' && (
                    <>
                      <li>내가 만든(그룹장·관리자인) 그룹·헬스장 전체와 남의 그룹·헬스장에서 내 참여 기록</li>
                      <li>내 기록에 남이 쓴 댓글 및 내가 쓴 댓글, 신고·차단 기록</li>
                    </>
                  )}
                </ul>
              </div>
              {mode === 'supabase' && (
                <div>
                  <b>남는 것</b>
                  <ul>
                    <li>남이 만든 그룹 자체는 유지되며, 내 이름과 기록만 빠집니다.</li>
                    <li>매일 자동으로 만들어지는 암호화 백업본은 최대 30일간 보관된 뒤 자동으로 사라집니다.</li>
                  </ul>
                </div>
              )}
            </div>
            <label className="field"><span>확인을 위해 ‘{word}’를 입력하세요</span><input value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value)} /></label>
            {msg && <span className="err" role="alert">{msg}</span>}
            <div className="form-actions">
              <button className="btn ghost" disabled={busy} onClick={() => { setOpen(false); setTyped(''); setMsg(null); }}><span className="t-cap">취소</span></button>
              <button className="btn danger" disabled={typed !== word || busy} onClick={run}><span className="t-cap">{busy ? '삭제 중…' : msg ? '다시 시도' : '영구 삭제'}</span></button>
            </div>
          </>
        )}
      </section>
    </>
  );
}
