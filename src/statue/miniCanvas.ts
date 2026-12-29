// 석상의 명암을 그대로 둔 채 차오른 부분을 호박색 돌로 바꾼다.
// CSS 합성은 밝은 돌에서 명암이 사라지고 브라우저마다 결과가 달라 픽셀로 계산한다.

type Rgb = readonly [number, number, number];

export interface MiniCompositeBuffers {
  width: number;
  height: number;
  /** 머리 끝과 발바닥의 세로 자리(px) */
  headY: number;
  footY: number;
  marble: HTMLCanvasElement;
  amber: HTMLCanvasElement;
  /** 몸이 있는 곳만 흰 그림. 수면의 빛에 쓴다 */
  light: HTMLCanvasElement;
}

const HEIGHT = 440;
const PAD = 10;
// 체중 다이얼과 같은 흐름: 발 크림 → 머리 테라코타
const STOPS: ReadonlyArray<readonly [number, Rgb]> = [
  [0, [250, 236, 200]],
  [0.36, [243, 179, 104]],
  [0.68, [219, 121, 58]],
  [1, [172, 74, 38]],
];
const RED: Rgb = [214, 74, 58];
const DEEP: Rgb = [92, 30, 14];
const SHINE: Rgb = [255, 246, 226];

// 캐릭터는 얼굴이 탁해지지 않게 꿀색까지만 짙어지고, 옷은 맨살로 보이지 않게 한 단계 짙은 색을 쓴다
const TONED_DEPTH = 0.6;
const TONED_CLOTH_LIFT = 0.3;
const TONED_CLOTH_DIM = 0.92;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function fillColor(heightRatio: number, low: boolean): Rgb {
  if (low) return RED;
  const h = clamp01(heightRatio);
  for (let i = 1; i < STOPS.length; i++) {
    const [at, color] = STOPS[i];
    if (h > at) continue;
    const [from, prev] = STOPS[i - 1];
    const t = (h - from) / (at - from);
    return [mix(prev[0], color[0], t), mix(prev[1], color[1], t), mix(prev[2], color[2], t)];
  }
  return STOPS[STOPS.length - 1][1];
}

/** 밝기 0~1을 받아 어두운 골은 짙은 벽돌색, 밝은 곳은 빛나는 색으로 옮긴다. */
export function shadeAmber(base: Rgb, tone: number, cloth: boolean): Rgb {
  const t = clamp01(tone);
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const dark = mix(DEEP[c], base[c], 0.22);
    const v = t < 0.55
      ? mix(dark, base[c], Math.pow(t / 0.55, 0.9))
      : mix(base[c], SHINE[c], Math.pow((t - 0.55) / 0.45, 1.5) * 0.72);
    out[c] = cloth ? v * 0.72 : v;
  }
  return [out[0], out[1], out[2]];
}

/** 수면의 세로 자리. 0이면 발바닥, 1이면 머리 끝이다. */
export function surfaceY(ratio: number, headY: number, footY: number): number {
  return footY - (footY - headY) * clamp01(ratio);
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas를 쓸 수 없습니다.');
  return { canvas, ctx };
}

