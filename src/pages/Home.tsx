import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AminoDayBar } from '../components/AminoDayBar';
import { AminoPool } from '../components/AminoPool';
import { InstallBanner } from '../components/InstallBanner';
import { MusclePicker } from '../components/MusclePicker';
import { TrendChart } from '../components/TrendChart';
import { Signed } from '../components/ui';
import { useCurrentGoal, useDailyView } from '../data/selectors';
import { useStore } from '../data/store';
import {
  estimateMaintenance, fmtKcal, fmtKg, fmtProtein, MILEAGE_LABEL, musclesByDaily, PR_LABEL, recentRepeatFoods,
  recentPRs, recommendGroups, recoveryFor, weekStats,
} from '../domain/calc';
import { addDays, dRemaining, mondayOf, shortDate } from '../domain/dates';
import { groupColor, groupLabel, STAT_GROUPS } from '../domain/muscles';
import type { GoalType } from '../domain/types';
import { useWeightTrend } from './WeightPage';

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
function longDate(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return `${m}월 ${d}일 ${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}요일`;
}

/** 목표 대비 차이가 목표 방향에 맞는지 */
function onTrack(type: GoalType, diff: number) {
  if (type === 'bulk') return diff >= 0;
  if (type === 'maintain') return Math.abs(diff) <= 0.5;
  return diff <= 0;
}

export function Home() {
  const { snap, today, base, readOnly, ownerName, mode, ensureDay, patch } = useStore();
  const goal = useCurrentGoal();
  const v = useDailyView(today);
  const trend = useWeightTrend(30);
  const [padOpen, setPadOpen] = useState(false);
  const monday = mondayOf(today);
  const week = useMemo(() => weekStats(snap, monday, today), [snap, monday, today]);
  const upcoming = goal && goal.linkStart > today;
  const prs = useMemo(() => recentPRs(snap, today).slice(0, 2), [snap, today]);

  useEffect(() => {
    if (!v && !readOnly) ensureDay(today).catch(() => {});
  }, [v, readOnly, ensureDay, today]);

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <div className="home-date">{readOnly ? `${ownerName || '공유받은'}님의 기록` : longDate(today)}</div>
          {goal ? (
            <Link to={`${base}/goals/${goal.id}`} className="home-goal">
              {goal.name} · {upcoming ? `${shortDate(goal.linkStart)} 시작` : dRemaining(goal.endDate, today)}
            </Link>
          ) : (
            <div className="home-goal muted">진행 중인 목표 없음</div>
          )}
        </div>
        {readOnly ? (
          <Link to="/sharing" className="btn small ghost">나가기</Link>
        ) : goal ? null : (
          <Link to="/goals/new" className="btn small primary">목표 만들기</Link>
        )}
      </header>

      {mode === 'local' && !readOnly && <p className="banner">로컬 모드 · 이 브라우저에만 저장됩니다.</p>}
      {!readOnly && <InstallBanner />}

      <WeightHero
        measured={v?.daily.measuredKg ?? null}
        targetTenths={v?.targetTenths ?? null}
        goalType={v?.goal?.goalType ?? 'cut'}
        lastKg={trend.measured.filter((p) => p.date < today).pop()?.kg ?? null}
        readOnly={readOnly || !v}
        onSave={(kg) => (v ? patch('daily_logs', v.daily, { measuredKg: kg }) : Promise.resolve())}
      />

      {prs.length > 0 && (
        <Link to={`${base}/topsets`} className="pr-strip">
          <b>최근 신기록</b>
          {prs.map((p) => (
            <span key={p.set.id} className="num">{p.exerciseName} {p.set.loadKg}kg × {p.set.reps} · {p.kinds.map((k) => PR_LABEL[k]).join('·')} ({shortDate(p.set.localDate)})</span>
          ))}
        </Link>
      )}

      <Link to={`${base}/trend`} className="home-section" aria-label="체중 추세 자세히">
        <h2>체중 추세 <span className="muted">최근 30일</span></h2>
        <TrendChart {...trend} compact />
      </Link>

      {v && <DietPanel />}
      <AminoPool />
      <AminoDayBar date={today} />

      <section className="home-section">
        <div className="home-row">
          <h2>운동 부위 <span className="muted">마지막 운동 후</span></h2>
          {!readOnly && v && <button className="btn small primary" onClick={() => setPadOpen(true)}>오늘 기록</button>}
        </div>
        <Recommend />
        <RecoveryBars />
      </section>

      <Link to={`${base}/weekly/${monday}`} className="home-section">
        <h2>이번 주 <span className="muted">{shortDate(monday)}~{shortDate(addDays(monday, 6))}</span></h2>
        <div className="week-row">
          <div><b className="serif">{fmtKg(week.avgWeight)}</b><span>평균 체중 kg</span></div>
          <div><b className="serif">{fmtKcal(week.avgKcal)}</b><span>평균 kcal</span></div>
          <div><b className="serif">{fmtKcal(week.totalCardio)}</b><span>유산소 kcal</span></div>
        </div>
      </Link>

      {padOpen && v && <MusclePicker daily={v.daily} selected={v.muscles} onClose={() => setPadOpen(false)} />}
    </div>
  );
}

