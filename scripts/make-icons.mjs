// 앱 아이콘 PNG 생성 (외부 패키지 없이). 실행: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [79, 140, 255], FG = [255, 255, 255], DARK = [15, 17, 21];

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
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// 0~1 좌표계의 덤벨 모양 (사각형 합집합)
const RECTS = [
  [0.30, 0.47, 0.70, 0.53], // 손잡이
  [0.22, 0.34, 0.30, 0.66], [0.15, 0.40, 0.22, 0.60], // 왼쪽 원판
  [0.70, 0.34, 0.78, 0.66], [0.78, 0.40, 0.85, 0.60], // 오른쪽 원판
];
const inRoundRect = (u, v, [x0, y0, x1, y1], r) => {
  const cx = Math.max(x0 + r, Math.min(u, x1 - r)), cy = Math.max(y0 + r, Math.min(v, y1 - r));
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
};

function icon(size, { maskable = false, rounded = true } = {}) {
  const SS = 4; // 안티에일리어싱
  const scale = maskable ? 0.72 : 1; // 마스커블은 안전 영역 안에 그림
  return png(size, (x, y) => {
    let bg = 0, fg = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = (x + (sx + 0.5) / SS) / size, v = (y + (sy + 0.5) / SS) / size;
      const inBg = maskable || !rounded ? true : inRoundRect(u, v, [0, 0, 1, 1], 0.22);
      if (!inBg) continue;
      bg++;
      const iu = 0.5 + (u - 0.5) / scale, iv = 0.5 + (v - 0.5) / scale;
      if (RECTS.some((r) => inRoundRect(iu, iv, r, 0.012))) fg++;
    }
    const n = SS * SS;
    if (!bg) return [0, 0, 0, 0];
    const t = fg / bg;
    const col = BG.map((c, i) => Math.round(c * (1 - t) + FG[i] * t));
    return [...col, Math.round((bg / n) * 255)];
  });
}

writeFileSync('public/icon-192.png', icon(192));
writeFileSync('public/icon-512.png', icon(512));
writeFileSync('public/icon-maskable-512.png', icon(512, { maskable: true }));
writeFileSync('public/apple-touch-icon.png', icon(180, { rounded: false }));
writeFileSync('public/icon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="rgb(${BG})"/>${
  RECTS.map(([x0, y0, x1, y1]) => `<rect x="${x0 * 100}" y="${y0 * 100}" width="${((x1 - x0) * 100).toFixed(1)}" height="${((y1 - y0) * 100).toFixed(1)}" rx="1.2" fill="#fff"/>`).join('')
}</svg>\n`);
console.log('icons written', DARK.length);
