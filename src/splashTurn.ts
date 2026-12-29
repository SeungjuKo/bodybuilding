// 스플래시 마지막: 덤벨이 공간에서 돌아 정면을 보고, 큰 원판과 작은 원판이 홈의 체중 다이얼에 맞춰진다.
// 모든 부품은 한 축에 꿴 원뿔대다. 옆에서 보면 원판의 두께가, 정면에서 보면 둥근 면이 보인다.

type Rgb = [number, number, number];
/** 축을 따라 [시작, 시작 반지름, 끝, 끝 반지름] */
type Part = [number, number, number, number, Rgb];
const STONE: Rgb = [225, 218, 208];
const DARK_STONE: Rgb = [44, 37, 31];
const LEAD: Rgb = [70, 34, 20];
const DURATION = 1250;
const REVEAL = 300;
const SMALL_R = 15;
const BIG_R = 21;

// 왼쪽 위 앞에서 오는 빛 (아이콘 그림과 같음)
const LIGHT = (() => {
  const v = [-0.42, -0.74, 0.8], n = Math.hypot(...v);
  return v.map((x) => x / n);
})();

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function tone(base: Rgb, facing: number) {
  const lum = 0.4 + 0.6 * Math.min(1.3, Math.max(0, facing) / LIGHT[2]);
  // 어두운 곳일수록 따뜻한 색으로
  const [r, g, b] = [base[0] * lum ** 0.88, base[1] * lum, base[2] * lum ** 1.15].map((c) => Math.min(255, Math.round(c)));
  return `rgb(${r},${g},${b})`;
}

function loadImage(url: string | undefined) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
const backgroundUrl = (el: Element) => getComputedStyle(el).backgroundImage.match(/url\("?([^")]+)"?\)/)?.[1];

