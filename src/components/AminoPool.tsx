import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { readBodyFigure, type BodyFigure } from '../data/bodyFigure';
import { useAminoIntakes } from '../data/selectors';
import { useStore } from '../data/store';
import { AMINO_ALERT_G, AMINO_MAX, aminoPoolAt, type AminoState } from '../domain/aminoPool';
import { muscleGrowth } from '../domain/muscleGrowth';
import { FIGURE_CATALOG } from '../statue/figureCatalog';
import { MUSCLE_GROUPS, statueLevels } from '../statue/history';
import { loadMiniStatue } from '../statue/miniCache';
import { computeAminoFillLayout, pickMiniStep, shouldUseCustomMini } from '../statue/miniRules';

const DAY_MS = 24 * 60 * 60 * 1000;
// 정면을 보고 선 몸. 머리는 따로 그려 목과 겹친다
const FIGURES = {
  male: {
    body: [
      'M50 17C54 17 55.2 20 55.4 24.6C56.2 28.6 61 30 66 31C73 32.4 78.2 36.8 79.2 43.4C79.8 47.4 81.6 50.4 82.6 54.6',
      'C83.4 58 83.4 61 84.8 64.4C86.6 68.8 87.4 73.4 88.2 78.2C89.8 81 90 85 88.4 88C87 90.2 84.4 89.8 83.6 87.2',
      'C82.8 84.8 83.2 82 82.4 79.6C79.8 76 77.4 71.8 76.4 67C75.8 63.8 74 61.6 72.8 58.6C71.6 55.6 71 52.6 70 49.4',
      'C69.6 55 67.4 60.6 65.4 65.4C64 69 63.2 72.2 63.6 75.8C64.6 79.6 66.4 83.4 66.8 88C67.4 95 66.4 101.6 64.8 108',
      'C63.8 112 63.8 115 64.6 118.6C66 124.4 65.4 130.2 63.6 135.6C62.4 139.4 61.8 143.2 61.8 146.8',
      'C63 149 66 150.6 66.8 152.8C67.2 154.6 65.8 155.4 63.8 155.4C63.8 155.4 58.2 155.4 58.2 155.4',
      'C56.2 155.4 55.4 154 55.6 152C56 147.6 55.6 143.4 54.8 139C53.6 133 53.2 126.6 53.8 120.4',
      'C54.2 116.8 54.2 113.6 53.6 110C52.6 103.6 51.4 97.4 50 90.6C48.6 97.4 47.4 103.6 46.4 110',
      'C45.8 113.6 45.8 116.8 46.2 120.4C46.8 126.6 46.4 133 45.2 139C44.4 143.4 44 147.6 44.4 152',
      'C44.6 154 43.8 155.4 41.8 155.4C41.8 155.4 36.2 155.4 36.2 155.4C34.2 155.4 32.8 154.6 33.2 152.8',
      'C34 150.6 37 149 38.2 146.8C38.2 143.2 37.6 139.4 36.4 135.6C34.6 130.2 34 124.4 35.4 118.6C36.2 115 36.2 112 35.2 108',
      'C33.6 101.6 32.6 95 33.2 88C33.6 83.4 35.4 79.6 36.4 75.8C36.8 72.2 36 69 34.6 65.4C32.6 60.6 30.4 55 30 49.4',
      'C29 52.6 28.4 55.6 27.2 58.6C26 61.6 24.2 63.8 23.6 67C22.6 71.8 20.2 76 17.6 79.6C16.8 82 17.2 84.8 16.4 87.2',
      'C15.6 89.8 13 90.2 11.6 88C10 85 10.2 81 11.8 78.2C12.6 73.4 13.4 68.8 15.2 64.4C16.6 61 16.6 58 17.4 54.6',
      'C18.4 50.4 20.2 47.4 20.8 43.4C21.8 36.8 27 32.4 34 31C39 30 43.8 28.6 44.6 24.6C44.8 20 46 17 50 17Z',
    ].join(''),
    head: 'M50 3.4C54.8 3.4 57.4 7 57.2 12C57 17 54 21.6 50 21.6C46 21.6 43 17 42.8 12C42.6 7 45.2 3.4 50 3.4Z',
    muscle: 'M33.5 50C37.5 55.4 45 55.6 50 51.6C55 55.6 62.5 55.4 66.5 50M50 38V51.6M50 57V76M44 63.4H56M44.4 70H55.6',
  },
  female: {
    body: [
      'M50 18C53 18 53.6 20.6 53.8 25C54.6 28.6 58 30 62.4 31.2C67.4 32.4 70.8 35.6 71.4 41C71.8 45 73 48.4 73.8 52.4',
      'C74.6 56 74.6 59 75.8 62.6C77.4 67.4 78.4 72.4 79.6 77.6C81 80.4 81.2 84 79.8 86.8C78.6 88.8 76.4 88.2 75.6 85.8',
      'C74.8 83.4 75 81 74.2 78.6C72 74.6 70 70 69 65C68.4 61.8 67.2 59.4 66.4 56.4C65.6 53.4 65.2 50.4 64.6 47.4',
      'C64.4 52.6 62.6 57.4 60.8 62C59.8 65 59.6 68 60.6 71.4C62.2 76 64.8 80.4 65.4 86.6C66 94 64.8 101 63.4 107.6',
      'C62.4 111.6 62.4 114.8 63 118.4C64 124 63.4 130 62.2 135.6C61 139.4 60.4 143.2 60.4 146.8',
      'C61.4 149 64.4 150.6 65.2 152.8C65.6 154.6 64.2 155.4 62.2 155.4C62.2 155.4 57.4 155.4 57.4 155.4',
      'C55.4 155.4 54.6 154 54.8 152C55.2 147.6 54.8 143.4 54 139C52.8 133 52.4 126.6 53 120.4C53.4 116.8 53.2 113.6 52.6 110',
      'C51.8 103.6 50.8 98 50 92C49.2 98 48.2 103.6 47.4 110C46.8 113.6 46.6 116.8 47 120.4C47.6 126.6 47.2 133 46 139',
      'C45.2 143.4 44.8 147.6 45.2 152C45.4 154 44.6 155.4 42.6 155.4C42.6 155.4 37.8 155.4 37.8 155.4',
      'C35.8 155.4 34.4 154.6 34.8 152.8C35.6 150.6 38.6 149 39.6 146.8C39.6 143.2 39 139.4 37.8 135.6',
      'C36.6 130 36 124 37 118.4C37.6 114.8 37.6 111.6 36.6 107.6C35.2 101 34 94 34.6 86.6C35.2 80.4 37.8 76 39.4 71.4',
      'C40.4 68 40.2 65 39.2 62C37.4 57.4 35.6 52.6 35.4 47.4C34.8 50.4 34.4 53.4 33.6 56.4C32.8 59.4 31.6 61.8 31 65',
      'C30 70 28 74.6 25.8 78.6C25 81 25.2 83.4 24.4 85.8C23.6 88.2 21.4 88.8 20.2 86.8C18.8 84 19 80.4 20.4 77.6',
      'C21.6 72.4 22.6 67.4 24.2 62.6C25.4 59 25.4 56 26.2 52.4C27 48.4 28.2 45 28.6 41C29.2 35.6 32.6 32.4 37.6 31.2',
      'C42 30 45.4 28.6 46.2 25C46.4 20.6 47 18 50 18Z',
    ].join(''),
    head: 'M50 6.6C54.8 6.6 57 9.6 56.8 13.6C56.6 18 53.6 22.4 50 22.4C46.4 22.4 43.4 18 43.2 13.6C43 9.6 45.2 6.6 50 6.6ZM50 1.6C53 1.6 54.6 3.4 54.6 5.4C54.6 7.6 52.8 9 50 9C47.2 9 45.4 7.6 45.4 5.4C45.4 3.4 47 1.6 50 1.6Z',
    muscle: 'M37 49C40.5 54.4 46.4 54.4 50 51C53.6 54.4 59.5 54.4 63 49M50 57V76',
  },
};
const FIG_TOP = 2;
const FIG_H = 153.4;

