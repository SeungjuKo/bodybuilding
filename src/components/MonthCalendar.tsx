import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../data/store';
import { musclesByDaily } from '../domain/calc';
import { addDays, weekHeaderLabels, weekStartOf, type WeekStart } from '../domain/dates';
import { groupColor, groupOf } from '../domain/muscles';
import type { Snapshot } from '../domain/types';

export interface CalendarCell {
  date: string;
  inMonth: boolean;
  kg: number | null;
  groups: string[];
}

export function buildMonthCells(month: string, snap: Snapshot, weekStart: WeekStart = 'monday'): CalendarCell[] {
  const first = `${month}-01`;
  const start = weekStartOf(first, weekStart);
  const byDate = new Map(snap.dailies.map((d) => [d.localDate, d]));
  const mus = musclesByDaily(snap);
  const out: CalendarCell[] = [];
  for (let date = start; ; date = addDays(date, 1)) {
    const inMonth = date.startsWith(month);
    if (!inMonth && date > first && out.length % 7 === 0) break;
    const d = byDate.get(date);
    out.push({
      date,
      inMonth,
      kg: d?.measuredKg ?? null,
      groups: d ? [...new Set((mus.get(d.id) ?? []).map(groupOf))] : [],
    });
  }
  return out;
}

/** 월 달력: 날짜마다 체중과 운동 부위 색 점. month = 'YYYY-MM' */
export function MonthCalendar({ month, onOpen }: { month: string; onOpen?: () => void }) {
  const { snap, today, base, weekStart } = useStore();
  const nav = useNavigate();
  const headers = useMemo(() => weekHeaderLabels(weekStart), [weekStart]);
  const cells = useMemo(() => buildMonthCells(month, snap, weekStart), [month, snap, weekStart]);

  return (
    <div className="cal" role="grid" aria-label={`${month} 달력`}>
      {headers.map((w) => <span key={w} className="cal-wd" role="columnheader">{w}</span>)}
      {cells.map((c) =>
        c.inMonth ? (
          <button key={c.date} role="gridcell" className={`cal-day ${c.date === today ? 'today' : ''} ${c.date > today ? 'future' : ''}`}
            aria-label={`${Number(c.date.slice(8))}일${c.kg != null ? ` ${c.kg}kg` : ''}${c.groups.length ? ' 운동함' : ''}`}
            onClick={() => { onOpen?.(); nav(`${base}/daily/${c.date}`); }}>
            <span className="t-cap">
              <span className="cal-n">{Number(c.date.slice(8))}</span>
              <span className="cal-kg num">{c.kg != null ? c.kg.toFixed(1) : ''}</span>
              <span className="cal-dots">{c.groups.slice(0, 4).map((g) => <i key={g} style={{ background: groupColor(g).color }} />)}</span>
            </span>
          </button>
        ) : <span key={c.date} className="cal-pad" />,
      )}
    </div>
  );
}
