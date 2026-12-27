import { useLayoutEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DailyTable } from '../components/DailyTable';
import { MonthCalendar } from '../components/MonthCalendar';
import { PageHead } from '../components/ui';
import { useStore } from '../data/store';
import { isDateKey } from '../domain/dates';
import { WeeklyBody } from './Weekly';

const KEY = 'record-state';
type Tab = 'month' | 'week';

function shiftMonth(month: string, n: number) {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** 기록: 달력(월) · 주간 */
export function DailyList() {
  const { snap, today, base } = useStore();
  const nav = useNavigate();
  const saved = useMemo(() => {
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { tab: Tab; month: string; y: number } | null; } catch { return null; }
  }, []);
  const [tab, setTab] = useState<Tab>(saved?.tab ?? 'month');
  const [month, setMonth] = useState(saved?.month ?? today.slice(0, 7));

  useLayoutEffect(() => {
    if (saved?.y) window.scrollTo(0, saved.y);
  }, [saved]);
  const remember = () => sessionStorage.setItem(KEY, JSON.stringify({ tab, month, y: window.scrollY }));

  const days = useMemo(
    () => snap.dailies.filter((d) => d.localDate.startsWith(month) && d.localDate <= today).sort((a, b) => (a.localDate < b.localDate ? 1 : -1)),
    [snap.dailies, month, today],
  );
  const [y, m] = month.split('-').map(Number);

  return (
    <>
      <PageHead title="기록" right={
        <label className="btn small date-jump">
          <span className="t-cap" aria-hidden="true">날짜 찾기</span>
          {/* 아이폰은 빈 날짜 칸에 글자를 안 보여 줘서, 버튼 위에 투명하게 겹친다 */}
          <input type="date" aria-label="날짜로 이동"
            onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* 기본 동작으로 열린다 */ } }}
          onChange={(e) => { if (isDateKey(e.target.value)) { remember(); nav(`${base}/daily/${e.target.value}`); } }} />
        </label>
      } />
      <div className="seg wide" role="tablist" style={{ marginBottom: 14 }}>
        <button role="tab" aria-selected={tab === 'month'} className={tab === 'month' ? 'on' : ''} onClick={() => setTab('month')}><span className="t-cap">달력</span></button>
        <button role="tab" aria-selected={tab === 'week'} className={tab === 'week' ? 'on' : ''} onClick={() => setTab('week')}><span className="t-cap">주간 통계</span></button>
      </div>

      {tab === 'month' ? (
        <>
          <div className="month-head">
            <button className="icon-btn" aria-label="이전 달" onClick={() => setMonth(shiftMonth(month, -1))}><span className="t-cap">‹</span></button>
            <h2 className="num">{y}년 {m}월</h2>
            <button className="icon-btn" aria-label="다음 달" onClick={() => setMonth(shiftMonth(month, 1))}><span className="t-cap">›</span></button>
          </div>
          <MonthCalendar month={month} onOpen={remember} />
          {month !== today.slice(0, 7) && (
            <button className="btn small ghost" style={{ marginTop: 8 }} onClick={() => setMonth(today.slice(0, 7))}><span className="t-cap">이번 달로</span></button>
          )}
          <h2 className="list-head">{m}월 기록</h2>
          <DailyTable dailies={days} onOpen={remember} />
        </>
      ) : (
        <WeeklyBody onOpen={remember} />
      )}
    </>
  );
}
