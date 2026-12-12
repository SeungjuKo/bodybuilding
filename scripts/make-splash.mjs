// iPhone 시작 이미지 생성. 실행: node scripts/make-splash.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// [가로 pt, 세로 pt, 배율, 상태 표시줄 높이 pt]
// 상태 표시줄 스타일이 default라 웹 화면은 상태 표시줄 아래에서 시작한다.
// 그래서 웹 스플래시의 가운데는 화면 가운데보다 상태 표시줄 절반만큼 아래 → 시작 이미지도 같이 내린다.
const devices = [
  [440, 956, 3, 62], [430, 932, 3, 59], [402, 874, 3, 62], [393, 852, 3, 59], [390, 844, 3, 47],
  [428, 926, 3, 47], [375, 812, 3, 44], [414, 896, 3, 44], [414, 896, 2, 48], [375, 667, 2, 20],
];
const backgrounds = {
  light: Buffer.from('ECEAE5', 'hex'),
  dark: Buffer.from('141412', 'hex'),
};
const orange = Buffer.from('C9470A', 'hex');
const cream = Buffer.from('F2F0EA', 'hex');
const lead = Buffer.from('5A1F04', 'hex');
const band = Buffer.from('E8A27C', 'hex');
const samplesPerAxis = 4;

// index.html의 SVG와 같은 100×100 좌표계(연필 바벨 로고). 가로로 눕힌 좌표, 그릴 때 -45° 회전.
const tile = [0, 0, 100, 100, 22];
// [색, 모양] — 뒤에 있는 것이 위에 그려진다. 모양: [x, y, 너비, 높이, 반경] 또는 { tri: [[x,y]×3] }
const shapes = [
  [cream, [24, 44, 50, 12, 2]],
  [cream, { tri: [[24, 44], [24, 56], [9, 50]] }],
  [lead, { tri: [[14, 48], [14, 52], [9, 50]] }],
  [band, [74, 44, 5, 12, 0]],
  [cream, [79, 44, 9, 12, 3]],
  [cream, [30, 29, 8, 42, 3]],
  [cream, [24, 35, 5, 30, 2]],
  [cream, [60, 29, 8, 42, 3]],
  [cream, [69, 35, 5, 30, 2]],
];

function inRoundRect(x, y, [left, top, width, height, radius]) {
  if (x < left || x > left + width || y < top || y > top + height) return false;
  if (!radius) return true;
  const nearestX = Math.max(left + radius, Math.min(x, left + width - radius));
  const nearestY = Math.max(top + radius, Math.min(y, top + height - radius));
  return (x - nearestX) ** 2 + (y - nearestY) ** 2 <= radius ** 2;
}

function inTriangle(x, y, [[ax, ay], [bx, by], [cx, cy]]) {
  const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
  const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
  const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

function iconColor(x, y, background) {
  if (!inRoundRect(x, y, tile)) return background;

  // SVG의 rotate(-45 50 50)를 되돌려(+45°) 가로 좌표와 비교한다.
  const rotatedX = (x - y) * Math.SQRT1_2 + 50;
  const rotatedY = (x + y - 100) * Math.SQRT1_2 + 50;
  let color = orange;
  for (const [fill, shape] of shapes) {
    const hit = shape.tri ? inTriangle(rotatedX, rotatedY, shape.tri) : inRoundRect(rotatedX, rotatedY, shape);
    if (hit) color = fill;
  }
  return color;
}

// make-icons.mjs의 PNG 인코딩 방식으로 불투명 RGB 이미지를 저장한다.
const crcTable = Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function pngChunk(type, data) {
  const payload = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, payload, checksum]);
}

function splashPng(width, height, scale, background, statusBarPt) {
  const rowSize = 1 + width * 3;
  const row = Buffer.alloc(rowSize);
  row.fill(background, 1);
  const pixels = Buffer.alloc(rowSize * height).fill(row);

  // 글자 없이 112pt 아이콘만 가운데 둔 웹 스플래시와 맞춘다.
  const size = 112 * scale;
  const left = (width - size) / 2;
  const top = (height - size) / 2 + (statusBarPt * scale) / 2;
  const sampleCount = samplesPerAxis ** 2;
  for (let y = Math.floor(top); y < Math.ceil(top + size); y++) {
    for (let x = Math.floor(left); x < Math.ceil(left + size); x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < samplesPerAxis; sy++) {
        for (let sx = 0; sx < samplesPerAxis; sx++) {
          const iconX = (x - left + (sx + 0.5) / samplesPerAxis) * 100 / size;
          const iconY = (y - top + (sy + 0.5) / samplesPerAxis) * 100 / size;
          const color = iconColor(iconX, iconY, background);
          for (let channel = 0; channel < 3; channel++) sum[channel] += color[channel];
        }
      }
      const offset = y * rowSize + 1 + x * 3;
      for (let channel = 0; channel < 3; channel++) {
        pixels[offset + channel] = Math.round(sum[channel] / sampleCount);
      }
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const output = new URL('../public/splash/', import.meta.url);
mkdirSync(output, { recursive: true });
for (const [widthPt, heightPt, scale, statusBarPt] of devices) {
  const width = widthPt * scale;
  const height = heightPt * scale;
  for (const [mode, background] of Object.entries(backgrounds)) {
    const filename = `${width}x${height}-${mode}.png`;
    writeFileSync(new URL(filename, output), splashPng(width, height, scale, background, statusBarPt));
  }
}
console.log(`시작 이미지 ${devices.length * Object.keys(backgrounds).length}장 생성 완료`);
