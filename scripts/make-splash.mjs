// iPhone 시작 이미지 생성. 실행: node scripts/make-splash.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// [가로 pt, 세로 pt, 배율]
const devices = [
  [440, 956, 3], [430, 932, 3], [402, 874, 3], [393, 852, 3], [390, 844, 3],
  [428, 926, 3], [375, 812, 3], [414, 896, 3], [414, 896, 2], [375, 667, 2],
];
const backgrounds = {
  light: Buffer.from('ECEAE5', 'hex'),
  dark: Buffer.from('141412', 'hex'),
};
const orange = Buffer.from('C9470A', 'hex');
const cream = Buffer.from('F2F0EA', 'hex');
const samplesPerAxis = 4;

// index.html의 SVG와 같은 100×100 좌표계. [x, y, 너비, 높이, 모서리 반경]
const tile = [0, 0, 100, 100, 22];
const dumbbell = [
  [30, 45, 40, 10, 3],
  [20, 30, 10, 40, 4], [11, 37, 8, 26, 3.5],
  [70, 30, 10, 40, 4], [81, 37, 8, 26, 3.5],
];

function inRoundRect(x, y, [left, top, width, height, radius]) {
  const nearestX = Math.max(left + radius, Math.min(x, left + width - radius));
  const nearestY = Math.max(top + radius, Math.min(y, top + height - radius));
  return (x - nearestX) ** 2 + (y - nearestY) ** 2 <= radius ** 2;
}

function iconColor(x, y, background) {
  if (!inRoundRect(x, y, tile)) return background;

  // 점을 +45° 돌려 가로 덤벨의 좌표와 비교한다.
  const rotatedX = (x - y) * Math.SQRT1_2 + 50;
  const rotatedY = (x + y - 100) * Math.SQRT1_2 + 50;
  return dumbbell.some((rect) => inRoundRect(rotatedX, rotatedY, rect)) ? cream : orange;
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

function splashPng(width, height, scale, background) {
  const rowSize = 1 + width * 3;
  const row = Buffer.alloc(rowSize);
  row.fill(background, 1);
  const pixels = Buffer.alloc(rowSize * height).fill(row);

  // 96pt 아이콘, 16pt 간격, 28pt 글자 줄을 가운데 배치한 웹 스플래시와 맞춘다.
  const size = 96 * scale;
  const left = (width - size) / 2;
  const top = (height - size) / 2 - 22 * scale;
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
for (const [widthPt, heightPt, scale] of devices) {
  const width = widthPt * scale;
  const height = heightPt * scale;
  for (const [mode, background] of Object.entries(backgrounds)) {
    const filename = `${width}x${height}-${mode}.png`;
    writeFileSync(new URL(filename, output), splashPng(width, height, scale, background));
  }
}
console.log(`시작 이미지 ${devices.length * Object.keys(backgrounds).length}장 생성 완료`);
