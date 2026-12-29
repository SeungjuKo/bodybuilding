import { addBurst, enqueueAudioWarmup, onAudioWarmupStart, openedAudio, PREGEN_RATE, runningSound, seeded, type IdleStep } from './pressSound';

// 크리스털 구슬이 대리석 홈을 구르는 소리. 녹음을 되풀이하지 않고 구른 거리와 빠르기에서 바로 만든다.
// 돌결을 넘을 때마다 구슬이 맑게 울리고(grain), 그 사이를 옅은 지속음(sing)과 방의 잔향이 이어 끊기지 않게 한다.
const BALL_HZ = 3150; // 구슬의 가장 낮은 울림
const RING = 0.085; // 울림이 잦아드는 시간(초)
const TILT = 1.35; // 클수록 높은 울림이 작아 둥글다
const TOUCH = 0.0014; // 닿는 순간의 무른 정도(초)
const BODY = 0.03; // 대리석 바닥이 받쳐 주는 소리
const GRAIN_GAP = 6; // 돌결 사이 거리
const GRAIN_GAIN = 0.13;
const SING_GAIN = 0.1;
const ROOM_GAIN = 0.3;
const SETTLE_SEC = 0.14; // 멈춘 뒤 스러지는 시간
const BALL_MODES = [1, 1.51, 2.02, 2.66, 3.38]; // 단단한 공의 울림 비율. 배수가 아니라 음계로 들리지 않는다
const FULL_SPEED = 1100; // 이보다 빠르면 더 커지지 않는다 (다이얼 좌표/초)
const MIN_SPEED = 10;
const MAX_GRAINS_PER_SEC = 75;
const BALL_TURN = 100; // 구슬이 한 바퀴 도는 거리
const REST_SEC = 0.06; // 이만큼 움직임이 없으면 멈춘 것으로 본다
const GRAIN_TAKES = 10;
const SING_SAMPLE_CHUNK = 16000; // ~0.15ms(1x) / ~0.6ms(4x) 단위로 분할

/** 빠르기를 0~1 세기로. 느릴 때도 들리고 빠를 때 갑자기 커지지 않게 완만하게 둔다 */
export function rollLevel(speed: number): number {
  if (!(speed > MIN_SPEED)) return 0;
  return Math.min(1, speed / FULL_SPEED) ** 0.5;
}

function normalize(out: Float32Array<ArrayBuffer>, peakTo: number) {
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9);
  for (let i = 0; i < out.length; i++) out[i] *= peakTo / peak;
  return out;
}

/** 한 조각씩 나눠 계산하는 singWave 생성기. 동기 호출과 동일한 부동소수점 순서 유지 */
function createSingWaveStepper(rate: number): { step: IdleStep; result: () => Float32Array<ArrayBuffer> } {
  const len = Math.round(rate * 2.3), lap = Math.round(rate * 0.3), raw = new Float32Array(len + lap), rnd = seeded(73);
  const passes: { w: number; k: number; amp: number }[] = [];
  for (const ratio of BALL_MODES.slice(0, 4)) {
    // 두 개를 조금 어긋나게 겹쳐 한 음으로 들리지 않게 한다
    for (const detune of [0.985, 1.017]) {
      const w = (2 * Math.PI * BALL_HZ * ratio * detune) / rate, k = Math.exp(-1 / (rate * 0.0045)), amp = ratio ** -TILT * (1 - k);
      passes.push({ w, k, amp });
    }
  }
  let passIdx = 0, sampleIdx = 0, y1 = 0, y2 = 0;
  let finalizeStage = 0, peak = 1e-9;
  const out = new Float32Array(len);

  return {
    step() {
      if (passIdx < passes.length) {
        const { w, k, amp } = passes[passIdx];
        const twoKCos = 2 * k * Math.cos(w), kSq = k * k;
        const end = Math.min(raw.length, sampleIdx + SING_SAMPLE_CHUNK);
        for (let i = sampleIdx; i < end; i++) {
          const y = amp * (rnd() * 2 - 1) + twoKCos * y1 - kSq * y2;
          y2 = y1; y1 = y;
          raw[i] += y;
        }
        sampleIdx = end;
        if (sampleIdx >= raw.length) {
          passIdx++;
          sampleIdx = 0;
          y1 = 0;
          y2 = 0;
        }
        return true;
      }
      if (finalizeStage === 0) {
        const end = Math.min(len, sampleIdx + SING_SAMPLE_CHUNK);
        for (let i = sampleIdx; i < end; i++) {
          const t = i / lap;
          const v = i < lap ? raw[i] * Math.sqrt(t) + raw[len + i] * Math.sqrt(1 - t) : raw[i];
          out[i] = v;
          const a = Math.abs(v);
          if (a > peak) peak = a;
        }
        sampleIdx = end;
        if (sampleIdx >= len) {
          finalizeStage = 1;
          sampleIdx = 0;
        }
        return true;
      }
      const scale = 0.8 / peak;
      const end = Math.min(len, sampleIdx + SING_SAMPLE_CHUNK * 2);
      for (let i = sampleIdx; i < end; i++) out[i] *= scale;
      sampleIdx = end;
      return sampleIdx < len;
    },
    result: () => out,
  };
}

