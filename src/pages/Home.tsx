import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AminoDayBar } from '../components/AminoDayBar';
import { AminoPool } from '../components/AminoPool';
import { InstallBanner } from '../components/InstallBanner';
import { MusclePicker } from '../components/MusclePicker';
import { DietPanel } from '../components/home/DietPanel';
import { RecentPrCard } from '../components/home/RecentPrCard';
import { RecoveryPanel } from '../components/home/RecoveryPanel';
import { WeeklyCard } from '../components/home/WeeklyCard';
import { WeightTrendCard } from '../components/home/WeightTrendCard';
import { WeightHero } from '../components/weightDial/WeightHero';
import { useCurrentGoal, useDailyView } from '../data/selectors';
import { useStore } from '../data/store';
import { musclesByDaily, recentPRs, recommendFromRecovery, todayRecovery, weekStats } from '../domain/calc';
import { dRemaining, shortDate, weekStartOf } from '../domain/dates';
import { maskProfanity } from '../domain/wordFilter';
import { useWeightTrend } from './WeightPage';

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
function longDate(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return `${m}월 ${d}일 ${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}요일`;
}

export function Home() {
  const { snap, today, base, readOnly, ownerName, mode, weekStart, ensureDay, patch } = useStore();
  const goal = useCurrentGoal();
  const v = useDailyView(today);
  const trend = useWeightTrend(30);
  const [padOpen, setPadOpen] = useState(false);
  const weekStartDate = weekStartOf(today, weekStart);
  const week = useMemo(() => weekStats(snap, weekStartDate, today), [snap, weekStartDate, today]);
  const upcoming = goal && goal.linkStart > today;
  const prs = useMemo(() => recentPRs(snap, today).slice(0, 2), [snap, today]);
  const { dailies, dailyMuscles } = snap;
  const recovery = useMemo(() => todayRecovery(dailies, musclesByDaily({ dailyMuscles }), today), [dailies, dailyMuscles, today]);
  const recommended = useMemo(() => (readOnly ? [] : recommendFromRecovery(recovery)), [readOnly, recovery]);

  useEffect(() => {
    if (!v && !readOnly) ensureDay(today).catch(() => {});
  }, [v, readOnly, ensureDay, today]);

  return (
    <div className="home">
      <header className="home-head">
        <div className="head-meta">
          <div className="home-date">{readOnly ? `${maskProfanity(ownerName) || '공유받은'}님의 기록` : longDate(today)}</div>
          {goal ? (
            <Link to={`${base}/goals/${goal.id}`} className="home-goal">
              {goal.name} · {upcoming ? `${shortDate(goal.linkStart)} 시작` : dRemaining(goal.endDate, today)}
            </Link>
          ) : (
            <div className="home-goal muted">진행 중인 목표 없음</div>
          )}
        </div>
        {readOnly ? (
          <Link to="/sharing" className="raised-btn"><span className="t-cap">나가기</span></Link>
        ) : goal ? null : (
          <Link to="/goals/new" className="raised-btn primary"><span className="t-cap">목표 만들기</span></Link>
        )}
      </header>

      {mode === 'local' && !readOnly && <p className="banner">로컬 모드 · 이 브라우저에만 저장됩니다.</p>}
      {!readOnly && <InstallBanner />}

      <div className="home-grid">
        <div className="col-left">
          <WeightHero
            measured={v?.daily.measuredKg ?? null}
            targetTenths={v?.targetTenths ?? null}
            goal={v?.goal ?? goal}
            goalType={v?.goal?.goalType ?? goal?.goalType ?? 'cut'}
            lastKg={trend.measured.filter((p) => p.date < today).pop()?.kg ?? null}
            readOnly={readOnly || !v}
            onSave={(kg) => (v ? patch('daily_logs', v.daily, { measuredKg: kg }) : Promise.resolve())}
          />

          <RecentPrCard base={base} prs={prs} />
          <WeightTrendCard base={base} trend={trend} />
          <WeeklyCard base={base} weekStartDate={weekStartDate} week={week} />
        </div>

        <div className="col-right">
          {v && <DietPanel v={v} goal={goal} />}
          <AminoPool className="ord-5" />
          <AminoDayBar date={today} className="ord-6" />

          <RecoveryPanel
            readOnly={readOnly}
            hasDay={Boolean(v)}
            recommended={recommended}
            recovery={recovery}
            onOpenPad={() => setPadOpen(true)}
          />
        </div>
      </div>

      {padOpen && v && <MusclePicker daily={v.daily} selected={v.muscles} onClose={() => setPadOpen(false)} />}
    </div>
  );
}