interface ResolvedMiniVisual {
  key: string;
  imageUrl: string;
  maskUrl: string;
  footRatio: number;
  headRatio: number;
  isCustom: boolean;
}

function statusText({ poolG, emptyAt, alertAt }: AminoState, now: number) {
  if (poolG <= 0) return '비었어요 — AMPK 활성 상태';
  if (poolG <= AMINO_ALERT_G && emptyAt) {
    const minutes = Math.max(1, Math.ceil((Date.parse(emptyAt) - now) / 60_000));
    return `단백질 충전 타이밍! ${minutes}분 안에 mTOR가 꺼져요`;
  }
  if (!alertAt) return '';
  const minutes = Math.max(1, Math.ceil((Date.parse(alertAt) - now) / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const duration = [hours && `${hours}시간`, rest && `${rest}분`].filter(Boolean).join(' ');
  return `약 ${duration} 뒤 충전 타이밍`;
}

export function useAminoClock() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return Date.now();
}

function preloadObjectUrl(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0);
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

async function fetchBlobUrl(url: string, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (signal.aborted || blob.size === 0) return null;
    const objUrl = URL.createObjectURL(blob);
    const decoded = await preloadObjectUrl(objUrl);
    if (!decoded || signal.aborted) {
      URL.revokeObjectURL(objUrl);
      return null;
    }
    return objUrl;
  } catch {
    return null;
  }
}

