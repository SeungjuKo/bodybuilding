import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { InstallBanner } from '../components/InstallBanner';
import { MemoSheet } from '../components/MemoSheet';
import { StatsView } from '../components/StatsView';
import { TrendChart } from '../components/TrendChart';
import { MuscleChips, PageHead, Signed } from '../components/ui';
import { useCurrentGoal, useDailyView } from '../data/selectors';
import { useStore } from '../data/store';
import { fmtKcal, fmtKg, fmtProtein, goalStats, MILEAGE_LABEL, tenthsToKg, weekStats } from '../domain/calc';
import { addDays, dRemaining, mondayOf, shortDate } from '../domain/dates';
import { useWeightTrend } from './WeightPage';

export function Home() {
  const { snap, today, base, readOnly, ownerName, mode } = useStore();
  const goal = useCurrentGoal();
  const v = useDailyView(today);
  const trend = useWeightTrend(30);
  const [memoOpen, setMemoOpen] = useState(false);
  const monday = mondayOf(today);
  const week = useMemo(() => weekStats(snap, monday, today), [snap, monday, today]);
  const gStats = useMemo(() => (goal ? goalStats(snap, goal, today) : null), [snap, goal, today]);
  const upcoming = goal && goal.linkStart > today;
  const mileageLabel = v?.goal ? MILEAGE_LABEL[v.goal.goalType] : '적립 마일리지';

  return (
    <>
      <PageHead
        title={readOnly ? <span>{ownerName || '공유받은'}님의 기록</span> : <Link to="/">보디빌딩</Link>}
        back={readOnly ? '/sharing' : undefined}
        right={!readOnly && goal && <button className="btn small" onClick={() => setMemoOpen(true)}>메모</button>}
      />
      {mode === 'local' && !readOnly && <p className="banner">로컬 모드 · 이 브라우저에만 저장됩니다.</p>}
      {!readOnly && <InstallBanner />}

      {goal ? (
        <Link to={`${base}/goals/${goal.id}`} className="card">
          <div className="goal-hero">
            <div>
              <div className="eyebrow">{upcoming ? `예정 목표 · ${shortDate(goal.linkStart)} 시작` : '목표'}</div>
              <div style={{ fontWeight: 700, fontSize: 18 }}>{goal.name}</div>
            </div>
            <div className="dday num">{dRemaining(goal.endDate, today)}</div>
          </div>
        </Link>
      ) : (
        <section className="card">
          <div className="card-title">진행 중인 목표가 없습니다</div>
          <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>기록은 계속 쌓이지만 목표 체중·마일리지는 목표 기간에만 계산됩니다.</p>
          {!readOnly && <Link to="/goals/new" className="btn primary block">새 목표 만들기</Link>}
        </section>
      )}

      {v && (
        <Link to={`${base}/daily/${today}`} className="card">
          <div className="card-title">
            <span>오늘 · <span className="num">{v.title}</span></span>
            <span className="chev">{readOnly ? '보기' : '편집'} ›</span>
          </div>
          <div className="mini-grid">
            <div><div className="k">목표 체중</div><div className="v num">{tenthsToKg(v.targetTenths)}<span className="unit"> kg</span></div></div>
            <div><div className="k">실측 체중</div><div className="v num">{fmtKg(v.daily.measuredKg)}<span className="unit"> kg</span></div></div>
            <div><div className="k">총칼로리</div><div className="v num">{v.totals.kcal == null ? <span className="muted" style={{ fontSize: 14 }}>기록 없음</span> : <>{fmtKcal(v.totals.kcal)}<span className="unit"> kcal</span></>}</div></div>
            <div><div className="k">총단백질</div><div className="v num">{fmtProtein(v.totals.protein)}<span className="unit"> g</span></div></div>
            <div><div className="k">{mileageLabel}</div><div className="v"><Signed n={v.accrued} /></div></div>
            <div><div className="k">유산소</div><div className="v num">{fmtKcal(v.daily.cardioKcal)}<span className="unit"> kcal</span></div></div>
            <div style={{ gridColumn: '1 / -1' }}><div className="k">운동 부위</div><div style={{ display: 'flex' }}><MuscleChips codes={v.muscles} /></div></div>
          </div>
        </Link>
      )}

      <Link to={`${base}/weight`} className="card">
        <div className="card-title"><span>체중 추세 <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>최근 30일</span></span><span className="chev">›</span></div>
        <TrendChart {...trend} compact />
      </Link>

      <Link to={`${base}/weekly/${monday}`} className="card">
        <div className="card-title">
          <span>이번 주 <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>{shortDate(monday)}~{shortDate(addDays(monday, 6))}</span></span>
          <span className="chev">›</span>
        </div>
        <StatsView stats={week} compact />
      </Link>

      {goal && gStats && !upcoming && (
        <Link to={`${base}/goals/${goal.id}`} className="card">
          <div className="card-title">
            <span>목표 기간 통계 <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>{shortDate(goal.statsStart)}~{shortDate(gStats.to < goal.statsStart ? goal.statsStart : gStats.to)}</span></span>
            <span className="chev">›</span>
          </div>
          <StatsView stats={gStats} compact />
        </Link>
      )}

      {memoOpen && goal && <MemoSheet goal={goal} onClose={() => setMemoOpen(false)} />}
    </>
  );
}
