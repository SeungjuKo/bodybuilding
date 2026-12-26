import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../data/store';
import { AMINO_ALERT_G, AMINO_MAX, aminoPoolAt, foodIntakeAt } from '../domain/aminoPool';
import type { AminoIntake, AminoState } from '../domain/aminoPool';

const DAY_MS = 24 * 60 * 60 * 1000;
const SILHOUETTE = [
  'M30 0a9 9 0 1 0 0 18a9 9 0 1 0 0 -18Z',
  'M22 21Q30 19 38 21Q43 22 45 28L54 51Q56 57 51 59Q47 60 45 55L38 38',
  'L39 58L38 95Q38 100 34 100Q30 100 30 95L29 65L27 95Q27 100 23 100',
  'Q19 100 19 95L19 58L21 38L14 55Q12 60 8 59Q4 57 6 52L15 28Q17 22 22 21Z',
].join(' ');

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

export function useAminoIntakes() {
  const { snap } = useStore();
  return useMemo(() => {
    const dates = new Map(snap.dailies.map((day) => [day.id, day.localDate]));
    const intakes: AminoIntake[] = [];
    for (const food of snap.foods) {
      if (food.proteinG <= 0) continue;
      const dailyDate = dates.get(food.dailyId);
      const at = dailyDate && foodIntakeAt(food.eatenAt, food.createdAt, dailyDate);
      if (at) intakes.push({ at, proteinG: food.proteinG });
    }
    return intakes;
  }, [snap.dailies, snap.foods]);
}

export function useAminoClock() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return Date.now();
}

export function AminoPool({ className }: { className?: string }) {
  const clipId = useId();
  const { base } = useStore();
  const now = useAminoClock();
  const intakes = useAminoIntakes().filter(({ at }) => {
    const time = Date.parse(at);
    return time >= now - DAY_MS && time <= now;
  });
  const state = aminoPoolAt(intakes, new Date(now));
  const grams = Math.round(state.poolG * 10) / 10;
  const height = (state.poolG / AMINO_MAX) * 100;
  const low = state.poolG <= AMINO_ALERT_G;
  const yellow = ((50 - state.poolG) / (50 - AMINO_ALERT_G)) * 100;
  const fill = low
    ? 'var(--red-bar)'
    : state.poolG >= 50
      ? 'var(--clay-btn)'
      : `color-mix(in srgb, var(--mustard) ${yellow}%, var(--clay-btn))`;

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
      <svg className="amino-figure" viewBox="-1 -1 62 102" role="img" aria-label={`아미노풀 ${grams}g / ${AMINO_MAX}g`}>
        <defs><clipPath id={clipId}><path d={SILHOUETTE} /></clipPath></defs>
        <path d={SILHOUETTE} fill="var(--groove)" stroke={low ? 'var(--red)' : 'var(--muted)'} strokeWidth="1.3" />
        <rect x="0" y={100 - height} width="60" height={height} fill={fill} clipPath={`url(#${clipId})`} />
      </svg>
    </section>
  );
}
