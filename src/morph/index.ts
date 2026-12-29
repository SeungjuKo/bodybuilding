// Adapted from morphicons (Copyright (c) 2026 Guillermo, MIT License).
import { MORPH_STATIC_PATHS, type MorphIconName } from '../components/morphPaths';
import { allocOutputs, interpPolar } from './interpolate';
import { parseCubicPaths } from './parse';
import { buildPlan, type MorphPlan } from './plan';
import { resamplePath } from './resample';
import { serialize } from './serialize';
import { Spring } from './spring';
import type { Sampled } from './types';

export type { MorphIconName };

const RESAMPLE_N = 64;
const sampledCache = new Map<MorphIconName, Sampled[]>();
const pairPlanCache = new Map<string, MorphPlan>();

export function getCanonicalPath(name: MorphIconName): string {
  return MORPH_STATIC_PATHS[name];
}

function getSampledIcon(name: MorphIconName): Sampled[] {
  let sampled = sampledCache.get(name);
  if (!sampled) {
    sampled = parseCubicPaths(MORPH_STATIC_PATHS[name]).map((c) => ({
      pts: resamplePath(c, RESAMPLE_N),
      closed: c.closed,
    }));
    sampledCache.set(name, sampled);
  }
  return sampled;
}

function getIconMorphPlan(from: MorphIconName, to: MorphIconName): MorphPlan {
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
 */
export function createMorphDriver(initial: MorphIconName): MorphDriver {
  let current: MorphIconName = initial;
  let activePlan: MorphPlan | null = null;
  let outBufs: Float64Array[] | null = null;
  let closedFlags: boolean[] = [];
  const spring = new Spring();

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
