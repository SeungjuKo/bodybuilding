import { aminoDayTimeline } from '../domain/aminoPool';
import { addDays } from '../domain/dates';
import { useAminoClock, useAminoIntakes } from './AminoPool';

function duration(minutes: number) {
  const whole = Math.floor(minutes);
  const hours = Math.floor(whole / 60);
  return hours ? `${hours}시간 ${whole % 60}분` : `${whole}분`;
}

export function AminoDayBar({ date }: { date: string }) {
  const now = useAminoClock();
  const intakes = useAminoIntakes();
  const start = Date.parse(`${date}T00:00:00`);
  const end = Date.parse(`${addDays(date, 1)}T00:00:00`);
  const { mtorMin, ampkMin, segments } = aminoDayTimeline(intakes, start, end, now);
  const position = (ms: number) => `${100 * (ms - start) / (end - start)}%`;
  const mtor = `mTOR ${duration(mtorMin)}`;
  const ampk = `AMPK ${duration(ampkMin)}`;

  return (
    <section className="card amino-day">
      <h2>하루 활성 시간</h2>
      <div role="img" aria-label={`${date} 하루 활성 시간, ${mtor} · ${ampk}`}>
        <div className="amino-day-summary num" aria-hidden="true">
          <span className="mtor">{mtor}</span> · <span className="ampk">{ampk}</span>
        </div>
        <div className="amino-day-track" aria-hidden="true">
          {segments.map(({ state, startMs, endMs }) => (
            <span key={startMs} className={state} style={{ left: position(startMs), right: `${100 * (end - endMs) / (end - start)}%` }} />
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
