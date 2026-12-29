import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../data/store';
import { fmtKcal, fmtProtein, foodLibrary, normalizeFoodName, previousFoodDay, quickFoods, searchFoods, type FoodSuggestion } from '../domain/calc';
import { shortDate, todayIn } from '../domain/dates';
import type { DailyLog, Food } from '../domain/types';
import { NumInput, touchPad } from './NumPad';

interface Draft {
  requestId: string; // 재시도 시 같은 UUID → 서버에 1건만
  name: string;
  kcal: string;
  protein: string;
  time: string | null;
}
const newDraft = (time: string | null): Draft => ({ requestId: crypto.randomUUID(), name: '', kcal: '', protein: '', time });

function clockTime(date: Date) {
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** 자정을 넘겼을 때 앞날 일지에 다음 날 시각(예: 00:05)이 들어가지 않도록 23:59로 제한한다. */
export function defaultFoodTime(dailyDate: string, timeZone: string, now: Date = new Date()): string {
  return todayIn(timeZone, now) > dailyDate ? '23:59' : clockTime(now);
}

function displayTime(time: string) {
  const [hour, minute] = time.split(':');
  return `${Number(hour) < 12 ? '오전' : '오후'} ${Number(hour) % 12 || 12}:${minute}`;
}

function parseNum(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

function FoodForm({ initial, autoTime, resolveDefaultTime, onRefreshTime, onSubmit, onCancel, submitLabel, library }: {
  initial: Draft;
  autoTime?: string;
  resolveDefaultTime?: () => string;
  onRefreshTime?: () => void;
  onSubmit: (d: Draft & { time: string }, v: { name: string; kcal: number; protein: number }) => Promise<void>;
  onCancel?: () => void;
  submitLabel: string;
  library?: FoodSuggestion[];
}) {
  const [d, setD] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [showSug, setShowSug] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const kcalRef = useRef<HTMLInputElement>(null);
  const suggestions = library && showSug ? searchFoods(library, d.name) : [];
  const exact = suggestions.length === 1 && normalizeFoodName(suggestions[0].name) === normalizeFoodName(d.name) &&
    String(suggestions[0].kcal) === d.kcal && String(suggestions[0].proteinG) === d.protein;
  const shownTime = d.time ?? autoTime ?? '';

  function pick(s: FoodSuggestion) {
    setD({ ...d, name: s.name, kcal: String(s.kcal), protein: String(s.proteinG) });
    setShowSug(false);
    setErrors({});
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const kcal = parseNum(d.kcal);
    const protein = parseNum(d.protein);
    const chosenTime = d.time ?? resolveDefaultTime?.() ?? '';
    if (!d.name.trim()) errs.name = '음식 이름을 입력하세요';
    if (kcal == null) errs.kcal = '칼로리를 입력하세요';
    else if (Number.isNaN(kcal)) errs.kcal = '0 이상의 숫자';
    if (protein == null) errs.protein = '단백질을 입력하세요';
    else if (Number.isNaN(protein)) errs.protein = '0 이상의 숫자';
    if (!chosenTime) {
      errs.time = '먹은 시각을 입력하세요';
      setShowTime(true);
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      await onSubmit({ ...d, time: chosenTime }, { name: d.name.trim(), kcal: kcal!, protein: protein! });
      setD(newDraft(initial.time));
      setShowTime(false);
      setShowSug(false);
      onRefreshTime?.();
      if (!touchPad) nameRef.current?.focus();
    } catch {
      /* 실패 시 입력값 유지 — 같은 requestId로 재시도 */
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="food-form" onSubmit={submit} noValidate>
      <label className="field" style={{ position: 'relative' }}>
        <span>음식 이름</span>
        <input ref={nameRef} className={errors.name ? 'invalid' : ''} value={d.name} enterKeyHint="next" autoComplete="off"
          role="combobox" aria-expanded={suggestions.length > 0} aria-autocomplete="list"
          onChange={(e) => { setD({ ...d, name: e.target.value }); setShowSug(true); }}
          onBlur={() => setTimeout(() => setShowSug(false), 150)}
          onKeyDown={(e) => { if (e.key === 'Enter' && suggestions.length && !exact) { e.preventDefault(); pick(suggestions[0]); kcalRef.current?.focus(); } }}
          placeholder="예: 닭가슴살 샐러드" />
        {suggestions.length > 0 && !exact && (
          <ul className="suggest" role="listbox">
            {suggestions.map((s) => (
              <li key={s.name} role="option" aria-selected={false}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)}>
                  <span>{s.favoriteId && <span className="star on">★</span>}{s.name}</span>
                  <span className="muted num">{fmtKcal(s.kcal)} kcal · {fmtProtein(s.proteinG)} g</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {errors.name && <span className="err">{errors.name}</span>}
      </label>
      <div className="meal-time">
        <button type="button" className="meal-time-toggle" aria-expanded={showTime} onClick={() => { onRefreshTime?.(); setShowTime(!showTime); }}>
          {shownTime ? displayTime(shownTime) : '먹은 시각'} · 시간 바꾸기
        </button>
        {showTime && (
          <div className="meal-time-fields">
            <label className="field"><span>먹은 시각</span>
              <input type="time" value={shownTime} required onChange={(e) => setD({ ...d, time: e.target.value })} />
            </label>
            <button type="button" className="btn ghost" onClick={() => setD({ ...d, time: clockTime(new Date()) })}><span className="t-cap">지금 시각</span></button>
          </div>
        )}
        {errors.time && !shownTime && <span className="err">{errors.time}</span>}
      </div>
      <div className={onCancel ? 'row2' : 'row3'}>
        <label className="field">
          <span>칼로리</span>
          <span className="input-unit">
            <NumInput ref={kcalRef} className={`num ${errors.kcal ? 'invalid' : ''}`} decimal value={d.kcal}
              onChange={(e) => setD({ ...d, kcal: e.target.value })} placeholder="0" />
            <em>kcal</em>
          </span>
          {errors.kcal && <span className="err">{errors.kcal}</span>}
        </label>
        <label className="field">
          <span>단백질</span>
          <span className="input-unit">
            <NumInput className={`num ${errors.protein ? 'invalid' : ''}`} decimal value={d.protein}
              onChange={(e) => setD({ ...d, protein: e.target.value })} placeholder="0" />
            <em>g</em>
          </span>
          {errors.protein && <span className="err">{errors.protein}</span>}
        </label>
        {!onCancel && <button className="btn primary" disabled={saving}><span className="t-cap">{saving ? '저장…' : submitLabel}</span></button>}
      </div>
      {onCancel && (
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onCancel}><span className="t-cap">취소</span></button>
          <button className="btn primary" disabled={saving}><span className="t-cap">{saving ? '저장 중…' : submitLabel}</span></button>
        </div>
      )}
    </form>
  );
}

export function FoodSection({ daily, foods, isFuture, legacy }: { daily: DailyLog; foods: Food[]; isFuture: boolean; legacy: boolean }) {
  const { snap, timeZone, saveFood, deleteFood, copyFoods, addFavorite, removeFavorite, readOnly } = useStore();
  const resolveDefaultTime = useCallback(() => defaultFoodTime(daily.localDate, timeZone, new Date()), [daily.localDate, timeZone]);
  const [autoTime, setAutoTime] = useState(resolveDefaultTime);
  const refreshAutoTime = useCallback(() => setAutoTime(resolveDefaultTime()), [resolveDefaultTime]);
  useEffect(() => {
    refreshAutoTime();
    const id = window.setInterval(refreshAutoTime, 10_000);
    const onVis = () => { if (document.visibilityState === 'visible') refreshAutoTime(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [refreshAutoTime]);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const library = useMemo(() => (readOnly ? [] : foodLibrary(snap.foods, snap.favorites)), [snap.foods, snap.favorites, readOnly]);
  const quick = useMemo(() => quickFoods(library), [library]);
  const favByName = useMemo(() => new Map(snap.favorites.map((f) => [normalizeFoodName(f.name), f.id])), [snap.favorites]);
  const prev = useMemo(() => (readOnly || foods.length ? null : previousFoodDay(snap, daily.localDate)), [snap, daily.localDate, foods.length, readOnly]);

  const sortedFoods = useMemo(() => [...foods].sort((a, b) =>
    Date.parse(a.eatenAt ?? a.createdAt) - Date.parse(b.eatenAt ?? b.createdAt)), [foods]);
  const eatenAt = (time: string) => new Date(`${daily.localDate}T${time}:00`).toISOString();
  const addFood = (v: { name: string; kcal: number; protein: number }, id: string = crypto.randomUUID(), time = resolveDefaultTime()) => {
    const now = new Date().toISOString();
    return saveFood({ id, dailyId: daily.id, name: v.name, kcal: v.kcal, proteinG: v.protein, eatenAt: eatenAt(time), createdAt: now, updatedAt: now, version: 1 }, true);
  };
  const toggleFav = (f: { name: string; kcal: number; proteinG: number }) => {
    const id = favByName.get(normalizeFoodName(f.name));
    return (id ? removeFavorite(id) : addFavorite(f)).catch(() => {});
  };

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
          {sortedFoods.map((f) =>
            editing === f.id ? (
              <li key={f.id} style={{ padding: '8px 0' }}>
                <FoodForm
                  submitLabel="수정 저장"
                  initial={{ requestId: f.id, name: f.name, kcal: String(f.kcal), protein: String(f.proteinG), time: clockTime(new Date(f.eatenAt ?? f.createdAt)) }}
                  onCancel={() => setEditing(null)}
                  onSubmit={async (d, v) => {
                    const originalTime = clockTime(new Date(f.eatenAt ?? f.createdAt));
                    await saveFood({ ...f, name: v.name, kcal: v.kcal, proteinG: v.protein,
                      eatenAt: d.time === originalTime ? f.eatenAt : eatenAt(d.time) }, false);
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <li key={f.id} className="food-item">
                {!readOnly && (
                  <button className={`star-btn ${favByName.has(normalizeFoodName(f.name)) ? 'on' : ''}`} aria-label={`${f.name} 즐겨찾기`}
                    aria-pressed={favByName.has(normalizeFoodName(f.name))} onClick={() => toggleFav(f)}><span className="t-cap">★</span></button>
                )}
                <div className="name">
                  <time className="food-clock" dateTime={f.eatenAt ?? f.createdAt}>{displayTime(clockTime(new Date(f.eatenAt ?? f.createdAt)))}</time>
                  {readOnly ? f.name : (
                    <button className="name food-name-btn" data-tactile="flat" style={{ background: 'none', border: 0, textAlign: 'left', padding: 0, minHeight: 44, cursor: 'pointer' }}
                      onClick={() => setEditing(f.id)}>
                      {f.name}
                    </button>
                  )}
                </div>
                <span className="nums num">{fmtKcal(f.kcal)} kcal · {fmtProtein(f.proteinG)} g</span>
                {!readOnly && <button className="icon-btn" aria-label={`${f.name} 삭제`} onClick={() => deleteFood(f).catch(() => {})}><span className="t-cap">✕</span></button>}
              </li>
            ),
          )}
        </ul>
      )}
      {!readOnly && (
        <>
          {prev && (
            <button className="btn block" style={{ marginBottom: 10 }} disabled={busy} onClick={async () => {
              setBusy(true);
              await copyFoods(daily, prev.foods).catch(() => {});
              setBusy(false);
            }}>
              <span className="t-cap">{shortDate(prev.daily.localDate)} 식단 그대로 복사 ({prev.foods.length}건 · {fmtKcal(prev.foods.reduce((s, f) => s + f.kcal, 0))} kcal)</span>
            </button>
          )}
          {quick.length > 0 && (
            <div className="quick">
              <div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>한 번에 추가 · 즐겨찾기와 자주 먹은 음식</div>
              <div className="chips" style={{ justifyContent: 'flex-start' }}>
                {quick.map((q) => (
                  <button key={q.name} className="chip-btn" disabled={busy} onClick={async () => {
                    setBusy(true);
                    await addFood({ name: q.name, kcal: q.kcal, protein: q.proteinG }).catch(() => {});
                    setBusy(false);
                  }}>
                    <span className="t-cap">{q.favoriteId && <span className="star on">★</span>}{q.name} <span className="muted num">{fmtKcal(q.kcal)}</span></span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <FoodForm
            key={daily.id}
            submitLabel="추가"
            initial={newDraft(null)}
            autoTime={autoTime}
            resolveDefaultTime={resolveDefaultTime}
            onRefreshTime={refreshAutoTime}
            library={library}
            onSubmit={(d, v) => addFood(v, d.requestId, d.time)}
          />
        </>
      )}
    </section>
  );
}
