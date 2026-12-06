import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Comments } from '../components/Comments';
import { BodyMeasures, DayNotes } from '../components/DayNotes';
import { FoodSection } from '../components/FoodSection';
import { MusclePicker } from '../components/MusclePicker';
import { InlineNumber, MuscleChips, PageHead, Signed } from '../components/ui';
import { useDailyView } from '../data/selectors';
import { errMsg, useStore } from '../data/store';
import { fmtKcal, fmtKg, fmtProtein, MILEAGE_LABEL, tenthsToKg } from '../domain/calc';
import { addDays, isDateKey } from '../domain/dates';

export function DailyDetail() {
  const { date } = useParams();
  const { today, ensureDay, patch, readOnly, base } = useStore();
  const nav = useNavigate();
  const valid = isDateKey(date);
  const v = useDailyView(valid ? date : '');
  const [picker, setPicker] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    if (valid && !v) ensureDay(date).catch((e) => setErr(errMsg(e)));
  }, [valid, v, date, ensureDay]);

  if (!valid) return <Navigate to={`${base}/daily`} replace />;
  const go = (d: string) => nav(`${base}/daily/${d}`, { replace: true });
  const dayNav = (
    <span style={{ display: 'flex', gap: 4 }}>
      <button className="btn small ghost" aria-label="전날" onClick={() => go(addDays(date, -1))}>‹</button>
      <button className="btn small ghost" aria-label="다음날" onClick={() => go(addDays(date, 1))}>›</button>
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
          <li><span className="label">목표 체중</span><span className="value num">{tenthsToKg(v.targetTenths)}<span className="unit">kg</span></span></li>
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
          <li><span className="label">목표 칼로리</span><span className="value num">{v.inStats && v.goal ? <>{fmtKcal(v.goal.kcalBudget)}<span className="unit">kcal</span></> : '—'}</span></li>
          <li>
            <span className="label">총칼로리</span>
            <span className="value num">
              {totals.kcal == null ? <span className="muted" style={{ fontWeight: 400 }}>음식 기록 없음</span> : <>{fmtKcal(totals.kcal)}<span className="unit">kcal</span></>}
              {totals.source === 'legacy' && <span className="badge gray">이관</span>}
            </span>
          </li>
          <li><span className="label">총단백질</span><span className="value num">{totals.protein == null ? '—' : <>{fmtProtein(totals.protein)}<span className="unit">g</span></>}</span></li>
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
              <button className="value" style={{ background: 'none', border: 0, minHeight: 44, cursor: 'pointer', padding: 0 }} onClick={() => setPicker(true)} aria-label="운동 부위 선택">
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
      <DayNotes daily={daily} />
      <BodyMeasures daily={daily} />
      <Comments date={daily.localDate} />

      {picker && <MusclePicker daily={daily} selected={v.muscles} onClose={() => setPicker(false)} />}
    </>
  );
}
