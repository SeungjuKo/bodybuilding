// 고급 세단 실내 버튼처럼 낮고 짧은 소리. 음원 파일 없이 기기에서 바로 만든다.
// 누르면 살짝 걸렸다가(bump) 바닥에 닿고, 떼면 작게 돌아온다. 음높이를 바꾸면 멜로디처럼 들리므로 결만 조금씩 다르게 한다.
const KEY = 'press-sound';
const CHANGE_EVENT = 'press-sound-change';
const VOLUME = 0.75;
const TAKES = 6;
export const PREGEN_RATE = 48000;
const IDLE_SLICE_BUDGET_MS = 2; // 다음 조각 시작 기준: 4배 느린 CPU에서도 한 조각이 8ms를 넘지 않게 제한

export function pressSoundOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setPressSound(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* 저장이 막힌 환경: 이번 화면에서만 기본값 */ }
  if (on) startAudioWarmup();
  else stopAudioWarmup();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
}
export function subscribePressSound(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) {
      if (pressSoundOn()) startAudioWarmup();
      else stopAudioWarmup();
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, listener);
  };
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

/** 한 조각씩 나눠 계산하는 pressWave 생성기. 동기 호출과 동일한 부동소수점 순서 유지 */
function createPressWaveStepper(kind: PressKind, take: number, rate: number): { step: () => boolean; result: () => Float32Array<ArrayBuffer> } {
  const up = kind === 'up';
  const rnd = seeded((take + 1) * 97 + (up ? 5000 : 0) + BASE_HZ);
  const out = new Float32Array(Math.round(rate * 0.077));
  let at = 0;
  let stage = 0;

  const addPlateRange = (piece: number, fromIdx: number, toIdx: number) => {
    for (let r = fromIdx; r < toIdx; r++) {
      const ratio = PLATE[r];
      const hz = BASE_HZ * (up ? 1.12 : 1) * piece * ratio * (1 + (rnd() - 0.5) * 0.006);
      const amp = 0.2 * (0.55 + rnd() * 0.45) / ratio, decay = DECAY * (up ? 0.6 : 1) * ratio ** -0.7, phase = rnd() * 6.28, split = 1.002 + rnd() * 0.004;
      const first = Math.round(at * rate);
      for (let i = first; i < out.length; i++) {
        const t = (i - first) / rate, w = 2 * Math.PI * hz * t;
        out[i] += amp * Math.exp(-t / decay) * Math.min(1, t / 0.00025) * (Math.sin(w + phase) + 0.6 * Math.sin(w * split + phase * 2));
      }
    }
  };

  return {
    step() {
      if (stage === 0) {
        if (!up) addBurst(out, rate, rnd, 0, BUMP);
        at = up ? 0 : BUMP_LEAD * (0.92 + rnd() * 0.16);
        addPlateRange(1, 0, 2);
        stage = 1;
        return true;
      }
      if (stage === 1) {
        addPlateRange(1, 2, PLATE.length);
        stage = 2;
        return true;
      }
      if (stage === 2) {
        addPlateRange(PAIR, 0, 2);
        stage = 3;
        return true;
      }
      if (stage === 3) {
        addPlateRange(PAIR, 2, PLATE.length);
        stage = 4;
        return true;
      }
      if (stage === 4) {
        addBurst(out, rate, rnd, at, CLICK);
        if (!up) addBurst(out, rate, rnd, at, DEEP);
        addBurst(out, rate, rnd, at, up ? [BODY[0] * 1.25, BODY[1], BODY[2], BODY[3]] : BODY);
        stage = 5;
        return true;
      }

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
      stage = 6;
      return false;
    },
    result: () => out,
  };
}

/** down: 걸렸다가 바닥에 닿는 소리, up: 돌아와 멈추는 작은 소리. take: 누를 때마다 조금씩 다른 결 */
export function pressWave(kind: PressKind, take: number, rate: number): Float32Array<ArrayBuffer> {
  const s = createPressWaveStepper(kind, take, rate);
  while (s.step()) { /* 동기 호출 시 전체 단계 실행 */ }
  return s.result();
}