/** 구슬이 구르는 동안 이어지는 옅은 울림. 잡음을 구슬의 울림 높이만 남겨 만든다 */
export function singWave(rate: number): Float32Array<ArrayBuffer> {
  const s = createSingWaveStepper(rate);
  while (s.step()) { /* 동기 호출 시 전체 단계 실행 */ }
  return s.result();
}

function createRoomEchoStepper(rate: number): { step: IdleStep; result: () => [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] } {
  const len = Math.round(rate * 0.55);
  const channels: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(len), new Float32Array(len)];
  let side = 0;
  return {
    step() {
      const rnd = seeded(501 + side), wave = channels[side];
      let soft = 0;
      for (let i = 0; i < wave.length; i++) {
        const t = i / rate;
        soft += 0.45 * (rnd() * 2 - 1 - soft);
        wave[i] = soft * Math.exp(-t / 0.11) * Math.min(1, t / 0.012);
      }
      side++;
      return side < 2;
    },
    result: () => channels,
  };
}

/** 조용한 방의 잔향. 좌우가 달라 넓게 들린다 */
function roomEcho(audio: BaseAudioContext, precomputed?: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] | null): AudioBuffer {
  const rate = audio.sampleRate;
  let channels = precomputed && rate === PREGEN_RATE ? precomputed : null;
  if (!channels) {
    const s = createRoomEchoStepper(rate);
    while (s.step()) { /* 동기 폴백 */ }
    channels = s.result();
  }
  const echo = audio.createBuffer(2, channels[0].length, rate);
  echo.copyToChannel(channels[0], 0);
  echo.copyToChannel(channels[1], 1);
  return echo;
}

/** 한 조각씩 나눠 계산하는 grainWave 생성기. 동기 호출과 동일한 부동소수점 순서 유지 */
function createGrainWaveStepper(take: number, rate: number): { step: IdleStep; result: () => Float32Array<ArrayBuffer> } {
  const rnd = seeded(311 * (take + 1)), out = new Float32Array(Math.round(rate * (RING * 6 + 0.01)));
  let modeIdx = 0;
  return {
    step() {
      while (modeIdx < BALL_MODES.length) {
        const ratio = BALL_MODES[modeIdx++];
        const hz = BALL_HZ * ratio * (1 + (rnd() - 0.5) * 0.008), amp = (0.35 + rnd() * 0.65) * ratio ** -TILT, decay = RING * ratio ** -0.8, phase = rnd() * 6.28;
        if (hz > 14000) continue;
        for (let i = 0; i < out.length; i++) {
          const t = i / rate;
          out[i] += amp * Math.exp(-t / decay) * Math.min(1, t / TOUCH) * Math.sin(2 * Math.PI * hz * t + phase);
        }
        return true;
      }
      normalize(out, 1);
      addBurst(out, rate, rnd, 0, [760, 1.6, 0.003, BODY]);
      const fade = Math.round(rate * 0.004);
      for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
      normalize(out, 0.7);
      return false;
    },
    result: () => out,
  };
}

