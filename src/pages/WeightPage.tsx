import { useMemo, useState } from 'react';
import { PageHead } from '../components/ui';
import { TrendChart } from '../components/TrendChart';
import { useStore } from '../data/store';
import { movingAverage, targetPath, weightPoints } from '../domain/calc';
import { addDays, minDate, shortDate } from '../domain/dates';

type Range = 30 | 90 | 365 | 0;

export function useWeightTrend(days: number) {
  const { snap, today } = useStore();
  return useMemo(() => {
    const all = weightPoints(snap.dailies, '0000-01-01', today);
    const from = days ? addDays(today, -days + 1) : all[0]?.date ?? addDays(today, -29);
    const lookback = weightPoints(snap.dailies, addDays(from, -6), today);
    const average = movingAverage(lookback).filter((p) => p.date >= from);
    const measured = lookback.filter((p) => p.date >= from);
    const target = targetPath(snap.goals, minDate(from, today), today);
    return { from, to: today, measured, average, target };
  }, [snap.dailies, snap.goals, today, days]);
}

export function WeightPage() {
  return (
    <>
      <PageHead back title="체중 추세" />
      <WeightBody />
    </>
  );
}

/** 기간 선택 + 체중 그래프 + 요약 (추세 화면에서도 쓴다) */
export function WeightBody() {
  const [range, setRange] = useState<Range>(30);
  const t = useWeightTrend(range);
  const last = t.measured[t.measured.length - 1];
  const first = t.measured[0];
  const lastAvg = t.average[t.average.length - 1];
  const weekAgoAvg = t.average.filter((p) => lastAvg && p.date <= addDays(lastAvg.date, -7)).pop();
  const lastTarget = t.target[t.target.length - 1];
  return (
    <>
      <div className="seg wide" style={{ marginBottom: 12 }}>
        {([30, 90, 365, 0] as Range[]).map((r) => (
          <button key={r} className={range === r ? 'on' : ''} onClick={() => setRange(r)}><span className="t-cap">{r ? (r === 365 ? '1년' : `${r}일`) : '전체'}</span></button>
        ))}
      </div>
      <section className="card"><TrendChart {...t} /></section>
      <section className="card">
        <ul className="props">
          <li><span className="label">최근 실측</span><span className="value num">{last ? `${last.kg.toFixed(1)}kg (${shortDate(last.date)})` : '—'}</span></li>
          <li><span className="label">7일 평균</span><span className="value num">{lastAvg ? `${lastAvg.kg.toFixed(1)}kg` : '—'}</span></li>
          <li><span className="label">주간 변화 (7일 평균)</span><span className="value num">{lastAvg && weekAgoAvg ? `${(lastAvg.kg - weekAgoAvg.kg >= 0 ? '+' : '')}${(lastAvg.kg - weekAgoAvg.kg).toFixed(2)}kg` : '—'}</span></li>
          <li><span className="label">기간 변화</span><span className="value num">{first && last && first !== last ? `${(last.kg - first.kg >= 0 ? '+' : '')}${(last.kg - first.kg).toFixed(1)}kg` : '—'}</span></li>
          <li><span className="label">오늘 목표 경로</span><span className="value num">{lastTarget ? `${lastTarget.kg.toFixed(1)}kg` : '—'}</span></li>
        </ul>
        <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>체중은 수분 때문에 하루 1~2kg씩 출렁입니다. 하루 값보다 7일 평균의 방향을 보세요.</p>
      </section>
    </>
  );
}
