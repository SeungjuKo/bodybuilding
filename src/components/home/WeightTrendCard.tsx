import { Link } from 'react-router-dom';
import type { useWeightTrend } from '../../pages/WeightPage';
import { TrendChart } from '../TrendChart';

type WeightTrendData = ReturnType<typeof useWeightTrend>;

/** 홈 최근 30일 체중 추세 카드 */
export function WeightTrendCard({ base, trend }: { base: string; trend: WeightTrendData }) {
  return (
    <section className="flat-panel ord-3" aria-label="체중 추세">
      <Link to={`${base}/trend`} className="section-row section-link">
        <h2>체중 추세 <span className="muted">최근 30일</span></h2>
        <span className="text-link">자세히</span>
      </Link>
      <TrendChart {...trend} compact />
    </section>
  );
}