/** 돌결 하나를 넘을 때 구슬이 맑게 울리는 소리. 높이는 그대로 두고 울림의 섞임만 달리한다 */
export function grainWave(take: number, rate: number): Float32Array<ArrayBuffer> {
  const s = createGrainWaveStepper(take, rate);
  while (s.step()) { /* 동기 호출 시 전체 단계 실행 */ }
  return s.result();
}

function finalizeKnockWave(grain3: Float32Array, rate: number): Float32Array<ArrayBuffer> {
  const rnd = seeded(97), out = new Float32Array(Math.round(rate * 0.2));
  out.set(grain3.subarray(0, out.length));
  addBurst(out, rate, rnd, 0, [620, 1.8, 0.008, 0.5]);
  const fade = Math.round(rate * 0.01);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return normalize(out, 0.8);
}

/** 홈 끝에 닿아 멈추는 소리 */
export function knockWave(rate: number): Float32Array<ArrayBuffer> {
  return finalizeKnockWave(grainWave(3, rate), rate);
}

interface RollSources {
  sing(): AudioBuffer | null;
  grains(): AudioBuffer[];
  knock(): AudioBuffer | null;
  roomEcho: AudioBuffer;
}

function buildRollerWithSources(audio: BaseAudioContext, sources: RollSources) {
  const tone = audio.createBiquadFilter(), singGain = audio.createGain();
  tone.type = 'lowpass';
  tone.Q.value = 0.5;
  singGain.gain.value = 0;
  const out = audio.createGain();
  out.connect(audio.destination);
  const room = audio.createConvolver(), wet = audio.createGain();
  room.buffer = sources.roomEcho;
  wet.gain.value = ROOM_GAIN;
  out.connect(room).connect(wet).connect(audio.destination);
  tone.connect(singGain).connect(out);

  let source: AudioBufferSourceNode | null = null;
  let speed = 0, lastAt = -1, untilGrain = 2, turned = 0;

  const shot = (sound: AudioBuffer, volume: number, at: number, pitch: number) => {
    const src = audio.createBufferSource(), gain = audio.createGain();
    src.buffer = sound;
    src.playbackRate.value = pitch;
    gain.gain.value = volume;
    src.connect(gain).connect(out);
    src.start(at);
  };

  return {
    /** 한 장면 동안 구른 거리. hitEnd면 홈 끝에 막 닿은 것 */
    move(distance: number, hitEnd: boolean, now = audio.currentTime) {
      const gap = now - lastAt, resting = lastAt < 0 || gap > REST_SEC;
      const seconds = resting ? 1 / 60 : Math.max(gap, 1 / 240);
      lastAt = now;
      const measured = distance / seconds;
      speed = resting ? measured * 0.5 : speed + (measured - speed) * (1 - Math.exp(-seconds / 0.03));
      const level = rollLevel(speed);

      const sing = sources.sing();
      if (level > 0 && sing) {
        if (!source) {
          const src = audio.createBufferSource();
          src.buffer = sing;
          src.loop = true;
          src.connect(tone);
          src.onended = () => { if (source === src) source = null; };
          src.start(now, Math.random() * 1.5);
          source = src;
        }
        source.stop(now + 1.5); // 움직이는 동안 계속 미뤄지고, 멈추면 스스로 꺼진다
        tone.frequency.setTargetAtTime(5000 + 6000 * level, now, 0.04);
      }
      singGain.gain.cancelScheduledValues(now);
      singGain.gain.setTargetAtTime(level * SING_GAIN, now, 0.05);
      singGain.gain.setTargetAtTime(0, now + REST_SEC, SETTLE_SEC);

      const grains = sources.grains();
      const spacing = Math.max(GRAIN_GAP, speed / MAX_GRAINS_PER_SEC);
      for (let left = distance; left > 0 && level > 0;) {
        if (untilGrain > left) { untilGrain -= left; break; }
        left -= untilGrain;
        untilGrain = spacing * (0.72 + Math.random() * 0.56);
        if (grains.length > 0) {
          const at = now + (1 - left / distance) * seconds;
          turned += spacing;
          const sway = 0.82 + 0.18 * Math.sin((turned / BALL_TURN) * 2 * Math.PI); // 구슬이 도는 결
          shot(grains[Math.floor(Math.random() * grains.length)], GRAIN_GAIN * (0.35 + 0.65 * level) * sway * (0.6 + Math.random() * 0.4), at, 0.99 + Math.random() * 0.02);
        }
      }
      const knock = hitEnd && level > 0.08 ? sources.knock() : null;
      if (knock) shot(knock, GRAIN_GAIN * 1.2 * (0.4 + 0.6 * level), now, 1);
    },
  };
}

