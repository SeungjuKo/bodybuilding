import type { BodyFigure } from '../data/bodyFigure';
import { MINI_STEPS, type MiniFigureAsset, type MiniStep } from './miniRules';

type Ratios = readonly [head: number, foot: number];

function buildSteps(path: string, ratios: (step: MiniStep) => Ratios): Record<MiniStep, MiniFigureAsset> {
  return Object.fromEntries(MINI_STEPS.map((step) => {
    const [headRatio, footRatio] = ratios(step);
    return [step, { image: `${path}-${step}.webp`, mask: `${path}-${step}-mask.webp`, footRatio, headRatio }];
  })) as Record<MiniStep, MiniFigureAsset>;
}

const FEMALE_RATIOS: Record<MiniStep, Ratios> = {
  0: [0.1016, 0.9125],
  20: [0.1000, 0.9125],
  40: [0.0984, 0.9125],
  60: [0.0953, 0.9125],
  80: [0.1031, 0.9125],
  100: [0.1000, 0.9125],
};

/** 남녀 아미노풀 그림을 한 표에서 고른다. 수치는 scripts/make-mini-statues.mjs가 잰 값이다. */
export const FIGURE_CATALOG: Record<BodyFigure, Record<MiniStep, MiniFigureAsset>> = {
  male: buildSteps('/statue/mini/male', () => [0.0453, 0.9219]),
  female: buildSteps('/heroine/mini/female', (step) => FEMALE_RATIOS[step]),
};
