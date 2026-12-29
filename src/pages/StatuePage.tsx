import { useEffect, useMemo, useRef, useState } from 'react';
import { PageHead } from '../components/ui';
import { readBodyFigure } from '../data/bodyFigure';
import { useStore } from '../data/store';
import { STAT_GROUPS } from '../domain/muscles';
import { muscleGrowth, trainedDates } from '../domain/muscleGrowth';
import { FIGURE_CATALOG } from '../statue/figureCatalog';
import { growthStatus, historyDate, historyRange, statueLevels } from '../statue/history';
import { saveMiniStatue } from '../statue/miniCache';
import type { mount } from '../statue/mountStatue';
import './StatuePage.css';

const angles: Record<string, number> = { back: Math.PI, triceps: Math.PI, shoulders: Math.PI / 5 };

export function StatuePage() {
  const { snap, today, userId } = useStore();
  const range = useMemo(() => historyRange(trainedDates(snap, today), today), [snap, today]);
  const [offset, setOffset] = useState<number | null>(null);
  const [replayFrom, setReplayFrom] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const canvas = useRef<HTMLCanvasElement>(null);
  const statue = useRef<ReturnType<typeof mount> | null>(null);
  const reloadOnRetry = useRef(false);
  const slider = range ? Math.min(range.days, offset ?? range.days) : 0;
  const date = range ? historyDate(range, slider) : today;
  const current = useMemo(() => muscleGrowth(snap, today), [snap, today]);
  const growth = useMemo(() => date === today ? current : muscleGrowth(snap, date), [snap, today, date, current]);
  const hasRecords = Object.values(current).some(({ state }) => state !== 'none');
  const levels = useMemo(() => statueLevels(growth), [growth]);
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

  const dateLabel = date === today ? `오늘 · ${date}` : date;
  return (
    <>
      <PageHead title="내 석상" back="/" />
      <section className="card statue-stage">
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
      {!hasRecords && <p className="statue-empty">운동을 기록하면 석상이 자랍니다</p>}
      <section className="flat-panel statue-parts">
        <h2>운동 부위</h2>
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
  );
}
