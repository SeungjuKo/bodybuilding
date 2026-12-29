// Adapted from morphicons (Copyright (c) 2026 Guillermo, MIT License).
import { allocOutputs, interpPolar } from './interpolate';
import { iconToCubics } from './normalize';
import { buildPlan, type MorphPlan } from './plan';
import { resamplePath } from './resample';
import { cubicsToPathD, serialize } from './serialize';
import { SPRING_PRESETS, Spring } from './spring';
import type { IconNode, Sampled } from './types';

export type MorphIconName = 'copy' | 'save' | 'share' | 'check';

const ICON_NODES: Record<MorphIconName, IconNode> = {
  copy: [
    ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
    ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
  ],
  save: [
    ['path', { d: 'M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z' }],
    ['path', { d: 'M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7' }],
    ['path', { d: 'M7 3v4a1 1 0 0 0 1 1h7' }],
  ],
  share: [
    ['path', { d: 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7' }],
    ['path', { d: 'M16 6l-4-4-4 4' }],
    ['path', { d: 'M12 2v13' }],
  ],
  check: [['path', { d: 'M4.5 12.75l5 5 10-11' }]],
};

const RESAMPLE_N = 64;
const canonicalCache = new Map<MorphIconName, string>();
const sampledCache = new Map<MorphIconName, Sampled[]>();
const pairPlanCache = new Map<string, MorphPlan>();

export function getCanonicalPath(name: MorphIconName): string {
  let d = canonicalCache.get(name);
  if (!d) {
    d = cubicsToPathD(iconToCubics(ICON_NODES[name]));
    canonicalCache.set(name, d);
  }
  return d;
}

export function getSampledIcon(name: MorphIconName): Sampled[] {
  let sampled = sampledCache.get(name);
  if (!sampled) {
    sampled = iconToCubics(ICON_NODES[name]).map((c) => ({
      pts: resamplePath(c, RESAMPLE_N),
      closed: c.closed,
    }));
    sampledCache.set(name, sampled);
  }
  return sampled;
}

export function getIconMorphPlan(from: MorphIconName, to: MorphIconName): MorphPlan {
  const key = `${from}->${to}`;
  let plan = pairPlanCache.get(key);
  if (!plan) {
    plan = buildPlan(getSampledIcon(from), getSampledIcon(to));
    pairPlanCache.set(key, plan);
  }
  return plan;
}

export interface MorphDriver {
  readonly current: MorphIconName;
  readonly isAnimating: boolean;
  morphTo(next: MorphIconName, reduceMotion?: boolean): void;
  step(dtSec: number): { d: string; done: boolean };
  snapshotSampled(): Sampled[];
}

/**
 * 중간 프레임 중단·재시작(속도 유지)을 지원하는 순수 SVG path 변형 드라이버.
 * DOM과 분리되어 있어 단위 테스트로 프레임 보간과 중간 전환을 직접 검증할 수 있다.
 */
export function createMorphDriver(initial: MorphIconName): MorphDriver {
  let current: MorphIconName = initial;
  let activePlan: MorphPlan | null = null;
  let outBufs: Float64Array[] | null = null;
  let closedFlags: boolean[] = [];
  const spring = new Spring();
  spring.config(SPRING_PRESETS.snappy.k, SPRING_PRESETS.snappy.c);

  const snapshotSampled = (): Sampled[] => {
    if (activePlan && outBufs) {
      return outBufs.map((pts, idx) => ({
        pts: Float64Array.from(pts),
        closed: activePlan!.items[idx].closed,
      }));
    }
    return getSampledIcon(current);
  };

  return {
    get current() {
      return current;
    },
    get isAnimating() {
      return activePlan !== null;
    },
    snapshotSampled,
    morphTo(next: MorphIconName, reduceMotion = false) {
      if (next === current && activePlan === null) return;
      if (reduceMotion) {
        current = next;
        activePlan = null;
        outBufs = null;
        closedFlags = [];
        spring.x = 1;
        spring.v = 0;
        return;
      }
      const plan =
        activePlan === null
          ? getIconMorphPlan(current, next)
          : buildPlan(snapshotSampled(), getSampledIcon(next));
      current = next;
      activePlan = plan;
      outBufs = allocOutputs(plan);
      closedFlags = plan.items.map((it) => it.closed);
      spring.start();
    },
    step(dtSec: number) {
      if (!activePlan || !outBufs) {
        return { d: getCanonicalPath(current), done: true };
      }
      const done = spring.step(Math.min(0.05, Math.max(0.001, dtSec)));
      if (done) {
        activePlan = null;
        outBufs = null;
        closedFlags = [];
        return { d: getCanonicalPath(current), done: true };
      }
      interpPolar(activePlan, spring.x, outBufs);
      return { d: serialize(outBufs, closedFlags), done: false };
    },
  };
}
