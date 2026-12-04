import { useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { StatsView } from '../components/StatsView';
import { PageHead, Signed } from '../components/ui';
import { exportLocal, importLocal } from '../data/localRepo';
import { repo, useStore } from '../data/store';
import { supabase } from '../data/supabaseRepo';
import { dayMileage, dayTotals, fmtKcal, goalStats, indexFoods } from '../domain/calc';
import { dRemaining, isDateKey, shortDate } from '../domain/dates';
import type { Goal } from '../domain/types';

export function GoalPage() {
  const { id } = useParams();
  const { snap, today, patch } = useStore();
  const goal = snap.goals.find((g) => g.id === id);
  const [memo, setMemo] = useState(goal?.memo ?? '');
  const [editing, setEditing] = useState(false);
  const stats = useMemo(() => (goal ? goalStats(snap, goal, today) : null), [snap, goal, today]);

  const ledger = useMemo(() => {
    if (!goal || !stats) return [];
    const foodsBy = indexFoods(snap.foods);
    let acc = 0;
    return stats.days.map((d) => {
      const m = dayMileage(goal, d, dayTotals(d, foodsBy.get(d.id)));
      if (m != null) acc += m;
      return { d, m, acc };
    }).reverse();
  }, [snap, goal, stats]);

  if (!goal || !stats) return <Navigate to="/" replace />;

  return (
    <>
      <PageHead back title="목표" right={<button className="btn small" onClick={() => setEditing(!editing)}>{editing ? '닫기' : '설정 편집'}</button>} />
      <section className="card">
        <div className="goal-hero">
          <div style={{ fontWeight: 700, fontSize: 19 }}>{goal.name}</div>
          <div className="dday num">{dRemaining(goal.endDate, today)}</div>
        </div>
        <ul className="props" style={{ marginTop: 8 }}>
          <li><span className="label">집계 기간</span><span className="value num">{shortDate(goal.statsStart)} ~ {shortDate(goal.endDate)}</span></li>
          <li><span className="label">목표칼로리</span><span className="value num">{fmtKcal(goal.kcalBudget)}<span className="unit">kcal/일</span></span></li>
          <li><span className="label">체중 경로</span><span className="value num">{shortDate(goal.weightBaseDate)} {(goal.baseWeightTenths / 10).toFixed(1)}kg, 하루 {(goal.dailyDeltaTenths / 10).toFixed(1)}kg</span></li>
          <li><span className="label">적립 마일리지 (오늘까지)</span><span className="value"><Signed n={ledger[0]?.acc ?? 0} /></span></li>
        </ul>
      </section>

      {editing && <GoalEditor goal={goal} onDone={() => setEditing(false)} />}

      <div className="section-title">메모</div>
      <section className="card">
        <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="자유 메모" style={{ minHeight: 140 }} />
        <div className="form-actions" style={{ marginTop: 8 }}>
          <button className="btn primary" disabled={memo === goal.memo} onClick={() => patch('goals', goal, { memo }).catch(() => {})}>메모 저장</button>
        </div>
      </section>

      <div className="section-title">기간 통계 <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{shortDate(goal.statsStart)} ~ {shortDate(stats.to < goal.statsStart ? goal.statsStart : stats.to)}</span></div>
      <section className="card"><StatsView stats={stats} /></section>

      <div className="section-title">날짜별 적립 내역</div>
      <div className="table-wrap">
        <table style={{ minWidth: 320 }}>
          <thead><tr><th>날짜</th><th>당일</th><th>적립</th></tr></thead>
          <tbody>
            {ledger.map(({ d, m, acc }) => (
              <tr key={d.id}>
                <td><Link to={`/daily/${d.localDate}`} className="num">{shortDate(d.localDate)}</Link></td>
                <td>{m == null ? <span className="muted">기록 없음</span> : <Signed n={m} />}</td>
                <td><Signed n={acc} /></td>
              </tr>
            ))}
            {!ledger.length && <tr><td colSpan={3} className="muted">아직 집계된 날짜가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      <DataSection />
    </>
  );
}

function GoalEditor({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const { patch } = useStore();
  const [f, setF] = useState({
    name: goal.name,
    statsStart: goal.statsStart,
    endDate: goal.endDate,
    kcalBudget: String(goal.kcalBudget),
    targetKg: String(goal.targetKg),
  });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const kcal = Number(f.kcalBudget), kg = Number(f.targetKg);
    if (!f.name.trim()) return setErr('목표 이름을 입력하세요');
    if (!isDateKey(f.statsStart) || !isDateKey(f.endDate) || f.statsStart > f.endDate) return setErr('시작일은 종료일 이전이어야 합니다');
    if (!Number.isFinite(kcal) || kcal < 0 || !Number.isFinite(kg) || kg <= 0) return setErr('숫자를 확인하세요');
    setErr(null);
    await patch('goals', goal, {
      name: f.name.trim(),
      statsStart: f.statsStart,
      endDate: f.endDate,
      linkStart: goal.linkStart < f.statsStart ? goal.linkStart : f.statsStart,
      kcalBudget: Math.round(kcal),
      targetKg: kg,
    }).then(onDone, () => {});
  }
  return (
    <section className="card" style={{ display: 'grid', gap: 10 }}>
      <label className="field"><span>목표 이름</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <div className="food-form row2" style={{ padding: 0, background: 'none' }}>
        <label className="field"><span>집계 시작일</span><input type="date" value={f.statsStart} onChange={(e) => setF({ ...f, statsStart: e.target.value })} /></label>
        <label className="field"><span>마감일</span><input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
        <label className="field"><span>목표칼로리 (kcal)</span><input inputMode="numeric" value={f.kcalBudget} onChange={(e) => setF({ ...f, kcalBudget: e.target.value })} /></label>
        <label className="field"><span>목표 체중 (kg)</span><input inputMode="decimal" value={f.targetKg} onChange={(e) => setF({ ...f, targetKg: e.target.value })} /></label>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>이미 만들어진 날짜의 제목과 목표 체중은 보존됩니다.</p>
      {err && <span className="err">{err}</span>}
      <div className="form-actions"><button className="btn primary" onClick={save}>설정 저장</button></div>
    </section>
  );
}

function DataSection() {
  const { reload } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);

  if (repo.mode === 'supabase') {
    return (
      <>
        <div className="section-title">계정</div>
        <section className="card">
          <button className="btn block" onClick={() => supabase?.auth.signOut()}>로그아웃</button>
        </section>
      </>
    );
  }
  function download() {
    const blob = new Blob([exportLocal()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bodybuilding-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  return (
    <>
      <div className="section-title">데이터</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
          지금은 이 브라우저에만 저장됩니다. 여러 기기 동기화는 Supabase를 설정하세요 (README 참고).
        </p>
        <button className="btn" onClick={download}>백업 파일 내보내기</button>
        <button className="btn" onClick={() => fileRef.current?.click()}>백업 파일 가져오기</button>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (!confirm('현재 기기의 기록을 백업 파일 내용으로 교체할까요?')) return;
          try {
            importLocal(await file.text());
            await reload();
            setMsg('가져오기 완료');
          } catch (err) {
            setMsg(err instanceof Error ? err.message : String(err));
          }
        }} />
        {msg && <span className="muted">{msg}</span>}
      </section>
    </>
  );
}
