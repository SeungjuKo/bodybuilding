import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { musclesByDaily, recoveryFor, type Recovery } from '../domain/calc';
import { MUSCLES, STAT_GROUPS } from '../domain/muscles';
import type { DailyLog } from '../domain/types';
import { Sheet } from './ui';

export function RecoveryBadge({ r }: { r: Recovery }) {
  if (r.kind === 'same-day') return <span className="badge blue">당일</span>;
  if (r.kind === 'first') return <span className="badge gray">첫 기록</span>;
  return <span className={`badge ${r.level}`}>{r.days}일 경과</span>;
}

export function MusclePicker({ daily, selected, onClose }: { daily: DailyLog; selected: string[]; onClose: () => void }) {
  const { snap, today, addMuscle, removeMuscle } = useStore();
  const mus = useMemo(() => musclesByDaily(snap), [snap]);
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(code: string) {
    setBusy(code);
    try {
      if (selected.includes(code)) await removeMuscle(daily, code);
      else await addMuscle(daily, code);
    } catch {
      /* 상태 표시줄에서 재시도 */
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet title="운동 부위" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        선택한 날짜 이전의 가장 최근 운동일 기준 경과일 · 0~2일 빨강 · 3일 노랑 · 4일 이상 초록
      </p>
      {STAT_GROUPS.map((g) => (
        <div className="muscle-group" key={g.code}>
          <h3>{g.label}</h3>
          {MUSCLES.filter((m) => m.group === g.code).map((m) => {
            const on = selected.includes(m.code);
            const r = recoveryFor(snap, g.code, daily.localDate, today, m.code, mus);
            return (
              <button
                key={m.code}
                className={`muscle-opt ${on ? 'selected' : ''}`}
                aria-pressed={on}
                disabled={busy === m.code}
                onClick={() => toggle(m.code)}
              >
                <span className="check">{on ? '✓' : ''}</span>
                <span className="mname">{m.label}</span>
                <RecoveryBadge r={r} />
              </button>
            );
          })}
        </div>
      ))}
    </Sheet>
  );
}
