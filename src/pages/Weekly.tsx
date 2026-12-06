import { useMemo } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { DailyTable } from '../components/DailyTable';
import { StatsView } from '../components/StatsView';
import { PageHead } from '../components/ui';
import { useStore } from '../data/store';
import { fmtKcal, fmtKg, weekStats } from '../domain/calc';
import { addDays, isDateKey, mondayOf, shortDate } from '../domain/dates';

export function WeeklyList() {
  return (
    <>
      <PageHead back title="주간 통계" />
      <WeeklyBody />
    </>
  );
}

/** 주별 요약 목록 (기록 화면의 주간 탭에서도 쓴다) */
export function WeeklyBody({ onOpen }: { onOpen?: () => void }) {
  const { snap, today, base } = useStore();
  const thisMonday = mondayOf(today);
  const weeks = useMemo(
    () => snap.weeks.filter((w) => w.monday <= thisMonday).sort((a, b) => (a.monday < b.monday ? 1 : -1)),
    [snap.weeks, thisMonday],
  );
  // 주마다 통계를 다시 계산하지 않도록 기록이 바뀔 때만 계산
  const rows = useMemo(() => weeks.map((w) => ({ w, st: weekStats(snap, w.monday, today) })), [weeks, snap, today]);
  return (
    <>
      <section className="card" style={{ padding: '4px 16px' }}>
        {rows.map(({ w, st }) => {
          return (
            <Link key={w.id} to={`${base}/weekly/${w.monday}`} className="list-row" onClick={onOpen}>
              <span>
                <div style={{ fontWeight: 600 }}>
                  {shortDate(w.monday)} ~ {shortDate(addDays(w.monday, 6))}
                  {w.monday === thisMonday && <span className="badge blue" style={{ marginLeft: 6 }}>이번 주</span>}
                </div>
                <div className="muted num" style={{ fontSize: 13 }}>
                  {fmtKg(st.avgWeight)}kg · {fmtKcal(st.avgKcal)}kcal · 운동 {st.muscleCounts.reduce((s, m) => s + m.count, 0)}회
                </div>
              </span>
            </Link>
          );
        })}
        {!weeks.length && <div className="empty">주간 기록이 없습니다.</div>}
      </section>
    </>
  );
}

export function WeekDetail() {
  const { monday } = useParams();
  const { snap, today, base } = useStore();
  const valid = isDateKey(monday) && mondayOf(monday) === monday;
  const st = useMemo(() => (valid ? weekStats(snap, monday!, today) : null), [snap, monday, today, valid]);
  if (!valid || !st) return <Navigate to={`${base}/weekly`} replace />;
  const days = snap.dailies
    .filter((d) => d.localDate >= monday! && d.localDate <= addDays(monday!, 6))
    .sort((a, b) => (a.localDate < b.localDate ? -1 : 1));
  return (
    <>
      <PageHead back title={<span className="num" style={{ fontSize: 20 }}>{shortDate(monday!)} ~ {shortDate(addDays(monday!, 6))}</span>} />
      <section className="card"><StatsView stats={st} /></section>
      <div className="section-title">날짜별 기록 <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>통계는 오늘까지만 집계</span></div>
      <DailyTable dailies={days} />
    </>
  );
}
