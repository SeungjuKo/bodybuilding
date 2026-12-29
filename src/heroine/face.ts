import * as THREE from 'three';
import type { ExprKey } from './expression';

/** 얼굴 그림이 덮는 범위(미터). build_head_doll.py의 FACE_BOX와 같아야 한다 */
const BOX = { width: 0.24, bottom: 1.355, height: 0.24 };
const SIZE = 1024;
const PX = SIZE / BOX.width;

const LASH = '#2a1510';
const BROW = '#5b3524';
const LINE = '#8a3f30';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

interface FaceState {
  /** 눈을 뜬 정도 0~1 */
  open: number;
  /** 웃어서 아래 눈꺼풀이 올라온 정도 */
  cheer: number;
  /** 졸린 정도 */
  sleepy: number;
  /** 입꼬리 */
  smile: number;
  /** 입을 벌린 정도(웃음) */
  laugh: number;
  yawn: number;
}

function faceFromExpr(w: Record<ExprKey, number>): FaceState {
  const wide = 1 - 0.42 * w.sleepy;
  return {
    open: clamp01(wide * (1 - w.blink) * (1 - 0.9 * w.yawn)),
    cheer: clamp01(0.10 * w.smile + 0.26 * w.bright + 0.46 * w.laugh),
    sleepy: w.sleepy,
    smile: clamp01(0.55 * w.smile + 0.8 * w.bright + w.laugh + 0.16 * w.sleepy),
    laugh: clamp01((0.42 * w.bright + w.laugh) * (1 - w.yawn)),
    yawn: w.yawn,
  };
}

