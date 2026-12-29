import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { AminoDayBar } from '../components/AminoDayBar';
import { AminoPool } from '../components/AminoPool';
import { InstallBanner } from '../components/InstallBanner';
import { MusclePicker } from '../components/MusclePicker';
import { TrendChart } from '../components/TrendChart';
import { Signed } from '../components/ui';
import { MorphIcon } from '../components/MorphIcon';
import { useCurrentGoal, useDailyView, type DailyView } from '../data/selectors';
import { figureTitle, readBodyFigure } from '../data/bodyFigure';
import { useStore } from '../data/store';
import {
  estimateMaintenance, fmtKcal, fmtKg, fmtProtein, MILEAGE_LABEL, musclesByDaily, PR_LABEL, recentRepeatFoods,
  recentPRs, recommendFromRecovery, todayRecovery, weekStats, type Recovery,
} from '../domain/calc';
import { addDays, dRemaining, shortDate, weekStartOf } from '../domain/dates';
import { groupLabel } from '../domain/muscles';
import type { Food, Goal, GoalType } from '../domain/types';
import {
  applyDialDetent,
  DIAL_ARC_LENGTH,
  DIAL_ENDSTOP_DURATION_MS,
  computeWeightDial, DIAL_R, DIAL_SETTLE_DURATION_MS, DIAL_START_DEG, DIAL_SWEEP_DEG,
  evalDialEndstopBumpDeg,
  interpolateDialProgress, polarOnDial, progressToAngleDeg, progressToTenths,
  snappedProgressForTenths, startDialDrag, stepDialDrag, stepDialWheel, type DialDragState, type DialWheelState,
} from '../domain/weightDial';
import { createRollingBall } from '../rollingBall';
import { wakePressSound } from '../pressSound';
import { playRoll } from '../rollSound';
import { useWeightTrend } from './WeightPage';
import { NumInput, touchPad } from '../components/NumPad';

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
function longDate(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return `${m}월 ${d}일 ${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}요일`;
}

/** 목표 대비 차이가 목표 방향에 맞는지 */
function onTrack(type: GoalType, diff: number) {
  if (type === 'bulk') return diff >= 0;
  if (type === 'maintain') return Math.abs(diff) <= 0.5;
  return diff <= 0;
}

function usePrefersDark(): boolean {
  const [dark, setDark] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return dark;
}

export function Home() {
  const { snap, today, base, readOnly, ownerName, mode, weekStart, ensureDay, patch } = useStore();
  const goal = useCurrentGoal();
  const v = useDailyView(today);
  const trend = useWeightTrend(30);
  const [padOpen, setPadOpen] = useState(false);
  const weekStartDate = weekStartOf(today, weekStart);
  const week = useMemo(() => weekStats(snap, weekStartDate, today), [snap, weekStartDate, today]);
  const upcoming = goal && goal.linkStart > today;
  const prs = useMemo(() => recentPRs(snap, today).slice(0, 2), [snap, today]);
  const { dailies, dailyMuscles } = snap;
  const recovery = useMemo(() => todayRecovery(dailies, musclesByDaily({ dailyMuscles }), today), [dailies, dailyMuscles, today]);
  const recommended = useMemo(() => readOnly ? [] : recommendFromRecovery(recovery), [readOnly, recovery]);

  useEffect(() => {
    if (!v && !readOnly) ensureDay(today).catch(() => {});
  }, [v, readOnly, ensureDay, today]);

  return (
    <div className="home">
      <header className="home-head">
        <div className="head-meta">
          <div className="home-date">{readOnly ? `${ownerName || '공유받은'}님의 기록` : longDate(today)}</div>
          {goal ? (
            <Link to={`${base}/goals/${goal.id}`} className="home-goal">
              {goal.name} · {upcoming ? `${shortDate(goal.linkStart)} 시작` : dRemaining(goal.endDate, today)}
            </Link>
          ) : (
            <div className="home-goal muted">진행 중인 목표 없음</div>
          )}
        </div>
        {readOnly ? (
          <Link to="/sharing" className="raised-btn"><span className="t-cap">나가기</span></Link>
        ) : goal ? null : (
          <Link to="/goals/new" className="raised-btn primary"><span className="t-cap">목표 만들기</span></Link>
        )}
      </header>

      {mode === 'local' && !readOnly && <p className="banner">로컬 모드 · 이 브라우저에만 저장됩니다.</p>}
      {!readOnly && <InstallBanner />}

      <div className="home-grid">
        <div className="col-left">
          <WeightHero
            measured={v?.daily.measuredKg ?? null}
            targetTenths={v?.targetTenths ?? null}
            goal={v?.goal ?? goal}
            goalType={v?.goal?.goalType ?? goal?.goalType ?? 'cut'}
            lastKg={trend.measured.filter((p) => p.date < today).pop()?.kg ?? null}
            readOnly={readOnly || !v}
            onSave={(kg) => (v ? patch('daily_logs', v.daily, { measuredKg: kg }) : Promise.resolve())}
          />

          {prs.length > 0 && (
            <Link to={`${base}/topsets`} className="pr-strip ord-2">
              <b>최근 신기록</b>
              {prs.map((p) => (
                <span key={p.set.id} className="num">{p.exerciseName} {p.set.loadKg}kg × {p.set.reps} · {p.kinds.map((k) => PR_LABEL[k]).join('·')} ({shortDate(p.set.localDate)})</span>
              ))}
            </Link>
          )}

          <section className="flat-panel ord-3" aria-label="체중 추세">
            <Link to={`${base}/trend`} className="section-row section-link">
              <h2>체중 추세 <span className="muted">최근 30일</span></h2>
              <span className="text-link">자세히</span>
            </Link>
            <TrendChart {...trend} compact />
          </section>

          <Link to={`${base}/weekly/${weekStartDate}`} className="flat-panel flat-panel-link ord-8">
            <h2>이번 주 <span className="muted">{shortDate(weekStartDate)}~{shortDate(addDays(weekStartDate, 6))}</span></h2>
            <div className="week-row num">
              <div><b className="serif">{fmtKg(week.avgWeight)}</b><span>평균 체중 kg</span></div>
              <div><b className="serif">{fmtKcal(week.avgKcal)}</b><span>평균 kcal</span></div>
              <div><b className="serif">{fmtKcal(week.totalCardio)}</b><span>유산소 kcal</span></div>
            </div>
          </Link>
        </div>

        <div className="col-right">
          {v && <DietPanel v={v} goal={goal} />}
          <AminoPool className="ord-5" />
          <AminoDayBar date={today} className="ord-6" />

          <section className="flat-panel ord-7" aria-label="운동 부위 회복">
            <div className="section-row">
              <h2>운동 부위 <span className="muted">마지막 운동 후</span></h2>
              {!readOnly && (
                <div className="home-recovery-actions">
                  <Link to="/statue" className="raised-btn"><span className="t-cap">{figureTitle(readBodyFigure())}</span></Link>
                  {v && <button type="button" className="raised-btn primary" onClick={() => setPadOpen(true)}><span className="t-cap">오늘 기록</span></button>}
                </div>
              )}
            </div>
            {recommended.length > 0 && <p className="recommend">오늘 추천 <b>{recommended.map(groupLabel).join(' · ')}</b></p>}
            <RecoveryBars rows={recovery} />
          </section>
        </div>
      </div>

      {padOpen && v && <MusclePicker daily={v.daily} selected={v.muscles} onClose={() => setPadOpen(false)} />}
    </div>
  );
}

