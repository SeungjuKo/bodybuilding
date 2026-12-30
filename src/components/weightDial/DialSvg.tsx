import { useEffect, useId, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import {
  DIAL_R,
  DIAL_START_DEG,
  DIAL_SWEEP_DEG,
  polarOnDial,
} from '../../domain/weightDial';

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

interface DialSvgProps {
  svgRef: RefObject<SVGSVGElement | null>;
  knobRef: RefObject<SVGGElement | null>;
  arcFillGroupRef: RefObject<SVGGElement | null>;
  arcGlowGroupRef: RefObject<SVGGElement | null>;
  arcFillMaskPathRef: RefObject<SVGPathElement | null>;
  arcGlowMaskPathRef: RefObject<SVGPathElement | null>;
  ballCanvasRef: RefObject<HTMLCanvasElement | null>;
  ballReady: boolean;
  dragging: boolean;
  readOnly: boolean;
  hasArc: boolean;
  startKg: number | null;
  targetKg: number | null;
  kg: number;
  sliderMin: number | undefined;
  sliderMax: number | undefined;
  onDialKeyDown: (e: KeyboardEvent<SVGSVGElement>) => void;
  onKnobPointerDown: (e: PointerEvent<SVGGElement>) => void;
  onKnobPointerMove: (e: PointerEvent<SVGGElement>) => void;
  stopKnobDrag: (e: PointerEvent<SVGGElement>) => void;
}

/** 스톤 체중 다이얼 SVG 트랙·눈금·채움 호·노브를 그린다. */
export function DialSvg({
  svgRef,
  knobRef,
  arcFillGroupRef,
  arcGlowGroupRef,
  arcFillMaskPathRef,
  arcGlowMaskPathRef,
  ballCanvasRef,
  ballReady,
  dragging,
  readOnly,
  hasArc,
  startKg,
  targetKg,
  kg,
  sliderMin,
  sliderMax,
  onDialKeyDown,
  onKnobPointerDown,
  onKnobPointerMove,
  stopKnobDrag,
}: DialSvgProps) {
  const prefersDark = usePrefersDark();
  const grooveMaskId = useId();
  const grooveSoftId = useId();
  const arcFillMaskId = useId();
  const arcGlowMaskId = useId();
  const arcGlowId = useId();
  const knobStoneId = useId();
  const knobGradId = useId();
  const knobShadowGradId = useId();

  return (
    <>
      <svg
        ref={svgRef}
        className={`dial-svg${dragging ? ' dragging' : ''}`}
        viewBox="0 0 300 300"
        role={!readOnly && hasArc ? 'slider' : undefined}
        tabIndex={!readOnly && hasArc ? 0 : undefined}
        aria-label={!readOnly && hasArc ? '오늘 체중 다이얼, 화살표 키나 구슬 드래그로 0.1kg씩 조절' : undefined}
        aria-valuemin={sliderMin}
        aria-valuemax={sliderMax}
        aria-valuenow={!readOnly && hasArc ? kg : undefined}
        aria-valuetext={!readOnly && hasArc ? `${kg.toFixed(1)}kg` : undefined}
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

        {hasArc && (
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
              시작 {startKg!.toFixed(1)}
            </text>
            <text x="196" y="259" textAnchor="middle" fill="var(--accent-text)" fontSize="12" fontWeight="700" className="num">
              목표 {targetKg!.toFixed(1)}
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
      {!readOnly && hasArc && <canvas ref={ballCanvasRef} className={`dial-ball${dragging ? ' dragging' : ''}`} aria-hidden="true" />}
    </>
  );
}
