import { addBurst, runningSound, seeded } from './pressSound';

// 구슬이 대리석 홈을 구르는 소리. 녹음을 되풀이하지 않고 구른 거리와 빠르기에서 바로 만든다.
// 돌결을 넘을 때마다 구슬이 맑게 울리고(grain), 그 울림이 촘촘히 이어져 '또르르르'가 된다. 바닥 스침(bed)은 옅게만 깐다.
export interface RollStyle {
  hz: number; // 구슬의 가장 낮은 울림
  ring: number; // 울림이 잦아드는 시간(초)
  tilt: number; // 클수록 높은 울림이 작아 둥글다
  touch: number; // 닿는 순간의 무른 정도(초)
  body: number; // 대리석 바닥이 받쳐 주는 소리
  gap: number; // 돌결 사이 거리
  bed: number;
  volume: number;
  sing: number; // 울림 사이를 이어 주는 유리의 옅은 지속음
  room: number; // 조용한 방의 잔향
  settle: number; // 멈춘 뒤 스러지는 시간(초)
}
export const ROLL_STYLES: Record<string, RollStyle> = {
  flow: { hz: 2850, ring: 0.05, tilt: 1.25, touch: 0.0012, body: 0.05, gap: 5, bed: 0.012, volume: 0.15, sing: 0.12, room: 0.16, settle: 0.1 },
  crystal: { hz: 3150, ring: 0.085, tilt: 1.35, touch: 0.0014, body: 0.03, gap: 6, bed: 0.008, volume: 0.13, sing: 0.1, room: 0.3, settle: 0.14 },
  velvet: { hz: 2350, ring: 0.055, tilt: 1.7, touch: 0.002, body: 0.06, gap: 5, bed: 0.012, volume: 0.16, sing: 0.15, room: 0.2, settle: 0.12 },
  glass: { hz: 2850, ring: 0.02, tilt: 1, touch: 0.0004, body: 0.12, gap: 9, bed: 0.035, volume: 0.3, sing: 0, room: 0, settle: 0.045 },
};
let style = ROLL_STYLES.flow;
export function setRollStyle(name: string): void {
  style = ROLL_STYLES[name] ?? style;
  roller = null;
}

const BALL_MODES = [1, 1.51, 2.02, 2.66, 3.38]; // 단단한 공의 울림 비율. 배수가 아니라 음계로 들리지 않는다
const FULL_SPEED = 1100; // 이보다 빠르면 더 커지지 않는다 (다이얼 좌표/초)
const MIN_SPEED = 10;
const MAX_GRAINS_PER_SEC = 75;
const BALL_TURN = 100; // 구슬이 한 바퀴 도는 거리
const REST_SEC = 0.06; // 이만큼 움직임이 없으면 멈춘 것으로 본다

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

/** 끊김 없이 이어지는 옅은 스침 */
export function bedWave(rate: number): Float32Array<ArrayBuffer> {
  const rnd = seeded(41), len = Math.round(rate * 1.7), lap = Math.round(rate * 0.2), raw = new Float32Array(len + lap);
  const w1 = 1 - Math.exp((-2 * Math.PI * 4200) / rate), w2 = 1 - Math.exp((-2 * Math.PI * 1300) / rate);
  let high = 0, low = 0;
  for (let i = 0; i < raw.length; i++) {
    high += w1 * (rnd() * 2 - 1 - high);
    low += w2 * (high - low);
    raw[i] = high - low;
  }
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / lap;
    out[i] = i < lap ? raw[i] * Math.sqrt(t) + raw[len + i] * Math.sqrt(1 - t) : raw[i];
  }
  return normalize(out, 0.8);
}

/** 유리구슬이 구르는 동안 이어지는 옅은 울림. 잡음을 구슬의 울림 높이만 남겨 만든다 */
export function singWave(rate: number, s: RollStyle = style): Float32Array<ArrayBuffer> {
  const len = Math.round(rate * 2.3), lap = Math.round(rate * 0.3), raw = new Float32Array(len + lap), rnd = seeded(73);
  BALL_MODES.slice(0, 4).forEach((ratio) => {
    // 두 개를 조금 어긋나게 겹쳐 한 음으로 들리지 않게 한다
    for (const detune of [0.985, 1.017]) {
      const w = (2 * Math.PI * s.hz * ratio * detune) / rate, k = Math.exp(-1 / (rate * 0.0045)), amp = ratio ** -s.tilt * (1 - k);
      let y1 = 0, y2 = 0;
      for (let i = 0; i < raw.length; i++) {
        const y = amp * (rnd() * 2 - 1) + 2 * k * Math.cos(w) * y1 - k * k * y2;
        y2 = y1; y1 = y;
        raw[i] += y;
      }
    }
  });
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / lap;
    out[i] = i < lap ? raw[i] * Math.sqrt(t) + raw[len + i] * Math.sqrt(1 - t) : raw[i];
  }
  return normalize(out, 0.8);
}

/** 조용한 방의 잔향. 좌우가 달라 넓게 들린다 */
function roomEcho(audio: BaseAudioContext): AudioBuffer {
  const rate = audio.sampleRate, echo = audio.createBuffer(2, Math.round(rate * 0.55), rate);
  for (const side of [0, 1]) {
    const rnd = seeded(501 + side), wave = new Float32Array(echo.length);
    let soft = 0;
    for (let i = 0; i < wave.length; i++) {
      const t = i / rate;
      soft += 0.45 * (rnd() * 2 - 1 - soft);
      wave[i] = soft * Math.exp(-t / 0.11) * Math.min(1, t / 0.012);
    }
    echo.copyToChannel(wave, side);
  }
  return echo;
}