const DIAL_TICKS = [135, 180, 270, 360, 405].map((deg, idx) => ({
  deg,
  ...polarOnDial(deg),
  endpoint: idx === 0 || idx === 4,
  target: idx === 4,
}));

const GROOVE_START = polarOnDial(DIAL_START_DEG);
const GROOVE_END = polarOnDial(DIAL_START_DEG + DIAL_SWEEP_DEG);
const GROOVE_PATH = `M ${GROOVE_START.x.toFixed(1)} ${GROOVE_START.y.toFixed(1)} A ${DIAL_R} ${DIAL_R} 0 1 1 ${GROOVE_END.x.toFixed(1)} ${GROOVE_END.y.toFixed(1)}`;

const ARC_STOPS: ReadonlyArray<[number, readonly [number, number, number]]> = [
  [0.0, [250, 242, 220]],  // #FAF2DC 따뜻한 크림 (135°, 시작)
  [0.36, [243, 179, 104]], // #F3B368 살구빛 오렌지
  [0.68, [219, 121, 58]],  // #DB793A 주황
  [1.0, [160, 66, 32]],    // #A04220 테라코타 점토 (405°, 목표)
];

function arcColorAt(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < ARC_STOPS.length - 1; i++) {
    const [t0, c0] = ARC_STOPS[i];
    const [t1, c1] = ARC_STOPS[i + 1];
    if (clamped <= t1) {
      const k = (clamped - t0) / (t1 - t0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * k);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * k);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * k);
      return `rgb(${r} ${g} ${b})`;
    }
  }
  return 'rgb(160 66 32)';
}

