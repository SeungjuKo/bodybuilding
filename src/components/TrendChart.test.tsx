import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TrendChart } from './TrendChart';
import { addDays } from '../domain/dates';
import type { WeightPoint } from '../domain/calc';

function makePoints(count: number, start = '2025-01-01'): WeightPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    date: addDays(start, i),
    kg: Number((78 - i * 0.01 + Math.sin(i * 0.3) * 0.4).toFixed(1)),
  }));
}

describe('TrendChart 긴 기간 점 통합', () => {
  it('60개 이하 구간은 개별 circle 점을 유지한다', () => {
    const pts = makePoints(30);
    const html = renderToStaticMarkup(
      <TrendChart from={pts[0].date} to={pts[pts.length - 1].date} measured={pts} average={pts} target={pts} />,
    );
    const circles = html.match(/<circle class="dot/g) ?? [];
    expect(circles.length).toBe(30);
    expect(html).not.toContain('<path class="dot"');
  });

  it('730개처럼 점이 많은 구간은 하나의 path.dot으로 합친다', () => {
    const pts = makePoints(730);
    const html = renderToStaticMarkup(
      <TrendChart from={pts[0].date} to={pts[pts.length - 1].date} measured={pts} average={pts} target={pts} />,
    );
    const dotPaths = html.match(/<path class="dot"/g) ?? [];
    const circles = html.match(/<circle class="dot/g) ?? [];
    expect(dotPaths.length).toBe(1);
    expect(circles.length).toBe(0);
  });
});
