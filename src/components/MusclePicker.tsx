import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../data/store';
import { supabase } from '../data/supabaseRepo';
import { musclesByDaily, recoveryFor, type Recovery } from '../domain/calc';
import { groupColor, groupOf, muscleByCode, PAD_GROUPS, padCodes, REST, type PadGroup } from '../domain/muscles';
import type { DailyLog } from '../domain/types';
import { MuscleFigure } from './MuscleFigure';
import { Sheet } from './ui';

export function RecoveryBadge({ r }: { r: Recovery }) {
  if (r.kind === 'same-day') return <span className="badge blue">당일</span>;
  if (r.kind === 'first') return <span className="badge gray">첫 기록</span>;
  return <span className={`badge ${r.level}`}>{r.days}일 경과</span>;
}

/** 서버 부위 목록에 있는 코드만 (DB 업데이트 0004 전이면 세부 부위·휴식이 없다). 로컬 모드는 전부 */
let codesPromise: Promise<Set<string> | null> | null = null;
function useServerCodes() {
  const { mode } = useStore();
  const [codes, setCodes] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (mode !== 'supabase' || !supabase) return;
    codesPromise ??= (async () => {
      const { data, error } = await supabase!.from('muscles').select('code');
      if (error || !data) return null;
      return new Set(data.map((r: { code: string }) => r.code));
    })();
    let alive = true;
    codesPromise.then((c) => { if (alive) setCodes(c); }, () => {});
    return () => { alive = false; };
  }, [mode]);
  return codes;
}

const LONG_PRESS_MS = 450;