// 135°~405° 전체 270° 링에 고정된 각도별 그라데이션 조각 (진행률 마스크로 잘라 표시)
const ARC_SEGMENTS = Array.from({ length: 60 }, (_, i) => {
  const a0 = DIAL_START_DEG + (i / 60) * DIAL_SWEEP_DEG - (i === 0 ? 7 : 0.7);
  const a1 = DIAL_START_DEG + ((i + 1) / 60) * DIAL_SWEEP_DEG + (i === 59 ? 7 : 0.7);
  const p0 = polarOnDial(a0);
  const p1 = polarOnDial(a1);
  return {
    key: i,
    d: `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${DIAL_R} ${DIAL_R} 0 0 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    color: arcColorAt((i + 0.5) / 60),
  };
});

const ARC_GLOW_PATHS = ARC_SEGMENTS.map((seg) => (
  <path key={seg.key} d={seg.d} fill="none" stroke={seg.color} strokeWidth="19" strokeLinecap="butt" />
));

const ARC_FILL_PATHS = ARC_SEGMENTS.map((seg) => (
  <path key={seg.key} d={seg.d} fill="none" stroke={seg.color} strokeWidth="17" strokeLinecap="butt" />
));

/** 오늘 체중: 스톤 다이얼 + ±0.1 조절 + 직접 입력 + 기록 */
function WeightHero({ measured, targetTenths, goal, goalType, lastKg, readOnly, onSave }: {
  measured: number | null;
  targetTenths: number | null;
  goal: Goal | null;
  goalType: GoalType;
  lastKg: number | null;
  readOnly: boolean;
  onSave: (kg: number | null) => Promise<void>;
}) {
  const prefersDark = usePrefersDark();
  const start = measured ?? lastKg ?? (targetTenths != null ? targetTenths / 10 : 70);
  const [draft, setDraft] = useState(Math.round(start * 10));
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const bezelRef = useRef<HTMLDivElement | null>(null);
  const wheelRef = useRef<DialWheelState>({ acc: 0, lastTime: 0 });
  const knobRef = useRef<SVGGElement | null>(null);
  const arcFillGroupRef = useRef<SVGGElement | null>(null);
  const arcGlowGroupRef = useRef<SVGGElement | null>(null);
  const arcFillMaskPathRef = useRef<SVGPathElement | null>(null);
  const arcGlowMaskPathRef = useRef<SVGPathElement | null>(null);
  const dragRef = useRef<DialDragState | null>(null);
  const isDraggingRef = useRef(false);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragProgressRef = useRef<number | null>(null);
  const settleRafRef = useRef<number | null>(null);
  const settleStartTimeRef = useRef<number | null>(null);
  const settleFromRef = useRef(0);
  const endstopRafRef = useRef<number | null>(null);
  const endstopBumpRef = useRef<{ side: 'start' | 'end'; startTime: number } | null>(null);
  const endstopSideRef = useRef<'start' | 'end' | null>(null);
  const svgCenterRef = useRef<{ x: number; y: number } | null>(null);
  const grooveMaskId = useId();
  const grooveSoftId = useId();
  const arcFillMaskId = useId();
  const arcGlowMaskId = useId();
  const arcGlowId = useId();
  const knobStoneId = useId();
  const knobGradId = useId();
  const knobShadowGradId = useId();

  // 저장된 값이 바뀌면 (다른 기기 동기화 등) 따라간다
  useEffect(() => { setDraft(Math.round(start * 10)); }, [start]);

  const draftRef = useRef(draft);
  draftRef.current = draft;

  const kg = draft / 10;
  const saved = measured != null && Math.round(measured * 10) === draft;
  const shown = readOnly ? measured : kg;
  const diff = shown != null && targetTenths != null ? Math.round(shown * 10 - targetTenths) / 10 : null;

  const dial = computeWeightDial(goal, shown);
  const dialStepCount = dial.hasArc && dial.startKg != null && dial.targetKg != null
    ? Math.max(1, Math.round(Math.abs(dial.targetKg - dial.startKg) * 10))
    : 0;
  const dialStepCountRef = useRef(dialStepCount);
  dialStepCountRef.current = dialStepCount;
  const dialRangeRef = useRef<{ startKg: number; targetKg: number } | null>(null);
  dialRangeRef.current = dial.hasArc && dial.startKg != null && dial.targetKg != null
    ? { startKg: dial.startKg, targetKg: dial.targetKg }
    : null;

  const ballCanvasRef = useRef<HTMLCanvasElement>(null);
  const ballRef = useRef<ReturnType<typeof createRollingBall> | null>(null);
  const [ballReady, setBallReady] = useState(false);
  const visualProgressRef = useRef(dial.hasArc ? dial.progress : 0);
  const settleTargetRef = useRef(dial.hasArc ? dial.progress : 0);
  const didMountRef = useRef(false);
  const prevHasArcRef = useRef(dial.hasArc);
  const prevReadOnlyRef = useRef(readOnly);

  function cancelDragFrame() {
    if (dragRafRef.current != null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    pendingDragProgressRef.current = null;
  }

  function cancelSettleAnimation() {
    if (settleRafRef.current != null) {
      cancelAnimationFrame(settleRafRef.current);
      settleRafRef.current = null;
    }
    settleStartTimeRef.current = null;
  }

  function cancelEndstopBump() {
    if (endstopRafRef.current != null) {
      cancelAnimationFrame(endstopRafRef.current);
      endstopRafRef.current = null;
    }
    endstopBumpRef.current = null;
  }

  function placeKnobVisual(progress: number, degBump = 0) {
    if (!knobRef.current) return;
    const baseDeg = progressToAngleDeg(progress);
    const deg = Math.max(DIAL_START_DEG, Math.min(DIAL_START_DEG + DIAL_SWEEP_DEG, baseDeg + degBump));
    const pos = polarOnDial(deg);
    knobRef.current.style.transform = `translate3d(${pos.x.toFixed(3)}px, ${pos.y.toFixed(3)}px, 0)`;
    ballRef.current?.place(pos.x, pos.y, deg);
  }

  function applyDialVisual(progress: number, rolling = false) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    if (rolling) {
      const moved = Math.abs(clamped - visualProgressRef.current);
      playRoll(moved * DIAL_ARC_LENGTH, moved > 0 && (clamped === 0 || clamped === 1));
    }
    visualProgressRef.current = clamped;

    const bump = endstopBumpRef.current
      ? evalDialEndstopBumpDeg(endstopBumpRef.current.side, performance.now() - endstopBumpRef.current.startTime)
      : 0;
    placeKnobVisual(clamped, bump);

    const showFill = clamped > 0.0005;
    if (arcFillGroupRef.current) {
      arcFillGroupRef.current.style.display = showFill ? '' : 'none';
    }
    if (arcGlowGroupRef.current) {
      arcGlowGroupRef.current.style.display = showFill ? '' : 'none';
    }
    if (showFill) {
      const dashOffset = (1000 * (1 - clamped)).toFixed(3);
      arcFillMaskPathRef.current?.setAttribute('stroke-dashoffset', dashOffset);
      arcGlowMaskPathRef.current?.setAttribute('stroke-dashoffset', dashOffset);
    }
  }

  function triggerEndstopBump(side: 'start' | 'end') {
    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
    if (reduceMotion) return;
    cancelEndstopBump();
    const startTime = performance.now();
    endstopBumpRef.current = { side, startTime };
    const tick = () => {
      const active = endstopBumpRef.current;
      if (!active || active.startTime !== startTime) return;
      const elapsed = performance.now() - startTime;
      const bump = evalDialEndstopBumpDeg(side, elapsed);
      placeKnobVisual(visualProgressRef.current, bump);
      if (elapsed >= DIAL_ENDSTOP_DURATION_MS) {
        endstopBumpRef.current = null;
        endstopRafRef.current = null;
        placeKnobVisual(visualProgressRef.current, 0);
        return;
      }
      endstopRafRef.current = requestAnimationFrame(tick);
    };
    endstopRafRef.current = requestAnimationFrame(tick);
  }

  function animateToProgress(targetProgress: number) {
    const clampedTarget = Math.max(0, Math.min(1, Number.isFinite(targetProgress) ? targetProgress : 0));
    settleTargetRef.current = clampedTarget;

    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

    if (reduceMotion || Math.abs(visualProgressRef.current - clampedTarget) <= 1e-4) {
      cancelSettleAnimation();
      applyDialVisual(clampedTarget);
      return;
    }

    cancelSettleAnimation();
    settleFromRef.current = visualProgressRef.current;
    const startTime = performance.now();
    settleStartTimeRef.current = startTime;

    const tick = () => {
      if (settleStartTimeRef.current !== startTime) return;
      const elapsed = Math.max(0, performance.now() - startTime);
      const { progress, done } = interpolateDialProgress(
        settleFromRef.current,
        clampedTarget,
        elapsed,
        DIAL_SETTLE_DURATION_MS,
      );
      applyDialVisual(progress, true);
      if (done) {
        settleRafRef.current = null;
        settleStartTimeRef.current = null;
        return;
      }
      settleRafRef.current = requestAnimationFrame(tick);
    };

    settleRafRef.current = requestAnimationFrame(tick);
  }

  function commitDragProgress(progress: number) {
    if (progress <= 0) {
      if (endstopSideRef.current !== 'start') {
        endstopSideRef.current = 'start';
        triggerEndstopBump('start');
      }
    } else if (progress >= 1) {
      if (endstopSideRef.current !== 'end') {
        endstopSideRef.current = 'end';
        triggerEndstopBump('end');
      }
    } else {
      endstopSideRef.current = null;
    }

    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
    const visual = reduceMotion ? progress : applyDialDetent(progress, dialStepCountRef.current);
    applyDialVisual(visual, true);
    const range = dialRangeRef.current;
    if (!range) return;
    const nextTenths = progressToTenths(range.startKg, range.targetKg, progress);
    if (nextTenths !== draftRef.current) {
      draftRef.current = nextTenths;
      setDraft(nextTenths);
    }
  }

  useLayoutEffect(() => {
    const hadArc = prevHasArcRef.current;
    const wasReadOnly = prevReadOnlyRef.current;
    prevHasArcRef.current = dial.hasArc;
    prevReadOnlyRef.current = readOnly;

    if (!dial.hasArc) {
      isDraggingRef.current = false;
      dragRef.current = null;
      cancelDragFrame();
      cancelSettleAnimation();
      setDragging(false);
      visualProgressRef.current = 0;
      settleTargetRef.current = 0;
      didMountRef.current = true;
      return;
    }

    if (!didMountRef.current || !hadArc || wasReadOnly !== readOnly) {
      didMountRef.current = true;
      if (wasReadOnly !== readOnly && readOnly) {
        isDraggingRef.current = false;
        dragRef.current = null;
        cancelDragFrame();
        setDragging(false);
      }
      cancelSettleAnimation();
      settleTargetRef.current = dial.progress;
      applyDialVisual(dial.progress);
      return;
    }

    if (isDraggingRef.current) return;

    if (
      Math.abs(settleTargetRef.current - dial.progress) > 1e-6 ||
      (settleRafRef.current == null && Math.abs(visualProgressRef.current - dial.progress) > 1e-4)
    ) {
      animateToProgress(dial.progress);
    }
  }, [dial.hasArc, dial.progress, readOnly]);

  useEffect(() => {
    return () => {
      cancelDragFrame();
      cancelSettleAnimation();
      cancelEndstopBump();
    };
  }, []);

  // iOS Safari에서 SVG <g>의 touch-action: none만으로는 세로 드래그 시 페이지 스크롤이 같이 움직일 수 있어
  // 구슬 요소에 passive: false 네이티브 터치 리스너를 직접 등록해 스크롤을 차단하고, 다이얼 밖 스크롤은 그대로 둔다.
  useEffect(() => {
    const el = knobRef.current;
    if (!el || readOnly || !dial.hasArc) return;
    const preventTouch = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('touchstart', preventTouch, { passive: false });
    el.addEventListener('touchmove', preventTouch, { passive: false });
    return () => {
      el.removeEventListener('touchstart', preventTouch);
      el.removeEventListener('touchmove', preventTouch);
    };
  }, [dial.hasArc, readOnly]);

  // 다이얼 위 마우스 휠·트랙패드: 두 손가락 확대(ctrlKey)는 그대로 두고 원형 다이얼 안의 휠만 눈금 단위로 처리한다
  useEffect(() => {
    const bezel = bezelRef.current;
    wheelRef.current = { acc: 0, lastTime: 0 };
    if (!bezel || readOnly || !dial.hasArc || typing != null) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || isDraggingRef.current) return;
      const rect = bezel.getBoundingClientRect();
      const r = rect.width / 2;
      if (!(r > 0)) return;
      const dx = e.clientX - (rect.left + r);
      const dy = e.clientY - (rect.top + rect.height / 2);
      if (dx * dx + dy * dy > r * r) return;
      e.preventDefault();
      const next = stepDialWheel(wheelRef.current, e.deltaX, e.deltaY, e.deltaMode, performance.now());
      wheelRef.current = next.state;
      if (next.steps !== 0) {
        wakePressSound();
        setDraft((d) => Math.max(1, Math.min(3999, d + next.steps)));
      }
    };
    bezel.addEventListener('wheel', onWheel, { passive: false });
    return () => bezel.removeEventListener('wheel', onWheel);
  }, [dial.hasArc, readOnly, typing != null]);

  // 돌 이미지가 준비되면 납작한 SVG 구슬 대신 굴러가는 구슬을 보인다
  useEffect(() => {
    const canvas = ballCanvasRef.current;
    if (!canvas || readOnly || !dial.hasArc) return;
    const ball = createRollingBall(canvas, DIAL_R, () => setBallReady(true));
    ballRef.current = ball;
    applyDialVisual(visualProgressRef.current);
    return () => {
      ball.destroy();
      ballRef.current = null;
      setBallReady(false);
    };
  }, [dial.hasArc, readOnly]);

  async function save(value: number | null = kg) {
    if (busy) return;
    setBusy(true);
    try { await onSave(value); } catch { /* 상태 표시줄에서 재시도 */ } finally { setBusy(false); }
  }

  /** 숫자를 눌러 직접 입력: Enter 또는 바깥을 누르면 바로 저장, 비우면 확인 후 삭제 */
  function commitTyping() {
    if (typing == null) return;
    const raw = typing.trim();
    setTyping(null);
    if (raw === '') {
      if (measured != null && window.confirm('오늘 체중을 지울까요?')) {
        void save(null);
      }
      return;
    }
    const n = Number(raw.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 20 || n >= 400) return;
    const t = Math.round(n * 10);
    setDraft(t);
    if (measured == null || Math.round(measured * 10) !== t) void save(t / 10);
  }

  function readSvgCenter(): { x: number; y: number } | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  }

  function pointerOffsetFromSvg(clientX: number, clientY: number): { dx: number; dy: number } | null {
    const center = svgCenterRef.current ?? readSvgCenter();
    if (!center) return null;
    return {
      dx: clientX - center.x,
      dy: clientY - center.y,
    };
  }

  function onKnobPointerDown(e: PointerEvent<SVGGElement>) {
    if (readOnly || !dial.hasArc) return;
    const center = readSvgCenter();
    if (!center) return;
    svgCenterRef.current = center;
    const offset = { dx: e.clientX - center.x, dy: e.clientY - center.y };
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 일부 환경에서 pointerId 캡처 미지원 시 무시 */
    }
    cancelSettleAnimation();
    cancelDragFrame();
    cancelEndstopBump();
    endstopSideRef.current = visualProgressRef.current <= 0 ? 'start' : visualProgressRef.current >= 1 ? 'end' : null;
    dragRef.current = startDialDrag(offset.dx, offset.dy, visualProgressRef.current);
    isDraggingRef.current = true;
    setDragging(true);
  }

  function onKnobPointerMove(e: PointerEvent<SVGGElement>) {
    if (!isDraggingRef.current || !dragRef.current || !dial.hasArc) return;
    const offset = pointerOffsetFromSvg(e.clientX, e.clientY);
    if (!offset) return;
    e.preventDefault();
    const { state, progress } = stepDialDrag(dragRef.current, offset.dx, offset.dy);
    dragRef.current = state;
    if (!state.moved) return;
    pendingDragProgressRef.current = progress;
    if (dragRafRef.current == null) {
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = null;
        if (!isDraggingRef.current) return;
        const pending = pendingDragProgressRef.current;
        if (pending == null) return;
        pendingDragProgressRef.current = null;
        commitDragProgress(pending);
      });
    }
  }

  function stopKnobDrag(e: PointerEvent<SVGGElement>) {
    if (!isDraggingRef.current && !dragRef.current) return;
    const wasMoved = Boolean(dragRef.current?.moved);
    if (dragRafRef.current != null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    const pending = pendingDragProgressRef.current;
    pendingDragProgressRef.current = null;
    if (pending != null) {
      commitDragProgress(pending);
    }
    dragRef.current = null;
    isDraggingRef.current = false;
    wakePressSound(); // 앱을 켜고 구슬부터 굴린 경우, 손을 뗄 때 소리 장치를 연다
    svgCenterRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const targetProgress = snappedProgressForTenths(goal, draftRef.current);
    if (wasMoved || Math.abs(visualProgressRef.current - targetProgress) > 1e-4) {
      animateToProgress(targetProgress);
    }
  }

  function onDialKeyDown(e: KeyboardEvent<SVGSVGElement>) {
    if (readOnly || !dial.hasArc) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      setDraft((d) => Math.max(1, d - 1));
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      setDraft((d) => Math.min(3999, d + 1));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      setDraft((d) => Math.min(3999, d + 5));
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      setDraft((d) => Math.max(1, d - 5));
    }
  }

  const sliderMin = dial.hasArc && dial.startKg != null && dial.targetKg != null
    ? Math.min(dial.startKg, dial.targetKg)
    : undefined;
  const sliderMax = dial.hasArc && dial.startKg != null && dial.targetKg != null
    ? Math.max(dial.startKg, dial.targetKg)
    : undefined;

  const stateNote = readOnly
    ? ''
    : saved ? '오늘 체중 저장됨' : '저장 전 · 기록을 누르면 저장';

  return (
    <section className="dial-section ord-1" aria-label="오늘 체중">
      <div className={`stone-dial-wrap${dragging ? ' dragging' : ''}`}>
        <div ref={bezelRef} className="stone-bezel">
          <svg
            ref={svgRef}
            className={`dial-svg${dragging ? ' dragging' : ''}`}
            viewBox="0 0 300 300"
            role={!readOnly && dial.hasArc ? 'slider' : undefined}
            tabIndex={!readOnly && dial.hasArc ? 0 : undefined}
            aria-label={!readOnly && dial.hasArc ? '오늘 체중 다이얼, 화살표 키나 구슬 드래그로 0.1kg씩 조절' : undefined}
            aria-valuemin={sliderMin}
            aria-valuemax={sliderMax}
            aria-valuenow={!readOnly && dial.hasArc ? kg : undefined}
            aria-valuetext={!readOnly && dial.hasArc ? `${kg.toFixed(1)}kg` : undefined}
            onKeyDown={onDialKeyDown}
          >
            <defs>
              <mask id={grooveMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="300" height="300">
                <path d={GROOVE_PATH} fill="none" stroke="#FFFFFF" strokeWidth="22" strokeLinecap="round" />
              </mask>
              <filter id={grooveSoftId} filterUnits="userSpaceOnUse" x="0" y="0" width="300" height="300">
                <feGaussianBlur stdDeviation="2.0" />
              </filter>
              <mask id={arcFillMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="300" height="300">
                <path
                  ref={arcFillMaskPathRef}
                  d={GROOVE_PATH}
                  pathLength={1000}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="16"
                  strokeLinecap="round"
                  strokeDasharray="1000 1050"
                />
              </mask>
              <mask id={arcGlowMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="300" height="300">
                <path
                  ref={arcGlowMaskPathRef}
                  d={GROOVE_PATH}
                  pathLength={1000}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="20"
                  strokeLinecap="round"
                  strokeDasharray="1000 1050"
                />
              </mask>
              <filter id={arcGlowId} filterUnits="userSpaceOnUse" x="0" y="0" width="300" height="300">
                <feGaussianBlur stdDeviation="2.6" />
              </filter>
              <pattern id={knobStoneId} patternUnits="userSpaceOnUse" x="-208" y="-156" width="300" height="300">
                <rect width="300" height="300" fill="var(--clay-btn)" />
                <image href={prefersDark ? '/textures/stone-clay-dark.webp' : '/textures/stone-clay-light.webp'} x="0" y="0" width="300" height="300" preserveAspectRatio="xMidYMid slice" />
              </pattern>
              <radialGradient id={knobGradId} cx="32%" cy="28%" r="72%">
                <stop offset="0%" stopColor="#FFF0E0" stopOpacity="0.03" />
                <stop offset="52%" stopColor="#783014" stopOpacity="0.00" />
                <stop offset="100%" stopColor="#2A0E04" stopOpacity="0.26" />
              </radialGradient>
              <radialGradient id={knobShadowGradId} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#2C1608" stopOpacity="0.58" />
                <stop offset="52%" stopColor="#2C1608" stopOpacity="0.46" />
                <stop offset="70%" stopColor="#2C1608" stopOpacity="0.26" />
                <stop offset="86%" stopColor="#2C1608" stopOpacity="0.08" />
                <stop offset="100%" stopColor="#2C1608" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* 깊이 파인 U자 홈 (좌상단 안쪽 벽 어둡고 우하단 모서리는 밝게 빛받음) */}
            <path d={GROOVE_PATH} fill="none" stroke="var(--groove-rim-hi)" strokeWidth="25" strokeLinecap="round" transform="translate(1.6, 1.6)" />
            <path d={GROOVE_PATH} fill="none" stroke="var(--groove-rim-lo)" strokeWidth="24.5" strokeLinecap="round" transform="translate(-1.4, -1.4)" />
            <path d={GROOVE_PATH} fill="none" stroke="var(--groove-deep)" strokeWidth="22" strokeLinecap="round" />
            <g mask={`url(#${grooveMaskId})`}>
              <g filter={`url(#${grooveSoftId})`}>
                <path
                  d={GROOVE_PATH}
                  fill="none"
                  stroke="var(--groove)"
                  strokeWidth="16"
                  strokeLinecap="round"
                  transform="translate(2.8, 2.8)"
                  opacity="0.88"
                />
                <path
                  d={GROOVE_PATH}
                  fill="none"
                  stroke="var(--groove-rim-lo)"
                  strokeWidth="18"
                  strokeLinecap="round"
                  transform="translate(-3.4, -3.4)"
                  opacity="0.65"
                />
              </g>
            </g>

            {dial.hasArc && (
              <>
                {DIAL_TICKS.map((t) => (
                  <circle
                    key={t.deg}
                    cx={t.x}
                    cy={t.y}
                    r={t.endpoint ? 3.2 : 2.2}
                    fill={t.target ? 'var(--accent-text)' : 'var(--muted)'}
                    opacity={t.target ? 0.8 : t.endpoint ? 0.65 : 0.4}
                  />
                ))}

                {/* 홈 안쪽 가장자리 따뜻한 번짐 */}
                <g ref={arcGlowGroupRef} mask={`url(#${arcGlowMaskId})`}>
                  <g filter={`url(#${arcGlowId})`} opacity="0.60">
                    {ARC_GLOW_PATHS}
                  </g>
                </g>
                {/* 고정 270도 각도 그라데이션 채움 (시작=크림 → 중간=주황 → 목표=테라코타) */}
                <g ref={arcFillGroupRef} mask={`url(#${arcFillMaskId})`}>
                  {ARC_FILL_PATHS}
                </g>

                <text x="104" y="259" textAnchor="middle" fill="var(--muted)" fontSize="12" fontWeight="700" className="num">
                  시작 {dial.startKg!.toFixed(1)}
                </text>
                <text x="196" y="259" textAnchor="middle" fill="var(--accent-text)" fontSize="12" fontWeight="700" className="num">
                  목표 {dial.targetKg!.toFixed(1)}
                </text>

                {!readOnly && (
                  <g
                    ref={knobRef}
                    className="dial-knob"
                    onPointerDown={onKnobPointerDown}
                    onPointerMove={onKnobPointerMove}
                    onPointerUp={stopKnobDrag}
                    onPointerCancel={stopKnobDrag}
                  >
                    {/* 최소 44x44px 이상 터치 영역 */}
                    <circle cx="0" cy="0" r="24" fill="transparent" />
                    <circle className="dial-knob-shadow" cx="2.5" cy="5.5" r="22.5" fill={`url(#${knobShadowGradId})`} pointerEvents="none" />
                    <circle className="dial-knob-shadow" cx="1.6" cy="3" r="17.5" fill={`url(#${knobShadowGradId})`} pointerEvents="none" />
                    <g className="dial-knob-ball" style={ballReady ? { display: 'none' } : undefined}>
                      <circle cx="0" cy="0" r="15.5" fill={`url(#${knobStoneId})`} />
                      <circle cx="0" cy="0" r="15.5" fill={`url(#${knobGradId})`} />
                    </g>
                  </g>
                )}
              </>
            )}
          </svg>
          {!readOnly && dial.hasArc && <canvas ref={ballCanvasRef} className={`dial-ball${dragging ? ' dragging' : ''}`} aria-hidden="true" />}

          <div className="dial-dish">
            <div className="dial-caption">오늘 체중</div>
            {typing != null ? (
              <div className="weight-input-wrap">
                <NumInput
                  className="weight-input serif num"
                  decimal
                  aria-label="오늘 체중 직접 입력"
                  autoFocus
                  value={typing}
                  onFocus={(e) => { if (!touchPad) e.target.select(); }}
                  onChange={(e) => setTyping(e.target.value)}
                  onBlur={commitTyping}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setTyping(null);
                  }}
                />
                <span className="weight-unit">kg</span>
              </div>
            ) : readOnly ? (
              <div className="weight-tap readonly">
                <span className="weight-val serif num">{shown == null ? '—' : shown.toFixed(1)}</span>
                <span className="weight-unit">kg</span>
              </div>
            ) : (
              <button
                type="button"
                className={`weight-tap${saved ? '' : ' draft'}`}
                data-tactile="flat"
                aria-label={`오늘 체중 ${kg.toFixed(1)}kg, 눌러서 직접 입력`}
                onClick={() => setTyping(kg.toFixed(1))}
              >
                <span className="weight-val serif num">{kg.toFixed(1)}</span>
                <span className="weight-unit">kg</span>
              </button>
            )}
            <div className="dial-state-note num">{stateNote}</div>
          </div>
        </div>
      </div>

      <div className="dial-sub num">
        {diff == null ? (
          <span className="muted">{targetTenths == null ? '목표 기간이 아닙니다' : '아직 기록 전'}</span>
        ) : (
          <>
            목표 {(targetTenths! / 10).toFixed(1)}kg보다{' '}
            <b className={onTrack(goalType, diff) ? 'pos' : 'over'}>
              {diff > 0 ? '+' : diff < 0 ? '−' : '±'}{Math.abs(diff).toFixed(1)}
            </b>
          </>
        )}
        {!readOnly && measured == null && lastKg != null && <span className="muted"> · 지난 {lastKg.toFixed(1)}kg</span>}
        {!readOnly && !saved && lastKg == null && <span className="muted"> · 숫자를 눌러 입력</span>}
      </div>

      {!readOnly && (
        <div className="stepper">
          <button type="button" className="raised-btn num" aria-label="0.1kg 빼기" onClick={() => setDraft((d) => Math.max(1, d - 1))}><span className="t-cap">−0.1</span></button>
          <button
            type="button"
            className={`raised-btn ${saved ? 'done' : 'primary'}`}
            disabled={busy || saved}
            onClick={() => save()}
          >
            <span className="t-cap">
              <MorphIcon name={saved ? 'check' : 'save'} size={15} />
              <span>{saved ? '저장됨' : busy ? '저장 중' : '기록'}</span>
            </span>
            <span className="sr-only" aria-live="polite">{saved ? '오늘 체중 저장됨' : ''}</span>
          </button>
          <button type="button" className="raised-btn num" aria-label="0.1kg 더하기" onClick={() => setDraft((d) => Math.min(3999, d + 1))}><span className="t-cap">+0.1</span></button>
        </div>
      )}
    </section>
  );
}

