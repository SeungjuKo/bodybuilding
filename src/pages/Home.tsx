import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MemoSheet } from '../components/MemoSheet';
import { StatsView } from '../components/StatsView';
import { MuscleChips, PageHead, Signed } from '../components/ui';
import { useCurrentGoal, useDailyView } from '../data/selectors';
import { useStore } from '../data/store';
import { fmtKcal, fmtKg, fmtProtein, goalStats, tenthsToKg, weekStats } from '../domain/calc';
import { addDays, dRemaining, mondayOf, shortDate } from '../domain/dates';

export function Home() {
  const { snap, today } = useStore();
  const goal = useCurrentGoal();
  const v = useDailyView(today);
  const [memoOpen, setMemoOpen] = useState(false);
  const monday = mondayOf(today);
  const week = useMemo(() => weekStats(snap, monday, today), [snap, monday, today]);
  const gStats = useMemo(() => (goal ? goalStats(snap, goal, today) : null), [snap, goal, today]);

  return (
    <>
      <PageHead
        title={<Link to="/">보디빌딩</Link>}
        right={goal && <button className="btn small" onClick={() => setMemoOpen(true)}>목표</button>}
      />

      {goal && (
        <Link to={`/goals/${goal.id}`} className="card">
          <div className="goal-hero">
            <div>
              <div className="eyebrow">목표</div>
              <div style={{ fontWeight: 700, fontSize: 18 }}>{goal.name}</div>
            </div>
            <div className="dday num">{dRemaining(goal.endDate, today)}</div>
          </div>
        </Link>
      )}

      {v && (
        <Link to={`/daily/${today}`} className="card">
          <div className="card-title">
            <span>오늘 · {v.daily.title}</span>
            <span className="chev">편집 ›</span>
          </div>
          <div className="mini-grid">
            <div><div className="k">목표 체중</div><div className="v num">{tenthsToKg(v.daily.targetTenths)}<span className="unit"> kg</span></div></div>
            <div><div className="k">실측 체중</div><div className="v num">{fmtKg(v.daily.measuredKg)}<span className="unit"> kg</span></div></div>
            <div><div className="k">총칼로리</div><div className="v num">{v.totals.kcal == null ? <span className="muted" style={{ fontSize: 14 }}>기록 없음</span> : <>{fmtKcal(v.totals.kcal)}<span className="unit"> kcal</span></>}</div></div>
            <div><div className="k">총단백질</div><div className="v num">{fmtProtein(v.totals.protein)}<span className="unit"> g</span></div></div>
            <div><div className="k">적립 마일리지</div><div className="v"><Signed n={v.accrued} /></div></div>
            <div><div className="k">유산소</div><div className="v num">{fmtKcal(v.daily.cardioKcal)}<span className="unit"> kcal</span></div></div>
            <div style={{ gridColumn: '1 / -1' }}><div className="k">운동 부위</div><div style={{ display: 'flex' }}><MuscleChips codes={v.muscles} /></div></div>
          </div>
        </Link>
      )}

      <Link to={`/weekly/${monday}`} className="card">
        <div className="card-title">
          <span>이번 주 <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>{shortDate(monday)}~{shortDate(addDays(monday, 6))}</span></span>
          <span className="chev">›</span>
        </div>
        <StatsView stats={week} compact />
      </Link>

      {goal && gStats && (
        <Link to={`/goals/${goal.id}`} className="card">
          <div className="card-title">
            <span>D-Day 통계 <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>{shortDate(goal.statsStart)}~{shortDate(gStats.to < goal.statsStart ? goal.statsStart : gStats.to)}</span></span>
            <span className="chev">›</span>
          </div>
          <StatsView stats={gStats} compact />
        </Link>
      )}

      {memoOpen && goal && <MemoSheet goal={goal} onClose={() => setMemoOpen(false)} />}
    </>
  );
}
