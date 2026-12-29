// Adapted from morphicons (Copyright (c) 2026 Guillermo, MIT License).
/* Correspondence and alignment via closed-form 2D Procrustes. */

import type { Sampled } from './types';

const LEN_WEIGHT = 0.35;
const LAMBDA = 0.05;
const GLOBAL_EPS = 5e-3;

interface Similarity {
  theta: number;
  sigma: number;
  res: number;
}

export interface PlanItem {
  a: Float64Array;
  aC: Float64Array;
  bT: Float64Array;
  bO: Float64Array;
  ca: readonly [number, number];
  cb: readonly [number, number];
  theta: number;
  lnSigma: number;
  closed: boolean;
  block: {
    off: readonly [number, number];
    drift: readonly [number, number];
  } | null;
}

export interface MorphPlan {
  items: PlanItem[];
  n: number;
}

function centroid(p: Float64Array): [number, number] {
  const n = p.length / 2;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += p[2 * i];
    cy += p[2 * i + 1];
  }
  return [cx / n, cy / n];
}

function polyLen(p: Float64Array): number {
  const n = p.length / 2;
  let L = 0;
  for (let i = 1; i < n; i++)
    L += Math.hypot(p[2 * i] - p[2 * i - 2], p[2 * i + 1] - p[2 * i - 1]);
  return L;
}

function reversePts(p: Float64Array): Float64Array {
  const n = p.length / 2;
  const out = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    out[2 * i] = p[2 * (n - 1 - i)];
    out[2 * i + 1] = p[2 * (n - 1 - i) + 1];
  }
  return out;
}

function rotatePts(p: Float64Array, off: number): Float64Array {
  const n = p.length / 2;
  const out = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    const j = (i + off) % n;
    out[2 * i] = p[2 * j];
    out[2 * i + 1] = p[2 * j + 1];
  }
  return out;
}

function procrustes(
  a: Float64Array,
  b: Float64Array,
  ca: readonly [number, number],
  cb: readonly [number, number],
): Similarity {
  const n = a.length / 2;
  let sxx = 0;
  let sxy = 0;
  let syx = 0;
  let syy = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const ax = a[2 * i] - ca[0];
    const ay = a[2 * i + 1] - ca[1];
    const bx = b[2 * i] - cb[0];
    const by = b[2 * i + 1] - cb[1];
    sxx += ax * bx;
    syy += ay * by;
    sxy += ax * by;
    syx += ay * bx;
    na += ax * ax + ay * ay;
    nb += bx * bx + by * by;
  }
  const theta = Math.atan2(sxy - syx, sxx + syy);
  const num = Math.cos(theta) * (sxx + syy) + Math.sin(theta) * (sxy - syx);
  let sigma = na > 1e-12 ? num / na : 1;
  if (!(sigma > 1e-6)) sigma = 1e-6;
  const res2 = Math.max(0, sigma * sigma * na - 2 * sigma * num + nb);
  const res = nb > 1e-12 ? Math.sqrt(res2 / nb) : 0;
  return { theta, sigma, res };
}

function alignPair(
  aPts: Float64Array,
  bPts: Float64Array,
  aClosed: boolean,
  bClosed: boolean,
) {
  const ca = centroid(aPts);
  const cb = centroid(bPts);
  const varyA = aClosed && !bClosed;
  const base = varyA ? aPts : bPts;
  const offs = aClosed || bClosed ? base.length / 2 : 1;
  let bestScore = Number.POSITIVE_INFINITY;
  let best = base;
  let sim: Similarity = { theta: 0, sigma: 1, res: 0 };
  for (let dir = 0; dir < 2; dir++) {
    const walk = dir ? reversePts(base) : base;
    for (let off = 0; off < offs; off++) {
      const cand = off ? rotatePts(walk, off) : walk;
      const s = varyA ? procrustes(cand, bPts, ca, cb) : procrustes(aPts, cand, ca, cb);
      const score = s.res + (LAMBDA * Math.abs(s.theta)) / Math.PI;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
        sim = s;
      }
    }
  }
  return varyA
    ? { ca, cb, a: best, b: bPts, ...sim }
    : { ca, cb, a: aPts, b: best, ...sim };
}

function costMatrix(A: Float64Array[], B: Float64Array[]): number[][] {
  const cbs = B.map(centroid);
  const lbs = B.map(polyLen);
  return A.map((a) => {
    const ca = centroid(a);
    const la = polyLen(a);
    return cbs.map(
      (cb, j) =>
        Math.hypot(ca[0] - cb[0], ca[1] - cb[1]) + LEN_WEIGHT * Math.abs(la - lbs[j]),
    );
  });
}

function bestPermutation(C: number[][]): number[] {
  const n = C.length;
  const idx = Array.from({ length: n }, (_, i) => i);
  let best = idx.slice();
  let bc = Number.POSITIVE_INFINITY;
  const perm = (arr: number[], k: number, acc: number) => {
    if (acc >= bc) return;
    if (k === n) {
      bc = acc;
      best = arr.slice();
      return;
    }
    for (let i = k; i < n; i++) {
      [arr[k], arr[i]] = [arr[i], arr[k]];
      perm(arr, k + 1, acc + C[k][arr[k]]);
      [arr[k], arr[i]] = [arr[i], arr[k]];
    }
  };
  perm(idx, 0, 0);
  return best;
}

