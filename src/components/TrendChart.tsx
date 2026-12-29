import { useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { diffDays, shortDate } from '../domain/dates';
import type { WeightPoint } from '../domain/calc';

const DOT_PATH_THRESHOLD = 60;

/** 체중 추세: 실측 점 · 7일 평균선 · 목표 경로(점선) */
export function TrendChart({ from, to, measured, average, target, compact }: {
  from: string; to: string; measured: WeightPoint[]; average: WeightPoint[]; target: WeightPoint[]; compact?: boolean;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const W = 340, H = compact ? 168 : 210, L = 36, R = 56, T = 16, B = 26;
  const geom = useMemo(() => {
    const all = [...measured, ...average, ...target].map((p) => p.kg);
    if (!all.length) return null;

    let min = Math.min(...all), max = Math.max(...all);
    if (max - min < 1) { min -= 0.5; max += 0.5; }
    const pad = (max - min) * 0.1;
    min -= pad; max += pad;
    const span = Math.max(diffDays(to, from), 1);
    const x = (d: string) => L + (diffDays(d, from) / span) * (W - L - R);
    const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B);
    const path = (pts: WeightPoint[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ');
    const ticks = [min + pad, (min + max) / 2, max - pad];
    const targetPath = target.length > 1 ? path(target) : null;
    const avgPath = average.length > 1 ? path(average) : null;

    let dotsPath: string | null = null;
    if (measured.length > DOT_PATH_THRESHOLD) {
      const r = compact ? 2.8 : 3.4;
      const d2 = (r * 2).toFixed(1);
      const seen = new Set<number>();
      const parts: string[] = [];
      for (const p of measured) {
        const cx = x(p.date), cy = y(p.kg);
        const key = Math.round(cx * 2) * 4096 + Math.round(cy * 2);
        if (seen.has(key)) continue;
        seen.add(key);
        parts.push(`M${(cx - r).toFixed(1)},${cy.toFixed(1)}a${r},${r} 0 1,0 ${d2},0a${r},${r} 0 1,0 -${d2},0`);
      }
      dotsPath = parts.join('');
    }
    return { x, y, ticks, targetPath, avgPath, dotsPath };
  }, [from, to, measured, average, target, compact, W, H, L, R, T, B]);

  if (!geom) return <div className="empty" style={{ padding: 16 }}>체중을 기록하면 추세가 보입니다.</div>;
  const { x, y, ticks, targetPath, avgPath, dotsPath } = geom;

  // 선 끝 값 표시 (범례 대신). 두 값이 겹치면 위아래로 벌린다
  const lastAvg = average[average.length - 1];
  const lastTarget = target[target.length - 1];
  const ends: { key: string; kg: number; x: number; y: number; cls: string }[] = [];
  if (lastAvg) ends.push({ key: 'avg', kg: lastAvg.kg, x: x(lastAvg.date), y: y(lastAvg.kg), cls: 'end-avg' });
  if (lastTarget) ends.push({ key: 'target', kg: lastTarget.kg, x: x(lastTarget.date), y: y(lastTarget.kg), cls: 'end-target' });
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 13) {
    const mid = (ends[0].y + ends[1].y) / 2, up = ends[0].y <= ends[1].y ? 0 : 1;
    ends[up].y = mid - 7; ends[1 - up].y = mid + 7;
  }

  const selectedIdx = sel ? measured.findIndex((p) => p.date === sel) : -1;
  const selected = selectedIdx >= 0 ? measured[selectedIdx] : null;
  const selAvg = selected ? average.find((p) => p.date === selected.date) : null;
  const selTarget = selected ? target.find((p) => p.date === selected.date) : null;

  function onChartClick(e: MouseEvent<HTMLDivElement>) {
    if ((e.target as Element).closest('.point-detail')) return;
    if (!measured.length) return;
    if (e.detail === 0) {
      setSel(selected ? null : measured[measured.length - 1].date);
      return;
    }
    const svg = e.currentTarget.querySelector('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    let nearest = measured[0];
    let bestDist = Math.abs(x(nearest.date) - svgX);
    for (let i = 1; i < measured.length; i++) {
      const dist = Math.abs(x(measured[i].date) - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = measured[i];
      }
    }
    setSel(sel === nearest.date ? null : nearest.date);
  }

  function onChartKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!measured.length) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const nextIdx = selectedIdx < 0 ? measured.length - 1 : Math.max(0, selectedIdx - 1);
      setSel(measured[nextIdx].date);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const nextIdx = selectedIdx < 0 ? 0 : Math.min(measured.length - 1, selectedIdx + 1);
      setSel(measured[nextIdx].date);
    } else if (e.key === 'Escape' && selected) {
      e.preventDefault();
      setSel(null);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSel(selected ? null : measured[measured.length - 1].date);
    }
  }

  const ariaLabel = selected
    ? `체중 추세 그래프. 선택됨: ${shortDate(selected.date)} 실측 ${selected.kg.toFixed(1)}kg${selAvg ? `, 7일 평균 ${selAvg.kg.toFixed(1)}kg` : ''}${selTarget ? `, 목표 ${selTarget.kg.toFixed(1)}kg` : ''}. 좌우 화살표 키로 이동, Esc 또는 재클릭으로 해제.`
    : '체중 추세 그래프. 클릭하거나 좌우 화살표 키로 날짜별 체중을 확인하고, 같은 지점을 다시 누르거나 Esc 키로 선택을 해제합니다.';

  return (
    <div
      className="trend-chart-wrap"
      tabIndex={0}
      role="group"
      aria-label={ariaLabel}
      onClick={onChartClick}
      onKeyDown={onChartKeyDown}
    >
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {ticks.map((t, i) => (
          <g key={i}>
            <line className="axis" x1={L} x2={W - R} y1={y(t)} y2={y(t)} strokeDasharray="2 4" />
            <text x={L - 5} y={y(t) + 3} textAnchor="end" className="num">{t.toFixed(1)}</text>
          </g>
        ))}
        <text x={L} y={H - 6} className="num">{shortDate(from)}</text>
        <text x={W - R} y={H - 6} textAnchor="end" className="num">{shortDate(to)}</text>
        {ends.map((e) => (
          <text key={e.key} className={`end-label num ${e.cls}`} x={e.x + 6} y={e.y + 4}>
            {e.key === 'avg' ? '평균 ' : '목표 '}{e.kg.toFixed(1)}
          </text>
        ))}
        {targetPath && <path d={targetPath} className="target-line" />}
        {avgPath && <path d={avgPath} className="line" />}
        {selected && (
          <line className="sel-guide" x1={x(selected.date)} x2={x(selected.date)} y1={T} y2={H - B} />
        )}
        {dotsPath ? (
          <>
            <path className="dot" d={dotsPath} />
            {selected && <circle className="dot sel" cx={x(selected.date)} cy={y(selected.kg)} r={4} />}
          </>
        ) : measured.map((p) => {
          const isSel = selected?.date === p.date;
          return (
            <circle
              key={p.date}
              className={`dot ${isSel ? 'sel' : ''}`}
              cx={x(p.date)}
              cy={y(p.kg)}
              r={isSel ? 4 : compact ? 2.8 : 3.4}
            />
          );
        })}
      </svg>
      {!compact && (
        <div className="legend">
          <span><i className="lg-dot" />실측</span><span><i className="lg-line" />7일 평균</span><span><i className="lg-dash" />목표 경로</span>
        </div>
      )}
      {selected && (
        <div className="point-detail num" aria-live="polite">
          <b>{shortDate(selected.date)}</b> · 실측 {selected.kg.toFixed(1)}kg
          {selAvg && <> · 7일 평균 {selAvg.kg.toFixed(1)}kg</>}
          {selTarget && <> · 목표 {selTarget.kg.toFixed(1)}kg</>}
        </div>
      )}
    </div>
  );
}
