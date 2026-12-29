import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { PageHead, Signed } from '../components/ui';
import { useCurrentGoal } from '../data/selectors';
import { useStore } from '../data/store';
import { estimateMaintenance, fmtKcal, GOAL_TYPE_LABEL, MILEAGE_LABEL } from '../domain/calc';
import { dRemaining, shortDate } from '../domain/dates';
import { MEASURES } from '../components/DayNotes';
import { addDays } from '../domain/dates';
import { WeightBody } from './WeightPage';

/** 추세: 체중 · 실제 유지 칼로리 · 목표 */
export function Trend() {
  const { snap, today, base, readOnly, ledger, patch } = useStore();
  const goal = useCurrentGoal();
  const est = useMemo(() => estimateMaintenance(snap, today, goal), [snap, today, goal]);
  const accrued = goal ? [...(ledger.get(goal.id) ?? [])].pop()?.accrued ?? null : null;
  // 신체 치수: 부위별 최근 값과 90일 안 첫 값 대비 변화 (단일 순회로 집계)
  const measures = useMemo(() => {
    const since = addDays(today, -89);
    const acc = MEASURES.map((m) => ({
      m,
      last: undefined as { date: string; v: number } | undefined,
      first: undefined as { date: string; v: number } | undefined,
    }));
    for (const d of snap.dailies) {
      if (d.localDate > today) continue;
      for (const item of acc) {
        const v = d[item.m.key];
        if (v == null) continue;
        if (!item.last || d.localDate > item.last.date) item.last = { date: d.localDate, v };
        if (d.localDate >= since && (!item.first || d.localDate < item.first.date)) item.first = { date: d.localDate, v };
      }
    }
    return acc.map(({ m, last, first }) => ({
      ...m,
      last,
      change: last && first && first.date !== last.date ? Math.round((last.v - first.v) * 10) / 10 : null,
      firstDate: first?.date,
    }));
  }, [snap.dailies, today]);
  const canApply = !readOnly && goal && est?.suggestedBudget != null && est.suggestedBudget !== goal.kcalBudget;

  return (
    <>
      <PageHead title="추세" />

      <section className="trend-goal">
        {goal ? (
          <Link to={`${base}/goals/${goal.id}`} className="tg-main">
            <span className="muted">{GOAL_TYPE_LABEL[goal.goalType]} 목표 · {shortDate(goal.linkStart)}~{shortDate(goal.endDate)}</span>
            <b>{goal.name}</b>
            <span className="tg-row">
              <span className="serif tg-d">{goal.linkStart > today ? '예정' : dRemaining(goal.endDate, today)}</span>
              <span className="muted">목표 칼로리 <b className="num">{fmtKcal(goal.kcalBudget)}</b> · {MILEAGE_LABEL[goal.goalType]} <Signed n={accrued} /></span>
            </span>
          </Link>
        ) : (
          <p className="muted" style={{ margin: 0 }}>진행 중인 목표가 없습니다.</p>
        )}
        <div className="tg-actions">
          <Link to={`${base}/goals`} className="btn small ghost"><span className="t-cap">모든 목표</span></Link>
          {!readOnly && <Link to="/goals/new" className="btn small primary"><span className="t-cap">새 목표</span></Link>}
        </div>
      </section>

      <h2 className="list-head">체중</h2>
      <WeightBody />

      <h2 className="list-head">실제 유지 칼로리</h2>
      <section className="card">
        {est ? (
          <>
            <div className="diet-big"><b className="serif">{fmtKcal(est.maintenance)}</b><span>kcal / 일 (유산소 제외)</span></div>
            <ul className="props" style={{ marginTop: 6 }}>
              <li><span className="label">평균 섭취</span><span className="value num">{fmtKcal(est.intakeAvg)}<span className="unit">kcal</span></span></li>
              <li><span className="label">평균 유산소</span><span className="value num">{fmtKcal(est.cardioAvg)}<span className="unit">kcal</span></span></li>
              <li><span className="label">7일 평균 체중 변화</span><span className="value num">{est.weeklyChange > 0 ? '+' : ''}{est.weeklyChange.toFixed(2)}<span className="unit">kg/주</span></span></li>
              {est.suggestedBudget != null && goal && (
                <li><span className="label">목표 속도에 맞는 칼로리</span><span className="value num" style={{ color: 'var(--accent)' }}>{fmtKcal(est.suggestedBudget)}<span className="unit">kcal (지금 {fmtKcal(goal.kcalBudget)})</span></span></li>
              )}
            </ul>
            {canApply && (
              <button className="btn primary block" style={{ marginTop: 10 }}
                onClick={() => { if (confirm(`목표 칼로리를 ${fmtKcal(est.suggestedBudget!)}kcal로 바꿀까요? 지난 날의 마일리지도 새 값으로 다시 계산됩니다.`)) patch('goals', goal, { kcalBudget: est.suggestedBudget! }).catch(() => {}); }}>
                <span className="t-cap">목표 칼로리를 {fmtKcal(est.suggestedBudget!)}kcal로 바꾸기</span>
              </button>
            )}
            <p className="hint" style={{ marginTop: 8 }}>
              {shortDate(est.from)}~{shortDate(est.to)} 중 음식 기록 {est.intakeDays}일 기준. 섭취 − 소모 = 체중 변화 × 7,700kcal로 거꾸로 계산한 추정치라, 기록이 빠진 날이 많으면 틀어질 수 있습니다.
            </p>
          </>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            최근 3주 중 음식 기록 10일 이상, 체중 기록 10일 이상이 쌓이면 실제 유지 칼로리를 계산해 드립니다.
          </p>
        )}
      </section>

      <h2 className="list-head">신체 치수</h2>
      <section className="card">
        {measures.some((m) => m.last) ? (
          <ul className="props">
            {measures.map((m) => (
              <li key={m.key}>
                <span className="label">{m.label}</span>
                <span className="value num">
                  {m.last ? <>{m.last.v.toFixed(1)}<span className="unit">cm · {shortDate(m.last.date)}</span></> : '—'}
                  {m.change != null && <span className="muted" style={{ fontSize: 13 }}>{m.change > 0 ? '+' : ''}{m.change.toFixed(1)} ({shortDate(m.firstDate!)}부터)</span>}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>기록 화면에서 날짜를 눌러 허리·가슴·팔·허벅지 둘레를 적으면 변화가 여기에 보입니다.</p>
        )}
      </section>
    </>
  );
}
