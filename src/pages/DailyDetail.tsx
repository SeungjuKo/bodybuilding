import { lazy, Suspense } from 'react';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { AminoDayBar } from '../components/AminoDayBar';
import { Comments } from '../components/Comments';
import { BodyMeasures, DayNotes } from '../components/DayNotes';
import { FoodSection } from '../components/FoodSection';
import { MusclePicker } from '../components/MusclePicker';
import { InlineNumber, MuscleChips, PageHead, Signed } from '../components/ui';
import { useDailyView } from '../data/selectors';
import { errMsg, useStore } from '../data/store';
import { fmtKcal, fmtKg, fmtProtein, MILEAGE_LABEL, tenthsToKg } from '../domain/calc';
import { addDays, isDateKey } from '../domain/dates';

const DailySatisfaction = lazy(() => import('../components/DailySatisfaction').then((module) => ({ default: module.DailySatisfaction })));

export function DailyDetail() {
  const { date } = useParams();
  const { base } = useStore();
  if (!isDateKey(date)) return <Navigate to={`${base}/daily`} replace />;
  return <DailyRecord key={date} date={date} />;
}

function DailyRecord({ date }: { date: string }) {
  const { today, ensureDay, patch, readOnly, base } = useStore();
  const nav = useNavigate();
  const v = useDailyView(date);
  const [picker, setPicker] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    if (!v) ensureDay(date).catch((e) => setErr(errMsg(e)));
  }, [v, date, ensureDay]);

  const go = (d: string) => nav(`${base}/daily/${d}`, { replace: true });
  const dayNav = (
    <span className="day-nav">
      <button className="btn ghost" aria-label="전날" onClick={() => go(addDays(date, -1))}><span className="t-cap">‹</span></button>
      <button className="btn ghost" aria-label="다음날" onClick={() => go(addDays(date, 1))}><span className="t-cap">›</span></button>
    </span>
  );
  if (!v) return <><PageHead back title={date} right={dayNav} /><div className="center muted">{err ?? '불러오는 중…'}</div></>;

  const { daily, totals } = v;
  const isFuture = daily.localDate > today;
  const label = v.goal ? MILEAGE_LABEL[v.goal.goalType] : '적립 마일리지';

  return (
    <>
      <PageHead back={`${base}/daily`} title={<span className="num">{v.title}</span>} right={dayNav} />
      <section className="card">
        <ul className="props">
          <li>
            <span className="label">목표</span>
            <span className="value num">
              {tenthsToKg(v.targetTenths)}<span className="unit">kg</span>
              {v.inStats && v.goal && <span className="sub">· {fmtKcal(v.goal.kcalBudget)}kcal</span>}
            </span>
          </li>
          <li>
            <span className="label">실측 체중</span>
            <span className="value">
              {readOnly ? <span className="num">{fmtKg(daily.measuredKg)}</span> : (
                <InlineNumber ariaLabel="실측 체중" decimal allowEmpty value={daily.measuredKg}
                  validate={(n) => (n > 0 && n < 400 ? null : '양수로 입력')}
                  onSave={(n) => patch('daily_logs', daily, { measuredKg: n == null ? null : Math.round(n * 10) / 10 })} />
              )}
              <span className="unit">kg</span>
            </span>
          </li>
          <li>
            <span className="label">섭취</span>
            <span className="value num">
              {totals.kcal == null ? <span className="muted" style={{ fontWeight: 400 }}>음식 기록 없음</span> : <>{fmtKcal(totals.kcal)}<span className="unit">kcal</span></>}
              {totals.protein != null && <span className="sub">· 단백질 {fmtProtein(totals.protein)}g</span>}
              {totals.source === 'legacy' && <span className="badge gray">이관</span>}
            </span>
          </li>
          <li>
            <span className="label">{label}</span>
            <span className="value">
              {v.mileage != null && <span className="unit">당일 <Signed n={v.mileage} /> ·</span>}
              <Signed n={v.accrued} />
              {v.accrued != null && isFuture && <span className="unit">(오늘까지)</span>}
            </span>
          </li>
          <li>
            <span className="label">운동 부위</span>
            {readOnly ? <span className="value"><MuscleChips codes={v.muscles} /></span> : (
              <button className="value" data-tactile="flat" style={{ background: 'none', border: 0, minHeight: 44, cursor: 'pointer', padding: 0 }} onClick={() => setPicker(true)} aria-label="운동 부위 선택">
                <MuscleChips codes={v.muscles} />
                <span className="text-link" style={{ minHeight: 0 }}>선택</span>
              </button>
            )}
          </li>
          <li>
            <span className="label">유산소</span>
            <span className="value">
              {readOnly ? <span className="num">{daily.cardioKcal ? fmtKcal(daily.cardioKcal) : '—'}</span> : (
                <InlineNumber ariaLabel="유산소 kcal" value={daily.cardioKcal}
                  validate={(n) => (n >= 0 && Number.isInteger(n) ? null : '0 이상의 정수')}
                  onSave={(n) => patch('daily_logs', daily, { cardioKcal: n ?? 0 })} />
              )}
              <span className="unit">kcal</span>
            </span>
          </li>
        </ul>
      </section>

      <FoodSection daily={daily} foods={totals.foods} isFuture={isFuture} legacy={totals.source === 'legacy'} />
      <AminoDayBar date={daily.localDate} />
      <Suspense fallback={null}><DailySatisfaction date={daily.localDate} /></Suspense>
      <DayNotes daily={daily} />
      <BodyMeasures daily={daily} />
      <Comments date={daily.localDate} />

      {picker && <MusclePicker daily={daily} selected={v.muscles} onClose={() => setPicker(false)} />}
    </>
  );
}
