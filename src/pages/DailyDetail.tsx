import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { FoodSection } from '../components/FoodSection';
import { MusclePicker } from '../components/MusclePicker';
import { InlineNumber, MuscleChips, PageHead, Signed } from '../components/ui';
import { useDailyView } from '../data/selectors';
import { useStore } from '../data/store';
import { fmtKcal, fmtProtein, tenthsToKg } from '../domain/calc';
import { isDateKey } from '../domain/dates';

export function DailyDetail() {
  const { date } = useParams();
  const { today, ensureDay, patch } = useStore();
  const valid = isDateKey(date);
  const v = useDailyView(valid ? date : '');
  const [picker, setPicker] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (valid && !v) ensureDay(date).catch((e) => setErr(String(e?.message ?? e)));
  }, [valid, v, date, ensureDay]);

  if (!valid) return <Navigate to="/daily" replace />;
  if (!v) return <div className="center muted">{err ?? '불러오는 중…'}</div>;

  const { daily, totals } = v;
  const isFuture = daily.localDate > today;

  return (
    <>
      <PageHead back title={<span className="num">{daily.title}</span>} />
      <section className="card">
        <ul className="props">
          <li><span className="label">목표 체중</span><span className="value num">{tenthsToKg(daily.targetTenths)}<span className="unit">kg</span></span></li>
          <li>
            <span className="label">실측 체중</span>
            <span className="value">
              <InlineNumber ariaLabel="실측 체중" decimal allowEmpty value={daily.measuredKg}
                validate={(n) => (n > 0 && n < 400 ? null : '양수로 입력')}
                onSave={(n) => patch('daily_logs', daily, { measuredKg: n == null ? null : Math.round(n * 10) / 10 })} />
              <span className="unit">kg</span>
            </span>
          </li>
          <li><span className="label">목표칼로리</span><span className="value num">{v.inStats && v.goal ? <>{fmtKcal(v.goal.kcalBudget)}<span className="unit">kcal</span></> : '—'}</span></li>
          <li>
            <span className="label">총칼로리</span>
            <span className="value num">
              {totals.kcal == null ? <span className="muted" style={{ fontWeight: 400 }}>음식 기록 없음</span> : <>{fmtKcal(totals.kcal)}<span className="unit">kcal</span></>}
              {totals.source === 'legacy' && <span className="badge gray">이관</span>}
            </span>
          </li>
          <li><span className="label">총단백질</span><span className="value num">{totals.protein == null ? '—' : <>{fmtProtein(totals.protein)}<span className="unit">g</span></>}</span></li>
          <li>
            <span className="label">적립 마일리지</span>
            <span className="value">
              <Signed n={v.accrued} />
              {v.accrued != null && isFuture && <span className="unit">(오늘까지)</span>}
            </span>
          </li>
          <li>
            <span className="label">운동 부위</span>
            <button className="value" style={{ background: 'none', border: 0, minHeight: 44, cursor: 'pointer', padding: 0 }} onClick={() => setPicker(true)} aria-label="운동 부위 선택">
              <MuscleChips codes={v.muscles} />
              <span className="muted">›</span>
            </button>
          </li>
          <li>
            <span className="label">유산소</span>
            <span className="value">
              <InlineNumber ariaLabel="유산소 kcal" value={daily.cardioKcal}
                validate={(n) => (n >= 0 && Number.isInteger(n) ? null : '0 이상의 정수')}
                onSave={(n) => patch('daily_logs', daily, { cardioKcal: n ?? 0 })} />
              <span className="unit">kcal</span>
            </span>
          </li>
        </ul>
      </section>

      <FoodSection daily={daily} foods={totals.foods} isFuture={isFuture} legacy={totals.source === 'legacy'} />

      {picker && <MusclePicker daily={daily} selected={v.muscles} onClose={() => setPicker(false)} />}
    </>
  );
}
