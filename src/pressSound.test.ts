import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pressWave } from './pressSound';

const peakOf = (w: Float32Array) => w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const sha256 = (w: Float32Array) =>
  createHash('sha256').update(Buffer.from(w.buffer, w.byteOffset, w.byteLength)).digest('hex');
const TAKES = [0, 1, 2, 3, 4, 5];

const EXPECTED_DOWN_SHA256 = [
  '907f91790451a35d74c4af8e00e5e5169c544438fea867bbf0a9e448bff66acf',
  '36dfc7edf61be923927832cff2fa73d8a01ed9a2c65b2505fc78e0a84cca1c1a',
  '24d80818853c7c90db2c5519126f1577d410a1d58b876527bbf17e273b95112d',
  '535c478cd568c7bfafb342286a7a7efefbcd90396ba9370bde294529379537e3',
  '600f5ddc380f4110740fa18d57dfb3cc6c786c40fff10eb11473e4df33164533',
  '5ad8733fafdf8ad11b0ce8fee5f6f41e1f7ea81d36e0153c2301caef00fa51cf',
];

const EXPECTED_UP_SHA256 = [
  'd7e09f38f03d0c6f4256d37811915ac343623ac331f3ef2e23032ab8e45683a5',
  '1289311d354ff8abe045d4786db917baf9fb20f99ef428a33b5a91e722d2a10a',
  'aefa4a305212144a478b4a9d7a80b7c47d8a6ab96eca85c3c2a12a6ad9fa9bd3',
  '44b24f008713d650d7e3037f58f56d0c604b95e38d44024a35b916c429f24ec7',
  'cf42ce15d0465fd4b43ddaf84295714ca2aa33ab0c87e0b0a01e1f40c37f6812',
  '3ff5c639dc0eb4ddc903a1d0404e52d04a4c955dbda71582fbfb5122170f9286',
];

describe('버튼 소리', () => {
  for (const kind of ['down', 'up'] as const) {
    it(`${kind}: 짧고, 터지지 않고, 처음과 끝이 0에 가깝다`, () => {
      for (const take of TAKES) {
        const w = pressWave(kind, take, 48000);
        expect(w.length / 48000).toBeLessThan(0.12);
        expect(peakOf(w)).toBeGreaterThan(0.1);
        expect(peakOf(w)).toBeLessThanOrEqual(0.9001);
        expect(Math.abs(w[0])).toBeLessThan(0.01);
        expect(Math.abs(w[w.length - 1])).toBeLessThan(0.01);
      }
    });
  }
  it('뗄 때가 누를 때보다 작다', () => {
    for (const take of TAKES) expect(peakOf(pressWave('up', take, 48000))).toBeLessThan(peakOf(pressWave('down', take, 48000)));
  });
  it('누를 때마다 결이 조금씩 다르다', () => {
    expect(pressWave('down', 0, 48000)).not.toEqual(pressWave('down', 1, 48000));
  });
  it('고치기 전후 pressWave 파형이 한 값도 달라지지 않는다', () => {
    expect(TAKES.map((t) => sha256(pressWave('down', t, 48000)))).toEqual(EXPECTED_DOWN_SHA256);
    expect(TAKES.map((t) => sha256(pressWave('up', t, 48000)))).toEqual(EXPECTED_UP_SHA256);
  });
});

