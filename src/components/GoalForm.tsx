import { useState } from 'react';
import { rpcErrorKo } from '../data/authErrors';
import { useStore } from '../data/store';
import { GOAL_TYPE_LABEL, overlappingGoal } from '../domain/calc';
import { addDays, diffDays, isDateKey, shortDate } from '../domain/dates';
import type { Goal, GoalType, PathMode } from '../domain/types';
import { NumInput } from './NumPad';

interface FormState {
  name: string;
  goalType: GoalType;
  start: string;
  statsStart: string;
  endDate: string;
  baseKg: string;
  /** 현재 체중을 잰 날 = 목표 경로 기준일 (비우면 시작일) */
  baseDate: string;
  targetKg: string;
  kcal: string;
  pathMode: PathMode;
  delta: string;
  advanced: boolean;
}

const fromGoal = (g: Goal): FormState => ({
  name: g.name,
  goalType: g.goalType,
  start: g.linkStart,
  statsStart: g.statsStart,
  endDate: g.endDate,
  baseKg: (g.baseWeightTenths / 10).toFixed(1),
  baseDate: g.weightBaseDate === g.linkStart ? '' : g.weightBaseDate,
  targetKg: String(g.targetKg),
  kcal: String(g.kcalBudget),
  pathMode: g.pathMode,
  delta: (g.dailyDeltaTenths / 10).toFixed(1),
  advanced: g.statsStart !== g.linkStart || g.weightBaseDate !== g.linkStart || g.pathMode === 'daily_delta',
});

const num = (s: string) => {
  const t = s.trim().replace(',', '.');
  return t === '' ? NaN : Number(t);
};

const KCAL_HINT: Record<GoalType, string> = {
  cut: '하루 섭취 상한. 덜 먹은 만큼(+유산소) 마일리지가 쌓입니다.',
  bulk: '하루 최소 섭취량. 더 먹은 만큼 마일리지가 쌓입니다.',
  maintain: '하루 유지 칼로리. 벗어난 만큼 이탈 누적이 늘어납니다.',
};

