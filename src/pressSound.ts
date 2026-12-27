// 조약돌 키보드 소리. 음원 파일 없이 기기에서 바로 만든다.
// 조약돌 두 개가 부딪칠 때처럼 배수가 아닌 여러 울림이 아주 빨리 잦아들고, 아래에 낮은 '톡'이 깔린다.
const KEY = 'press-sound';
const VOLUME = 0.32;
const RATE_SPREAD = [0.94, 1.03, 0.98, 1.06, 1];

export function pressSoundOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setPressSound(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* 저장이 막힌 환경: 이번 화면에서만 기본값 */ }
}

/** down: 눌려 바닥에 닿는 소리, up: 돌아오며 나는 작고 높은 소리 */
export function pebbleWave(kind: 'down' | 'up', sampleRate: number): Float32Array<ArrayBuffer> {
  const down = kind === 'down';
  const out = new Float32Array(Math.round(sampleRate * (down ? 0.11 : 0.06)));
  // [주파수 Hz, 크기, 잦아드는 시간 초]
  const modes = down
    ? [[196, 0.55, 0.020], [612, 0.62, 0.016], [1130, 0.50, 0.011], [1874, 0.30, 0.007], [2960, 0.14, 0.004]]
    : [[840, 0.42, 0.010], [1510, 0.40, 0.007], [2480, 0.22, 0.004]];
  let seed = 7, low = 0, peak = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    let v = 0;
    for (const [hz, amp, decay] of modes) v += amp * Math.exp(-t / decay) * Math.sin(2 * Math.PI * hz * t);
    // 돌 표면이 스치는 짧은 잡음. 높은 쪽은 깎아 날카롭지 않게 한다
    seed = (seed * 16807) % 2147483647;
    low += 0.35 * ((seed / 2147483647) * 2 - 1 - low);
    v += low * (down ? 0.9 : 0.5) * Math.exp(-t / 0.0028);
    out[i] = v * Math.min(1, t / 0.0006) * Math.min(1, (out.length - i) / (sampleRate * 0.01));
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const gain = (down ? 1 : 0.42) / peak;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}

let ctx: AudioContext | null = null;
let buffers: Record<'down' | 'up', AudioBuffer> | null = null;
let count = 0;

function open(): AudioContext {
  if (!ctx) {
    // 듣던 음악을 끊지 않고, 아이폰 무음 스위치를 따른다
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'ambient';
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const make = (k: 'down' | 'up') => {
      const wave = pebbleWave(k, ctx!.sampleRate);
      const buffer = ctx!.createBuffer(1, wave.length, ctx!.sampleRate);
      buffer.copyToChannel(wave, 0);
      return buffer;
    };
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

/** 실패해도 단추 동작에는 영향을 주지 않는다 */
export function playPress(kind: 'down' | 'up'): void {
  if (typeof AudioContext === 'undefined' || !pressSoundOn()) return;
  try {
    const audio = open(), asked = performance.now();
    const start = () => {
      // 소리 장치가 늦게 깨어나면 뒤늦은 소리는 내지 않는다
      if (performance.now() - asked > 150) return;
      const src = audio.createBufferSource(), gain = audio.createGain();
      src.buffer = buffers![kind];
      if (kind === 'down') count++;
      src.playbackRate.value = RATE_SPREAD[count % RATE_SPREAD.length];
      gain.gain.value = VOLUME;
      src.connect(gain).connect(audio.destination);
      src.start();
    };
    if (audio.state === 'running') start();
    else void audio.resume().then(start, () => undefined);
  } catch { /* 소리를 낼 수 없는 환경 */ }
}
