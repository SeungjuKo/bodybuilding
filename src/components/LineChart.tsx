import { useState } from 'react';
import { shortDate } from '../domain/dates';
import type { ProgressPoint } from '../domain/calc';

export function LineChart({ points, yKey, yLabel, renderDetail, badges }: {
  points: ProgressPoint[];
  yKey: 'loadKg' | 'reps' | 'e1rm';
  badges?: Map<string, unknown>;
  yLabel: string;
  renderDetail: (p: ProgressPoint) => React.ReactNode;
}) {
  const [sel, setSel] = useState<number | null>(null);
  const W = 340, H = 196, L = 40, R = 30, T = 26, B = 30;
  const ys = points.map((p) => p[yKey]);
  let min = Math.min(...ys), max = Math.max(...ys);
  if (min === max) { min -= yKey === 'reps' ? 1 : 5; max += yKey === 'reps' ? 1 : 5; }
  const pad = (max - min) * 0.1;
  min = Math.max(0, min - pad); max += pad;
  const x = (i: number) => (points.length === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (points.length - 1));
  const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const ticks = [min, (min + max) / 2, max];
  const labelIdx = points.length <= 4 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 2), points.length - 1];
  const selected = sel != null ? points[sel] : null;

  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${yLabel} 성장곡선`}>
        <text x={4} y={12}>{yLabel}</text>
        {ticks.map((t, i) => (
          <g key={i}>
            <line className="axis" x1={L} x2={W - R} y1={y(t)} y2={y(t)} strokeDasharray={i === 0 ? undefined : '2 4'} />
            <text x={L - 6} y={y(t) + 3} textAnchor="end">{yKey === 'reps' ? Math.round(t) : t.toFixed(t < 20 ? 1 : 0)}</text>
          </g>
        ))}
        {points.length > 1 && <polyline className="line" points={points.map((p, i) => `${x(i)},${y(p[yKey])}`).join(' ')} />}
        {labelIdx.map((i) => (
          <text key={i} x={x(i)} y={H - 10} textAnchor="middle">{shortDate(points[i].date)}</text>
        ))}
        {points.map((p, i) => (
          <g key={p.set.id} onClick={() => setSel(sel === i ? null : i)}>
            <circle cx={x(i)} cy={y(p[yKey])} r={14} fill="transparent" style={{ cursor: 'pointer' }} />
            <circle className={`pt ${sel === i ? 'sel' : ''} ${badges?.has(p.set.id) ? 'pr' : ''}`} cx={x(i)} cy={y(p[yKey])} r={5} />
          </g>
        ))}
      </svg>
      {selected && <div className="point-detail">{renderDetail(selected)}</div>}
    </div>
  );
}
