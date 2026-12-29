import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { GoalForm } from '../components/GoalForm';
import { StatsView } from '../components/StatsView';
import { PageHead, Signed } from '../components/ui';
import { useStore } from '../data/store';
import { fmtKcal, GOAL_TYPE_LABEL, goalStats, MILEAGE_LABEL } from '../domain/calc';
import { dRemaining, shortDate } from '../domain/dates';
import type { Goal } from '../domain/types';

const pathText = (g: Goal) =>
  g.pathMode === 'reach_target'
    ? `${shortDate(g.weightBaseDate)} ${(g.baseWeightTenths / 10).toFixed(1)}kg → ${shortDate(g.endDate)} ${g.targetKg.toFixed(1)}kg`
    : `${shortDate(g.weightBaseDate)} ${(g.baseWeightTenths / 10).toFixed(1)}kg, 하루 ${(g.dailyDeltaTenths / 10).toFixed(1)}kg`;

function goalState(g: Goal, today: string) {
  if (today < g.linkStart) return { label: '예정', cls: 'gray' };
  if (today > g.endDate) return { label: '종료', cls: 'gray' };
  return { label: '진행 중', cls: 'blue' };
}

export function GoalsList() {
  const { snap, today, base, readOnly } = useStore();
  const goals = [...snap.goals].sort((a, b) => (a.linkStart < b.linkStart ? 1 : -1));
  return (
    <>
      <PageHead back title="목표" right={!readOnly && <Link to="/goals/new" className="btn small primary"><span className="t-cap">+ 새 목표</span></Link>} />
      <section className="card" style={{ padding: '4px 16px' }}>
        {goals.map((g) => {
          const st = goalState(g, today);
          return (
            <Link key={g.id} to={`${base}/goals/${g.id}`} className="list-row">
              <span>
                <div style={{ fontWeight: 600 }}>{g.name} <span className={`badge ${st.cls}`}>{st.label}</span></div>
                <div className="muted num" style={{ fontSize: 13 }}>{GOAL_TYPE_LABEL[g.goalType]} · {shortDate(g.linkStart)} ~ {shortDate(g.endDate)} · {g.targetKg}kg</div>
              </span>
            </Link>
          );
        })}
        {!goals.length && <div className="empty">목표가 없습니다.</div>}
      </section>
      {!readOnly && <p className="muted" style={{ fontSize: 13 }}>목표 기간은 서로 겹칠 수 없습니다. 이전 목표가 끝난 다음 날부터 새 목표를 시작하세요.</p>}
    </>
  );
}

export function GoalNew() {
  const nav = useNavigate();
  return (
    <>
      <PageHead back title="새 목표" />
      <GoalForm onSaved={(g) => nav(`/goals/${g.id}`, { replace: true })} onCancel={() => nav(-1)} />
    </>
  );
}

export function GoalPage() {
  const { id } = useParams();
  const { snap, today, patch, ledger, base, readOnly, deleteGoal } = useStore();
  const nav = useNavigate();
  const goal = snap.goals.find((g) => g.id === id);
  const [memo, setMemo] = useState(goal?.memo ?? '');
  const [editing, setEditing] = useState(false);
  const stats = useMemo(() => (goal ? goalStats(snap, goal, today) : null), [snap, goal, today]);
  const entries = useMemo(() => [...(goal ? ledger.get(goal.id) ?? [] : [])].reverse(), [ledger, goal]);

  if (!goal || !stats) return <Navigate to={`${base}/goals`} replace />;
  const accrued = entries[0]?.accrued ?? 0;

  return (
    <>
      <PageHead back title="목표" right={!readOnly && <button className="btn small" onClick={() => setEditing(!editing)}><span className="t-cap">{editing ? '닫기' : '수정'}</span></button>} />
      {editing ? (
        <>
          <GoalForm goal={goal} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
          <button className="btn danger ghost block" onClick={() => {
            if (confirm(`‘${goal.name}’ 목표를 삭제할까요? 날짜별 기록은 지워지지 않지만 이 기간의 제목·목표 체중·마일리지 계산이 사라집니다.`))
              deleteGoal(goal).then(() => nav('/goals', { replace: true }), () => {});
          }}><span className="t-cap">목표 삭제</span></button>
        </>
      ) : (
        <section className="card">
          <div className="goal-hero">
            <div>
              <div style={{ fontWeight: 700, fontSize: 19 }}>{goal.name}</div>
              <div className="muted" style={{ fontSize: 13 }}>{GOAL_TYPE_LABEL[goal.goalType]} 목표</div>
            </div>
            <div className="dday num">{dRemaining(goal.endDate, today)}</div>
          </div>
          <ul className="props" style={{ marginTop: 8 }}>
            <li><span className="label">기간</span><span className="value num">{shortDate(goal.linkStart)} ~ {shortDate(goal.endDate)}</span></li>
            {goal.statsStart !== goal.linkStart && <li><span className="label">집계 시작</span><span className="value num">{shortDate(goal.statsStart)}</span></li>}
            <li><span className="label">목표 칼로리</span><span className="value num">{fmtKcal(goal.kcalBudget)}<span className="unit">kcal/일</span></span></li>
            <li><span className="label">체중 경로</span><span className="value num" style={{ fontSize: 14 }}>{pathText(goal)}</span></li>
            <li><span className="label">{MILEAGE_LABEL[goal.goalType]} (오늘까지)</span><span className="value"><Signed n={accrued} /></span></li>
          </ul>
        </section>
      )}

      <div className="section-title">메모</div>
      <section className="card">
        {readOnly ? (
          <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{goal.memo || <span className="muted">메모 없음</span>}</p>
        ) : (
          <>
            <textarea aria-label="목표 메모" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="자유 메모" style={{ minHeight: 140 }} />
            <div className="form-actions" style={{ marginTop: 8 }}>
              <button className="btn primary" disabled={memo === goal.memo} onClick={() => patch('goals', goal, { memo }).catch(() => {})}><span className="t-cap">메모 저장</span></button>
            </div>
          </>
        )}
      </section>

      <div className="section-title">기간 통계 <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{shortDate(goal.statsStart)} ~ {shortDate(stats.to < goal.statsStart ? goal.statsStart : stats.to)}</span></div>
      <section className="card"><StatsView stats={stats} /></section>

      <div className="section-title">날짜별 {MILEAGE_LABEL[goal.goalType]}</div>
      <div className="table-wrap">
        <table style={{ minWidth: 320 }}>
          <thead><tr><th>날짜</th><th>당일</th><th>누적</th></tr></thead>
          <tbody>
            {entries.map(({ daily, day, accrued: acc }) => (
              <tr key={daily.id}>
                <td><Link to={`${base}/daily/${daily.localDate}`} className="num table-date-link">{shortDate(daily.localDate)}</Link></td>
                <td><Signed n={day} /></td>
                <td><Signed n={acc} /></td>
              </tr>
            ))}
            {!entries.length && <tr><td colSpan={3} className="muted">아직 집계된 날짜가 없습니다. 음식을 기록하면 계산됩니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
