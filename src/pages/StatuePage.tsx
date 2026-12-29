import { useEffect, useMemo, useRef, useState } from 'react';
import { PageHead } from '../components/ui';
import { readBodyFigure } from '../data/bodyFigure';
import { errMsg, useStore } from '../data/store';
import { STAT_GROUPS } from '../domain/muscles';
import {
  muscleGrowth,
  startValuesFromGrowth,
  trainedDates,
  type StatuePartCode,
  type StatueStartValues,
} from '../domain/muscleGrowth';
import { FIGURE_CATALOG } from '../statue/figureCatalog';
import { growthStatus, historyDate, historyRange, statueLevels, type StatueLevels } from '../statue/history';
import { saveMiniStatue } from '../statue/miniCache';
import type { mount } from '../statue/mountStatue';
import './StatuePage.css';

const angles: Record<string, number> = { back: Math.PI, triceps: Math.PI, shoulders: Math.PI / 5 };
const WARNING_TEXT = '한 번 정하면 다시 바꿀 수 없습니다. 그다음부터는 운동 기록으로만 변합니다.';
const PRESETS: ReadonlyArray<{ label: string; value: number }> = [
  { label: '마른 편', value: 15 },
  { label: '보통', value: 35 },
  { label: '탄탄한 편', value: 60 },
  { label: '아주 큰 편', value: 85 },
];

function valuesToStatueLevels(values: StatueStartValues): StatueLevels {
  return {
    chest: values.chest,
    back: values.back,
    legs: values.legs,
    shoulder: values.shoulders,
    biceps: values.biceps,
    triceps: values.triceps,
    abs: values.abs,
  };
}

function formatSaveError(err: unknown): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return '인터넷이 끊겨 시작 몸을 정할 수 없습니다. 연결된 뒤 다시 시도해 주세요.';
  }
  const msg = errMsg(err);
  if (/failed to fetch|network|load failed|fetch/i.test(msg)) {
    return '인터넷이 끊겨 시작 몸을 정할 수 없습니다. 연결된 뒤 다시 시도해 주세요.';
  }
  return `시작 몸을 저장하지 못했습니다. (${msg})`;
}