export type IdleStep = () => boolean;
const idleTasks: IdleStep[] = [];
const warmupHooks: (() => void)[] = [];
let warmupStarted = false;
let splashObserver: MutationObserver | null = null;
let idleHandle: { kind: 'idle' | 'timeout'; id: number } | null = null;

function cancelScheduledSlice() {
  if (!idleHandle) return;
  if (idleHandle.kind === 'idle' && typeof cancelIdleCallback === 'function') {
    cancelIdleCallback(idleHandle.id);
  } else {
    clearTimeout(idleHandle.id);
  }
  idleHandle = null;
}

function scheduleNextSlice() {
  if (idleHandle || idleTasks.length === 0 || !pressSoundOn()) return;
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback((deadline) => {
      idleHandle = null;
      runIdleSlice(deadline);
    });
    idleHandle = { kind: 'idle', id };
  } else {
    const id = window.setTimeout(() => {
      idleHandle = null;
      runIdleSlice();
    }, 16);
    idleHandle = { kind: 'timeout', id };
  }
}

function runIdleSlice(deadline?: IdleDeadline) {
  if (!pressSoundOn()) return;
  const start = performance.now();
  while (idleTasks.length > 0) {
    const more = idleTasks[0]();
    if (!more) idleTasks.shift();
    if (performance.now() - start >= IDLE_SLICE_BUDGET_MS) break;
    if (deadline && deadline.timeRemaining() <= 1.5) break;
  }
  if (idleTasks.length > 0 && pressSoundOn()) scheduleNextSlice();
}

/** 스플래시가 사라진 뒤 쉬는 틈에 실행할 파형 생성 작업 등록 */
export function enqueueAudioWarmup(step: IdleStep): void {
  idleTasks.push(step);
  if (warmupStarted && pressSoundOn()) scheduleNextSlice();
}

export function onAudioWarmupStart(fn: () => void): void {
  warmupHooks.push(fn);
  if (warmupStarted && pressSoundOn()) fn();
}

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iP(hone|ad|od)/i.test(ua)) return true;
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1 && !/Chrome|Edg|Firefox/.test(ua);
}

function beginWarmupNow() {
  if (!pressSoundOn()) return;
  if (!warmupStarted) {
    warmupStarted = true;
    for (const fn of warmupHooks) fn();
  }
  scheduleNextSlice();
}

function startAudioWarmup() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !pressSoundOn()) return;
  if (warmupStarted) { scheduleNextSlice(); return; }
  const splash = document.getElementById('splash');
  if (!splash) {
    beginWarmupNow();
    return;
  }
  if (splashObserver) return;
  splashObserver = new MutationObserver(() => {
    if (!document.getElementById('splash')) {
      splashObserver?.disconnect();
      splashObserver = null;
      beginWarmupNow();
    }
  });
  splashObserver.observe(document.body ?? document.documentElement, { childList: true, subtree: true });
}

function stopAudioWarmup() {
  cancelScheduledSlice();
  if (splashObserver) {
    splashObserver.disconnect();
    splashObserver = null;
  }
}

const readyWaves: Record<PressKind, Float32Array<ArrayBuffer>[]> = { down: [], up: [] };
const readyBuffers: Record<PressKind, (AudioBuffer | null)[]> = { down: [], up: [] };
let pressQueued = false;