/** 돌결 하나를 넘을 때 구슬이 맑게 울리는 소리. 높이는 그대로 두고 울림의 섞임만 달리한다 */
export function grainWave(take: number, rate: number, s: RollStyle = style): Float32Array<ArrayBuffer> {
  const rnd = seeded(311 * (take + 1)), out = new Float32Array(Math.round(rate * (s.ring * 6 + 0.01)));
  for (const ratio of BALL_MODES) {
    const hz = s.hz * ratio * (1 + (rnd() - 0.5) * 0.008), amp = (0.35 + rnd() * 0.65) * ratio ** -s.tilt, decay = s.ring * ratio ** -0.8, phase = rnd() * 6.28;
    if (hz > 14000) continue;
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      out[i] += amp * Math.exp(-t / decay) * Math.min(1, t / s.touch) * Math.sin(2 * Math.PI * hz * t + phase);
    }
  }
  normalize(out, 1);
  addBurst(out, rate, rnd, 0, [760, 1.6, 0.003, s.body]);
  const fade = Math.round(rate * 0.004);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return normalize(out, 0.7);
}

/** 홈 끝에 닿아 멈추는 소리 */
export function knockWave(rate: number): Float32Array<ArrayBuffer> {
  const rnd = seeded(97), out = new Float32Array(Math.round(rate * 0.2));
  out.set(grainWave(3, rate).subarray(0, out.length));
  addBurst(out, rate, rnd, 0, [620, 1.8, 0.008, 0.5]);
  const fade = Math.round(rate * 0.01);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return normalize(out, 0.8);
}

export function createRoller(audio: BaseAudioContext) {
  const s = style;
  const buffer = (wave: Float32Array<ArrayBuffer>) => {
    const b = audio.createBuffer(1, wave.length, audio.sampleRate);
    b.copyToChannel(wave, 0);
    return b;
  };
  const base = bedWave(audio.sampleRate), sing = s.sing > 0 ? singWave(audio.sampleRate) : null;
  const under = sing ? sing.map((v) => v * s.sing) : base.map((v) => v * s.bed);
  const bed = buffer(under);
  const grains = Array.from({ length: 10 }, (_, i) => buffer(grainWave(i, audio.sampleRate)));
  const knock = buffer(knockWave(audio.sampleRate));
  const tone = audio.createBiquadFilter(), bedGain = audio.createGain();
  tone.type = 'lowpass';
  tone.Q.value = 0.5;
  bedGain.gain.value = 0;
  const out = audio.createGain();
  out.connect(audio.destination);
  if (s.room > 0) {
    const room = audio.createConvolver(), wet = audio.createGain();
    room.buffer = roomEcho(audio);
    wet.gain.value = s.room;
    out.connect(room).connect(wet).connect(audio.destination);
  }
  tone.connect(bedGain).connect(out);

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

      if (level > 0) {
        if (!source) {
          const src = audio.createBufferSource();
          src.buffer = bed;
          src.loop = true;
          src.connect(tone);
          src.onended = () => { if (source === src) source = null; };
          src.start(now, Math.random() * 1.5);
          source = src;
        }
        source.stop(now + 1.5); // 움직이는 동안 계속 미뤄지고, 멈추면 스스로 꺼진다
        source.playbackRate.setTargetAtTime(s.sing > 0 ? 1 : 0.8 + level * 0.35, now, 0.04);
        tone.frequency.setTargetAtTime(s.sing > 0 ? 5000 + 6000 * level : 1800 + 3200 * level, now, 0.04);
      }
      bedGain.gain.cancelScheduledValues(now);
      bedGain.gain.setTargetAtTime(level, now, s.sing > 0 ? 0.05 : 0.025);
      bedGain.gain.setTargetAtTime(0, now + REST_SEC, s.settle);

      const spacing = Math.max(s.gap, speed / MAX_GRAINS_PER_SEC);
      for (let left = distance; left > 0 && level > 0;) {
        if (untilGrain > left) { untilGrain -= left; break; }
        left -= untilGrain;
        untilGrain = spacing * (0.72 + Math.random() * 0.56);
        const at = now + (1 - left / distance) * seconds;
        turned += spacing;
        const sway = 0.82 + 0.18 * Math.sin((turned / BALL_TURN) * 2 * Math.PI); // 구슬이 도는 결
        shot(grains[Math.floor(Math.random() * grains.length)], s.volume * (0.35 + 0.65 * level) * sway * (0.6 + Math.random() * 0.4), at, 0.99 + Math.random() * 0.02);
      }
      if (hitEnd && level > 0.08) shot(knock, s.volume * 1.2 * (0.4 + 0.6 * level), now, 1);
    },
  };
}

let roller: { audio: AudioContext; move: ReturnType<typeof createRoller>['move'] } | null = null;

/** 실패해도 다이얼 동작에는 영향을 주지 않는다 */
export function playRoll(distance: number, hitEnd: boolean): void {
  if (!(distance > 0.02)) return;
  try {
    const audio = runningSound();
    if (!audio) return;
    if (roller?.audio !== audio) roller = { audio, move: createRoller(audio).move };
    roller.move(distance, hitEnd);
  } catch { /* 소리를 낼 수 없는 환경 */ }
}
