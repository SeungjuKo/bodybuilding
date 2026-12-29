import * as THREE from 'three';

export const MUSCLE_GROUPS = ['chest', 'back', 'legs', 'shoulder', 'biceps', 'triceps', 'abs'] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

export const EXPR_KEYS = ['smile', 'bright', 'laugh', 'blink', 'sleepy', 'yawn'] as const;
export type ExprKey = (typeof EXPR_KEYS)[number];

interface ChunkRef {
  offset: number;
  bytes: number;
  dtype: string;
  shape: number[];
}

interface QuantRef extends ChunkRef {
  scale: number;
}

export interface SparseDeltaRef {
  scale: number;
  indices: ChunkRef;
  values: ChunkRef;
}

export interface SparseMorph {
  indices: Uint16Array;
  deltas: Float32Array;
}

interface MeshHeader {
  vertexCount: number;
  triCount: number;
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
  expr?: Record<ExprKey, SparseDeltaRef>;
  waveArmWeights?: ChunkRef;
  waveForearmWeights?: ChunkRef;
  headMask?: ChunkRef;
}

export interface HeroineAnchors {
  footShadowWidth: number;
  footShadowDepth: number;
  headPivot: [number, number, number];
  ponytailPivot: [number, number, number];
  waveShoulderPivot: [number, number, number];
  waveElbowPivot: [number, number, number];
  waveWristPivot: [number, number, number];
  handGripPos: [number, number, number];
  handGripAxis: [number, number, number];
  handGripMorphsDown: number[][];
  handGripMorphsUp: number[][];
  handGripPostureSlouch: [number, number, number];
  handGripPostureTall: [number, number, number];
  handGripRest: [number, number, number];
  restGroundPosSmall: [number, number, number];
  restGroundPosLarge: [number, number, number];
  headSlouchDeg: number;
  headSlouchOffset: [number, number, number];
  headTallDeg: number;
  headTallOffset: [number, number, number];
  headRestDeg: number;
  headRestOffset: [number, number, number];
  upperArmChangePct: number;
}

export interface HeroineHeader {
  version: number;
  groups: MuscleGroup[];
  exprs: ExprKey[];
  stats: {
    totalVertices: number;
    totalTris: number;
    parts: Record<string, { verts: number; tris: number }>;
  };
  anchors: HeroineAnchors;
  meshes: Record<string, MeshHeader>;
}

export interface LoadedMeshPart {
  name: string;
  geo: THREE.BufferGeometry;
  basePos: Float32Array;
  baseNorm: Float32Array;
  morphsDown?: Record<MuscleGroup, SparseMorph>;
  morphsUp?: Record<MuscleGroup, SparseMorph>;
  postureSlouch?: SparseMorph;
  postureTall?: SparseMorph;
  rest?: SparseMorph;
  gripHand?: SparseMorph;
  expr?: Record<ExprKey, SparseMorph>;
  waveArmWeights?: Float32Array;
  waveForearmWeights?: Float32Array;
  headMask?: Uint8Array;
}

export interface LoadedHeroine {
  stats: HeroineHeader['stats'];
  anchors: HeroineAnchors;
  parts: Record<string, LoadedMeshPart>;
}

async function fetchAndDecompressGzip(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`모델 불러오기 실패: ${res.status}`);
  const raw = await res.arrayBuffer();
  const head = new Uint8Array(raw, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return raw;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('이 브라우저에서는 3D 캐릭터를 볼 수 없습니다. 브라우저를 최신으로 올려 주세요.');
  }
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

function dequantU8(buf: ArrayBuffer, dataStart: number, c: ChunkRef): Float32Array {
  const src = readUint8(buf, dataStart, c);
  const out = new Float32Array(src.length);
  const inv = 1 / 255;
  for (let i = 0; i < src.length; i++) out[i] = src[i] * inv;
  return out;
}

function unpackSparse(buf: ArrayBuffer, dataStart: number, ref: SparseDeltaRef): SparseMorph {
  const indices = new Uint16Array(readUint16(buf, dataStart, ref.indices));
  const q = readInt16(buf, dataStart, ref.values);
  const deltas = new Float32Array(q.length);
  const s = ref.scale;
  for (let i = 0; i < q.length; i++) deltas[i] = q[i] * s;
  return { indices, deltas };
}

export async function loadHeroineAssets(url = './assets/heroine.bin.gz'): Promise<LoadedHeroine> {
  const buf = await fetchAndDecompressGzip(url);
  const view = new DataView(buf);
  const headerLen = view.getUint32(0, true);
  const headerBytes = new Uint8Array(buf, 4, headerLen);
  const header: HeroineHeader = JSON.parse(new TextDecoder().decode(headerBytes));
  const dataStart = 4 + headerLen;

  const parts: Record<string, LoadedMeshPart> = {};
  for (const [name, mh] of Object.entries(header.meshes)) {
    const pos = dequantPos(buf, dataStart, mh.pos);
    const norm = dequantNorm(buf, dataStart, mh.norm);
    const col = dequantU8(buf, dataStart, mh.color);
    const ao = dequantU8(buf, dataStart, mh.ao);
    const tris = new Uint16Array(readUint16(buf, dataStart, mh.tris));

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(norm), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aAo', new THREE.BufferAttribute(ao, 1));
    if (mh.uv) {
      geo.setAttribute('uv', new THREE.BufferAttribute(dequantUV(buf, dataStart, mh.uv), 2));
    }
    geo.setIndex(new THREE.BufferAttribute(tris, 1));

    const part: LoadedMeshPart = {
      name,
      geo,
      basePos: pos,
      baseNorm: norm,
    };
    if (mh.morphsDown && mh.morphsUp) {
      const md = {} as Record<MuscleGroup, SparseMorph>;
      const mu = {} as Record<MuscleGroup, SparseMorph>;
      for (const g of MUSCLE_GROUPS) {
        md[g] = unpackSparse(buf, dataStart, mh.morphsDown[g]);
        mu[g] = unpackSparse(buf, dataStart, mh.morphsUp[g]);
      }
      part.morphsDown = md;
      part.morphsUp = mu;
    }
    if (mh.postureSlouch) part.postureSlouch = unpackSparse(buf, dataStart, mh.postureSlouch);
    if (mh.postureTall) part.postureTall = unpackSparse(buf, dataStart, mh.postureTall);
    if (mh.rest) part.rest = unpackSparse(buf, dataStart, mh.rest);
    if (mh.gripHand) part.gripHand = unpackSparse(buf, dataStart, mh.gripHand);
    if (mh.expr) {
      const ex = {} as Record<ExprKey, SparseMorph>;
      for (const e of EXPR_KEYS) ex[e] = unpackSparse(buf, dataStart, mh.expr[e]);
      part.expr = ex;
    }
    if (mh.waveArmWeights) part.waveArmWeights = dequantU8(buf, dataStart, mh.waveArmWeights);
    if (mh.waveForearmWeights) part.waveForearmWeights = dequantU8(buf, dataStart, mh.waveForearmWeights);
    if (mh.headMask) part.headMask = new Uint8Array(readUint8(buf, dataStart, mh.headMask));

    parts[name] = part;
  }

  return {
    stats: header.stats,
    anchors: header.anchors,
    parts,
  };
}
