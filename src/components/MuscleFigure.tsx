import type { ReactNode } from 'react';

/**
 * 운동 부위를 보여 주는 간단한 인체 그림.
 * 몸 전체는 옅은 색, 해당 근육만 강조색으로 칠한다.
 * 색은 CSS 변수 --fig-base(몸) · --fig-hi(근육)로 받는다.
 */

type View = 'front' | 'back';
type Region =
  | 'chest' | 'frontDelt' | 'sideDelt' | 'rearDelt' | 'biceps' | 'triceps'
  | 'quads' | 'absAll' | 'absCore' | 'upperBack' | 'lats'
  | 'chestUpper' | 'chestMid' | 'chestLower' | 'adductors' | 'abductors' | 'glutes';

// 왼쪽(그림 기준) 한쪽만 정의하고, 좌우 대칭은 mirror로 그린다
const SHAPES: Record<Region, { el: ReactNode; mirror: boolean }> = {
  chest: { el: <path d="M13,14.2 L19.5,14.2 L19.5,20.5 Q16,22 13.2,19.8 Z" />, mirror: true },
  frontDelt: { el: <path d="M10.5,12.2 A3.3,3.3 0 0 1 10.5,18.8 Z" />, mirror: true },
  sideDelt: { el: <path d="M10.5,12.2 A3.3,3.3 0 0 0 10.5,18.8 Z" />, mirror: true },
  rearDelt: { el: <circle cx="10.5" cy="15.5" r="3.3" />, mirror: true },
  biceps: { el: <ellipse cx="9" cy="21.8" rx="1.8" ry="4" />, mirror: true },
  triceps: { el: <ellipse cx="9" cy="21.8" rx="1.8" ry="4" />, mirror: true },
  quads: { el: <path d="M13.3,39 L19,39 L18.6,50 Q16,52 13.6,50 Z" />, mirror: true },
  absAll: { el: <rect x="14.5" y="21.5" width="11" height="13" rx="2" />, mirror: false },
  absCore: { el: <rect x="17.3" y="21.5" width="5.4" height="13" rx="1.5" />, mirror: false },
  upperBack: { el: <path d="M14,13 L26,13 L23.5,19.5 L20,22 L16.5,19.5 Z" />, mirror: false },
  lats: { el: <path d="M13.2,19 L17.5,21.5 L18.5,31 L15,32 Q13.6,26 13.2,19 Z" />, mirror: true },
  chestUpper: { el: <path d="M13,14.2 L19.5,14.2 L19.5,16.4 L13,16.4 Z" />, mirror: true },
  chestMid: { el: <path d="M13,16.6 L19.5,16.6 L19.5,18.5 L13.1,18.5 Z" />, mirror: true },
  chestLower: { el: <path d="M13.1,18.7 L19.5,18.7 L19.5,20.5 Q16,22 13.2,19.8 Z" />, mirror: true },
  adductors: { el: <path d="M16.6,39.5 L19.4,39.5 L19.2,50 Q17.6,49 16.8,47 Z" />, mirror: true },
  abductors: { el: <path d="M12.6,36.5 L14.6,37.5 L14.2,47 Q12.9,45 12.8,40 Z" />, mirror: true },
  glutes: { el: <ellipse cx="16.4" cy="38.6" rx="3.7" ry="3.2" />, mirror: true },
};

const FIGURES: Record<string, { view: View; regions: Region[] }> = {
  chest: { view: 'front', regions: ['chest'] },
  upper_chest: { view: 'front', regions: ['chestUpper'] },
  mid_chest: { view: 'front', regions: ['chestMid'] },
  lower_chest: { view: 'front', regions: ['chestLower'] },
  quads: { view: 'front', regions: ['quads'] },
  hamstrings: { view: 'back', regions: ['quads'] },
  adductors: { view: 'front', regions: ['adductors'] },
  glutes: { view: 'back', regions: ['glutes'] },
  abductors: { view: 'front', regions: ['abductors'] },
  arms: { view: 'front', regions: ['biceps'] },
  back: { view: 'back', regions: ['upperBack', 'lats'] },
  lats: { view: 'back', regions: ['lats'] },
  upper_back: { view: 'back', regions: ['upperBack'] },
  legs: { view: 'front', regions: ['quads', 'adductors'] },
  shoulders: { view: 'front', regions: ['frontDelt', 'sideDelt'] },
  front_delt: { view: 'front', regions: ['frontDelt'] },
  side_delt: { view: 'front', regions: ['sideDelt'] },
  rear_delt: { view: 'back', regions: ['rearDelt'] },
  biceps: { view: 'front', regions: ['biceps'] },
  triceps: { view: 'back', regions: ['triceps'] },
  abs: { view: 'front', regions: ['absAll'] },
  abs_core: { view: 'front', regions: ['absCore'] },
};

const MIRROR = 'translate(40 0) scale(-1 1)';

function Body({ view }: { view: View }) {
  return (
    <g fill="var(--fig-base)">
      <circle cx="20" cy="6" r="4" />
      <rect x="18" y="9" width="4" height="4" />
      <path d="M12,13 Q20,11.5 28,13 L27,24 Q26,30 26.5,36 L13.5,36 Q14,30 13,24 Z" />
      <path d="M13.5,35 L26.5,35 L27.5,40 L12.5,40 Z" />
      {[false, true].map((m) => (
        <g key={String(m)} transform={m ? MIRROR : undefined}>
          <circle cx="10.5" cy="15.5" r="3.3" />
          <rect x="7" y="16.5" width="4" height="11" rx="2" />
          <rect x="6.2" y="26.5" width="3.6" height="10" rx="1.8" />
          <rect x="12.8" y="38" width="6.6" height="20" rx="3" />
        </g>
      ))}
      {/* 뒷모습 표시: 척추선 */}
      {view === 'back' && <line x1="20" y1="13" x2="20" y2="34" stroke="var(--fig-line)" strokeWidth="0.8" strokeLinecap="round" />}
    </g>
  );
}

export function MuscleFigure({ code, size = 44 }: { code: string; size?: number }) {
  const fig = FIGURES[code];
  if (!fig) return null;
  return (
    <svg className="muscle-fig" width={(size * 40) / 60} height={size} viewBox="0 0 40 60" aria-hidden="true">
      <Body view={fig.view} />
      <g fill="var(--fig-hi)">
        {fig.regions.map((r) => {
          const s = SHAPES[r];
          return (
            <g key={r}>
              {s.el}
              {s.mirror && <g transform={MIRROR}>{s.el}</g>}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export const hasFigure = (code: string) => code in FIGURES;
