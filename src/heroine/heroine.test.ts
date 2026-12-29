import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { figureTitle, readBodyFigure, writeBodyFigure } from '../data/bodyFigure';
import { FIGURE_CATALOG } from '../statue/figureCatalog';
import { restLevel, type StatueLevels } from '../statue/history';
import { loadMiniStatue, saveMiniStatue, type MiniStatueStore, type StoredMiniStatue } from '../statue/miniCache';
import type { MuscleGrowth } from '../domain/muscleGrowth';
import { expressionFor } from './expression';
import { poseWeights, waveAngles, WAVE_SECONDS } from './pose';

const growth = (days: (number | null)[]) => Object.fromEntries(days.map((restDays, i) => [
  `part${i}`, { level: 0.5, lastDate: null, restDays, state: 'growing' } satisfies MuscleGrowth,
]));

afterEach(() => vi.unstubAllGlobals());

describe('내 모습 고르기', () => {
  it('고르지 않으면 석상, 여자를 고르면 캐릭터이고 다시 바꿀 수 있다', () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => { saved.set(key, value); },
    });
    expect(figureTitle(readBodyFigure())).toBe('내 석상');
    writeBodyFigure('female');
    expect(saved.get('body-figure')).toBe('female');
    expect(figureTitle(readBodyFigure())).toBe('내 캐릭터');
    writeBodyFigure('male');
    expect(readBodyFigure()).toBe('male');
  });
});

describe('쉬는 정도', () => {
  it('7일까지 0, 8일부터 늘어 21일에 1이고 더 쉬어도 1을 넘지 않는다', () => {
    expect(restLevel(growth([0]))).toBe(0);
    expect(restLevel(growth([7]))).toBe(0);
    expect(restLevel(growth([8]))).toBeCloseTo(1 / 14, 6);
    expect(restLevel(growth([14]))).toBeCloseTo(0.5, 6);
    expect(restLevel(growth([21]))).toBe(1);
    expect(restLevel(growth([200]))).toBe(1);
  });

  it('일곱 부위 가운데 가장 최근 운동으로 정하고, 기록이 없으면 0이다', () => {
    expect(restLevel(growth([40, 30, 3, null, 90, 25, 60]))).toBe(0);
    expect(restLevel(growth([40, 21, null, 90, 25, 60, 33]))).toBe(1);
    expect(restLevel(growth([null, null, null, null, null, null, null]))).toBe(0);
  });
});

describe('작은 그림', () => {
  it('남녀 여섯 단계의 그림과 마스크가 모두 있고 서로 다른 파일이다', () => {
    const files = Object.values(FIGURE_CATALOG).flatMap((steps) => Object.values(steps).flatMap(({ image, mask }) => [image, mask]));
    expect(new Set(files).size).toBe(24);
    for (const file of files) expect(existsSync(`public${file}`), file).toBe(true);
    for (const steps of Object.values(FIGURE_CATALOG)) {
      for (const { headRatio, footRatio } of Object.values(steps)) {
        expect(headRatio).toBeGreaterThan(0);
        expect(footRatio).toBeGreaterThan(headRatio + 0.7);
        expect(footRatio).toBeLessThan(1);
      }
    }
  });

  it('내 그림은 남녀와 계정별로 섞이지 않는다', async () => {
    const rows = new Map<string, StoredMiniStatue>();
    const store: MiniStatueStore = {
      get: async (key) => rows.get(key) ?? null,
      put: async (entry) => { rows.set(entry.accountKey, entry); },
      deleteOtherUsers: async (id) => { for (const key of [...rows.keys()]) if (!key.startsWith(`${id}:`)) rows.delete(key); },
      clearAll: async () => rows.clear(),
    };
    const levels: StatueLevels = { chest: 1, back: 1, legs: 1, shoulder: 1, biceps: 1, triceps: 1, abs: 1 };
    const picture = (name: string) => ({ levels, footRatio: 0.9, headRatio: 0.1, image: new Blob([name]), mask: new Blob([name]) });
    await saveMiniStatue('a', 'female', picture('a-female'), store);
    expect(await loadMiniStatue('a', 'male', store)).toBeNull();
    await saveMiniStatue('a', 'male', picture('a-male'), store);
    expect(await (await loadMiniStatue('a', 'female', store))!.image.text()).toBe('a-female');
    expect(await (await loadMiniStatue('a', 'male', store))!.image.text()).toBe('a-male');
    expect(await loadMiniStatue('b', 'female', store)).toBeNull();
    expect(rows.size).toBe(0);
  });
});

describe('표정과 자세', () => {
  it('꾸준할수록 밝게 웃고, 오래 쉬면 웃는 대신 졸려 보인다', () => {
    const mood = (average: number, rest = 0) => expressionFor({ average, rest, waving: false, time: null });
    expect(mood(0)).toMatchObject({ smile: 1, sleepy: 0 });
    expect(mood(95)).toMatchObject({ laugh: 1, sleepy: 0 });
    expect(mood(95, 1)).toMatchObject({ laugh: 0, sleepy: 1, yawn: 0, blink: 0 });
    expect(expressionFor({ average: 10, rest: 0, waving: true, time: null }).laugh).toBeGreaterThan(0);
  });

  it('멈춘 그림에서는 깜박이거나 하품하지 않고, 움직일 때만 깜박인다', () => {
    const at = (time: number | null) => expressionFor({ average: 50, rest: 0, waving: false, time }).blink;
    expect(at(null)).toBe(0);
    expect(at(1)).toBe(0);
    expect(at(4.29)).toBeGreaterThan(0.9);
  });

  it('손 흔들기는 팔을 내린 자세에서 시작해 내린 자세로 끝난다', () => {
    expect(waveAngles(null)).toEqual({ shoulder: 0, elbow: 0 });
    expect(waveAngles(0).shoulder).toBe(0);
    expect(waveAngles(WAVE_SECONDS / 2).shoulder).toBeCloseTo(0.62, 5);
    expect(waveAngles(WAVE_SECONDS).shoulder).toBeCloseTo(0, 5);
    expect(poseWeights(50, 0)).toEqual({ slouch: 0, tall: 0, rest: 0 });
  });
});
