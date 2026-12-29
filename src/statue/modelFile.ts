// 석상과 캐릭터 모형이 함께 쓰는 묶음 파일 읽기
export interface ChunkRef {
  offset: number;
  bytes: number;
  dtype: string;
  shape: number[];
}

export interface QuantRef extends ChunkRef {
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

export interface ModelFile<Header> {
  header: Header;
  position: (ref: QuantRef) => Float32Array;
  normal: (ref: ChunkRef) => Float32Array;
  uv: (ref: ChunkRef) => Float32Array;
  /** 0~255로 적은 비율을 0~1로 편다 */
  unit: (ref: ChunkRef) => Float32Array;
  indices: (ref: ChunkRef) => Uint16Array;
  sparse: (ref: SparseDeltaRef) => SparseMorph;
}

async function fetchAndDecompressGzip(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`모델 불러오기 실패: ${res.status}`);
  const raw = await res.arrayBuffer();
  if (raw.byteLength < 4) throw new Error('3D 모델 파일이 비어 있거나 잘렸습니다.');
  const head = new Uint8Array(raw, 0, 2);
  // 서버가 이미 압축을 풀어 준 경우에는 그대로 쓴다
  if (head[0] !== 0x1f || head[1] !== 0x8b) return raw;
  if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저에서는 3D 그림을 볼 수 없습니다. 브라우저를 최신으로 올려 주세요.');
  return await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

function scaled(src: Int16Array | Uint16Array | Uint8Array, scale: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i] * scale;
  return out;
}

export async function loadModelFile<Header extends { version: number }>(
  url: string,
  version: number,
  signal: AbortSignal,
): Promise<ModelFile<Header>> {
  const buf = await fetchAndDecompressGzip(url, signal);
  signal.throwIfAborted();
  if (buf.byteLength < 4) throw new Error('3D 모델 파일이 잘렸습니다.');
  const headerLen = new DataView(buf).getUint32(0, true);
  if (headerLen > buf.byteLength - 4) throw new Error('3D 모델의 머리말이 잘렸습니다.');
  const header: Header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headerLen)));
  if (header.version !== version) throw new Error('지원하지 않는 3D 모델 판입니다.');
  const dataStart = 4 + headerLen;

  const int16 = (c: ChunkRef) => {
    const start = dataStart + c.offset;
    return start % 2 === 0
      ? new Int16Array(buf, start, c.bytes / 2)
      : new Int16Array(buf.slice(start, start + c.bytes));
  };
  const uint16 = (c: ChunkRef) => {
    const start = dataStart + c.offset;
    return start % 2 === 0
      ? new Uint16Array(buf, start, c.bytes / 2)
      : new Uint16Array(buf.slice(start, start + c.bytes));
  };

  return {
    header,
    position: (ref) => scaled(int16(ref), ref.scale),
    normal: (ref) => scaled(int16(ref), 1 / 32767),
    uv: (ref) => scaled(uint16(ref), 1 / 65535),
    unit: (ref) => scaled(new Uint8Array(buf, dataStart + ref.offset, ref.bytes), 1 / 255),
    // 원본 묶음을 붙잡고 있지 않도록 복사한다
    indices: (ref) => new Uint16Array(uint16(ref)),
    sparse: (ref) => ({ indices: new Uint16Array(uint16(ref.indices)), deltas: scaled(int16(ref.values), ref.scale) }),
  };
}
