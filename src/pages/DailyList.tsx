import { useLayoutEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DailyTable } from '../components/DailyTable';
import { PageHead } from '../components/ui';
import { useStore } from '../data/store';
import { addDays, isDateKey } from '../domain/dates';

const KEY = 'daily-list-state';
type Tab = 'past' | 'upcoming';

export function DailyList() {
  const { snap, today, base } = useStore();
  const nav = useNavigate();
  const saved = useMemo(() => {
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { tab: Tab; limit: number; y: number } | null; } catch { return null; }
  }, []);
  const [tab, setTab] = useState<Tab>(saved?.tab ?? 'past');
  const [limit, setLimit] = useState(saved?.limit ?? 30);

  useLayoutEffect(() => {
    if (saved?.y) window.scrollTo(0, saved.y);
  }, [saved]);
  const remember = () => sessionStorage.setItem(KEY, JSON.stringify({ tab, limit, y: window.scrollY }));

  const past = useMemo(() => {
    const list = snap.dailies.filter((d) => d.localDate <= today).sort((a, b) => (a.localDate < b.localDate ? 1 : -1));
    return list; // 오늘이 첫 행, 나머지 날짜 내림차순
  }, [snap.dailies, today]);
  const upcoming = useMemo(
    () => snap.dailies.filter((d) => d.localDate > today && d.localDate <= addDays(today, 10)).sort((a, b) => (a.localDate < b.localDate ? -1 : 1)),
    [snap.dailies, today],
  );

  return (
    <>
      <PageHead title="DAILY" right={
        <input type="date" aria-label="날짜로 이동" className="btn small" style={{ maxWidth: 150 }}
          onChange={(e) => { if (isDateKey(e.target.value)) { remember(); nav(`${base}/daily/${e.target.value}`); } }} />
      } />
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'past'} className={`tab ${tab === 'past' ? 'active' : ''}`} onClick={() => setTab('past')}>오늘·지난 기록</button>
        <button role="tab" aria-selected={tab === 'upcoming'} className={`tab ${tab === 'upcoming' ? 'active' : ''}`} onClick={() => setTab('upcoming')}>예정 {upcoming.length}</button>
      </div>
      {tab === 'past' ? (
        <>
          <DailyTable dailies={past.slice(0, limit)} onOpen={remember} />
          {past.length > limit && (
            <button className="btn block" onClick={() => setLimit(limit + 30)}>더 보기 ({past.length - limit}개 남음)</button>
          )}
        </>
      ) : (
        <DailyTable dailies={upcoming} onOpen={remember} />
      )}
    </>
  );
}
