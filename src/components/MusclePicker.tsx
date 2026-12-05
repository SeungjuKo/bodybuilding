import { useMemo, useState, type CSSProperties } from 'react';
import { useStore } from '../data/store';
import { musclesByDaily, recoveryFor, type Recovery } from '../domain/calc';
import { groupColor, groupLabel, MUSCLES } from '../domain/muscles';
import type { DailyLog } from '../domain/types';
import { MuscleFigure } from './MuscleFigure';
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
        눌러서 켜고 끄기 · 아래 글씨는 이 날짜 전 마지막 운동 후 지난 날 (4일 이상이면 회복)
      </p>
      <div className="pad">
        {MUSCLES.map((m) => {
          const on = selected.includes(m.code);
          const r = recoveryFor(snap, m.group, daily.localDate, today, m.code, mus);
          const c = groupColor(m.group);
          const sub = on ? '기록함' : r.kind === 'same-day' ? '같은 날 기록' : r.kind === 'first' ? '첫 기록' : `${r.days}일${r.days >= 4 ? ' · 회복' : ' 전'}`;
          return (
            <button
              key={m.code}
              className={`pad-key ${on ? 'on' : ''}`}
              style={{ '--key-color': c.color, '--key-on': c.onColor } as CSSProperties}
              aria-pressed={on}
              aria-label={`${groupLabel(m.group)} · ${m.label}, ${sub}`}
              disabled={busy === m.code}
              onClick={() => toggle(m.code)}
            >
              <MuscleFigure code={m.code} />
              <span className="pk-name">{m.label}</span>
              <span className="pk-sub">{sub}</span>
            </button>
          );
        })}
      </div>
      <button className="btn primary block" style={{ marginTop: 16 }} onClick={onClose}>
        완료 · {selected.length}개 부위
      </button>
    </Sheet>
  );
}
