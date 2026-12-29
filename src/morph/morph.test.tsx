import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MorphIcon } from '../components/MorphIcon';
import { createMorphDriver, getCanonicalPath } from './index';

describe('MorphIcon 경로 변형과 연속 전환', () => {
  it('copy·save·share가 check로 변형되고 정착 시 정확한 최종 경로로 끝난다', () => {
    const targetD = getCanonicalPath('check');
    for (const src of ['copy', 'save', 'share'] as const) {
      const d = createMorphDriver(src);
      d.morphTo('check');
      expect(d.isAnimating).toBe(true);

      let frameCount = 0;
      let lastD = '';
      let done = false;
      for (let i = 0; i < 180; i++) {
        const step = d.step(1 / 60);
        lastD = step.d;
        frameCount++;
        if (step.done) {
          done = true;
          break;
        }
      }
      expect(done).toBe(true);
      expect(frameCount).toBeGreaterThan(5);
      expect(lastD).toBe(targetD);
      expect(d.isAnimating).toBe(false);
    }
  });

  it('빠르게 여러 번 연속 전환해도 중간 위치에서 오류 없이 자연스럽게 이어진다', () => {
    const d = createMorphDriver('copy');
    d.morphTo('check');
    const mid1 = d.step(1 / 60);
    expect(mid1.done).toBe(false);
    d.step(1 / 60);
    const snap1 = d.snapshotSampled();
    expect(snap1.length).toBeGreaterThan(0);

    // 되돌아가다가 중간에 다시 check로 전환
    d.morphTo('copy');
    const mid2 = d.step(1 / 60);
    expect(mid2.done).toBe(false);
    expect(mid2.d.startsWith('M')).toBe(true);

    d.morphTo('check');
    let done = false;
    let finalD = '';
    for (let i = 0; i < 180; i++) {
      const res = d.step(1 / 60);
      finalD = res.d;
      if (res.done) {
        done = true;
        break;
      }
    }
    expect(done).toBe(true);
    expect(finalD).toBe(getCanonicalPath('check'));
  });

  it('동작 줄이기(reduceMotion)에서는 애니메이션 없이 즉시 바뀐다', () => {
    const d = createMorphDriver('save');
    d.morphTo('check', true);
    expect(d.isAnimating).toBe(false);
    const res = d.step(1 / 60);
    expect(res.done).toBe(true);
    expect(res.d).toBe(getCanonicalPath('check'));
  });

  it('MorphIcon이 정적 경로 상수로 렌더링되고 새긴 돌 선 스타일을 따른다', () => {
    const html = renderToStaticMarkup(<MorphIcon name="copy" size={15} />);
    expect(html).toContain('class="morph-icon"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain(`d="${getCanonicalPath('copy')}"`);
  });
});