/** 오늘 식단: 남은 칼로리 + 파인 가로 막대 + 빠른 추가 + 유산소 */
function DietPanel({ v, goal }: { v: DailyView; goal: Goal | null }) {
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

function recoveryMeta(r: Recovery) {
  if (r.kind === 'same-day') return { fill: 0.1, color: 'var(--clay-btn)', cls: 'lv-red', text: '오늘 · 당일' };
  if (r.kind === 'first') return { fill: 0, color: 'var(--gray-bar)', cls: 'lv-gray', text: '— · 첫 기록' };
  const fill = Math.min(r.days, 4) / 4;
  if (r.level === 'red') return { fill, color: 'var(--red-bar)', cls: 'lv-red', text: `${r.days}일 · 회복 중` };
  if (r.level === 'yellow') return { fill, color: 'var(--yellow-bar)', cls: 'lv-yellow', text: `${r.days}일 · 보통` };
  return { fill, color: 'var(--green-bar)', cls: 'lv-green', text: `${r.days}일 · 가능` };
}

/** 부위별 회복: 4일이면 막대가 가득 찬다 */
function RecoveryBars({ rows }: { rows: ReturnType<typeof todayRecovery> }) {
  return (
    <ul className="recovery">
      {rows.map(({ g, r }) => {
        const meta = recoveryMeta(r);
        return (
          <li key={g.code}>
            <span className="rname">{g.label}</span>
            <span className="rtrack"><i style={{ width: `${meta.fill * 100}%`, background: meta.color }} /></span>
            <span className={`rdays num ${meta.cls}`}>{meta.text}</span>
          </li>
        );
      })}
    </ul>
  );
}