/** 부드러운 원형 그림자를 미리 한 번 그려 둔다 (매 프레임 createRadialGradient 생성 방지) */
function createShadowSprite() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  if (g) {
    const half = size / 2;
    const grad = g.createRadialGradient(half, half, half * (0.72 / 1.16), half, half, half);
    grad.addColorStop(0, 'rgba(50,34,20,1)');
    grad.addColorStop(0.55, 'rgba(50,34,20,0.45)');
    grad.addColorStop(1, 'rgba(50,34,20,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  return c;
}

/** 텍스처 이미지를 목표 크기에 맞춰 미리 그려 두어 매 프레임 큰 WebP 리샘플링을 피한다 */
function bakeSprite(img: HTMLImageElement, maxPx: number): HTMLCanvasElement {
  const size = Math.max(64, Math.min(512, Math.ceil(maxPx)));
  const c = document.createElement('canvas');
  c.width = c.height = size;
  c.getContext('2d')?.drawImage(img, 0, 0, size, size);
  return c;
}

/** 다이얼이 화면에 온전히 보일 때만 쓸 수 있다 */
export function canContinueDialTurn(splash: { isConnected: boolean }, dial: { isConnected: boolean }, dish: { isConnected: boolean }): boolean {
  return splash.isConnected && dial.isConnected && dish.isConnected;
}

export function findDial(): HTMLElement | null {
  const dial = document.querySelector<HTMLElement>('.stone-dial-wrap');
  if (!dial?.querySelector('.stone-bezel .dial-dish')) return null;
  const box = dial.getBoundingClientRect();
  return box.width > 0 && box.top >= 0 && box.bottom <= innerHeight ? dial : null;
}

export async function turnIntoDial(splash: HTMLElement, dial: HTMLElement): Promise<void> {
  const dish = dial.querySelector<HTMLElement>('.dial-dish')!;
  const icon = splash.querySelector<HTMLElement>('#splash-icon')!;
  const [plateImg, dishImg] = await Promise.all([loadImage(backgroundUrl(dial.querySelector('.stone-bezel')!)), loadImage(backgroundUrl(dish))]);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx || !plateImg || !dishImg) throw new Error('다이얼 그림을 준비하지 못함');

  const start = icon.getBoundingClientRect();
  const targetInit = dial.getBoundingClientRect();
  const innerInit = dish.getBoundingClientRect();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const ratio = Math.min(2, devicePixelRatio || 1);
  const box = Math.ceil(Math.max(targetInit.width, start.width) * 1.32);
  const half = box / 2;
  canvas.width = box * ratio;
  canvas.height = box * ratio;
  canvas.style.cssText = `inset:0 auto auto 0;width:${box}px;height:${box}px`;
  canvas.id = 'splash-turn';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  dial.style.opacity = '0';

  const shadowSprite = createShadowSprite();
  const plateSprite = bakeSprite(plateImg, targetInit.width * ratio * 1.02);
  const dishSprite = bakeSprite(dishImg, innerInit.width * ratio);

  const keep: KeyframeAnimationOptions = { fill: 'forwards', easing: 'ease-out' };
  splash.querySelector('#splash-dumbbell')!.animate({ opacity: [1, 0] }, { ...keep, duration: 90, delay: 40 });
  canvas.animate({ opacity: [0, 1] }, { ...keep, duration: 70 });
  // 돌판은 다시 커지며 배경에 녹아든다
  splash.querySelector('#splash-slab')!.animate(
    { opacity: [1, 0], transform: ['scale(0.33333)', 'scale(0.62)'] }, { ...keep, duration: 420, delay: 60 });
  splash.animate({ opacity: [1, 0] }, { ...keep, easing: 'ease-in-out', duration: 420, delay: DURATION - 480 });

  let prevBound = 0;
  const draw = (time: number) => {
    const target = dial.getBoundingClientRect(), inner = dish.getBoundingClientRect();
    const move = inOut(clamp((time - 0.1) / 0.9));
    const tilt = inOut(clamp(time / 0.97)) * (Math.PI / 2);
    const spin = -Math.PI / 4 - inOut(clamp(time / 0.97)) * Math.PI * 0.8;
    const unit = mix((start.width / 100) * 1.1, target.width / 2 / BIG_R, move);
    const x = mix(start.left + start.width / 2, target.left + target.width / 2, move);
    const y = mix(start.top + start.height / 2, target.top + target.height / 2, move);
    const dirX = Math.cos(spin), dirY = Math.sin(spin), sin = Math.sin(tilt), cos = Math.cos(tilt);
    const along = (s: number) => (s - 48.5) * cos * unit;
    // 어두운 모드: 밝은 돌로 돌아야 배경에 묻히지 않는다. 자리에 앉으면서 어두운 돌이 된다
    const blend = dark ? smooth(0.58, 0.96, time) : 0;
    const stone = STONE.map((c, i) => mix(c, DARK_STONE[i], blend)) as Rgb;
    const smallR = mix(SMALL_R, inner.width / 2 / unit, smooth(0.45, 1, time));
    const hide = smooth(0.34, 0.68, time) * 17; // 연필은 원판 뒤로 들어간다
    const shownImg = smooth(0.2, 0.75, sin) * (dark ? blend : 1);

    const gradCache = new Map<string, CanvasGradient>();
    const getGrad = (slope: number, color: Rgb, big: number) => {
      const key = `${slope.toFixed(4)}_${big.toFixed(2)}_${color[0]}`;
      let fill = gradCache.get(key);
      if (fill) return fill;
      const side = Math.sqrt(1 - slope * slope);
      fill = ctx.createLinearGradient(0, -big, 0, big);
      for (let i = 0; i <= 8; i++) {
        const v = -1 + i / 4, w = Math.sqrt(Math.max(0, 1 - v * v));
        // 화면에서 보이는 쪽 겉면의 방향과 빛의 방향
        const nx = side * (v * -dirY - w * sin * dirX) + slope * cos * dirX;
        const ny = side * (v * dirX - w * sin * dirY) + slope * cos * dirY;
        const nz = side * w * cos + slope * sin;
        fill.addColorStop(i / 8, tone(color, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]));
      }
      gradCache.set(key, fill);
      return fill;
    };

    const part = ([s0, r0, s1, r1, color]: Part, coverR = 0, coverS = s1) => {
      if (s1 <= s0) return;
      const x0 = along(s0), x1 = along(s1), big = Math.max(r0, r1) * unit;
      const slope = (r0 - r1) / Math.hypot(s1 - s0, r0 - r1);
      ctx.fillStyle = getGrad(slope, color, big);
      ctx.beginPath();
      // 앞면이 다음 원기둥이나 면에 가려지면 보이는 바깥 테두리만 채워 중복 채우기를 줄인다
      if (coverR > 0 && sin > 0.05) {
        const xc = along(coverS), rxc = coverR * unit * sin, ryc = coverR * unit;
        if (Math.max(r0, r1) <= coverR) {
          ctx.ellipse(x0, 0, r0 * unit * sin, r0 * unit, 0, Math.PI / 2, Math.PI * 1.5);
          ctx.lineTo(r0 <= r1 ? x1 : xc, -(r0 <= r1 ? r1 * unit : ryc));
          ctx.ellipse(xc, 0, rxc, ryc, 0, -Math.PI / 2, Math.PI / 2, true);
          ctx.closePath();
          ctx.fill();
          return;
        }
        if (r0 > r1 && coverR >= r1 && sin >= cos) {
          ctx.ellipse(x0, 0, r0 * unit * sin, r0 * unit, 0, 0, Math.PI * 2);
          ctx.moveTo(xc + rxc, 0);
          ctx.ellipse(xc, 0, rxc, ryc, 0, 0, Math.PI * 2);
          ctx.fill('evenodd');
          return;
        }
      }
      ctx.ellipse(x0, 0, r0 * unit * sin, r0 * unit, 0, 0, Math.PI * 2);
      ctx.closePath();
      ctx.moveTo(x1 + r1 * unit * sin, 0);
      ctx.ellipse(x1, 0, r1 * unit * sin, r1 * unit, 0, 0, Math.PI * 2);
      ctx.closePath();
      ctx.moveTo(x0, -r0 * unit);
      ctx.lineTo(x1, -r1 * unit);
      ctx.lineTo(x1, r1 * unit);
      ctx.lineTo(x0, r0 * unit);
      ctx.closePath();
      ctx.fill();
    };
    /** 모서리를 깎은 원판 */
    const drawPlate = (from: number, to: number, r: number, faceR: number) => {
      const b = Math.min(1.5, (to - from) / 3);
      part([from, r - b, from + b, r, stone], r, from + b);
      part([from + b, r, to - b, r, stone], r, to - b);
      part([to - b, r, to, r - b, stone], shownImg >= 0.999 ? faceR : faceR - 1.5, to);
    };
    /** 정면으로 향하는 둥근 면 */
    const face = (s: number, r: number, color: Rgb, img?: CanvasImageSource, maxRightX = Infinity) => {
      const facing = dirX * cos * LIGHT[0] + dirY * cos * LIGHT[1] + sin * LIGHT[2];
      ctx.save();
      if (maxRightX < Infinity) {
        const xLeft = along(s) - r * unit * sin - 2;
        const w = maxRightX - xLeft;
        if (w <= 0) {
          ctx.restore();
          return;
        }
        const h = r * unit + 2;
        ctx.beginPath();
        ctx.rect(xLeft, -h, w, h * 2);
        ctx.clip();
      }
      ctx.translate(along(s), 0);
      ctx.scale(Math.max(sin, 0.001), 1);
      const px = r * unit;
      const shown = img ? shownImg : 0;
      if (!img || shown < 0.999) {
        ctx.fillStyle = tone(color, Math.min(facing, LIGHT[2] * 1.04));
        ctx.beginPath();
        ctx.arc(0, 0, img ? px - 1.5 * unit : px, 0, Math.PI * 2);
        ctx.fill();
      }
      if (img && shown > 0) {
        ctx.rotate(-spin); // 돌결이 늘 가로로 놓이게
        ctx.globalAlpha = shown;
        ctx.drawImage(img, -px, -px, px * 2, px * 2);
      }
      ctx.restore();
    };
    /** 바닥이나 뒤 원판에 지는 부드러운 그림자 */
    const shadow = (s: number, r: number, gap: number, strength: number) => {
      const rad = r * unit * 1.16;
      const prevAlpha = ctx.globalAlpha;
      ctx.save();
      ctx.rotate(-spin);
      ctx.translate(gap * 0.35, gap * 0.75);
      ctx.rotate(spin);
      ctx.translate(along(s), 0);
      ctx.scale(Math.max(sin, 0.16), 1);
      ctx.globalAlpha = prevAlpha * strength;
      ctx.drawImage(shadowSprite, -rad, -rad, rad * 2, rad * 2);
      ctx.restore();
    };

    const tx = Math.floor(x - half), ty = Math.floor(y - half);
    canvas.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (prevBound > 0) {
      const c0 = Math.max(0, Math.floor(half - prevBound));
      const sz = Math.min(box - c0, Math.ceil(prevBound * 2 + 2));
      ctx.clearRect(c0, c0, sz, sz);
    }
    prevBound = BIG_R * unit * 1.25 + 42 * unit * cos + 10;

    ctx.translate(x - tx, y - ty);
    ctx.rotate(spin);
    const rod = (s0: number, s1: number) => part([Math.max(23, s0) - hide, 6, s1 - hide, 6, stone]);
    const lift = 3 * unit;
    shadow(34, BIG_R, lift, 0.34);
    shadow(64, BIG_R, lift, 0.34);
    const opaqueBigR = shownImg >= 0.999 ? BIG_R * 1.02 : BIG_R * 1.02 - 1.5;
    const rearHidden = sin > 0.2 && (38 - 23.5) * cos <= (opaqueBigR - SMALL_R) * sin && (38 - (9 - hide)) * cos <= opaqueBigR * sin;
    // 먼 쪽(연필심)부터 가까운 쪽(지우개)으로 그린다
    if (!rearHidden) {
      part([9 - hide, 0.05, 14.2 - hide, 2.1, LEAD]);
      part([14.2 - hide, 2.1, 24 - hide, 6, stone]);
      drawPlate(23.5, 28.5, SMALL_R, SMALL_R);
      face(28.5, SMALL_R, stone, dishSprite);
      rod(28.5 + hide, 30 + hide);
    }
    drawPlate(30, 38, BIG_R, BIG_R * 1.02);
    face(38, BIG_R * 1.02, stone, plateSprite, shownImg >= 0.999 ? along(68) + 1 : Infinity);
    ctx.globalAlpha = sin * cos;
    shadow(38, BIG_R * 0.86, 5 * unit, 0.5); // 앞 원판이 뒤 원판에 드리우는 그늘
    ctx.globalAlpha = 1;
    if (!(sin > 0.2 && 30 * cos <= (opaqueBigR - 6) * sin)) {
      rod(38 + hide, 60 + hide);
    }
    drawPlate(60, 68, BIG_R, BIG_R * 1.02);
    face(68, BIG_R * 1.02, stone, plateSprite);
    if (!(sin > 0.2 && smallR > 6 && 1.5 * cos <= (smallR - 6) * sin)) {
      rod(68 + hide, 69.5 + hide);
    }
    ctx.globalAlpha = sin;
    shadow(68.2, smallR, 1.2 * unit, 0.4);
    ctx.globalAlpha = 1;
    drawPlate(69.5, 74.5, smallR, smallR);
    face(74.5, smallR, stone, dishSprite);
    // 원판 앞으로 나온 만큼만 지우개를 그린다
    const out = (s: number) => Math.max(74.5, s - hide);
    part([out(74.5), 6, out(79), 6, stone]);
    part([out(79), 5.6, out(80), 6.4, stone]);
    part([out(80), 6.4, out(87), 6.4, stone]);
    part([out(87), 6.4, out(88.5), 4.6, stone]);
    if (88.5 - hide > 74.5) face(out(88.5), 4.6, stone);
  };

  let aborted = false;
  try {
    await new Promise<void>((resolve) => {
      let began: number | null = null;
      const frame = (now: number) => {
        if (!canContinueDialTurn(splash, dial, dish)) {
          aborted = true;
          splash.remove();
          resolve();
          return;
        }
        began ??= now;
        const time = Math.min(1, (now - began) / DURATION);
        draw(time);
        if (time < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
    if (aborted) return;
    dial.style.opacity = '';
    splash.remove();
    await canvas.animate({ opacity: [1, 0] }, { duration: REVEAL, easing: 'ease-out', fill: 'forwards' }).finished;
  } finally {
    dial.style.opacity = '';
    canvas.remove();
  }
}