export function MusclePicker({ daily, selected, onClose }: { daily: DailyLog; selected: string[]; onClose: () => void }) {
  const { snap, today, addMuscle, removeMuscle } = useStore();
  const mus = useMemo(() => musclesByDaily(snap), [snap]);
  const server = useServerCodes();
  const ok = (code: string) => !server || server.has(code);
  const groups = PAD_GROUPS.filter((g) => g.whole.every(ok));
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<PadGroup | null>(null);

  /** 한 번에 여러 코드를 넣고 빼기 */
  async function change(add: string[], remove: string[]) {
    setBusy(true);
    try {
      for (const c of remove) if (selected.includes(c)) await removeMuscle(daily, c);
      for (const c of add) if (!selected.includes(c)) await addMuscle(daily, c);
    } catch {
      /* 상태 표시줄에서 재시도 */
    } finally {
      setBusy(false);
    }
  }
  const restOff = (g: PadGroup) => (g.key === REST ? [] : [REST]);
  const othersOff = () => selected.filter((c) => c !== REST);

  const isOn = (g: PadGroup) => padCodes(g).some((c) => selected.includes(c));
  function tapGroup(g: PadGroup) {
    if (isOn(g)) return change([], padCodes(g));
    // 완전휴식을 켜면 다른 부위는 끈다, 부위를 켜면 휴식은 끈다
    return change(g.whole, g.key === REST ? othersOff() : restOff(g));
  }
  function tapSub(g: PadGroup, code: string) {
    if (selected.includes(code)) return change([], [code]);
    // 세부를 고르면 '전체' 코드는 세부로 바뀐다 (팔처럼 전체=세부면 그대로)
    const wholeOnly = g.whole.filter((c) => !g.subs.includes(c));
    return change([code], [...wholeOnly, ...(g.legacy ?? []), ...restOff(g)]);
  }
  function pickWhole(g: PadGroup) {
    const subsOnly = g.subs.filter((c) => !g.whole.includes(c));
    return change(g.whole, [...subsOnly, ...restOff(g)]);
  }

  /** 이 그룹의 회복: 그룹 안 집계 부위 중 가장 최근 운동 기준 */
  function recovery(g: PadGroup): Recovery {
    const stat = [...new Set(g.whole.map(groupOf))];
    const rs = stat.map((s) => recoveryFor(snap, s, daily.localDate, today, undefined, mus));
    return rs.find((r) => r.kind === 'same-day') ?? rs.filter((r) => r.kind === 'elapsed').sort((a, b) => a.days - b.days)[0] ?? rs[0];
  }
  function subText(g: PadGroup) {
    if (isOn(g)) {
      if (g.key === REST || !g.subs.length) return '기록함';
      const picked = g.subs.filter((c) => selected.includes(c));
      const whole = g.whole.every((c) => selected.includes(c));
      return whole || !picked.length ? '전체' : picked.map((c) => muscleByCode(c)?.label).join('·');
    }
    if (g.key === REST) return '운동 안 한 날';
    const r = recovery(g);
    return r.kind === 'same-day' ? '같은 날 기록' : r.kind === 'first' ? '첫 기록' : `${r.days}일${r.days >= 4 ? ' · 회복' : ' 전'}`;
  }

  // 길게 누르기
  const timer = useRef<number | null>(null);
  const longFired = useRef(false);
  const startPress = (g: PadGroup) => {
    longFired.current = false;
    if (!g.subs.length) return;
    timer.current = window.setTimeout(() => {
      longFired.current = true;
      navigator.vibrate?.(15);
      setOpen(g);
    }, LONG_PRESS_MS);
  };
  const endPress = () => { if (timer.current) window.clearTimeout(timer.current); timer.current = null; };

  const keyStyle = (g: PadGroup) => {
    const c = groupColor(g.color);
    return { '--key-color': c.color, '--key-on': c.onColor } as CSSProperties;
  };

  if (open) {
    const subs = open.subs.filter(ok);
    const whole = open.whole.every((c) => selected.includes(c)) && !open.subs.filter((c) => !open.whole.includes(c)).some((c) => selected.includes(c));
    return (
      <Sheet title={`${open.label} 세부 부위`} onClose={onClose}>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>여러 개 고를 수 있어요. 세부를 고르면 ‘전체’ 대신 세부로 기록됩니다.</p>
        <div className="pad">
          {open.subs.some((c) => !open.whole.includes(c)) && (
            <button className={`pad-key ${whole ? 'on' : ''}`} style={keyStyle(open)} aria-pressed={whole} disabled={busy} onClick={() => pickWhole(open)}>
              <MuscleFigure code={open.whole[0]} />
              <span className="pk-name">{open.label} 전체</span>
              <span className="pk-sub">{whole ? '기록함' : '세부 없이'}</span>
            </button>
          )}
          {subs.map((code) => {
            const on = selected.includes(code);
            return (
              <button key={code} className={`pad-key ${on ? 'on' : ''}`} style={keyStyle(open)} aria-pressed={on} disabled={busy} onClick={() => tapSub(open, code)}>
                <MuscleFigure code={code} />
                <span className="pk-name">{muscleByCode(code)?.label}</span>
                <span className="pk-sub">{on ? '기록함' : ''}</span>
              </button>
            );
          })}
        </div>
        <button className="btn primary block" style={{ marginTop: 16 }} onClick={() => { longFired.current = false; setOpen(null); }}>‹ 부위 목록으로</button>
      </Sheet>
    );
  }

  const count = groups.filter((g) => g.key !== REST && isOn(g)).length;
  const resting = selected.includes(REST);
  return (
    <Sheet title="운동 부위" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        누르면 부위 전체 · <b>길게 누르면 세부 부위</b> 선택 · 아래 글씨는 마지막 운동 후 지난 날 (4일 이상이면 회복)
      </p>
      <div className="pad">
        {groups.map((g) => {
          const on = isOn(g);
          const sub = subText(g);
          const hasSubs = g.subs.some(ok);
          return (
            <button
              key={g.key}
              className={`pad-key ${on ? 'on' : ''} ${g.key === REST ? 'rest' : ''}`}
              style={keyStyle(g)}
              aria-pressed={on}
              aria-label={`${g.label}, ${sub}${hasSubs ? ', 길게 누르면 세부 부위' : ''}`}
              disabled={busy}
              onPointerDown={() => { longFired.current = false; if (hasSubs) startPress(g); }}
              onPointerUp={endPress}
              onPointerLeave={endPress}
              onPointerCancel={endPress}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => { if (longFired.current) { longFired.current = false; return; } tapGroup(g); }}
            >
              {g.key === REST ? <span className="rest-mark" aria-hidden="true">Zz</span> : <MuscleFigure code={g.key === 'arms' ? 'arms' : g.whole[0]} />}
              <span className="pk-name">{g.label}</span>
              <span className="pk-sub">{sub}</span>
              {hasSubs && <span className="pk-more" aria-hidden="true">···</span>}
            </button>
          );
        })}
      </div>
      <button className="btn primary block" style={{ marginTop: 16 }} onClick={onClose}>
        완료 · {resting ? '완전휴식' : `${count}개 부위`}
      </button>
    </Sheet>
  );
}
