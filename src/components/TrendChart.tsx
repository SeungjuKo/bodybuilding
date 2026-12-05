import { useState } from 'react';
import { diffDays, shortDate } from '../domain/dates';
import type { WeightPoint } from '../domain/calc';

/** 체중 추세: 실측 점 · 7일 평균선 · 목표 경로(점선) */
export function TrendChart({ from, to, measured, average, target, compact }: {
  from: string; to: string; measured: WeightPoint[]; average: WeightPoint[]; target: WeightPoint[]; compact?: boolean;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const W = 340, H = compact ? 150 : 210, L = 36, R = 54, T = 14, B = 24;
  const all = [...measured, ...average, ...target].map((p) => p.kg);
  if (!all.length) return <div className="empty" style={{ padding: 16 }}>체중을 기록하면 추세가 보입니다.</div>;
  let min = Math.min(...all), max = Math.max(...all);
  if (max - min < 1) { min -= 0.5; max += 0.5; }
  const pad = (max - min) * 0.08;
  min -= pad; max += pad;
  const span = Math.max(diffDays(to, from), 1);
  const x = (d: string) => L + (diffDays(d, from) / span) * (W - L - R);
  const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const path = (pts: WeightPoint[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ');
  const ticks = [min + pad, (min + max) / 2, max - pad];
  // 선 끝 값 표시 (범례 대신). 두 값이 겹치면 위아래로 벌린다
  const lastAvg = average[average.length - 1];
  const lastTarget = target[target.length - 1];
  const ends: { key: string; kg: number; x: number; y: number; cls: string }[] = [];
  if (lastAvg) ends.push({ key: 'avg', kg: lastAvg.kg, x: x(lastAvg.date), y: y(lastAvg.kg), cls: 'end-avg' });
  if (lastTarget) ends.push({ key: 'target', kg: lastTarget.kg, x: x(lastTarget.date), y: y(lastTarget.kg), cls: 'end-target' });
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 12) {
    const mid = (ends[0].y + ends[1].y) / 2, up = ends[0].y <= ends[1].y ? 0 : 1;
    ends[up].y = mid - 6; ends[1 - up].y = mid + 6;
  }
  const selected = sel ? measured.find((p) => p.date === sel) : null;
  const selAvg = sel ? average.find((p) => p.date === sel) : null;
  const selTarget = sel ? target.find((p) => p.date === sel) : null;

  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="체중 추세">
        {ticks.map((t, i) => (
          <g key={i}>
            <line className="axis" x1={L} x2={W - R} y1={y(t)} y2={y(t)} strokeDasharray="2 4" />
            <text x={L - 5} y={y(t) + 3} textAnchor="end">{t.toFixed(1)}</text>
          </g>
        ))}
        <text x={L} y={H - 6}>{shortDate(from)}</text>
        <text x={W - R} y={H - 6} textAnchor="end">{shortDate(to)}</text>
        {ends.map((e) => (
          <text key={e.key} className={`end-label ${e.cls}`} x={e.x + 6} y={e.y + 4}>
            {e.key === 'avg' ? '평균 ' : '목표 '}{e.kg.toFixed(1)}
          </text>
        ))}
        {target.length > 1 && <path d={path(target)} className="target-line" />}
        {average.length > 1 && <path d={path(average)} className="line" />}
        {measured.map((p) => (
          <g key={p.date} onClick={() => setSel(sel === p.date ? null : p.date)}>
            <circle cx={x(p.date)} cy={y(p.kg)} r={12} fill="transparent" style={{ cursor: 'pointer' }} />
            <circle className={`dot ${sel === p.date ? 'sel' : ''}`} cx={x(p.date)} cy={y(p.kg)} r={compact ? 2.5 : 3.5} />
          </g>
        ))}
      </svg>
      {!compact && (
        <div className="legend">
          <span><i className="lg-dot" />실측</span><span><i className="lg-line" />7일 평균</span><span><i className="lg-dash" />목표 경로</span>
        </div>
      )}
      {selected && (
        <div className="point-detail num">
          <b>{shortDate(selected.date)}</b> · 실측 {selected.kg.toFixed(1)}kg
          {selAvg && <> · 7일 평균 {selAvg.kg.toFixed(1)}kg</>}
          {selTarget && <> · 목표 {selTarget.kg.toFixed(1)}kg</>}
        </div>
      )}
    </div>
  );
}
