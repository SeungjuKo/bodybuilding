import { fmtKcal, fmtKg, fmtProtein, type PeriodStats } from '../domain/calc';

/** 표시 순서: 평균 체중 → 평균 칼로리 → 평균 단백질 → 부위별 횟수 → 총 유산소 */
export function StatsView({ stats, compact }: { stats: PeriodStats; compact?: boolean }) {
  const muscles = stats.muscleCounts.map((m) => `${m.label} ${m.count}회`).join(' · ');
  if (compact) {
    return (
      <div className="mini-grid">
        <div><div className="k">평균 체중</div><div className="v num">{fmtKg(stats.avgWeight)}<span className="unit"> kg</span></div></div>
        <div><div className="k">평균 칼로리</div><div className="v num">{fmtKcal(stats.avgKcal)}<span className="unit"> kcal</span></div></div>
        <div><div className="k">평균 단백질</div><div className="v num">{fmtProtein(stats.avgProtein)}<span className="unit"> g</span></div></div>
        <div><div className="k">총 유산소</div><div className="v num">{fmtKcal(stats.totalCardio)}<span className="unit"> kcal</span></div></div>
        <div style={{ gridColumn: '1 / -1' }}><div className="k">운동 부위별 횟수</div><div style={{ fontSize: 14 }}>{muscles}</div></div>
      </div>
    );
  }
  return (
    <ul className="props">
      <li><span className="label">평균 실측 체중</span><span className="value num">{fmtKg(stats.avgWeight)}<span className="unit">kg</span></span></li>
      <li><span className="label">평균 섭취 칼로리</span><span className="value num">{fmtKcal(stats.avgKcal)}<span className="unit">kcal</span></span></li>
      <li><span className="label">평균 섭취 단백질</span><span className="value num">{fmtProtein(stats.avgProtein)}<span className="unit">g</span></span></li>
      <li style={{ alignItems: 'flex-start', flexDirection: 'column', paddingTop: 10, paddingBottom: 10 }}>
        <span className="label">운동 부위별 횟수</span>
        <span className="chips" style={{ justifyContent: 'flex-start' }}>
          {stats.muscleCounts.map((m) => (
            <span key={m.code} className="chip" style={m.count ? undefined : { opacity: 0.45 }}>{m.label} {m.count}회</span>
          ))}
        </span>
      </li>
      <li><span className="label">총 유산소</span><span className="value num">{fmtKcal(stats.totalCardio)}<span className="unit">kcal</span></span></li>
    </ul>
  );
}
