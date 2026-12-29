import type { BodyFigure } from '../data/bodyFigure';
import { MUSCLE_GROUPS, type StatueLevels } from './history';

export const MINI_STEPS = [0, 20, 40, 60, 80, 100] as const;
export type MiniStep = (typeof MINI_STEPS)[number];
export const CUSTOM_MINI_DIFF_LIMIT = 8;

export interface MiniFigureAsset {
  image: string;
  mask: string;
  footRatio: number;
  headRatio: number;
}

export interface AminoFillLayout {
  ratio: number;
  headTopPct: number;
  footBottomPct: number;
  bodyHeightPct: number;
  fillTopPct: number;
  fillHeightPct: number;
  clipTopInBodyPct: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function averageStatueLevel(levels: StatueLevels): number {
  let sum = 0;
  for (const group of MUSCLE_GROUPS) {
    sum += clamp(levels[group], 0, 100);
  }
  return sum / MUSCLE_GROUPS.length;
}

/** 일곱 부위 평균값에 가장 가까운 6단계(0, 20, 40, 60, 80, 100)를 고른다. */
export function pickMiniStep(levels: StatueLevels): MiniStep {
  const avg = averageStatueLevel(levels);
  const rounded = Math.round(avg / 20) * 20;
  return clamp(rounded, 0, 100) as MiniStep;
}

/** 저장된 내 석상 그림과 현재 부위별 값의 차이가 모두 8 이하일 때만 내 그림을 쓴다. */
export function shouldUseCustomMini(
  savedLevels: StatueLevels,
  currentLevels: StatueLevels,
  maxDiff = CUSTOM_MINI_DIFF_LIMIT,
): boolean {
  for (const group of MUSCLE_GROUPS) {
    if (Math.abs(currentLevels[group] - savedLevels[group]) > maxDiff) {
      return false;
    }
  }
  return true;
}

/** 발바닥(0g)~머리 끝(가득) 범위를 기준으로 수위 위치(%)를 계산한다. */
export function computeAminoFillLayout(
  poolG: number,
  maxG: number,
  headRatio: number,
  footRatio: number,
): AminoFillLayout {
  const ratio = maxG > 0 ? clamp(poolG / maxG, 0, 1) : 0;
  const foot = clamp(footRatio, 0.05, 1);
  const head = clamp(headRatio, 0, Math.max(0, foot - 0.05));
  const span = foot - head;
  const fillHeight = span * ratio;
  const fillTop = foot - fillHeight;
  return {
    ratio,
    headTopPct: head * 100,
    footBottomPct: foot * 100,
    bodyHeightPct: span * 100,
    fillTopPct: fillTop * 100,
    fillHeightPct: fillHeight * 100,
    clipTopInBodyPct: (1 - ratio) * 100,
  };
}

export function miniAccountKey(userId: string | null | undefined, figure: BodyFigure = 'male'): string {
  return `${userId || 'local'}:${figure}`;
}
