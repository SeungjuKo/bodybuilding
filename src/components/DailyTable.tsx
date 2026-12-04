import { useNavigate } from 'react-router-dom';
import { buildDailyView } from '../data/selectors';
import { useStore } from '../data/store';
import { fmtKcal, fmtKg, fmtProtein, indexFoods, musclesByDaily } from '../domain/calc';
import { groupLabel, groupOf } from '../domain/muscles';
import type { DailyLog } from '../domain/types';

export function DailyTable({ dailies, onOpen }: { dailies: DailyLog[]; onOpen?: () => void }) {
  const { snap, today, ledger, base } = useStore();
  const nav = useNavigate();
  const foodsBy = indexFoods(snap.foods);
  const mus = musclesByDaily(snap);
  if (!dailies.length) return <div className="empty">기록이 없습니다.</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>날짜</th><th>실측 kg</th><th>kcal</th><th>단백질 g</th><th>유산소</th><th>운동 부위</th></tr>
        </thead>
        <tbody>
          {dailies.map((d) => {
            const v = buildDailyView(snap, d, today, ledger, foodsBy, mus);
            const groups = [...new Set(v.muscles.map(groupOf))].map(groupLabel).join('·');
            return (
              <tr key={d.id} className={`clickable ${d.localDate === today ? 'today' : ''}`}
                onClick={() => { onOpen?.(); nav(`${base}/daily/${d.localDate}`); }}>
                <td className="num">{v.title}</td>
                <td className="num">{fmtKg(d.measuredKg)}</td>
                <td className="num">{fmtKcal(v.totals.kcal)}</td>
                <td className="num">{fmtProtein(v.totals.protein)}</td>
                <td className="num">{d.cardioKcal ? fmtKcal(d.cardioKcal) : '—'}</td>
                <td>{groups || '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
