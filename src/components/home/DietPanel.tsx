import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DailyView } from '../../data/selectors';
import { useStore } from '../../data/store';
import { estimateMaintenance, fmtKcal, fmtProtein, MILEAGE_LABEL, recentRepeatFoods } from '../../domain/calc';
import type { Food, Goal } from '../../domain/types';
import { Signed } from '../ui';

/** 오늘 식단: 남은 칼로리 + 파인 가로 막대 + 빠른 추가 + 유산소 */
export function DietPanel({ v, goal }: { v: DailyView; goal: Goal | null }) {
  const { snap, today, base, readOnly, saveFood, deleteFood, status, dismissStatus, patch } = useStore();
  const [added, setAdded] = useState<string | null>(null);
  const [undoFood, setUndoFood] = useState<Food | null>(null);
  const undoTimer = useRef<number | undefined>(undefined);
  const [addingName, setAddingName] = useState<string | null>(null);
  const quick = useMemo(() => (readOnly ? [] : recentRepeatFoods(snap, today)), [snap, today, readOnly]);
  const est = useMemo(() => estimateMaintenance(snap, today, goal), [snap, today, goal]);
  const cardio = v.daily.cardioKcal;
  const addCardio = (n: number) => patch('daily_logs', v.daily, { cardioKcal: Math.max(0, cardio + n) }).catch(() => {});
  const kcal = v.totals.kcal ?? 0;
  const budget = v.inStats && v.goal ? v.goal.kcalBudget + v.daily.cardioKcal : null;
  const left = budget != null ? budget - kcal : null;
  const pct = budget ? Math.min(100, Math.round((kcal / budget) * 100)) : 0;

  useEffect(() => () => window.clearTimeout(undoTimer.current), []);

  async function add(q: { name: string; kcal: number; proteinG: number }) {
    if (addingName) return;
    setAddingName(q.name);
    const now = new Date().toISOString();
    const food: Food = { id: crypto.randomUUID(), dailyId: v.daily.id, name: q.name, kcal: q.kcal, proteinG: q.proteinG, createdAt: now, updatedAt: now, version: 1 };
    try {
      await saveFood(food, true);
      dismissStatus();
      window.clearTimeout(undoTimer.current);
      setUndoFood(food);
      undoTimer.current = window.setTimeout(() => setUndoFood(null), 6000);
      setAdded(`${q.name} 추가됨`);
    } catch { /* 상태 표시줄에서 재시도 */ } finally {
      setAddingName(null);
    }
  }

  async function undoAdd() {
    if (!undoFood || addingName) return;
    const target = undoFood;
    window.clearTimeout(undoTimer.current);
    setUndoFood(null);
    setAdded(null);
    try {
      await deleteFood(target);
      dismissStatus();
    } catch { /* 상태 표시줄에서 재시도 */ }
  }

  return (
    <section className="flat-panel ord-4" aria-label="식단">
      <div className="section-row">
        <h2>식단</h2>
        <Link to={`${base}/daily/${today}`} className="text-link">{readOnly ? '자세히' : '음식 기록'}</Link>
      </div>
      {left != null ? (
        <div className="diet-big">
          <b className={`serif num${left < 0 ? ' over' : ''}`}>{fmtKcal(Math.abs(left))}</b>
          <span>kcal {left < 0 ? '초과' : '남음'}</span>
        </div>
      ) : (
        <div className="diet-big"><b className="serif num">{fmtKcal(v.totals.kcal)}</b><span>kcal 먹음</span></div>
      )}
      {budget != null && (
        <div className="carved-bar" role="progressbar" aria-label="섭취 칼로리" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <i className={left! < 0 ? 'over' : undefined} style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="diet-stats num">
        <span><b>{fmtKcal(v.totals.kcal)}</b> kcal</span>
        <span><b>{fmtProtein(v.totals.protein)}</b> g 단백질</span>
        {v.accrued != null && v.goal && <span><Signed n={v.accrued} /> {MILEAGE_LABEL[v.goal.goalType].replace(' 마일리지', '')}</span>}
      </div>
      {!readOnly && (quick.length > 0 ? (
        <>
          <div className="quick-label">최근 2주 반복해서 먹은 음식 · 누르면 오늘에 추가</div>
          <div className="quick-row">
            {quick.map((q) => (
              <button
                type="button"
                key={q.name}
                className="pill-btn"
                disabled={addingName != null}
                onClick={() => add(q)}
                aria-label={`${q.name} ${fmtKcal(q.kcal)}kcal 추가, 최근 ${q.days}일 먹음`}
              >
                <span className="t-cap">
                  <span>{q.name}</span>
                  <span className="muted num">{fmtKcal(q.kcal)}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="quick-label">최근 2주 동안 이틀 이상 먹은 음식이 여기 버튼으로 나와요.</div>
      ))}
      <p className="added" aria-live="polite">{added}</p>

      <div className="cardio-row">
        <span>유산소 <b className="num">{fmtKcal(cardio)}</b> kcal</span>
        {!readOnly && (
          <span className="cardio-btns">
            <button type="button" className="pill-btn num" aria-label="유산소 100kcal 빼기" disabled={cardio <= 0} onClick={() => addCardio(-100)}><span className="t-cap">−100</span></button>
            <button type="button" className="pill-btn num" onClick={() => addCardio(100)}><span className="t-cap">+100</span></button>
            <button type="button" className="pill-btn num" onClick={() => addCardio(300)}><span className="t-cap">+300</span></button>
          </span>
        )}
      </div>

      {est?.suggestedBudget != null && v.goal && Math.abs(est.suggestedBudget - v.goal.kcalBudget) >= 100 && (
        <Link to={`${base}/trend`} className="hint-line">
          최근 3주 추세로는 목표 칼로리 <b className="num">{fmtKcal(est.suggestedBudget)}</b>kcal이 목표 속도에 맞습니다 (지금 <span className="num">{fmtKcal(v.goal.kcalBudget)}</span>)
        </Link>
      )}
      {undoFood && status.kind === 'idle' && (
        <div className="status" role="status">
          <span>‘{undoFood.name}’ 추가됨</span>
          <button type="button" className="btn primary" onClick={undoAdd}><span className="t-cap">실행 취소</span></button>
        </div>
      )}
    </section>
  );
}