export function StatuePage() {
  const { snap, today, userId, readOnly, statueStartAvailable, saveStatueStart } = useStore();
  const statueStart = readOnly ? null : (snap.statueStarts[0] ?? null);
  const canConfigureStart = !readOnly && statueStartAvailable && !statueStart;
  const datesByGroup = useMemo(() => trainedDates(snap, today), [snap, today]);
  const range = useMemo(
    () => historyRange(datesByGroup, today, statueStart?.startDate ?? null),
    [datesByGroup, today, statueStart?.startDate],
  );
  const [offset, setOffset] = useState<number | null>(null);
  const [replayFrom, setReplayFrom] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [deferred, setDeferred] = useState(false);
  const [draft, setDraft] = useState<StatueStartValues | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const statue = useRef<ReturnType<typeof mount> | null>(null);
  const reloadOnRetry = useRef(false);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const retryBtnRef = useRef<HTMLButtonElement>(null);
  const facedPartRef = useRef<string | null>(null);

  const slider = range ? Math.min(range.days, offset ?? range.days) : 0;
  const date = range ? historyDate(range, slider) : today;
  const current = useMemo(() => muscleGrowth(snap, today), [snap, today]);
  const growth = useMemo(() => date === today ? current : muscleGrowth(snap, date), [snap, today, date, current]);
  const hasRecords = Object.values(current).some(({ state }) => state !== 'none');
  const initialDraft = useMemo(() => startValuesFromGrowth(current), [current]);
  const draftValues = draft ?? initialDraft;
  const editingStart = canConfigureStart && !deferred;
  const levels = useMemo(
    () => (editingStart ? valuesToStatueLevels(draftValues) : statueLevels(growth)),
    [editingStart, draftValues, growth],
  );
  const latestLevels = useRef(levels);
  const currentLevels = useMemo(() => statueLevels(current), [current]);
  const latestCurrentLevels = useRef(currentLevels);
  latestCurrentLevels.current = currentLevels;

  useEffect(() => {
    const previous = document.title;
    document.title = '내 석상';
    return () => { document.title = previous; };
  }, []);

  useEffect(() => {
    latestLevels.current = levels;
    statue.current?.setLevels(levels);
  }, [levels]);

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    let active = true;
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const theme = () => dark.matches ? 'dark' : 'light';
    const changeTheme = () => statue.current?.setTheme(theme());
    dark.addEventListener('change', changeTheme);
    void import('../statue/mountStatue').then(({ mount }) => {
      if (!active) return;
      const instance = mount(target, {
        levels: latestLevels.current,
        theme: theme(),
        onReady: () => {
          if (!active) return;
          setStatus('ready');
          const figure = readBodyFigure();
          if (FIGURE_CATALOG[figure].kind !== 'mini') return;
          const captured = latestCurrentLevels.current;
          requestAnimationFrame(() => {
            if (!active) return;
            void instance.snapshot().then((shot) => {
              if (!active) return;
              return saveMiniStatue(userId, figure, {
                levels: captured,
                footRatio: shot.footRatio,
                headRatio: shot.headRatio,
                image: shot.image,
                mask: shot.mask,
              });
            }).catch(() => {});
          });
        },
        onError: () => { if (active) setStatus('error'); },
      });
      statue.current = instance;
    }).catch(() => {
      if (active) {
        reloadOnRetry.current = true;
        setStatus('error');
      }
    });
    return () => {
      active = false;
      dark.removeEventListener('change', changeTheme);
      statue.current?.dispose();
      statue.current = null;
    };
  }, [attempt, userId]);

  useEffect(() => {
    if (replayFrom === null || !range) return;
    let frame = 0;
    let elapsed = 0;
    let last: number | undefined;
    const step = (now: number) => {
      if (last !== undefined) elapsed += now - last;
      last = now;
      const day = replayFrom + Math.floor(elapsed / 6000 * range.days);
      if (day >= range.days) {
        setOffset(null);
        setReplayFrom(null);
      } else {
        setOffset(day);
        frame = requestAnimationFrame(step);
      }
    };
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      last = undefined;
      if (!document.hidden) frame = requestAnimationFrame(step);
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [range, replayFrom]);

  useEffect(() => {
    const dlg = confirmDialogRef.current;
    if (!dlg) return;
    if (confirmOpen && !statueStart) {
      if (!dlg.open) dlg.showModal();
      retryBtnRef.current?.focus();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [confirmOpen, statueStart]);

  function applyPreset(value: number) {
    facedPartRef.current = null;
    setDraft({
      chest: value,
      back: value,
      legs: value,
      shoulders: value,
      biceps: value,
      triceps: value,
      abs: value,
    });
  }

  function facePart(code: StatuePartCode) {
    facedPartRef.current = code;
    statue.current?.face(angles[code] ?? 0);
  }

  function updatePart(code: StatuePartCode, value: number) {
    if (facedPartRef.current !== code) facePart(code);
    setDraft((prev) => ({ ...(prev ?? initialDraft), [code]: value }));
  }

  function openConfirm() {
    setSaveError(null);
    setPreviewUrl(statue.current?.capture() ?? null);
    setConfirmOpen(true);
  }

  function closeConfirm() {
    if (saving) return;
    setConfirmOpen(false);
    setSaveError(null);
  }

  async function handleConfirmSave() {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveStatueStart(draftValues, today);
      setConfirmOpen(false);
      if (result.conflict) setConflictNotice(true);
    } catch (err) {
      setSaveError(formatSaveError(err));
    } finally {
      setSaving(false);
    }
  }

  const dateLabel = date === today ? `오늘 · ${date}` : date;
  const activePreset = PRESETS.find((p) => STAT_GROUPS.every((g) => draftValues[g.code as StatuePartCode] === p.value))?.value;

  return (
    <>
      <PageHead title="내 석상" back="/" />
      <section className={`card statue-stage${editingStart ? ' is-configuring' : ''}`}>
        <canvas
          key={attempt}
          ref={canvas}
          role="img"
          aria-label="운동 기록에 따라 일곱 부위가 변하는 대리석 석상"
          aria-describedby="statue-note"
        />
        {status === 'loading' && <p className="statue-overlay muted" role="status">석상을 불러오는 중…</p>}
        {status === 'error' && (
          <div className="statue-overlay statue-error" role="status">
            <p>석상을 표시하지 못했습니다.</p>
            <button type="button" className="raised-btn" onClick={() => {
              if (reloadOnRetry.current) {
                window.location.reload();
                return;
              }
              setStatus('loading');
              setAttempt((value) => value + 1);
            }}><span className="t-cap">다시 시도</span></button>
          </div>
        )}
      </section>
      <p id="statue-note" className="statue-note muted">운동 기록의 꾸준함을 보여 주는 그림이며, 실제로 잰 근육량이 아닙니다.</p>
      {conflictNotice && (
        <p className="banner" role="status">다른 기기에서 먼저 정한 시작 몸을 불러왔습니다.</p>
      )}
      {statueStart && (
        <p className="statue-started muted num">시작한 날 · {statueStart.startDate}</p>
      )}
      {editingStart ? (
        <section className="card statue-start-panel" aria-labelledby="statue-start-title">
          <h2 id="statue-start-title">지금 내 몸과 비슷하게 맞춰 주세요</h2>
          <p className="statue-warning" role="note">{WARNING_TEXT}</p>
          <div className="statue-presets" role="group" aria-label="체형 한 번에 맞추기">
            {PRESETS.map(({ label, value }) => (
              <button
                key={label}
                type="button"
                className={`raised-btn statue-preset${activePreset === value ? ' on' : ''}`}
                aria-pressed={activePreset === value}
                onClick={() => applyPreset(value)}
              >
                <span className="t-cap">{label}</span>
              </button>
            ))}
          </div>
          <div className="statue-sliders">
            {STAT_GROUPS.map(({ code, label }) => {
              const part = code as StatuePartCode;
              const value = draftValues[part];
              return (
                <label key={code} className="statue-slider-row">
                  <span className="statue-slider-head">
                    <span>{label}</span>
                    <span className="muted num">{value}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={value}
                    aria-label={`${label} 시작 크기`}
                    aria-valuetext={`${value}%`}
                    onPointerDown={() => facePart(part)}
                    onFocus={() => facePart(part)}
                    onChange={(event) => updatePart(part, event.currentTarget.valueAsNumber)}
                  />
                </label>
              );
            })}
          </div>
          <div className="statue-start-actions">
            <button type="button" className="btn primary block" onClick={openConfirm}>
              <span className="t-cap">이 몸으로 시작하기</span>
            </button>
            <button type="button" className="btn ghost block" onClick={() => setDeferred(true)}>
              <span className="t-cap">나중에 정하기</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {!statueStart && !hasRecords && <p className="statue-empty">운동을 기록하면 석상이 자랍니다</p>}
          <section className="flat-panel statue-parts">
            <div className="section-row statue-parts-head">
              <h2>운동 부위</h2>
              {canConfigureStart && (
                <button type="button" className="btn small" onClick={() => setDeferred(false)}>
                  <span className="t-cap">시작 몸 정하기</span>
                </button>
              )}
            </div>
            <div className="statue-parts-grid">
              {STAT_GROUPS.map(({ code, label }) => {
                const percent = Math.round(growth[code].level * 100);
                const description = growthStatus(growth[code]);
                return (
                  <button
                    type="button"
                    key={code}
                    className="raised-btn statue-part"
                    aria-label={`${label} ${percent}% · ${description}`}
                    onClick={() => statue.current?.face(angles[code] ?? 0)}
                  >
                    <span className="t-cap">
                      <span className="statue-part-head">
                        <span>{label}</span>
                        <span className="muted num">{percent}%</span>
                      </span>
                      <span className="statue-bar" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
                      <span className="muted statue-description">{description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
          {range && (
            <section className="flat-panel statue-history">
              <div className="section-row">
                <div>
                  <h2 id="statue-history-title">지난 모습 되돌려 보기</h2>
                  <output className="muted num" htmlFor="statue-history-slider">{dateLabel}</output>
                </div>
                <button type="button" className="raised-btn" onClick={() => {
                  if (replayFrom !== null) {
                    setReplayFrom(null);
                  } else {
                    const start = slider === range.days ? 0 : slider;
                    setOffset(start);
                    setReplayFrom(start);
                  }
                }}><span className="t-cap">{replayFrom === null ? '재생' : '멈춤'}</span></button>
              </div>
              <input
                id="statue-history-slider"
                type="range"
                min={0}
                max={range.days}
                value={slider}
                aria-labelledby="statue-history-title"
                aria-valuetext={dateLabel}
                onChange={(event) => {
                  const value = event.currentTarget.valueAsNumber;
                  setReplayFrom(null);
                  setOffset(value === range.days ? null : value);
                }}
              />
              <div className="statue-range-labels muted num" aria-hidden="true"><span>{range.first}</span><span>오늘</span></div>
            </section>
          )}
        </>
      )}
      <dialog
        ref={confirmDialogRef}
        className="statue-confirm-dialog"
        aria-labelledby="statue-confirm-title"
        onCancel={(event) => {
          event.preventDefault();
          closeConfirm();
        }}
        onClick={(event) => {
          if (event.target === confirmDialogRef.current) closeConfirm();
        }}
      >
        <div className="statue-confirm-box">
          <h2 id="statue-confirm-title">이 몸으로 시작할까요?</h2>
          <p className="statue-warning">{WARNING_TEXT}</p>
          <div className="statue-confirm-stage">
            {previewUrl ? (
              <img src={previewUrl} alt="고른 모습의 석상 미리보기" />
            ) : (
              <div className="statue-confirm-summary" aria-label="고른 부위 크기">
                {STAT_GROUPS.map(({ code, label }) => (
                  <div key={code} className="statue-confirm-chip">
                    <span>{label}</span>
                    <span className="num">{draftValues[code as StatuePartCode]}%</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {saveError && <p className="err statue-confirm-error" role="alert">{saveError}</p>}
          <div className="statue-confirm-actions">
            <button ref={retryBtnRef} type="button" className="btn primary" disabled={saving} onClick={closeConfirm}>
              <span className="t-cap">다시 맞추기</span>
            </button>
            <button type="button" className="btn" disabled={saving} onClick={() => void handleConfirmSave()}>
              <span className="t-cap">{saving ? '저장 중…' : '시작하기'}</span>
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
