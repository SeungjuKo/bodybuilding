import { Link } from 'react-router-dom';
import { useStore } from '../data/store';
import { aminoDayTimeline } from '../domain/aminoPool';
import { addDays } from '../domain/dates';
import { useAminoClock } from './AminoPool';
import { useAminoIntakes } from '../data/selectors';

function duration(minutes: number) {
  const whole = Math.floor(minutes);
  const hours = Math.floor(whole / 60);
  return hours ? `${hours}시간 ${whole % 60}분` : `${whole}분`;
}

export function AminoDayBar({ date, className }: { date: string; className?: string }) {
  const { base } = useStore();
  const now = useAminoClock();
  const intakes = useAminoIntakes();
  const start = Date.parse(`${date}T00:00:00`);
  const end = Date.parse(`${addDays(date, 1)}T00:00:00`);
  const { mtorMin, ampkMin, segments } = aminoDayTimeline(intakes, start, end, now);
  const position = (ms: number) => `${(100 * (ms - start)) / (end - start)}%`;
  const mtor = `mTOR ${duration(mtorMin)}`;
  const ampk = `AMPK ${duration(ampkMin)}`;

  return (
    <section className={`flat-panel amino-day${className ? ` ${className}` : ''}`} aria-label="하루 활성 시간">
      <div className="amino-head">
        <h2>하루 활성 시간</h2>
        <Link to={`${base}/amino-guide`} className="amino-guide-link" data-tactile="flat">계산 방법과 근거</Link>
      </div>
      <div role="img" aria-label={`${date} 하루 활성 시간, ${mtor} · ${ampk}`}>
        <div className="amino-day-summary num" aria-hidden="true">
          <span className="seg-lbl"><i className="dot-sw mtor" />{mtor}</span>
          <span className="muted">·</span>
          <span className="seg-lbl"><i className="dot-sw ampk" />{ampk}</span>
        </div>
        <div className="amino-day-track" aria-hidden="true">
          {segments.map(({ state, startMs, endMs }) => (
            <span key={startMs} className={state} style={{ left: position(startMs), right: `${(100 * (end - endMs)) / (end - start)}%` }} />
          ))}
        </div>
        <div className="amino-day-ticks num" aria-hidden="true">
          {[0, 6, 12, 18, 24].map((hour) => (
            <span key={hour} style={{ left: position(new Date(start).setHours(hour)) }}>{hour}시</span>
          ))}
        </div>
      </div>
    </section>
  );
}