export function buildMiniCompositeBuffers(
  image: HTMLImageElement,
  mask: HTMLImageElement,
  headRatio: number,
  footRatio: number,
  low: boolean,
): MiniCompositeBuffers {
  const iw = image.naturalWidth;
  const ih = image.naturalHeight;

  // 그림 둘레의 빈 곳을 잘라 석상이 벽감을 채우게 한다
  const probe = makeCanvas(iw, ih);
  probe.ctx.drawImage(image, 0, 0);
  const px = probe.ctx.getImageData(0, 0, iw, ih).data;
  let x0 = iw, x1 = 0, y0 = ih, y1 = 0;
  for (let y = 0; y < ih; y++) {
    for (let x = 0; x < iw; x++) {
      if (px[(y * iw + x) * 4 + 3] < 24) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 <= x0 || y1 <= y0) { x0 = 0; y0 = 0; x1 = iw - 1; y1 = ih - 1; }
  const sw = x1 - x0 + 1;
  const sh = y1 - y0 + 1;
  const scale = (HEIGHT - PAD) / sh;
  const width = Math.round(sw * scale) + PAD * 2;
  const height = HEIGHT;
  const place = (ctx: CanvasRenderingContext2D, source: HTMLImageElement) => {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, x0, y0, sw, sh, PAD, PAD, sw * scale, sh * scale);
  };
  const headY = PAD + (headRatio * ih - y0) * scale;
  const footY = PAD + (footRatio * ih - y0) * scale;

  const marble = makeCanvas(width, height);
  place(marble.ctx, image);
  const amber = makeCanvas(width, height);
  place(amber.ctx, mask);
  const light = makeCanvas(width, height);

  // 앱의 돌판처럼 따뜻한 상아색으로 맞춘다
  const warm = marble.ctx.getImageData(0, 0, width, height);
  const stone = warm.data;
  for (let i = 0; i < stone.length; i += 4) {
    stone[i] = stone[i] * 1.02;
    stone[i + 2] = stone[i + 2] * 0.962;
  }
  marble.ctx.putImageData(warm, 0, 0);
  const paint = amber.ctx.getImageData(0, 0, width, height);
  const glow = light.ctx.createImageData(width, height);

  // 몸에서 실제로 쓰인 밝기 폭을 0~1로 편다
  const histogram = new Uint32Array(256);
  let count = 0;
  // 옷 색이 있는 캐릭터는 마스크의 초록에 색을 뺀 명암을 따로 담아 온다(파랑 0이 표시)
  let plain = 0;
  let solid = 0;
  for (let i = 0; i < stone.length; i += 4) {
    if (paint.data[i + 3] < 200) continue;
    solid++;
    if (paint.data[i + 2] < 128) plain++;
  }
  const toned = plain * 2 > solid;
  const luma = (i: number) => toned
    ? paint.data[i + 1]
    : 0.299 * stone[i] + 0.587 * stone[i + 1] + 0.114 * stone[i + 2];
  for (let i = 0; i < stone.length; i += 4) {
    if (paint.data[i + 3] < 200) continue;
    histogram[Math.round(luma(i))]++;
    count++;
  }
  const at = (share: number) => {
    let sum = 0;
    for (let v = 0; v < 256; v++) {
      sum += histogram[v];
      if (sum >= count * share) return v;
    }
    return 255;
  };
  const dark = at(0.02);
  const bright = Math.max(dark + 24, at(0.99));

  for (let y = 0; y < height; y++) {
    const h = (footY - y) / (footY - headY);
    const base = fillColor(toned ? h * TONED_DEPTH : h, low);
    const clothBase = toned ? fillColor(h * TONED_DEPTH + TONED_CLOTH_LIFT, low) : base;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const cover = paint.data[i + 3];
      if (!cover) continue;
      const cloth = paint.data[i] < 128;
      const [r, g, b] = shadeAmber(cloth ? clothBase : base, (luma(i) - dark) / (bright - dark), cloth && !toned);
      const dim = cloth && toned ? TONED_CLOTH_DIM : 1;
      paint.data[i] = r * dim;
      paint.data[i + 1] = g * dim;
      paint.data[i + 2] = b * dim;
      glow.data[i] = 255;
      glow.data[i + 1] = low ? 214 : 244;
      glow.data[i + 2] = low ? 204 : 214;
      glow.data[i + 3] = cover;
    }
  }
  amber.ctx.putImageData(paint, 0, 0);
  light.ctx.putImageData(glow, 0, 0);
  return { width, height, headY, footY, marble: marble.canvas, amber: amber.canvas, light: light.canvas };
}

export function renderMiniFrame(canvas: HTMLCanvasElement, buffers: MiniCompositeBuffers, ratio: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height, headY, footY } = buffers;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(buffers.marble, 0, 0);
  if (ratio <= 0) return;

  const full = ratio >= 0.999;
  const top = full ? 0 : Math.round(surfaceY(ratio, headY, footY));
  if (height - top <= 0) return;
  ctx.drawImage(buffers.amber, 0, top, width, height - top, 0, top, width, height - top);
  if (full) return;

  // 수면 바로 아래로 스미는 빛과 얇은 밝은 선
  const depth = 26;
  for (let k = 0; k < depth && top + k < height; k += 2) {
    ctx.globalAlpha = 0.3 * (1 - k / depth) ** 2;
    ctx.drawImage(buffers.light, 0, top + k, width, 2, 0, top + k, width, 2);
  }
  ctx.globalAlpha = 0.9;
  ctx.drawImage(buffers.light, 0, top, width, 3, 0, top, width, 3);
  ctx.globalAlpha = 1;
}
