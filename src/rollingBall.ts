// 홈을 따라 구르는 돌구슬. 무늬만 굴러가고 빛과 그늘은 제자리에 있어야 공으로 보인다.
export const BALL_R = 16;
const PX = 108;
const TEX = 128;

type Mat = [number, number, number, number, number, number, number, number, number];

/**
 * 반지름 trackR인 원을 따라 theta(rad)만큼 굴렀을 때의 자세(행 우선 3x3).
 * 바닥에 닿아 미끄러지지 않으므로 앞면은 가는 쪽으로 돈다. 축은 x 오른쪽, y 아래, z 보는 쪽.
 * 각도만으로 정해져서, 갔다가 돌아오면 무늬도 처음으로 돌아온다.
 */
export function rollMatrix(theta: number, trackR: number, ballR = BALL_R): Mat {
  const c = trackR / ballR, w = Math.hypot(c, 1);
  const s = Math.sin(w * theta) / w, k = (1 - Math.cos(w * theta)) / (w * w);
  // Q = exp(theta * M), M은 접선 방향 구름에서 자리표 회전을 뺀 것
  const q = [
    1 - k, s, k * c,
    -s, 1 - k * (1 + c * c), s * c,
    k * c, -s * c, 1 - k * c * c,
  ];
  const co = Math.cos(theta), si = Math.sin(theta);
  return [
    co * q[0] - si * q[3], co * q[1] - si * q[4], co * q[2] - si * q[5],
    si * q[0] + co * q[3], si * q[1] + co * q[4], si * q[2] + co * q[5],
    q[6], q[7], q[8],
  ];
}

interface Pixel { at: number; x: number; y: number; z: number; light: number; warm: number; shine: number; alpha: number }

// 고정된 빛: 왼쪽 위에서 비추고, 오른쪽 아래는 홈에서 되비친 빛이 살짝 든다
function shadePixels(): Pixel[] {
  const out: Pixel[] = [], r = PX / 2 - 1;
  const L = [-0.46, -0.6, 0.655], H = [-0.253, -0.33, 0.91];
  for (let j = 0; j < PX; j++) for (let i = 0; i < PX; i++) {
    const x = (i + 0.5 - PX / 2) / r, y = (j + 0.5 - PX / 2) / r, d = Math.hypot(x, y);
    const alpha = Math.max(0, Math.min(1, (1 - d) * r + 0.5));
    if (!alpha) continue;
    const z = Math.sqrt(Math.max(0, 1 - d * d));
    const diff = Math.max(0, x * L[0] + y * L[1] + z * L[2]);
    const spec = Math.max(0, x * H[0] + y * H[1] + z * H[2]);
    const bounce = Math.max(0, x * 0.62 + y * 0.72) * (1 - z) * 0.42;
    out.push({
      at: (j * PX + i) * 4, x, y, z,
      light: (0.3 + 1.02 * diff) * (0.6 + 0.4 * Math.sqrt(z)) + bounce * 0.55,
      warm: bounce * 34,
      shine: 255 * (0.62 * spec ** 90 + 0.13 * spec ** 14),
      alpha: Math.round(alpha * 255),
    });
  }
  return out;
}

/** 구슬 canvas를 준비한다. 돌 이미지가 준비되면 onReady를 한 번 부른다 */
export function createRollingBall(canvas: HTMLCanvasElement, trackR: number, onReady: () => void) {
  const g = canvas.getContext('2d');
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  let tex: Uint8ClampedArray | null = null, mean = [0, 0, 0], theta = 0, alive = true, pixels: Pixel[] = [];
  canvas.width = canvas.height = PX;
  const frame = g?.createImageData(PX, PX);

  function paint() {
    if (!g || !frame || !tex) return;
    const m = rollMatrix(theta, trackR), data = frame.data, half = TEX / 2;
    for (const p of pixels) {
      // 화면의 한 점이 구슬 표면의 어디인지 거꾸로 찾는다
      const a = m[0] * p.x + m[3] * p.y + m[6] * p.z;
      const b = m[1] * p.x + m[4] * p.y + m[7] * p.z;
      const c = m[2] * p.x + m[5] * p.y + m[8] * p.z;
      // 세 방향에서 돌무늬를 입혀 이음매가 없게 섞는다
      let wa = a * a, wb = b * b, wc = c * c;
      wa *= wa; wb *= wb; wc *= wc;
      const sum = wa + wb + wc;
      const u = (a * 0.98 + 1) * half | 0, v = (b * 0.98 + 1) * half | 0, t = (c * 0.98 + 1) * half | 0;
      const ia = (v * TEX + t) * 4, ib = (t * TEX + u) * 4, ic = (u * TEX + v) * 4;
      // 대리석 줄무늬
      const v1 = Math.abs(a * 0.74 + b * 0.31 - c * 0.6 + 0.17 * Math.sin(5.1 * b + 2.2 * c) + 0.07 * Math.sin(11 * c - 6 * a));
      const v2 = Math.abs(b * 0.8 - a * 0.42 + c * 0.43 - 0.38 + 0.13 * Math.sin(6.3 * a - 2.7 * c));
      const vein = 0.44 * Math.max(0, 1 - v1 / 0.075) + 0.3 * Math.max(0, 1 - v2 / 0.05);
      for (let k = 0; k < 3; k++) {
        const stone = (tex[ia + k] * wa + tex[ib + k] * wb + tex[ic + k] * wc) / sum;
        let color = mean[k] * 1.12 + (stone - mean[k]) * 1.7;
        color += ((k === 0 ? 238 : k === 1 ? 222 : 202) - color) * vein;
        data[p.at + k] = color * p.light + p.shine + (k === 0 ? p.warm : k === 1 ? p.warm * 0.6 : p.warm * 0.3);
      }
      data[p.at + 3] = p.alpha;
    }
    g.putImageData(frame, 0, 0);
  }

  function load() {
    const img = new Image();
    img.onload = () => {
      if (!alive || !g) return;
      const c = document.createElement('canvas');
      c.width = c.height = TEX;
      const cg = c.getContext('2d', { willReadFrequently: true });
      if (!cg) return;
      cg.drawImage(img, 0, 0, img.width / 2, img.height / 2, 0, 0, TEX, TEX);
      const next = cg.getImageData(0, 0, TEX, TEX).data;
      mean = [0, 0, 0];
      for (let i = 0; i < next.length; i += 4) for (let k = 0; k < 3; k++) mean[k] += next[i + k];
      mean = mean.map((v) => v / (TEX * TEX));
      const first = !tex;
      tex = next;
      if (first) { pixels = shadePixels(); onReady(); }
      paint();
    };
    img.src = `/textures/stone-clay-${dark.matches ? 'dark' : 'light'}.webp`;
  }
  dark.addEventListener('change', load);
  load();

  return {
    /** x, y는 300x300 다이얼 좌표, deg는 그 위치의 각도 */
    place(x: number, y: number, deg: number) {
      const size = BALL_R * 2;
      canvas.style.transform = `translate3d(${(((x - BALL_R) / size) * 100).toFixed(3)}%, ${(((y - BALL_R) / size) * 100).toFixed(3)}%, 0)`;
      const next = (deg * Math.PI) / 180;
      if (next === theta) return;
      theta = next;
      paint();
    },
    destroy() { alive = false; dark.removeEventListener('change', load); },
  };
}
