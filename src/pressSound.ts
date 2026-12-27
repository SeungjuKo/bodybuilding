// 고급 세단 실내 버튼처럼 낮고 짧은 소리. 음원 파일 없이 기기에서 바로 만든다.
// 누르면 살짝 걸렸다가(bump) 바닥에 닿고, 떼면 작게 돌아온다. 음높이를 바꾸면 멜로디처럼 들리므로 결만 조금씩 다르게 한다.
const KEY = 'press-sound';
const VOLUME = 0.75;
const TAKES = 6;

export function pressSoundOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setPressSound(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* 저장이 막힌 환경: 이번 화면에서만 기본값 */ }
}

export type PressKind = 'down' | 'up';
/** 잡음을 한 음역만 남겨 짧게 끊은 소리: [높이 Hz, 좁기, 잦아드는 시간 초, 크기] */
type Burst = [number, number, number, number];

const PLATE = [1, 1.57, 2.13, 2.71]; // 단단한 판의 울림 비율. 배수가 아니라 음으로 들리지 않는다
const PAIR = 1.3; // 맞닿는 두 조각의 크기 비율
const BASE_HZ = 690;
const DECAY = 0.0045;
const BUMP: Burst = [1800, 1.2, 0.0012, 0.35];
const BUMP_LEAD = 0.007;
const CLICK: Burst = [1900, 0.9, 0.0014, 0.45];
const BODY: Burst = [440, 1.3, 0.007, 1.1];
const DEEP: Burst = [260, 1.4, 0.009, 0.5];
const CUT_HZ = 2600;
const SOFT = 0.0004;

export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function addBurst(out: Float32Array, rate: number, rnd: () => number, at: number, [hz, q, decay, amp]: Burst) {
  const w = (2 * Math.PI * hz) / rate, a = Math.sin(w) / (2 * q), c = Math.cos(w);
  const start = Math.round(at * rate), wave: number[] = [];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, peak = 1e-9;
  for (let i = 0; i < Math.min(out.length - start, decay * 9 * rate); i++) {
    const x = (rnd() * 2 - 1) * Math.exp(-i / rate / decay) * Math.min(1, i / (rate * 0.0002));
    const y = (a * x - a * x2 + 2 * c * y1 - (1 - a) * y2) / (1 + a);
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    wave.push(y);
    peak = Math.max(peak, Math.abs(y));
  }
  wave.forEach((y, i) => { out[start + i] += (y / peak) * amp; });
}

/** down: 걸렸다가 바닥에 닿는 소리, up: 돌아와 멈추는 작은 소리. take: 누를 때마다 조금씩 다른 결 */
export function pressWave(kind: PressKind, take: number, rate: number): Float32Array<ArrayBuffer> {
  const up = kind === 'up';
  const rnd = seeded((take + 1) * 97 + (up ? 5000 : 0) + BASE_HZ);
  const out = new Float32Array(Math.round(rate * 0.077));
  if (!up) addBurst(out, rate, rnd, 0, BUMP);
  const at = up ? 0 : BUMP_LEAD * (0.92 + rnd() * 0.16);
  for (const piece of [1, PAIR]) {
    for (const ratio of PLATE) {
      const hz = BASE_HZ * (up ? 1.12 : 1) * piece * ratio * (1 + (rnd() - 0.5) * 0.006);
      const amp = 0.2 * (0.55 + rnd() * 0.45) / ratio, decay = DECAY * (up ? 0.6 : 1) * ratio ** -0.7, phase = rnd() * 6.28, split = 1.002 + rnd() * 0.004;
      const first = Math.round(at * rate);
      for (let i = first; i < out.length; i++) {
        const t = (i - first) / rate, w = 2 * Math.PI * hz * t;
        out[i] += amp * Math.exp(-t / decay) * Math.min(1, t / 0.00025) * (Math.sin(w + phase) + 0.6 * Math.sin(w * split + phase * 2));
      }
    }
  }
  addBurst(out, rate, rnd, at, CLICK);
  if (!up) addBurst(out, rate, rnd, at, DEEP);
  addBurst(out, rate, rnd, at, up ? [BODY[0] * 1.25, BODY[1], BODY[2], BODY[3]] : BODY);

  // 높은 소리를 두 번 깎고 닿는 순간을 무르게 한다
  const a = 1 - Math.exp((-2 * Math.PI * CUT_HZ) / rate), span = Math.round(rate * 0.04), fade = Math.round(rate * 0.012);
  let p = 0, q = 0, energy = 0, peak = 0;
  for (let i = 0; i < out.length; i++) {
    p += a * (out[i] * Math.min(1, i / rate / SOFT) - p);
    q += a * (p - q);
    out[i] = q * Math.min(1, (out.length - 1 - i) / fade);
    if (i < span) energy += out[i] ** 2;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const gain = Math.min(0.104 / Math.sqrt(energy / span), 0.9 / peak) * (up ? 0.55 : 1);
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}

let ctx: AudioContext | null = null;
let buffers: Record<PressKind, AudioBuffer[]> | null = null;
let last = 0;

function open(): AudioContext {
  if (!ctx) {
    // 듣던 음악을 끊지 않고, 아이폰 무음 스위치를 따른다
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'ambient';
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const make = (k: PressKind) => Array.from({ length: TAKES }, (_, take) => {
      const wave = pressWave(k, take, ctx!.sampleRate);
      const buffer = ctx!.createBuffer(1, wave.length, ctx!.sampleRate);
      buffer.copyToChannel(wave, 0);
      return buffer;
    });
    buffers = { down: make('down'), up: make('up') };
  }
  return ctx;
}

/** 아이폰은 손을 뗄 때만 소리 장치를 열어 준다. 손을 떼는 처리 안에서 바로 부른다 */
export function wakePressSound(): void {
  if (typeof AudioContext === 'undefined' || !pressSoundOn()) return;
  try {
    const audio = open();
    if (audio.state !== 'running') void audio.resume().catch(() => undefined);
  } catch { /* 소리를 낼 수 없는 환경 */ }
}

/** 소리를 바로 낼 수 있을 때만 소리 장치를 준다 */
export function runningSound(): AudioContext | null {
  if (typeof AudioContext === 'undefined' || !pressSoundOn()) return null;
  const audio = open();
  if (audio.state !== 'running') void audio.resume().catch(() => undefined);
  return audio.state === 'running' ? audio : null;
}

/** 실패해도 단추 동작에는 영향을 주지 않는다 */
export function playPress(kind: PressKind): void {
  if (typeof AudioContext === 'undefined' || !pressSoundOn()) return;
  try {
    const audio = open(), asked = performance.now();
    const start = () => {
      // 소리 장치가 늦게 깨어나면 뒤늦은 소리는 내지 않는다
      if (performance.now() - asked > 150) return;
      const src = audio.createBufferSource(), gain = audio.createGain();
      // 바로 앞과 같은 결이 되풀이되지 않게 고른다
      last = (last + 1 + Math.floor(Math.random() * (TAKES - 1))) % TAKES;
      src.buffer = buffers![kind][last];
      gain.gain.value = VOLUME;
      src.connect(gain).connect(audio.destination);
      src.start();
    };
    if (audio.state === 'running') start();
    else void audio.resume().then(start, () => undefined);
  } catch { /* 소리를 낼 수 없는 환경 */ }
}
