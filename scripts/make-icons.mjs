// 앱 아이콘 생성 (외부 패키지 없이). 실행: node scripts/make-icons.mjs
// 디자인: "운동 기록 계기판" — 먹색 바탕, 7개 운동 부위 색으로 나뉜 계기판 눈금,
// 크림색 바늘, 주황 중심점. 앱의 부위 색(GROUP_COLOR)·강조색과 같은 색을 쓴다.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const INK = hex('#1C1B19');
const CREAM = hex('#F2F0EA');
const ACCENT = hex('#E2581A'); // 앱 강조색(#C9470A)을 먹색 위에서 보이게 조금 밝게
// 가슴 · 등 · 하체 · 어깨 · 이두 · 삼두 · 복부 (src/domain/muscles.ts 와 같은 색)
const SEGMENTS = ['#D9A21B', '#2B8A5E', '#C8402F', '#3563C9', '#7E52C2', '#B04A82', '#8F8A80'].map(hex);

// ── 도형 (0~1 좌표, y는 아래로) ──
const C = { x: 0.5, y: 0.6 }; // 계기판 중심
const R_IN = 0.29, R_OUT = 0.4; // 눈금 띠
const A0 = 195, A1 = -15; // 시작·끝 각도 (도, 수학 좌표계: 반시계)
const GAP = 3.2; // 칸 사이 간격 (도)
const NEEDLE_DEG = 52, NEEDLE_LEN = 0.335, NEEDLE_W = 0.05;
const HUB_R = 0.075, HUB_IN = 0.034;

const deg = (a) => (a * Math.PI) / 180;
function angleOf(u, v) {
  let a = (Math.atan2(C.y - v, u - C.x) * 180) / Math.PI; // -180~180
  if (a < A1 - 90) a += 360; // 195°쪽을 이어 붙인다
  return a;
}
const segSpan = (A0 - A1) / SEGMENTS.length;

/** 이 점의 색 (없으면 null) */
function shade(u, v) {
  const dx = u - C.x, dy = v - C.y, r = Math.hypot(dx, dy);
  // 중심점
  if (r <= HUB_IN) return INK;
  if (r <= HUB_R) return ACCENT;
  // 바늘 (중심 → 끝으로 갈수록 가늘어짐)
  const nx = Math.cos(deg(NEEDLE_DEG)), ny = -Math.sin(deg(NEEDLE_DEG));
  const along = dx * nx + dy * ny, across = Math.abs(dx * -ny + dy * nx);
  if (along >= 0 && along <= NEEDLE_LEN && across <= (NEEDLE_W / 2) * (1 - (along / NEEDLE_LEN) * 0.75)) return CREAM;
  // 눈금 띠
  if (r >= R_IN && r <= R_OUT) {
    const a = angleOf(u, v);
    if (a <= A0 && a >= A1) {
      const k = (A0 - a) / segSpan, i = Math.floor(k), pos = (k - i) * segSpan;
      if (i < SEGMENTS.length && pos >= GAP / 2 && pos <= segSpan - GAP / 2) return SEGMENTS[i];
    }
  }
  return null;
}

// ── PNG ──
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** scale < 1 이면 그림을 가운데로 줄인다 (마스커블 안전 영역) */
function icon(size, { scale = 1 } = {}) {
  const SS = 5; // 안티에일리어싱
  return png(size, (x, y) => {
    const acc = [0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = (x + (sx + 0.5) / SS) / size, v = (y + (sy + 0.5) / SS) / size;
      const col = shade(0.5 + (u - 0.5) / scale, 0.5 + (v - 0.5) / scale) ?? INK;
      for (let i = 0; i < 3; i++) acc[i] += col[i];
    }
    return [...acc.map((c) => Math.round(c / (SS * SS))), 255]; // 불투명 정사각형 (iOS가 모서리를 둥글게 깎음)
  });
}

// ── SVG (파비콘) ──
const f = (n) => (n * 100).toFixed(2);
const pt = (r, a) => [C.x + r * Math.cos(deg(a)), C.y - r * Math.sin(deg(a))];
function arcPath(a0, a1) {
  const [x0, y0] = pt(R_OUT, a0), [x1, y1] = pt(R_OUT, a1), [x2, y2] = pt(R_IN, a1), [x3, y3] = pt(R_IN, a0);
  const large = a0 - a1 > 180 ? 1 : 0;
  return `M${f(x0)} ${f(y0)}A${f(R_OUT)} ${f(R_OUT)} 0 ${large} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${f(R_IN)} ${f(R_IN)} 0 ${large} 0 ${f(x3)} ${f(y3)}Z`;
}
const rgb = (c) => `rgb(${c.join(',')})`;
const segs = SEGMENTS.map((c, i) => {
  const a0 = A0 - i * segSpan - GAP / 2, a1 = A0 - (i + 1) * segSpan + GAP / 2;
  return `<path d="${arcPath(a0, a1)}" fill="${rgb(c)}"/>`;
}).join('');
const [tx, ty] = pt(NEEDLE_LEN, NEEDLE_DEG);
const [lx, ly] = pt(NEEDLE_W / 2, NEEDLE_DEG + 90), [rx, ry] = pt(NEEDLE_W / 2, NEEDLE_DEG - 90);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="${rgb(INK)}"/>${segs}`
  + `<path d="M${f(lx)} ${f(ly)}L${f(tx)} ${f(ty)}L${f(rx)} ${f(ry)}Z" fill="${rgb(CREAM)}"/>`
  + `<circle cx="${f(C.x)}" cy="${f(C.y)}" r="${f(HUB_R)}" fill="${rgb(ACCENT)}"/><circle cx="${f(C.x)}" cy="${f(C.y)}" r="${f(HUB_IN)}" fill="${rgb(INK)}"/></svg>\n`;

writeFileSync('public/icon-192.png', icon(192));
writeFileSync('public/icon-512.png', icon(512));
writeFileSync('public/icon-maskable-512.png', icon(512, { scale: 0.8 }));
writeFileSync('public/apple-touch-icon.png', icon(180));
writeFileSync('public/icon.svg', svg);
console.log('icons written');
