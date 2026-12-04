import { useRef, useState } from 'react';
import { useStore } from '../data/store';
import { fmtKcal, fmtProtein } from '../domain/calc';
import type { DailyLog, Food } from '../domain/types';

interface Draft {
  requestId: string; // 재시도 시 같은 UUID → 서버에 1건만
  name: string;
  kcal: string;
  protein: string;
}
const newDraft = (): Draft => ({ requestId: crypto.randomUUID(), name: '', kcal: '', protein: '' });

function parseNum(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

function FoodForm({ initial, onSubmit, onCancel, submitLabel }: {
  initial: Draft;
  onSubmit: (d: Draft, v: { name: string; kcal: number; protein: number }) => Promise<void>;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const [d, setD] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const kcal = parseNum(d.kcal);
    const protein = parseNum(d.protein);
    if (!d.name.trim()) errs.name = '음식 이름을 입력하세요';
    if (kcal == null) errs.kcal = '칼로리를 입력하세요';
    else if (Number.isNaN(kcal)) errs.kcal = '0 이상의 숫자';
    if (protein == null) errs.protein = '단백질을 입력하세요';
    else if (Number.isNaN(protein)) errs.protein = '0 이상의 숫자';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      await onSubmit(d, { name: d.name.trim(), kcal: kcal!, protein: protein! });
      setD(newDraft());
      nameRef.current?.focus();
    } catch {
      /* 실패 시 입력값 유지 — 같은 requestId로 재시도 */
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="food-form" onSubmit={submit} noValidate>
      <label className="field">
        <span>음식 이름</span>
        <input ref={nameRef} className={errors.name ? 'invalid' : ''} value={d.name} enterKeyHint="next" autoComplete="off"
          onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="예: 닭가슴살 샐러드" />
        {errors.name && <span className="err">{errors.name}</span>}
      </label>
      <div className="row2">
        <label className="field">
          <span>칼로리</span>
          <span className="input-unit">
            <input className={`num ${errors.kcal ? 'invalid' : ''}`} inputMode="decimal" value={d.kcal}
              onChange={(e) => setD({ ...d, kcal: e.target.value })} placeholder="0" />
            <em>kcal</em>
          </span>
          {errors.kcal && <span className="err">{errors.kcal}</span>}
        </label>
        <label className="field">
          <span>단백질</span>
          <span className="input-unit">
            <input className={`num ${errors.protein ? 'invalid' : ''}`} inputMode="decimal" value={d.protein}
              onChange={(e) => setD({ ...d, protein: e.target.value })} placeholder="0" />
            <em>g</em>
          </span>
          {errors.protein && <span className="err">{errors.protein}</span>}
        </label>
      </div>
      <div className="form-actions">
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>취소</button>}
        <button className="btn primary" disabled={saving}>{saving ? '저장 중…' : submitLabel}</button>
      </div>
    </form>
  );
}

export function FoodSection({ daily, foods, isFuture, legacy }: { daily: DailyLog; foods: Food[]; isFuture: boolean; legacy: boolean }) {
  const { saveFood, deleteFood } = useStore();
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <section className="card">
      <div className="card-title">
        <span>음식 기록</span>
        <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>{foods.length}건{isFuture && foods.length ? ' · 계획값' : ''}</span>
      </div>
      {legacy && (
        <p className="banner">이관된 수기 합계가 있습니다. 음식을 추가하면 이 날짜의 합계는 음식 상세 기준으로 대체됩니다.</p>
      )}
      {foods.length === 0 ? (
        <p className="muted" style={{ margin: '0 0 12px' }}>음식 기록 없음</p>
      ) : (
        <ul className="food-list">
          {foods.map((f) =>
            editing === f.id ? (
              <li key={f.id} style={{ padding: '8px 0' }}>
                <FoodForm
                  submitLabel="수정 저장"
                  initial={{ requestId: f.id, name: f.name, kcal: String(f.kcal), protein: String(f.proteinG) }}
                  onCancel={() => setEditing(null)}
                  onSubmit={async (_d, v) => {
                    await saveFood({ ...f, name: v.name, kcal: v.kcal, proteinG: v.protein }, false);
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <li key={f.id} className="food-item">
                <button className="name" style={{ background: 'none', border: 0, textAlign: 'left', padding: 0, minHeight: 44, cursor: 'pointer' }}
                  onClick={() => setEditing(f.id)}>
                  {f.name}
                </button>
                <span className="nums num">{fmtKcal(f.kcal)} kcal · {fmtProtein(f.proteinG)} g</span>
                <button className="icon-btn" aria-label={`${f.name} 삭제`} onClick={() => deleteFood(f).catch(() => {})}>✕</button>
              </li>
            ),
          )}
        </ul>
      )}
      <FoodForm
        key={daily.id}
        submitLabel="+ 음식 추가"
        initial={newDraft()}
        onSubmit={async (d, v) => {
          const now = new Date().toISOString();
          await saveFood(
            { id: d.requestId, dailyId: daily.id, name: v.name, kcal: v.kcal, proteinG: v.protein, createdAt: now, updatedAt: now, version: 1 },
            true,
          );
        }}
      />
    </section>
  );
}
