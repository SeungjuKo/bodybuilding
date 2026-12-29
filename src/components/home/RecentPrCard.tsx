import { Link } from 'react-router-dom';
import { PR_LABEL, type recentPRs } from '../../domain/calc';
import { shortDate } from '../../domain/dates';

type RecentPrItem = ReturnType<typeof recentPRs>[number];

/** 홈 최근 신기록 요약 줄 */
export function RecentPrCard({ base, prs }: { base: string; prs: RecentPrItem[] }) {
  if (prs.length === 0) return null;
  return (
    <Link to={`${base}/topsets`} className="pr-strip ord-2">
      <b>최근 신기록</b>
      {prs.map((p) => (
        <span key={p.set.id} className="num">{p.exerciseName} {p.set.loadKg}kg × {p.set.reps} · {p.kinds.map((k) => PR_LABEL[k]).join('·')} ({shortDate(p.set.localDate)})</span>
      ))}
    </Link>
  );
}
