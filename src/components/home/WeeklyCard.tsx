import { Link } from 'react-router-dom';
import { fmtKcal, fmtKg, type weekStats } from '../../domain/calc';
import { addDays, shortDate } from '../../domain/dates';

/** 홈 이번 주 요약 카드 */
export function WeeklyCard({
  base,
  weekStartDate,
  week,
}: {
  base: string;
  weekStartDate: string;
  week: ReturnType<typeof weekStats>;
}) {
  return (
    <Link to={`${base}/weekly/${weekStartDate}`} className="flat-panel flat-panel-link ord-8">
      <h2>이번 주 <span className="muted">{shortDate(weekStartDate)}~{shortDate(addDays(weekStartDate, 6))}</span></h2>
      <div className="week-row num">
        <div><b className="serif">{fmtKg(week.avgWeight)}</b><span>평균 체중 kg</span></div>
        <div><b className="serif">{fmtKcal(week.avgKcal)}</b><span>평균 kcal</span></div>
        <div><b className="serif">{fmtKcal(week.totalCardio)}</b><span>유산소 kcal</span></div>
      </div>
    </Link>
  );
}
