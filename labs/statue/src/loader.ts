import * as THREE from 'three';

export const MUSCLE_GROUPS = ['chest', 'back', 'legs', 'shoulder', 'biceps', 'triceps', 'abs'] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

interface ChunkRef {
  offset: number;
  bytes: number;
  dtype: string;
  shape: number[];
}

interface QuantRef extends ChunkRef {
  scale: number;
}

interface SparseDeltaRef {
  scale: number;
  indices: ChunkRef;
  values: ChunkRef;
}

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
  isTuck: ChunkRef;
  pelvisCheckIdx: ChunkRef;
  morphsDown: Record<MuscleGroup, SparseDeltaRef>;
  morphsUp: Record<MuscleGroup, SparseDeltaRef>;
}

interface StatueHeader {
  version: number;
  groups: MuscleGroup[];
  stats: {
    totalVertices: number;
    bodyVertices: number;
    clothVertices: number;
    plinthVertices: number;
    bodyTris: number;
    clothTris: number;
    plinthTris: number;
  };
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

export interface SparseMorph {
  indices: Uint16Array;
  deltas: Float32Array;
}

export interface LoadedStatue {
  stats: StatueHeader['stats'];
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
  clothIsTuck: Uint8Array;
  pelvisCheckIdx: Uint16Array;
}

async function fetchAndDecompressGzip(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`모델 불러오기 실패: ${res.status}`);
  const raw = await res.arrayBuffer();
  const head = new Uint8Array(raw, 0, 2);
  // 서버가 이미 압축을 풀어 준 경우에는 그대로 쓴다
  if (head[0] !== 0x1f || head[1] !== 0x8b) return raw;
  if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저에서는 석상을 볼 수 없습니다. 브라우저를 최신으로 올려 주세요.');
  return await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

function readInt16(buf: ArrayBuffer, dataStart: number, c: ChunkRef): Int16Array {
  const start = dataStart + c.offset;
  if (start % 2 === 0) return new Int16Array(buf, start, c.bytes / 2);
  return new Int16Array(buf.slice(start, start + c.bytes));
}

function readUint16(buf: ArrayBuffer, dataStart: number, c: ChunkRef): Uint16Array {
  const start = dataStart + c.offset;
  if (start % 2 === 0) return new Uint16Array(buf, start, c.bytes / 2);
  return new Uint16Array(buf.slice(start, start + c.bytes));
}

function readUint8(buf: ArrayBuffer, dataStart: number, c: ChunkRef): Uint8Array {
  return new Uint8Array(buf, dataStart + c.offset, c.bytes);
}

function dequantPos(buf: ArrayBuffer, dataStart: number, q: QuantRef): Float32Array {
  const src = readInt16(buf, dataStart, q);
  const out = new Float32Array(src.length);
  const s = q.scale;
  for (let i = 0; i < src.length; i++) out[i] = src[i] * s;
  return out;
}

function dequantNorm(buf: ArrayBuffer, dataStart: number, c: ChunkRef): Float32Array {
  const src = readInt16(buf, dataStart, c);
  const out = new Float32Array(src.length);
  const inv = 1 / 32767;
  for (let i = 0; i < src.length; i++) out[i] = src[i] * inv;
  return out;
}

function dequantUV(buf: ArrayBuffer, dataStart: number, c: ChunkRef): Float32Array {
  const src = readUint16(buf, dataStart, c);
  const out = new Float32Array(src.length);
  const inv = 1 / 65535;
  for (let i = 0; i < src.length; i++) out[i] = src[i] * inv;
  return out;
}

function dequantAO(buf: ArrayBuffer, dataStart: number, c: ChunkRef): Float32Array {
  const src = readUint8(buf, dataStart, c);
  const out = new Float32Array(src.length);
  const inv = 1 / 255;
  for (let i = 0; i < src.length; i++) out[i] = src[i] * inv;
  return out;
}

function unpackMorphs(
  buf: ArrayBuffer,
  dataStart: number,
  map: Record<MuscleGroup, SparseDeltaRef>,
): Record<MuscleGroup, SparseMorph> {
  const out = {} as Record<MuscleGroup, SparseMorph>;
  for (const g of MUSCLE_GROUPS) {
    const m = map[g];
    const indices = readUint16(buf, dataStart, m.indices);
    const q = readInt16(buf, dataStart, m.values);
    const deltas = new Float32Array(q.length);
    const s = m.scale;
    for (let i = 0; i < q.length; i++) deltas[i] = q[i] * s;
    out[g] = { indices, deltas };
  }
  return out;
}

function buildGeo(
  buf: ArrayBuffer,
  dataStart: number,
  h: MeshHeader,
): { geo: THREE.BufferGeometry; pos: Float32Array; norm: Float32Array } {
  const pos = dequantPos(buf, dataStart, h.pos);
  const norm = dequantNorm(buf, dataStart, h.norm);
  const tan = dequantNorm(buf, dataStart, h.tan);
  const uv = dequantUV(buf, dataStart, h.uv);
  const ao = dequantAO(buf, dataStart, h.ao);
  const tris = new Uint16Array(readUint16(buf, dataStart, h.tris));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('tangent', new THREE.BufferAttribute(tan, 4));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aAo', new THREE.BufferAttribute(ao, 1));
  geo.setIndex(new THREE.BufferAttribute(tris, 1));
  return { geo, pos, norm };
}

export async function loadStatueAssets(url = './assets/statue.bin.gz'): Promise<LoadedStatue> {
  const buf = await fetchAndDecompressGzip(url);
  const view = new DataView(buf);
  const headerLen = view.getUint32(0, true);
  const headerBytes = new Uint8Array(buf, 4, headerLen);
  const header: StatueHeader = JSON.parse(new TextDecoder().decode(headerBytes));
  const dataStart = 4 + headerLen;

  const bh = header.meshes.body;
  const bodyBuilt = buildGeo(buf, dataStart, bh);
  const wA = dequantAO(buf, dataStart, bh.weightsA);
  const wB = dequantAO(buf, dataStart, bh.weightsB);
  bodyBuilt.geo.setAttribute('aWeightsA', new THREE.BufferAttribute(wA, 4));
  bodyBuilt.geo.setAttribute('aWeightsB', new THREE.BufferAttribute(wB, 4));

  const ch = header.meshes.cloth;
  const clothBuilt = buildGeo(buf, dataStart, ch);
  const clothIsTuck = new Uint8Array(readUint8(buf, dataStart, ch.isTuck));
  const pelvisCheckIdx = new Uint16Array(readUint16(buf, dataStart, ch.pelvisCheckIdx));

  const plinthBuilt = buildGeo(buf, dataStart, header.meshes.plinth);

  return {
    stats: header.stats,
    anchors: header.anchors,
    bodyGeo: bodyBuilt.geo,
    clothGeo: clothBuilt.geo,
    plinthGeo: plinthBuilt.geo,
    bodyBasePos: bodyBuilt.pos,
    bodyBaseNorm: bodyBuilt.norm,
    bodyMorphsDown: unpackMorphs(buf, dataStart, bh.morphsDown),
    bodyMorphsUp: unpackMorphs(buf, dataStart, bh.morphsUp),
    clothBasePos: clothBuilt.pos,
    clothBaseNorm: clothBuilt.norm,
    clothMorphsDown: unpackMorphs(buf, dataStart, ch.morphsDown),
    clothMorphsUp: unpackMorphs(buf, dataStart, ch.morphsUp),
    clothIsTuck,
    pelvisCheckIdx,
  };
}
