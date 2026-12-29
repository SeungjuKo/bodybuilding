// Adapted from morphicons (Copyright (c) 2026 Guillermo, MIT License).
/* Canonical cubic path parser for the four static M/C/Z icon paths. */
import type { CubicPath } from './types';

export function parseCubicPaths(d: string): CubicPath[] {
  const out: CubicPath[] = [];
  const n = d.length;
  let i = 0;
  let pts: number[] | null = null;
  let closed = false;

  const isDigit = (c: number) => c >= 48 && c <= 57;
  const skip = () => {
    while (i < n) {
      const c = d.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) i++;
      else break;
    }
  };
  const num = (): number => {
    skip();
    const start = i;
    if (i < n && (d[i] === '+' || d[i] === '-')) i++;
    while (i < n && isDigit(d.charCodeAt(i))) i++;
    if (i < n && d[i] === '.') {
      i++;
      while (i < n && isDigit(d.charCodeAt(i))) i++;
    }
    return Number(d.slice(start, i));
  };
  const flush = () => {
    if (pts && pts.length >= 8) {
      out.push({ pts: Float64Array.from(pts), closed });
    }
    pts = null;
    closed = false;
  };

  while (true) {
    skip();
    if (i >= n) break;
    const ch = d[i];
    if (ch === 'M') {
      i++;
      flush();
      pts = [num(), num()];
    } else if (ch === 'C') {
      i++;
      if (!pts) throw new Error(`morphicons: C before M at d[${i}]`);
      pts.push(num(), num(), num(), num(), num(), num());
    } else if (ch === 'Z') {
      i++;
      closed = true;
      flush();
    } else if (pts) {
      pts.push(num(), num(), num(), num(), num(), num());
    } else {
      throw new Error(`morphicons: unexpected token "${ch}" at d[${i}]`);
    }
  }
  flush();
  return out;
}