export function createRoller(audio: BaseAudioContext) {
  const buffer = (wave: Float32Array<ArrayBuffer>) => {
    const b = audio.createBuffer(1, wave.length, audio.sampleRate);
    b.copyToChannel(wave, 0);
    return b;
  };
  const sing = buffer(singWave(audio.sampleRate));
  const grains = Array.from({ length: GRAIN_TAKES }, (_, i) => buffer(grainWave(i, audio.sampleRate)));
  const knock = buffer(knockWave(audio.sampleRate));
  return buildRollerWithSources(audio, {
    sing: () => sing,
    grains: () => grains,
    knock: () => knock,
    roomEcho: roomEcho(audio),
  });
}

let readyRoomEcho: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] | null = null;
let readySing: Float32Array<ArrayBuffer> | null = null;
const readyGrains: (Float32Array<ArrayBuffer> | null)[] = Array(GRAIN_TAKES).fill(null);
let readyKnock: Float32Array<ArrayBuffer> | null = null;
let rollQueued = false;

function queueRollWarmup() {
  if (rollQueued) return;
  rollQueued = true;

  // 1. 방 잔향 + 첫 구슬 결(0번, 3번)을 먼저 준비해 첫 드래그부터 바로 반응할 수 있게 한다
  let echoStepper: ReturnType<typeof createRoomEchoStepper> | null = null;
  enqueueAudioWarmup(() => {
    if (!echoStepper) echoStepper = createRoomEchoStepper(PREGEN_RATE);
    const more = echoStepper.step();
    if (!more) readyRoomEcho = echoStepper.result();
    return more;
  });

  const enqueueGrain = (take: number) => {
    let grainStepper: ReturnType<typeof createGrainWaveStepper> | null = null;
    enqueueAudioWarmup(() => {
      if (!grainStepper) grainStepper = createGrainWaveStepper(take, PREGEN_RATE);
      const more = grainStepper.step();
      if (!more) readyGrains[take] = grainStepper.result();
      return more;
    });
  };

  enqueueGrain(0);
  enqueueGrain(3);

  enqueueAudioWarmup(() => {
    if (readyGrains[3]) readyKnock = finalizeKnockWave(readyGrains[3], PREGEN_RATE);
    return false;
  });

  let singStepper: ReturnType<typeof createSingWaveStepper> | null = null;
  enqueueAudioWarmup(() => {
    if (!singStepper) singStepper = createSingWaveStepper(PREGEN_RATE);
    const more = singStepper.step();
    if (!more) readySing = singStepper.result();
    return more;
  });

  for (let i = 1; i < GRAIN_TAKES; i++) {
    if (i !== 3) enqueueGrain(i);
  }

  // 비-iOS에서 AudioContext가 유휴 시 이미 열렸다면 Convolver·AudioBuffer도 하나씩 나눠 미리 연결한다
  let built: ReturnType<typeof createRollerFromWarmup> | null = null;
  enqueueAudioWarmup(() => {
    try {
      const audio = openedAudio();
      if (audio && readyRoomEcho && (!roller || roller.audio !== audio)) {
        built = createRollerFromWarmup(audio);
        roller = { audio, move: built.move };
      }
    } catch { /* 소리를 낼 수 없는 환경 */ }
    return false;
  });
  enqueueAudioWarmup(() => { built?.warmSing(); return false; });
  enqueueAudioWarmup(() => { built?.warmKnock(); return false; });
  for (let i = 0; i < GRAIN_TAKES; i++) {
    enqueueAudioWarmup(() => { built?.warmGrain(i); return false; });
  }
}

