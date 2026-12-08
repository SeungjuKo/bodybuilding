// 앱 아이콘 생성 (외부 패키지 없이). 실행: node scripts/make-icons.mjs
// 디자인: 주황 바탕(앱 강조색) 위 크림색 사선 연필 바벨(스플래시 로고 A2와 같음).
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG = hex('#C9470A');
const FG = hex('#F2F0EA');
const LEAD = hex('#5A1F04');
const BAND = hex('#E8A27C');

// 연필 바벨 (0~100 좌표, 가로로 놓인 상태). 뒤에 있는 것이 위에 그려진다.
// rect: [x, y, w, h, 모서리 반경], tri: [[x,y]×3]
const SHAPES = [
  { fill: FG, rect: [24, 44, 50, 12, 2] }, // 연필 몸통 = 손잡이
  { fill: FG, tri: [[24, 44], [24, 56], [9, 50]] }, // 깎은 나무
  { fill: LEAD, tri: [[14, 48], [14, 52], [9, 50]] }, // 연필심
  { fill: BAND, rect: [74, 44, 5, 12, 0] }, // 지우개 띠
  { fill: FG, rect: [79, 44, 9, 12, 3] }, // 지우개
  { fill: FG, rect: [30, 29, 8, 42, 3] }, { fill: FG, rect: [24, 35, 5, 30, 2] }, // 왼쪽 원판(2겹)
  { fill: FG, rect: [60, 29, 8, 42, 3] }, { fill: FG, rect: [69, 35, 5, 30, 2] }, // 오른쪽 원판(2겹)
];
const ROT = -45; // 도: 오른쪽 위로 기울임

const inRoundRect = (x, y, [rx, ry, w, h, r]) => {
  if (x < rx || x > rx + w || y < ry || y > ry + h) return false;
  if (!r) return true;
  const cx = Math.max(rx + r, Math.min(x, rx + w - r)), cy = Math.max(ry + r, Math.min(y, ry + h - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const inTri = (x, y, [[ax, ay], [bx, by], [cx, cy]]) => {
  const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
  const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
  const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const cos = Math.cos((-ROT * Math.PI) / 180), sin = Math.sin((-ROT * Math.PI) / 180);

/** 이 점(0~1)의 색 */
function shade(u, v) {
  // 그림을 ROT만큼 돌린 것 = 점을 반대로 돌려서 가로 그림에 대 본다
  const x = u * 100 - 50, y = v * 100 - 50;
  const px = x * cos - y * sin + 50, py = x * sin + y * cos + 50;
  let col = null;
  for (const s of SHAPES) if (s.tri ? inTri(px, py, s.tri) : inRoundRect(px, py, s.rect)) col = s.fill;
  return col;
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
      const col = shade(0.5 + (u - 0.5) / scale, 0.5 + (v - 0.5) / scale) ?? BG;
      for (let i = 0; i < 3; i++) acc[i] += col[i];
    }
    return [...acc.map((c) => Math.round(c / (SS * SS))), 255]; // 불투명 정사각형 (iOS가 모서리를 둥글게 깎음)
  });
}

// ── SVG (파비콘) ──
const rgb = (c) => `rgb(${c.join(',')})`;
const svgShape = (s) => s.tri
  ? `<polygon points="${s.tri.map((p) => p.join(',')).join(' ')}" fill="${rgb(s.fill)}"/>`
  : `<rect x="${s.rect[0]}" y="${s.rect[1]}" width="${s.rect[2]}" height="${s.rect[3]}" rx="${s.rect[4]}" fill="${rgb(s.fill)}"/>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="${rgb(BG)}"/>`
  + `<g transform="rotate(${ROT} 50 50)">${SHAPES.map(svgShape).join('')}</g></svg>\n`;

writeFileSync('public/icon-192.png', icon(192));
writeFileSync('public/icon-512.png', icon(512));
writeFileSync('public/icon-maskable-512.png', icon(512, { scale: 0.8 }));
writeFileSync('public/apple-touch-icon.png', icon(180));
writeFileSync('public/icon.svg', svg);
console.log('icons written');
