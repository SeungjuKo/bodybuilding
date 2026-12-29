import * as THREE from 'three';
import { MUSCLE_GROUPS, type MuscleGroup } from '../statue/history';
import { loadModelFile, type ChunkRef, type QuantRef, type SparseDeltaRef, type SparseMorph } from '../statue/modelFile';

export const PART_NAMES = [
  'skin', 'face', 'hair_main', 'ponytail', 'headband', 'top_cloth', 'leggings_cloth', 'shoes',
  'wristband_L', 'wristband_R', 'dumbbell_small', 'dumbbell_large', 'plinth_1', 'plinth_2', 'plinth_3',
] as const;
export type PartName = (typeof PART_NAMES)[number];
type Vec3 = [number, number, number];

interface MeshHeader {
  pos: QuantRef;
  norm: ChunkRef;
  color: ChunkRef;
  ao: ChunkRef;
  tris: ChunkRef;
  uv?: ChunkRef;
  morphsDown?: Record<MuscleGroup, SparseDeltaRef>;
  morphsUp?: Record<MuscleGroup, SparseDeltaRef>;
  postureSlouch?: SparseDeltaRef;
  postureTall?: SparseDeltaRef;
  rest?: SparseDeltaRef;
  gripHand?: SparseDeltaRef;
  waveArmWeights?: ChunkRef;
  waveForearmWeights?: ChunkRef;
}

interface HeroineAnchors {
  footShadowWidth: number;
  footShadowDepth: number;
  ponytailPivot: Vec3;
  waveShoulderPivot: Vec3;
  waveElbowPivot: Vec3;
  handGripPos: Vec3;
  handGripMorphsDown: Vec3[];
  handGripMorphsUp: Vec3[];
  handGripPostureSlouch: Vec3;
  handGripPostureTall: Vec3;
  handGripRest: Vec3;
  restGroundPosSmall: Vec3;
  restGroundPosLarge: Vec3;
}

interface HeroineHeader {
  version: number;
  anchors: HeroineAnchors;
  meshes: Record<PartName, MeshHeader>;
}

export interface HeroinePart {
  geo: THREE.BufferGeometry;
  basePos: Float32Array;
  morphsDown?: Record<MuscleGroup, SparseMorph>;
  morphsUp?: Record<MuscleGroup, SparseMorph>;
  postureSlouch?: SparseMorph;
  postureTall?: SparseMorph;
  rest?: SparseMorph;
  gripHand?: SparseMorph;
  waveArmWeights?: Float32Array;
  waveForearmWeights?: Float32Array;
}

export interface LoadedHeroine {
  anchors: HeroineAnchors;
  parts: Record<PartName, HeroinePart>;
}

export async function loadHeroineAssets(url: string, signal: AbortSignal): Promise<LoadedHeroine> {
  const file = await loadModelFile<HeroineHeader>(url, 1, signal);
  const morph = (ref?: SparseDeltaRef) => ref && file.sparse(ref);
  const weights = (ref?: ChunkRef) => ref && file.unit(ref);
  const groups = (map?: Record<MuscleGroup, SparseDeltaRef>) => map
    && Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, file.sparse(map[g])])) as Record<MuscleGroup, SparseMorph>;

  const parts = Object.fromEntries(PART_NAMES.map((name) => {
    const mesh = file.header.meshes[name];
    const basePos = file.position(mesh.pos);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(basePos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(file.normal(mesh.norm), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(file.unit(mesh.color), 3));
    geo.setAttribute('aAo', new THREE.BufferAttribute(file.unit(mesh.ao), 1));
    if (mesh.uv) geo.setAttribute('uv', new THREE.BufferAttribute(file.uv(mesh.uv), 2));
    geo.setIndex(new THREE.BufferAttribute(file.indices(mesh.tris), 1));
    const part: HeroinePart = {
      geo,
      basePos,
      morphsDown: groups(mesh.morphsDown),
      morphsUp: groups(mesh.morphsUp),
      postureSlouch: morph(mesh.postureSlouch),
      postureTall: morph(mesh.postureTall),
      rest: morph(mesh.rest),
      gripHand: morph(mesh.gripHand),
      waveArmWeights: weights(mesh.waveArmWeights),
      // 손목 띠는 아래팔을 통째로 따라간다
      waveForearmWeights: name === 'wristband_L'
        ? new Float32Array(basePos.length / 3).fill(1)
        : weights(mesh.waveForearmWeights),
    };
    return [name, part];
  })) as Record<PartName, HeroinePart>;

  return { anchors: file.header.anchors, parts };
}
