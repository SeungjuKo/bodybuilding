import type * as THREE from 'three';
import { MUSCLE_GROUPS, type MuscleGroup } from './history';
import type { SparseMorph } from './modelFile';

/** 펼침 이음선에서 갈라진 정점마다 같은 자리의 대표 정점 번호를 적는다 */
export function buildSeamWeldMap(pos: Float32Array): Uint32Array {
  const first = new Map<string, number>();
  const map = new Uint32Array(pos.length / 3);
  for (let i = 0; i < map.length; i++) {
    const key = `${pos[i * 3]}_${pos[i * 3 + 1]}_${pos[i * 3 + 2]}`;
    const at = first.get(key);
    if (at === undefined) first.set(key, i);
    map[i] = at ?? i;
  }
  return map;
}

/** 2구간(0 <-> 0.6 <-> 1.0) 모프 적용 및 시임 노멀 용접 */
export function applyMorphs(
  geo: THREE.BufferGeometry,
  basePos: Float32Array,
  baseNorm: Float32Array,
  morphsDown: Record<MuscleGroup, SparseMorph>,
  morphsUp: Record<MuscleGroup, SparseMorph>,
  values: Record<MuscleGroup, number>,
  weldMap: Uint32Array | null,
) {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  arr.set(basePos);

  let isExactScan = true;
  for (const g of MUSCLE_GROUPS) {
    const w = values[g] / 100;
    if (w < 0.6) {
      isExactScan = false;
      const t = (0.6 - w) / 0.6;
      const m = morphsDown[g];
      const idxs = m.indices;
      const d = m.deltas;
      for (let k = 0; k < idxs.length; k++) {
        const vi = idxs[k] * 3;
        const di = k * 3;
        arr[vi] += d[di] * t;
        arr[vi + 1] += d[di + 1] * t;
        arr[vi + 2] += d[di + 2] * t;
      }
    } else if (w > 0.6) {
      isExactScan = false;
      const t = (w - 0.6) / 0.4;
      const m = morphsUp[g];
      const idxs = m.indices;
      const d = m.deltas;
      for (let k = 0; k < idxs.length; k++) {
        const vi = idxs[k] * 3;
        const di = k * 3;
        arr[vi] += d[di] * t;
        arr[vi + 1] += d[di + 1] * t;
        arr[vi + 2] += d[di + 2] * t;
      }
    }
  }
  posAttr.needsUpdate = true;

  if (isExactScan) {
    const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
    (normAttr.array as Float32Array).set(baseNorm);
    normAttr.needsUpdate = true;
    return;
  }

  // 면 넓이로 가중한 법선을 이음선 양쪽에서 함께 더해야 작은 면이 얼룩을 만들지 않는다
  const index = geo.getIndex()!.array;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const nArr = normAttr.array as Float32Array;
  nArr.fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = arr[b] - arr[a], uy = arr[b + 1] - arr[a + 1], uz = arr[b + 2] - arr[a + 2];
    const vx = arr[c] - arr[a], vy = arr[c + 1] - arr[a + 1], vz = arr[c + 2] - arr[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const v = (weldMap ? weldMap[index[i + k]] : index[i + k]) * 3;
      nArr[v] += nx;
      nArr[v + 1] += ny;
      nArr[v + 2] += nz;
    }
  }
  for (let i = 0; i < nArr.length; i += 3) {
    const v = weldMap ? weldMap[i / 3] * 3 : i;
    if (v !== i) {
      nArr[i] = nArr[v];
      nArr[i + 1] = nArr[v + 1];
      nArr[i + 2] = nArr[v + 2];
      continue;
    }
    const len = Math.hypot(nArr[i], nArr[i + 1], nArr[i + 2]);
    if (len === 0) {
      nArr.set(baseNorm.subarray(i, i + 3), i);
      continue;
    }
    nArr[i] /= len;
    nArr[i + 1] /= len;
    nArr[i + 2] /= len;
  }
  normAttr.needsUpdate = true;
}

