// Adapted from morphicons (Copyright (c) 2026 Guillermo, MIT License).
/** Normalized subpath: a chain of cubics packed as points
 *  [p0, c1, c2, p1, c1', c2', p2, …] → Float64Array of length 2·(3m+1). */
export interface CubicPath {
  pts: Float64Array;
  closed: boolean;
}

/** Subpath sampled at N points by arc length + its topology. */
export interface Sampled {
  pts: Float64Array;
  closed: boolean;
}