/** 오늘 체중: 큰 숫자 + ±0.1 조절 + 기록 */
function WeightHero({ measured, targetTenths, goalType, lastKg, readOnly, onSave }: {
  measured: number | null; targetTenths: number | null; goalType: GoalType; lastKg: number | null;
  readOnly: boolean; onSave: (kg: number) => Promise<void>;
}) {
  const start = measured ?? lastKg ?? (targetTenths != null ? targetTenths / 10 : 70);
  const [draft, setDraft] = useState(Math.round(start * 10));
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState<string | null>(null);
  // 저장된 값이 바뀌면 (다른 기기 동기화 등) 따라간다
  useEffect(() => { setDraft(Math.round(start * 10)); }, [start]);

  const kg = draft / 10;
  const saved = measured != null && Math.round(measured * 10) === draft;
  const shown = readOnly ? measured : kg;
  const diff = shown != null && targetTenths != null ? Math.round(shown * 10 - targetTenths) / 10 : null;

  async function save(value = kg) {
    setBusy(true);
    try { await onSave(value); } catch { /* 상태 표시줄에서 재시도 */ } finally { setBusy(false); }
  }
  /** 숫자를 눌러 직접 입력: Enter 또는 바깥을 누르면 바로 저장 */
  function commitTyping() {
    const n = Number((typing ?? '').trim().replace(',', '.'));
    setTyping(null);
    if (!Number.isFinite(n) || n <= 20 || n >= 400) return;
    const t = Math.round(n * 10);
    setDraft(t);
    if (measured == null || Math.round(measured * 10) !== t) void save(t / 10);
  }

  return (
    <section className="hero" aria-label="오늘 체중">
      {typing != null ? (
        <div className="hero-num serif">
          <input className="hero-input serif" inputMode="decimal" aria-label="오늘 체중 직접 입력" autoFocus value={typing}
            onChange={(e) => setTyping(e.target.value)} onBlur={commitTyping}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setTyping(null); }} />
          <span className="hero-unit">kg</span>
        </div>
      ) : readOnly ? (
        <div className="hero-num serif">{shown == null ? '—' : shown.toFixed(1)}<span className="hero-unit">kg</span></div>
      ) : (
        <button type="button" className={`hero-num serif hero-tap ${!saved ? 'draft' : ''}`} aria-label={`오늘 체중 ${kg.toFixed(1)}kg, 눌러서 직접 입력`}
          onClick={() => setTyping(kg.toFixed(1))}>
          {kg.toFixed(1)}<span className="hero-unit">kg</span>
        </button>
      )}
      <div className="hero-sub">
        {diff == null ? (
          <span className="muted">{targetTenths == null ? '목표 기간이 아닙니다' : '아직 기록 전'}</span>
        ) : (
          <>
            목표 {(targetTenths! / 10).toFixed(1)}kg보다{' '}
            <b className={onTrack(goalType, diff) ? 'pos' : 'over'}>{diff > 0 ? '+' : diff < 0 ? '−' : '±'}{Math.abs(diff).toFixed(1)}</b>
          </>
        )}
        {!readOnly && measured == null && lastKg != null && <span className="muted"> · 지난 {lastKg.toFixed(1)}kg</span>}
        {!readOnly && !saved && lastKg == null && <span className="muted"> · 숫자를 눌러 입력</span>}
      </div>
      {!readOnly && (
        <div className="stepper">
          <button className="step" aria-label="0.1kg 빼기" onClick={() => setDraft((d) => Math.max(1, d - 1))}>−0.1</button>
          <button className={`step save ${saved ? 'done' : ''}`} disabled={busy || saved} onClick={() => save()}>
            {saved ? '저장됨' : busy ? '저장 중' : '기록'}
          </button>
          <button className="step" aria-label="0.1kg 더하기" onClick={() => setDraft((d) => Math.min(3999, d + 1))}>+0.1</button>
        </div>
      )}
    </section>
  );
}

