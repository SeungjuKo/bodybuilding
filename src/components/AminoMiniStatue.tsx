import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BodyFigure } from '../data/bodyFigure';
import { muscleGrowth } from '../domain/muscleGrowth';
import type { Snapshot } from '../domain/types';
import { FIGURE_CATALOG } from '../statue/figureCatalog';
import { MUSCLE_GROUPS, statueLevels } from '../statue/history';
import { loadMiniStatue } from '../statue/miniCache';
import { buildMiniCompositeBuffers, renderMiniFrame, type MiniCompositeBuffers } from '../statue/miniCanvas';
import { pickMiniStep, shouldUseCustomMini } from '../statue/miniRules';

export interface AminoMiniStatueProps {
  figureKey: BodyFigure;
  poolG: number;
  maxG: number;
  low: boolean;
  snap: Snapshot;
  today: string;
  userId: string | null | undefined;
  onReadyChange: (ready: boolean) => void;
}

interface LoadedAssetImages {
  key: string;
  isCustom: boolean;
  imageUrl: string;
  imageEl: HTMLImageElement;
  maskEl: HTMLImageElement;
  footRatio: number;
  headRatio: number;
}

function decodeImageUrl(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function fetchImageUrl(url: string, signal: AbortSignal, objectUrls: string[]): Promise<{ url: string; el: HTMLImageElement } | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (signal.aborted || blob.size === 0) return null;
    const objUrl = URL.createObjectURL(blob);
    // 만들자마자 맡겨야 도중에 화면이 닫혀도 함께 정리된다
    objectUrls.push(objUrl);
    const el = await decodeImageUrl(objUrl);
    return el && !signal.aborted ? { url: objUrl, el } : null;
  } catch {
    return null;
  }
}

export function AminoMiniStatue({
  figureKey,
  poolG,
  maxG,
  low,
  snap,
  today,
  userId,
  onReadyChange,
}: AminoMiniStatueProps) {
  const currentLevels = useMemo(() => statueLevels(muscleGrowth(snap, today)), [snap, today]);
  const levelsKey = MUSCLE_GROUPS.map((group) => currentLevels[group].toFixed(2)).join(',');
  const latestLevels = useMemo(() => currentLevels, [levelsKey]);

  const [loaded, setLoaded] = useState<LoadedAssetImages | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animatedRatioRef = useRef<number | null>(null);
  const rafRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const objectUrls: string[] = [];
    const fallbackStep = pickMiniStep(latestLevels);
    const fallbackAsset = FIGURE_CATALOG[figureKey][fallbackStep];

    const resolveVisual = async () => {
      const saved = await loadMiniStatue(userId, figureKey);
      if (controller.signal.aborted) return;

      if (saved && shouldUseCustomMini(saved.levels, latestLevels)) {
        const customImageUrl = URL.createObjectURL(saved.image);
        const customMaskUrl = URL.createObjectURL(saved.mask);
        objectUrls.push(customImageUrl, customMaskUrl);
        const [imgEl, maskEl] = await Promise.all([
          decodeImageUrl(customImageUrl),
          decodeImageUrl(customMaskUrl),
        ]);
        if (controller.signal.aborted) return;
        if (imgEl && maskEl) {
          setLoaded({
            key: `custom:${saved.accountKey}:${saved.savedAt}`,
            isCustom: true,
            imageUrl: customImageUrl,
            imageEl: imgEl,
            maskEl,
            footRatio: saved.footRatio,
            headRatio: saved.headRatio,
          });
          return;
        }
      }

      const [imgRes, maskRes] = await Promise.all([
        fetchImageUrl(fallbackAsset.image, controller.signal, objectUrls),
        fetchImageUrl(fallbackAsset.mask, controller.signal, objectUrls),
      ]);
      if (controller.signal.aborted) return;

      if (imgRes && maskRes) {
        setLoaded({
          key: `preset:${figureKey}:${fallbackStep}`,
          isCustom: false,
          imageUrl: imgRes.url,
          imageEl: imgRes.el,
          maskEl: maskRes.el,
          footRatio: fallbackAsset.footRatio,
          headRatio: fallbackAsset.headRatio,
        });
      } else {
        setLoaded(null);
      }
    };

    void resolveVisual();

    return () => {
      controller.abort();
      for (const url of objectUrls) URL.revokeObjectURL(url);
    };
  }, [figureKey, latestLevels, userId]);

  const buffers: MiniCompositeBuffers | null = useMemo(() => {
    if (!loaded) return null;
    try {
      return buildMiniCompositeBuffers(loaded.imageEl, loaded.maskEl, loaded.headRatio, loaded.footRatio, low);
    } catch {
      return null;
    }
  }, [loaded, low]);

  // 그림을 다 만든 뒤에만 SVG 사람을 치운다. 계정이 바뀌어 새로 열리면 그리기 전에 되돌린다
  useLayoutEffect(() => {
    onReadyChange(buffers !== null);
    return () => onReadyChange(false);
  }, [buffers, onReadyChange]);

  const targetRatio = maxG > 0 ? Math.max(0, Math.min(1, poolG / maxG)) : 0;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !buffers || !loaded) return;

    cancelAnimationFrame(rafRef.current);
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const prevRatio = animatedRatioRef.current;

    if (reduced || prevRatio === null || Math.abs(targetRatio - prevRatio) < 0.0005) {
      animatedRatioRef.current = targetRatio;
      renderMiniFrame(canvas, buffers, targetRatio);
      return;
    }

    const startRatio = prevRatio;
    const startTime = performance.now();
    const duration = 380;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const currentRatio = startRatio + (targetRatio - startRatio) * eased;
      animatedRatioRef.current = currentRatio;
      renderMiniFrame(canvas, buffers, currentRatio);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [buffers, loaded, targetRatio]);

  if (!loaded || !buffers) return null;

  return (
    <div className="amino-niche" data-mini-source={loaded.isCustom ? 'custom' : 'preset'} data-mini-key={loaded.key}>
      <div className="amino-statue-frame">
        <div className="amino-foot-shadow" aria-hidden="true" />
        <canvas
          ref={canvasRef}
          className="amino-statue-canvas"
          width={buffers.width}
          height={buffers.height}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
