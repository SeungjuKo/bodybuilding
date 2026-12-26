import { useMemo } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { DailyTable } from '../components/DailyTable';
import { StatsView } from '../components/StatsView';
import { PageHead } from '../components/ui';
import { useStore } from '../data/store';
import { fmtKcal, fmtKg, listWeekStarts, weekStats } from '../domain/calc';
import { addDays, isDateKey, shortDate, weekStartOf, type WeekStart } from '../domain/dates';

export type WeekRouteResolution =
  | { kind: 'invalid' }
  | { kind: 'redirect'; target: string }
  | { kind: 'ok'; start: string };

export function resolveWeekRoute(dateParam: string | undefined, weekStart: WeekStart): WeekRouteResolution {
  if (!isDateKey(dateParam)) return { kind: 'invalid' };
  const canonical = weekStartOf(dateParam, weekStart);
  if (canonical !== dateParam) return { kind: 'redirect', target: canonical };
  return { kind: 'ok', start: canonical };
}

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
  const { snap, today, base, weekStart } = useStore();
  const thisWeekStart = weekStartOf(today, weekStart);
  const weekStarts = useMemo(
    () => listWeekStarts(snap.dailies, today, weekStart),
    [snap.dailies, today, weekStart],
  );
  // 주마다 통계를 다시 계산하지 않도록 기록이 바뀔 때만 계산
  const rows = useMemo(() => weekStarts.map((start) => ({ start, st: weekStats(snap, start, today) })), [weekStarts, snap, today]);
  return (
    <>
      <section className="card" style={{ padding: '4px 16px' }}>
        {rows.map(({ start, st }) => {
          return (
            <Link key={start} to={`${base}/weekly/${start}`} className="list-row" onClick={onOpen}>
              <span>
                <div style={{ fontWeight: 600 }}>
                  {shortDate(start)} ~ {shortDate(addDays(start, 6))}
                  {start === thisWeekStart && <span className="badge blue" style={{ marginLeft: 6 }}>이번 주</span>}
                </div>
                <div className="muted num" style={{ fontSize: 13 }}>
                  {fmtKg(st.avgWeight)}kg · {fmtKcal(st.avgKcal)}kcal · 운동 {st.muscleCounts.reduce((s, m) => s + m.count, 0)}회
                </div>
              </span>
            </Link>
          );
        })}
        {!weekStarts.length && <div className="empty">주간 기록이 없습니다.</div>}
      </section>
    </>
  );
}

export function WeekDetail() {
  const { monday } = useParams();
  const { snap, today, base, weekStart } = useStore();
  const route = resolveWeekRoute(monday, weekStart);
  const start = route.kind === 'ok' ? route.start : null;
  const st = useMemo(() => (start ? weekStats(snap, start, today) : null), [snap, start, today]);
  if (route.kind === 'invalid') return <Navigate to={`${base}/weekly`} replace />;
  if (route.kind === 'redirect') return <Navigate to={`${base}/weekly/${route.target}`} replace />;
  if (!st) return <Navigate to={`${base}/weekly`} replace />;
  const days = snap.dailies
    .filter((d) => d.localDate >= route.start && d.localDate <= addDays(route.start, 6))
    .sort((a, b) => (a.localDate < b.localDate ? -1 : 1));
  return (
    <>
      <PageHead back title={<span className="num" style={{ fontSize: 20 }}>{shortDate(route.start)} ~ {shortDate(addDays(route.start, 6))}</span>} />
      <section className="card"><StatsView stats={st} /></section>
      <div className="section-title">날짜별 기록 <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>통계는 오늘까지만 집계</span></div>
      <DailyTable dailies={days} />
    </>
  );
}
