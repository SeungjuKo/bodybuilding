// 부위별 크기, 자세, 쉬는 정도, 손 흔들기를 모형 정점에 입힌다
import type * as THREE from 'three';
import { MUSCLE_GROUPS, type StatueLevels } from '../statue/history';
import type { SparseMorph } from '../statue/modelFile';
import type { HeroinePart, LoadedHeroine } from './loader';

export const WAVE_SECONDS = 1.8;

export interface PoseWeights {
  slouch: number;
  tall: number;
  rest: number;
}

export function poseWeights(average: number, rest: number): PoseWeights {
  const level = average / 100;
  return {
    slouch: Math.max(0, (0.5 - level) / 0.5),
    tall: Math.max(0, (level - 0.5) / 0.5) * (1 - rest * 0.85),
    rest,
  };
}

/** 손을 흔들기 시작한 뒤 흐른 시간(초)에 맞는 왼팔 각도 */
export function waveAngles(seconds: number | null) {
  if (seconds === null) return { shoulder: 0, elbow: 0 };
  const p = Math.min(1, seconds / WAVE_SECONDS);
  const lift = Math.min(1, p / 0.22, (1 - p) / 0.22);
  const smooth = lift * lift * (3 - 2 * lift);
  const wag = Math.sin(Math.max(0, p - 0.15) * Math.PI * 5);
  // 팔을 조금만 벌리고 팔꿈치를 접어 얼굴 옆에서 흔든다. 어깨를 더 들면 소매가 찢어져 보인다
  return { shoulder: 0.62 * smooth, elbow: (2.0 + 0.30 * wag) * smooth };
}

function addSparse(arr: Float32Array, morph: SparseMorph | undefined, weight: number) {
  if (!morph || Math.abs(weight) < 1e-4) return;
  const { indices, deltas } = morph;
  for (let k = 0; k < indices.length; k++) {
    const vi = indices[k] * 3;
    const di = k * 3;
    arr[vi] += deltas[di] * weight;
    arr[vi + 1] += deltas[di + 1] * weight;
    arr[vi + 2] += deltas[di + 2] * weight;
  }
}

/** 정면에서 본 평면(z축) 위에서 가중치만큼 돌린다 */
function rotateArm(arr: Float32Array, weights: Float32Array, [px, py]: readonly number[], angle: number) {
  if (Math.abs(angle) < 1e-4) return;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i] < 0.005) continue;
    const c = Math.cos(angle * weights[i]);
    const s = Math.sin(angle * weights[i]);
    const x = arr[i * 3] - px;
    const y = arr[i * 3 + 1] - py;
    arr[i * 3] = px + x * c - y * s;
    arr[i * 3 + 1] = py + x * s + y * c;
  }
}

function recomputeNormals(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute('position').array;
  const normal = geo.getAttribute('normal') as THREE.BufferAttribute;
  const out = normal.array as Float32Array;
  const index = geo.getIndex()!.array;
  out.fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    out[a] += nx; out[a + 1] += ny; out[a + 2] += nz;
    out[b] += nx; out[b + 1] += ny; out[b + 2] += nz;
    out[c] += nx; out[c + 1] += ny; out[c + 2] += nz;
  }
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= len;
    out[i + 1] /= len;
    out[i + 2] /= len;
  }
  normal.needsUpdate = true;
}

/** 0~50은 작은 쪽, 50~100은 큰 쪽 모프를 쓴다 */
const split = (level: number) => ({ down: Math.max(0, (50 - level) / 50), up: Math.max(0, (level - 50) / 50) });

export function poseParts(
  parts: readonly HeroinePart[],
  anchors: LoadedHeroine['anchors'],
  levels: StatueLevels,
  weights: PoseWeights,
  grip: number,
  wave: { shoulder: number; elbow: number },
) {
  for (const part of parts) {
    const position = part.geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = position.array as Float32Array;
    arr.set(part.basePos);
    for (const group of MUSCLE_GROUPS) {
      const { down, up } = split(levels[group]);
      addSparse(arr, part.morphsDown?.[group], down);
      addSparse(arr, part.morphsUp?.[group], up);
    }
    addSparse(arr, part.postureSlouch, weights.slouch);
    addSparse(arr, part.postureTall, weights.tall);
    addSparse(arr, part.rest, weights.rest);
    addSparse(arr, part.gripHand, grip);
    if (part.waveArmWeights) {
      // 팔꿈치를 먼저 접고 어깨를 돌려야 아래팔과 손목 띠가 팔에서 떨어지지 않는다
      if (part.waveForearmWeights) rotateArm(arr, part.waveForearmWeights, anchors.waveElbowPivot, wave.elbow);
      rotateArm(arr, part.waveArmWeights, anchors.waveShoulderPivot, wave.shoulder);
    }
    position.needsUpdate = true;
    recomputeNormals(part.geo);
  }
}

/** 아령을 쥔 손의 자리 */
export function gripPosition(anchors: LoadedHeroine['anchors'], levels: StatueLevels, weights: PoseWeights): [number, number, number] {
  return [0, 1, 2].map((axis) => {
    let value = anchors.handGripPos[axis]
      + anchors.handGripPostureSlouch[axis] * weights.slouch
      + anchors.handGripPostureTall[axis] * weights.tall
      + anchors.handGripRest[axis] * weights.rest;
    MUSCLE_GROUPS.forEach((group, i) => {
      const { down, up } = split(levels[group]);
      value += anchors.handGripMorphsDown[i][axis] * down + anchors.handGripMorphsUp[i][axis] * up;
    });
    return value;
  }) as [number, number, number];
}
