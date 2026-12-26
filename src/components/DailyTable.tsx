import { useNavigate } from 'react-router-dom';
import { buildDailyView } from '../data/selectors';
import { useStore } from '../data/store';
import { fmtKcal, fmtKg, indexFoods, musclesByDaily } from '../domain/calc';
import { groupColor, groupLabel, groupOf } from '../domain/muscles';
import type { DailyLog } from '../domain/types';

/** 날짜별 한 줄 요약 (휴대폰에서 가로 스크롤 없이) */
export function DailyTable({ dailies, onOpen }: { dailies: DailyLog[]; onOpen?: () => void }) {
  const { snap, today, ledger, base } = useStore();
  const nav = useNavigate();
  const foodsBy = indexFoods(snap.foods);
  const mus = musclesByDaily(snap);
  if (!dailies.length) return <div className="empty">기록이 없습니다.</div>;
  return (
    <ul className="day-list">
      {dailies.map((d) => {
        const v = buildDailyView(snap, d, today, ledger, foodsBy, mus);
        const groups = [...new Set(v.muscles.map(groupOf))];
        return (
          <li key={d.id}>
            <button className={d.localDate === today ? 'today' : ''} onClick={() => { onOpen?.(); nav(`${base}/daily/${d.localDate}`); }}>
              <span className="t-cap">
                <span className="dl-date num">{v.title}</span>
                <span className="dl-nums num">
                  <span><b>{fmtKg(d.measuredKg)}</b>kg</span>
                  <span><b>{fmtKcal(v.totals.kcal)}</b>kcal</span>
                  {d.cardioKcal > 0 && <span>유산소 {fmtKcal(d.cardioKcal)}</span>}
                </span>
                <span className="dl-groups">
                  {groups.length ? groups.map((g) => (
                    <span key={g}><i style={{ background: groupColor(g).color }} />{groupLabel(g)}</span>
                  )) : <span className="muted">운동 없음</span>}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