function FallbackSvg({
  figureKey,
  poolG,
  low,
  grams,
}: {
  figureKey: BodyFigure;
  poolG: number;
  low: boolean;
  grams: number;
}) {
  const id = useId();
  const figure = FIGURES[figureKey];
  const height = Math.min(1, poolG / AMINO_MAX) * FIG_H;
  const surface = FIG_TOP + FIG_H - height;

  return (
    <svg className="amino-figure" viewBox="7 0 86 160" role="img" aria-label={`아미노풀 ${grams}g / ${AMINO_MAX}g`}>
      <defs>
        <g id={`${id}f`}><path d={figure.body} /><path d={figure.head} /></g>
        <clipPath id={`${id}c`}><path d={figure.body} /><path d={figure.head} /></clipPath>
        <filter id={`${id}b`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.8" /></filter>
        <linearGradient id={`${id}a`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="155" y2="2">
          <stop offset="0" stopColor="#FAF2DC" />
          <stop offset="0.36" stopColor="#F3B368" />
          <stop offset="0.68" stopColor="#DB793A" />
          <stop offset="1" stopColor="#A04220" />
        </linearGradient>
        <linearGradient id={`${id}g`} x1="0" x2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0.26" />
          <stop offset="0.36" stopColor="#FFF" stopOpacity="0.16" />
          <stop offset="0.62" stopColor="#FFF" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.2" />
        </linearGradient>
      </defs>
      <use href={`#${id}f`} fill="var(--groove-rim-hi)" transform="translate(1.1 1.2)" />
      <use href={`#${id}f`} fill="var(--groove-rim-lo)" transform="translate(-0.9 -0.9)" />
      <g clipPath={`url(#${id}c)`}>
        <rect x="0" y="0" width="100" height="160" fill="var(--groove-deep)" />
        <use href={`#${id}f`} fill="var(--groove)" opacity="0.85" transform="translate(2.6 2.8)" filter={`url(#${id}b)`} />
        {height > 0 && (
          <g>
            <rect x="0" y={surface} width="100" height="160" fill={low ? 'var(--red-bar)' : `url(#${id}a)`} />
            <rect x="0" y={surface} width="100" height="160" fill={`url(#${id}g)`} />
            <rect x="0" y={surface} width="100" height="1.6" fill="#FFF" opacity="0.42" />
          </g>
        )}
        <g className="amino-muscle" fill="none" strokeLinecap="round" strokeWidth="1.1">
          <path d={figure.muscle} />
        </g>
        <use href={`#${id}f`} fill="none" stroke="var(--groove-rim-lo)" strokeWidth="4.4" opacity="0.8" transform="translate(-0.6 -0.6)" filter={`url(#${id}b)`} />
      </g>
    </svg>
  );
}

export function AminoPool({ className }: { className?: string }) {
  const { base, readOnly, snap, today, userId } = useStore();
  const now = useAminoClock();
  const intakes = useAminoIntakes().filter(({ at }) => {
    const time = Date.parse(at);
    return time >= now - DAY_MS && time <= now;
  });
  const state = aminoPoolAt(intakes, new Date(now));
  const grams = Math.round(state.poolG * 10) / 10;
  const low = state.poolG <= AMINO_ALERT_G;
  const figureKey = readBodyFigure();
  const catalogEntry = readOnly ? { kind: 'svg' as const } : FIGURE_CATALOG[figureKey];

  const currentLevels = useMemo(() => {
    if (catalogEntry.kind !== 'mini') return null;
    return statueLevels(muscleGrowth(snap, today));
  }, [catalogEntry.kind, snap, today]);

  const levelsKey = currentLevels
    ? MUSCLE_GROUPS.map((group) => currentLevels[group].toFixed(2)).join(',')
    : '';
  const latestLevels = useMemo(() => currentLevels, [levelsKey]);

  const [mini, setMini] = useState<ResolvedMiniVisual | null>(null);

  useEffect(() => {
    if (catalogEntry.kind !== 'mini' || !latestLevels) {
      setMini(null);
      return;
    }

    const controller = new AbortController();
    const objectUrls: string[] = [];
    const fallbackStep = pickMiniStep(latestLevels);
    const fallbackAsset = catalogEntry.steps[fallbackStep];

    const resolveVisual = async () => {
      const saved = await loadMiniStatue(userId, figureKey);
      if (controller.signal.aborted) return;

      if (saved && shouldUseCustomMini(saved.levels, latestLevels)) {
        const customImageUrl = URL.createObjectURL(saved.image);
        const customMaskUrl = URL.createObjectURL(saved.mask);
        objectUrls.push(customImageUrl, customMaskUrl);
        const [okImg, okMask] = await Promise.all([
          preloadObjectUrl(customImageUrl),
          preloadObjectUrl(customMaskUrl),
        ]);
        if (controller.signal.aborted) return;
        if (okImg && okMask) {
          setMini({
            key: `custom:${saved.accountKey}:${saved.savedAt}`,
            imageUrl: customImageUrl,
            maskUrl: customMaskUrl,
            footRatio: saved.footRatio,
            headRatio: saved.headRatio,
            isCustom: true,
          });
          return;
        }
      }

      const [imgUrl, maskUrl] = await Promise.all([
        fetchBlobUrl(fallbackAsset.image, controller.signal),
        fetchBlobUrl(fallbackAsset.mask, controller.signal),
      ]);
      if (imgUrl) objectUrls.push(imgUrl);
      if (maskUrl) objectUrls.push(maskUrl);
      if (controller.signal.aborted) return;

      if (imgUrl && maskUrl) {
        setMini({
          key: `preset:${figureKey}:${fallbackStep}`,
          imageUrl: imgUrl,
          maskUrl,
          footRatio: fallbackAsset.footRatio,
          headRatio: fallbackAsset.headRatio,
          isCustom: false,
        });
      } else {
        setMini(null);
      }
    };

    void resolveVisual();

    return () => {
      controller.abort();
      for (const url of objectUrls) URL.revokeObjectURL(url);
    };
  }, [catalogEntry, figureKey, latestLevels, userId]);

  const fillLayout = mini
    ? computeAminoFillLayout(state.poolG, AMINO_MAX, mini.headRatio, mini.footRatio)
    : null;

  const maskStyle = mini
    ? ({
        WebkitMaskImage: `url(${mini.maskUrl})`,
        maskImage: `url(${mini.maskUrl})`,
      } as CSSProperties)
    : undefined;

  const wallShadowStyle = mini
    ? ({
        WebkitMaskImage: `url(${mini.imageUrl})`,
        maskImage: `url(${mini.imageUrl})`,
      } as CSSProperties)
    : undefined;

  const bodyFillStyle = fillLayout
    ? ({
        top: `${fillLayout.headTopPct.toFixed(3)}%`,
        height: `${fillLayout.bodyHeightPct.toFixed(3)}%`,
        '--amino-clip-top': `${fillLayout.clipTopInBodyPct.toFixed(3)}%`,
        '--amino-surface-top': `${fillLayout.clipTopInBodyPct.toFixed(3)}%`,
      } as CSSProperties)
    : undefined;

  const emptyClass = state.poolG <= 0 ? ' is-empty' : '';

  const visualContent = mini && fillLayout ? (
    <div className="amino-niche" data-mini-source={mini.isCustom ? 'custom' : 'preset'} data-mini-key={mini.key}>
      <div className="amino-statue-frame">
        <div className="amino-wall-shadow" style={wallShadowStyle} aria-hidden="true" />
        <div className="amino-foot-shadow" aria-hidden="true" />
        <div className="amino-statue-isolate">
          <img className="amino-statue-img" src={mini.imageUrl} alt="" aria-hidden="true" decoding="async" />
          <div className="amino-mask-layer" style={maskStyle} aria-hidden="true">
            <div className="amino-body-bounds" style={bodyFillStyle}>
              <div className={`amino-fill-tint${emptyClass}`} />
              <div className={`amino-fill-glow${emptyClass}`} />
              <div className={`amino-surface-line${emptyClass}`} />
            </div>
          </div>
        </div>
      </div>
    </div>
  ) : (
    <div className="amino-figure-slot">
      <FallbackSvg figureKey={figureKey} poolG={state.poolG} low={low} grams={grams} />
    </div>
  );

  return (
    <section className={`flat-panel amino-pool${low ? ' amino-low' : ''}${className ? ` ${className}` : ''}`} aria-label="아미노풀">
      <div className="amino-info">
        <h2>아미노풀</h2>
        <div className="diet-big" aria-hidden="true">
          <b className="serif num">{grams}g</b><span>/ {AMINO_MAX}g</span>
        </div>
        <p className="amino-status">{statusText(state, now)}</p>
        <Link to={`${base}/amino-guide`} className="amino-guide-link" data-tactile="flat">계산 방법과 근거</Link>
      </div>
      {readOnly ? (
        visualContent
      ) : (
        <Link
          to="/statue"
          className="amino-statue-link"
          aria-label={`아미노풀 ${grams}g / ${AMINO_MAX}g · 내 석상 보기`}
        >
          {visualContent}
        </Link>
      )}
    </section>
  );
}