function bestSurjection(C: number[][]): number[] {
  const B = C.length;
  const S = C[0].length;
  let best: number[] | null = null;
  let bc = Number.POSITIVE_INFINITY;
  const f = new Array<number>(B);
  const mult = new Array<number>(S).fill(0);
  const rec = (i: number, acc: number, covered: number) => {
    if (acc >= bc || S - covered > B - i) return;
    if (i === B) {
      bc = acc;
      best = f.slice();
      return;
    }
    for (let s = 0; s < S; s++) {
      f[i] = s;
      mult[s]++;
      rec(i + 1, acc + C[i][s], covered + (mult[s] === 1 ? 1 : 0));
      mult[s]--;
    }
  };
  rec(0, 0, 0);
  if (!best) throw new Error('morphicons: no valid surjection (B < S)');
  return best;
}

function applyGlobal(items: PlanItem[], n: number): void {
  const T = items.length * n;
  const ga = new Float64Array(2 * T);
  const gb = new Float64Array(2 * T);
  items.forEach((it, k) => {
    ga.set(it.a, 2 * n * k);
    gb.set(it.bO, 2 * n * k);
  });
  const gca = centroid(ga);
  const g = procrustes(ga, gb, gca, centroid(gb));
  if (g.res >= GLOBAL_EPS) return;
  const cos = Math.cos(-g.theta);
  const sin = Math.sin(-g.theta);
  for (const it of items) {
    for (let i = 0; i < n; i++) {
      const bx = it.bO[2 * i] - it.cb[0];
      const by = it.bO[2 * i + 1] - it.cb[1];
      it.bT[2 * i] = (bx * cos - by * sin) / g.sigma;
      it.bT[2 * i + 1] = (bx * sin + by * cos) / g.sigma;
    }
    it.theta = g.theta;
    it.lnSigma = Math.log(g.sigma);
    const s1 = Math.exp(it.lnSigma);
    const c1 = Math.cos(it.theta) * s1;
    const n1 = Math.sin(it.theta) * s1;
    const ox = it.ca[0] - gca[0];
    const oy = it.ca[1] - gca[1];
    const rx = ox * c1 - oy * n1 - ox;
    const ry = ox * n1 + oy * c1 - oy;
    it.block = {
      off: [ox, oy],
      drift: [it.cb[0] - it.ca[0] - rx, it.cb[1] - it.ca[1] - ry],
    };
  }
}

function pairUp(A: Float64Array[], B: Float64Array[]): Array<[number, number]> {
  const p = A.length;
  const q = B.length;
  const pairs: Array<[number, number]> = [];
  if (p === q) {
    const perm = bestPermutation(costMatrix(A, B));
    for (let i = 0; i < p; i++) pairs.push([i, perm[i]]);
  } else if (p < q) {
    const f = bestSurjection(costMatrix(B, A));
    for (let j = 0; j < q; j++) pairs.push([f[j], j]);
  } else {
    const f = bestSurjection(costMatrix(A, B));
    for (let i = 0; i < p; i++) pairs.push([i, f[i]]);
  }
  return pairs;
}

function makeItem(
  aPts: Float64Array,
  bPts: Float64Array,
  aClosed: boolean,
  bClosed: boolean,
): PlanItem {
  const n = aPts.length / 2;
  const al = alignPair(aPts, bPts, aClosed, bClosed);
  const a = al.a;
  const aC = new Float64Array(2 * n);
  const bT = new Float64Array(2 * n);
  const bO = new Float64Array(2 * n);
  const cos = Math.cos(-al.theta);
  const sin = Math.sin(-al.theta);
  for (let i = 0; i < n; i++) {
    aC[2 * i] = a[2 * i] - al.ca[0];
    aC[2 * i + 1] = a[2 * i + 1] - al.ca[1];
    const bx = al.b[2 * i] - al.cb[0];
    const by = al.b[2 * i + 1] - al.cb[1];
    bT[2 * i] = (bx * cos - by * sin) / al.sigma;
    bT[2 * i + 1] = (bx * sin + by * cos) / al.sigma;
    bO[2 * i] = al.b[2 * i];
    bO[2 * i + 1] = al.b[2 * i + 1];
  }
  return {
    a,
    aC,
    bT,
    bO,
    ca: al.ca,
    cb: al.cb,
    theta: al.theta,
    lnSigma: Math.log(al.sigma),
    closed: aClosed && bClosed,
    block: null,
  };
}

export function buildPlan(
  srcSubs: readonly Sampled[],
  dstSubs: readonly Sampled[],
): MorphPlan {
  const p = srcSubs.length;
  const q = dstSubs.length;
  if (p === 0 || q === 0) throw new Error('morphicons: icon has no subpaths');
  const A = srcSubs.map((s) => s.pts);
  const B = dstSubs.map((s) => s.pts);
  const items = pairUp(A, B).map(([si, di]) =>
    makeItem(A[si], B[di], srcSubs[si].closed, dstSubs[di].closed),
  );
  if (items.length > 1) applyGlobal(items, A[0].length / 2);
  return { items, n: A[0].length / 2 };
}
