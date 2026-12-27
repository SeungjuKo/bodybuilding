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

/** 모서리를 깎은 원판 */
function plate(from: number, to: number, r: number, color: Rgb): Part[] {
  const b = Math.min(1.5, (to - from) / 3);
  return [[from, r - b, from + b, r, color], [from + b, r, to - b, r, color], [to - b, r, to, r - b, color]];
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

/** 다이얼이 화면에 온전히 보일 때만 쓸 수 있다 */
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
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const ratio = Math.min(3, devicePixelRatio || 1);
  const width = innerWidth, height = innerHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  canvas.id = 'splash-turn';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  dial.style.opacity = '0';

  const keep: KeyframeAnimationOptions = { fill: 'forwards', easing: 'ease-out' };
  splash.querySelector('#splash-dumbbell')!.animate({ opacity: [1, 0] }, { ...keep, duration: 90, delay: 40 });
  canvas.animate({ opacity: [0, 1] }, { ...keep, duration: 70 });
  // 돌판은 다시 커지며 배경에 녹아든다
  splash.querySelector('#splash-slab')!.animate(
    { opacity: [1, 0], transform: ['scale(0.33333)', 'scale(0.62)'] }, { ...keep, duration: 420, delay: 60 });
  splash.animate({ opacity: [1, 0] }, { ...keep, easing: 'ease-in-out', duration: 420, delay: DURATION - 480 });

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

    const part = ([s0, r0, s1, r1, color]: Part) => {
      if (s1 <= s0) return;
      const x0 = along(s0), x1 = along(s1), big = Math.max(r0, r1) * unit;
      const slope = (r0 - r1) / Math.hypot(s1 - s0, r0 - r1), side = Math.sqrt(1 - slope * slope);
      const fill = ctx.createLinearGradient(0, -big, 0, big);
      for (let i = 0; i <= 8; i++) {
        const v = -1 + i / 4, w = Math.sqrt(Math.max(0, 1 - v * v));
        // 화면에서 보이는 쪽 겉면의 방향과 빛의 방향
        const nx = side * (v * -dirY - w * sin * dirX) + slope * cos * dirX;
        const ny = side * (v * dirX - w * sin * dirY) + slope * cos * dirY;
        const nz = side * w * cos + slope * sin;
        fill.addColorStop(i / 8, tone(color, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]));
      }
      ctx.fillStyle = fill;
      ctx.beginPath();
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
    /** 정면으로 향하는 둥근 면 */
    const face = (s: number, r: number, color: Rgb, img?: HTMLImageElement) => {
      const facing = dirX * cos * LIGHT[0] + dirY * cos * LIGHT[1] + sin * LIGHT[2];
      ctx.save();
      ctx.translate(along(s), 0);
      ctx.scale(Math.max(sin, 0.001), 1);
      const px = r * unit;
      const shown = img ? smooth(0.2, 0.75, sin) * (dark ? blend : 1) : 0;
      ctx.fillStyle = tone(color, Math.min(facing, LIGHT[2] * 1.04));
      ctx.beginPath();
      ctx.arc(0, 0, img ? px - 1.5 * unit : px, 0, Math.PI * 2);
      ctx.fill();
      if (img && shown > 0) {
        ctx.rotate(-spin); // 돌결이 늘 가로로 놓이게
        ctx.globalAlpha = shown;
        ctx.drawImage(img, -px, -px, px * 2, px * 2);
      }
      ctx.restore();
    };
    /** 바닥이나 뒤 원판에 지는 부드러운 그림자 */
    const shadow = (s: number, r: number, gap: number, strength: number) => {
      const px = r * unit;
      ctx.save();
      ctx.rotate(-spin);
      ctx.translate(gap * 0.35, gap * 0.75);
      ctx.rotate(spin);
      ctx.translate(along(s), 0);
      ctx.scale(Math.max(sin, 0.16), 1);
      const g = ctx.createRadialGradient(0, 0, px * 0.72, 0, 0, px * 1.16);
      g.addColorStop(0, `rgba(50,34,20,${strength})`);
      g.addColorStop(0.55, `rgba(50,34,20,${strength * 0.45})`);
      g.addColorStop(1, 'rgba(50,34,20,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, px * 1.16, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(x, y);
    ctx.rotate(spin);
    const rod = (s0: number, s1: number) => part([Math.max(23, s0) - hide, 6, s1 - hide, 6, stone]);
    const lift = 3 * unit;
    shadow(34, BIG_R, lift, 0.34);
    shadow(64, BIG_R, lift, 0.34);
    // 먼 쪽(연필심)부터 가까운 쪽(지우개)으로 그린다
    part([9 - hide, 0.05, 14.2 - hide, 2.1, LEAD]);
    part([14.2 - hide, 2.1, 24 - hide, 6, stone]);
    for (const p of plate(23.5, 28.5, SMALL_R, stone)) part(p);
    face(28.5, SMALL_R, stone, dishImg);
    rod(28.5 + hide, 30 + hide);
    for (const p of plate(30, 38, BIG_R, stone)) part(p);
    face(38, BIG_R * 1.02, stone, plateImg);
    ctx.globalAlpha = sin * cos;
    shadow(38, BIG_R * 0.86, 5 * unit, 0.5); // 앞 원판이 뒤 원판에 드리우는 그늘
    ctx.globalAlpha = 1;
    rod(38 + hide, 60 + hide);
    for (const p of plate(60, 68, BIG_R, stone)) part(p);
    face(68, BIG_R * 1.02, stone, plateImg);
    rod(68 + hide, 69.5 + hide);
    ctx.globalAlpha = sin;
    shadow(68.2, smallR, 1.2 * unit, 0.4);
    ctx.globalAlpha = 1;
    for (const p of plate(69.5, 74.5, smallR, stone)) part(p);
    face(74.5, smallR, stone, dishImg);
    // 원판 앞으로 나온 만큼만 지우개를 그린다
    const out = (s: number) => Math.max(74.5, s - hide);
    part([out(74.5), 6, out(79), 6, stone]);
    part([out(79), 5.6, out(80), 6.4, stone]);
    part([out(80), 6.4, out(87), 6.4, stone]);
    part([out(87), 6.4, out(88.5), 4.6, stone]);
    if (88.5 - hide > 74.5) face(out(88.5), 4.6, stone);
  };

  try {
    await new Promise<void>((resolve) => {
      let began: number | null = null;
      const frame = (now: number) => {
        began ??= now;
        const time = Math.min(1, (now - began) / DURATION);
        draw(time);
        if (time < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
    dial.style.opacity = '';
    splash.remove();
    await canvas.animate({ opacity: [1, 0] }, { duration: REVEAL, easing: 'ease-out', fill: 'forwards' }).finished;
  } finally {
    dial.style.opacity = '';
    canvas.remove();
  }
}