/** 새 목표 만들기 · 목표 수정 공용 */
export function GoalForm({ goal, onSaved, onCancel, submitLabel }: {
  goal?: Goal; onSaved: (g: Goal) => void; onCancel?: () => void; submitLabel?: string;
}) {
  const { snap, today, saveGoal } = useStore();
  const last = [...snap.dailies].filter((d) => d.measuredKg != null).sort((a, b) => (a.localDate < b.localDate ? 1 : -1))[0];
  const [f, setF] = useState<FormState>(() =>
    goal
      ? fromGoal(goal)
      : {
          name: '', goalType: 'cut', start: today, statsStart: today, endDate: addDays(today, 56),
          baseKg: last?.measuredKg != null ? last.measuredKg.toFixed(1) : '', baseDate: '', targetKg: '', kcal: '',
          pathMode: 'reach_target', delta: '-0.1', advanced: false,
        },
  );
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((x) => ({ ...x, [k]: v }));

  const baseDate = f.advanced && f.baseDate ? f.baseDate : f.start;
  const days = isDateKey(baseDate) && isDateKey(f.endDate) ? diffDays(f.endDate, baseDate) : 0;
  const base = num(f.baseKg), target = num(f.targetKg);
  const perWeek = days > 0 && Number.isFinite(base) && Number.isFinite(target) ? ((target - base) / days) * 7 : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const kcal = num(f.kcal), delta = num(f.delta);
    const statsStart = f.advanced ? f.statsStart : f.start;
    if (!isDateKey(f.start) || !isDateKey(f.endDate) || f.start > f.endDate) return setErr('시작일은 마감일보다 앞이어야 합니다.');
    if (!isDateKey(statsStart) || statsStart < f.start || statsStart > f.endDate) return setErr('집계 시작일은 시작일과 마감일 사이여야 합니다.');
    if (!isDateKey(baseDate) || baseDate > f.endDate) return setErr('체중 기준일은 마감일 이전이어야 합니다.');
    if (!(base > 0 && base < 400)) return setErr('현재 체중을 확인하세요.');
    if (!(target > 0 && target < 400)) return setErr('목표 체중을 확인하세요.');
    if (!(kcal >= 0 && kcal <= 20000)) return setErr('목표 칼로리를 확인하세요.');
    if (f.pathMode === 'daily_delta' && !(Math.abs(delta) <= 2)) return setErr('하루 변화량은 −2 ~ 2kg 사이로 입력하세요.');
    const clash = overlappingGoal(snap.goals, f.start, f.endDate, goal?.id);
    if (clash) return setErr(`‘${clash.name}’(${shortDate(clash.linkStart)}~${shortDate(clash.endDate)})와 기간이 겹칩니다. 날짜를 조정하세요.`);
    const baseT = Math.round(base * 10);
    const next: Goal = {
      id: goal?.id ?? crypto.randomUUID(),
      name: f.name.trim() || `${shortDate(f.endDate)}까지 ${target}kg`,
      linkStart: f.start,
      statsStart,
      endDate: f.endDate,
      targetKg: Math.round(target * 10) / 10,
      kcalBudget: Math.round(kcal),
      weightBaseDate: baseDate,
      baseWeightTenths: baseT,
      dailyDeltaTenths: f.pathMode === 'daily_delta' ? Math.round(delta * 10) : days > 0 ? Math.round((Math.round(target * 10) - baseT) / days) : 0,
      goalType: f.goalType,
      pathMode: f.pathMode,
      memo: goal?.memo ?? '',
      version: goal?.version ?? 1,
    };
    setErr(null);
    setSaving(true);
    try {
      await saveGoal(next, !goal);
      onSaved(next);
    } catch (e2) {
      setErr(rpcErrorKo(e2));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card goal-form" onSubmit={submit} noValidate>
      <div className="field"><span>목표 종류</span>
        <div className="seg wide">
          {(['cut', 'maintain', 'bulk'] as GoalType[]).map((t) => (
            <button type="button" key={t} className={f.goalType === t ? 'on' : ''} onClick={() => set('goalType', t)}><span className="t-cap">{GOAL_TYPE_LABEL[t]}</span></button>
          ))}
        </div>
      </div>
      <div className="row2">
        <label className="field"><span>{goal ? '기준 체중' : '현재 체중'}</span>
          <span className="input-unit"><NumInput className="num" decimal value={f.baseKg} onChange={(e) => set('baseKg', e.target.value)} placeholder="0.0" /><em>kg</em></span>
        </label>
        <label className="field"><span>목표 체중</span>
          <span className="input-unit"><NumInput className="num" decimal value={f.targetKg} onChange={(e) => set('targetKg', e.target.value)} placeholder="0.0" /><em>kg</em></span>
        </label>
        <label className="field"><span>시작일</span><input type="date" value={f.start} onChange={(e) => set('start', e.target.value)} /></label>
        <label className="field"><span>마감일</span><input type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} /></label>
      </div>
      {perWeek != null && (
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
          {days}일 동안 주당 <b className="num" style={{ color: Math.abs(perWeek) > 1 ? 'var(--yellow)' : 'var(--text)' }}>{perWeek > 0 ? '+' : ''}{perWeek.toFixed(2)}kg</b>
          {Math.abs(perWeek) > 1 && ' · 주 1kg 넘는 변화는 무리일 수 있어요'}
        </p>
      )}
      <label className="field"><span>목표 칼로리 (하루)</span>
        <span className="input-unit"><NumInput className="num" value={f.kcal} onChange={(e) => set('kcal', e.target.value)} placeholder="2000" /><em>kcal</em></span>
        <span className="hint">{KCAL_HINT[f.goalType]}</span>
      </label>
      <label className="field"><span>목표 이름 (선택)</span>
        <input value={f.name} maxLength={60} onChange={(e) => set('name', e.target.value)} placeholder={`예: ${shortDate(f.endDate) || '마감일'}까지 ${f.targetKg || '00'}kg`} />
      </label>

      <button type="button" className="btn ghost small" style={{ justifySelf: 'start' }} onClick={() => set('advanced', !f.advanced)}>
        <span className="t-cap">{f.advanced ? '▾' : '▸'} 고급 설정</span>
      </button>
      {f.advanced && (
        <div style={{ display: 'grid', gap: 10 }}>
          <label className="field"><span>집계 시작일 (마일리지·통계를 세기 시작하는 날)</span>
            <input type="date" value={f.statsStart} onChange={(e) => set('statsStart', e.target.value)} />
          </label>
          <label className="field"><span>체중 기준일 (현재 체중을 잰 날 · 목표 경로가 여기서 출발)</span>
            <input type="date" value={f.baseDate || f.start} onChange={(e) => set('baseDate', e.target.value === f.start ? '' : e.target.value)} />
          </label>
          <div className="field"><span>목표 체중 경로</span>
            <div className="seg wide">
              <button type="button" className={f.pathMode === 'reach_target' ? 'on' : ''} onClick={() => set('pathMode', 'reach_target')}><span className="t-cap">마감일에 목표 도달</span></button>
              <button type="button" className={f.pathMode === 'daily_delta' ? 'on' : ''} onClick={() => set('pathMode', 'daily_delta')}><span className="t-cap">하루 고정 변화량</span></button>
            </div>
          </div>
          {f.pathMode === 'daily_delta' && (
            <label className="field"><span>하루 변화량 (감량은 음수)</span>
              <span className="input-unit"><NumInput className="num" decimal signed value={f.delta} onChange={(e) => set('delta', e.target.value)} /><em>kg/일</em></span>
            </label>
          )}
        </div>
      )}
      {err && <span className="err">{err}</span>}
      <div className="form-actions">
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}><span className="t-cap">취소</span></button>}
        <button className="btn primary" disabled={saving}><span className="t-cap">{saving ? '저장 중…' : submitLabel ?? (goal ? '목표 저장' : '목표 만들기')}</span></button>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: 0 }}>
        이 앱은 의료기기가 아닙니다. 건강에 문제가 있으면 의사와 상의하세요.
      </p>
    </form>
  );
}
