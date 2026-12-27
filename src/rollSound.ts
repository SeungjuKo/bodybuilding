import { addBurst, runningSound, seeded } from './pressSound';

// 구슬이 대리석 홈을 구르는 소리. 녹음을 되풀이하지 않고 구른 거리와 빠르기에서 바로 만든다.
// 바닥 울림(bed)은 빠르기를 따라 커지고 밝아지며, 돌결에 부딪는 작은 소리(grain)는 구른 거리마다 하나씩 난다.
const FULL_SPEED = 1100; // 이보다 빠르면 더 커지지 않는다 (다이얼 좌표/초)
const MIN_SPEED = 10;
const GRAIN_GAP = 6; // 돌결 사이 거리
const MAX_GRAINS_PER_SEC = 70;
const BED_GAIN = 0.34;
const GRAIN_GAIN = 0.34;
const KNOCK_GAIN = 0.5;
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

/** 끊김 없이 이어지는 바닥 울림. 돌이 고르지 않아 세기가 느리게 일렁인다 */
export function bedWave(rate: number): Float32Array<ArrayBuffer> {
  const rnd = seeded(41), len = Math.round(rate * 1.7), lap = Math.round(rate * 0.2), raw = new Float32Array(len + lap);
  const w1 = 1 - Math.exp((-2 * Math.PI * 1500) / rate), w2 = 1 - Math.exp((-2 * Math.PI * 170) / rate), w3 = 1 - Math.exp((-2 * Math.PI * 14) / rate);
  let high = 0, low = 0, sway = 0;
  for (let i = 0; i < raw.length; i++) {
    high += w1 * (rnd() * 2 - 1 - high);
    low += w2 * (high - low);
    sway += w3 * (rnd() * 2 - 1 - sway);
    raw[i] = (high - low) * (1 + Math.max(-0.6, Math.min(0.6, sway * 14)));
  }
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / lap;
    out[i] = i < lap ? raw[i] * Math.sqrt(t) + raw[len + i] * Math.sqrt(1 - t) : raw[i];
  }
  return normalize(out, 0.8);
}

/** 돌결 하나를 넘는 아주 짧은 소리 */
export function grainWave(take: number, rate: number): Float32Array<ArrayBuffer> {
  const rnd = seeded(311 * (take + 1)), out = new Float32Array(Math.round(rate * 0.04)), size = 0.85 + rnd() * 0.35;
  addBurst(out, rate, rnd, 0, [1350 * size, 2.4, 0.0022, 0.6]);
  addBurst(out, rate, rnd, 0, [640 * size, 1.8, 0.0036, 1]);
  return normalize(out, 0.7);
}

/** 홈 끝에 닿아 멈추는 소리 */
export function knockWave(rate: number): Float32Array<ArrayBuffer> {
  const rnd = seeded(97), out = new Float32Array(Math.round(rate * 0.1));
  addBurst(out, rate, rnd, 0, [980, 2.6, 0.005, 0.5]);
  addBurst(out, rate, rnd, 0, [430, 1.8, 0.01, 1]);
  addBurst(out, rate, rnd, 0, [250, 1.6, 0.012, 0.5]);
  return normalize(out, 0.8);
}

export function createRoller(audio: BaseAudioContext) {
  const buffer = (wave: Float32Array<ArrayBuffer>) => {
    const b = audio.createBuffer(1, wave.length, audio.sampleRate);
    b.copyToChannel(wave, 0);
    return b;
  };
  const bed = buffer(bedWave(audio.sampleRate));
  const grains = Array.from({ length: 10 }, (_, i) => buffer(grainWave(i, audio.sampleRate)));
  const knock = buffer(knockWave(audio.sampleRate));
  const tone = audio.createBiquadFilter(), bedGain = audio.createGain();
  tone.type = 'lowpass';
  tone.Q.value = 0.5;
  bedGain.gain.value = 0;
  tone.connect(bedGain).connect(audio.destination);

  let source: AudioBufferSourceNode | null = null;
  let speed = 0, lastAt = -1, untilGrain = GRAIN_GAP;

  const shot = (sound: AudioBuffer, volume: number, at: number, pitch: number) => {
    const src = audio.createBufferSource(), gain = audio.createGain();
    src.buffer = sound;
    src.playbackRate.value = pitch;
    gain.gain.value = volume;
    src.connect(gain).connect(audio.destination);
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
        source.playbackRate.setTargetAtTime(0.8 + level * 0.35, now, 0.04);
        tone.frequency.setTargetAtTime(300 + 1500 * level * level, now, 0.04);
      }
      bedGain.gain.cancelScheduledValues(now);
      bedGain.gain.setTargetAtTime(level * BED_GAIN, now, 0.025);
      bedGain.gain.setTargetAtTime(0, now + REST_SEC, 0.045);

      const spacing = Math.max(GRAIN_GAP, speed / MAX_GRAINS_PER_SEC);
      for (let left = distance; left > 0 && level > 0;) {
        if (untilGrain > left) { untilGrain -= left; break; }
        left -= untilGrain;
        untilGrain = spacing * (0.45 + Math.random() * 1.1);
        const at = now + (1 - left / distance) * seconds;
        shot(grains[Math.floor(Math.random() * grains.length)], GRAIN_GAIN * (0.5 + 0.5 * level) * (0.3 + Math.random() * 0.7), at, (0.78 + 0.32 * level) * (0.93 + Math.random() * 0.14));
      }
      if (hitEnd && level > 0.08) shot(knock, KNOCK_GAIN * (0.3 + 0.7 * level), now, 1);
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