function queuePressWarmup() {
  if (pressQueued) return;
  pressQueued = true;
  // 첫 클릭 반응성을 위해 down/up 각 0번을 먼저 만들고 나머지 결을 이어서 만든다
  for (let take = 0; take < TAKES; take++) {
    for (const kind of ['down', 'up'] as const) {
      let stepper: ReturnType<typeof createPressWaveStepper> | null = null;
      enqueueAudioWarmup(() => {
        if (!stepper) stepper = createPressWaveStepper(kind, take, PREGEN_RATE);
        const more = stepper.step();
        if (!more) {
          readyWaves[kind].push(stepper.result());
          readyBuffers[kind].push(null);
        }
        return more;
      });
    }
    // 아이폰은 손을 뗄 때 소리 장치가 열리는 규칙을 지키고, 그 외 환경만 0번 파형 직후 유휴 시 미리 열어 첫 터치 지연을 없앤다
    if (take === 0 && !isIOSDevice() && typeof AudioContext !== 'undefined') {
      enqueueAudioWarmup(() => {
        try {
          if (pressSoundOn()) {
            const audio = open();
            bufferFor(audio, 'down', 0);
            bufferFor(audio, 'up', 0);
          }
        } catch { /* 소리를 낼 수 없는 환경 */ }
        return false;
      });
    }
  }
}

onAudioWarmupStart(queuePressWarmup);
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  startAudioWarmup();
}

/** 테스트 전용: 사전 생성 완료 여부 확인 */
export function _pressWarmupReadyCount(kind: PressKind): number {
  return readyWaves[kind].length;
}

let ctx: AudioContext | null = null;
let bufferAudio: AudioContext | null = null;
let last = 0;

function open(): AudioContext {
  if (!ctx) {
    // 듣던 음악을 끊지 않고, 아이폰 무음 스위치를 따른다
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'ambient';
    ctx = new AudioContext({ latencyHint: 'interactive' });
  }
  return ctx;
}

function bufferFor(audio: AudioContext, kind: PressKind, idx: number): AudioBuffer {
  if (bufferAudio !== audio) {
    bufferAudio = audio;
    readyBuffers.down.fill(null);
    readyBuffers.up.fill(null);
  }
  let buf = readyBuffers[kind][idx];
  if (!buf) {
    const wave = readyWaves[kind][idx];
    buf = audio.createBuffer(1, wave.length, PREGEN_RATE);
    buf.copyToChannel(wave, 0);
    readyBuffers[kind][idx] = buf;
  }
  return buf;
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
  // 아이폰은 손을 뗄 때(wakePressSound)만 새 AudioContext를 연다
  if (isIOSDevice() && !ctx) return null;
  const audio = open();
  if (audio.state !== 'running') void audio.resume().catch(() => undefined);
  return audio.state === 'running' ? audio : null;
}

/** 소리가 이미 열려 있으면(비-iOS 유휴 선열기 등) 돌려준다 */
export function openedAudio(): AudioContext | null {
  return ctx;
}

/** 실패해도 단추 동작에는 영향을 주지 않는다 */
export function playPress(kind: PressKind): void {
  if (typeof AudioContext === 'undefined' || !pressSoundOn()) return;
  try {
    // 아이폰은 손을 뗄 때(wakePressSound)만 새 AudioContext를 연다
    if (isIOSDevice() && !ctx) return;
    const audio = open(), asked = performance.now();
    const start = () => {
      // 소리 장치가 늦게 깨어나면 뒤늦은 소리는 내지 않는다
      if (performance.now() - asked > 150) return;
      const count = readyWaves[kind].length;
      // 아직 파형이 하나도 준비되지 않았으면 동기 합성으로 막지 않고 이번 한 번은 소리 없이 넘긴다
      if (count === 0) return;
      const src = audio.createBufferSource(), gain = audio.createGain();
      // 바로 앞과 같은 결이 되풀이되지 않게 고른다 (준비된 파형 중 선택)
      last = count === 1 ? 0 : (last + 1 + Math.floor(Math.random() * (count - 1))) % count;
      src.buffer = bufferFor(audio, kind, last);
      gain.gain.value = VOLUME;
      src.connect(gain).connect(audio.destination);
      src.start();
    };
    if (audio.state === 'running') start();
    else void audio.resume().then(start, () => undefined);
  } catch { /* 소리를 낼 수 없는 환경 */ }
}