function drawEye(c: CanvasRenderingContext2D, side: 1 | -1, f: FaceState) {
  c.save();
  // 바깥쪽이 +x가 되게 뒤집어 왼눈과 오른눈을 함께 그린다
  c.translate(SIZE / 2 + side * 0.0455 * PX, (BOX.bottom + BOX.height - 1.4935) * PX);
  c.scale(side, 1);
  const w = 0.0262 * PX;
  const h = 0.0282 * PX;
  const closed = f.open < 0.1;
  const top = mix(h * 0.42, -h, f.open);
  const bottom = mix(h * 0.52, mix(h * 0.86, h * 0.52, f.cheer), Math.min(1, f.open * 1.6));

  const upper = (dy = 0) => {
    c.moveTo(-w, h * 0.28 + dy * 0.3);
    c.bezierCurveTo(-w * 0.86, top * 0.92 + dy, w * 0.30, top * 1.22 + dy, w * 1.02, mix(h * 0.40, -h * 0.10, f.open) + dy * 0.4);
  };
  const shape = () => {
    c.beginPath();
    upper();
    c.bezierCurveTo(w * 0.86, bottom * 0.98, -w * 0.52, bottom * 1.20, -w, h * 0.28);
    c.closePath();
  };

  // 눈두덩의 따뜻한 그늘
  const lid = c.createRadialGradient(0, -h * 0.5, 0, 0, -h * 0.45, w * 1.6);
  lid.addColorStop(0, 'rgba(176, 96, 68, 0.26)');
  lid.addColorStop(1, 'rgba(176, 96, 68, 0)');
  c.fillStyle = lid;
  c.beginPath();
  c.ellipse(0, -h * 0.4, w * 1.6, h * 1.35, 0, 0, Math.PI * 2);
  c.fill();

  if (!closed) {
    c.save();
    shape();
    c.fillStyle = '#fffaf4';
    c.fill();
    c.clip();
    // 홍채: 위는 짙고 아래는 맑은 갈색
    const ix = -w * 0.04;
    const iy = mix(h * 0.10, -h * 0.02, f.open);
    const r = h * 0.80;
    const iris = c.createLinearGradient(0, iy - r, 0, iy + r);
    iris.addColorStop(0, '#2c130b');
    iris.addColorStop(0.45, '#6b3219');
    iris.addColorStop(0.8, '#b5652f');
    iris.addColorStop(1, '#d58d4c');
    c.fillStyle = iris;
    c.beginPath();
    c.ellipse(ix, iy, r * 0.86, r, 0, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = r * 0.09;
    c.strokeStyle = 'rgba(38, 16, 9, 0.85)';
    c.stroke();
    c.fillStyle = '#180a06';
    c.beginPath();
    c.ellipse(ix, iy - r * 0.04, r * 0.40, r * 0.48, 0, 0, Math.PI * 2);
    c.fill();
    // 아래쪽에 맺힌 빛
    const glow = c.createRadialGradient(ix, iy + r * 0.62, 0, ix, iy + r * 0.62, r * 0.62);
    glow.addColorStop(0, 'rgba(255, 205, 140, 0.62)');
    glow.addColorStop(1, 'rgba(255, 205, 140, 0)');
    c.fillStyle = glow;
    c.fillRect(ix - r, iy, r * 2, r * 1.2);
    // 윗눈꺼풀이 드리운 그늘
    const shade = c.createLinearGradient(0, top, 0, top + h * 0.75);
    shade.addColorStop(0, 'rgba(60, 26, 18, 0.55)');
    shade.addColorStop(1, 'rgba(60, 26, 18, 0)');
    c.fillStyle = shade;
    c.fillRect(-w * 1.2, top - h * 0.3, w * 2.4, h * 1.1);
    c.restore();
    // 빛 점은 두 눈 모두 같은 쪽(왼쪽 위)에 둔다
    c.save();
    shape();
    c.clip();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.ellipse(ix - side * r * 0.32, iy - r * 0.36, r * 0.25, r * 0.29, 0, 0, Math.PI * 2);
    c.fill();
    c.globalAlpha = 0.85;
    c.beginPath();
    c.ellipse(ix + side * r * 0.34, iy + r * 0.36, r * 0.11, r * 0.13, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  // 윗속눈썹: 바깥으로 갈수록 두꺼워지고 끝이 살짝 올라간다
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.fillStyle = LASH;
  c.beginPath();
  if (closed) {
    // 감은 눈은 부드러운 아래쪽 활 모양
    c.lineWidth = h * 0.15;
    c.strokeStyle = LASH;
    c.moveTo(-w * 0.98, h * 0.22);
    c.quadraticCurveTo(0, h * 0.86, w * 1.02, h * 0.22);
    c.stroke();
    c.lineWidth = h * 0.10;
    for (const [x, y, dx, dy] of [[0.62, 0.50, 0.24, 0.26], [0.88, 0.34, 0.30, 0.16]] as const) {
      c.beginPath();
      c.moveTo(w * x, h * y);
      c.lineTo(w * (x + dx), h * (y + dy));
      c.stroke();
    }
  } else {
    const outY = mix(h * 0.40, -h * 0.10, f.open);
    c.moveTo(-w * 1.02, h * 0.30);
    c.bezierCurveTo(-w * 0.86, top * 0.92, w * 0.30, top * 1.22, w * 1.02, outY);
    c.quadraticCurveTo(w * 1.18, outY - h * 0.10, w * 1.38, outY - h * 0.30);
    c.quadraticCurveTo(w * 1.18, outY - h * 0.26, w * 1.06, outY - h * 0.36);
    c.bezierCurveTo(w * 0.36, top * 1.22 - h * 0.20, -w * 0.80, top * 0.98 - h * 0.12, -w * 1.02, h * 0.30);
    c.fill();
    // 짧은 속눈썹 둘
    c.beginPath();
    c.moveTo(w * 0.72, mix(h * 0.2, -h * 0.55, f.open));
    c.quadraticCurveTo(w * 1.0, mix(h * 0.1, -h * 0.72, f.open), w * 1.14, mix(0, -h * 0.92, f.open));
    c.quadraticCurveTo(w * 0.92, mix(h * 0.0, -h * 0.80, f.open), w * 0.58, mix(h * 0.1, -h * 0.70, f.open));
    c.fill();
    // 쌍꺼풀
    c.strokeStyle = 'rgba(138, 68, 48, 0.75)';
    c.lineWidth = h * 0.055;
    c.beginPath();
    upper(-h * mix(0.42, 0.30, f.open));
    c.stroke();
    // 아랫눈꺼풀
    c.strokeStyle = 'rgba(120, 58, 42, 0.62)';
    c.lineWidth = h * 0.06;
    c.beginPath();
    c.moveTo(w * 0.98, h * 0.06);
    c.bezierCurveTo(w * 0.84, bottom * 0.98, -w * 0.30, bottom * 1.18, -w * 0.62, h * 0.60);
    c.stroke();
  }
  c.restore();
}

function drawBrow(c: CanvasRenderingContext2D, side: 1 | -1, f: FaceState) {
  c.save();
  const rise = 0.0022 * f.laugh + 0.0016 * f.yawn - 0.0022 * f.sleepy;
  c.translate(SIZE / 2 + side * 0.0470 * PX, (BOX.bottom + BOX.height - 1.5385 - rise) * PX);
  c.scale(side, 1);
  // 졸리면 안쪽 눈썹이 살짝 올라가 순한 인상이 된다
  c.rotate(mix(0.05, 0.17, Math.max(f.sleepy, f.yawn)));
  const w = 0.0225 * PX;
  const g = c.createLinearGradient(-w, 0, w, 0);
  g.addColorStop(0, 'rgba(91, 53, 36, 0.70)');
  g.addColorStop(0.3, BROW);
  g.addColorStop(1, BROW);
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(-w, w * 0.16);
  c.quadraticCurveTo(-w * 1.06, -w * 0.10, -w * 0.88, -w * 0.13);
  c.quadraticCurveTo(w * 0.20, -w * 0.44, w * 1.08, w * 0.22);
  c.quadraticCurveTo(w * 0.24, -w * 0.10, -w, w * 0.16);
  c.fill();
  c.restore();
}

function drawMouth(c: CanvasRenderingContext2D, f: FaceState) {
  c.save();
  c.translate(SIZE / 2, (BOX.bottom + BOX.height - 1.4255) * PX);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (f.yawn > 0.08) {
    // 작고 동그란 하품
    const w = mix(0.007, 0.0112, f.yawn) * PX;
    const h = mix(0.002, 0.0145, f.yawn) * PX;
    c.fillStyle = '#7c2f2a';
    c.beginPath();
    c.ellipse(0, h * 0.35, w, h, 0, 0, Math.PI * 2);
    c.fill();
    c.save();
    c.clip();
    c.fillStyle = '#dd7f74';
    c.beginPath();
    c.ellipse(0, h * 1.25, w * 0.85, h * 0.6, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
    c.strokeStyle = LINE;
    c.lineWidth = 0.0013 * PX;
    c.stroke();
    c.restore();
    return;
  }
  const w = mix(0.0135, 0.0232, f.smile) * PX;
  const lift = mix(0.0002, 0.0066, f.smile) * PX;
  if (f.laugh > 0.06) {
    const drop = mix(0.0030, 0.0170, f.laugh) * PX;
    const path = () => {
      c.beginPath();
      c.moveTo(-w, -lift);
      c.quadraticCurveTo(0, lift * 0.55, w, -lift);
      c.bezierCurveTo(w * 0.86, drop * 0.78, w * 0.42, drop * 1.12, 0, drop * 1.12);
      c.bezierCurveTo(-w * 0.42, drop * 1.12, -w * 0.86, drop * 0.78, -w, -lift);
      c.closePath();
    };
    path();
    c.fillStyle = '#80302b';
    c.fill();
    c.save();
    path();
    c.clip();
    // 혀와 윗니
    c.fillStyle = '#e08a7d';
    c.beginPath();
    c.ellipse(0, drop * 1.18, w * 0.62, drop * 0.52, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#fffaf2';
    c.beginPath();
    c.moveTo(-w, -lift - 4);
    c.quadraticCurveTo(0, lift * 0.55 - 4, w, -lift - 4);
    c.quadraticCurveTo(w * 0.72, drop * 0.30, 0, drop * 0.44 + lift * 0.2);
    c.quadraticCurveTo(-w * 0.72, drop * 0.30, -w, -lift - 4);
    c.fill();
    c.restore();
    path();
    c.strokeStyle = LINE;
    c.lineWidth = 0.0013 * PX;
    c.stroke();
  } else {
    // 도톰한 입술의 엷은 색과 미소 선
    c.fillStyle = 'rgba(214, 112, 98, 0.62)';
    c.beginPath();
    c.moveTo(-w * 0.72, -lift * 0.35);
    c.quadraticCurveTo(-w * 0.30, -lift * 0.35 - 0.0042 * PX, 0, 0.0002 * PX - 0.0022 * PX);
    c.quadraticCurveTo(w * 0.30, -lift * 0.35 - 0.0042 * PX, w * 0.72, -lift * 0.35);
    c.quadraticCurveTo(0, lift + 0.0092 * PX, -w * 0.72, -lift * 0.35);
    c.fill();
    c.strokeStyle = LINE;
    c.lineWidth = 0.0017 * PX;
    c.beginPath();
    c.moveTo(-w, -lift);
    c.quadraticCurveTo(0, lift * 1.15 + 0.0012 * PX, w, -lift);
    c.stroke();
    c.fillStyle = 'rgba(255, 236, 226, 0.55)';
    c.beginPath();
    c.ellipse(0, lift * 0.6 + 0.0033 * PX, w * 0.22, 0.0010 * PX, 0, 0, Math.PI * 2);
    c.fill();
  }
  // 입꼬리
  if (f.smile > 0.3) {
    c.strokeStyle = `rgba(150, 74, 56, ${0.5 * f.smile})`;
    c.lineWidth = 0.0012 * PX;
    for (const s of [-1, 1]) {
      c.beginPath();
      c.arc(s * (w + 0.0004 * PX), -lift, 0.0028 * PX, s > 0 ? -0.9 : Math.PI - 0.5, s > 0 ? 0.5 : Math.PI + 0.9);
      c.stroke();
    }
  }
  c.restore();
}

/** inkOnly면 홍조와 그늘을 빼고 눈·눈썹·입만 그린다(물들지 않을 곳을 고를 때) */
function drawFace(c: CanvasRenderingContext2D, f: FaceState, inkOnly: boolean) {
  c.clearRect(0, 0, SIZE, SIZE);
  const at = (y: number) => (BOX.bottom + BOX.height - y) * PX;
  const spot = (x: number, y: number, r: number, color: string, alpha: number, squash = 0.72) => {
    c.save();
    c.translate(SIZE / 2 + x * PX, at(y));
    c.scale(1, squash);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r * PX);
    g.addColorStop(0, `rgba(${color}, ${alpha})`);
    g.addColorStop(0.5, `rgba(${color}, ${alpha * 0.55})`);
    g.addColorStop(1, `rgba(${color}, 0)`);
    c.fillStyle = g;
    c.fillRect(-r * PX, -r * PX, r * 2 * PX, r * 2 * PX);
    c.restore();
  };
  if (!inkOnly) {
    const blush = 0.40 + 0.14 * f.smile;
    spot(-0.0640, 1.4535, 0.0300, '226, 104, 82', blush);
    spot(0.0640, 1.4535, 0.0300, '226, 104, 82', blush);
    spot(0, 1.4590, 0.0150, '222, 110, 84', 0.30, 0.8);
    spot(0, 1.4640, 0.0042, '255, 244, 232', 0.75, 1);
  }
  for (const side of [-1, 1] as const) {
    drawEye(c, side, f);
    drawBrow(c, side, f);
  }
  drawMouth(c, f);
}

export function createFaceTexture(anisotropy: number, inkOnly = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return {
    texture,
    update(weights: Record<ExprKey, number>) {
      drawFace(ctx, faceFromExpr(weights), inkOnly);
      texture.needsUpdate = true;
    },
  };
}
