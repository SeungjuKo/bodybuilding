import * as THREE from 'three';

import { MUSCLE_GROUPS, type MuscleGroup } from './history';
import { loadModelFile, type ChunkRef, type ModelFile, type QuantRef, type SparseDeltaRef, type SparseMorph } from './modelFile';

interface MeshHeader {
  vertexCount: number;
  triCount: number;
  pos: QuantRef;
  norm: ChunkRef;
  tan: ChunkRef;
  uv: ChunkRef;
  ao: ChunkRef;
  tris: ChunkRef;
}

interface BodyMeshHeader extends MeshHeader {
  weightsA: ChunkRef;
  weightsB: ChunkRef;
  morphsDown: Record<MuscleGroup, SparseDeltaRef>;
  morphsUp: Record<MuscleGroup, SparseDeltaRef>;
}

interface ClothMeshHeader extends MeshHeader {
  morphsDown: Record<MuscleGroup, SparseDeltaRef>;
  morphsUp: Record<MuscleGroup, SparseDeltaRef>;
}

interface StatueHeader {
  version: number;
  groups: MuscleGroup[];
  anchors: {
    footShadowWidth: number;
    footShadowDepth: number;
  };
  meshes: {
    body: BodyMeshHeader;
    cloth: ClothMeshHeader;
    plinth: MeshHeader;
  };
}

export interface LoadedStatue {
  anchors: StatueHeader['anchors'];
  bodyGeo: THREE.BufferGeometry;
  clothGeo: THREE.BufferGeometry;
  plinthGeo: THREE.BufferGeometry;
  bodyBasePos: Float32Array;
  bodyBaseNorm: Float32Array;
  bodyMorphsDown: Record<MuscleGroup, SparseMorph>;
  bodyMorphsUp: Record<MuscleGroup, SparseMorph>;
  clothBasePos: Float32Array;
  clothBaseNorm: Float32Array;
  clothMorphsDown: Record<MuscleGroup, SparseMorph>;
  clothMorphsUp: Record<MuscleGroup, SparseMorph>;
}

function unpackMorphs(
  file: ModelFile<StatueHeader>,
  map: Record<MuscleGroup, SparseDeltaRef>,
): Record<MuscleGroup, SparseMorph> {
  return Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, file.sparse(map[g])])) as Record<MuscleGroup, SparseMorph>;
}

function buildGeo(
  file: ModelFile<StatueHeader>,
  h: MeshHeader,
): { geo: THREE.BufferGeometry; pos: Float32Array; norm: Float32Array } {
  const pos = file.position(h.pos);
  const norm = file.normal(h.norm);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('tangent', new THREE.BufferAttribute(file.normal(h.tan), 4));
  geo.setAttribute('uv', new THREE.BufferAttribute(file.uv(h.uv), 2));
  geo.setAttribute('aAo', new THREE.BufferAttribute(file.unit(h.ao), 1));
  geo.setIndex(new THREE.BufferAttribute(file.indices(h.tris), 1));
  return { geo, pos, norm };
}

export async function loadStatueAssets(url: string, signal: AbortSignal): Promise<LoadedStatue> {
  const file = await loadModelFile<StatueHeader>(url, 2, signal);
  const { body: bh, cloth: ch, plinth: ph } = file.header.meshes;
  const bodyBuilt = buildGeo(file, bh);
  bodyBuilt.geo.setAttribute('aWeightsA', new THREE.BufferAttribute(file.unit(bh.weightsA), 4));
  bodyBuilt.geo.setAttribute('aWeightsB', new THREE.BufferAttribute(file.unit(bh.weightsB), 4));
  const clothBuilt = buildGeo(file, ch);
  const plinthBuilt = buildGeo(file, ph);

  return {
    anchors: file.header.anchors,
    bodyGeo: bodyBuilt.geo,
    clothGeo: clothBuilt.geo,
    plinthGeo: plinthBuilt.geo,
    bodyBasePos: bodyBuilt.pos,
    bodyBaseNorm: bodyBuilt.norm,
    bodyMorphsDown: unpackMorphs(file, bh.morphsDown),
    bodyMorphsUp: unpackMorphs(file, bh.morphsUp),
    clothBasePos: clothBuilt.pos,
    clothBaseNorm: clothBuilt.norm,
    clothMorphsDown: unpackMorphs(file, ch.morphsDown),
    clothMorphsUp: unpackMorphs(file, ch.morphsUp),
  };
}
