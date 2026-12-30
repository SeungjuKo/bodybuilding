import { Link } from 'react-router-dom';
import { figureTitle, readBodyFigure } from '../../data/bodyFigure';
import type { Recovery, todayRecovery } from '../../domain/calc';
import { groupLabel } from '../../domain/muscles';

function recoveryMeta(r: Recovery) {
  if (r.kind === 'same-day') return { fill: 0.1, color: 'var(--clay-btn)', cls: 'lv-red', text: '오늘 · 당일' };
  if (r.kind === 'first') return { fill: 0, color: 'var(--gray-bar)', cls: 'lv-gray', text: '— · 첫 기록' };
  const fill = Math.min(r.days, 4) / 4;
  if (r.level === 'red') return { fill, color: 'var(--red-bar)', cls: 'lv-red', text: `${r.days}일 · 회복 중` };
  if (r.level === 'yellow') return { fill, color: 'var(--yellow-bar)', cls: 'lv-yellow', text: `${r.days}일 · 보통` };
  return { fill, color: 'var(--green-bar)', cls: 'lv-green', text: `${r.days}일 · 가능` };
}

/** 부위별 회복: 4일이면 막대가 가득 찬다 */
function RecoveryBars({ rows }: { rows: ReturnType<typeof todayRecovery> }) {
  return (
    <ul className="recovery">
      {rows.map(({ g, r }) => {
        const meta = recoveryMeta(r);
        return (
          <li key={g.code}>
            <span className="rname">{g.label}</span>
            <span className="rtrack"><i style={{ width: `${meta.fill * 100}%`, background: meta.color }} /></span>
            <span className={`rdays num ${meta.cls}`}>{meta.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** 운동 부위 회복 카드: 오늘 추천 부위와 부위별 경과 막대 */
export function RecoveryPanel({
  readOnly,
  hasDay,
  recommended,
  recovery,
  onOpenPad,
}: {
  readOnly: boolean;
  hasDay: boolean;
  recommended: string[];
  recovery: ReturnType<typeof todayRecovery>;
  onOpenPad: () => void;
}) {
  return (
    <section className="flat-panel ord-7" aria-label="운동 부위 회복">
      <div className="section-row">
        <h2>운동 부위 <span className="muted">마지막 운동 후</span></h2>
        {!readOnly && (
          <div className="home-recovery-actions">
            <Link to="/statue" className="raised-btn"><span className="t-cap">{figureTitle(readBodyFigure())}</span></Link>
            {hasDay && <button type="button" className="raised-btn primary" onClick={onOpenPad}><span className="t-cap">오늘 기록</span></button>}
          </div>
        )}
      </div>
      {recommended.length > 0 && <p className="recommend">오늘 추천 <b>{recommended.map(groupLabel).join(' · ')}</b></p>}
      <RecoveryBars rows={recovery} />
    </section>
  );
}