onAudioWarmupStart(queueRollWarmup);

/** 테스트 전용: 구슬 사전 생성 준비 여부 */
export function _rollWarmupReadyCount(): { sing: boolean; grains: number; knock: boolean; echo: boolean } {
  return {
    sing: readySing !== null,
    grains: readyGrains.filter(Boolean).length,
    knock: readyKnock !== null,
    echo: readyRoomEcho !== null,
  };
}

let roller: { audio: AudioContext; move: ReturnType<typeof createRoller>['move'] } | null = null;

function createRollerFromWarmup(audio: AudioContext) {
  let singBuf: AudioBuffer | null = null;
  const grainBufs: (AudioBuffer | null)[] = Array(GRAIN_TAKES).fill(null);
  let knockBuf: AudioBuffer | null = null;
  let cachedGrainCount = 0;
  let cachedGrainsList: AudioBuffer[] = [];

  const toBuf = (wave: Float32Array<ArrayBuffer>) => {
    const b = audio.createBuffer(1, wave.length, PREGEN_RATE);
    b.copyToChannel(wave, 0);
    return b;
  };

  return {
    move: buildRollerWithSources(audio, {
      sing() {
        if (!singBuf && readySing) singBuf = toBuf(readySing);
        return singBuf;
      },
      grains() {
        let readyCount = 0;
        let converted = false;
        for (let i = 0; i < GRAIN_TAKES; i++) {
          if (readyGrains[i]) {
            if (!grainBufs[i] && !converted) {
              grainBufs[i] = toBuf(readyGrains[i]!);
              converted = true;
            }
            if (grainBufs[i]) readyCount++;
          }
        }
        if (readyCount !== cachedGrainCount) {
          cachedGrainCount = readyCount;
          cachedGrainsList = grainBufs.filter((b): b is AudioBuffer => b !== null);
        }
        return cachedGrainsList;
      },
      knock() {
        if (!knockBuf && readyKnock) knockBuf = toBuf(readyKnock);
        return knockBuf;
      },
      roomEcho: roomEcho(audio, readyRoomEcho),
    }).move,
    warmSing() {
      if (readySing && !singBuf) singBuf = toBuf(readySing);
    },
    warmKnock() {
      if (readyKnock && !knockBuf) knockBuf = toBuf(readyKnock);
    },
    warmGrain(i: number) {
      if (readyGrains[i] && !grainBufs[i]) grainBufs[i] = toBuf(readyGrains[i]!);
      cachedGrainCount = grainBufs.filter(Boolean).length;
      cachedGrainsList = grainBufs.filter((b): b is AudioBuffer => b !== null);
    },
  };
}

/** 실패해도 다이얼 동작에는 영향을 주지 않는다 */
export function playRoll(distance: number, hitEnd: boolean): void {
  if (!(distance > 0.02)) return;
  try {
    const audio = runningSound();
    if (!audio) return;
    if (roller?.audio !== audio) {
      // 잔향과 최소 파형(구슬 결 1개 이상 또는 지속음)이 준비되기 전이면 동기 합성을 하지 않고 넘어간다
      if (!readyRoomEcho || (!readySing && !readyGrains.some(Boolean))) return;
      roller = { audio, move: createRollerFromWarmup(audio).move };
    }
    roller.move(distance, hitEnd);
  } catch { /* 소리를 낼 수 없는 환경 */ }
}