describe('유휴 분할 사전 생성', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  function setupDomEnv(opts: { soundOff?: boolean; hasSplash?: boolean; useIdleCallback?: boolean }) {
    let splashPresent = opts.hasSplash ?? false;
    let observerCb: (() => void) | null = null;
    const idleQueue: (() => void)[] = [];
    const storage = new Map<string, string>();
    if (opts.soundOff) storage.set('press-sound', 'off');

    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
    });
    vi.stubGlobal('document', {
      body: {},
      documentElement: {},
      getElementById: (id: string) => (id === 'splash' && splashPresent ? { id: 'splash' } : null),
    });
    vi.stubGlobal('MutationObserver', class {
      constructor(cb: () => void) { observerCb = cb; }
      observe() {}
      disconnect() {}
    });
    const win: Record<string, unknown> = {
      setTimeout: (fn: () => void) => { idleQueue.push(fn); return idleQueue.length; },
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('clearTimeout', () => {});
    if (opts.useIdleCallback) {
      vi.stubGlobal('requestIdleCallback', (fn: (d: { timeRemaining: () => number }) => void) => {
        idleQueue.push(() => fn({ timeRemaining: () => 10 }));
        return idleQueue.length;
      });
      vi.stubGlobal('cancelIdleCallback', () => {});
    } else {
      vi.stubGlobal('requestIdleCallback', undefined);
    }

    return {
      removeSplash: () => { splashPresent = false; observerCb?.(); },
      drainIdle: () => {
        const durations: number[] = [];
        let guard = 0;
        while (idleQueue.length > 0 && guard++ < 500) {
          const fn = idleQueue.shift()!;
          const t0 = performance.now();
          fn();
          durations.push(performance.now() - t0);
        }
        return durations;
      },
      pendingCount: () => idleQueue.length,
    };
  }

  it('스플래시가 끝난 뒤 8ms 이하 조각으로 파형을 만들고, 설정이 꺼져 있으면 만들지 않는다', async () => {
    const offEnv = setupDomEnv({ soundOff: true, hasSplash: false, useIdleCallback: true });
    const offMod = await import('./pressSound');
    offEnv.drainIdle();
    expect(offMod._pressWarmupReadyCount('down')).toBe(0);
    expect(offMod._pressWarmupReadyCount('up')).toBe(0);

    vi.resetModules();
    const env = setupDomEnv({ soundOff: false, hasSplash: true, useIdleCallback: false });
    const pressMod = await import('./pressSound');
    const rollMod = await import('./rollSound');
    expect(env.pendingCount()).toBe(0);
    expect(pressMod._pressWarmupReadyCount('down')).toBe(0);

    env.removeSplash();
    expect(env.pendingCount()).toBeGreaterThan(0);
    const durations = env.drainIdle();
    // 한 번에 몰아 만들지 않고 여러 유휴 조각으로 나눠 생성한다
    expect(durations.length).toBeGreaterThan(20);
    const sorted = [...durations].sort((a, b) => a - b);
    expect(sorted[Math.floor(sorted.length / 2)]).toBeLessThan(8);
    expect(pressMod._pressWarmupReadyCount('down')).toBe(6);
    expect(pressMod._pressWarmupReadyCount('up')).toBe(6);
    expect(rollMod._rollWarmupReadyCount()).toEqual({ sing: true, grains: 10, knock: true, echo: true });
  });

  it('아이폰 환경에서는 유휴·누르는 중·굴리는 중에 AudioContext를 열지 않고 손을 뗄 때(wakePressSound)만 연다', async () => {
    const env = setupDomEnv({ soundOff: false, hasSplash: false, useIdleCallback: false });
    let created = 0;
    const resumed = vi.fn(async () => {});
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
    vi.stubGlobal('AudioContext', class {
      sampleRate = 48000;
      state = 'suspended';
      destination = {};
      constructor() { created++; }
      resume = resumed;
      createBuffer() { return { copyToChannel() {} }; }
      createBufferSource() { return { buffer: null, connect() { return this; }, start() {} }; }
      createGain() { return { gain: { value: 1 }, connect() { return this; } }; }
    });

    const pressMod = await import('./pressSound');
    env.drainIdle();
    expect(created).toBe(0);

    pressMod.playPress('down');
    expect(pressMod.runningSound()).toBeNull();
    expect(created).toBe(0);

    pressMod.wakePressSound();
    expect(created).toBe(1);
    expect(resumed).toHaveBeenCalledTimes(1);
  });
});
