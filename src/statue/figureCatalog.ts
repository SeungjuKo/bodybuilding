import type { BodyFigure } from '../data/bodyFigure';
import { MINI_STEPS, type MiniFigureAsset, type MiniStep } from './miniRules';

export type FigureCatalogEntry =
  | {
      kind: 'mini';
      steps: Record<MiniStep, MiniFigureAsset>;
    }
  | {
      kind: 'svg';
    };

const MALE_FOOT_RATIO = 0.9219;
const MALE_HEAD_RATIO = 0.0453;

function buildMaleSteps(): Record<MiniStep, MiniFigureAsset> {
  return Object.fromEntries(
    MINI_STEPS.map((step) => [
      step,
      {
        image: `/statue/mini/male-${step}.webp`,
        mask: `/statue/mini/male-${step}-mask.webp`,
        footRatio: MALE_FOOT_RATIO,
        headRatio: MALE_HEAD_RATIO,
      },
    ]),
  ) as Record<MiniStep, MiniFigureAsset>;
}

/** 남녀 아미노풀 그림을 한 표에서 고른다. 여자 캐릭터가 준비되면 female 항목만 mini로 바꾼다. */
export const FIGURE_CATALOG: Record<BodyFigure, FigureCatalogEntry> = {
  male: {
    kind: 'mini',
    steps: buildMaleSteps(),
  },
  female: {
    kind: 'svg',
  },
};
