// Adapted from morphicons (Copyright (c) 2026 Guillermo, MIT License).
/* Serialization: emits sampled subpaths as `M x y L x y …` with 2 decimals. */

function fmt(v: number): string {
  return String(Math.round(v * 100) / 100);
}

export function serialize(
  subs: readonly Float64Array[],
  closed?: readonly boolean[],
): string {
  let d = '';
  for (let k = 0; k < subs.length; k++) {
    const o = subs[k];
    const n = o.length / 2;
    d += `M${fmt(o[0])} ${fmt(o[1])}`;
    for (let i = 1; i < n; i++) d += `L${fmt(o[2 * i])} ${fmt(o[2 * i + 1])}`;
    if (closed?.[k]) d += 'Z';
  }
  return d;
}