/** 오늘 식단: 남은 칼로리 + 빠른 추가 + 유산소 */
function DietPanel() {
  const { snap, today, base, readOnly, saveFood, patch } = useStore();
  const v = useDailyView(today)!;
  const goal = useCurrentGoal();
  const [added, setAdded] = useState<string | null>(null);
  const quick = useMemo(() => (readOnly ? [] : recentRepeatFoods(snap, today)), [snap, today, readOnly]);
  const est = useMemo(() => estimateMaintenance(snap, today, goal), [snap, today, goal]);
  const cardio = v.daily.cardioKcal;
  const addCardio = (n: number) => patch('daily_logs', v.daily, { cardioKcal: Math.max(0, cardio + n) }).catch(() => {});
  const kcal = v.totals.kcal ?? 0;
  const budget = v.inStats && v.goal ? v.goal.kcalBudget + v.daily.cardioKcal : null;
  const left = budget != null ? budget - kcal : null;
  const pct = budget ? Math.min(100, Math.round((kcal / budget) * 100)) : 0;

  async function add(q: { name: string; kcal: number; proteinG: number }) {
    const now = new Date().toISOString();
    try {
      await saveFood({ id: crypto.randomUUID(), dailyId: v.daily.id, name: q.name, kcal: q.kcal, proteinG: q.proteinG, createdAt: now, updatedAt: now, version: 1 }, true);
      setAdded(`${q.name} 추가됨`);
    } catch { /* 상태 표시줄에서 재시도 */ }
  }

  return (
    <section className="home-section">
      <div className="home-row">
        <h2>식단</h2>
        <Link to={`${base}/daily/${today}`} className="text-link">{readOnly ? '자세히' : '음식 기록'}</Link>
      </div>
      {left != null ? (
        <div className="diet-big">
          <b className={`serif ${left < 0 ? 'over' : ''}`}>{fmtKcal(Math.abs(left))}</b>
          <span>kcal {left < 0 ? '초과' : '남음'}</span>
        </div>
      ) : (
        <div className="diet-big"><b className="serif">{fmtKcal(v.totals.kcal)}</b><span>kcal 먹음</span></div>
      )}
      {budget != null && (
        <div className="bar" role="progressbar" aria-label="섭취 칼로리" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${pct}%`, background: left! < 0 ? 'var(--red)' : 'var(--accent)' }} />
        </div>
      )}
      <div className="diet-stats num">
        <span><b>{fmtKcal(v.totals.kcal)}</b> kcal</span>
        <span><b>{fmtProtein(v.totals.protein)}</b> g 단백질</span>
        {v.accrued != null && v.goal && <span><Signed n={v.accrued} /> {MILEAGE_LABEL[v.goal.goalType].replace(' 마일리지', '')}</span>}
      </div>
      {!readOnly && (quick.length > 0 ? (
        <>
          <div className="quick-label">최근 2주 반복해서 먹은 음식 · 누르면 오늘에 추가</div>
          <div className="quick-row">
            {quick.map((q) => (
              <button key={q.name} className="chip-btn" onClick={() => add(q)} aria-label={`${q.name} ${fmtKcal(q.kcal)}kcal 추가, 최근 ${q.days}일 먹음`}>
                {q.name} <span className="muted num">{fmtKcal(q.kcal)}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="quick-label">최근 2주 동안 이틀 이상 먹은 음식이 여기 버튼으로 나와요.</div>
      ))}
      <p className="added" aria-live="polite">{added}</p>

      <div className="cardio-row">
        <span>유산소 <b className="num">{fmtKcal(cardio)}</b> kcal</span>
        {!readOnly && (
          <span className="cardio-btns">
            <button className="chip-btn" aria-label="유산소 100kcal 빼기" disabled={cardio <= 0} onClick={() => addCardio(-100)}>−100</button>
            <button className="chip-btn" onClick={() => addCardio(100)}>+100</button>
            <button className="chip-btn" onClick={() => addCardio(300)}>+300</button>
          </span>
        )}
      </div>

      {est?.suggestedBudget != null && v.goal && Math.abs(est.suggestedBudget - v.goal.kcalBudget) >= 100 && (
        <Link to={`${base}/trend`} className="hint-line">
          최근 3주 추세로는 목표 칼로리 <b className="num">{fmtKcal(est.suggestedBudget)}</b>kcal이 목표 속도에 맞습니다 (지금 {fmtKcal(v.goal.kcalBudget)})
        </Link>
      )}
    </section>
  );
}

function Recommend() {
  const { snap, today, readOnly } = useStore();
  const rec = useMemo(() => recommendGroups(snap, today), [snap, today]);
  if (readOnly || !rec.length) return null;
  return <p className="recommend">오늘 추천 <b>{rec.map(groupLabel).join(' · ')}</b></p>;
}

/** 부위별 회복: 4일이면 막대가 가득 찬다 */
function RecoveryBars() {
  const { snap, today } = useStore();
  const rows = useMemo(() => {
    const mus = musclesByDaily(snap);
    return STAT_GROUPS.map((g) => ({ g, r: recoveryFor(snap, g.code, today, today, undefined, mus) }));
  }, [snap, today]);
  return (
    <ul className="recovery">
      {rows.map(({ g, r }) => {
        const days = r.kind === 'elapsed' ? r.days : null;
        const fill = r.kind === 'elapsed' ? Math.min(days!, 4) / 4 : 0;
        const label = r.kind === 'same-day' ? '오늘' : r.kind === 'first' ? '—' : `${days}일`;
        return (
          <li key={g.code}>
            <span className="rname">{g.label}</span>
            <span className="rtrack"><i style={{ width: `${fill * 100}%`, background: groupColor(g.code).color }} /></span>
            <span className="rdays num">{label}</span>
          </li>
        );
      })}
    </ul>
  );
}
